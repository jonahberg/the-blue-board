import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import refreshMetar from '../api/cron/refresh-metar.js';
import { __useMetarSharedStoreForTests } from '../api/_metar-shared.js';
import { normalizeMetarRecord } from '../src/lib/metar.js';
import { METAR_SHARED_COPY_STATIONS } from '../src/lib/metar-shared.js';

// The 5-minute job keeps the nine hubs' shared weather copies recent by really asking the weather
// service every run, then still warms the edge cache with its /api/metar request.

const T0 = Date.UTC(2026, 11, 12, 18, 0, 0);
const MIN = 60 * 1000;
const SIX_HOURS = 6 * 60 * MIN;
const HUBS = 'KEWR,KIAH,KORD,KDEN,KSFO,KLAX,KIAD,RJAA,PGUM'.split(',');

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

const obs = (id, raw) => ({ station_id: id, raw_text: raw, flight_category: 'vfr' });
const rec = (id, raw) => normalizeMetarRecord(obs(id, raw));
const wire = (body) => JSON.parse(JSON.stringify(body));

// Weather-service stub: answers[id] is an observation or 'abort'. The job's own /api/metar request
// is answered by `site`. `events` records the order of asks, saves and the warm request.
let answers = {};
let site = async () => ({ ok: true, json: async () => [] });
const events = [];
function stubFetch() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const u = String(url);
    if (/\/api\/metar\?ids=/.test(u)) {
      events.push('warm');
      return site(u);
    }
    const id = u.match(/ids=([A-Z0-9]+)/)?.[1] || '';
    events.push(`ask ${id}`);
    const a = answers[id];
    if (a === 'abort') throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    if (!a) return { ok: false, status: 500 };
    return { ok: true, json: async () => ({ data: [a] }) };
  });
}
const askedIds = (fetchMock) => fetchMock.mock.calls
  .map(([u]) => String(u))
  .filter((u) => !/\/api\/metar\?ids=/.test(u))
  .map((u) => u.match(/ids=([A-Z0-9]+)/)?.[1]);

// A stand-in for the Runtime Cache: values go through JSON, as the real one's do.
function fakeCache({ set } = {}) {
  const data = new Map();
  return {
    data,
    put(key, value) { data.set(key, JSON.stringify(value)); },
    get: vi.fn(async (key) => (data.has(key) ? JSON.parse(data.get(key)) : null)),
    set: vi.fn(async (key, value, options) => {
      events.push(`save ${key}`);
      if (set) return set(key, value, options);
      data.set(key, JSON.stringify(value));
    }),
  };
}

const job = async () => {
  const res = createRes();
  await refreshMetar({ method: 'POST', headers: { authorization: 'Bearer test-cron-secret' } }, res);
  return res;
};

