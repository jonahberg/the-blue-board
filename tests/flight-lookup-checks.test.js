// Input checks for the flight-data lookups (src/lib/flight-lookup-checks.js) and where the
// handlers apply them: a value the site never sends is answered 400 before any outside call,
// the database included.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  isBroadFlightNumberShape,
  isBroadRegistrationShape,
  isLookupFlightNumber,
  isUsRegistration,
  LOOKUP_FLIGHT_PREFIXES,
  parseDailyCallCap,
  parseLimitMode,
} from '../src/lib/flight-lookup-checks.js';
import { EXPRESS_OPERATING_PREFIXES } from '../src/lib/flight-link.js';
import { UNITED_EXPRESS_CARRIERS, UNITED_OPERATOR_CALLSIGNS, UNITED_OPERATORS } from '../src/lib/express-operators.js';
import { fakeSupabase } from './fixtures/fake-supabase.js';

const snapshotMocks = vi.hoisted(() => ({ getSupabaseAdmin: null }));
vi.mock(process.cwd() + '/api/_schedule-snapshots.ts', async (importOriginal) => {
  const original = await importOriginal();
  snapshotMocks.getSupabaseAdmin = vi.fn(async () => null);
  return { ...original, getSupabaseAdmin: (...args) => snapshotMocks.getSupabaseAdmin(...args) };
});

import aircraftHistory, { __resetAircraftHistoryCountTallyForTests } from '../api/aircraft-history.js';
import fr24Flight, { __resetFr24FlightForTests } from '../api/fr24-flight.js';
import { resetMirroredQuotaBlock } from '../api/_cost-state.js';

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
}

describe('isUsRegistration', () => {
  it('accepts US registrations: N, 1-5 digits, up to two letters, six characters at most', () => {
    for (const reg of ['N1', 'N12', 'N37502', 'N14512', 'N488UA', 'N1903U', 'N7832A', 'N1AB', 'N00001']) {
      expect(isUsRegistration(reg), reg).toBe(true);
    }
  });

  it('rejects other shapes', () => {
    for (const reg of [
      '', 'N', 'NABCDE', 'N123AI', 'N123AO', 'N12I', 'N1234567', 'N123456', 'N1234AB', 'N12ABC',
      'GEZA00', 'GABCD', 'JA873A', 'HP9929', 'CFABC', 'B737M9', 'UA123', 'n37502', ' N37502', null, undefined, 37502,
    ]) {
      expect(isUsRegistration(reg), String(reg)).toBe(false);
    }
  });
});

// The checks the two functions applied before the airline and registration checks. Count mode keeps
// them, so no answer changes until the limits are enforced.
describe('isBroadFlightNumberShape', () => {
  it('accepts 1-3 letters, 1-4 digits and at most one letter, and nothing else', () => {
    for (const v of ['UA123', 'UA526H', 'G7929', 'DL100', 'LH430', 'N4901U', 'SKW5123', 'A1']) expect(isBroadFlightNumberShape(v), v).toBe(true);
    for (const v of ['G73375', 'C54001', 'N37502', 'UA12345', 'DELTA100', 'UA', '', null, 123]) expect(isBroadFlightNumberShape(v), String(v)).toBe(false);
  });
});

describe('isBroadRegistrationShape', () => {
  it('accepts 4-8 letters and digits, and nothing else', () => {
    for (const v of ['N37502', 'CFABC', 'JA873A', 'GEZA00', 'N1234AB', '12345678']) expect(isBroadRegistrationShape(v), v).toBe(true);
    for (const v of ['N1', 'N12', 'N123456789', 'N12!@#', 'C-FABC', '', null]) expect(isBroadRegistrationShape(v), String(v)).toBe(false);
  });
});

describe('parseDailyCallCap', () => {
  it('unset or blank → the default', () => {
    for (const raw of [undefined, null, '', '   ']) expect(parseDailyCallCap(raw, 1500), String(raw)).toBe(1500);
  });

  it('an explicit 0 is honoured (the calls are switched off)', () => {
    expect(parseDailyCallCap('0', 1500)).toBe(0);
    expect(parseDailyCallCap(' 0 ', 1500)).toBe(0);
  });

  it('a number at or above zero is used as given', () => {
    expect(parseDailyCallCap('250', 1500)).toBe(250);
    expect(parseDailyCallCap('4000', 1500)).toBe(4000);
  });

  it('garbage falls back to the default', () => {
    for (const raw of ['abc', '-1', 'NaN', 'Infinity', '12abc']) expect(parseDailyCallCap(raw, 1500), raw).toBe(1500);
  });
});

