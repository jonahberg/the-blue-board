// flight-times source chain: hub boards (schedule-cache) first, then the FR24 official API as an
// overlay or, when no board lists the flight, on its own. The FR24 tier is a paid call: ON by
// default, and it must respect the isOfficialFr24Enabled() kill switch
// (SCHEDULE_OFFICIAL_FALLBACK_ENABLED=false turns it off). Only when every tier fails does the
// endpoint answer success:false, with a reason.
// Leg choice and the board+FR24 merge are in flight-times-leg.test.js.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const snapshotMocks = vi.hoisted(() => {
  const mocks = {
    loadScheduleSnapshot: vi.fn(async () => null),
    saveScheduleSnapshot: vi.fn(async () => {}),
    getSupabaseAdmin: vi.fn(async () => null),
  };
  // flight-times reads a day's boards in one batch (loadBoardsListingFlight); answer the batch
  // board by board from the per-key mock each test sets up.
  mocks.loadBoardsListingFlight = vi.fn(async (keys) => {
    const boards = new Map();
    for (const key of keys) {
      const snapshot = await mocks.loadScheduleSnapshot(key);
      if (snapshot) boards.set(key, snapshot);
    }
    return { boards, failed: false };
  });
  return mocks;
});

vi.mock(process.cwd() + '/api/_schedule-snapshots.ts', () => snapshotMocks);

import handler, { __resetFlightTimesCache } from '../api/flight-times.js';
import { getStartOfHubDay, getHubLocalDate } from '../src/lib/hubTz.js';
import { resetMirroredQuotaBlock } from '../api/_cost-state.js';
import { isHost } from './helpers/url-host.js';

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

// Distinct IPs keep each test clear of the 30 req/min per-IP limiter.
let reqCounter = 0;
function createReq(flight) {
  reqCounter++;
  return {
    method: 'GET',
    headers: { origin: 'http://localhost:3000', 'x-real-ip': `10.0.0.${reqCounter}` },
    query: { flight },
  };
}

