/**
 * An EMPTY partial board in /api/schedule's hot cache never outranks a complete copy the instance
 * holds, whatever the request may fall back to.
 *
 * Before 06:00 hub-local, /api/irops asks for each hub's PREVIOUS day board with every fallback
 * switched off. Since the live-feed rescue stands in only for the hub's calendar today, nothing can
 * recover that request, and the hot-cache rule used to serve a cached empty partial to it (for up to
 * a minute) while a complete copy was held. Four everyday events leave such an empty partial behind;
 * each runs here on one warm instance, then the /api/irops-shaped request follows five seconds later.
 *
 * One module instance serves every request of a case, as a warm serverless instance does; the
 * snapshot store and `waitUntil` are stubbed, and nothing reaches the network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ snapshots: new Map() }));
const background = vi.hoisted(() => ({ tasks: [] }));

vi.mock(process.cwd() + '/api/_schedule-snapshots.ts', async (importOriginal) => ({
  ...(await importOriginal()),
  loadScheduleSnapshot: async (key) => store.snapshots.get(key) ?? null,
  // The real writer never lets a partial board replace a stored complete one; nothing here needs a write.
  saveScheduleSnapshot: async () => {},
}));
vi.mock('@vercel/functions', () => ({ waitUntil: (promise) => background.tasks.push(promise) }));

import scheduleHandler, { __resetScheduleCachesForTests, resetFallbackBreaker } from '../api/schedule.js';
import iropsHandler, { __resetIropsForTests, getHubBoardDay } from '../api/irops.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { __resetAdbSpendForTests, getAdbPacedAllowance, isAdbBudgetExhausted, isAdbOrganicRefreshGated, recordAdbUnits } from '../api/_cost-state.js';
import { getHubLocalHour, getStartOfHubDay } from '../src/lib/hubTz.js';

const HUBS = ['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX', 'NRT', 'GUM'];
const STORED_AGE_MS = 3 * 3600 * 1000;
const FLIGHTS = 30;

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

/** A complete departures board of FLIGHTS flights that all left during the day starting `dayStartSec`. */
function completeBoard(hub, dayStartSec) {
  const flights = Array.from({ length: FLIGHTS }, (_, i) => {
    const dep = dayStartSec + 6 * 3600 + i * 600;
    return {
      identification: { number: { default: `UA${100 + i}` } },
      airport: { origin: { code: { iata: hub } }, destination: { code: { iata: 'LAX' } } },
      status: { text: 'Departed', generic: { status: { text: 'departed' } } },
      aircraft: { model: { code: 'B738' }, registration: '' },
      time: { scheduled: { departure: dep, arrival: dep + 3 * 3600 }, real: { departure: dep + 300 } },
    };
  });
  return {
    flights,
    total: FLIGHTS,
    partial: false,
    hub,
    dir: 'departures',
    meta: { source: 'aerodatabox', completeness: 1, generatedAt: Math.floor((Date.now() - STORED_AGE_MS) / 1000) },
  };
}

/** Store a complete copy of `hub`'s board for the day starting `dayStartSec`, built three hours ago. */
function storeComplete(hub, dayStartSec) {
  store.snapshots.set(`agg:${hub}:departures:${dayStartSec}`, {
    data: completeBoard(hub, dayStartSec),
    refreshedAt: Date.now() - STORED_AGE_MS,
  });
}

const PARTIAL_FLIGHTS = 12;

/** Store only a partial copy (12 of the flights, two pages missing) of the day starting `dayStartSec`. */
function storePartial(hub, dayStartSec) {
  const board = completeBoard(hub, dayStartSec);
  board.flights = board.flights.slice(0, PARTIAL_FLIGHTS);
  board.total = PARTIAL_FLIGHTS;
  board.partial = true;
  board.meta = { ...board.meta, partialReason: 'page_fetch_failed', pagesFailed: 2, completeness: 0.4 };
  store.snapshots.set(`agg:${hub}:departures:${dayStartSec}`, { data: board, refreshedAt: Date.now() - STORED_AGE_MS });
}

/** Every outbound request, by kind. The provider and the official API are the paid ones. */
const calls = { provider: 0, official: 0 };

/** The free sources each request reads: the live feed and the web schedule (FR24 airport pages). */
const free = { liveFeed: 0, scrape: 0 };

/** What the live feed shows: no aircraft unless a case puts one there. */
const feed = { rows: {} };

async function fakeFetch(input) {
  const url = String(input);
  // The host is compared exactly: a substring test would also match a look-alike address.
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = '';
  }
  if (url.includes('/api/schedule?')) {
    // /api/irops reading /api/schedule, answered in-process by the same warm instance.
    const res = createRes();
    const query = Object.fromEntries(new URL(url).searchParams);
    await scheduleHandler({ method: 'GET', headers: { 'user-agent': 'BlueBoard-IROPS/1.0' }, query }, res);
    return { ok: res.statusCode < 400, status: res.statusCode, json: async () => res.body };
  }
  if (url.includes('aedbx/aerodatabox')) {
    calls.provider += 1;
    return { ok: false, status: 500, text: async () => 'provider down', json: async () => ({}), headers: { get: () => null } };
  }
  if (host === 'fr24api.flightradar24.com') calls.official += 1;
  if (url.includes('common/v1/airport.json')) free.scrape += 1;
  if (host === 'data-cloud.flightradar24.com') {
    free.liveFeed += 1;
    return { ok: true, json: async () => ({ full_count: Object.keys(feed.rows).length, version: 4, ...feed.rows }) };
  }
  return {
    ok: false,
    status: 403,
    text: async () => 'Cloudflare challenge',
    json: async () => ({}),
    headers: { get: (name) => (String(name).toLowerCase() === 'cf-mitigated' ? 'challenge' : null) },
  };
}

