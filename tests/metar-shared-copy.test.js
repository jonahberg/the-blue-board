import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The saves run after the answer, handed to waitUntil. Capture each promise so a test can await the
// background work; getCache stays the real one unless a test replaces it.
const background = vi.hoisted(() => ({ tasks: [] }));
vi.mock('@vercel/functions', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getCache: vi.fn(actual.getCache),
    waitUntil: vi.fn((promise) => { background.tasks.push(promise); }),
  };
});

import { getCache, waitUntil } from '@vercel/functions';
import handler, { __resetMetarCacheForTests } from '../api/metar.js';
import { __useMetarSharedStoreForTests } from '../api/_metar-shared.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { normalizeMetarRecord } from '../src/lib/metar.js';

const T0 = Date.UTC(2026, 11, 12, 18, 0, 0);
const MIN = 60 * 1000;
const SIX_HOURS = 6 * 60 * MIN;
const HUBS = 'KEWR,KIAH,KORD,KDEN,KSFO,KLAX,KIAD,RJAA,PGUM'.split(',');

async function flushBackground() {
  while (background.tasks.length) await Promise.all(background.tasks.splice(0));
}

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

// What the weather service answers for one airport.
const obs = (id, raw) => ({
  station_id: id,
  raw_text: raw,
  flight_category: 'vfr',
  wind_dir_degrees: '280',
  wind_speed_kt: '5',
  sky_condition: [{ sky_cover: 'BKN', altitude_ft_agl: 2500 }],
});
// The record /api/metar answers for it (and saves).
const rec = (id, raw) => normalizeMetarRecord(obs(id, raw));
// The body as it goes over the wire.
const wire = (body) => JSON.parse(JSON.stringify(body));

// Weather-service stub: answers[id] is an observation, 'abort', or '500'.
let answers = {};
function stubFetch() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const id = String(url).match(/ids=([A-Z0-9]+)/)?.[1] || '';
    const a = answers[id];
    if (a === 'abort') throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    if (a === '500' || !a) return { ok: false, status: 500 };
    return { ok: true, json: async () => ({ data: [a] }) };
  });
}
const askedIds = (fetchMock) => fetchMock.mock.calls.map(([u]) => String(u).match(/ids=([A-Z0-9]+)/)?.[1]);

// A stand-in for the Runtime Cache: values go through JSON, as the real one's do.
function fakeCache({ get, set } = {}) {
  const data = new Map();
  const cache = {
    data,
    put(key, value) { data.set(key, JSON.stringify(value)); },
    get: vi.fn(async (key) => {
      if (get) return get(key);
      return data.has(key) ? JSON.parse(data.get(key)) : null;
    }),
    set: vi.fn(async (key, value, options) => {
      if (set) return set(key, value, options);
      data.set(key, JSON.stringify(value));
    }),
  };
  return cache;
}

const request = (ids, ip = '10.1.1.1') => ({
  method: 'GET',
  headers: { origin: 'http://localhost:3000', 'x-real-ip': ip },
  url: `/api/metar?ids=${ids}`,
});
async function ask(ids) {
  const res = createRes();
  await handler(request(ids), res);
  return res;
}
const LIVE_HEADERS = { 'Cache-Control': 's-maxage=300, stale-while-revalidate=600', 'Content-Type': 'application/json' };
const sharedWarnings = (warn) => warn.mock.calls.filter(([line]) => String(line).startsWith('METAR shared copy'));