// flight-summary/light's real FLAT shape, for a leg airborne right now (took off an hour ago,
// last heard a minute ago). FR24 only ever lists legs that have operated.
const isoAgo = (ms) => new Date(Date.now() - ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const FR24_SUMMARY = {
  data: [{
    fr24_id: 'x', flight: 'UA9002', callsign: 'UAL9002', type: 'B39M', reg: 'N37502',
    orig_icao: 'KORD', dest_icao: 'KSFO', dest_icao_actual: 'KSFO',
    datetime_takeoff: isoAgo(3_600_000), datetime_landed: null, flight_ended: false,
    first_seen: isoAgo(4_200_000), last_seen: isoAgo(60_000),
  }],
};

function scheduleSnapshotRow(flightNum, schedDep, estDep, realDep, schedArr) {
  return {
    data: {
      flights: [{
        identification: { number: { default: flightNum }, callsign: `UAL${flightNum.slice(2)}` },
        airline: { code: { iata: 'UA' } },
        status: { generic: { status: { text: 'delayed', diverted: false }, type: '' }, text: 'delayed', icon: 'yellow', live: false },
        time: {
          scheduled: { departure: schedDep, arrival: schedArr },
          real: { departure: realDep, arrival: null },
          estimated: { departure: estDep, arrival: null },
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

describe('flight-times fallback chain (#1)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // F138: the handler's response cache, snapshot memo and rate-limit log are module state;
    // without this reset a test that reused a flight number passed or failed by run order.
    __resetFlightTimesCache();
    snapshotMocks.loadScheduleSnapshot.mockReset();
    snapshotMocks.loadScheduleSnapshot.mockResolvedValue(null);
    // F038: this endpoint now checks the shared cross-instance FR24 quota block before its FR24
    // tier; reset it so a 402 recorded elsewhere never leaks into these fallback-chain tests.
    resetMirroredQuotaBlock();
  });

  afterEach(() => {
    delete process.env.FR24_API_TOKEN;
    delete process.env.SCHEDULE_OFFICIAL_FALLBACK_ENABLED;
  });

  it('no board lists the flight → FR24 answers on its own (source: fr24)', async () => {
    process.env.FR24_API_TOKEN = 'test-token';
    const calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      calls.push(String(url));
      if (isHost(url, 'fr24api.flightradar24.com')) {
        return { ok: true, status: 200, json: async () => FR24_SUMMARY };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    const res = createRes();
    await handler(createReq('UA9002'), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.source).toBe('fr24');
    expect(res.body.origin.iata).toBe('ORD');
    expect(calls.some((u) => isHost(u, 'fr24api.flightradar24.com'))).toBe(true);
  });

  it('kill switch on (SCHEDULE_OFFICIAL_FALLBACK_ENABLED=false) → FR24 is NEVER called', async () => {
    process.env.FR24_API_TOKEN = 'test-token';
    process.env.SCHEDULE_OFFICIAL_FALLBACK_ENABLED = 'false';
    const calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      calls.push(String(url));
      return { ok: true, status: 200, json: async () => FR24_SUMMARY };
    });
    const res = createRes();
    await handler(createReq('UA9003'), res);
    // No snapshots either → honest all-sources-failed, but the paid API was never touched.
    expect(calls.some((u) => isHost(u, 'fr24api.flightradar24.com'))).toBe(false);
    expect(res.statusCode).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('schedule-cache tier: serves sched/est/real times from a persisted hub board snapshot', async () => {
    // No FR24 token → chain skips straight to the snapshot layer.
    const schedDep = 1_751_500_000;
    const estDep = schedDep + 10_000;
    const realDep = schedDep + 10_060;
    const schedArr = schedDep + 15_000;
    const ordKey = `agg:ORD:departures:${getStartOfHubDay('ORD', 0)}`;
    snapshotMocks.loadScheduleSnapshot.mockImplementation(async (key) =>
      key === ordKey ? scheduleSnapshotRow('UA9004', schedDep, estDep, realDep, schedArr) : null
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      throw new Error(`paid/upstream fetch must not happen: ${url}`);
    });
    const res = createRes();
    await handler(createReq('UA9004'), res);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.source).toBe('schedule-cache');
    expect(res.body.flight).toBe('UA9004');
    expect(res.body.origin.iata).toBe('ORD');
    expect(res.body.destination.iata).toBe('SFO');
    expect(res.body.departure.gate.scheduled).toBe(new Date(schedDep * 1000).toISOString());
    expect(res.body.departure.gate.estimated).toBe(new Date(estDep * 1000).toISOString());
    expect(res.body.departure.gate.actual).toBe(new Date(realDep * 1000).toISOString());
    expect(res.body.arrival.gate.scheduled).toBe(new Date(schedArr * 1000).toISOString());
    expect(res.body.aircraft).toBe('Boeing 737 MAX 9');
  });

  it('all sources failed → success:false with a clear reason (and only then)', async () => {
    process.env.FR24_API_TOKEN = 'test-token';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (
      { ok: false, status: 500, json: async () => ({}), text: async () => '' }
    ));
    const res = createRes();
    await handler(createReq('UA9005'), res);
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: 'No flight data available',
      reason: 'schedule-cache and fr24 tiers unavailable',
    });
  });

  it('kill switch on with a board → schedule-cache answers and FR24 is never called', async () => {
    process.env.FR24_API_TOKEN = 'test-token';
    process.env.SCHEDULE_OFFICIAL_FALLBACK_ENABLED = '0';
    const schedDep = 1_751_500_000;
    const ordKey = `agg:ORD:departures:${getStartOfHubDay('ORD', 0)}`;
    snapshotMocks.loadScheduleSnapshot.mockImplementation(async (key) =>
      key === ordKey ? scheduleSnapshotRow('UA9006', schedDep, null, null, schedDep + 14400) : null
    );
    const calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      calls.push(String(url));
      return { ok: true, status: 200, json: async () => FR24_SUMMARY };
    });
    const res = createRes();
    await handler(createReq('UA9006'), res);
    expect(calls).toEqual([]);
    expect(res.statusCode).toBe(200);
    expect(res.body.source).toBe('schedule-cache');
  });

  // ── F001: every tier must expose a real `registration` field (separate from the
  // human-readable aircraft TYPE string) so the client stops mis-treating the type
  // as a tail number. ──
  it('FR24 tier returns registration (tail) distinct from the aircraft type', async () => {
    process.env.FR24_API_TOKEN = 'test-token';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (isHost(url, 'fr24api.flightradar24.com')) {
        return { ok: true, status: 200, json: async () => FR24_SUMMARY };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    const res = createRes();
    await handler(createReq('UA9002'), res);
    expect(res.body.source).toBe('fr24');
    expect(res.body.registration).toBe('N37502'); // the tail
    expect(res.body.aircraft).toBe('B39M');       // the type, unchanged
  });

  it('schedule-cache tier returns registration from aircraft.registration', async () => {
    const schedDep = 1_751_500_000;
    const ordKey = `agg:ORD:departures:${getStartOfHubDay('ORD', 0)}`;
    snapshotMocks.loadScheduleSnapshot.mockImplementation(async (key) =>
      key === ordKey ? scheduleSnapshotRow('UA9007', schedDep, null, null, schedDep + 14400) : null
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      throw new Error(`paid/upstream fetch must not happen: ${url}`);
    });
    const res = createRes();
    await handler(createReq('UA9007'), res);
    expect(res.body.source).toBe('schedule-cache');
    expect(res.body.registration).toBe('N37502');
    expect(res.body.aircraft).toBe('Boeing 737 MAX 9'); // type, unchanged
  });

  // ── F005/F013: optional date param drives WHICH day's board the schedule-cache
  // tier reads. Without it, today wins; with a tomorrow date, tomorrow's board wins. ──
  it('date param selects tomorrow\'s board over today\'s for the same flight number', async () => {
    // Real-clock times: boards rank legs by where they are NOW, so a leg on today's board must
    // be today's (a year-old epoch on today's board is a state production cannot produce).
    const todayDep = Math.floor(Date.now() / 1000) + 2 * 3600;
    const tomorrowDep = todayDep + 86_400;
    const todayKey = `agg:ORD:departures:${getStartOfHubDay('ORD', 0)}`;
    const tomorrowKey = `agg:ORD:departures:${getStartOfHubDay('ORD', 1)}`;
    snapshotMocks.loadScheduleSnapshot.mockImplementation(async (key) => {
      if (key === todayKey) return scheduleSnapshotRow('UA9008', todayDep, null, null, todayDep + 14400);
      if (key === tomorrowKey) return scheduleSnapshotRow('UA9008', tomorrowDep, null, null, tomorrowDep + 14400);
      return null;
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      throw new Error(`paid/upstream fetch must not happen: ${url}`);
    });

    // No date → today's leg.
    const resToday = createRes();
    await handler(createReq('UA9008'), resToday);
    expect(resToday.body.source).toBe('schedule-cache');
    expect(resToday.body.departure.gate.scheduled).toBe(new Date(todayDep * 1000).toISOString());

    // date = ORD-local tomorrow → tomorrow's leg.
    const d = getHubLocalDate('ORD', getStartOfHubDay('ORD', 1) * 1000);
    const tomorrowDate = `${d.year}-${d.month}-${d.day}`;
    const reqTomorrow = createReq('UA9008');
    reqTomorrow.query.date = tomorrowDate;
    const resTomorrow = createRes();
    await handler(reqTomorrow, resTomorrow);
    expect(resTomorrow.body.source).toBe('schedule-cache');
    expect(resTomorrow.body.departure.gate.scheduled).toBe(new Date(tomorrowDep * 1000).toISOString());
  });
});

