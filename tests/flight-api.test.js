// GET /api/flight — the flight page's data. The contract under test is mostly what it must NOT do:
// it reads the flight_history archive, at most the leg's own schedule snapshots, the reg_sightings
// cache and the stored Starlink roster — and nothing else: no provider, no fetch, no write, no
// refresh. Supabase is faked at its one seam (@supabase/supabase-js createClient, as in
// tests/hub-board-api.test.js) so the real loadScheduleSnapshot() runs and every method the endpoint
// calls on the client is recorded.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const supa = vi.hoisted(() => ({ snapshots: new Map(), history: [], roster: null, calls: [], errors: {} }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const call = { table, methods: [], filters: {} };
      supa.calls.push(call);
      const builder = {
        select(cols) { call.methods.push('select'); call.cols = cols; return builder; },
        eq(col, val) { call.methods.push('eq'); call.filters[col] = val; return builder; },
        gt(col, val) { call.methods.push('gt'); call.filters[`>${col}`] = val; return builder; },
        gte(col, val) { call.methods.push('gte'); call.filters[`>=${col}`] = val; return builder; },
        order() { call.methods.push('order'); return builder; },
        limit(n) {
          call.methods.push('limit');
          call.limit = n;
          if (supa.errors[table]) return Promise.resolve({ data: null, error: supa.errors[table] });
          if (table === 'schedule_snapshots') {
            const row = supa.snapshots.get(call.filters.cache_key);
            return Promise.resolve({ data: row ? [row] : [], error: null });
          }
          if (table === 'starlink_snapshot') {
            return Promise.resolve({ data: supa.roster ? [{ aircraft: supa.roster, ...supa.tracker }] : [], error: null });
          }
          if (table === 'flight_history') {
            const f = call.filters;
            const rows = supa.history.filter((r) =>
              (f.flight_no === undefined || r.flight_no === f.flight_no)
              && (f.registration === undefined || r.registration === f.registration)
              && (f['>=service_date'] === undefined || r.service_date >= f['>=service_date']));
            return Promise.resolve({ data: rows.slice(0, n), error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
      };
      for (const write of ['insert', 'upsert', 'update', 'delete', 'rpc']) {
        builder[write] = () => { call.methods.push(write); throw new Error(`/api/flight must never ${write}`); };
      }
      return builder;
    },
  }),
}));

const sightings = vi.hoisted(() => ({ map: new Map(), calls: 0 }));
vi.mock(process.cwd() + '/api/_reg-sightings.ts', () => ({
  awaitRegSightings: vi.fn(async () => { sightings.calls++; return sightings.map; }),
}));

import handler, {
  BOARD_KEYS_MAX,
  boardKeysKept,
  NOT_FOUND_CACHE_CONTROL,
  OK_CACHE_CONTROL,
  UNAVAILABLE_CACHE_CONTROL,
  __resetFlightForTests,
  loadFlightPayload,
} from '../api/flight.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { D, ORD_DAY_START, historyRows, inAirCase, ua929Row } from './fixtures/flight-page-fixtures.js';
import { flightVerdict } from '../src/lib/flight-verdict.js';
import { flightPageView } from '../src/lib/flight-page-view.js';
import * as UA564 from './fixtures/ua564-2026-12-09.js';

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
const makeReq = (query = { ident: 'UA929' }, overrides = {}) => ({ method: 'GET', headers: {}, query, ...overrides });
const call = async (req) => {
  const res = createRes();
  await handler(req, res);
  return res;
};
const ORD_DEP_KEY = `agg:ORD:departures:${ORD_DAY_START}`;
const snapshotRow = (flights, generatedAt = D - 3600) => ({ payload: { flights, meta: { generatedAt } }, refreshed_at: new Date((D - 3500) * 1000).toISOString() });
const reads = (table) => supa.calls.filter((c) => c.table === table);
const todayHistory = () => {
  const rows = historyRows(['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11']);
  rows[3] = { ...rows[3], dep_at: null, dep_basis: null, status: 'expected', outcome: 'unknown', final: false };
  return rows;
};

