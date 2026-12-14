// FR24_SUMMARY_LIMIT_MODE=ceiling: the daily ceiling on flight-summary calls is applied exactly as
// "enforce" applies it (same counter, same reset, same behaviour when the shared total cannot be
// read or written), and everything else stays as in "count": the per-address limit, the
// flight-number and registration checks and flight-times' memory of "not found" are only counted
// and logged. Every request below runs on fresh modules, so the answers of the two modes can be
// compared request by request.
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { fakeSupabase } from './fixtures/fake-supabase.js';
import { isHost } from './helpers/url-host.js';
import { parseLimitMode } from '../src/lib/flight-lookup-checks.js';

const mocks = vi.hoisted(() => ({ getSupabaseAdmin: null, loadBoardsListingFlight: null }));
vi.mock(process.cwd() + '/api/_schedule-snapshots.ts', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    getSupabaseAdmin: (...args) => mocks.getSupabaseAdmin(...args),
    loadBoardsListingFlight: (...args) => mocks.loadBoardsListingFlight(...args),
  };
});

const NOW = Date.parse('2026-12-12T18:00:00Z');
const DAY = '2026-12-12';
const ENV_KEYS = ['FR24_SUMMARY_LIMIT_MODE', 'FR24_SUMMARY_DAILY_CALL_CAP', 'FR24_SUMMARY_PER_CLIENT_DAILY_CAP', 'SCHEDULE_OFFICIAL_FALLBACK_ENABLED'];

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

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

function liveSummaryLeg(flight) {
  return {
    data: [{
      fr24_id: 'x', flight, callsign: flight.replace(/^UA/, 'UAL'), type: 'B39M', reg: 'N37502',
      orig_icao: 'KORD', dest_icao: 'KSFO', dest_icao_actual: 'KSFO',
      datetime_takeoff: iso(Date.now() - 3_600_000), datetime_landed: null, flight_ended: false,
      first_seen: iso(Date.now() - 4_200_000), last_seen: iso(Date.now() - 60_000),
    }],
  };
}