describe('refresh-metar job keeps the hubs\' shared copies recent', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('CRON_SECRET', 'test-cron-secret');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    events.length = 0;
    answers = {};
    site = async () => ({ ok: true, json: async () => [] });
    vi.useFakeTimers({ toFake: ['Date'], now: T0 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    __useMetarSharedStoreForTests(undefined);
  });

  it('asks the weather service for all nine hubs every run even when recent copies exist, saves them, then still makes its /api/metar request', async () => {
    const cache = fakeCache();
    for (const id of HUBS) cache.put(id, { rec: rec(id, `METAR ${id} COPY`), savedAt: T0 - MIN });
    __useMetarSharedStoreForTests(cache);
    answers = Object.fromEntries(HUBS.map((id) => [id, obs(id, `METAR ${id} NEW`)]));
    const fetchMock = stubFetch();

    const res = await job();

    expect(askedIds(fetchMock)).toEqual(HUBS);
    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.set.mock.calls.map(([k, v, o]) => [k, wire(v), o])).toEqual(HUBS.map((id) => [
      id, { rec: wire(rec(id, `METAR ${id} NEW`)), savedAt: T0 }, { ttl: SIX_HOURS / 1000, name: `metar ${id}` },
    ]));
    // Every save is finished before the edge-cache request, so that request is answered from them.
    expect(events.filter((e) => e.startsWith('save'))).toHaveLength(9);
    expect(events.indexOf('warm')).toBe(events.length - 1);
    const warm = fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => /\/api\/metar\?ids=/.test(u));
    expect(warm).toHaveLength(1);
    expect(warm[0]).toMatch(new RegExp(`ids=${HUBS.join(',')}$`));
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, stations: 9, missing: [] });
  });

  it('stations and missing are counted from the real fetch, not from the /api/metar answer', async () => {
    const cache = fakeCache();
    __useMetarSharedStoreForTests(cache);
    answers = Object.fromEntries(HUBS.filter((id) => id !== 'RJAA').map((id) => [id, obs(id, `METAR ${id} NEW`)]));
    answers.RJAA = 'abort';
    // /api/metar still has RJAA (a stale fallback), and the job must not count it.
    site = async () => ({ ok: true, json: async () => HUBS.map((id) => rec(id, `METAR ${id} ANY`)) });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubFetch();

    const res = await job();

    expect(res.body).toEqual({ ok: true, stations: 8, missing: ['RJAA'] });
    expect(cache.set.mock.calls.map(([k]) => k)).toEqual(HUBS.filter((id) => id !== 'RJAA'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('missing RJAA'));
  });

  it('a save that never finishes holds the job only briefly before the /api/metar request', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: T0 });
    __useMetarSharedStoreForTests(fakeCache({ set: () => new Promise(() => {}) }));
    answers = Object.fromEntries(HUBS.map((id) => [id, obs(id, `METAR ${id} NEW`)]));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchMock = stubFetch();

    const done = job();
    await vi.advanceTimersByTimeAsync(1999);
    expect(events).not.toContain('warm');
    await vi.advanceTimersByTimeAsync(1);
    const res = await done;

    expect(fetchMock.mock.calls.filter(([u]) => /\/api\/metar\?ids=/.test(String(u)))).toHaveLength(1);
    expect(res.body).toEqual({ ok: true, stations: 9, missing: [] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('saves still running after 2000 ms'));
  });

  it('takes its hubs from the shared-copy list: the same nine asks, the same nine saves, the same log lines, the same answer, and a byte-identical warm request', async () => {
    const cache = fakeCache();
    __useMetarSharedStoreForTests(cache);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answers = Object.fromEntries(HUBS.map((id) => [id, obs(id, `METAR ${id} NEW`)]));
    const fetchMock = stubFetch();

    let res = await job();

    expect([...METAR_SHARED_COPY_STATIONS]).toEqual(HUBS);
    expect(askedIds(fetchMock)).toEqual(HUBS);
    expect(cache.set.mock.calls.map(([k]) => k)).toEqual(HUBS);
    const warm = fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => /\/api\/metar\?ids=/.test(u));
    expect(warm).toHaveLength(1);
    expect(warm[0].endsWith('/api/metar?ids=KEWR,KIAH,KORD,KDEN,KSFO,KLAX,KIAD,RJAA,PGUM')).toBe(true);
    expect(log.mock.calls).toEqual([['METAR cache warmed: 9 stations']]);
    expect(warn).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, stations: 9, missing: [] });

    // One hub cut off: eight saves, the same two lines as before.
    log.mockClear();
    cache.set.mockClear();
    answers.PGUM = 'abort';
    res = await job();

    expect(cache.set.mock.calls.map(([k]) => k)).toEqual(HUBS.filter((id) => id !== 'PGUM'));
    expect(log.mock.calls).toEqual([['METAR cache warmed: 8 stations']]);
    expect(warn.mock.calls).toEqual([['METAR cache warm missing PGUM']]);
    expect(res.body).toEqual({ ok: true, stations: 8, missing: ['PGUM'] });
  });

  it('with no shared store the job still asks for the nine hubs and warms', async () => {
    __useMetarSharedStoreForTests(null);
    answers = Object.fromEntries(HUBS.map((id) => [id, obs(id, `METAR ${id} NEW`)]));
    const fetchMock = stubFetch();

    const res = await job();

    expect(askedIds(fetchMock)).toEqual(HUBS);
    expect(events.at(-1)).toBe('warm');
    expect(res.body).toEqual({ ok: true, stations: 9, missing: [] });
  });
});