let fetchSpy;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: (D + 2 * 3600) * 1000 });
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-key');
  supa.snapshots.clear();
  supa.history = [];
  supa.roster = null;
  supa.tracker = null;
  supa.calls.length = 0;
  supa.errors = {};
  sightings.map = new Map();
  sightings.calls = 0;
  __resetFlightForTests();
  __resetRateLimitersForTests();
  // Any network call at all is a failure of the zero-cost contract.
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    throw new Error('/api/flight must never call fetch');
  });
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  for (const c of supa.calls) {
    expect(c.methods.every((m) => ['select', 'eq', 'gt', 'gte', 'order', 'limit'].includes(m)), `${c.table}: ${c.methods}`).toBe(true);
  }
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('GET /api/flight — request validation', () => {
  it('rejects anything but GET, foreign origins and malformed idents, never cacheably, before any read', async () => {
    const post = await call(makeReq({ ident: 'UA929' }, { method: 'POST' }));
    expect(post.statusCode).toBe(405);
    expect(post.headers['X-Robots-Tag']).toBe('noindex');
    expect(post.headers['Cache-Control']).toBe('no-store');
    const foreign = await call(makeReq({ ident: 'UA929' }, { headers: { origin: 'https://evil.example' } }));
    expect(foreign.statusCode).toBe(403);
    for (const query of [{ ident: 'AA100' }, { ident: '' }, {}, { ident: 'UA12345' }, { ident: 'UA526H' }, { ident: "UA1' or 1=1" }]) {
      const res = await call(makeReq(query));
      expect(res.statusCode, JSON.stringify(query)).toBe(400);
      expect(res.headers['Cache-Control']).toBe('no-store');
    }
    expect(supa.calls).toEqual([]);
  });

  it('normalises ua929, UA 929 and UAL929 to UA929', async () => {
    for (const ident of ['ua929', 'UA 929', 'UAL929', '929']) {
      const res = await call(makeReq({ ident }));
      expect(res.statusCode).toBe(200);
      expect(res.body.ident).toBe('UA929');
      expect(res.headers['X-Robots-Tag']).toBe('noindex');
    }
    // One archive read for all four: they are one flight, memoized.
    expect(reads('flight_history')).toHaveLength(1);
    expect(reads('flight_history')[0].filters.flight_no).toBe('UA929');
  });

  it('429s past 30 requests a minute from one IP, without caching the 429', async () => {
    for (let i = 0; i < 30; i++) expect((await call(makeReq())).statusCode).toBe(200);
    const limited = await call(makeReq());
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['Cache-Control']).toBe('no-store');
  });
});