// A flight no board lists and FR24 cannot place is answered 404. That answer is remembered like a
// found one: for a minute, under the same key (official-tier flag included), and the network cache
// may hold it for the same minute.
describe('enforce mode: flight-times remembers "not found" for 60 seconds', () => {
  const NOT_FOUND = {
    success: false,
    error: 'No flight data available',
    reason: 'schedule-cache and fr24 tiers unavailable',
  };
  let fr24Body;
  let fr24Calls;

  beforeEach(() => {
    vi.restoreAllMocks();
    __resetFlightTimesCache();
    snapshotMocks.loadScheduleSnapshot.mockReset();
    snapshotMocks.loadScheduleSnapshot.mockResolvedValue(null);
    resetMirroredQuotaBlock();
    process.env.FR24_API_TOKEN = 'test-token';
    process.env.FR24_SUMMARY_LIMIT_MODE = 'enforce';
    fr24Body = { data: [] };
    fr24Calls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (isHost(url, 'fr24api.flightradar24.com')) {
        fr24Calls++;
        return { ok: true, status: 200, json: async () => fr24Body };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.FR24_API_TOKEN;
    delete process.env.FR24_SUMMARY_LIMIT_MODE;
  });

  it('answers a repeat from memory with the same 404 and a 60-second network cache', async () => {
    const first = createRes();
    await handler(createReq('UA9101'), first);
    expect(first.statusCode).toBe(404);
    expect(first.body).toEqual(NOT_FOUND);
    expect(first.headers['Cache-Control']).toBe('s-maxage=60');
    expect(fr24Calls).toBe(1);

    const again = createRes();
    await handler(createReq('UA9101'), again);
    expect(again.statusCode).toBe(404);
    expect(again.body).toEqual(NOT_FOUND);
    expect(again.headers['Cache-Control']).toBe('s-maxage=60');
    expect(fr24Calls).toBe(1);
  });

  it('a flight that appears a minute later is found a minute later', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = createRes();
    await handler(createReq('UA9102'), first);
    expect(first.statusCode).toBe(404);

    fr24Body = { data: [{ ...FR24_SUMMARY.data[0], flight: 'UA9102', callsign: 'UAL9102' }] };
    vi.setSystemTime(Date.now() + 30_000);
    const within = createRes();
    await handler(createReq('UA9102'), within);
    expect(within.statusCode).toBe(404);
    expect(fr24Calls).toBe(1);

    vi.setSystemTime(Date.now() + 31_000);
    const later = createRes();
    await handler(createReq('UA9102'), later);
    expect(later.statusCode).toBe(200);
    expect(later.body.source).toBe('fr24');
    expect(fr24Calls).toBe(2);
  });

  it('a failed FR24 call is not remembered: the same 404, kept by no cache, and the next request finds the flight', async () => {
    let fail = true;
    globalThis.fetch.mockImplementation(async (url) => {
      if (!isHost(url, 'fr24api.flightradar24.com')) throw new Error(`unexpected fetch: ${url}`);
      fr24Calls++;
      if (fail) return { ok: false, status: 500, json: async () => ({}), text: async () => 'upstream error' };
      return { ok: true, status: 200, json: async () => ({ data: [{ ...FR24_SUMMARY.data[0], flight: 'UA9104', callsign: 'UAL9104' }] }) };
    });
    const first = createRes();
    await handler(createReq('UA9104'), first);
    expect(first.statusCode).toBe(404);
    expect(first.body).toEqual(NOT_FOUND);
    expect(first.headers['Cache-Control']).toBe('no-store');

    fail = false;
    const next = createRes();
    await handler(createReq('UA9104'), next);
    expect(next.statusCode).toBe(200);
    expect(next.body.source).toBe('fr24');
    expect(fr24Calls).toBe(2);
  });

  it('an FR24 call that never answered (network error) is not remembered either', async () => {
    let fail = true;
    globalThis.fetch.mockImplementation(async (url) => {
      if (!isHost(url, 'fr24api.flightradar24.com')) throw new Error(`unexpected fetch: ${url}`);
      fr24Calls++;
      if (fail) throw new TypeError('fetch failed');
      return { ok: true, status: 200, json: async () => ({ data: [{ ...FR24_SUMMARY.data[0], flight: 'UA9105', callsign: 'UAL9105' }] }) };
    });
    const first = createRes();
    await handler(createReq('UA9105'), first);
    expect(first.statusCode).toBe(404);
    expect(first.body).toEqual(NOT_FOUND);
    expect(first.headers['Cache-Control']).toBe('no-store');

    fail = false;
    const next = createRes();
    await handler(createReq('UA9105'), next);
    expect(next.statusCode).toBe(200);
    expect(fr24Calls).toBe(2);
  });

  it('a "not found" with FR24 correctly not asked (switched off) is still remembered', async () => {
    process.env.SCHEDULE_OFFICIAL_FALLBACK_ENABLED = 'false';
    try {
      const first = createRes();
      await handler(createReq('UA9106'), first);
      expect(first.statusCode).toBe(404);
      expect(first.headers['Cache-Control']).toBe('s-maxage=60');
      const boardReads = snapshotMocks.loadBoardsListingFlight.mock.calls.length;
      const again = createRes();
      await handler(createReq('UA9106'), again);
      expect(again.statusCode).toBe(404);
      expect(snapshotMocks.loadBoardsListingFlight.mock.calls.length).toBe(boardReads); // answered from memory
      expect(fr24Calls).toBe(0);
    } finally {
      delete process.env.SCHEDULE_OFFICIAL_FALLBACK_ENABLED;
    }
  });

  it('keeps the official-tier flag in the key: a board-only "not found" is not served to a caller that allows FR24', async () => {
    const boardOnly = createReq('UA9103');
    boardOnly.query.officialFallback = '0';
    const first = createRes();
    await handler(boardOnly, first);
    expect(first.statusCode).toBe(404);
    expect(fr24Calls).toBe(0);

    fr24Body = { data: [{ ...FR24_SUMMARY.data[0], flight: 'UA9103', callsign: 'UAL9103' }] };
    const withFr24 = createRes();
    await handler(createReq('UA9103'), withFr24);
    expect(withFr24.statusCode).toBe(200);
    expect(fr24Calls).toBe(1);
  });
});

