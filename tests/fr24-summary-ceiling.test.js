// The limits on the FR24 flight-summary calls that /api/flight-times, /api/fr24-flight and
// /api/aircraft-history make (api/_cost-state.ts):
//  - one shared daily ceiling, counted in memory at once, written through feature_spend_daily's
//    atomic increment under its own feature key, and re-read by one read at a time per instance;
//    a store that cannot be read or written does not stop lookups;
//  - a per-address limit per UTC day, kept in the module's memory: deployed, each function and
//    each instance keeps its own count (the tests load all three functions into one process).
// A caller reserves a call before it (reserveFr24SummaryCall), then commits it when the call is
// made or releases it when it is not. FR24_SUMMARY_LIMIT_MODE=enforce turns the limits on; the default
// (count) only counts and logs. Every test below runs in enforce mode except the count-mode block.
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { fakeSupabase } from './fixtures/fake-supabase.js';
import { isHost } from './helpers/url-host.js';

const mocks = vi.hoisted(() => ({
  getSupabaseAdmin: null,
  loadBoardsListingFlight: null,
  waitUntil: null,
}));
vi.mock('@vercel/functions', async (importOriginal) => {
  const original = await importOriginal();
  mocks.waitUntil = vi.fn(original.waitUntil);
  return { ...original, waitUntil: (...args) => mocks.waitUntil(...args) };
});
vi.mock(process.cwd() + '/api/_schedule-snapshots.ts', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    getSupabaseAdmin: (...args) => mocks.getSupabaseAdmin(...args),
    loadBoardsListingFlight: (...args) => mocks.loadBoardsListingFlight(...args),
  };
});

import {
  FR24_SUMMARY_FEATURE,
  FR24_SUMMARY_MAX_TRACKED_ADDRESSES,
  FR24_SUMMARY_READ_RETRY_MS,
  getFr24SummaryDailyCap,
  getFr24SummaryPerClientDailyCap,
  getFr24SummaryCallsToday,
  getFr24SummaryCallsTodayFor,
  getFr24SummaryTrackedAddresses,
  getFr24SummaryLimitMode,
  hydrateFr24SummaryCalls,
  reserveFr24SummaryCall,
  resetMirroredQuotaBlock,
  __resetFr24SummaryCeilingForTests,
} from '../api/_cost-state.js';
import flightTimes, { __resetFlightTimesCache } from '../api/flight-times.js';
import fr24Flight, { __resetFr24FlightForTests } from '../api/fr24-flight.js';
import aircraftHistory from '../api/aircraft-history.js';
import { getStartOfHubDay } from '../src/lib/hubTz.js';

const NOW = Date.parse('2026-12-12T18:00:00Z');
const DAY = '2026-12-12';

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    end() { return this; },
    json(payload) { this.body = payload; return this; },
  };
}

let ipCounter = 0;
const req = (query) => ({ method: 'GET', headers: { 'x-real-ip': `198.51.100.${++ipCounter}` }, query });
const reqFrom = (ip, query) => ({ method: 'GET', headers: { 'x-real-ip': ip }, query });

let db;
const spendRows = () => db.state.feature_spend_daily || [];
const seedCalls = (calls, day = DAY) => {
  db.state.feature_spend_daily = [{ feature: FR24_SUMMARY_FEATURE, day, usd: 0, calls, input_tokens: 0, output_tokens: 0 }];
};
const ceilingCalls = () => db.calls.filter((c) => c.table === 'feature_spend_daily' || c.rpc === 'increment_feature_spend');
const ceilingReads = () => db.calls.filter((c) => c.table === 'feature_spend_daily' && c.op === 'select');
const ceilingLogs = (spy) => spy.mock.calls.filter((args) => /flight-summary daily ceiling reached/.test(String(args[0])));

/** Reserve and commit one call, as a caller that goes on to make it does. */
async function spend(clientKey) {
  const booking = await reserveFr24SummaryCall(clientKey);
  if (booking) await booking.commit();
  return booking;
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  __resetFr24SummaryCeilingForTests();
  resetMirroredQuotaBlock();
  __resetFlightTimesCache();
  __resetFr24FlightForTests();
  db = fakeSupabase();
  mocks.getSupabaseAdmin = vi.fn(async () => db.client);
  mocks.loadBoardsListingFlight = vi.fn(async () => ({ boards: new Map(), failed: false }));
  process.env.FR24_API_TOKEN = 'test-token';
  delete process.env.FR24_SUMMARY_DAILY_CALL_CAP;
  delete process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP;
  delete process.env.SCHEDULE_OFFICIAL_FALLBACK_ENABLED;
  process.env.FR24_SUMMARY_LIMIT_MODE = 'enforce';
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.FR24_API_TOKEN;
  delete process.env.FR24_SUMMARY_DAILY_CALL_CAP;
  delete process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP;
  delete process.env.FR24_SUMMARY_LIMIT_MODE;
});