describe('GET /api/flight — stored data only', () => {
  it('a number the archive has never seen is not-found: one archive read, no snapshot read, 200', async () => {
    const res = await call(makeReq({ ident: 'UA9999' }));
    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe(NOT_FOUND_CACHE_CONTROL);
    expect(res.body).toMatchObject({ v: 1, ident: 'UA9999', status: 'not-found', leg: null });
    expect(reads('flight_history')).toHaveLength(1);
    expect(reads('schedule_snapshots')).toEqual([]);
    expect(sightings.calls).toBe(0);
  });

  it('fills a missing tail from a matching plan and keeps stronger evidence on a swap', async () => {
    vi.setSystemTime((D - 600) * 1000);
    supa.history = todayHistory().map(r => ({ ...r, registration: null }));
    const row = ua929Row();
    supa.snapshots.set(ORD_DEP_KEY, snapshotRow([row], D - 800));
    supa.roster = [{ tail: 'N686UA', fleet: 'Mainline', type: '767-300ER' }];
    supa.tracker = { syncedAt: new Date((D - 800) * 1000).toISOString(), flightsByTail: {
      N686UA: [{ flight_number: 'UAL929', origin: 'ORD', destination: 'LHR', departure_ts: D }],
    } };
    const res = await call(makeReq());
    expect(res.body.aircraft).toMatchObject({ reg: 'N686UA', plannedAt: D - 800 });
    expect(res.body.leg.row.aircraft.registration).toBeFalsy();
    row.aircraft.registration = 'N123UA';
    __resetFlightForTests();
    const changed = await call(makeReq());
    expect(changed.body.aircraft.reg).toBe('N123UA');
    expect(changed.body.aircraft.plannedAt).toBeUndefined();
  });

  it('lists a later nonstop from the same board without another read', async () => {
    vi.setSystemTime((D - 600) * 1000);
    supa.history = todayHistory();
    const row = ua929Row();
    row.status = { text: 'canceled', generic: { status: { text: 'canceled' } } };
    const next = ua929Row();
    next.identification.number.default = 'UA933';
    next.time.scheduled.departure += 3600;
    next.time.scheduled.arrival += 3600;
    supa.snapshots.set(ORD_DEP_KEY, snapshotRow([row, next], D - 800));
    const res = await call(makeReq({ ident:'UA929', from:'ORD', to:'LHR', date:'2026-11-11' }));
    expect(res.body.later).toEqual([{ ident:'UA933', dep:D + 3600, at:D - 800 }]);
    expect(reads('schedule_snapshots').map(c => c.filters.cache_key)).toEqual([ORD_DEP_KEY]);
    expect(res.headers['Cache-Control']).toBe(OK_CACHE_CONTROL);
  });

  it('serves the leg from its own board: the archive names it, only its board is read', async () => {
    const { row } = inAirCase();
    supa.history = todayHistory();
    const tomorrows = ua929Row();
    tomorrows.time.scheduled = { departure: D + 86400, arrival: D + 86400 + 29400 };
    supa.snapshots.set(ORD_DEP_KEY, snapshotRow([tomorrows, row]));
    supa.roster = [{ tail: 'N686UA', fleet: 'Mainline', type: '767-300ER' }];
    supa.history.push({ flight_no: 'UA930', service_date: '2026-11-11', origin: 'LHR', dest: 'ORD', sched_dep: (D - 20 * 3600) / 60, sched_arr: (D - 11 * 3600) / 60, dep_at: (D - 20 * 3600) / 60 + 12, dep_basis: 'runway', arr_at: (D - 11 * 3600) / 60, arr_basis: 'gate', outcome: 'operated', final: true, registration: 'N686UA' });

    const res = await call(makeReq());
    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe(OK_CACHE_CONTROL);
    expect(res.body.status).toBe('ok');
    expect(res.body.leg).toMatchObject({ source: 'board', dir: 'departures', hub: 'ORD', serviceDate: '2026-11-11', boardAt: D - 3600 });
    expect(res.body.leg.row.time.real.departure).toBe(row.time.real.departure);
    expect(flightVerdict(res.body.leg.row, D + 2 * 3600).state).toBe('in-air');

    // Exactly the leg's own board, once.
    expect(reads('schedule_snapshots').map((c) => c.filters.cache_key)).toEqual([ORD_DEP_KEY]);
    // The archive: the number (PK range), then the tail (date-bounded), both reads.
    expect(reads('flight_history').map((c) => c.filters.flight_no || c.filters.registration)).toEqual(['UA929', 'N686UA']);
    expect(res.body.history).toMatchObject({ origin: 'ORD', dest: 'LHR', today: '2026-11-11' });
    expect(res.body.history.rows.map((r) => r.service_date)).toEqual(['2026-11-11', '2026-11-10', '2026-11-09', '2026-11-08']);
    expect(res.body.tail.reg).toBe('N686UA');
    expect(res.body.tail.rows.map((r) => r.flight_no)).toContain('UA930');
    // Fleet file + stored Starlink roster.
    expect(res.body.aircraft).toMatchObject({ reg: 'N686UA', starlink: true, wifi: 'Starlink', source: 'fleet' });
    expect(reads('starlink_snapshot')).toHaveLength(1);
  });

  it('falls back to the archive row when the board snapshot is gone (never a 5xx, never an invention)', async () => {
    supa.history = todayHistory();
    const res = await call(makeReq());
    expect(res.body.status).toBe('ok');
    expect(res.body.leg.source).toBe('history');
    expect(res.body.leg.row.airport.origin.code.iata).toBe('ORD');
    expect(res.body.leg.row.time.scheduled.departure).toBe(D);
  });

  it('a number with only old archive rows is not-found, with when and where it last flew', async () => {
    supa.history = historyRows(['2026-11-06', '2026-11-07']);
    const res = await call(makeReq());
    expect(res.body.status).toBe('not-found');
    expect(res.body.lastSeen).toEqual({ date: '2026-11-07', origin: 'ORD', dest: 'LHR' });
    expect(res.body.history.rows).toHaveLength(2);
    // It looked once at today's board for that route, in case the archive lags the board.
    expect(reads('schedule_snapshots').map((c) => c.filters.cache_key)).toEqual([ORD_DEP_KEY]);
  });

  it('degrades to "unavailable" when Supabase is unconfigured or the archive read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    supa.errors.flight_history = { message: 'boom' };
    const failed = await call(makeReq());
    expect(failed.statusCode).toBe(200);
    expect(failed.body.status).toBe('unavailable');
    expect(failed.headers['Cache-Control']).toBe(UNAVAILABLE_CACHE_CONTROL);

    __resetFlightForTests();
    supa.calls.length = 0;
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    const res = await call(makeReq({ ident: 'UA1' }));
    expect(res.body.status).toBe('unavailable');
  });

  it('rechecks the shared snapshot after one minute near departure without a provider call', async () => {
    vi.setSystemTime((D - 3600) * 1000);
    supa.history = todayHistory();
    supa.snapshots.set(ORD_DEP_KEY, snapshotRow([inAirCase().row]));
    await call(makeReq());
    await call(makeReq({ ident: 'UA929', z: '2' }));
    expect(reads('schedule_snapshots')).toHaveLength(1);
    vi.setSystemTime((D - 3600 + 61) * 1000);
    await call(makeReq());
    expect(reads('schedule_snapshots')).toHaveLength(2);
  });

  it('memoizes: junk query strings that bust the CDN do not multiply reads; the board is re-read only after 5 minutes', async () => {
    supa.history = todayHistory();
    supa.snapshots.set(ORD_DEP_KEY, snapshotRow([inAirCase().row]));
    await call(makeReq({ ident: 'UA929' }));
    await call(makeReq({ ident: 'UA929', z: '1' }));
    await call(makeReq({ ident: 'ua929', z: String(Math.random()) }));
    expect(reads('flight_history').filter((c) => c.filters.flight_no)).toHaveLength(1);
    expect(reads('schedule_snapshots')).toHaveLength(1);

    vi.setSystemTime((D + 2 * 3600 + 61) * 1000);
    await call(makeReq());
    expect(reads('flight_history').filter((c) => c.filters.flight_no)).toHaveLength(2);
    expect(reads('schedule_snapshots')).toHaveLength(1);
    vi.setSystemTime((D + 2 * 3600 + 5 * 60 + 2) * 1000);
    await call(makeReq());
    expect(reads('schedule_snapshots')).toHaveLength(2);
  });

  it('loadFlightPayload is the same payload the handler serves (the share card reuses it)', async () => {
    supa.history = todayHistory();
    const body = await loadFlightPayload('UA929', (D + 2 * 3600) * 1000);
    expect(body.status).toBe('ok');
    const res = await call(makeReq());
    expect(res.body).toBe(body);
  });
});