beforeEach(() => {
  vi.restoreAllMocks();
  __resetMetarCacheForTests();
  __resetRateLimitersForTests();
  background.tasks.length = 0;
  answers = {};
  vi.mocked(waitUntil).mockClear();
  vi.mocked(getCache).mockReset(); // back to the real getCache, whatever a test set
  vi.useFakeTimers({ toFake: ['Date'], now: T0 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  __useMetarSharedStoreForTests(null);
});

describe('/api/metar answers from the shared copy', () => {
  it('every asked airport has a recent copy: no request to the weather service, and the body is the copies\' records', async () => {
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD COPY'), savedAt: T0 - 1 * MIN });
    cache.put('KDEN', { rec: rec('KDEN', 'METAR KDEN COPY'), savedAt: T0 - 5 * MIN });
    __useMetarSharedStoreForTests(cache);
    const fetchMock = stubFetch();

    const res = await ask('KORD,KDEN');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(res.headers).toEqual(LIVE_HEADERS);
    expect(wire(res.body)).toEqual(wire([rec('KORD', 'METAR KORD COPY'), rec('KDEN', 'METAR KDEN COPY')]));
    expect(res.body.some((r) => 'stale' in r || 'cachedAt' in r)).toBe(false);
    expect(cache.get.mock.calls.map(([k]) => k)).toEqual(['KORD', 'KDEN']);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('a mix: only the airports without a recent copy are asked for, their answers are saved, and the answer holds all in request order', async () => {
    const cache = fakeCache();
    cache.put('KDEN', { rec: rec('KDEN', 'METAR KDEN COPY'), savedAt: T0 - 2 * MIN });
    cache.put('KEWR', { rec: rec('KEWR', 'METAR KEWR OLD'), savedAt: T0 - 10 * MIN });
    __useMetarSharedStoreForTests(cache);
    answers = { KORD: obs('KORD', 'METAR KORD NEW'), KEWR: obs('KEWR', 'METAR KEWR NEW'), KIAH: obs('KIAH', 'METAR KIAH NEW') };
    const fetchMock = stubFetch();

    const res = await ask('KORD,KDEN,KEWR,KIAH');

    expect(askedIds(fetchMock)).toEqual(['KORD', 'KEWR', 'KIAH']);
    expect(res.headers).toEqual(LIVE_HEADERS);
    expect(wire(res.body)).toEqual(wire([
      rec('KORD', 'METAR KORD NEW'), rec('KDEN', 'METAR KDEN COPY'), rec('KEWR', 'METAR KEWR NEW'), rec('KIAH', 'METAR KIAH NEW'),
    ]));

    // Saved after the answer, through waitUntil: one entry per asked airport, { rec, savedAt }, kept 6 hours.
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flushBackground();
    expect(cache.set.mock.calls.map(([k, v, o]) => [k, wire(v), o])).toEqual(['KORD', 'KEWR', 'KIAH'].map((id) => [
      id,
      { rec: wire(rec(id, `METAR ${id} NEW`)), savedAt: T0 },
      { ttl: SIX_HOURS / 1000, name: `metar ${id}` },
    ]));
  });

  it('the save is not awaited, and what waitUntil is handed ends within 2 seconds even if the save never does', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: T0 });
    const cache = fakeCache({ set: () => new Promise(() => {}) });
    __useMetarSharedStoreForTests(cache);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answers = { KORD: obs('KORD', 'METAR KORD NEW') };
    stubFetch();

    const res = await ask('KORD');

    expect(wire(res.body)).toEqual(wire([rec('KORD', 'METAR KORD NEW')]));
    expect(cache.set).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    let ended = false;
    vi.mocked(waitUntil).mock.calls[0][0].then(() => { ended = true; });
    await vi.advanceTimersByTimeAsync(1999);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toBe(true);
    expect(sharedWarnings(warn)).toHaveLength(1);
  });

  it('a copy older than the freshness window is asked for; if that fails, the copy is served with stale and cachedAt', async () => {
    const cache = fakeCache();
    const savedAt = T0 - 10 * MIN;
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD OLD'), savedAt });
    __useMetarSharedStoreForTests(cache);
    answers = { KORD: 'abort' };
    const fetchMock = stubFetch();

    const res = await ask('KORD');

    expect(askedIds(fetchMock)).toEqual(['KORD']);
    expect(wire(res.body)).toEqual(wire([{ ...rec('KORD', 'METAR KORD OLD'), stale: true, cachedAt: savedAt }]));
    await flushBackground();
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('a copy older than 6 hours is never served', async () => {
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD ANCIENT'), savedAt: T0 - SIX_HOURS - 1000 });
    __useMetarSharedStoreForTests(cache);
    answers = { KORD: '500' };
    const fetchMock = stubFetch();

    const res = await ask('KORD');

    expect(askedIds(fetchMock)).toEqual(['KORD']);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('an airport that did not answer falls back to the newer of its shared copy and this server\'s last-known-good', async () => {
    const cache = fakeCache();
    __useMetarSharedStoreForTests(cache);
    answers = { KORD: obs('KORD', 'METAR KORD FIRST') };
    stubFetch();
    await ask('KORD'); // this server's last-known-good is now FIRST, saved at T0
    await flushBackground();

    // Another server saved a newer copy since.
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD OTHER SERVER'), savedAt: T0 + 5 * MIN });
    vi.setSystemTime(T0 + 20 * MIN);
    answers = { KORD: 'abort' };
    let res = await ask('KORD');
    expect(wire(res.body)).toEqual(wire([{ ...rec('KORD', 'METAR KORD OTHER SERVER'), stale: true, cachedAt: T0 + 5 * MIN }]));

    // No shared copy at all: last-known-good, exactly as before.
    cache.data.clear();
    res = await ask('KORD');
    expect(wire(res.body)).toEqual(wire([{ ...rec('KORD', 'METAR KORD FIRST'), stale: true, cachedAt: T0 }]));
  });

  it('a malformed stored value, and a stored record whose id is not the key, are ignored', async () => {
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KDEN', 'METAR KDEN UNDER THE WRONG KEY'), savedAt: T0 - MIN });
    cache.put('KDEN', 'not a copy');
    cache.put('KEWR', { rec: rec('KEWR', 'METAR KEWR NO SAVEDAT') });
    cache.put('KIAH', { rec: { ...rec('KIAH', 'METAR KIAH MARKED'), stale: true }, savedAt: T0 - MIN });
    __useMetarSharedStoreForTests(cache);
    answers = { KORD: '500', KDEN: '500', KEWR: '500', KIAH: '500' };
    const fetchMock = stubFetch();

    const res = await ask('KORD,KDEN,KEWR,KIAH');

    // Each was asked for (none was a usable fresh copy), and none is served as a fallback either.
    expect(askedIds(fetchMock)).toEqual(['KORD', 'KDEN', 'KEWR', 'KIAH']);
    expect(res.body).toEqual([]);
  });

  it('METAR_SHARED_FRESH_MS sets the freshness window', async () => {
    vi.stubEnv('METAR_SHARED_FRESH_MS', String(MIN));
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD COPY'), savedAt: T0 - 2 * MIN });
    __useMetarSharedStoreForTests(cache);
    answers = { KORD: obs('KORD', 'METAR KORD NEW') };
    const fetchMock = stubFetch();

    const res = await ask('KORD');

    expect(askedIds(fetchMock)).toEqual(['KORD']);
    expect(wire(res.body)).toEqual(wire([rec('KORD', 'METAR KORD NEW')]));
  });

  it('the default store is the Runtime Cache under its own namespace, and a saved hub copy answers the next request', async () => {
    __useMetarSharedStoreForTests(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // the package says once that it is using memory here
    answers = { KORD: obs('KORD', 'METAR KORD SAVED') };
    const fetchMock = stubFetch();

    await ask('KORD');
    await flushBackground();
    vi.setSystemTime(T0 + MIN);
    const res = await ask('KORD');

    expect(getCache).toHaveBeenCalledWith(expect.objectContaining({ namespace: 'metar' }));
    expect(askedIds(fetchMock)).toEqual(['KORD']);
    expect(wire(res.body)).toEqual(wire([rec('KORD', 'METAR KORD SAVED')]));
  });

  it('a hub\'s copy is kept under its own id, and an airport whose key would collide with it under the package\'s default hash keeps no copy (the real in-memory cache)', async () => {
    // KEWR and KD51 hash to the same key under the package's default; each hub's own id is the key,
    // and KD51 is not a hub, so it is asked of the weather service every time.
    __useMetarSharedStoreForTests(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    answers = { KEWR: obs('KEWR', 'METAR KEWR SAVED'), KD51: obs('KD51', 'METAR KD51 FIRST') };
    const fetchMock = stubFetch();

    await ask('KEWR,KD51');
    await flushBackground();
    vi.setSystemTime(T0 + MIN);
    answers.KD51 = obs('KD51', 'METAR KD51 SECOND');
    const res = await ask('KEWR,KD51');

    expect(askedIds(fetchMock)).toEqual(['KEWR', 'KD51', 'KD51']); // KEWR on the first request only
    expect(wire(res.body)).toEqual(wire([rec('KEWR', 'METAR KEWR SAVED'), rec('KD51', 'METAR KD51 SECOND')]));
    const options = vi.mocked(getCache).mock.calls.at(-1)[0];
    expect(options.namespace).toBe('metar');
    expect(options.keyHashFunction('KEWR')).toBe('KEWR');
  });

  it('METAR_SHARED_FRESH_MS is capped at 30 minutes: a setting of 7 hours asks for a copy 31 minutes old', async () => {
    vi.stubEnv('METAR_SHARED_FRESH_MS', String(7 * 60 * MIN));
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD COPY'), savedAt: T0 - 31 * MIN });
    cache.put('KDEN', { rec: rec('KDEN', 'METAR KDEN COPY'), savedAt: T0 - 29 * MIN });
    __useMetarSharedStoreForTests(cache);
    answers = { KORD: obs('KORD', 'METAR KORD NEW') };
    const fetchMock = stubFetch();

    const res = await ask('KORD,KDEN');

    expect(askedIds(fetchMock)).toEqual(['KORD']);
    expect(wire(res.body)).toEqual(wire([rec('KORD', 'METAR KORD NEW'), rec('KDEN', 'METAR KDEN COPY')]));
  });
});

describe('/api/metar: this server\'s last-known-good and the shared copy together', () => {
  const failingRead = () => fakeCache({ get: async () => { throw new Error('cache down'); } });
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('an airport answered from a recent copy is remembered: if the next shared read fails and its weather request fails, it is served stale with the copy\'s save time', async () => {
    const savedAt = T0 - 2 * MIN;
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD COPY'), savedAt });
    __useMetarSharedStoreForTests(cache);
    const fetchMock = stubFetch();
    await ask('KORD');
    expect(askedIds(fetchMock)).toEqual([]);

    __useMetarSharedStoreForTests(failingRead());
    vi.setSystemTime(T0 + 10 * MIN);
    answers = { KORD: 'abort' };
    const res = await ask('KORD');

    expect(askedIds(fetchMock)).toEqual(['KORD']);
    expect(wire(res.body)).toEqual(wire([{ ...rec('KORD', 'METAR KORD COPY'), stale: true, cachedAt: savedAt }]));
  });

  it('nine hubs answered from copies, then a failed shared read and one failed hub: nine records, that one stale', async () => {
    const savedAt = T0 - 3 * MIN;
    const cache = fakeCache();
    for (const id of HUBS) cache.put(id, { rec: rec(id, `METAR ${id} COPY`), savedAt });
    __useMetarSharedStoreForTests(cache);
    const fetchMock = stubFetch();
    await ask(HUBS.join(','));
    expect(askedIds(fetchMock)).toEqual([]);

    __useMetarSharedStoreForTests(failingRead());
    vi.setSystemTime(T0 + 10 * MIN);
    answers = Object.fromEntries(HUBS.map((id) => [id, obs(id, `METAR ${id} NEW`)]));
    answers.KEWR = 'abort';
    const res = await ask(HUBS.join(','));

    expect(askedIds(fetchMock)).toEqual(HUBS);
    expect(res.body).toHaveLength(9);
    const others = HUBS.filter((id) => id !== 'KEWR');
    expect(wire(res.body)).toEqual(wire([
      ...others.map((id) => rec(id, `METAR ${id} NEW`)),
      { ...rec('KEWR', 'METAR KEWR COPY'), stale: true, cachedAt: savedAt },
    ]));
  });

  it('a recent-copy answer does not overwrite a newer last-known-good entry', async () => {
    __useMetarSharedStoreForTests(fakeCache());
    answers = { KORD: obs('KORD', 'METAR KORD NEW') };
    stubFetch();
    await ask('KORD'); // last-known-good: NEW, at T0
    await flushBackground();

    const older = fakeCache();
    older.put('KORD', { rec: rec('KORD', 'METAR KORD OLDER COPY'), savedAt: T0 - 2 * MIN });
    __useMetarSharedStoreForTests(older);
    vi.setSystemTime(T0 + MIN);
    let res = await ask('KORD');
    expect(wire(res.body)).toEqual(wire([rec('KORD', 'METAR KORD OLDER COPY')]));

    __useMetarSharedStoreForTests(failingRead());
    vi.setSystemTime(T0 + 2 * MIN);
    answers = { KORD: 'abort' };
    res = await ask('KORD');
    expect(wire(res.body)).toEqual(wire([{ ...rec('KORD', 'METAR KORD NEW'), stale: true, cachedAt: T0 }]));
  });

  it('a newer last-known-good is served instead of an older shared copy', async () => {
    // Request 1: the shared read fails, the weather service answers: last-known-good is from T0.
    __useMetarSharedStoreForTests(failingRead());
    answers = { KORD: obs('KORD', 'METAR KORD LAST GOOD') };
    stubFetch();
    await ask('KORD');

    // Request 2, ten minutes later: the read works and finds a copy two hours old; the weather request fails.
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD TWO HOURS OLD'), savedAt: T0 - 120 * MIN });
    __useMetarSharedStoreForTests(cache);
    vi.setSystemTime(T0 + 10 * MIN);
    answers = { KORD: 'abort' };
    const res = await ask('KORD');

    expect(wire(res.body)).toEqual(wire([{ ...rec('KORD', 'METAR KORD LAST GOOD'), stale: true, cachedAt: T0 }]));
  });

  it('a shared copy newer than last-known-good is served instead', async () => {
    __useMetarSharedStoreForTests(failingRead());
    answers = { KORD: obs('KORD', 'METAR KORD LAST GOOD') };
    stubFetch();
    await ask('KORD'); // last-known-good from T0

    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD NEWER COPY'), savedAt: T0 + 5 * MIN });
    __useMetarSharedStoreForTests(cache);
    vi.setSystemTime(T0 + 20 * MIN);
    answers = { KORD: 'abort' };
    const res = await ask('KORD');

    expect(wire(res.body)).toEqual(wire([{ ...rec('KORD', 'METAR KORD NEWER COPY'), stale: true, cachedAt: T0 + 5 * MIN }]));
  });
});

// What live (before the shared copy) answers for this scenario, recorded by running the live
// handler with the same stubbed weather answers: four airports answer at T0; ten minutes later KDEN
// times out and KEWR fails, and both are backfilled from this server's last-known-good.
const live = (id, raw, marker) => ({
  station_id: id,
  raw_text: raw,
  flight_category: 'vfr',
  wind_dir_degrees: '280',
  wind_speed_kt: '5',
  sky_condition: [{ sky_cover: 'BKN', altitude_ft_agl: 2500 }],
  id,
  icaoId: id,
  stationId: id,
  rawOb: raw,
  fltCat: 'VFR',
  visib: '',
  wdir: 280,
  wspd: 5,
  temp: null,
  clouds: [{ sky_cover: 'BKN', altitude_ft_agl: 2500, cover: 'BKN', base: 2500 }],
  ...(marker ? { stale: true, cachedAt: T0 } : {}),
});
const LIVE_FIRST = {
  status: 200,
  headers: LIVE_HEADERS,
  body: [live('KORD', 'METAR KORD 121751Z A'), live('KDEN', 'METAR KDEN 121753Z A'), live('KEWR', 'METAR KEWR 121751Z A'), live('KIAH', 'METAR KIAH 121753Z A')],
};
const LIVE_SECOND = {
  status: 200,
  headers: LIVE_HEADERS,
  body: [live('KORD', 'METAR KORD 121851Z B'), live('KIAH', 'METAR KIAH 121853Z B'), live('KDEN', 'METAR KDEN 121753Z A', true), live('KEWR', 'METAR KEWR 121751Z A', true)],
};

async function runLiveScenario() {
  const fetchMock = stubFetch();
  answers = { KORD: obs('KORD', 'METAR KORD 121751Z A'), KDEN: obs('KDEN', 'METAR KDEN 121753Z A'), KEWR: obs('KEWR', 'METAR KEWR 121751Z A'), KIAH: obs('KIAH', 'METAR KIAH 121753Z A') };
  const first = await ask('KORD,KDEN,KEWR,KIAH');
  await flushBackground();
  vi.setSystemTime(T0 + 10 * MIN);
  answers = { KORD: obs('KORD', 'METAR KORD 121851Z B'), KDEN: 'abort', KEWR: '500', KIAH: obs('KIAH', 'METAR KIAH 121853Z B') };
  const second = await ask('KORD,KDEN,KEWR,KIAH');
  await flushBackground();
  const shape = (res) => ({ status: res.statusCode, headers: res.headers, body: wire(res.body) });
  return { first: shape(first), second: shape(second), upstream: askedIds(fetchMock).length };
}

describe('/api/metar when the shared read fails answers exactly as live', () => {
  // Each returns the fake cache it installed (null when there is none).
  const failures = {
    'the read rejects': () => {
      const cache = fakeCache({ get: async () => { throw new Error('cache down'); } });
      __useMetarSharedStoreForTests(cache);
      return cache;
    },
    'the read throws at once': () => {
      const cache = { ...fakeCache(), get: () => { throw new Error('cache down'); } };
      __useMetarSharedStoreForTests(cache);
      return cache;
    },
    'the read never settles (time limit)': () => {
      vi.stubEnv('METAR_SHARED_READ_TIMEOUT_MS', '25');
      const cache = fakeCache({ get: () => new Promise(() => {}) });
      __useMetarSharedStoreForTests(cache);
      return cache;
    },
    'getCache throws': () => {
      __useMetarSharedStoreForTests(undefined);
      vi.mocked(getCache).mockImplementation(() => { throw new Error('no runtime cache'); });
      return null;
    },
  };

  for (const [name, arrange] of Object.entries(failures)) {
    it(`${name}: same status, headers and body as live, every airport asked, nothing saved, one warning line per request`, async () => {
      const cache = arrange();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const got = await runLiveScenario();

      expect(got.first).toEqual(LIVE_FIRST);
      expect(got.second).toEqual(LIVE_SECOND);
      expect(got.upstream).toBe(8);
      if (cache) expect(cache.set).not.toHaveBeenCalled();
      expect(waitUntil).not.toHaveBeenCalled();
      expect(sharedWarnings(warn)).toHaveLength(2);
    });
  }

  it('no shared store (the state the older weather tests run in): same as live, and silent', async () => {
    __useMetarSharedStoreForTests(null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const got = await runLiveScenario();
    expect(got.first).toEqual(LIVE_FIRST);
    expect(got.second).toEqual(LIVE_SECOND);
    expect(got.upstream).toBe(8);
    expect(sharedWarnings(warn)).toHaveLength(0);
  });
});

describe('/api/metar when a save fails', () => {
  const saveFailures = {
    'rejects': () => fakeCache({ set: async () => { throw new Error('write refused'); } }),
    'throws at once': () => ({ ...fakeCache(), set: () => { throw new Error('write refused'); } }),
  };

  for (const [name, make] of Object.entries(saveFailures)) {
    it(`a save that ${name} does not change the answer and rejects nothing (one warning line)`, async () => {
      __useMetarSharedStoreForTests(make());
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      answers = { KORD: obs('KORD', 'METAR KORD NEW'), KDEN: obs('KDEN', 'METAR KDEN NEW') };
      stubFetch();

      const res = await ask('KORD,KDEN');

      expect(res.statusCode).toBe(200);
      expect(res.headers).toEqual(LIVE_HEADERS);
      expect(wire(res.body)).toEqual(wire([rec('KORD', 'METAR KORD NEW'), rec('KDEN', 'METAR KDEN NEW')]));
      await expect(flushBackground()).resolves.toBeUndefined();
      expect(sharedWarnings(warn)).toHaveLength(1);
    });
  }
});

// What the handler before the shared copy (commit 0d116294) answers for a request with no hub,
// recorded by running that handler with the same stubbed weather answers: three airports at T0, KLAS
// cut off with no last-known-good; ten minutes later KBOS is cut off and backfilled from this
// server's last-known-good, and KLAS fails again with none.
const BEFORE_NO_HUB_FIRST = {
  status: 200,
  headers: LIVE_HEADERS,
  body: [live('KBOS', 'METAR KBOS 121754Z A'), live('KMCO', 'METAR KMCO 121753Z A')],
};
const BEFORE_NO_HUB_SECOND = {
  status: 200,
  headers: LIVE_HEADERS,
  body: [live('KMCO', 'METAR KMCO 121853Z B'), live('KBOS', 'METAR KBOS 121754Z A', true)],
};

async function runNoHubScenario() {
  const fetchMock = stubFetch();
  answers = { KBOS: obs('KBOS', 'METAR KBOS 121754Z A'), KMCO: obs('KMCO', 'METAR KMCO 121753Z A'), KLAS: 'abort' };
  const first = await ask('KBOS,KMCO,KLAS');
  await flushBackground();
  vi.setSystemTime(T0 + 10 * MIN);
  answers = { KBOS: 'abort', KMCO: obs('KMCO', 'METAR KMCO 121853Z B'), KLAS: '500' };
  const second = await ask('KBOS,KMCO,KLAS');
  await flushBackground();
  const shape = (res) => ({ status: res.statusCode, headers: res.headers, body: wire(res.body) });
  return { first: shape(first), second: shape(second), upstream: askedIds(fetchMock) };
}

describe('/api/metar keeps the shared copy for the nine hubs only', () => {
  // Each arrangement returns the counting fake it installed (null when there is none).
  const noHubStores = {
    'the Runtime Cache (getCache hands back a counting fake)': () => {
      __useMetarSharedStoreForTests(undefined);
      const cache = fakeCache();
      vi.mocked(getCache).mockImplementation(() => cache);
      return cache;
    },
    'a counting fake handed in directly': () => {
      const cache = fakeCache();
      __useMetarSharedStoreForTests(cache);
      return cache;
    },
    'getCache would throw': () => {
      __useMetarSharedStoreForTests(undefined);
      vi.mocked(getCache).mockImplementation(() => { throw new Error('no runtime cache'); });
      return null;
    },
  };

  for (const [name, arrange] of Object.entries(noHubStores)) {
    it(`a request with no hub never opens, reads or saves the shared store, and answers exactly as before the shared copy (${name})`, async () => {
      const cache = arrange();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const got = await runNoHubScenario();

      expect(got.first).toEqual(BEFORE_NO_HUB_FIRST);
      expect(got.second).toEqual(BEFORE_NO_HUB_SECOND);
      expect(got.upstream).toEqual(['KBOS', 'KMCO', 'KLAS', 'KBOS', 'KMCO', 'KLAS']);
      expect(getCache).not.toHaveBeenCalled();
      if (cache) {
        expect(cache.get).not.toHaveBeenCalled();
        expect(cache.set).not.toHaveBeenCalled();
      }
      expect(waitUntil).not.toHaveBeenCalled();
      // Not a failed read: nothing to warn about.
      expect(sharedWarnings(warn)).toHaveLength(0);
    });
  }

  it('a mixed request: hubs with a recent copy are not asked, every other airport is, only the hub that was asked is saved, and the answer keeps today\'s order', async () => {
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD COPY'), savedAt: T0 - 2 * MIN });
    cache.put('KDEN', { rec: rec('KDEN', 'METAR KDEN OLD'), savedAt: T0 - 10 * MIN });
    cache.put('KEWR', { rec: rec('KEWR', 'METAR KEWR OLD'), savedAt: T0 - 20 * MIN });
    __useMetarSharedStoreForTests(cache);
    answers = {
      KBOS: obs('KBOS', 'METAR KBOS NEW'), KMCO: obs('KMCO', 'METAR KMCO NEW'), KDEN: obs('KDEN', 'METAR KDEN NEW'),
      KEWR: 'abort', KLAS: 'abort',
    };
    const fetchMock = stubFetch();

    const res = await ask('KBOS,KORD,KEWR,KMCO,KDEN,KLAS');

    // Only the hubs are read.
    expect(cache.get.mock.calls.map(([k]) => k)).toEqual(['KORD', 'KEWR', 'KDEN']);
    expect(askedIds(fetchMock)).toEqual(['KBOS', 'KEWR', 'KMCO', 'KDEN', 'KLAS']);
    expect(res.statusCode).toBe(200);
    expect(res.headers).toEqual(LIVE_HEADERS);
    // Answers in request order, then the fallbacks (KEWR from its older copy); KLAS has none.
    expect(wire(res.body)).toEqual(wire([
      rec('KBOS', 'METAR KBOS NEW'),
      rec('KORD', 'METAR KORD COPY'),
      rec('KMCO', 'METAR KMCO NEW'),
      rec('KDEN', 'METAR KDEN NEW'),
      { ...rec('KEWR', 'METAR KEWR OLD'), stale: true, cachedAt: T0 - 20 * MIN },
    ]));

    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flushBackground();
    expect(cache.set.mock.calls.map(([k, v, o]) => [k, wire(v), o])).toEqual([
      ['KDEN', { rec: wire(rec('KDEN', 'METAR KDEN NEW')), savedAt: T0 }, { ttl: SIX_HOURS / 1000, name: 'metar KDEN' }],
    ]);
  });

  it('a request whose only answers are from airports that are not hubs saves nothing and hands nothing to waitUntil', async () => {
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD COPY'), savedAt: T0 - MIN });
    __useMetarSharedStoreForTests(cache);
    answers = { KBOS: obs('KBOS', 'METAR KBOS NEW') };
    stubFetch();

    const res = await ask('KORD,KBOS');

    expect(wire(res.body)).toEqual(wire([rec('KORD', 'METAR KORD COPY'), rec('KBOS', 'METAR KBOS NEW')]));
    await flushBackground();
    expect(cache.set).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it('a mixed request whose shared read fails asks every airport and saves nothing, as before', async () => {
    const cache = fakeCache({ get: async () => { throw new Error('cache down'); } });
    __useMetarSharedStoreForTests(cache);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answers = { KORD: obs('KORD', 'METAR KORD NEW'), KBOS: obs('KBOS', 'METAR KBOS NEW') };
    const fetchMock = stubFetch();

    const res = await ask('KBOS,KORD');

    expect(askedIds(fetchMock)).toEqual(['KBOS', 'KORD']);
    expect(wire(res.body)).toEqual(wire([rec('KBOS', 'METAR KBOS NEW'), rec('KORD', 'METAR KORD NEW')]));
    await flushBackground();
    expect(cache.set).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
    expect(sharedWarnings(warn)).toHaveLength(1);
  });

  it('an airport that is not a hub is never read from the store and never served from it, whether its entry there is recent or old', async () => {
    const cache = fakeCache();
    cache.put('KORD', { rec: rec('KORD', 'METAR KORD COPY'), savedAt: T0 - MIN });
    cache.put('KBOS', { rec: rec('KBOS', 'METAR KBOS ENTRY'), savedAt: T0 - MIN }); // recent
    cache.put('KMCO', { rec: rec('KMCO', 'METAR KMCO ENTRY'), savedAt: T0 - 120 * MIN }); // old, within 6 hours
    __useMetarSharedStoreForTests(cache);
    answers = { KBOS: obs('KBOS', 'METAR KBOS NEW'), KMCO: 'abort' };
    const fetchMock = stubFetch();

    // With a hub in the request: only the hub is read; KBOS is asked; KMCO, cut off, is left out.
    let res = await ask('KORD,KBOS,KMCO');
    expect(cache.get.mock.calls.map(([k]) => k)).toEqual(['KORD']);
    expect(askedIds(fetchMock)).toEqual(['KBOS', 'KMCO']);
    expect(wire(res.body)).toEqual(wire([rec('KORD', 'METAR KORD COPY'), rec('KBOS', 'METAR KBOS NEW')]));

    // Ten minutes later the store holds a KBOS entry newer than this server's last-known-good, and
    // both are cut off: KBOS comes from last-known-good, KMCO is left out, and the store is not read.
    cache.put('KBOS', { rec: rec('KBOS', 'METAR KBOS NEWER ENTRY'), savedAt: T0 + 9 * MIN });
    vi.setSystemTime(T0 + 10 * MIN);
    answers = { KBOS: 'abort', KMCO: 'abort' };
    res = await ask('KBOS,KMCO');
    expect(wire(res.body)).toEqual(wire([{ ...rec('KBOS', 'METAR KBOS NEW'), stale: true, cachedAt: T0 }]));
    expect(cache.get.mock.calls.map(([k]) => k)).toEqual(['KORD']);

    await flushBackground();
    expect(cache.set).not.toHaveBeenCalled();
  });
});