describe('the limit settings', () => {
  it('daily ceiling: 1500 calls per UTC day by default; blank and garbage fall back to it; an explicit 0 is honoured', () => {
    expect(getFr24SummaryDailyCap()).toBe(1500);
    for (const [raw, cap] of [['', 1500], ['  ', 1500], ['abc', 1500], ['-5', 1500], ['250', 250], ['0', 0]]) {
      process.env.FR24_SUMMARY_DAILY_CALL_CAP = raw;
      expect(getFr24SummaryDailyCap(), JSON.stringify(raw)).toBe(cap);
    }
  });

  it('per-address limit: off by default; blank and garbage mean off; a positive number switches it on', () => {
    expect(getFr24SummaryPerClientDailyCap()).toBe(0);
    for (const [raw, cap] of [['', 0], ['abc', 0], ['-1', 0], ['40', 40], ['600', 600], ['0', 0]]) {
      process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = raw;
      expect(getFr24SummaryPerClientDailyCap(), JSON.stringify(raw)).toBe(cap);
    }
  });

  it('.env.example documents both settings, their defaults and what 0 means', () => {
    const envExample = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
    expect(envExample).toMatch(/^# FR24_SUMMARY_DAILY_CALL_CAP=1500$/m);
    expect(envExample).toMatch(/^# FR24_SUMMARY_PER_CLIENT_DAILY_CAP=$/m);
    expect(envExample).toMatch(/^#.*\bper-address limit\b.*\boff unless set\b/im);
    // The wording may wrap across comment lines.
    expect(envExample).toMatch(/until the end of(?:\s|#)+the UTC day/);
    expect(envExample).toMatch(/privacy page must be(?:\s|#)+changed first/);
    expect(envExample).toMatch(/^#.*\b0 = no flight-summary calls at all\b/m);
    expect(envExample).toMatch(/^# FR24_SUMMARY_LIMIT_MODE=count$/m);
    expect(envExample).toMatch(/unset[^\n]*nothing a visitor sees changes/i);
  });

  it('a daily ceiling of 0 refuses every call without reading the store', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '0';
    expect(await reserveFr24SummaryCall('203.0.113.1')).toBeNull();
    expect(ceilingCalls()).toEqual([]);
  });
});

describe('the shared daily ceiling', () => {
  it('a day total at the ceiling, written by any instance, refuses the call', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
    seedCalls(5);
    expect(await reserveFr24SummaryCall('203.0.113.1')).toBeNull();
    expect(getFr24SummaryCallsToday()).toBe(5);
  });

  it('below the ceiling a call is allowed, and a committed call is booked through the atomic increment', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
    seedCalls(3);
    expect(await spend('203.0.113.1')).not.toBeNull();
    expect(db.calls.filter((c) => c.rpc)).toEqual([{
      rpc: 'increment_feature_spend',
      args: { p_feature: FR24_SUMMARY_FEATURE, p_day: DAY, p_usd: 0, p_calls: 1, p_input_tokens: 0, p_output_tokens: 0 },
    }]);
    expect(spendRows()[0].calls).toBe(4);
    expect(getFr24SummaryCallsToday()).toBe(4);
  });

  it('re-reads the shared day total at most once a minute after a read that worked', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
    seedCalls(2);
    await spend('203.0.113.1');
    expect(getFr24SummaryCallsToday()).toBe(3);

    spendRows()[0].calls = 5; // the shared total reaches the ceiling
    vi.setSystemTime(NOW + 59_000);
    expect(await spend('203.0.113.2')).not.toBeNull(); // the total is read again only after a minute
    vi.setSystemTime(NOW + 61_000);
    expect(await reserveFr24SummaryCall('203.0.113.3')).toBeNull();
    expect(ceilingReads()).toHaveLength(2);
    expect(ceilingReads().every((r) => r.columns === 'calls')).toBe(true);
  });

  it('twenty simultaneous calls on a cold instance make exactly one read', async () => {
    const bookings = await Promise.all(
      Array.from({ length: 20 }, (_, i) => reserveFr24SummaryCall(`203.0.113.${i + 1}`)),
    );
    expect(ceilingReads()).toHaveLength(1);
    expect(bookings.every(Boolean)).toBe(true);
  });

  it('with the shared total one below the ceiling, twenty simultaneous calls let exactly one through', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
    seedCalls(4);
    const bookings = await Promise.all(
      Array.from({ length: 20 }, (_, i) => reserveFr24SummaryCall(`203.0.113.${i + 1}`)),
    );
    expect(bookings.filter(Boolean)).toHaveLength(1);
    expect(getFr24SummaryCallsToday()).toBe(5);
  });

  it('a failed read is tried again after the short wait and not before, one read at a time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db = fakeSupabase({ failures: { 'feature_spend_daily.select': { code: '57014', message: 'statement timeout' } } });
    expect(await reserveFr24SummaryCall('203.0.113.1')).not.toBeNull();
    expect(ceilingReads()).toHaveLength(1);

    vi.setSystemTime(NOW + FR24_SUMMARY_READ_RETRY_MS - 100);
    await reserveFr24SummaryCall('203.0.113.2');
    expect(ceilingReads()).toHaveLength(1);

    vi.setSystemTime(NOW + FR24_SUMMARY_READ_RETRY_MS);
    await Promise.all([reserveFr24SummaryCall('203.0.113.3'), reserveFr24SummaryCall('203.0.113.4')]);
    expect(ceilingReads()).toHaveLength(2);
    expect(FR24_SUMMARY_READ_RETRY_MS).toBeLessThan(60_000);
  });

  it('a store that cannot be read or written does not stop lookups: this instance keeps its own count', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '3';
    db = fakeSupabase({
      failures: {
        'feature_spend_daily.select': { code: '57014', message: 'canceling statement due to statement timeout' },
        'rpc.increment_feature_spend': { code: '57014', message: 'canceling statement due to statement timeout' },
      },
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await spend('203.0.113.1')).not.toBeNull();
    expect(await spend('203.0.113.2')).not.toBeNull();
    expect(await spend('203.0.113.3')).not.toBeNull();
    expect(await reserveFr24SummaryCall('203.0.113.4')).toBeNull();
  });

  it('with no database configured, lookups go on and this instance keeps its own count', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '2';
    mocks.getSupabaseAdmin = vi.fn(async () => null);
    expect(await spend('203.0.113.1')).not.toBeNull();
    expect(await spend('203.0.113.2')).not.toBeNull();
    expect(await reserveFr24SummaryCall('203.0.113.3')).toBeNull();
  });

  it('a read or write that runs out of time never throws, and counting carries on', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const never = { then() {}, abortSignal() { return never; } };
    const chain = { select: () => chain, eq: () => chain, limit: () => never };
    mocks.getSupabaseAdmin = vi.fn(async () => ({ from: () => chain, rpc: () => never }));
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
    const pending = reserveFr24SummaryCall('203.0.113.1');
    await vi.advanceTimersByTimeAsync(1500);
    const booking = await pending;
    expect(booking).not.toBeNull();
    const write = booking.commit();
    await vi.advanceTimersByTimeAsync(3000);
    await expect(write).resolves.toBeUndefined();
    expect(getFr24SummaryCallsToday()).toBe(1);
  });

  it('a released call gives its place back', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '1';
    const booking = await reserveFr24SummaryCall('203.0.113.1');
    expect(await reserveFr24SummaryCall('203.0.113.2')).toBeNull();
    booking.release();
    expect(getFr24SummaryCallsToday()).toBe(0);
    expect(getFr24SummaryCallsTodayFor('203.0.113.1')).toBe(0);
    expect(await reserveFr24SummaryCall('203.0.113.2')).not.toBeNull();
    expect(db.calls.filter((c) => c.rpc)).toEqual([]);
  });

  it('starts again at zero on a new UTC day', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '2';
    mocks.getSupabaseAdmin = vi.fn(async () => null);
    vi.setSystemTime(Date.parse('2026-12-12T23:59:00Z'));
    await spend('203.0.113.1');
    await spend('203.0.113.2');
    expect(await reserveFr24SummaryCall('203.0.113.3')).toBeNull();
    vi.setSystemTime(Date.parse('2026-12-13T00:01:00Z'));
    expect(getFr24SummaryCallsToday()).toBe(0);
    expect(await reserveFr24SummaryCall('203.0.113.3')).not.toBeNull();
  });

  it("never adopts the previous day's total when UTC midnight passes during the read", async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
    vi.setSystemTime(Date.parse('2026-12-12T23:59:59Z'));
    seedCalls(9);
    mocks.getSupabaseAdmin = vi.fn(async () => {
      vi.setSystemTime(Date.parse('2026-12-13T00:00:01Z'));
      return db.client;
    });
    expect(await reserveFr24SummaryCall('203.0.113.1')).not.toBeNull();
    expect(getFr24SummaryCallsToday()).toBe(1);
  });

  it('logs one line the first time the ceiling is reached each day', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '1';
    seedCalls(1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await reserveFr24SummaryCall('203.0.113.1')).toBeNull();
    expect(await reserveFr24SummaryCall('203.0.113.2')).toBeNull();
    expect(ceilingLogs(warn)).toHaveLength(1);

    vi.setSystemTime(Date.parse('2026-12-13T06:00:00Z'));
    seedCalls(1, '2026-12-13');
    expect(await reserveFr24SummaryCall('203.0.113.3')).toBeNull();
    expect(ceilingLogs(warn)).toHaveLength(2);
  });
});

