// No provider, no writes. The fake database supports just the archive query.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import handler, { __resetRouteForTests } from '../api/route.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';

const db = vi.hoisted(() => ({ from: vi.fn() }));
const client = vi.hoisted(() => vi.fn());
vi.mock('../api/_schedule-snapshots.js', () => ({ getSupabaseAdmin: client }));

const now = Date.parse('2026-12-20T05:30:00Z'); // Dec 19, 23:30 Chicago
const minutes = iso => Date.parse(iso) / 60000;
const dep = minutes('2026-12-19T16:00:00Z');
function leg(extra = {}) {
  return {
    flight_no: 'UA123', origin: 'ORD', dest: 'LGA', service_date: '2026-12-19',
    sched_dep: dep, sched_arr: dep + 135, dep_at: dep + 12, arr_at: null,
    dep_basis: 'gate', arr_basis: null, status: 'departed', airborne_at: dep + 18,
    outcome: 'operated', aircraft_code: 'B737', last_seen: dep + 25, final: true,
    ...extra,
  };
}
const reads = [];
const answer = vi.fn();
async function request(from = 'ORD', to = 'LGA', overrides = {}) {
  const response = {
    headers: {}, setHeader(k, v) { this.headers[k] = v; return this; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  return handler({ method: 'GET', headers: {}, query: { from, to }, ...overrides }, response);
}

beforeEach(() => {
  vi.useFakeTimers({ now });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('unexpected network call'); }));
  __resetRateLimitersForTests();
  __resetRouteForTests();
  reads.length = 0;
  client.mockReset().mockResolvedValue(db);
  answer.mockReset().mockResolvedValue({ data: [leg()], count: 1 });
  db.from.mockReset().mockImplementation(table => {
    const read = { table, eq: {} };
    reads.push(read);
    return {
      select(columns, opts) { read.columns = columns.split(','); read.opts = opts; return this; },
      eq(key, value) { read.eq[key] = value; return this; },
      gte(key, value) { read.min = [key, value]; return this; },
      lte(key, value) { read.max = [key, value]; return this; },
      limit(n) { read.limit = n; return this; },
      retry(retry) { read.retry = retry; return this; },
      abortSignal(signal) { read.signal = signal; return answer(); },
    };
  });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('coalesces one exact directional read and returns only public archive columns in their original units', async () => {
  answer.mockResolvedValue({ data: [leg({ registration: 'PRIVATE', operator: 'UAL', on_dep_board: true })], count: 1 });
  const [a, b] = await Promise.all([request('ord', 'lga'), request('ORD', 'LGA')]);
  expect(a.code).toBe(200);
  expect(a.headers['Cache-Control']).toContain('s-maxage=');
  expect(b.body).toEqual(a.body);
  expect(a.body).toEqual({
    from: 'ORD', to: 'LGA', start: '2026-11-21', end: '2026-12-18', today: '2026-12-19', asOf: now,
    rows: [leg({ local_date: '2026-12-19' })],
  });
  expect(reads).toHaveLength(1);
  expect(reads[0]).toMatchObject({
    table: 'flight_history', eq: { origin: 'ORD', dest: 'LGA' }, opts: { count: 'exact' },
    min: ['service_date', '2026-11-21'], max: ['service_date', '2026-12-20'], retry: false, limit: 1000,
  });
  expect(reads[0].columns.sort()).toEqual(Object.keys(leg()).sort());
  vi.advanceTimersByTime(60000);
  expect((await request()).body.asOf).toBe(now);
  expect(reads).toHaveLength(1);
  answer.mockResolvedValue({ data: [], count: 0 });
  expect((await request('LGA', 'ORD')).code).toBe(404);
  expect(reads[1].eq).toEqual({ origin: 'LGA', dest: 'ORD' });
});

it('uses the departure date across the date line, preserves arrival-board dates and trims padding', async () => {
  const inbound = (service_date, iso) => leg({ origin: 'HND', dest: 'SFO', service_date, sched_dep: minutes(iso) });
  const data = [
    inbound('2026-11-20', '2026-11-20T16:30:00Z'), // Nov 21 Tokyo, before start
    inbound('2026-11-21', '2026-11-21T16:30:00Z'), // Nov 22 Tokyo
    inbound('2026-12-20', '2026-12-20T16:30:00Z'), // Dec 21 Tokyo
    inbound('2026-12-21', '2026-12-21T16:30:00Z'), // Dec 22 Tokyo, after tomorrow
  ];
  answer.mockResolvedValue({ data, count: data.length });
  const { body } = await request('HND', 'SFO');
  expect(body).toMatchObject({ start: '2026-11-22', end: '2026-12-19', today: '2026-12-20' });
  expect(body.rows.map(row => [row.local_date, row.service_date])).toEqual([
    ['2026-11-22', '2026-11-21'], ['2026-12-21', '2026-12-20'],
  ]);
  expect(reads[0].min).toEqual(['service_date', '2026-11-20']);
  expect(reads[0].max).toEqual(['service_date', '2026-12-23']);
});

it('keeps unknown and uncertain rows without inventing a scheduled departure', async () => {
  const row = leg({ origin: 'ZZZ', dest: 'GUM', status: 'canceleduncertain', airborne_at: null,
    sched_dep: null, outcome: 'unknown', final: false, dep_at: null, dep_basis: null, aircraft_code: null });
  answer.mockResolvedValue({ data: [row], count: 1 });
  expect((await request('ZZZ', 'GUM')).body).toMatchObject({
    today: '2026-12-20', rows: [{ ...row, local_date: row.service_date }],
  });
});

it('does not cache the old window across origin-local midnight', async () => {
  vi.setSystemTime(Date.parse('2026-12-20T05:59:59Z'));
  expect((await request()).headers['Cache-Control']).toBe('no-store');
  vi.advanceTimersByTime(2000);
  expect((await request()).body.today).toBe('2026-12-20');
  expect(reads).toHaveLength(2);
});

it.each([
  ['truncated', { data: [leg()], count: 1001 }, 503],
  ['missing count', { data: [leg()], count: null }, 503],
  ['wrong route', { data: [leg({ dest: 'SEA' })], count: 1 }, 503],
  ['wrong units', { data: [leg({ sched_dep: now })], count: 1 }, 503],
  ['missing basis', { data: [leg({ dep_basis: null })], count: 1 }, 503],
  ['read failure', { error: { message: 'PRIVATE' } }, 503],
  ['empty', { data: [], count: 0 }, 404],
])('returns a clear error and no misleading sample on %s', async (_, result, code) => {
  answer.mockResolvedValue(result);
  const res = await request();
  expect(res.code).toBe(code);
  expect(res.body).toEqual({ error: expect.any(String) });
  expect(res.body.error).not.toContain('PRIVATE');
  if (code === 503) expect(res.headers['Cache-Control']).toBe('no-store');
});

it('handles an unavailable database and aborts a stalled read with a bounded number of pending requests', async () => {
  client.mockResolvedValueOnce(null);
  expect((await request()).code).toBe(503);
  answer.mockImplementation(() => new Promise(() => {}));
  const pending = ['DEN', 'SFO', 'IAD', 'EWR'].map(hub => request(hub));
  expect((await request('IAH')).code).toBe(429);
  await vi.advanceTimersByTimeAsync(3500);
  expect(reads).toHaveLength(4);
  expect(reads.every(r => r.signal.aborted)).toBe(true);
  expect((await request('IAH')).code).toBe(429);
  await vi.advanceTimersByTimeAsync(2000);
  expect((await Promise.all(pending)).every(r => r.code === 503)).toBe(true);
  expect(reads).toHaveLength(8);
  expect(reads.every(r => r.signal.aborted)).toBe(true);
});

it('rejects malformed, duplicate, same-airport and non-hub pairs before reading', async () => {
  for (const [from, to] of [['ORD', 'LGA1'], ['ord', 'ORD'], ['LGA', 'BOS'], [['DEN', 'ORD'], 'SFO'], ['ORD', '']]) {
    expect((await request(from, to)).code).toBe(400);
  }
  expect((await request('ORD', 'LGA', { method: 'POST' })).code).toBe(405);
  expect((await request('ORD', 'LGA', { headers: { origin: 'https://other.example' } })).code).toBe(403);
  let response;
  for (let n = 0; n < 21; n++) response = await request('invalid');
  expect(response.code).toBe(429);
  expect(response.headers['Cache-Control']).toBe('no-store');
  expect(client).not.toHaveBeenCalled();
});

it('shares a single recovery read and caches its successful result', async () => {
  answer.mockResolvedValueOnce({ status: 503, error: { code: 'temporarily_unavailable' } });
  const requests = [request(), request()];
  await vi.advanceTimersByTimeAsync(250);
  expect((await Promise.all(requests)).map(r => r.code)).toEqual([200, 200]);
  expect((await request()).code).toBe(200);
  expect(reads).toHaveLength(2);
});

it('does not amplify upstream rate limiting and allows a manual retry after a second', async () => {
  answer.mockResolvedValueOnce({ status: 429, error: { code: 'busy' } });
  expect((await request()).code).toBe(503);
  expect((await request()).code).toBe(503);
  expect(reads).toHaveLength(1);
  vi.advanceTimersByTime(1100);
  expect((await request()).code).toBe(200);
  expect(reads).toHaveLength(2);
});
