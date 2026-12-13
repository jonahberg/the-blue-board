import { describe, it, expect } from 'vitest';

import { HUB_ORDER } from '../src/lib/hub-health.js';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import {
  AGE_CHIP_THRESHOLD_SECONDS,
  AGG_CACHE_MAX_BOARDS,
  MAX_SCHEDULE_RETRIES,
  activeAdvFilterCount,
  advFilterLabel,
  aggCacheGet,
  aggCacheKey,
  aggCacheSet,
  boardAgeSec,
  boardAsOfMs,
  boardConditionAt,
  boardIsForDay,
  boardLoadMessage,
  completenessSuffix,
  describeBoardCondition,
  formatBoardAsOf,
  hubTzAbbrev,
  pruneSwapSnapshots,
  retryDelayMs,
  serverClockOffsetSec,
  shouldAutoScroll,
  shouldRetryPartial,
  swapStorageKey,
  swapSummary,
  emptyBoardReason,
  staleFollowUpDelayMs,
  STALE_FOLLOW_UP_MS,
} from '../src/lib/schedule-load.js';

describe('cache + storage keys are the shipped strings', () => {
  it('aggregation cache key', () => {
    expect(aggCacheKey('ORD', 'departures', 1757649600)).toBe('agg-ORD-departures-1757649600');
  });

  it("swap snapshot key uses underscores and the board's start of hub-local day", () => {
    expect(swapStorageKey('ORD', 'departures', 1765519200)).toBe('bb_sched_ORD_departures_1765519200');
    expect(swapStorageKey('DEN', 'arrivals', 1765436400)).toBe('bb_sched_DEN_arrivals_1765436400');
  });
});

describe('swap snapshots stay bounded (pruneSwapSnapshots)', () => {
  /** A Storage stand-in with the enumeration API (length, key) the prune needs. */
  function memoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
      get length() {
        return map.size;
      },
      key: (i) => [...map.keys()][i] ?? null,
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
      keys: () => [...map.keys()].sort(),
    };
  }

  const TODAY = 1765519200; // a start of hub-local day, seconds
  const H = 3600;
  const key = (sec) => swapStorageKey('ORD', 'departures', sec);

  it("keeps yesterday, today and tomorrow; removes older days and the old offset keys; touches nothing else", () => {
    const storage = memoryStorage({
      [key(TODAY - 72 * H)]: '{}',
      [key(TODAY - 48 * H)]: '{}',
      [key(TODAY - 24 * H)]: '{}',
      [key(TODAY)]: '{}',
      [key(TODAY + 24 * H)]: '{}',
      bb_sched_ORD_departures_0: '{}',
      'bb_sched_ORD_departures_-1': '{}',
      bb_sched_ORD_departures_1: '{}',
      bb_sched_ORD_arrivals_0: '{}',
      [swapStorageKey('ORD', 'arrivals', TODAY - 72 * H)]: '{}',
      bb_sched_DEN_departures_0: '{}',
      bb_sched_preload_ts: '1',
      bb_watched_flights: '[]',
    });
    pruneSwapSnapshots(storage, 'ORD', 'departures', TODAY);
    expect(storage.keys()).toEqual(
      [
        key(TODAY - 24 * H),
        key(TODAY),
        key(TODAY + 24 * H),
        'bb_sched_ORD_arrivals_0',
        swapStorageKey('ORD', 'arrivals', TODAY - 72 * H),
        'bb_sched_DEN_departures_0',
        'bb_sched_preload_ts',
        'bb_watched_flights',
      ].sort(),
    );
  });

  it('keeps yesterday across a clock change (a 25-hour day) and cuts at 36 hours before today', () => {
    const storage = memoryStorage({
      [key(TODAY - 25 * H)]: '{}',
      [key(TODAY - 36 * H)]: '{}',
      [key(TODAY - 36 * H - 1)]: '{}',
    });
    pruneSwapSnapshots(storage, 'ORD', 'departures', TODAY);
    expect(storage.keys()).toEqual([key(TODAY - 25 * H), key(TODAY - 36 * H)].sort());
  });

  it('removes a key dated more than 36 hours ahead (written while the device clock ran ahead)', () => {
    const storage = memoryStorage({ [key(TODAY + 25 * H)]: '{}', [key(TODAY + 72 * H)]: '{}' });
    pruneSwapSnapshots(storage, 'ORD', 'departures', TODAY);
    expect(storage.keys()).toEqual([key(TODAY + 25 * H)]);
  });

  it('removes only the old undated keys when the current day is unknown', () => {
    const storage = memoryStorage({ [key(TODAY - 72 * H)]: '{}', bb_sched_ORD_departures_0: '{}' });
    pruneSwapSnapshots(storage, 'ORD', 'departures', Number.NaN);
    expect(storage.keys()).toEqual([key(TODAY - 72 * H)]);
  });

  it('never throws on a storage that fails or cannot enumerate', () => {
    const throwing = {
      get length() {
        throw new Error('SecurityError');
      },
    };
    expect(() => pruneSwapSnapshots(throwing, 'ORD', 'departures', 'k')).not.toThrow();
    expect(() => pruneSwapSnapshots({ getItem: () => null }, 'ORD', 'departures', 'k')).not.toThrow();
    expect(() => pruneSwapSnapshots(null, 'ORD', 'departures', 'k')).not.toThrow();
  });
});