describe('the per-address limit', () => {
  beforeEach(() => {
    mocks.getSupabaseAdmin = vi.fn(async () => null);
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '600'; // off unless set
  });

  it('the 601st call from one address in a day is refused while another address is still served', async () => {
    for (let i = 0; i < 600; i++) expect(await spend('203.0.113.7'), `call ${i + 1}`).not.toBeNull();
    expect(await reserveFr24SummaryCall('203.0.113.7')).toBeNull();
    expect(await reserveFr24SummaryCall('203.0.113.8')).not.toBeNull();
    expect(getFr24SummaryCallsTodayFor('203.0.113.7')).toBe(600);
  });

  it('logs once a day that this function on this instance answers that address as at the ceiling, with no address', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '1';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await spend('203.0.113.9');
    expect(await reserveFr24SummaryCall('203.0.113.9')).toBeNull();
    expect(await reserveFr24SummaryCall('203.0.113.9')).toBeNull();
    const lines = warn.mock.calls.map((args) => String(args[0])).filter((line) => /per-address limit reached/.test(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/this function on this instance answers that address as at the daily ceiling until the next UTC day/);
    expect(lines[0]).not.toContain('203.0.113.9');
  });

  it('simultaneous calls from one address at its limit do not all pass', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '3';
    await spend('203.0.113.7');
    await spend('203.0.113.7');
    const bookings = await Promise.all(Array.from({ length: 10 }, () => reserveFr24SummaryCall('203.0.113.7')));
    expect(bookings.filter(Boolean)).toHaveLength(1);
  });

  it('resets at the UTC day change', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '2';
    vi.setSystemTime(Date.parse('2026-12-12T23:58:00Z'));
    await spend('203.0.113.7');
    await spend('203.0.113.7');
    expect(await reserveFr24SummaryCall('203.0.113.7')).toBeNull();
    vi.setSystemTime(Date.parse('2026-12-13T00:00:30Z'));
    expect(getFr24SummaryCallsTodayFor('203.0.113.7')).toBe(0);
    expect(await reserveFr24SummaryCall('203.0.113.7')).not.toBeNull();
  });

  it('keeps its memory bounded: it tracks at most FR24_SUMMARY_MAX_TRACKED_ADDRESSES addresses', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '100000'; // so the daily ceiling does not stop the loop first
    for (let i = 0; i <= FR24_SUMMARY_MAX_TRACKED_ADDRESSES; i++) await spend(`a${i}`);
    expect(getFr24SummaryTrackedAddresses()).toBe(FR24_SUMMARY_MAX_TRACKED_ADDRESSES);
    expect(getFr24SummaryCallsTodayFor('a0')).toBe(0);
    expect(getFr24SummaryCallsTodayFor(`a${FR24_SUMMARY_MAX_TRACKED_ADDRESSES}`)).toBe(1);
  });

  it('0 switches it off', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '0';
    for (let i = 0; i < 650; i++) expect(await spend('203.0.113.7'), `call ${i + 1}`).not.toBeNull();
    expect(getFr24SummaryTrackedAddresses()).toBe(0);
  });

  it('an address refused by its own limit leaves the shared count alone', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '1';
    await spend('203.0.113.7');
    expect(await reserveFr24SummaryCall('203.0.113.7')).toBeNull();
    expect(getFr24SummaryCallsToday()).toBe(1);
  });
});