/** Let the background work the last request started finish (it does, within seconds, in production). */
async function settle() {
  while (background.tasks.length) await Promise.allSettled(background.tasks.splice(0));
}

async function ask(query, headers = {}) {
  const res = createRes();
  await scheduleHandler({ method: 'GET', headers: { origin: 'http://localhost:3000', ...headers }, query }, res);
  await settle();
  return res;
}

const later = (ms) => vi.setSystemTime(new Date(Date.now() + ms));

/** /api/irops's request: the previous day before 06:00 hub-local, every fallback off. */
const iropsShaped = (hub, timestamp) => ({
  hub, dir: 'departures', timestamp: String(timestamp), officialFallback: '0', providerFallback: '0', scraperFallback: '0',
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(globalThis, 'fetch').mockImplementation(fakeFetch);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  process.env.AERODATABOX_API_KEY = 'adb-test-key';
  process.env.AERODATABOX_DAILY_UNIT_BUDGET = '1400';
  process.env.CRON_SECRET = 'test-cron-secret';
  process.env.SCHEDULE_RETRY_DELAY_SCALE = '0';
  process.env.AERODATABOX_INTER_WINDOW_DELAY_MS = '0';
  process.env.AERODATABOX_RETRY_BASE_MS = '0';
  __resetScheduleCachesForTests();
  // Every case starts cold: the breaker reset also drops the module's live-feed copy (15 s) and any
  // quota block, which would otherwise carry one case's live-feed answer into the next.
  resetFallbackBreaker();
  __resetRateLimitersForTests();
  __resetAdbSpendForTests();
  __resetIropsForTests();
  store.snapshots.clear();
  background.tasks = [];
  calls.provider = 0;
  calls.official = 0;
  free.liveFeed = 0;
  free.scrape = 0;
  feed.rows = {};
});

afterEach(async () => {
  await settle();
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const key of [
    'AERODATABOX_API_KEY', 'AERODATABOX_DAILY_UNIT_BUDGET', 'CRON_SECRET', 'SCHEDULE_RETRY_DELAY_SCALE',
    'AERODATABOX_INTER_WINDOW_DELAY_MS', 'AERODATABOX_RETRY_BASE_MS',
  ]) delete process.env[key];
});

// 04:30 hub-local on Saturday Dec 12 2026: ORD, and Guam (west of the date line, UTC+10).
const AT_0430 = { ORD: '2026-12-12T10:30:00Z', GUM: '2026-12-11T18:30:00Z' };

const TRIGGERS = {
  "a dashboard Yesterday request served from a stored copy over an hour old, while the provider fails": async (hub, yesterday) => {
    const res = await ask({ hub, dir: 'departures', timestamp: String(yesterday) });
    expect(res.body.flights).toHaveLength(FLIGHTS);
    expect(calls.provider).toBeGreaterThan(0); // its background refresh asked the provider, which failed
  },
  'the same while the pace line holds the provider back': async (hub, yesterday) => {
    await recordAdbUnits(getAdbPacedAllowance(Date.now()) + 5);
    expect(isAdbOrganicRefreshGated(Date.now())).toBe(true);
    expect(isAdbBudgetExhausted()).toBe(false);
    const res = await ask({ hub, dir: 'departures', timestamp: String(yesterday) });
    expect(res.body.flights).toHaveLength(FLIGHTS);
    expect(calls.provider).toBe(0); // held back, not failed
  },
  "the cron's final warm of yesterday failing": async (hub, yesterday) => {
    const res = await ask(
      { hub, dir: 'departures', timestamp: String(yesterday), officialFallback: '0', providerFallback: '1', scraperFallback: '0', forceRefresh: '1' },
      { authorization: 'Bearer test-cron-secret' },
    );
    expect(res.body.flights).toHaveLength(FLIGHTS);
    expect(calls.provider).toBeGreaterThan(0);
  },
  'an earlier /api/irops request': async (hub, yesterday) => {
    const res = await ask(iropsShaped(hub, yesterday));
    expect(res.body.flights).toHaveLength(FLIGHTS);
  },
};