// Count mode (FR24_SUMMARY_LIMIT_MODE unset, the default): a "not found" answer is not remembered.
// The function answers as before the memory existed, and only counts each not-found answer enforce
// mode would have remembered.
describe('count mode: flight-times answers "not found" as before, and counts what it would have remembered', () => {
  const NOT_FOUND = {
    success: false,
    error: 'No flight data available',
    reason: 'schedule-cache and fr24 tiers unavailable',
  };
  let fr24Calls;
  let fail;

  beforeEach(() => {
    vi.restoreAllMocks();
    __resetFlightTimesCache();
    snapshotMocks.loadScheduleSnapshot.mockReset();
    snapshotMocks.loadScheduleSnapshot.mockResolvedValue(null);
    resetMirroredQuotaBlock();
    process.env.FR24_API_TOKEN = 'test-token';
    delete process.env.FR24_SUMMARY_LIMIT_MODE;
    fr24Calls = 0;
    fail = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (!isHost(url, 'fr24api.flightradar24.com')) throw new Error(`unexpected fetch: ${url}`);
      fr24Calls++;
      if (fail) return { ok: false, status: 500, json: async () => ({}), text: async () => 'upstream error' };
      return { ok: true, status: 200, json: async () => ({ data: [] }) };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.FR24_API_TOKEN;
  });

  it('answers a repeat with the same 404 and no cache header, asking FR24 again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 2; i++) {
      const res = createRes();
      await handler(createReq('UA9121'), res);
      expect(res.statusCode).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
      expect(res.headers['Cache-Control']).toBeUndefined();
    }
    expect(fr24Calls).toBe(2);
  });

  it('answers a flight FR24 finds as before: the same 60-second network cache, then from memory', async () => {
    globalThis.fetch.mockImplementation(async (url) => {
      if (!isHost(url, 'fr24api.flightradar24.com')) throw new Error(`unexpected fetch: ${url}`);
      fr24Calls++;
      return { ok: true, status: 200, json: async () => ({ data: [{ ...FR24_SUMMARY.data[0], flight: 'UA9125', callsign: 'UAL9125' }] }) };
    });
    const first = createRes();
    await handler(createReq('UA9125'), first);
    expect(first.statusCode).toBe(200);
    expect(first.body.source).toBe('fr24');
    expect(first.headers['Cache-Control']).toBe('s-maxage=60, stale-while-revalidate=300');
    const again = createRes();
    await handler(createReq('UA9125'), again);
    expect(again.statusCode).toBe(200);
    expect(again.body.cached).toBe(true);
    expect(again.headers['Cache-Control']).toBe('s-maxage=60, stale-while-revalidate=300');
    expect(fr24Calls).toBe(1);
  });

  it('answers its own input check as before: a five-digit number is looked up, a non-United number and a missing one get 400', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const five = createRes();
    await handler(createReq('UA12345'), five);
    expect(five.statusCode).toBe(404);
    expect(five.body).toEqual(NOT_FOUND);
    const other = createRes();
    await handler(createReq('DL100'), other);
    expect(other.statusCode).toBe(400);
    expect(other.body).toEqual({ success: false, error: 'Invalid flight number' });
    const missing = createRes();
    await handler({ method: 'GET', headers: { 'x-real-ip': '10.9.9.9' }, query: {} }, missing);
    expect(missing.statusCode).toBe(400);
    expect(missing.body).toEqual({ success: false, error: 'Missing flight parameter' });
  });

  it('answers a failed FR24 call with the same 404 and no cache header', async () => {
    fail = true;
    const res = createRes();
    await handler(createReq('UA9122'), res);
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
    expect(res.headers['Cache-Control']).toBeUndefined();
  });

  it('counts each not-found answer enforce mode would have remembered, in at most one line a minute, with no address or flight number', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-12T18:00:00Z'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tallyLines = () => warn.mock.calls.map((args) => String(args[0])).filter((line) => /in count mode would have/.test(line));
    const ask = async (seconds, flight = 'UA9123') => {
      vi.setSystemTime(Date.parse('2026-12-12T18:00:00Z') + seconds * 1000);
      const req = createReq(flight);
      await handler(req, createRes());
      return req.headers['x-real-ip'];
    };
    const ip = await ask(0);
    await ask(10);
    await ask(20);
    fail = true;
    await ask(30, 'UA9124'); // a failed call: enforce mode would not have remembered it either
    fail = false;
    expect(tallyLines()).toEqual(['flight-times in count mode would have remembered a not-found answer for a minute 1 time since 2026-12-12T18:00:00.000Z']);
    await ask(61);
    expect(tallyLines()).toHaveLength(2);
    expect(tallyLines()[1]).toBe('flight-times in count mode would have remembered a not-found answer for a minute 3 times since 2026-12-12T18:00:10.000Z');
    for (const line of tallyLines()) {
      expect(line).not.toContain(ip);
      expect(line).not.toContain('UA9123');
    }
  });
});