// Deployed, each function keeps its own per-address count (each file under api/ is its own function).
// What this pins is that all three book their calls under the same address key in the module state
// they load: here, in one process, that is one count.
describe('the per-address count is module state', () => {
  it('each function books its calls under the same address key in the module state it loads', async () => {
    mocks.getSupabaseAdmin = vi.fn(async () => null);
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '1';
    const ip = '203.0.113.90';
    serveBoardLeg('UA9401');
    const { spy } = fr24FetchSpy((url) => (url.includes('/api/live/') ? { data: [] } : liveSummaryLeg('UA9401')));

    const history = createRes();
    await aircraftHistory(reqFrom(ip, { reg: 'N37510' }), history);
    expect(history.statusCode).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);

    const times = createRes();
    await flightTimes(reqFrom(ip, { flight: 'UA9401' }), times);
    expect(times.statusCode).toBe(200);
    expect(times.body.source).toBe('schedule-cache');
    expect(times.headers['Cache-Control']).toBe('no-store');

    const lookup = createRes();
    await fr24Flight(reqFrom(ip, { flight: 'UA9401' }), lookup);
    expect(lookup.statusCode).toBe(503);
    expect(lookup.body).toEqual({ success: false, error: 'Flight lookup temporarily unavailable' });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(getFr24SummaryCallsTodayFor(ip)).toBe(1);
  });
});

// A board-less flight in the air right now, as flight-summary/light lists it.
function liveSummaryLeg(flight) {
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return {
    data: [{
      fr24_id: 'x', flight, callsign: flight.replace(/^UA/, 'UAL'), type: 'B39M', reg: 'N37502',
      orig_icao: 'KORD', dest_icao: 'KSFO', dest_icao_actual: 'KSFO',
      datetime_takeoff: iso(Date.now() - 3_600_000), datetime_landed: null, flight_ended: false,
      first_seen: iso(Date.now() - 4_200_000), last_seen: iso(Date.now() - 60_000),
    }],
  };
}

// One hub-board row for a leg out of ORD, as the persisted snapshot holds it.
function boardWithLeg(flightNum, schedDep, realDep, schedArr) {
  return {
    data: {
      flights: [{
        identification: { number: { default: flightNum }, callsign: `UAL${flightNum.slice(2)}` },
        airline: { code: { iata: 'UA' } },
        status: { generic: { status: { text: 'departed', diverted: false }, type: '' }, text: 'departed', icon: 'green', live: true },
        time: {
          scheduled: { departure: schedDep, arrival: schedArr },
          real: { departure: realDep, arrival: null },
          estimated: { departure: realDep, arrival: null },
        },
        airport: {
          origin: { code: { iata: 'ORD' }, name: "Chicago O'Hare", info: { gate: 'C18', terminal: '1' } },
          destination: { code: { iata: 'SFO' }, name: 'San Francisco', info: { gate: 'F11', terminal: '3' } },
        },
        aircraft: { model: { code: '', text: 'Boeing 737 MAX 9' }, registration: 'N37502' },
      }],
      total: 1,
    },
    refreshedAt: Date.now() - 60_000,
  };
}

