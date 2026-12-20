// What /api/fr24-flight, /api/aircraft-history and /api/flight-times answer under each
// FR24_SUMMARY_LIMIT_MODE that existed before the "ceiling" value: unset, "count", an unknown word
// and "enforce". One fixed set of requests runs through all three functions in each mode, and every
// answer is compared with tests/fixtures/fr24-summary-modes-answers.json, which was recorded from the
// code as it was before that value was added. Status, headers, body, the outside calls, the database
// calls and the log lines must all stay exactly as recorded.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { fakeSupabase } from './fixtures/fake-supabase.js';
import { isHost } from './helpers/url-host.js';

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
const NEXT_DAY = Date.parse('2026-12-13T00:00:30Z');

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

/** A flight in the air right now, as flight-summary/light lists it. */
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

/** One hub-board row for a leg out of ORD that left an hour ago. */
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

const BOARD_LEGS = new Set(['UA9201', 'UA9211', 'UA9221']);
const EMPTY_FLIGHTS = new Set(['UA9203', 'UA9302', 'DL100', 'N1234', 'G73375']);

const answer = (status, payload) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => payload,
  text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)),
});

/** FR24's answers, by what is asked for. Anything else is refused: no request leaves the test. */
async function fr24(url) {
  if (!isHost(url, 'fr24api.flightradar24.com')) throw new Error(`unexpected fetch: ${url}`);
  const u = new URL(String(url));
  if (u.pathname.includes('/api/live/')) return answer(200, { data: [] });
  const reg = u.searchParams.get('registrations');
  if (reg) {
    if (reg === 'N37503') return answer(403, 'forbidden');
    if (reg === 'N37504') return answer(503, 'unavailable');
    return answer(200, { data: [] });
  }
  const flight = u.searchParams.get('flights');
  if (flight === 'UA9302') return answer(503, 'unavailable');
  if (flight === 'UA9303') throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  if (flight === 'UA9205') throw new TypeError('fetch failed');
  if (EMPTY_FLIGHTS.has(flight)) return answer(200, { data: [] });
  return answer(200, liveSummaryLeg(flight));
}

const text = (arg) => (arg instanceof Error ? `${arg.name}: ${arg.message}` : typeof arg === 'string' ? arg : JSON.stringify(arg));