// v1.11.3: the watch-alerts cron resolves flights through this schedule-cache tier, straight from
// the persisted board snapshot — /api/schedule's serve path never sees these rows. A row that says
// "arrived" at a time still ahead of the clock is exactly what would push a false "Landed".
describe('schedule-cache tier never reports an arrival that has not happened (Oct 3 2026)', () => {
  const FIXTURE = JSON.parse(
    readFileSync(resolve(process.cwd(), 'tests/fixtures/ord-2026-10-03-future-actuals.json'), 'utf8'),
  );
  const rows = (id) => FIXTURE.arrivals.flights.filter((f) => f.identification.number.default === id);

  beforeEach(() => {
    vi.restoreAllMocks();
    __resetFlightTimesCache();
    snapshotMocks.loadScheduleSnapshot.mockReset();
    resetMirroredQuotaBlock();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => vi.useRealTimers());

  function serveArrivals(flights) {
    const arrKey = `agg:ORD:arrivals:${getStartOfHubDay('ORD', 0)}`;
    snapshotMocks.loadScheduleSnapshot.mockImplementation(async (key) =>
      key === arrKey ? { data: { flights, total: flights.length }, refreshedAt: Date.now() - 600_000 } : null,
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      throw new Error(`paid/upstream fetch must not happen: ${url}`);
    });
  }

  it("answers today's UA2113, not yesterday's date-shifted 'arrived' leg", async () => {
    // 17:00Z: today's UA2113 has not left LAX. The shifted row claims it arrived at 22:55Z.
    vi.setSystemTime(new Date('2026-10-03T17:00:00Z'));
    serveArrivals(rows('UA2113'));
    const res = createRes();
    await handler(createReq('UA2113'), res);
    expect(res.body.source).toBe('schedule-cache');
    expect(res.body.status).not.toBe('landed');
    expect(res.body.arrival.gate.actual).toBe('');
    expect(res.body.departure.gate.scheduled).toBe('2026-10-03T17:44:00.000Z');
  });

  it('reports UA4422 en route until its reported gate arrival is actually behind us', async () => {
    vi.setSystemTime(new Date('2026-10-03T17:55:14Z'));
    serveArrivals(rows('UA4422'));
    const early = createRes();
    await handler(createReq('UA4422'), early);
    expect(early.body.status).toBe('en-route');
    expect(early.body.arrival.gate.actual).toBe('');
    expect(early.body.arrival.gate.estimated).toBe('2026-10-03T18:03:00.000Z');

    __resetFlightTimesCache();
    vi.setSystemTime(new Date('2026-10-03T18:10:00Z'));
    const later = createRes();
    await handler(createReq('UA4422'), later);
    expect(later.body.status).toBe('landed');
    expect(later.body.arrival.gate.actual).toBe('2026-10-03T18:03:00.000Z');
  });
});