function serveBoardLeg(flightNum) {
  const nowSec = Math.floor(Date.now() / 1000);
  const ordToday = `agg:ORD:departures:${getStartOfHubDay('ORD', 0)}`;
  const board = boardWithLeg(flightNum, nowSec - 5400, nowSec - 3600, nowSec + 10_800);
  mocks.loadBoardsListingFlight = vi.fn(async (keys) => ({
    boards: new Map(keys.filter((key) => key === ordToday).map((key) => [key, board])),
    failed: false,
  }));
}

function fr24FetchSpy(body) {
  const urls = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (!isHost(url, 'fr24api.flightradar24.com')) throw new Error(`unexpected fetch: ${url}`);
    urls.push(new URL(String(url)).pathname);
    const payload = typeof body === 'function' ? body(String(url)) : body;
    return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
  });
  return { spy, urls };
}

describe('flight-times and the limits', () => {
  it('below the ceiling: one flight-summary call, booked once', async () => {
    const { urls } = fr24FetchSpy(liveSummaryLeg('UA9201'));
    const res = createRes();
    await flightTimes(req({ flight: 'UA9201' }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.source).toBe('fr24');
    expect(urls).toEqual(['/api/flight-summary/light']);
    expect(getFr24SummaryCallsToday()).toBe(1);
  });

  it('with a board leg under way: FR24 adds its overlay below the ceiling; at the ceiling the board answers alone, as for officialFallback=0', async () => {
    serveBoardLeg('UA9204');
    const { spy } = fr24FetchSpy(liveSummaryLeg('UA9204'));

    const below = createRes();
    await flightTimes(req({ flight: 'UA9204' }), below);
    expect(below.statusCode).toBe(200);
    expect(below.body.source).toBe('schedule-cache+fr24');
    expect(spy).toHaveBeenCalledTimes(1);

    // That call was the day's last one.
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '1';
    __resetFlightTimesCache();
    const atCeiling = createRes();
    await flightTimes(req({ flight: 'UA9204' }), atCeiling);
    __resetFlightTimesCache();
    const boardOnly = createRes();
    await flightTimes(req({ flight: 'UA9204', officialFallback: '0' }), boardOnly);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(atCeiling.statusCode).toBe(200);
    expect(atCeiling.body.source).toBe('schedule-cache');
    expect(atCeiling.body).toEqual(boardOnly.body);
  });

  it('at the ceiling with no board leg: the same 404 as officialFallback=0, with no paid call', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '2';
    seedCalls(2);
    const { spy } = fr24FetchSpy(liveSummaryLeg('UA9202'));
    const res = createRes();
    await flightTimes(req({ flight: 'UA9202' }), res);

    __resetFlightTimesCache();
    const boardOnly = createRes();
    await flightTimes(req({ flight: 'UA9202', officialFallback: '0' }), boardOnly);

    expect(spy).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(boardOnly.statusCode);
    expect(res.body).toEqual(boardOnly.body);
    expect(getFr24SummaryCallsToday()).toBe(2);
  });

  it('an address at its per-address limit gets the board answer, kept for that visitor only; the next address gets the overlay', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '1';
    serveBoardLeg('UA9205');
    const { spy } = fr24FetchSpy(liveSummaryLeg('UA9205'));

    const first = createRes();
    await flightTimes(reqFrom('203.0.113.50', { flight: 'UA9206' }), first); // the address's one call
    expect(spy).toHaveBeenCalledTimes(1);

    const limited = createRes();
    await flightTimes(reqFrom('203.0.113.50', { flight: 'UA9205' }), limited);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(limited.statusCode).toBe(200);
    expect(limited.body.source).toBe('schedule-cache');
    expect(limited.headers['Cache-Control']).toBe('no-store');

    const other = createRes();
    await flightTimes(reqFrom('203.0.113.51', { flight: 'UA9205' }), other);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(other.body.source).toBe('schedule-cache+fr24');
  });

  it('officialFallback=0 (the alerts cron) never touches the limits', async () => {
    const { spy } = fr24FetchSpy(liveSummaryLeg('UA9203'));
    const res = createRes();
    await flightTimes(reqFrom('203.0.113.60', { flight: 'UA9203', officialFallback: '0' }), res);
    expect(res.statusCode).toBe(404);
    expect(spy).not.toHaveBeenCalled();
    expect(ceilingCalls()).toEqual([]);
    expect(getFr24SummaryCallsToday()).toBe(0);
    expect(getFr24SummaryCallsTodayFor('203.0.113.60')).toBe(0);
  });
});