describe('the in-memory board cache is bounded (aggCacheGet / aggCacheSet)', () => {
  it('holds every board the controls can reach at once: each hub, both directions, three days', () => {
    // Adding a hub (or a day) without raising the bound would evict boards a viewer can still
    // select, and a revisit would pay for a second aggregation.
    expect(AGG_CACHE_MAX_BOARDS).toBeGreaterThanOrEqual(HUB_ORDER.length * 2 * 3);
  });

  it('evicts the least recently stored board once past the bound', () => {
    const cache = new Map();
    for (const key of ['a', 'b', 'c']) aggCacheSet(cache, key, key.toUpperCase(), 2);
    expect([...cache.keys()]).toEqual(['b', 'c']);
    expect(aggCacheGet(cache, 'a')).toBeUndefined();
  });

  it('a hit counts as a use, so a board the viewer returns to outlives one they left', () => {
    const cache = new Map();
    aggCacheSet(cache, 'yesterday', 1, 2);
    aggCacheSet(cache, 'today', 2, 2);
    expect(aggCacheGet(cache, 'yesterday')).toBe(1);
    aggCacheSet(cache, 'tomorrow', 3, 2);
    expect([...cache.keys()]).toEqual(['yesterday', 'tomorrow']);
  });

  it('storing a key again replaces it and makes it the newest, without evicting anything else', () => {
    const cache = new Map();
    aggCacheSet(cache, 'a', 1, 2);
    aggCacheSet(cache, 'b', 2, 2);
    aggCacheSet(cache, 'a', 10, 2);
    expect([...cache.entries()]).toEqual([['b', 2], ['a', 10]]);
  });

  it('a miss changes nothing; has() stays a peek that does not reorder', () => {
    const cache = new Map([['a', 1], ['b', 2]]);
    expect(aggCacheGet(cache, 'z')).toBeUndefined();
    expect(cache.has('a')).toBe(true);
    expect([...cache.keys()]).toEqual(['a', 'b']);
  });

  it('defaults to AGG_CACHE_MAX_BOARDS: a week of boards left open keeps only the bound', () => {
    const cache = new Map();
    for (let day = 0; day < 7; day += 1) {
      for (const hub of HUB_ORDER) {
        for (const dir of ['departures', 'arrivals']) aggCacheSet(cache, aggCacheKey(hub, dir, 1757649600 + day * 86400), day);
      }
    }
    expect(cache.size).toBe(AGG_CACHE_MAX_BOARDS);
    // The newest day's boards are all still there.
    expect(aggCacheGet(cache, aggCacheKey('GUM', 'arrivals', 1757649600 + 6 * 86400))).toBe(6);
    expect(aggCacheGet(cache, aggCacheKey('ORD', 'departures', 1757649600))).toBeUndefined();
  });
});

describe('retry ladder', () => {
  it('never waits before the first attempt', () => {
    expect(retryDelayMs(0)).toBe(0);
    expect(retryDelayMs(-1)).toBe(0);
  });

  it('doubles then caps at 4 s', () => {
    expect(retryDelayMs(1)).toBe(1000);
    expect(retryDelayMs(2)).toBe(2000);
    expect(retryDelayMs(3)).toBe(4000);
    expect(retryDelayMs(9)).toBe(4000);
  });

  it('retries a partial board that lost pages', () => {
    const result = { partial: true, total: 400, meta: { partialReason: 'page_fetch_failed' } };
    expect(shouldRetryPartial(result, 0)).toBe(true);
    expect(shouldRetryPartial(result, 1)).toBe(true);
  });

  it('stops on the last attempt', () => {
    const result = { partial: true, total: 400, meta: { partialReason: 'page_fetch_failed' } };
    expect(shouldRetryPartial(result, MAX_SCHEDULE_RETRIES - 1)).toBe(false);
  });

  it('does not hammer a first-page outage that returned nothing', () => {
    const result = { partial: true, total: 0, meta: { partialReason: 'first_page_failed' } };
    expect(shouldRetryPartial(result, 0)).toBe(false);
  });

  it('still retries a first-page failure that produced some flights', () => {
    const result = { partial: true, total: 120, meta: { partialReason: 'first_page_failed' } };
    expect(shouldRetryPartial(result, 0)).toBe(true);
  });

  it('never retries a complete board', () => {
    expect(shouldRetryPartial({ partial: false, total: 600 }, 0)).toBe(false);
    expect(shouldRetryPartial(null, 0)).toBe(false);
  });
});

describe('server clock offset', () => {
  it('is the device clock minus (Date + Age)', () => {
    // Server served at t=1000 s, sat 30 s in a CDN cache, device thinks it is t=1100 s.
    const offset = serverClockOffsetSec(1000 * 1000, 30, 1100 * 1000);
    expect(offset).toBe(1100 - 1030);
  });

  it('treats a missing Age as zero', () => {
    expect(serverClockOffsetSec(1000 * 1000, null, 1000 * 1000)).toBe(0);
    expect(serverClockOffsetSec(1000 * 1000, Number.NaN, 1000 * 1000)).toBe(0);
  });

  it('returns null for an unusable Date header so the caller keeps its offset', () => {
    expect(serverClockOffsetSec(Number.NaN, 0)).toBeNull();
    expect(serverClockOffsetSec(0, 0)).toBeNull();
  });
});