describe('an empty partial left in the hot cache never outranks the complete copy the instance holds', () => {
  for (const [hub, at] of Object.entries(AT_0430)) {
    for (const [trigger, run] of Object.entries(TRIGGERS)) {
      it(`${hub} at 04:30: after ${trigger}, /api/irops's request five seconds later gets the complete copy`, async () => {
        vi.setSystemTime(new Date(at));
        expect(getHubLocalHour(hub)).toBe(4);
        const yesterday = getStartOfHubDay(hub, -1);
        storeComplete(hub, yesterday);

        await run(hub, yesterday);
        later(5000);
        const before = { ...calls };
        const res = await ask(iropsShaped(hub, yesterday));

        expect(res.statusCode).toBe(200);
        expect(res.body.partial).toBe(false);
        expect(res.body.flights).toHaveLength(FLIGHTS);
        expect(res.body.meta.fallbackScope).toBe('exact');
        // No paid call: every fallback of this request is off.
        expect(calls).toEqual(before);
        expect(calls.official).toBe(0);
      });
    }
  }
});

describe('/api/irops, reading /api/schedule in-process on one warm instance', () => {
  it('does not zero the hubs before 06:00 local after an earlier /api/irops run left empty partials behind', async () => {
    vi.setSystemTime(new Date('2026-12-12T10:30:00Z')); // 04:30 at ORD and IAH; 02:30 at SFO; 19:30 at NRT
    for (const hub of HUBS) storeComplete(hub, getHubBoardDay(hub).startSec);
    const beforeSix = HUBS.filter((hub) => getHubBoardDay(hub).dayOffset === -1);
    expect(beforeSix).toEqual(['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX']);

    const irops = async () => {
      const res = createRes();
      await iropsHandler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: {} }, res);
      await settle();
      return res;
    };

    const first = await irops();
    expect(first.statusCode).toBe(200);

    // Another /api/irops instance (or this one past its 15-minute cache, with no per-hub copy) asks again.
    later(5000);
    __resetIropsForTests();
    const second = await irops();
    expect(second.statusCode).toBe(200);
    const totals = Object.fromEntries(HUBS.map((hub) => [hub, second.body.hubMetrics?.[hub]?.total ?? null]));
    expect(totals).toEqual(Object.fromEntries(HUBS.map((hub) => [hub, FLIGHTS])));
    expect(calls.provider).toBe(0);
    expect(calls.official).toBe(0);
  });
});

describe('with no complete copy held, the same request gets an empty board and no paid call', () => {
  for (const [hub, at] of Object.entries(AT_0430)) {
    it(`${hub} at 04:30, nothing stored and an aircraft leaving the hub now: not filled from the live feed, twice`, async () => {
      vi.setSystemTime(new Date(at));
      const yesterday = getStartOfHubDay(hub, -1);
      feed.rows = {
        'live-1': ['A1', 41.9, -87.9, 270, 12000, 300, '', '', 'B738', 'N12345', Math.floor(Date.now() / 1000), hub, 'LAX', 'UA2001', 0, 1500, 'UAL2001', '', 'UAL'],
      };
      for (const step of ['first', 'five seconds later']) {
        if (step !== 'first') later(5000);
        const res = await ask(iropsShaped(hub, yesterday));
        expect(res.statusCode, step).toBe(200);
        expect(res.body.partial, step).toBe(true);
        expect(res.body.flights, step).toEqual([]);
        expect(res.body.meta.source, step).not.toBe('live-feed');
      }
      expect(calls).toEqual({ provider: 0, official: 0 });
    });
  }
});

describe('with only a partial copy stored, the same request gets its rows every time, as on the live site', () => {
  for (const [hub, at] of Object.entries(AT_0430)) {
    it(`${hub} at 04:30: the stored partial's rows at first, five seconds later and two minutes later`, async () => {
      vi.setSystemTime(new Date(at));
      const yesterday = getStartOfHubDay(hub, -1);
      storePartial(hub, yesterday);
      for (const [step, wait] of [['first', 0], ['five seconds later', 5000], ['two minutes later', 115000]]) {
        later(wait);
        const res = await ask(iropsShaped(hub, yesterday));
        expect(res.statusCode, step).toBe(200);
        expect(res.body.partial, step).toBe(true);
        expect(res.body.flights, step).toHaveLength(PARTIAL_FLIGHTS);
        expect(res.body.meta.fallbackScope, step).toBe('persistent_partial');
      }
      expect(calls).toEqual({ provider: 0, official: 0 });
    });
  }
});

describe('with nothing stored, each request makes one free attempt and no paid call, and nothing loops', () => {
  for (const [hub, at] of Object.entries(AT_0430)) {
    it(`${hub} at 04:30: one web-schedule attempt per request, no live-feed read, no paid call`, async () => {
      vi.setSystemTime(new Date(at));
      const yesterday = getStartOfHubDay(hub, -1);
      for (const [step, wait] of [['first', 0], ['five seconds later', 5000], ['two minutes later', 115000]]) {
        later(wait);
        const before = { ...free };
        const res = await ask(iropsShaped(hub, yesterday));
        expect(res.body.flights, step).toEqual([]);
        expect({ scrape: free.scrape - before.scrape, liveFeed: free.liveFeed - before.liveFeed }, step).toEqual({ scrape: 1, liveFeed: 0 });
      }
      expect(calls).toEqual({ provider: 0, official: 0 });
      expect(background.tasks).toEqual([]);
    });
  }
});