describe('fr24-flight and the limits', () => {
  const liveAndSummary = (url) => (url.includes('/api/live/') ? { data: [] } : liveSummaryLeg('UA9301'));

  it('below the ceiling: the lookup runs and books its one flight-summary call', async () => {
    const { urls } = fr24FetchSpy(liveAndSummary);
    const res = createRes();
    await fr24Flight(req({ flight: 'UA9301' }), res);
    expect(res.statusCode).toBe(200);
    expect(urls).toEqual(['/api/live/flight-positions/full', '/api/flight-summary/light']);
    expect(getFr24SummaryCallsToday()).toBe(1);
  });

  it('at the ceiling: the existing "temporarily unavailable" answer, with no paid call at all', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '4';
    seedCalls(4);
    const { spy } = fr24FetchSpy(liveAndSummary);
    const res = createRes();
    await fr24Flight(req({ flight: 'UA9302' }), res);
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ success: false, error: 'Flight lookup temporarily unavailable' });
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(spy).not.toHaveBeenCalled();
  });

  it('at its per-address limit an address gets the same answer as at the ceiling; another address is served', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '1';
    const { spy } = fr24FetchSpy(liveAndSummary);
    const first = createRes();
    await fr24Flight(reqFrom('203.0.113.70', { flight: 'UA9303' }), first);
    expect(first.statusCode).toBe(200);

    const limited = createRes();
    await fr24Flight(reqFrom('203.0.113.70', { flight: 'UA9304' }), limited);
    expect(limited.statusCode).toBe(503);
    expect(limited.body).toEqual({ success: false, error: 'Flight lookup temporarily unavailable' });
    expect(limited.headers['Cache-Control']).toBe('no-store');
    expect(spy).toHaveBeenCalledTimes(2);

    const other = createRes();
    await fr24Flight(reqFrom('203.0.113.71', { flight: 'UA9304' }), other);
    expect(other.statusCode).toBe(200);
  });

  it('a lookup that never reaches its flight-summary call is not counted', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abort);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = createRes();
    await fr24Flight(reqFrom('203.0.113.72', { flight: 'UA9305' }), res);
    expect(res.statusCode).toBe(504);
    expect(getFr24SummaryCallsToday()).toBe(0);
    expect(getFr24SummaryCallsTodayFor('203.0.113.72')).toBe(0);
    expect(db.calls.filter((c) => c.rpc)).toEqual([]);
  });
});