// The Schedule tab's Thursday ORD row for UA564 (ORD → IAH) must open that leg's page, never
// Wednesday's IAH → YYC leg on its aircraft. Real data: tests/fixtures/ua564-2026-12-09.js.
describe('GET /api/flight — one leg of a multi-leg number (UA564)', () => {
  const ORD_DEC10_KEY = `agg:ORD:departures:${UA564.ORD_DEC10_DAY_START}`;
  const THURSDAY = { ident: 'UA564', from: 'ORD', to: 'IAH', date: '2026-12-10' };
  const legList = (body) => body.legs.map((l) => `${l.date} ${l.from}-${l.to}${l.selected ? ' *' : ''}`);
  const setup = ({ history = UA564.UA564_HISTORY } = {}) => {
    vi.setSystemTime(UA564.NOW_SEC * 1000);
    supa.history = history.map((r) => ({ ...r }));
    supa.snapshots.set(ORD_DEC10_KEY, snapshotRow([UA564.ORD_IAH_DEC10_BOARD_ROW], UA564.NOW_SEC - 600));
    sightings.map = new Map([['UA564', UA564.UA564_SIGHTING]]);
  };

  it('serves the leg the link names: Thursday ORD → IAH, on its own board, without another leg’s aircraft', async () => {
    setup();
    const res = await call(makeReq(THURSDAY));
    expect(res.body.status).toBe('ok');
    expect(res.body.leg).toMatchObject({ source: 'board', dir: 'departures', hub: 'ORD', serviceDate: '2026-12-10' });
    expect([res.body.leg.row.airport.origin.code.iata, res.body.leg.row.airport.destination.code.iata]).toEqual(['ORD', 'IAH']);
    expect(res.body.leg.row.time.scheduled.departure).toBe(1796903100);
    // No tail is assigned yet; Wednesday's IAH → YYC tail (N76523, the number's last sighting) is not this leg's.
    expect(res.body.aircraft?.reg ?? null).toBeNull();
    expect(res.body.tail).toBeNull();
    expect(res.body.history).toMatchObject({ origin: 'ORD', dest: 'IAH' });
    // Every leg of the number from yesterday through tomorrow, in departure order, this one marked.
    expect(legList(res.body)).toEqual(['2026-12-09 ORD-IAH', '2026-12-09 IAH-YYC', '2026-12-10 ORD-IAH *', '2026-12-10 IAH-YYC']);
    expect(res.body.asked).toEqual({ from: 'ORD', to: 'IAH', date: '2026-12-10' });
    // Only that leg's boards were read.
    expect(reads('schedule_snapshots').map((c) => c.filters.cache_key)).toContain(ORD_DEC10_KEY);
  });

  it('an old link with no leg keeps working, by the stated rule, and offers the other legs', async () => {
    setup();
    const res = await call(makeReq({ ident: 'UA564' }));
    expect(res.body.status).toBe('ok');
    expect([res.body.leg.serviceDate, res.body.leg.row.airport.origin.code.iata, res.body.leg.row.airport.destination.code.iata]).toEqual(['2026-12-09', 'IAH', 'YYC']);
    // That leg's own tail, from its own archive row.
    expect(res.body.aircraft.reg).toBe('N76523');
    expect(legList(res.body)).toEqual(['2026-12-09 ORD-IAH', '2026-12-09 IAH-YYC *', '2026-12-10 ORD-IAH', '2026-12-10 IAH-YYC']);
    expect(res.body.asked).toBeNull();
  });

  it('a leg we have no record of is not-found, never another leg: it says which, offers the ones we have, and reads no board', async () => {
    setup();
    for (const [asked, record] of [
      // A route the number flies: its own record, never another route's under its name.
      [{ from: 'ORD', to: 'IAH', date: '2026-11-01' }, { origin: 'ORD', dest: 'IAH' }],
      // A route it does not fly: no record at all.
      [{ from: 'AAA', to: 'BBB', date: '2026-12-10' }, null],
    ]) {
      __resetFlightForTests();
      supa.calls.length = 0;
      const res = await call(makeReq({ ident: 'UA564', ...asked }));
      expect(res.body.status).toBe('not-found');
      if (record) expect(res.body.history).toMatchObject(record);
      else expect(res.body.history).toBeNull();
      expect(res.body.leg).toBeNull();
      expect(res.body.asked).toEqual(asked);
      expect(legList(res.body)).toHaveLength(4);
      expect(reads('schedule_snapshots')).toEqual([]);
      expect(res.headers['Cache-Control']).toBe(NOT_FOUND_CACHE_CONTROL);
    }
  });

  it("a leg the board lists before the archive has it is still served from the board", async () => {
    setup({ history: UA564.UA564_HISTORY.filter((r) => !(r.service_date === '2026-12-10' && r.origin === 'ORD')) });
    const res = await call(makeReq(THURSDAY));
    expect(res.body.status).toBe('ok');
    expect(res.body.leg).toMatchObject({ source: 'board', serviceDate: '2026-12-10' });
    expect(res.body.leg.row.airport.destination.code.iata).toBe('IAH');
    expect(res.body.aircraft?.reg ?? null).toBeNull();
  });

  it('a named leg from days ago that the archive still holds is served from the archive, reading no board', async () => {
    setup();
    vi.setSystemTime((UA564.NOW_SEC + 3 * 86400) * 1000);
    const res = await call(makeReq({ ident: 'UA564', from: 'IAH', to: 'YYC', date: '2026-12-09' }));
    expect(res.body.status).toBe('ok');
    expect(res.body.leg).toMatchObject({ source: 'history', serviceDate: '2026-12-09' });
    expect(reads('schedule_snapshots')).toEqual([]);
    expect(res.body.aircraft.reg).toBe('N76523');
    const view = flightPageView(res.body, UA564.NOW_SEC + 3 * 86400);
    expect(view.routeLine).toMatch(/Houston.* to Calgary · Wed, Dec 9$/);
    expect(view.verdict.text).toMatch(/landed/i);
  });

  it('a malformed leg is ignored (the plain page), and legs do not multiply archive reads', async () => {
    setup();
    const plain = await call(makeReq({ ident: 'UA564', from: 'ORD', date: '2026-12-10' }));
    expect(plain.body.asked).toBeNull();
    expect(plain.body.leg.row.airport.origin.code.iata).toBe('IAH');
    await call(makeReq(THURSDAY));
    await call(makeReq({ ...THURSDAY, from: 'ord', z: '1' }));
    // One read of the number's archive, shared by the plain page and every leg of it.
    expect(reads('flight_history').filter((c) => c.filters.flight_no)).toHaveLength(1);
  });
});