function boardWithLeg(flightNum) {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    data: {
      flights: [{
        identification: { number: { default: flightNum }, callsign: `UAL${flightNum.slice(2)}` },
        airline: { code: { iata: 'UA' } },
        status: { generic: { status: { text: 'departed', diverted: false }, type: '' }, text: 'departed', icon: 'green', live: true },
        time: {
          scheduled: { departure: nowSec - 5400, arrival: nowSec + 10_800 },
          real: { departure: nowSec - 3600, arrival: null },
          estimated: { departure: nowSec - 3600, arrival: null },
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

/** Flights a hub board lists (a leg under way out of ORD); FR24 lists nothing for EMPTY. */
const BOARD_LEGS = new Set(['UA9411']);
const EMPTY = new Set(['UA9403', 'UA9413', 'DL100']);

const reply = (status, payload) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => payload,
  text: async () => JSON.stringify(payload),
});

let db;
let outside;
let logs;

/**
 * Fresh modules in `mode`: the three functions and the limits module, with FR24 and the database
 * stubbed. Settings are read on every request, so a test may change them between requests.
 */
async function load(mode, { cap, perClient } = {}) {
  for (const key of ENV_KEYS) delete process.env[key];
  if (mode !== undefined) process.env.FR24_SUMMARY_LIMIT_MODE = mode;
  if (cap !== undefined) process.env.FR24_SUMMARY_DAILY_CALL_CAP = String(cap);
  if (perClient !== undefined) process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = String(perClient);
  vi.restoreAllMocks();
  vi.setSystemTime(NOW);
  vi.resetModules();
  db = fakeSupabase();
  mocks.getSupabaseAdmin = vi.fn(async () => db.client);
  mocks.loadBoardsListingFlight = vi.fn(async (keys, flightNum) => {
    const { getStartOfHubDay } = await import('../src/lib/hubTz.js');
    const ordToday = `agg:ORD:departures:${getStartOfHubDay('ORD', 0)}`;
    const listed = BOARD_LEGS.has(flightNum) ? keys.filter((key) => key === ordToday) : [];
    return { boards: new Map(listed.map((key) => [key, boardWithLeg(flightNum)])), failed: false };
  });
  outside = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (!isHost(url, 'fr24api.flightradar24.com')) throw new Error(`unexpected fetch: ${url}`);
    const u = new URL(String(url));
    outside.push(u.pathname);
    if (u.pathname.includes('/api/live/')) return reply(200, { data: [] });
    if (u.searchParams.get('registrations')) return reply(200, { data: [] });
    const flight = u.searchParams.get('flights');
    return reply(200, EMPTY.has(flight) ? { data: [] } : liveSummaryLeg(flight));
  });
  logs = [];
  for (const level of ['log', 'warn', 'error']) {
    vi.spyOn(console, level).mockImplementation((...args) => logs.push(args.map(String).join(' ')));
  }
  const limits = await import('../api/_cost-state.js');
  const handlers = {
    'fr24-flight': (await import('../api/fr24-flight.js')).default,
    'aircraft-history': (await import('../api/aircraft-history.js')).default,
    'flight-times': (await import('../api/flight-times.js')).default,
  };
  let step = 0;
  /** One request; returns its answer and the FR24 paths it asked for. */
  const ask = async (fn, ip, query) => {
    step += 1;
    vi.setSystemTime(Math.max(Date.now(), NOW + step * 2_000));
    const before = outside.length;
    const res = createRes();
    await handlers[fn]({ method: 'GET', headers: { 'x-real-ip': ip }, query }, res);
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    return { status: res.statusCode, headers: res.headers, body: res.body, outside: outside.slice(before) };
  };
  return { ask, limits };
}

/** The same requests in count mode and in ceiling mode, each on fresh modules. */
async function bothModes(settings, run) {
  const count = await run(await load('count', settings));
  const ceiling = await run(await load('ceiling', settings));
  return { count, ceiling };
}

const seedCalls = (calls, day = DAY) => {
  db.state.feature_spend_daily = [{ feature: 'fr24-summary', day, usd: 0, calls, input_tokens: 0, output_tokens: 0 }];
};
const readsOfTotal = () => db.calls.filter((c) => c.table === 'feature_spend_daily' && c.op === 'select');
const line = (pattern) => logs.filter((l) => pattern.test(l));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  process.env.FR24_API_TOKEN = 'test-token';
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete process.env.FR24_API_TOKEN;
  for (const key of ENV_KEYS) delete process.env[key];
});