describe('aircraft-history and the limits', () => {
  it('below the ceiling: the lookup runs and books its one flight-summary call', async () => {
    const { urls } = fr24FetchSpy({ data: [] });
    const res = createRes();
    await aircraftHistory(req({ reg: 'N37502' }), res);
    expect(res.statusCode).toBe(200);
    expect(urls).toEqual(['/api/flight-summary/light']);
    expect(getFr24SummaryCallsToday()).toBe(1);
  });

  it('at the ceiling: the existing "temporarily unavailable" answer, with no paid call', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '4';
    seedCalls(4);
    const { spy } = fr24FetchSpy({ data: [] });
    const res = createRes();
    await aircraftHistory(req({ reg: 'N37503' }), res);
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ success: false, error: 'Aircraft history temporarily unavailable' });
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(spy).not.toHaveBeenCalled();
  });

  it('an answer already in the response cache is still served at the ceiling', async () => {
    fr24FetchSpy({ data: [] });
    const first = createRes();
    await aircraftHistory(req({ reg: 'N37504' }), first);
    expect(first.statusCode).toBe(200);

    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '1';
    const again = createRes();
    await aircraftHistory(req({ reg: 'N37504' }), again);
    expect(again.statusCode).toBe(200);
    expect(again.body.cached).toBe(true);
  });

  it('per-address limit: cached answers do not count; the next paid lookup from that address is refused, another address is served', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '1';
    const { spy } = fr24FetchSpy({ data: [] });
    const ip = '203.0.113.80';
    const first = createRes();
    await aircraftHistory(reqFrom(ip, { reg: 'N37505' }), first);
    expect(first.statusCode).toBe(200);

    const cached = createRes();
    await aircraftHistory(reqFrom(ip, { reg: 'N37505' }), cached);
    expect(cached.body.cached).toBe(true);
    expect(getFr24SummaryCallsTodayFor(ip)).toBe(1);

    const limited = createRes();
    await aircraftHistory(reqFrom(ip, { reg: 'N37506' }), limited);
    expect(limited.statusCode).toBe(503);
    expect(limited.body).toEqual({ success: false, error: 'Aircraft history temporarily unavailable' });

    const other = createRes();
    await aircraftHistory(reqFrom('203.0.113.81', { reg: 'N37506' }), other);
    expect(other.statusCode).toBe(200);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

// The limits ship counting only: nothing is refused or degraded until FR24_SUMMARY_LIMIT_MODE is
// set to exactly "enforce". The shared counter is still written, and each limit logs one
// "would have limited" line per instance per UTC day.
describe('count mode (the default)', () => {
  const wouldHaveLimited = (spy) => spy.mock.calls.map((args) => String(args[0])).filter((line) => /would have limited/.test(line));

  beforeEach(() => {
    delete process.env.FR24_SUMMARY_LIMIT_MODE;
  });

  it('only "enforce" switches the limits on; blank, unknown or oddly-cased values mean count', () => {
    for (const raw of [undefined, '', '   ', 'count', 'Enforce', 'ENFORCE', 'enforced', 'on', 'true', '1']) {
      if (raw === undefined) delete process.env.FR24_SUMMARY_LIMIT_MODE;
      else process.env.FR24_SUMMARY_LIMIT_MODE = raw;
      expect(getFr24SummaryLimitMode(), JSON.stringify(raw)).toBe('count');
    }
    for (const raw of ['enforce', ' enforce ']) {
      process.env.FR24_SUMMARY_LIMIT_MODE = raw;
      expect(getFr24SummaryLimitMode(), JSON.stringify(raw)).toBe('enforce');
    }
  });

  it('never refuses, still counts, and logs one "would have limited" line per limit per day, with no address', async () => {
    mocks.getSupabaseAdmin = vi.fn(async () => null);
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '2';
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '2';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 5; i++) expect(await spend('203.0.113.40'), `call ${i + 1}`).not.toBeNull();
    expect(getFr24SummaryCallsToday()).toBe(5);
    expect(getFr24SummaryCallsTodayFor('203.0.113.40')).toBe(5);
    let lines = wouldHaveLimited(warn);
    expect(lines).toHaveLength(2);
    expect(lines.some((line) => /daily ceiling would have limited/.test(line) && /\b3 calls\b/.test(line))).toBe(true);
    expect(lines.some((line) => /per-address limit would have limited/.test(line) && /\b3 calls from one address today on this instance\b/.test(line))).toBe(true);
    expect(lines.join('\n')).not.toContain('203.0.113.40');
    expect(ceilingLogs(warn)).toHaveLength(0);

    vi.setSystemTime(Date.parse('2026-12-13T06:00:00Z'));
    for (let i = 0; i < 3; i++) await spend('203.0.113.40');
    lines = wouldHaveLimited(warn);
    expect(lines).toHaveLength(4);
  });

  it('hands the background read of the shared total to waitUntil, and the lookup does not wait for it', async () => {
    mocks.getSupabaseAdmin = vi.fn(() => new Promise(() => {})); // a database that never answers
    mocks.waitUntil.mockClear();
    const booking = await reserveFr24SummaryCall('203.0.113.44');
    expect(booking).not.toBeNull();
    expect(mocks.waitUntil).toHaveBeenCalledTimes(1);
    expect(mocks.waitUntil.mock.calls[0][0]).toBeInstanceOf(Promise);
  });

  it('a daily ceiling of 0 refuses nothing in count mode', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '0';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await reserveFr24SummaryCall('203.0.113.41')).not.toBeNull();
  });

  it('the 1501st call of a day is served exactly as the first, and the shared counter still rises', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    serveBoardLeg('UA9601');
    const leg = liveSummaryLeg('UA9601');
    const { spy } = fr24FetchSpy(leg);
    const first = createRes();
    await flightTimes(reqFrom('203.0.113.42', { flight: 'UA9601' }), first);
    expect(first.body.source).toBe('schedule-cache+fr24');

    __resetFr24SummaryCeilingForTests();
    __resetFlightTimesCache();
    db = fakeSupabase();
    seedCalls(1500);
    await hydrateFr24SummaryCalls();
    expect(getFr24SummaryCallsToday()).toBe(1500);

    const later = createRes();
    await flightTimes(reqFrom('203.0.113.42', { flight: 'UA9601' }), later);
    expect(later.statusCode).toBe(first.statusCode);
    expect(later.body).toEqual(first.body);
    expect(later.headers['Cache-Control']).toBe(first.headers['Cache-Control']);
    expect(spy).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(spendRows()[0].calls).toBe(1501));
    expect(wouldHaveLimited(warn).filter((line) => /daily ceiling/.test(line))).toHaveLength(1);
  });

  it('the 601st call from one address is served exactly as the first, by every function', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '600';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ip = '203.0.113.43';
    const lookupBody = (url) => (url.includes('/api/live/') ? { data: [] } : liveSummaryLeg('UA9602'));
    fr24FetchSpy(lookupBody);
    const firstLookup = createRes();
    await fr24Flight(reqFrom(ip, { flight: 'UA9602' }), firstLookup);
    expect(firstLookup.statusCode).toBe(200);

    __resetFr24FlightForTests();
    for (let i = 0; i < 599; i++) await spend(ip);
    expect(getFr24SummaryCallsTodayFor(ip)).toBe(600);

    const lookup = createRes();
    await fr24Flight(reqFrom(ip, { flight: 'UA9602' }), lookup);
    expect(lookup.statusCode).toBe(firstLookup.statusCode);
    expect(lookup.body).toEqual(firstLookup.body);
    expect(lookup.headers['Cache-Control']).toBe(firstLookup.headers['Cache-Control']);

    const history = createRes();
    await aircraftHistory(reqFrom(ip, { reg: 'N37520' }), history);
    expect(history.statusCode).toBe(200);
    expect(history.headers['Cache-Control']).toBe('s-maxage=300, stale-while-revalidate=600');

    expect(getFr24SummaryCallsTodayFor(ip)).toBe(602);
    expect(wouldHaveLimited(warn).filter((line) => /per-address/.test(line))).toHaveLength(1);
  });
});

