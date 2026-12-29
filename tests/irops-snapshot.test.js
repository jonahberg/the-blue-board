import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import handler, { __resetIropsForTests, getHubBoardDay } from '../api/irops.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { getSupabaseAdmin } from '../api/_schedule-snapshots.js';
import { newerDepartureSnapshot } from '../src/lib/irops-snapshot.js';

vi.mock('../api/_reg-sightings.js', () => ({ awaitRegSightings: async () => new Map() }));
vi.mock('../api/_schedule-snapshots.js', async importOriginal => ({
  ...await importOriginal(), getSupabaseAdmin: vi.fn(),
}));

const start = Date.parse('2026-12-29T21:20:00Z');
const now = start / 1000;
const old = now - 7_200;
const latest = now - 180;
const day = hub => getHubBoardDay(hub, new Date(start));
const flight = (hub, actual) => ({
  airport: { origin: { code: { iata: hub } } },
  status: { generic: { status: { text: 'departed' } } },
  time: { scheduled: { departure: now - 10_000 }, real: { departure: actual } },
});

function snapshot(hub = 'LAX') {
  const ts = day(hub).startSec;
  return {
    hub, direction: 'departures', day_ts: ts, cache_key: `agg:${hub}:departures:${ts}`,
    payload: {
      hub, dir: 'departures', partial: false, total: 1,
      meta: { generatedAt: latest, completeness: 1 },
      flights: [flight(hub, now - 10_000)],
    },
  };
}

function mockBatch(rows) {
  const query = {
    from: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(),
    abortSignal: vi.fn(async () => ({ data: rows, error: null })),
  };
  getSupabaseAdmin.mockResolvedValue(query);
  return query;
}

let staleHubs;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  __resetIropsForTests();
  __resetRateLimitersForTests();
  getSupabaseAdmin.mockReset();
  staleHubs = ['LAX', 'IAH'];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    const hub = new URL(url).searchParams.get('hub');
    const generatedAt = staleHubs.includes(hub) ? old : latest;
    return { ok: true, json: async () => ({ flights: [flight(hub, now - 7_500)], meta: { generatedAt } }) };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
async function read() {
  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ method: 'GET', headers: {} }, res);
  expect(res.code).toBe(200);
  return res;
}

it('shares one exact-key read for stale departures, reapplies serve-time checks and never enables a paid source', async () => {
  const houston = snapshot('IAH');
  houston.payload.flights[0].time.real.departure = now + 7_200;
  const query = mockBatch([snapshot(), houston]);
  const [res, joined] = await Promise.all([read(), read()]);
  expect(res.body.hubMetrics.LAX).toMatchObject({ generatedAt: latest, onTime: 1, ageSec: 180 });
  expect(res.body.hubMetrics.IAH).toMatchObject({ generatedAt: latest, operated: 0 });
  expect(joined.body.hubMetrics).toEqual(res.body.hubMetrics);
  expect(query.from).toHaveBeenCalledExactlyOnceWith('schedule_snapshots');
  expect(query.in).toHaveBeenCalledWith('cache_key', [houston.cache_key, snapshot().cache_key]);
  expect(query.gt).toHaveBeenCalledWith('expires_at', new Date(start).toISOString());
  expect(query.gte).toHaveBeenCalledWith('refreshed_at', new Date((old + 1) * 1000).toISOString());
  expect(fetch).toHaveBeenCalledTimes(9);
  for (const [url] of fetch.mock.calls) {
    const { pathname, searchParams } = new URL(url);
    expect(pathname).toBe('/api/schedule');
    for (const key of ['officialFallback', 'providerFallback', 'scraperFallback']) expect(searchParams.get(key)).toBe('0');
    expect(searchParams.has('forceRefresh')).toBe(false);
  }
});

it('does not query for fresh boards or final overnight boards', async () => {
  vi.setSystemTime(new Date('2026-12-29T11:45:00Z'));
  fetch.mockImplementation(async url => {
    const hub = new URL(url).searchParams.get('hub');
    const generatedAt = Date.now() / 1000 - (hub === 'IAH' ? 4 * 3600 : 60);
    return { ok: true, json: async () => ({ flights: [flight(hub, generatedAt)], meta: { generatedAt } }) };
  });
  const res = await read();
  expect(res.body.hubMetrics.IAH).toMatchObject({ boardDayOffset: -1, coverageGapSec: 0 });
  expect(getSupabaseAdmin).not.toHaveBeenCalled();
});

it('does not restart the edge TTL on a memory hit or regress to an old edge copy after a failed read', async () => {
  const query = mockBatch([snapshot()]);
  await read();
  vi.setSystemTime(start + 11 * 60_000);
  const cached = await read();
  expect(cached.headers['Cache-Control']).toBe('s-maxage=60, stale-while-revalidate=180');
  expect(query.from).toHaveBeenCalledTimes(1);
  vi.setSystemTime(start + 13 * 60_000);
  query.abortSignal.mockRejectedValue(new Error('offline'));
  const next = await read();
  expect(query.in).toHaveBeenLastCalledWith('cache_key', [snapshot('IAH').cache_key]);
  expect(next.body.hubMetrics.LAX.generatedAt).toBe(latest);
  expect(next.body.hubMetrics.IAH.generatedAt).toBe(old);
});

it('aborts a hung read within 1.5s and keeps the dated schedule response', async () => {
  const query = mockBatch([]);
  query.abortSignal.mockReturnValue(new Promise(() => {}));
  const pending = read();
  await vi.advanceTimersByTimeAsync(1_500);
  expect(query.abortSignal.mock.calls[0][0].aborted).toBe(true);
  const res = await pending;
  expect(res.body.hubMetrics.LAX).toMatchObject({ generatedAt: old, onTime: 0, ageSec: 7_201 });
});

it.each([
  ['wrong key', row => { row.cache_key = 'agg:IAH:departures:0'; }],
  ['wrong hub', row => { row.payload.hub = 'IAH'; }],
  ['wrong direction', row => { row.direction = 'arrivals'; }],
  ['wrong day', row => { row.day_ts -= 86400; }],
  ['off-day flight', row => { row.payload.flights[0].time.scheduled.departure -= 86400; }],
  ['partial', row => { row.payload.partial = true; }],
  ['incomplete', row => { row.payload.meta.completeness = 0.7; }],
  ['empty', row => { row.payload.flights = []; row.payload.total = 0; }],
  ['truncated', row => { row.payload.total = 5; }],
  ['bad row', row => { row.payload.flights[0] = null; }],
  ['future', row => { row.payload.meta.generatedAt = now + 60; }],
  ['same age', row => { row.payload.meta.generatedAt = old; }],
  ['older', row => { row.payload.meta.generatedAt = old - 1; }],
  ['missing build time', row => { delete row.payload.meta.generatedAt; row.refreshed_at = new Date(start).toISOString(); }],
])('rejects a snapshot with %s', (_, corrupt) => {
  const row = snapshot();
  corrupt(row);
  expect(newerDepartureSnapshot(row, 'LAX', day('LAX'), old, now)).toBeNull();
});