// A row the visitor just clicked on a board must never lead to "no record".
describe('GET /api/flight — a named leg the archive does not hold (yet)', () => {
  const ORD_DEC10_KEY = `agg:ORD:departures:${UA564.ORD_DEC10_DAY_START}`;
  const EWR_DEC10_ARR_KEY = 'agg:EWR:arrivals:1796878800';
  // A red-eye from San Diego (not a hub) into Newark: Wed 10:30 PM PST, Thu 6:50 AM EST.
  const SAN_DEP = 1796884200;
  const sanRow = () => ({
    identification: { number: { default: 'UA1234' } },
    status: { text: 'expected', generic: { status: { text: 'scheduled', diverted: false } } },
    time: { scheduled: { departure: SAN_DEP, arrival: SAN_DEP + 19200 }, real: {}, estimated: {} },
    airport: { origin: { code: { iata: 'SAN' }, name: 'San Diego', info: {} }, destination: { code: { iata: 'EWR' }, name: 'Newark', info: { terminal: 'C' } } },
    aircraft: { model: { code: 'B39M', text: 'Boeing 737 MAX 9' } },
  });
  beforeEach(() => vi.setSystemTime(UA564.NOW_SEC * 1000));

  it('a route this number has no archive rows for is read from the board', async () => {
    supa.history = UA564.UA564_HISTORY.filter((r) => r.origin !== 'ORD').map((r) => ({ ...r }));
    supa.snapshots.set(ORD_DEC10_KEY, snapshotRow([UA564.ORD_IAH_DEC10_BOARD_ROW], UA564.NOW_SEC - 600));
    const res = await call(makeReq({ ident: 'UA564', from: 'ORD', to: 'IAH', date: '2026-12-10' }));
    expect(res.body.status).toBe('ok');
    expect(res.body.leg).toMatchObject({ source: 'board', hub: 'ORD' });
    expect(res.body.leg.row.airport.destination.code.iata).toBe('IAH');
  });

  it('a number the archive has never seen, clicked on its board, is served from the board', async () => {
    supa.history = [];
    supa.snapshots.set(EWR_DEC10_ARR_KEY, snapshotRow([sanRow()], UA564.NOW_SEC - 600));
    const res = await call(makeReq({ ident: 'UA1234', from: 'SAN', to: 'EWR', date: '2026-12-09' }));
    expect(res.body.status).toBe('ok');
    expect(res.body.leg).toMatchObject({ source: 'board', dir: 'arrivals', hub: 'EWR', serviceDate: '2026-12-10' });
    expect(res.body.leg.row.airport.origin.code.iata).toBe('SAN');
  });

  it('a leg from a non-hub airport is the leg of its departure day, though the archive files it under the arrival day', async () => {
    supa.history = [{ flight_no: 'UA1234', service_date: '2026-12-10', origin: 'SAN', dest: 'EWR', sched_dep: SAN_DEP / 60, sched_arr: (SAN_DEP + 19200) / 60, dep_at: null, dep_basis: null, arr_at: null, arr_basis: null, status: 'expected', outcome: 'unknown', final: false, registration: null, aircraft_code: 'B39M', operator: null, airborne_at: null, last_seen: 0 }];
    const res = await call(makeReq({ ident: 'UA1234', from: 'SAN', to: 'EWR', date: '2026-12-09' }));
    expect(res.body.status).toBe('ok');
    expect(res.body.legs).toEqual([{ from: 'SAN', to: 'EWR', date: '2026-12-09', dep: SAN_DEP, selected: true }]);
  });

  it('made-up legs cost no archive read beyond the first, and nothing at all for a date off the calendar', async () => {
    supa.history = UA564.UA564_HISTORY.map((r) => ({ ...r }));
    for (const leg of [
      { from: 'ORD', to: 'IAH', date: '2026-12-10' },
      { from: 'AAA', to: 'BBB', date: '2026-12-10' },
      { from: 'ORD', to: 'IAH', date: '2026-11-01' },
      { from: 'ORD', to: 'IAH', date: '2026-12-08' },
    ]) await call(makeReq({ ident: 'UA564', ...leg }));
    expect(reads('flight_history').filter((c) => c.filters.flight_no)).toHaveLength(1);
    const bad = await call(makeReq({ ident: 'UA564', from: 'ORD', to: 'IAH', date: '2026-02-31' }));
    expect(bad.body.asked).toBeNull();
  });
});