// A call FR24 did not answer (a 5xx, a network error, a timeout) gives its place back in both modes
// and is not written to the shared counter; an answered call (2xx or 4xx) counts.
describe('calls FR24 did not answer', () => {
  const rpcs = () => db.calls.filter((c) => c.rpc);

  for (const mode of ['enforce', 'count']) {
    it(`${mode} mode: 300 failed calls leave both counts unchanged, and the next good call is served`, async () => {
      if (mode === 'count') delete process.env.FR24_SUMMARY_LIMIT_MODE;
      process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
      process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '3';
      vi.spyOn(console, 'error').mockImplementation(() => {});
      // Separate addresses and registrations: the rate limit and the response cache are module state.
      const ip = mode === 'enforce' ? '203.0.113.120' : '203.0.113.124';
      const reg = mode === 'enforce' ? 'N37530' : 'N37532';
      let answer = 'fail';
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (!isHost(url, 'fr24api.flightradar24.com')) throw new Error(`unexpected fetch: ${url}`);
        if (answer === 'fail') return { ok: false, status: 503, json: async () => ({}), text: async () => 'unavailable' };
        return { ok: true, status: 200, json: async () => ({ data: [] }) };
      });
      for (let i = 0; i < 300; i++) {
        vi.setSystemTime(NOW + i * 5_000); // one request every 5 seconds
        const res = createRes();
        await aircraftHistory(reqFrom(ip, { reg }), res);
        expect(res.statusCode, `call ${i + 1}`).toBe(502);
      }
      expect(getFr24SummaryCallsToday()).toBe(0);
      expect(getFr24SummaryCallsTodayFor(ip)).toBe(0);
      expect(rpcs()).toEqual([]);

      answer = 'ok';
      const good = createRes();
      await aircraftHistory(reqFrom(ip, { reg }), good);
      expect(good.statusCode).toBe(200);
      expect(good.body.success).toBe(true);
      expect(getFr24SummaryCallsToday()).toBe(1);
      await vi.waitFor(() => expect(rpcs()).toHaveLength(1));
    });
  }

  it('flight-times: calls that never got an answer (network errors) are not counted, and the flight is then found', async () => {
    process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '3';
    const ip = '203.0.113.121';
    let fail = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (!isHost(url, 'fr24api.flightradar24.com')) throw new Error(`unexpected fetch: ${url}`);
      if (fail) throw new TypeError('fetch failed');
      const payload = liveSummaryLeg('UA9701');
      return { ok: true, status: 200, json: async () => payload };
    });
    for (let i = 0; i < 300; i++) {
      vi.setSystemTime(NOW + i * 3_000);
      const res = createRes();
      await flightTimes(reqFrom(ip, { flight: 'UA9701' }), res);
      expect(res.statusCode, `call ${i + 1}`).toBe(404);
    }
    expect(getFr24SummaryCallsToday()).toBe(0);
    expect(getFr24SummaryCallsTodayFor(ip)).toBe(0);
    expect(rpcs()).toEqual([]);

    fail = false;
    const found = createRes();
    await flightTimes(reqFrom(ip, { flight: 'UA9701' }), found);
    expect(found.statusCode).toBe(200);
    expect(found.body.source).toBe('fr24');
  }, 30_000); // 300 lookups through the whole handler: allow for a busy machine

  it('fr24-flight: a flight-summary call that timed out is not counted', async () => {
    const ip = '203.0.113.122';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/api/live/')) return { ok: true, status: 200, json: async () => ({ data: [] }) };
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    });
    const res = createRes();
    await fr24Flight(reqFrom(ip, { flight: 'UA9702' }), res);
    expect(res.statusCode).toBe(504);
    expect(getFr24SummaryCallsToday()).toBe(0);
    expect(getFr24SummaryCallsTodayFor(ip)).toBe(0);
    expect(rpcs()).toEqual([]);
  });

  it('an answered 4xx still counts, in memory and in the shared counter', async () => {
    process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '600';
    const ip = '203.0.113.123';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (
      { ok: false, status: 403, json: async () => ({}), text: async () => 'forbidden' }
    ));
    const res = createRes();
    await aircraftHistory(reqFrom(ip, { reg: 'N37531' }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ success: false, upstreamStatus: 403 });
    expect(getFr24SummaryCallsToday()).toBe(1);
    expect(getFr24SummaryCallsTodayFor(ip)).toBe(1);
    await vi.waitFor(() => expect(rpcs()).toHaveLength(1));
  });
});

// With no settings the per-address limit is off: no visitor's address is put in its map, in either
// mode. The shared daily ceiling still counts every answered call.
describe('with no settings, the per-address limit keeps no address', () => {
  for (const mode of ['count', 'enforce']) {
    it(`${mode} mode: answered lookups from several addresses through all three functions leave no address tracked`, async () => {
      if (mode === 'count') delete process.env.FR24_SUMMARY_LIMIT_MODE;
      delete process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP;
      fr24FetchSpy((url) => (url.includes('/api/live/') ? { data: [] } : liveSummaryLeg('UA9801')));
      const tag = mode === 'count' ? 1 : 2;
      for (let i = 1; i <= 3; i++) {
        const times = createRes();
        await flightTimes(reqFrom(`192.0.2.${tag}${i}0`, { flight: `UA98${tag}${i}` }), times);
        expect(times.statusCode).toBe(200);
        const lookup = createRes();
        await fr24Flight(reqFrom(`192.0.2.${tag}${i}1`, { flight: `UA97${tag}${i}` }), lookup);
        expect(lookup.statusCode).toBe(200);
        const history = createRes();
        await aircraftHistory(reqFrom(`192.0.2.${tag}${i}2`, { reg: `N98${tag}${i}0` }), history);
        expect(history.statusCode).toBe(200);
      }
      expect(getFr24SummaryCallsToday()).toBe(9);
      expect(getFr24SummaryTrackedAddresses()).toBe(0);
    });
  }
});
