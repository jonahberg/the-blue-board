import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLookupGuard } from '../api/_lookup-traffic.js';
import { lookupHeaders } from '../src/lib/lookup-traffic.js';
import history from '../api/aircraft-history.js';
import lookup from '../api/fr24-flight.js';
import times from '../api/flight-times.js';

vi.mock(process.cwd() + '/api/_schedule-snapshots.ts', () => ({
  getSupabaseAdmin: async () => null,
  loadBoardsListingFlight: async () => ({ boards: new Map(), failed: false }),
}));
vi.mock(process.cwd() + '/api/_reg-sightings.ts', () => ({ awaitRegSightings: async () => new Map() }));

const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';
const linux = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const req = (n, ua = win, extra = {}) => ({
  headers: { 'user-agent': ua, 'x-real-ip': '192.0.2.' + n, 'sec-fetch-site': 'same-origin', ...extra },
});

describe('paid lookup policy', () => {
  it('limits rotating profiles together, without penalizing a Watch list, other browsers or active users', () => {
    const check = createLookupGuard();
    const route = 'aircraft-history';
    for (let i = 0; i < 20; i++) expect(check(req(1), route, i)).toBeNull();
    expect(check(req(2, linux), route, 100)).toBeNull();
    expect(check(req(3), route, 200)).toBeNull();
    expect(check(req(4, linux), route, 300)).toBe('burst');
    expect(check(req(4, linux), 'schedule', 300)).toBeNull();
    expect(check(req(4, win.replace('145.', '146.')), route, 300)).toBeNull();
    expect(check(req(4, win, { 'x-board-lookup': 'interactive' }), route, 300)).toBeNull();
    expect(check(req(4, win, { 'x-board-lookup': 'interactive', 'sec-fetch-site': 'cross-site' }), route, 300)).toBe('cross-site');
    expect(check(req(4, linux), route, 71000)).toBe('burst');
    expect(check(req(4, linux), route, 90000)).toBeNull();
  });

  it('does not require hints, cookies, referrers, or a gesture', () => {
    const check = createLookupGuard();
    for (const headers of [{}, { 'user-agent': linux }, { 'user-agent': 'BlueBoard-WatchAlerts/1.0' }]) {
      expect(check({ headers }, 'flight-times')).toBeNull();
    }
    expect(lookupHeaders({ userAgent: win }, true)['X-Board-Lookup']).toBe('interactive');
    expect(lookupHeaders({ userAgent: win, webdriver: true }, true)['X-Board-Lookup']).toBe('automated');
    expect(lookupHeaders({ get userAgent() { throw new TypeError(); } })).toEqual({ Accept: 'application/json' });
    expect(lookupHeaders({ userAgent: win, get userActivation() { throw new TypeError(); } })).toEqual({ Accept: 'application/json' });
    expect(lookupHeaders(undefined)).toEqual({ Accept: 'application/json' });
    expect(lookupHeaders({ userAgent: win })).toEqual({ Accept: 'application/json' });
    expect(lookupHeaders({ userAgent: linux, webdriver: true })['X-Board-Lookup']).toBe('automated');
    expect(lookupHeaders({ userAgent: win, userActivation: { hasBeenActive: true } })['X-Board-Lookup']).toBe('interactive');
    expect(check(req(1, win, { 'sec-ch-ua': '"Chromium";v="145"' }), 'schedule')).toBeNull();
    expect(check(req(1, win, { 'sec-ch-ua': '"Chromium";v="151"' }), 'schedule')).toBe('inconsistent-client');
  });
});

async function ask(handler, query, headers) {
  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ method: 'GET', query, headers }, res);
  return res;
}

describe('cold and warm FR24 lookups', () => {
  beforeEach(() => {
    vi.stubEnv('FR24_API_TOKEN', 'test');
    vi.stubEnv('SCHEDULE_OFFICIAL_FALLBACK_ENABLED', 'true');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{"data":[]}', { status: 200 }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it.each([
    ['history', history, { reg: 'N32567' }, { 'user-agent': win, 'x-board-lookup': 'automated' }],
    ['position and summary', lookup, { flight: 'UA3201' }, { 'sec-purpose': 'prefetch;prerender' }],
    ['flight times', times, { flight: 'UA3202' }, { 'user-agent': 'Googlebot/2.1' }],
  ])('skips paid %s on a cold miss without poisoning a subsequent normal request', async (_, handler, query, headers) => {
    const limited = await ask(handler, query, headers);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['Cache-Control']).toContain('no-store');
    expect(limited.body.reason).toBe('STORED_ONLY');
    expect(fetch).not.toHaveBeenCalled();
    await ask(handler, query, req(10, linux).headers);
    expect(fetch.mock.calls.some(([url]) => new URL(url).hostname === 'fr24api.flightradar24.com')).toBe(true);
  });

  it('keeps cached history available to bots without paying for it again', async () => {
    const query = { reg: 'N37501' };
    await ask(history, query, {});
    const warm = await ask(history, query, { 'user-agent': 'GPTBot/1.0' });
    expect(warm.body).toMatchObject({ cached: true, success: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the Watch opt-out and allows an operator rollback independently of spend limits', async () => {
    await ask(times, { flight: 'UA3210', officialFallback: '0' }, { 'user-agent': 'BlueBoard-WatchAlerts/1.0' });
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv('FR24_CRAWLER_GUARD', 'off');
    await ask(history, { reg: 'N33677' }, { purpose: 'prefetch' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

it('consolidates concurrent aircraft lookups after the guard and keeps crawler misses separate', async () => {
  vi.stubEnv('FR24_API_TOKEN','test');
  vi.stubEnv('SCHEDULE_OFFICIAL_FALLBACK_ENABLED','true');
  vi.stubEnv('FR24_SUMMARY_LIMIT_MODE','count');
  const upstream = vi.spyOn(globalThis,'fetch').mockImplementation(async () => new Response('{"data":[]}'));
  try {
    const query = { reg:'N98871' };
    const [first,second,bot] = await Promise.all([
      ask(history, query, req(71,'Safari').headers),
      ask(history, query, req(72,'Safari').headers),
      ask(history, query, req(73,'Googlebot/2.1').headers),
    ]);
    expect(first.body.success).toBe(true);
    expect(second.body).toEqual(first.body);
    expect(bot.statusCode).toBe(429);
    expect(upstream).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllEnvs(); vi.restoreAllMocks(); }
});
