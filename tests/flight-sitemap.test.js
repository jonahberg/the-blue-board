import { expect, it, vi, beforeEach, afterEach } from 'vitest';
import { directory } from '../src/lib/flight-directory.js';
import { addDays } from '../src/lib/flight-page.js';

const db = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/_schedule-snapshots.js', () => ({ getSupabaseAdmin: db.get }));
const today = '2026-12-25';
const row = (flight, offset) => ({
  ...flight, flight_no: flight.ident, service_date: addDays(today, offset),
  outcome: 'operated', dep_basis: 'gate', sched_dep: 500, dep_at: 510,
});
// First number lacks enough departures. The second changes routes tomorrow.
// The others include the lower boundary, and one changes only AFTER tomorrow.
const archive = directory.flatMap((f,i) => [
  ...[-7,-3,-2].slice(i === 0 ? 1 : 0).map(offset => row(f,offset)),
  ...(!i ? [row(f,0)] : []),
  ...(i === 1 || i === 2 ? [{ ...row(f,i), dest: 'ZZZ' }] : []),
]);
let handler;
const reads = [];
function database(fault) {
  return { from(table) {
    expect(table).toBe('flight_history');
    const filters = [];
    let limit;
    return {
      select() { return this; },
      in(key, values) { filters.push(r => values.includes(r[key])); return this; },
      gte(key, value) { filters.push(r => r[key] >= value); return this; },
      lt(key, value) { filters.push(r => r[key] < value); return this; },
      limit(n) { limit = n; return this; },
      retry(flag) { expect(flag).toBe(false); return this; },
      abortSignal(signal) {
        const data = archive.filter(r => filters.every(f => f(r))).slice(0, limit);
        reads.push({ data, signal });
        if (fault && data.some(r => r.flight_no === directory.at(-1).ident)) return fault;
        return { data };
      },
    };
  }};
}
async function request(method = 'GET') {
  const response = {
    headers: {}, setHeader(k,v) { this.headers[k] = v; },
    status(code) { this.code = code; return this; },
    send(body) { this.body = body; }, end() {},
  };
  await handler({method, headers:{}},response);
  return response;
}
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({now: Date.parse(today+'T12:00Z')});
  reads.length = 0;
  db.get.mockReset().mockResolvedValue(database());
  handler = (await import('../api/flight-sitemap.ts')).default;
});
afterEach(() => vi.useRealTimers());

it('shares concurrent builds, applies real date bounds and publishes exactly the eligible numbers', async () => {
  const [a,b] = await Promise.all([request(),request()]);
  expect(a.code).toBe(200);
  expect(a.headers['Content-Type']).toMatch(/^application\/xml/);
  expect(b.body).toBe(a.body);
  expect(db.get).toHaveBeenCalledTimes(1);
  const urls = [...a.body.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  expect(urls.sort()).toEqual(directory.slice(2).map(f => 'https://theblueboard.co/flight/'+f.ident).sort());
  expect(reads.length).toBeLessThanOrEqual(Math.ceil(directory.length / 25));
  expect(reads.flatMap(r=>r.data).every(r => r.service_date < addDays(today,2))).toBe(true);
  expect(await request('HEAD')).toMatchObject({code:200, body:''});
  expect(db.get).toHaveBeenCalledTimes(1);
});
it.each([
  ['empty', {data:[]}], ['truncated', {data:Array(1000).fill(row(directory[0],-1))}],
  ['error', {error:{message:'offline'}}],
])('does not publish a partial sitemap on a final %s batch', async (_,fault) => {
  db.get.mockResolvedValue(database(fault));
  expect(await request()).toMatchObject({code:503,headers:{'Retry-After':'300'}});
  await request();
  expect(db.get).toHaveBeenCalledTimes(1);
});
it('rejects writes without reading data and caps stale fallback at one day', async () => {
  expect(await request('POST')).toMatchObject({code:405,headers:{Allow:'GET, HEAD'}});
  expect(db.get).not.toHaveBeenCalled();
  db.get.mockResolvedValueOnce(null);
  expect((await request()).code).toBe(503);
  vi.advanceTimersByTime(61000);
  const good = await request();
  expect(good.code).toBe(200);
  db.get.mockResolvedValue(null);
  vi.advanceTimersByTime(3700_000);
  expect((await request()).body).toBe(good.body);
  vi.advanceTimersByTime(86400_000);
  expect((await request()).code).toBe(503);
});