describe('board "as of" instant', () => {
  // /api/schedule stamps meta.generatedAt as Unix SECONDS, a number: the shape every test here uses.
  const BUILT_SEC = Date.parse('2026-12-11T20:03:00Z') / 1000; // 2:03 PM CST
  const FETCHED_MS = Date.parse('2026-12-11T20:57:00Z'); // 2:57 PM CST

  it('prefers meta.generatedAt, sent as Unix seconds', () => {
    expect(boardAsOfMs({ generatedAt: BUILT_SEC, dataAge: 60 }, FETCHED_MS)).toBe(BUILT_SEC * 1000);
  });

  it('a board built at 2:03 that sat in a cache reads 2:03, not the time it arrived minus dataAge', () => {
    // Seen live: a board built at 2:03 PM reached the browser at 2:57 PM with a small dataAge (the
    // age when the server answered; the answer then sat in the network cache) and read "2:57 PM".
    const meta = { generatedAt: BUILT_SEC, dataAge: 60 };
    expect(formatBoardAsOf(boardAsOfMs(meta, FETCHED_MS), 'America/Chicago', FETCHED_MS)).toMatch(/^2:03\s?PM CST$/);
  });

  it('the same board shown again later (fetchedAt re-stamped) still reads its build time', () => {
    const meta = { generatedAt: BUILT_SEC, dataAge: 60 };
    const later = Date.parse('2026-12-11T21:02:00Z');
    expect(boardAsOfMs(meta, later)).toBe(boardAsOfMs(meta, FETCHED_MS));
    expect(boardAsOfMs(meta, later)).toBe(BUILT_SEC * 1000);
  });

  it('accepts epoch milliseconds and an ISO string too', () => {
    expect(boardAsOfMs({ generatedAt: BUILT_SEC * 1000 }, FETCHED_MS)).toBe(BUILT_SEC * 1000);
    const generatedAt = '2026-09-13T18:12:00.000Z';
    expect(boardAsOfMs({ generatedAt }, 1_700_000_000_000)).toBe(Date.parse(generatedAt));
  });

  it('falls back to fetch time minus dataAge', () => {
    expect(boardAsOfMs({ dataAge: 600 }, 1_700_000_000_000)).toBe(1_700_000_000_000 - 600_000);
  });

  it('keeps a dataAge of 0 (a just-written snapshot is still stamped)', () => {
    expect(boardAsOfMs({ dataAge: 0 }, 1_700_000_000_000)).toBe(1_700_000_000_000);
  });

  it('falls back to the fetch time when the meta carries nothing usable', () => {
    expect(boardAsOfMs(null, 1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(boardAsOfMs({ generatedAt: 'not a date' }, 1_700_000_000_000)).toBe(1_700_000_000_000);
  });
});

describe("board's true age (boardAgeSec)", () => {
  const BUILT_SEC = Date.parse('2026-12-11T20:03:00Z') / 1000;
  const SERVER_NOW_MS = Date.parse('2026-12-11T20:04:00Z'); // the server's clock for that answer
  const DEVICE_NOW_MS = Date.parse('2026-12-11T20:57:00Z');

  it('is the device clock minus generatedAt when the answer is older than the device clock', () => {
    // dataAge said 60 s; the board is 54 minutes old.
    expect(boardAgeSec({ generatedAt: BUILT_SEC, dataAge: 60 }, SERVER_NOW_MS, DEVICE_NOW_MS)).toBe(54 * 60);
  });

  it("uses the server's clock when the device clock runs behind it", () => {
    const slowDevice = Date.parse('2026-12-11T19:30:00Z');
    expect(boardAgeSec({ generatedAt: BUILT_SEC }, SERVER_NOW_MS, slowDevice)).toBe(60);
  });

  it("uses the device clock alone when the server's clock is unknown", () => {
    expect(boardAgeSec({ generatedAt: BUILT_SEC }, null, DEVICE_NOW_MS)).toBe(54 * 60);
    expect(boardAgeSec({ generatedAt: BUILT_SEC }, undefined, DEVICE_NOW_MS)).toBe(54 * 60);
  });

  it('is never negative', () => {
    expect(boardAgeSec({ generatedAt: BUILT_SEC + 600 }, SERVER_NOW_MS, SERVER_NOW_MS)).toBe(0);
  });

  it("is never less than the server's dataAge: no server clock and a device clock two hours slow", () => {
    const slowDevice = BUILT_SEC * 1000 + 60_000; // the device thinks the board is a minute old
    expect(boardAgeSec({ generatedAt: BUILT_SEC, dataAge: 7200 }, null, slowDevice)).toBe(7200);
  });

  it('a slow device clock with the server clock present still gives the server-based age', () => {
    const slowDevice = BUILT_SEC * 1000 + 60_000;
    const serverNow = BUILT_SEC * 1000 + 7260_000;
    expect(boardAgeSec({ generatedAt: BUILT_SEC, dataAge: 7200 }, serverNow, slowDevice)).toBe(7260);
  });

  it('without a usable dataAge the age is the clocks alone, as before', () => {
    const slowDevice = BUILT_SEC * 1000 + 60_000;
    for (const dataAge of [undefined, null, '', 'x', -5]) {
      expect(boardAgeSec({ generatedAt: BUILT_SEC, dataAge }, null, slowDevice)).toBe(60);
    }
  });

  it('a stale board the server called 2 hours old never reads "just now" on a slow device', () => {
    const b = { stale: true, meta: { generatedAt: BUILT_SEC, dataAge: 7200 }, serverNowMs: null };
    const slowDevice = BUILT_SEC * 1000 + 60_000;
    const out = boardConditionAt(b, { asOfMs: BUILT_SEC * 1000, timeZone: 'America/Chicago', shownAtMs: slowDevice, nowMs: slowDevice });
    expect(out.message).toContain('(2h old)');
  });

  it('is null without a usable generatedAt, so the caller keeps the dataAge rule', () => {
    expect(boardAgeSec({ dataAge: 60 }, SERVER_NOW_MS, DEVICE_NOW_MS)).toBeNull();
    expect(boardAgeSec({ generatedAt: 'not a date' }, SERVER_NOW_MS, DEVICE_NOW_MS)).toBeNull();
    expect(boardAgeSec(null, SERVER_NOW_MS, DEVICE_NOW_MS)).toBeNull();
  });
});

describe('hub-local formatting', () => {
  it('formats the as-of stamp as h:mm A TZ in the hub zone', () => {
    // 2026-09-13T23:12:00Z is 18:12 in Chicago (CDT).
    const at = Date.parse('2026-09-13T23:12:00Z');
    const text = formatBoardAsOf(at, 'America/Chicago', at);
    expect(text).toMatch(/^6:12 ?\s?PM\s+CDT$/);
  });

  it('degrades to a local time rather than throwing on a bad zone', () => {
    expect(formatBoardAsOf(Date.parse('2026-09-13T23:12:00Z'), 'Not/AZone')).toMatch(/\d/);
  });

  it('reads a timezone abbreviation', () => {
    expect(hubTzAbbrev('America/Chicago', new Date('2026-09-13T23:12:00Z'))).toBe('CDT');
    expect(hubTzAbbrev('Not/AZone')).toBe('');
  });

  it('names the Pacific hub zones instead of printing GMT offsets (F103)', () => {
    // The NRT board read "── NOW · 12:56 GMT+9 ──".
    expect(hubTzAbbrev('Asia/Tokyo', new Date('2026-09-13T23:12:00Z'))).toBe('JST');
    expect(hubTzAbbrev('Pacific/Guam', new Date('2026-09-13T23:12:00Z'))).toBe('ChST');
    const at = Date.parse('2026-09-13T23:12:00Z');
    expect(formatBoardAsOf(at, 'Asia/Tokyo', at)).toMatch(/^8:12\s?AM JST$/);
  });
});

describe('the as-of stamp names the date when the board is from another hub-local day', () => {
  const ORD = 'America/Chicago';

  it('on the same hub-local date the stamp is unchanged: time and zone only', () => {
    const built = Date.parse('2026-12-11T20:03:00Z'); // 2:03 PM CST
    expect(formatBoardAsOf(built, ORD, Date.parse('2026-12-11T23:59:00Z'))).toMatch(/^2:03\s?PM CST$/);
  });

  it("yesterday's board seen today reads with its date", () => {
    const built = Date.parse('2026-12-11T21:10:00Z'); // Dec 11, 3:10 PM CST
    expect(formatBoardAsOf(built, ORD, Date.parse('2026-12-12T21:00:00Z'))).toMatch(/^Dec 11, 3:10\s?PM CST$/);
  });

  it("a board built just before the hub's midnight and seen just after carries its date", () => {
    const built = Date.parse('2026-12-12T05:55:00Z'); // Dec 11, 11:55 PM CST
    const seen = Date.parse('2026-12-12T06:05:00Z'); // Dec 12, 12:05 AM CST
    expect(formatBoardAsOf(built, ORD, seen)).toMatch(/^Dec 11, 11:55\s?PM CST$/);
  });

  it("decides by the hub's local date, not the device's (NRT)", () => {
    // Built 10:00 AM JST and seen 11:00 PM JST the same Tokyo day; on a US device these two
    // instants fall on different dates (Dec 11 and Dec 12 in Pacific time). No date.
    expect(formatBoardAsOf(Date.parse('2026-12-12T01:00:00Z'), 'Asia/Tokyo', Date.parse('2026-12-12T14:00:00Z')))
      .toMatch(/^10:00\s?AM JST$/);
    // Built 11:30 PM JST and seen 12:30 AM JST the next Tokyo day; on a US device both are Dec 12.
    expect(formatBoardAsOf(Date.parse('2026-12-12T14:30:00Z'), 'Asia/Tokyo', Date.parse('2026-12-12T15:30:00Z')))
      .toMatch(/^Dec 12, 11:30\s?PM JST$/);
  });

  it('a degraded board banner states the date too, through the same stamp', () => {
    const asOf = formatBoardAsOf(Date.parse('2026-12-11T21:10:00Z'), ORD, Date.parse('2026-12-12T21:00:00Z'));
    const out = describeBoardCondition({ degraded: true, meta: { dataAge: 60 } }, { asOf, ageSec: 86400 - 600 });
    expect(out.message).toMatch(/^Statuses as of Dec 11, 3:10\s?PM CST \(24h old\)/);
  });
});

describe('completeness suffix', () => {
  it('reports what loaded on a partial board', () => {
    expect(completenessSuffix({ partial: true, degraded: false, meta: { completeness: 0.87 } })).toBe(
      ' 87% loaded.',
    );
  });

  it('says "previously loaded" when the board is degraded AND partial', () => {
    expect(completenessSuffix({ partial: true, degraded: true, meta: { completeness: 0.42 } })).toBe(
      ' 42% previously loaded.',
    );
  });

  it('says nothing for a degraded but complete board', () => {
    expect(completenessSuffix({ partial: false, degraded: true, meta: { completeness: 1 } })).toBe('');
  });

  it('is suppressed for actual_only_official', () => {
    expect(
      completenessSuffix({
        partial: true,
        degraded: false,
        meta: { completeness: 0.5, partialReason: 'actual_only_official' },
      }),
    ).toBe('');
  });

  it('is empty when the API sent no completeness', () => {
    expect(completenessSuffix({ partial: true, degraded: false, meta: {} })).toBe('');
  });
});

describe('boardConditionAt: the banner is settled when the board is shown; the quiet label follows the clock', () => {
  const ORD = 'America/Chicago';
  const SHOWN = Date.parse('2026-12-12T21:00:00Z'); // 3 PM CST
  const builtMinAgo = (min) => SHOWN - min * 60_000;
  const board = (flags, min) => ({ ...flags, meta: { generatedAt: builtMinAgo(min) / 1000, dataAge: 60 }, serverNowMs: null });
  const at = (b, laterMin) =>
    boardConditionAt(b, { asOfMs: b.meta.generatedAt * 1000, timeZone: ORD, shownAtMs: SHOWN, nowMs: SHOWN + laterMin * 60_000 });

  it('a banner rendered an hour later is identical in every field', () => {
    const b = board({ degraded: true }, 70);
    expect(at(b, 0).message).toMatch(/\(70m old\)/);
    expect(at(b, 60)).toEqual(at(b, 0));
  });

  it('its tone does not flip when the board crosses 6 hours on screen', () => {
    const b = board({ stale: true }, 5 * 60 + 50);
    expect(at(b, 30)).toEqual(at(b, 0));
    expect(at(b, 30).tone).toBe('aging');
  });

  it("its stamp does not gain a date when the hub's midnight passes on screen", () => {
    const b = board({ degraded: true }, 0);
    const lateShown = Date.parse('2026-12-12T05:50:00Z'); // Dec 11, 11:50 PM CST
    const opts = { asOfMs: lateShown, timeZone: ORD, shownAtMs: lateShown };
    const before = boardConditionAt(b, { ...opts, nowMs: lateShown });
    const after = boardConditionAt(b, { ...opts, nowMs: lateShown + 20 * 60_000 }); // 12:10 AM
    expect(after).toEqual(before);
    expect(after.message).toMatch(/^Statuses as of 11:50\s?PM CST/);
  });

  it('the quiet label follows the clock: it appears past 10 minutes and gains its date after midnight', () => {
    const b = board({}, 8);
    expect(at(b, 0).kind).toBe('none');
    expect(at(b, 4)).toMatchObject({ kind: 'age-chip' });
    expect(at(b, 4).message).toMatch(/^data as of 2:52\s?PM CST$/);
    expect(at(b, 10 * 60).message).toMatch(/^data as of Dec 12, 2:52\s?PM CST$/);
  });

  it('a board clean when shown never turns into a banner', () => {
    const b = board({}, 70);
    for (const later of [0, 30, 6 * 60, 24 * 60]) expect(at(b, later).kind).not.toBe('banner');
  });
});

describe('staleness / degradation ladder', () => {
  const asOf = '7:12 PM CDT';

  it('a clean fresh board shows nothing at all', () => {
    const out = describeBoardCondition({ meta: { dataAge: 60 } }, { asOf });
    expect(out.kind).toBe('none');
    expect(out.message).toBe('');
  });

  it('a clean board past the 600 s threshold shows the muted age chip', () => {
    const out = describeBoardCondition(
      { meta: { dataAge: AGE_CHIP_THRESHOLD_SECONDS + 1 } },
      { asOf },
    );
    expect(out.kind).toBe('age-chip');
    expect(out.message).toBe('data as of 7:12 PM CDT');
    expect(out.tone).toBe('muted');
  });

  it("a clean board the server called fresh but that is old by now shows the chip (the board's true age)", () => {
    // dataAge is the age when the server answered; the answer then sat in a cache for 54 minutes.
    const out = describeBoardCondition({ meta: { dataAge: 60 } }, { asOf, ageSec: 54 * 60 });
    expect(out.kind).toBe('age-chip');
    expect(out.message).toBe('data as of 7:12 PM CDT');
  });

  it('a clean board with no dataAge at all still shows the chip once its true age passes 600 s', () => {
    const out = describeBoardCondition({ meta: {} }, { asOf, ageSec: AGE_CHIP_THRESHOLD_SECONDS + 1 });
    expect(out.kind).toBe('age-chip');
  });

  it('a clean board whose true age is under 600 s shows nothing', () => {
    const out = describeBoardCondition({ meta: { dataAge: 60 } }, { asOf, ageSec: 120 });
    expect(out.kind).toBe('none');
  });

  it('an unknown true age (null) keeps the dataAge rule', () => {
    expect(describeBoardCondition({ meta: { dataAge: 60 } }, { asOf, ageSec: null }).kind).toBe('none');
    expect(
      describeBoardCondition({ meta: { dataAge: AGE_CHIP_THRESHOLD_SECONDS + 1 } }, { asOf, ageSec: null }).kind,
    ).toBe('age-chip');
  });

  it("a degraded board's banner states its true age, not the age when the server answered", () => {
    const out = describeBoardCondition({ degraded: true, meta: { dataAge: 60 } }, { asOf, ageSec: 7200 });
    expect(out.message).toBe('Statuses as of 7:12 PM CDT (2h old) — showing the latest data we have.');
    expect(out.tone).toBe('aging');
  });

  it('a board the server held back for budget says "not fetched yet", not "not responding"', () => {
    // Without this the empty tomorrow board after a hub's midnight read "The upstream data source
    // is not responding." (its partialReason is first_page_failed) — nothing had failed.
    const out = describeBoardCondition(
      { partial: true, meta: { providerDeferred: true, partialReason: 'first_page_failed' } },
      { asOf },
    );
    expect(out.kind).toBe('banner');
    expect(out.message).toBe("This board hasn't been fetched yet — the schedule provider is paced to a daily limit.");
  });

  it('a degraded board states the absolute time and the consequence', () => {
    const out = describeBoardCondition({ degraded: true, meta: { dataAge: 7200 } }, { asOf });
    expect(out.kind).toBe('banner');
    expect(out.message).toBe(
      'Statuses as of 7:12 PM CDT (2h old) — showing the latest data we have.',
    );
    expect(out.tone).toBe('aging');
    expect(out.icon).toBe('⏳');
  });

  it('a degraded AND partial board says so', () => {
    const out = describeBoardCondition(
      { degraded: true, partial: true, meta: { dataAge: 7200 } },
      { asOf },
    );
    expect(out.message).toContain('partial board, 2h old');
  });

  it('a degraded board with dataAge 0 still renders with age context', () => {
    const out = describeBoardCondition({ degraded: true, meta: { dataAge: 0 } }, { asOf });
    expect(out.message).toContain('just now');
    expect(out.tone).toBe('degraded');
  });

  it('a complete-but-stale board gets the same sentence, not "flights may be missing"', () => {
    const out = describeBoardCondition({ stale: true, meta: { dataAge: 30000 } }, { asOf });
    expect(out.message).toBe(
      'Statuses as of 7:12 PM CDT (8h old) — showing the latest data we have.',
    );
    expect(out.tone).toBe('stale');
    expect(out.icon).toBe('⚠️');
  });

  it('reports live-feed rescue rows', () => {
    const out = describeBoardCondition(
      { partial: true, meta: { liveFeedFallbackAdded: 7 } },
      { asOf },
    );
    expect(out.message).toBe(
      'Added 7 live active flight(s) while the full schedule feed recovers.',
    );
  });

  it('maps every partialReason to its sentence', () => {
    const say = (partialReason, extra = {}) =>
      describeBoardCondition({ partial: true, meta: { partialReason, ...extra } }, { asOf }).message;
    expect(say('live_feed_fallback')).toBe(
      'Showing live active flights while the full schedule feed recovers.',
    );
    expect(say('deadline_exceeded')).toBe('The request timed out before all pages were fetched.');
    expect(say('first_page_failed')).toBe('The upstream data source is not responding.');
    expect(say('actual_only_official')).toBe(
      'Showing same-day actual flight times; scheduled times are unavailable.',
    );
    expect(say('page_fetch_failed', { pagesFailed: 3 })).toBe('3 page(s) failed to load.');
    expect(say('page_fetch_failed')).toBe('Some page(s) failed to load.');
  });

  it('falls back to the generic sentence for an unknown reason', () => {
    const out = describeBoardCondition({ partial: true, meta: { partialReason: 'who_knows' } }, { asOf });
    expect(out.message).toBe('Some flights may be missing.');
    expect(out.tone).toBe('partial');
    expect(out.icon).toBe('⚠️');
  });

  it('never conveys severity by colour alone — every banner carries an icon and words', () => {
    for (const result of [
      { degraded: true, meta: { dataAge: 30000 } },
      { degraded: true, meta: { dataAge: 7200 } },
      { degraded: true, meta: { dataAge: 10 } },
      { partial: true, meta: {} },
    ]) {
      const out = describeBoardCondition(result, { asOf });
      expect(out.icon).not.toBe('');
      expect(out.message.length).toBeGreaterThan(10);
    }
  });
});

describe('cache indicator (shown by src/app/views/ScheduleView.tsx)', () => {
  it('names the cache and the raw UA flight count, verbatim, with no ⚡ (the Starlink mark)', () => {
    expect(boardLoadMessage({ fromCache: true, count: 412 }))
      .toBe('Served from cache \u00b7 412 UA flights');
  });

  it('says nothing for a board that was actually fetched', () => {
    expect(boardLoadMessage({ fromCache: false, count: 412 })).toBe('');
    expect(boardLoadMessage({})).toBe('');
  });

  it('still reports an empty cached board rather than a blank count', () => {
    expect(boardLoadMessage({ fromCache: true, count: 0 }))
      .toBe('Served from cache \u00b7 0 UA flights');
    expect(boardLoadMessage({ fromCache: true }))
      .toBe('Served from cache \u00b7 0 UA flights');
  });
});

describe('advanced filter count + label', () => {
  it('counts each set filter once', () => {
    expect(activeAdvFilterCount({})).toBe(0);
    expect(activeAdvFilterCount(null)).toBe(0);
    expect(activeAdvFilterCount({ status: 'delayed', starlink: 'starlink' })).toBe(2);
    expect(
      activeAdvFilterCount({
        status: 'delayed',
        aircraft: 'B738',
        fleetFamily: '737',
        routeType: 'domestic',
        starlink: 'starlink',
        timeRange: 'morning',
        risk: 'high',
        search: 'ORD',
      }),
    ).toBe(8);
  });

  it('ignores a whitespace-only search', () => {
    expect(activeAdvFilterCount({ search: '   ' })).toBe(0);
    expect(activeAdvFilterCount({ search: 'den' })).toBe(1);
  });

  it('labels the toggle with the active count once anything is set', () => {
    expect(advFilterLabel(0, false)).toBe('Filter: Fleet, Aircraft, Starlink… ▾');
    expect(advFilterLabel(0, true)).toBe('Less Filters ▴');
    expect(advFilterLabel(2, false)).toBe('Filters (2 active) ▾');
    expect(advFilterLabel(2, true)).toBe('Filters (2 active) ▴');
  });
});

describe('equipment-swap summary', () => {
  const impacts = {
    down: [{ cls: 'downgrade', text: 'Smaller cabin' }],
    up: [{ cls: 'upgrade', text: 'Starlink' }],
    flat: [{ cls: 'lateral', text: 'Same config' }],
  };

  it('is null with no swaps', () => {
    expect(swapSummary([], () => [])).toBeNull();
    expect(swapSummary(null, () => [])).toBeNull();
  });

  it('counts upgrades and downgrades, and pluralises', () => {
    const swaps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const out = swapSummary(swaps, (s) =>
      s.id === 'a' ? impacts.down : s.id === 'b' ? impacts.up : impacts.flat,
    );
    expect(out).toMatchObject({ total: 3, upgrades: 1, downgrades: 1 });
    expect(out.text).toBe('3 equipment swaps detected');
  });

  it('uses the singular for one swap', () => {
    expect(swapSummary([{ id: 'a' }], () => impacts.up).text).toBe('1 equipment swap detected');
  });

  it('counts a downgrade even when the same swap also upgrades something', () => {
    const out = swapSummary([{ id: 'a' }], () => [...impacts.down, ...impacts.up]);
    expect(out).toMatchObject({ downgrades: 1, upgrades: 0 });
  });
});

describe('board-scoped NOW autoscroll', () => {
  it('fires for the board the signal names', () => {
    expect(shouldAutoScroll({ key: 'ORD-departures-0', n: 1 }, 'ORD-departures-0', 0)).toBe(true);
  });

  it('does NOT fire for a different board', () => {
    // A load the viewer navigated away from still completes and still raises a signal.
    // Without the key on it, that straggler would yank whatever board they ARE reading
    // down to its NOW line — the page fighting the viewer.
    expect(shouldAutoScroll({ key: 'DEN-departures-0', n: 1 }, 'ORD-departures-0', 0)).toBe(false);
    expect(shouldAutoScroll({ key: 'ORD-arrivals-0', n: 1 }, 'ORD-departures-0', 0)).toBe(false);
    expect(shouldAutoScroll({ key: 'ORD-departures--1', n: 1 }, 'ORD-departures-0', 0)).toBe(false);
  });

  it('fires once per signal', () => {
    expect(shouldAutoScroll({ key: 'ORD-departures-0', n: 3 }, 'ORD-departures-0', 3)).toBe(false);
    expect(shouldAutoScroll({ key: 'ORD-departures-0', n: 4 }, 'ORD-departures-0', 3)).toBe(true);
  });

  it('is inert with no signal yet', () => {
    expect(shouldAutoScroll(null, 'ORD-departures-0', 0)).toBe(false);
    expect(shouldAutoScroll({ key: '', n: 1 }, 'ORD-departures-0', 0)).toBe(false);
    expect(shouldAutoScroll({ key: 'ORD-departures-0', n: 0 }, 'ORD-departures-0', 0)).toBe(false);
  });
});

describe('emptyBoardReason (F14)', () => {
  it('tells filters, provider failure and an unpublished day apart', () => {
    expect(emptyBoardReason({ rawCount: 640, partial: false })).toBe('filtered');
    expect(emptyBoardReason({ rawCount: 0, partial: true })).toBe('upstream'); // first_page_failed
    expect(emptyBoardReason({ rawCount: 0, partial: false })).toBe('none');
  });

  it('says "not loaded yet" when the server held the fetch back for budget (Oct 4 2026)', () => {
    // The tomorrow board right after a hub's local midnight: empty + partial, but nothing failed.
    expect(emptyBoardReason({ rawCount: 0, partial: true, deferred: true })).toBe('deferred');
    // Rows the filters hid are still the filters' doing.
    expect(emptyBoardReason({ rawCount: 12, partial: true, deferred: true })).toBe('filtered');
  });
});

describe('staleFollowUpDelayMs (F16)', () => {
  it('re-requests a stale or >1h-old TODAY board once, after the 60s stale CDN object expires', () => {
    expect(staleFollowUpDelayMs({ day: 0, stale: true, dataAge: 3720 })).toBe(STALE_FOLLOW_UP_MS);
    expect(staleFollowUpDelayMs({ day: 0, stale: false, dataAge: 62690 })).toBe(STALE_FOLLOW_UP_MS);
    expect(STALE_FOLLOW_UP_MS).toBeGreaterThan(60_000);
  });

  it('leaves fresh boards, other days, and the follow-up itself alone', () => {
    expect(staleFollowUpDelayMs({ day: 0, stale: false, dataAge: 600 })).toBeNull();
    expect(staleFollowUpDelayMs({ day: 1, stale: true, dataAge: 40000 })).toBeNull();
    expect(staleFollowUpDelayMs({ day: 0, stale: true, dataAge: 5000, followUp: true })).toBeNull();
  });
});

describe('boardIsForDay: a board in memory is only for the hub-local day it was fetched for', () => {
  const at = (iso) => Date.parse(iso);
  // ORD's Saturday Dec 12 2026 (CST, UTC-6) ends at 06:00Z on Dec 13; Tokyo's (JST, UTC+9) at 15:00Z on Dec 12.
  const ORD_SAT = getStartOfHubDay('ORD', 0, new Date('2026-12-12T21:00:00Z'));
  const ORD_SUN = getStartOfHubDay('ORD', 1, new Date('2026-12-12T21:00:00Z'));
  const NRT_SAT = getStartOfHubDay('NRT', 0, new Date('2026-12-12T14:50:00Z'));

  it("Today's board is Today's until the hub's midnight, then it is Yesterday's", () => {
    const board = { dayStartSec: ORD_SAT };
    expect(boardIsForDay(board, 'ORD', 0, at('2026-12-12T21:00:00Z'))).toBe(true);
    expect(boardIsForDay(board, 'ORD', 0, at('2026-12-13T05:59:59Z'))).toBe(true);
    expect(boardIsForDay(board, 'ORD', 0, at('2026-12-13T06:00:00Z'))).toBe(false);
    expect(boardIsForDay(board, 'ORD', -1, at('2026-12-13T06:00:00Z'))).toBe(true);
  });

  it("Tomorrow's board becomes Today's at the hub's midnight", () => {
    const board = { dayStartSec: ORD_SUN };
    expect(boardIsForDay(board, 'ORD', 1, at('2026-12-13T05:59:59Z'))).toBe(true);
    expect(boardIsForDay(board, 'ORD', 1, at('2026-12-13T06:00:00Z'))).toBe(false);
    expect(boardIsForDay(board, 'ORD', 0, at('2026-12-13T06:00:00Z'))).toBe(true);
  });

  it("each hub's day changes at its own midnight, not the visitor's", () => {
    // 15:00Z is midnight in Tokyo and 9 AM in Chicago.
    expect(boardIsForDay({ dayStartSec: NRT_SAT }, 'NRT', 0, at('2026-12-12T14:59:59Z'))).toBe(true);
    expect(boardIsForDay({ dayStartSec: NRT_SAT }, 'NRT', 0, at('2026-12-12T15:00:00Z'))).toBe(false);
    expect(boardIsForDay({ dayStartSec: ORD_SAT }, 'ORD', 0, at('2026-12-12T15:00:00Z'))).toBe(true);
  });

  it('a board that does not say which day it is for is never taken for one', () => {
    const now = at('2026-12-12T21:00:00Z');
    for (const board of [null, undefined, {}, { dayStartSec: 0 }, { dayStartSec: Number.NaN }, { dayStartSec: 'x' }]) {
      expect(boardIsForDay(board, 'ORD', 0, now)).toBe(false);
    }
    expect(boardIsForDay({ dayStartSec: ORD_SAT }, '', 0, now)).toBe(false);
  });
});