/** Run the fixed set of requests in one mode, in fresh modules, and return what each one did. */
async function runRequests(mode) {
  for (const key of ENV_KEYS) delete process.env[key];
  if (mode !== undefined) process.env.FR24_SUMMARY_LIMIT_MODE = mode;
  vi.setSystemTime(NOW);
  vi.resetModules();
  const db = fakeSupabase();
  mocks.getSupabaseAdmin = vi.fn(async () => db.client);
  mocks.loadBoardsListingFlight = vi.fn(async (keys, flightNum) => {
    const { getStartOfHubDay } = await import('../src/lib/hubTz.js');
    const ordToday = `agg:ORD:departures:${getStartOfHubDay('ORD', 0)}`;
    const listed = BOARD_LEGS.has(flightNum) ? keys.filter((key) => key === ordToday) : [];
    return { boards: new Map(listed.map((key) => [key, boardWithLeg(flightNum)])), failed: false };
  });
  const { default: fr24Flight } = await import('../api/fr24-flight.js');
  const { default: aircraftHistory } = await import('../api/aircraft-history.js');
  const { default: flightTimes } = await import('../api/flight-times.js');
  const handlers = { 'fr24-flight': fr24Flight, 'aircraft-history': aircraftHistory, 'flight-times': flightTimes };

  const outside = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const u = new URL(String(url));
    outside.push(`${u.pathname}${u.search}`);
    return fr24(url);
  });
  const logs = [];
  for (const level of ['log', 'info', 'warn', 'error']) {
    vi.spyOn(console, level).mockImplementation((...args) => logs.push(`${level}: ${args.map(text).join(' ')}`));
  }

  const records = [];
  let step = 0;
  const ask = async (fn, ip, query) => {
    step += 1;
    vi.setSystemTime(Math.max(Date.now(), NOW + step * 2_000));
    const before = { outside: outside.length, db: db.calls.length, logs: logs.length };
    const res = createRes();
    await handlers[fn]({ method: 'GET', headers: { 'x-real-ip': ip }, query }, res);
    // Let background reads and writes settle before reading what the request did.
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    records.push({
      request: `${fn} ${JSON.stringify(query)} from ${ip}`,
      status: res.statusCode,
      headers: res.headers,
      body: res.body,
      outside: outside.slice(before.outside),
      db: db.calls.slice(before.db),
      logs: logs.slice(before.logs),
    });
  };

  // Below every limit.
  await ask('fr24-flight', '203.0.113.1', { flight: 'UA9301' });
  await ask('fr24-flight', '203.0.113.2', { flight: 'UA9301' });
  await ask('fr24-flight', '203.0.113.3', { flight: 'DL100' });
  await ask('fr24-flight', '203.0.113.4', { flight: 'N1234' });
  await ask('fr24-flight', '203.0.113.5', { flight: 'DELTA100' });
  await ask('fr24-flight', '203.0.113.6', {});
  await ask('fr24-flight', '203.0.113.7', { flight: 'G73375' });
  await ask('fr24-flight', '203.0.113.8', { flight: 'UA9302' });
  await ask('fr24-flight', '203.0.113.9', { flight: 'UA9303' });
  await ask('aircraft-history', '203.0.113.10', { reg: 'N37502' });
  await ask('aircraft-history', '203.0.113.11', { reg: 'N37502' });
  await ask('aircraft-history', '203.0.113.12', { reg: 'JA873A' });
  await ask('aircraft-history', '203.0.113.13', { reg: 'N12' });
  await ask('aircraft-history', '203.0.113.14', { reg: 'N37503' });
  await ask('aircraft-history', '203.0.113.15', { reg: 'N37504' });
  await ask('flight-times', '203.0.113.16', { flight: 'UA9201' });
  await ask('flight-times', '203.0.113.17', { flight: 'UA9202' });
  await ask('flight-times', '203.0.113.18', { flight: 'UA9203' });
  await ask('flight-times', '203.0.113.19', { flight: 'UA9203' });
  await ask('flight-times', '203.0.113.20', { flight: 'UA9204', officialFallback: '0' });
  await ask('flight-times', '203.0.113.21', { flight: 'UA9205' });

  // At the daily ceiling: the shared total is past it, and the next read picks that up.
  process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
  db.state.feature_spend_daily = [{ feature: 'fr24-summary', day: '2026-12-12', usd: 0, calls: 99, input_tokens: 0, output_tokens: 0 }];
  vi.setSystemTime(Date.now() + 61_000);
  await ask('fr24-flight', '203.0.113.30', { flight: 'UA9311' });
  await ask('aircraft-history', '203.0.113.31', { reg: 'N37511' });
  await ask('aircraft-history', '203.0.113.32', { reg: 'N37502' });
  await ask('flight-times', '203.0.113.33', { flight: 'UA9211' });
  await ask('flight-times', '203.0.113.34', { flight: 'UA9212' });
  await ask('fr24-flight', '203.0.113.35', { flight: 'UA9313' });

  // One address at its per-address limit.
  delete process.env.FR24_SUMMARY_DAILY_CALL_CAP;
  process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = '1';
  await ask('fr24-flight', '203.0.113.40', { flight: 'UA9321' });
  await ask('fr24-flight', '203.0.113.40', { flight: 'UA9322' });
  await ask('aircraft-history', '203.0.113.40', { reg: 'N37521' });
  await ask('flight-times', '203.0.113.40', { flight: 'UA9221' });
  await ask('fr24-flight', '203.0.113.41', { flight: 'UA9322' });

  // A daily ceiling of 0.
  delete process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP;
  process.env.FR24_SUMMARY_DAILY_CALL_CAP = '0';
  await ask('fr24-flight', '203.0.113.50', { flight: 'UA9331' });
  await ask('flight-times', '203.0.113.51', { flight: 'UA9231' });

  // The next UTC day.
  process.env.FR24_SUMMARY_DAILY_CALL_CAP = '5';
  vi.setSystemTime(NEXT_DAY);
  await ask('fr24-flight', '203.0.113.60', { flight: 'UA9341' });
  await ask('aircraft-history', '203.0.113.61', { reg: 'N37541' });

  return records;
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  process.env.FR24_API_TOKEN = 'test-token';
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete process.env.FR24_API_TOKEN;
  for (const key of ENV_KEYS) delete process.env[key];
});

describe('the answers in the modes that existed before "ceiling"', () => {
  it('unset, "count", an unknown word and "enforce" answer every request exactly as recorded', async () => {
    const answers = {};
    for (const [name, mode] of [['unset', undefined], ['count', 'count'], ['Ceiling', 'Ceiling'], ['enforce', 'enforce']]) {
      const result = await runRequests(mode);
      // These two modes share every baseline answer. Compare all requests in
      // each mode without storing the same response transcript three times.
      if (name === 'count' || name === 'Ceiling') expect(result, name).toEqual(answers.unset);
      else answers[name] = result;
    }
    await expect(`${JSON.stringify(answers, null, 2)}\n`).toMatchFileSnapshot('./fixtures/fr24-summary-modes-answers.json');
  }, 60_000);
});