describe('parseLimitMode', () => {
  it('"enforce" (surrounding spaces allowed) turns the limits on; anything else, case included, counts only', () => {
    expect(parseLimitMode('enforce')).toBe('enforce');
    expect(parseLimitMode('  enforce')).toBe('enforce');
    for (const raw of [undefined, null, '', ' ', 'count', 'Enforce', 'ENFORCE', 'enforced', 'on', '1', 1, true]) {
      expect(parseLimitMode(raw), String(raw)).toBe('count');
    }
  });
});

describe('aircraft-history input check', () => {
  let db;
  const ask = (reg, ip = '203.0.113.20') => ({ method: 'GET', headers: { 'x-real-ip': ip }, query: { reg } });
  const emptyHistory = () => ({ ok: true, json: async () => ({ data: [] }) });

  beforeEach(() => {
    vi.restoreAllMocks();
    resetMirroredQuotaBlock();
    __resetAircraftHistoryCountTallyForTests();
    process.env.FR24_API_TOKEN = 'test-token';
    delete process.env.FR24_SUMMARY_LIMIT_MODE;
    db = fakeSupabase();
    snapshotMocks.getSupabaseAdmin = vi.fn(async () => db.client);
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.FR24_API_TOKEN;
    delete process.env.FR24_SUMMARY_LIMIT_MODE;
    snapshotMocks.getSupabaseAdmin = vi.fn(async () => null);
  });

  it('enforce mode: answers 400 for a registration that is not a US one, with no database read and no paid call', async () => {
    process.env.FR24_SUMMARY_LIMIT_MODE = 'enforce';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(emptyHistory());
    for (const reg of ['GEZA00', 'N123AI', 'N123AO', 'N1234AB', 'JA873A']) {
      const res = createRes();
      await aircraftHistory(ask(reg), res);
      expect(res.statusCode, reg).toBe(400);
      expect(res.body, reg).toEqual({ success: false, error: 'Invalid registration format' });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(db.calls).toEqual([]);
  });

  it('count mode: a registration the earlier check accepted is looked up as before, US or not; the rest get the same 400', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => emptyHistory());
    const looked = ['GEZA01', 'N123AI', 'N123AO', 'N1234AB', 'JA873A', 'C-FABC', 'HP-9929', 'G-A-BCD', 'N123', 'N37502', 'N1903U'];
    for (const [i, reg] of looked.entries()) {
      const res = createRes();
      await aircraftHistory(ask(reg, `203.0.113.${30 + i}`), res);
      expect(res.statusCode, reg).toBe(200);
      expect(res.body, reg).toEqual({ success: true, reg: reg.replace(/-/g, ''), segments: [] });
      expect(res.headers['Cache-Control'], reg).toBe('s-maxage=300, stale-while-revalidate=600');
    }
    for (const reg of ['N1', 'N12', 'AB', 'N12!@#', 'N12345678', 'N123456789', '']) {
      const res = createRes();
      await aircraftHistory(ask(reg, '203.0.113.60'), res);
      expect(res.statusCode, reg).toBe(400);
      expect(res.body, reg).toEqual({ success: false, error: 'Invalid registration format' });
      expect(res.headers['Cache-Control'], reg).toBeUndefined();
    }
    const missing = createRes();
    await aircraftHistory({ method: 'GET', headers: { 'x-real-ip': '203.0.113.60' }, query: {} }, missing);
    expect(missing.statusCode).toBe(400);
    expect(missing.body).toEqual({ success: false, error: 'Invalid registration format' });
  });

  it('count mode: counts each registration enforce mode would have refused, in at most one line a minute, with no address or registration', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.parse('2026-12-12T19:00:00Z');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => emptyHistory());
    const lines = () => warn.mock.calls.map((args) => String(args[0])).filter((line) => /in count mode would have/.test(line));
    const at = async (seconds, reg) => {
      vi.setSystemTime(start + seconds * 1000);
      await aircraftHistory(ask(reg, '203.0.113.41'), createRes());
    };
    await at(0, 'JA873B');
    await at(10, 'CFABD');
    await at(20, 'N37599'); // a US registration: not counted
    expect(lines()).toEqual(['aircraft-history in count mode would have refused a registration 1 time since 2026-12-12T19:00:00.000Z']);
    await at(61, 'GEZA02');
    expect(lines()[1]).toBe('aircraft-history in count mode would have refused a registration 2 times since 2026-12-12T19:00:10.000Z');
    for (const line of lines()) expect(line).not.toMatch(/203\.0\.113|JA873B|CFABD|GEZA02/);
  });

  it('count mode, during a quota block: a repeated reg parameter gets the same 503 as before', async () => {
    db.state.schedule_cost_state = [{ key: 'official_quota_block', blocked_until: new Date(Date.now() + 600_000).toISOString() }];
    const res = createRes();
    await aircraftHistory({ method: 'GET', headers: { 'x-real-ip': '203.0.113.44' }, query: { reg: ['N37502', 'N37503'] } }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ success: false, error: 'Aircraft history temporarily unavailable' });
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('count mode keeps the earlier order: during a quota block a malformed or non-US value gets the same 503; enforce mode answers 400 first', async () => {
    db.state.schedule_cost_state = [{ key: 'official_quota_block', blocked_until: new Date(Date.now() + 600_000).toISOString() }];
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const reg of ['AB', 'JA873A']) {
      delete process.env.FR24_SUMMARY_LIMIT_MODE;
      const counted = createRes();
      await aircraftHistory(ask(reg, '203.0.113.42'), counted);
      expect(counted.statusCode, reg).toBe(503);
      expect(counted.body).toEqual({ success: false, error: 'Aircraft history temporarily unavailable' });

      process.env.FR24_SUMMARY_LIMIT_MODE = 'enforce';
      const enforced = createRes();
      await aircraftHistory(ask(reg, '203.0.113.43'), enforced);
      expect(enforced.statusCode, reg).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  for (const mode of ['count', 'enforce']) {
    it(`${mode} mode: still looks up a US registration, hyphenated or lower-case as the page may send it`, async () => {
      if (mode === 'enforce') process.env.FR24_SUMMARY_LIMIT_MODE = 'enforce';
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(emptyHistory());
      const res = createRes();
      await aircraftHistory(ask(mode === 'count' ? 'n-488ua' : 'n-489ua', '203.0.113.21'), res);
      expect(res.statusCode).toBe(200);
      expect(res.body.reg).toBe(mode === 'count' ? 'N488UA' : 'N489UA');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(new URL(String(fetchSpy.mock.calls[0][0])).searchParams.get('registrations')).toBe(res.body.reg);
    });
  }
});

// What the site's own pages can send to /api/fr24-flight, after the function's normaliser (UAL and
// a bare number become UA): United, and every United Express partner code the repo's own lists name.
const SITE_FLIGHT_FORMATS = [
  ['UA123', 'UA123'], ['ua 123', 'UA123'], ['UAL123', 'UA123'], ['123', 'UA123'], ['UA2', 'UA2'],
  ['UA526H', 'UA526H'],
  ['G7929', 'G7929'], ['G73375', 'G73375'],
  ['OO4737', 'OO4737'], ['YX3508', 'YX3508'], ['YV5866', 'YV5866'], ['ZW3901', 'ZW3901'],
  ['C5401', 'C5401'], ['C54001', 'C54001'], ['AX1', 'AX1'], ['EV4100', 'EV4100'],
  ['SKW5123', 'SKW5123'], ['RPA3401', 'RPA3401'], ['GJS3375', 'GJS3375'], ['ASH6012', 'ASH6012'],
  ['UCA4888', 'UCA4888'], ['AWI3707', 'AWI3707'], ['ASQ1', 'ASQ1'], ['LOF2', 'LOF2'],
];
const OTHER_AIRLINES = ['DL100', 'AA1', 'NK3005', 'WN1234', 'B6123'];
const REGISTRATION_SHAPED = ['N4901U', 'N1234', 'N37502', 'N488UA'];

describe('isLookupFlightNumber', () => {
  it('accepts every format the site itself sends, as the function normalises it', () => {
    for (const [, normalised] of SITE_FLIGHT_FORMATS) expect(isLookupFlightNumber(normalised), normalised).toBe(true);
  });

  it('rejects other airlines, registration-shaped values and malformed numbers', () => {
    for (const value of [
      ...OTHER_AIRLINES, ...REGISTRATION_SHAPED,
      'UAG73375', 'UA12345', 'G712345', 'DELTA100', 'UA', 'G7', 'UA123AB', 'UA-123', '', null, undefined, 123,
    ]) {
      expect(isLookupFlightNumber(value), String(value)).toBe(false);
    }
  });

  it("is built from the repo's own partner lists: a prefix any of them gains is accepted", () => {
    const lists = {
      EXPRESS_OPERATING_PREFIXES: [...EXPRESS_OPERATING_PREFIXES],
      UNITED_OPERATORS: Object.keys(UNITED_OPERATORS),
      UNITED_EXPRESS_CARRIERS: [...UNITED_EXPRESS_CARRIERS],
      UNITED_OPERATOR_CALLSIGNS: [...UNITED_OPERATOR_CALLSIGNS],
      united: ['UA'],
    };
    for (const [name, prefixes] of Object.entries(lists)) {
      for (const prefix of prefixes) {
        expect(LOOKUP_FLIGHT_PREFIXES, `${name}: ${prefix}`).toContain(prefix);
        for (const number of ['1', '1234', '526H']) {
          expect(isLookupFlightNumber(`${prefix}${number}`), `${name}: ${prefix}${number}`).toBe(true);
        }
      }
    }
  });
});

describe('fr24-flight input check', () => {
  let db;
  let ipCounter = 0;
  const lookup = (flight, ip = `203.0.113.${100 + (++ipCounter % 100)}`) =>
    ({ method: 'GET', headers: { 'x-real-ip': ip }, query: { flight } });
  const empty = () => ({ ok: true, status: 200, json: async () => ({ data: [] }), text: async () => '{"data":[]}' });

  beforeEach(() => {
    vi.restoreAllMocks();
    resetMirroredQuotaBlock();
    __resetFr24FlightForTests();
    process.env.FR24_API_TOKEN = 'test-token';
    delete process.env.FR24_SUMMARY_LIMIT_MODE;
    db = fakeSupabase();
    snapshotMocks.getSupabaseAdmin = vi.fn(async () => db.client);
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.FR24_API_TOKEN;
    delete process.env.FR24_SUMMARY_LIMIT_MODE;
    snapshotMocks.getSupabaseAdmin = vi.fn(async () => null);
  });

  for (const mode of ['count', 'enforce']) {
    it(`${mode} mode: every format the site sends reaches the lookup, asked for as normalised`, async () => {
      if (mode === 'enforce') process.env.FR24_SUMMARY_LIMIT_MODE = 'enforce';
      const asked = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        const u = new URL(String(url));
        if (u.pathname.includes('/live/')) asked.push(u.searchParams.get('flights'));
        return empty();
      });
      for (const [raw, normalised] of SITE_FLIGHT_FORMATS) {
        __resetFr24FlightForTests();
        const res = createRes();
        await fr24Flight(lookup(raw), res);
        expect(res.statusCode, raw).toBe(404); // asked, and the stub has no data for it
        expect(asked.at(-1), raw).toBe(normalised);
      }
      expect(asked).toHaveLength(SITE_FLIGHT_FORMATS.length);
    });
  }

  it('enforce mode: other airlines and registration-shaped values get 400 with no database read and no paid call', async () => {
    process.env.FR24_SUMMARY_LIMIT_MODE = 'enforce';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: [] }) });
    for (const flight of [...OTHER_AIRLINES, ...REGISTRATION_SHAPED]) {
      const res = createRes();
      await fr24Flight(lookup(flight), res);
      expect(res.statusCode, flight).toBe(400);
      expect(res.body, flight).toEqual({ success: false, error: 'Invalid flight number format' });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(db.calls).toEqual([]);
  });

  it('count mode: other airlines and the shapes the earlier check accepted are looked up as before; the rest get the same 400', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => empty());
    for (const flight of [...OTHER_AIRLINES, 'LH430', 'N4901U', 'N1234']) {
      __resetFr24FlightForTests();
      const res = createRes();
      await fr24Flight(lookup(flight), res);
      expect(res.statusCode, flight).toBe(404);
      expect(res.body, flight).toEqual({ success: false, error: `No data found for ${flight}` });
      expect(res.headers['Cache-Control'], flight).toBeUndefined();
    }
    for (const flight of ['N37502', 'N488UA', 'DELTA100', 'UA12345', 'UA', '<b>']) {
      const res = createRes();
      await fr24Flight(lookup(flight), res);
      expect(res.statusCode, flight).toBe(400);
      expect(res.body, flight).toEqual({ success: false, error: 'Invalid flight number format' });
      expect(res.headers['Cache-Control'], flight).toBeUndefined();
    }
    for (const query of [{}, { flight: '' }]) {
      const res = createRes();
      await fr24Flight({ method: 'GET', headers: { 'x-real-ip': '203.0.113.239' }, query }, res);
      expect(res.statusCode, JSON.stringify(query)).toBe(400);
      expect(res.body).toEqual({ success: false, error: 'Missing flight parameter' });
    }
  });

  it("enforce mode: a refused value does not use up the address's rate limit", async () => {
    process.env.FR24_SUMMARY_LIMIT_MODE = 'enforce';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: [] }), text: async () => '' });
    const ip = '203.0.113.250';
    for (let i = 0; i < 15; i++) await fr24Flight(lookup(`DL${100 + i}`, ip), createRes());
    const res = createRes();
    await fr24Flight(lookup('UA838', ip), res);
    expect(res.statusCode).toBe(404);
  });

  it("count mode: as before, those lookups count toward the address's per-minute rate limit", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => empty());
    const ip = '203.0.113.251';
    for (let i = 0; i < 15; i++) await fr24Flight(lookup(`DL${100 + i}`, ip), createRes());
    const res = createRes();
    await fr24Flight(lookup('UA838', ip), res);
    expect(res.statusCode).toBe(429);
  });

  it('count mode: counts each flight number enforce mode would have refused, in at most one line a minute, with no address or number', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.parse('2026-12-12T18:00:00Z');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => empty());
    const lines = () => warn.mock.calls.map((args) => String(args[0])).filter((line) => /in count mode would have/.test(line));
    const ask = async (seconds, flight) => {
      vi.setSystemTime(start + seconds * 1000);
      await fr24Flight(lookup(flight, '203.0.113.252'), createRes());
    };
    await ask(0, 'DL100');
    await ask(10, 'AA1');
    await ask(20, 'UA838'); // accepted by both checks: not counted
    expect(lines()).toEqual(['fr24-flight in count mode would have refused a flight number 1 time since 2026-12-12T18:00:00.000Z']);
    await ask(61, 'LH430');
    expect(lines()[1]).toBe('fr24-flight in count mode would have refused a flight number 2 times since 2026-12-12T18:00:10.000Z');
    for (const line of lines()) {
      expect(line).not.toMatch(/203\.0\.113|DL100|AA1|LH430/);
    }
  });

  it('count mode, during a quota block: a repeated flight parameter gets the same 503 as before', async () => {
    db.state.schedule_cost_state = [{ key: 'official_quota_block', blocked_until: new Date(Date.now() + 600_000).toISOString() }];
    const res = createRes();
    await fr24Flight({ method: 'GET', headers: { 'x-real-ip': '203.0.113.240' }, query: { flight: ['UA123', 'UA124'] } }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ success: false, error: 'Flight lookup temporarily unavailable' });
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('count mode keeps the earlier order: during a quota block a missing or malformed value gets the same 503; enforce mode answers 400 first', async () => {
    db.state.schedule_cost_state = [{ key: 'official_quota_block', blocked_until: new Date(Date.now() + 600_000).toISOString() }];
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const flight of ['DELTA100', undefined]) {
      delete process.env.FR24_SUMMARY_LIMIT_MODE;
      const counted = createRes();
      await fr24Flight({ method: 'GET', headers: { 'x-real-ip': '203.0.113.253' }, query: flight === undefined ? {} : { flight } }, counted);
      expect(counted.statusCode, String(flight)).toBe(503);
      expect(counted.body).toEqual({ success: false, error: 'Flight lookup temporarily unavailable' });

      process.env.FR24_SUMMARY_LIMIT_MODE = 'enforce';
      const enforced = createRes();
      await fr24Flight({ method: 'GET', headers: { 'x-real-ip': '203.0.113.254' }, query: flight === undefined ? {} : { flight } }, enforced);
      expect(enforced.statusCode, String(flight)).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