// What a request with no leg answers is what it always answered, apart from the fields the day
// rule and the tail rule change (listed in the change's notes).
describe('GET /api/flight — a plain request, field by field', () => {
  const SAN_DEP = 1796884200;
  const sanArchive = (depSec, serviceDate) => ({ flight_no: 'UA1234', service_date: serviceDate, origin: 'SAN', dest: 'EWR', sched_dep: depSec / 60, sched_arr: (depSec + 19200) / 60, dep_at: null, dep_basis: null, arr_at: null, arr_basis: null, status: 'expected', outcome: 'unknown', final: false, registration: null, aircraft_code: null, operator: null, airborne_at: null, last_seen: 0 });
  beforeEach(() => vi.setSystemTime(UA564.NOW_SEC * 1000));

  it('lastSeen.date is the day the leg left (its departure day at the origin), not the archive day', async () => {
    // Five days ago: Fri Dec 4, 10:30 PM in San Diego, filed under Newark's arrival day, Dec 5.
    supa.history = [sanArchive(SAN_DEP - 5 * 86400, '2026-12-05')];
    const res = await call(makeReq({ ident: 'UA1234' }));
    expect(res.body.status).toBe('not-found');
    expect(res.body.lastSeen).toEqual({ date: '2026-12-04', origin: 'SAN', dest: 'EWR' });
  });

  it('leg.serviceDate for a leg only its board has is the day the archive files it under', async () => {
    // 7:30 PM Wed in San Diego, 4:50 AM Thu in Newark: archived under Thursday, Newark's arrival day.
    supa.history = [sanArchive(SAN_DEP - 5 * 86400, '2026-12-05')];
    const dep = SAN_DEP - 3 * 3600;
    const row = {
      identification: { number: { default: 'UA1234' } },
      status: { text: 'expected', generic: { status: { text: 'scheduled', diverted: false } } },
      time: { scheduled: { departure: dep, arrival: dep + 19200 }, real: {}, estimated: {} },
      airport: { origin: { code: { iata: 'SAN' }, info: {} }, destination: { code: { iata: 'EWR' }, info: {} } },
      aircraft: {},
    };
    supa.snapshots.set('agg:EWR:arrivals:1796878800', snapshotRow([row], UA564.NOW_SEC - 600));
    const res = await call(makeReq({ ident: 'UA1234' }));
    expect(res.body.status).toBe('ok');
    expect(res.body.leg).toMatchObject({ source: 'board', serviceDate: '2026-12-10' });
  });
});