describe('the setting', () => {
  it('"ceiling" (surrounding spaces allowed) selects the ceiling alone; other spellings still mean count', async () => {
    expect(parseLimitMode('ceiling')).toBe('ceiling');
    expect(parseLimitMode(' ceiling ')).toBe('ceiling');
    for (const raw of ['Ceiling', 'CEILING', 'ceilings', 'ceiling enforce', 'cap']) {
      expect(parseLimitMode(raw), raw).toBe('count');
    }
    expect(parseLimitMode('enforce')).toBe('enforce');
    const { limits } = await load('ceiling');
    expect(limits.getFr24SummaryLimitMode()).toBe('ceiling');
  });

  it('.env.example documents the value next to the other two', () => {
    const envExample = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
    expect(envExample).toMatch(/^# Unset \(or any value but enforce or ceiling\) means count: nothing a visitor sees changes/m);
    expect(envExample).toMatch(/^# ceiling = apply the daily ceiling alone\b/m);
    expect(envExample).toMatch(/^# FR24_SUMMARY_LIMIT_MODE=count$/m);
  });
});

describe('ceiling mode: the daily ceiling', () => {
  it('the calls before the ceiling are answered as in count; the one that would pass it is refused with no outside call', async () => {
    const { count, ceiling } = await bothModes({ cap: 2 }, async ({ ask }) => [
      await ask('fr24-flight', '203.0.113.1', { flight: 'UA9401' }),
      await ask('aircraft-history', '203.0.113.2', { reg: 'N37401' }),
      await ask('fr24-flight', '203.0.113.3', { flight: 'UA9402' }),
    ]);
    expect(ceiling.slice(0, 2)).toEqual(count.slice(0, 2));
    expect(count[2].status).toBe(200);
    expect(ceiling[2].status).toBe(503);
    expect(ceiling[2].body).toMatchObject({ success: false, error: 'Flight lookup temporarily unavailable' });
    expect(ceiling[2].headers['Cache-Control']).toBe('no-store');
    expect(ceiling[2].outside).toEqual([]);
  });

  it('aircraft history at the ceiling: the same 503 as enforce mode, with the reason and reset time; an answer already cached is still served', async () => {
    const { ask } = await load('ceiling', { cap: 1 });
    expect((await ask('aircraft-history', '203.0.113.10', { reg: 'N37410' })).status).toBe(200);
    const refused = await ask('aircraft-history', '203.0.113.11', { reg: 'N37411' });
    expect(refused.status).toBe(503);
    expect(refused.body).toEqual({
      success: false,
      error: 'Aircraft history temporarily unavailable',
      reason: 'daily-ceiling',
      resetsAt: '2026-12-13T00:00:00.000Z',
    });
    expect(refused.headers['Cache-Control']).toBe('no-store');
    expect(refused.outside).toEqual([]);
    const cached = await ask('aircraft-history', '203.0.113.12', { reg: 'N37410' });
    expect(cached.status).toBe(200);
    expect(cached.body.cached).toBe(true);
  });

  it('flight times at the ceiling: a board leg is answered from the board alone, as for officialFallback=0', async () => {
    const { ask } = await load('ceiling', { cap: 0 });
    const atCeiling = await ask('flight-times', '203.0.113.20', { flight: 'UA9411' });
    const boardOnly = await ask('flight-times', '203.0.113.21', { flight: 'UA9411', officialFallback: '0' });
    expect(atCeiling.status).toBe(200);
    expect(atCeiling.body.source).toBe('schedule-cache');
    expect(atCeiling.outside).toEqual([]);
    expect(atCeiling.body).toEqual(boardOnly.body);
    expect(atCeiling.headers).toEqual(boardOnly.headers);
  });

  it('flight times at the ceiling with no board leg: the 404 of count mode, remembered nowhere', async () => {
    const { count, ceiling } = await bothModes({ cap: 0 }, async ({ ask }) => [
      await ask('flight-times', '203.0.113.22', { flight: 'UA9413' }),
      await ask('flight-times', '203.0.113.23', { flight: 'UA9413' }),
    ]);
    for (const answer of ceiling) {
      expect(answer.status).toBe(404);
      expect(answer.body).toEqual(count[0].body);
      expect(answer.headers).toEqual(count[0].headers);
      expect(answer.headers['Cache-Control']).toBeUndefined();
      expect(answer.outside).toEqual([]);
    }
  });

  it('a daily ceiling of 0 refuses every call without reading the shared total', async () => {
    const { limits } = await load('ceiling', { cap: 0 });
    expect(await limits.reserveFr24SummaryCall('203.0.113.30')).toBeNull();
    expect(db.calls).toEqual([]);
  });

  it('waits for the shared total like enforce mode, and lets exactly one of twenty simultaneous calls take the last place', async () => {
    const { limits } = await load('ceiling', { cap: 5 });
    seedCalls(4);
    const bookings = await Promise.all(
      Array.from({ length: 20 }, (_, i) => limits.reserveFr24SummaryCall(`203.0.113.${i + 40}`)),
    );
    expect(bookings.filter(Boolean)).toHaveLength(1);
    expect(readsOfTotal()).toHaveLength(1);
    expect(limits.getFr24SummaryCallsToday()).toBe(5);
  });

  it('logs one "ceiling reached" line a day, and no "would have limited" line for the ceiling', async () => {
    const { limits } = await load('ceiling', { cap: 1 });
    seedCalls(1);
    expect(await limits.reserveFr24SummaryCall('203.0.113.60')).toBeNull();
    expect(await limits.reserveFr24SummaryCall('203.0.113.61')).toBeNull();
    expect(line(/flight-summary daily ceiling reached/)).toHaveLength(1);
    expect(line(/daily ceiling would have limited/)).toEqual([]);
  });
});

describe('ceiling mode: the reset', () => {
  it('after the UTC day changes, the first call is answered again', async () => {
    const { ask } = await load('ceiling', { cap: 1 });
    mocks.getSupabaseAdmin = vi.fn(async () => null);
    vi.setSystemTime(Date.parse('2026-12-12T23:58:00Z'));
    expect((await ask('fr24-flight', '203.0.113.70', { flight: 'UA9470' })).status).toBe(200);
    expect((await ask('fr24-flight', '203.0.113.71', { flight: 'UA9471' })).status).toBe(503);
    vi.setSystemTime(Date.parse('2026-12-13T00:00:30Z'));
    const next = await ask('fr24-flight', '203.0.113.72', { flight: 'UA9472' });
    expect(next.status).toBe(200);
    expect(next.body.success).toBe(true);
  });
});

// The same as enforce mode (tests/fr24-summary-ceiling.test.js): a shared total that cannot be read
// or written does not stop lookups. This instance carries on with its own count, so the ceiling then
// holds for each instance on its own.
describe('ceiling mode: a shared total that cannot be read or written', () => {
  it('cannot be read: lookups go on, and this instance refuses once its own count reaches the ceiling', async () => {
    const { limits } = await load('ceiling', { cap: 2 });
    db = fakeSupabase({ failures: { 'feature_spend_daily.select': { code: '57014', message: 'statement timeout' } } });
    const first = await limits.reserveFr24SummaryCall('203.0.113.80');
    const second = await limits.reserveFr24SummaryCall('203.0.113.81');
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    await first.commit();
    await second.commit();
    expect(await limits.reserveFr24SummaryCall('203.0.113.82')).toBeNull();
    expect(db.calls.filter((c) => c.rpc)).toHaveLength(2);
  });

  it('cannot be written: the total read still counts, and this instance adds its own calls to it', async () => {
    const { limits } = await load('ceiling', { cap: 3 });
    db = fakeSupabase({ failures: { 'rpc.increment_feature_spend': { code: '57014', message: 'statement timeout' } } });
    seedCalls(1);
    for (const ip of ['203.0.113.83', '203.0.113.84']) {
      const booking = await limits.reserveFr24SummaryCall(ip);
      expect(booking).not.toBeNull();
      await booking.commit();
    }
    expect(await limits.reserveFr24SummaryCall('203.0.113.85')).toBeNull();
    expect(db.state.feature_spend_daily[0].calls).toBe(1);
    expect(line(/fr24-summary ceiling increment failed/)).toHaveLength(2);
  });

  it('no database at all: lookups go on with this instance\'s own count', async () => {
    const { ask } = await load('ceiling', { cap: 1 });
    mocks.getSupabaseAdmin = vi.fn(async () => null);
    expect((await ask('fr24-flight', '203.0.113.86', { flight: 'UA9486' })).status).toBe(200);
    expect((await ask('fr24-flight', '203.0.113.87', { flight: 'UA9487' })).status).toBe(503);
  });
});

describe('ceiling mode: everything else as in count mode', () => {
  it("another airline's flight number and a non-US registration are looked up exactly as in count", async () => {
    const { count, ceiling } = await bothModes({}, async ({ ask }) => [
      await ask('fr24-flight', '203.0.113.90', { flight: 'DL100' }),
      await ask('aircraft-history', '203.0.113.91', { reg: 'JA873A' }),
      await ask('aircraft-history', '203.0.113.92', { reg: 'N12' }),
    ]);
    expect(ceiling).toEqual(count);
    expect(ceiling[0].status).toBe(404);
    expect(ceiling[0].outside).toHaveLength(2);
    expect(ceiling[1].status).toBe(200);
    expect(ceiling[2].status).toBe(400);
    expect(line(/fr24-flight in count mode would have refused a flight number/)).toHaveLength(1);
    expect(line(/aircraft-history in count mode would have refused a registration/)).toHaveLength(1);
  });

  it('a "not found" is asked again, as in count', async () => {
    const { count, ceiling } = await bothModes({}, async ({ ask }) => [
      await ask('flight-times', '203.0.113.93', { flight: 'UA9403' }),
      await ask('flight-times', '203.0.113.94', { flight: 'UA9403' }),
    ]);
    expect(ceiling).toEqual(count);
    expect(ceiling.map((a) => a.status)).toEqual([404, 404]);
    expect(ceiling[1].outside).toEqual(['/api/flight-summary/light']);
    expect(ceiling[1].headers['Cache-Control']).toBeUndefined();
  });

  it('the per-address setting refuses nothing: it is counted and logged once, as in count', async () => {
    const ip = '203.0.113.95';
    const { count, ceiling } = await bothModes({ perClient: 1 }, async ({ ask }) => [
      await ask('fr24-flight', ip, { flight: 'UA9405' }),
      await ask('fr24-flight', ip, { flight: 'UA9406' }),
      await ask('aircraft-history', ip, { reg: 'N37406' }),
      await ask('flight-times', ip, { flight: 'UA9411' }),
    ]);
    expect(ceiling).toEqual(count);
    expect(ceiling.map((a) => a.status)).toEqual([200, 200, 200, 200]);
    expect(ceiling[3].body.source).toBe('schedule-cache+fr24');
    const lines = line(/per-address limit would have limited/);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain(ip);
  });

  it('an address past the per-address setting still waits for the shared total, and only the ceiling refuses it', async () => {
    const { limits } = await load('ceiling', { cap: 5, perClient: 1 });
    const first = await limits.reserveFr24SummaryCall('203.0.113.96');
    await first.commit();
    const allowed = {};
    expect(await limits.reserveFr24SummaryCall('203.0.113.96', allowed)).not.toBeNull();
    expect(allowed.refusedBy).toBeUndefined();

    seedCalls(5);
    vi.setSystemTime(NOW + 61_000);
    const refused = {};
    expect(await limits.reserveFr24SummaryCall('203.0.113.96', refused)).toBeNull();
    expect(refused.refusedBy).toBe('ceiling');
  });
});

describe('ceiling mode: the refusal says why, and when the count resets', () => {
  it('fr24-flight: the same 503 and no-store, with the reason and the start of the next UTC day', async () => {
    const { ask } = await load('ceiling', { cap: 1 });
    expect((await ask('fr24-flight', '203.0.113.100', { flight: 'UA9500' })).status).toBe(200);
    const refused = await ask('fr24-flight', '203.0.113.101', { flight: 'UA9501' });
    expect(refused.status).toBe(503);
    expect(refused.headers['Cache-Control']).toBe('no-store');
    expect(refused.body).toEqual({
      success: false,
      error: 'Flight lookup temporarily unavailable',
      reason: 'daily-ceiling',
      resetsAt: '2026-12-13T00:00:00.000Z',
    });
    expect(refused.outside).toEqual([]);
  });

  it('the reset time is the end of the UTC day the count belongs to', async () => {
    const { ask } = await load('ceiling', { cap: 1 });
    mocks.getSupabaseAdmin = vi.fn(async () => null);
    vi.setSystemTime(Date.parse('2026-12-13T23:59:00Z'));
    await ask('fr24-flight', '203.0.113.102', { flight: 'UA9502' });
    expect((await ask('fr24-flight', '203.0.113.103', { flight: 'UA9503' })).body.resetsAt).toBe('2026-12-14T00:00:00.000Z');
  });

  it('a daily ceiling of 0 never resets, so its answers name no reason or time', async () => {
    const { ask } = await load('ceiling', { cap: 0 });
    const refused = await ask('fr24-flight', '203.0.113.104', { flight: 'UA9504' });
    expect(refused.status).toBe(503);
    expect(refused.body).toEqual({ success: false, error: 'Flight lookup temporarily unavailable' });
    const history = await ask('aircraft-history', '203.0.113.107', { reg: 'N37507' });
    expect(history.status).toBe(503);
    expect(history.body).toEqual({ success: false, error: 'Aircraft history temporarily unavailable' });
  });

  it('enforce mode answers its refusals as before, with no reason or time', async () => {
    const { ask } = await load('enforce', { cap: 1 });
    await ask('fr24-flight', '203.0.113.105', { flight: 'UA9505' });
    const refused = await ask('fr24-flight', '203.0.113.106', { flight: 'UA9506' });
    expect(refused.status).toBe(503);
    expect(refused.body).toEqual({ success: false, error: 'Flight lookup temporarily unavailable' });
    const history = await ask('aircraft-history', '203.0.113.108', { reg: 'N37508' });
    expect(history.status).toBe(503);
    expect(history.body).toEqual({ success: false, error: 'Aircraft history temporarily unavailable' });
  });
});