describe('GET /api/flight — board reads have a ceiling no request can raise', () => {
  it('made-up legs read each board at most once per five minutes, and never a board outside the days kept', async () => {
    const { getStartOfHubDay } = await import('../src/lib/hubTz.js');
    const nowMs = UA564.NOW_SEC * 1000;
    vi.setSystemTime(nowMs);
    supa.history = [];
    const hubs = ['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX', 'NRT', 'GUM'];
    const pins = [];
    for (const hub of hubs) {
      for (const off of [-1, 0, 1]) {
        const date = new Date(getStartOfHubDay(hub, off, new Date(nowMs)) * 1000 + 12 * 3600e3).toISOString().slice(0, 10);
        pins.push({ from: hub, to: 'AAA', date }, { from: 'AAA', to: hub, date });
      }
    }
    // Tomorrow's leg into Guam: its landing window reaches Guam's day after the kept ones.
    pins.push({ from: 'AAA', to: 'GUM', date: '2026-12-11' });
    for (const pin of pins) await loadFlightPayload('UA4321', nowMs, pin);
    const first = reads('schedule_snapshots').length;
    const kept = boardKeysKept(UA564.NOW_SEC);
    expect(reads('schedule_snapshots').map((c) => c.filters.cache_key).filter((k) => !kept.has(k))).toEqual([]);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(BOARD_KEYS_MAX);
    // Asked again a minute later, and with other numbers: not one more board read.
    for (const pin of pins) await loadFlightPayload('UA4322', nowMs + 60_000, pin);
    expect(reads('schedule_snapshots').length).toBe(first);
    expect(BOARD_KEYS_MAX).toBe(63);
  });
});

describe('GET /api/flight — legs across the Pacific', () => {
  beforeEach(() => vi.setSystemTime(UA564.NOW_SEC * 1000));
  const row = (ident, from, to, dep, arr) => ({
    identification: { number: { default: ident } },
    status: { text: 'expected', generic: { status: { text: 'scheduled', diverted: false } } },
    time: { scheduled: { departure: dep, arrival: arr }, real: {}, estimated: {} },
    airport: { origin: { code: { iata: from }, info: {} }, destination: { code: { iata: to }, info: {} } },
    aircraft: {},
  });

  it('Honolulu to Guam, 8:30 PM Wednesday: lands Friday on Guam, two Guam days later, and is still found', async () => {
    const { getStartOfHubDay } = await import('../src/lib/hubTz.js');
    supa.history = [];
    const dep = 1796884200; // 2026-12-10T06:30Z = Wed Dec 9, 8:30 PM in Honolulu
    const gumFri = getStartOfHubDay('GUM', 1, new Date(UA564.NOW_SEC * 1000));
    supa.snapshots.set(`agg:GUM:arrivals:${gumFri}`, snapshotRow([row('UA200', 'HNL', 'GUM', dep, dep + 8 * 3600)], UA564.NOW_SEC - 600));
    const res = await call(makeReq({ ident: 'UA200', from: 'HNL', to: 'GUM', date: '2026-12-09' }));
    expect(res.body.status).toBe('ok');
    expect(res.body.leg).toMatchObject({ source: 'board', dir: 'arrivals', hub: 'GUM' });
  });

  it('Honolulu to Tokyo, 11:30 PM Wednesday: lands Friday in Tokyo, two Tokyo days later, and is found', async () => {
    const { getStartOfHubDay } = await import('../src/lib/hubTz.js');
    supa.history = [];
    const dep = Date.parse('2026-12-10T09:30:00Z') / 1000; // Wed Dec 9, 11:30 PM in Honolulu
    const nrtFri = getStartOfHubDay('NRT', 1, new Date(UA564.NOW_SEC * 1000));
    supa.snapshots.set(`agg:NRT:arrivals:${nrtFri}`, snapshotRow([row('UA902', 'HNL', 'NRT', dep, dep + 9 * 3600)], UA564.NOW_SEC - 600));
    const res = await call(makeReq({ ident: 'UA902', from: 'HNL', to: 'NRT', date: '2026-12-09' }));
    expect(res.body.status).toBe('ok');
    expect(res.body.leg).toMatchObject({ source: 'board', dir: 'arrivals', hub: 'NRT' });
  });

});

describe('the flight functions cannot reach a provider', () => {
  const ROOT = resolve(__dirname, '..');
  const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?:([^'"]*?)\s+from\s+)?['"]([^'"]+)['"]/g;
  const DYNAMIC_RE = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  const resolveSpec = (from, spec) => {
    const base = resolve(dirname(from), spec);
    const candidates = [base, base.replace(/\.js$/, '.ts')];
    return candidates.find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
  };
  const graph = (entry) => {
    const seen = new Set();
    const stack = [join(ROOT, entry)];
    while (stack.length) {
      const file = stack.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      const src = readFileSync(file, 'utf8');
      const specs = [...src.matchAll(IMPORT_RE)]
        .filter((m) => !/^\s*type\b/.test(m[1] || '') && !/^import\s+type\b/.test(m[0].trim()))
        .map((m) => m[2]);
      specs.push(...[...src.matchAll(DYNAMIC_RE)].map((m) => m[1]));
      for (const spec of specs) {
        if (!spec.startsWith('.')) continue;
        const next = resolveSpec(file, spec);
        if (next) stack.push(next);
      }
    }
    return [...seen].map((f) => relative(ROOT, f));
  };
  const FORBIDDEN = [
    'api/schedule.ts',
    'api/_schedule-aerodatabox.ts',
    'api/_cost-state.ts',
    'api/flight-times.ts',
    'api/irops.ts',
    'api/faa.ts',
    'api/fr24-feed.ts',
    'api/fr24-flight.ts',
    'api/_official-fr24.ts',
    'api/_fr24-scraper-transport.ts',
    'api/_united-feed.ts',
    'api/delay-explain.ts',
    'api/cron/warm-schedules.ts',
  ];

  it.each(['api/flight.ts', 'api/flight-page.ts', 'api/flight-card.ts'])('%s imports none of the metered or refreshing modules', (entry) => {
    const reachable = graph(entry);
    for (const forbidden of FORBIDDEN) {
      expect(reachable, `${forbidden} must be unreachable from ${entry}`).not.toContain(forbidden);
    }
  });

  it('api/flight.ts never fetches, writes or asks for a refresh in its own source', () => {
    const src = readFileSync(join(ROOT, 'api', 'flight.ts'), 'utf8').replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/\bfetch\(/);
    expect(src).not.toMatch(/saveScheduleSnapshot|upsert|\.insert\(|\.update\(|forceRefresh|waitUntil|kickRegSightingsRefresh|recordFeedSightings/);
  });
});
