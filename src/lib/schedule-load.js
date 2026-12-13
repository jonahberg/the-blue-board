// ═══ SCHEDULE BOARD LOADING — PURE DECISIONS ═══
// Everything the Schedule tab's loader decides WITHOUT touching the network, the DOM or
// React: cache keys, the retry ladder, the server-clock offset, the board's "as of" stamp,
// and the staleness/degradation banner ladder (inventory §20).
//
// The loader in src/app/state/schedule.tsx owns the fetch, the AbortController and the
// state; this module owns every branch that has a right answer, so those branches are
// unit-tested instead of only being reachable through a live AeroDataBox board.
//
// The banner ladder in particular is not cosmetic. Each branch was added by an incident:
// PR #207 made aged-but-complete boards degraded=false, which silently dropped their
// warning; "paused" read as dishonest to the owner; teal on a six-hour-old board reads as
// "all good" when it is the frozen-board failure mode.

import { dataAgeSeverity, formatDataAge } from './data-age.js';
import { boardAsOfMs as generatedAtMs } from './hub-health.js';
import { getStartOfHubDay } from './hubTz.js';

/** Retries per load (the first attempt plus two more). Legacy `MAX_RETRIES`. */
export const MAX_SCHEDULE_RETRIES = 3;

/** Abort a board fetch after this long. Legacy 60 000 ms. */
export const SCHEDULE_TIMEOUT_MS = 60000;

/** How long a preload sweep suppresses the next one (`bb_sched_preload_ts`). */
export const PRELOAD_TTL_MS = 10 * 60 * 1000;

/** Hubs the idle preload warms, in order. Sequential on purpose — see `preload()`. */
export const PRELOAD_HUBS = ['ORD', 'DEN', 'EWR'];

/** A clean board older than this gets the muted age chip rather than nothing. */
export const AGE_CHIP_THRESHOLD_SECONDS = 600;

/**
 * In-memory aggregation cache key. Byte-for-byte the shipped `agg-<hub>-<dir>-<ts>` so a
 * Refresh that deletes the key and a load that reads it can never disagree.
 *
 * @param {string} hub
 * @param {string} dir
 * @param {number} timestamp  start-of-hub-day, SECONDS.
 */
export function aggCacheKey(hub, dir, timestamp) {
  return `agg-${hub}-${dir}-${timestamp}`;
}

/**
 * How many boards the in-memory aggregation cache keeps: every board the Schedule controls can
 * reach at once, 9 hubs × 2 directions × 3 days (yesterday, today, tomorrow). Within a day no
 * board a viewer can select is ever evicted, so a revisit never costs a second aggregation. The
 * keys carry the start-of-day timestamp, so each new day mints new ones; without a bound a tab
 * left open kept every board it had seen, for good. What goes first is the least recently used,
 * which is a past day's board no selection can reach any more.
 */
export const AGG_CACHE_MAX_BOARDS = 9 * 2 * 3;

/**
 * Read a cached board and mark it recently used: a hit moves to the back of the Map's
 * insertion order, so the boards a viewer keeps returning to are the last to be evicted.
 *
 * @template T
 * @param {Map<string, T>} cache
 * @param {string} key
 * @returns {T | undefined}
 */
export function aggCacheGet(cache, key) {
  if (!cache.has(key)) return undefined;
  const value = /** @type {T} */ (cache.get(key));
  cache.delete(key);
  cache.set(key, value);
  return value;
}

/**
 * Store a board, then evict the least recently used until the cache is within `max`.
 *
 * @template T
 * @param {Map<string, T>} cache
 * @param {string} key
 * @param {T} value
 * @param {number} [max]
 */
export function aggCacheSet(cache, key, value, max = AGG_CACHE_MAX_BOARDS) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > Math.max(0, max)) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * Is this board, held in memory, for the hub-local day that `day` means at `nowMs`?
 *
 * Boards are kept under a RELATIVE day (`<hub>-<dir>-<offset>`, 0 = "Today"), and at the hub's
 * midnight the same offset names the next day while the board under it still holds the day it was
 * fetched for. A board records that day's start (`dayStartSec`, the `timestamp` it was asked for),
 * and is shown, or counted as Today's, only while it is still the day its offset means. The day is
 * the hub's (getStartOfHubDay), never the device's.
 *
 * @param {{dayStartSec?: unknown}|null|undefined} board
 * @param {string} hub
 * @param {number} day  offset from the hub's today: -1, 0 or 1.
 * @param {number} [nowMs]
 * @returns {boolean}  false for a board that does not say which day it is for.
 */
export function boardIsForDay(board, hub, day, nowMs = Date.now()) {
  const start = Number(board?.dayStartSec);
  if (!hub || !Number.isFinite(start) || start <= 0) return false;
  return start === getStartOfHubDay(hub, day, new Date(nowMs));
}

/**
 * localStorage key for the equipment-swap snapshot (storage contract, inventory §29).
 * `bb_sched_<hub>_<dir>_<dayStartSec>` holding `{flightNumber: icaoAircraftCode}` — underscores,
 * not the hyphens of `boardKey()`, because that is what shipped.
 *
 * The last part is the board's start of hub-local day (Unix seconds, `getStartOfHubDay`), so a
 * board is only ever compared with an earlier load of the same day. It used to be the day
 * OFFSET (0 for Today): Saturday's first Today was compared with Friday's, and every flight
 * number that simply flies a different type on Saturday was reported as a swap.
 *
 * @param {string} hub
 * @param {string} dir
 * @param {number} dayStartSec  start of the board's hub-local day, SECONDS.
 */
export function swapStorageKey(hub, dir, dayStartSec) {
  return `bb_sched_${hub}_${dir}_${dayStartSec}`;
}

/** A snapshot suffix below this (Sep 2001) is not a day start: the old offsets 0, -1 and 1. */
const MIN_DAY_START_SEC = 1e9;

/**
 * How far from the start of the hub's current day a snapshot's day may start and be kept: 36 h,
 * so yesterday and tomorrow stay even when a clock change makes a day 23 or 25 hours long, and
 * the day before yesterday goes.
 */
export const SWAP_SNAPSHOT_WINDOW_SEC = 36 * 3600;

/**
 * Keep the swap snapshots bounded. For this hub and direction, remove the old undated keys
 * (`bb_sched_ORD_departures_0`, `_-1`, `_1`: any suffix that is not an epoch-seconds day start)
 * and every snapshot whose day starts more than SWAP_SNAPSHOT_WINDOW_SEC before, or after, the
 * start of the hub's CURRENT local day. Yesterday, today and tomorrow stay, so viewing Tomorrow
 * never costs Today's baseline. (A key dated far ahead can only come from a device clock that
 * ran ahead; it goes too, so each hub and direction holds at most three.) Storage errors are
 * swallowed, as the snapshot's own are: it is an enhancement, never a reason to fail a board.
 *
 * @param {Storage|null|undefined} storage
 * @param {string} hub
 * @param {string} dir
 * @param {number} todayStartSec  start of the hub's current local day, SECONDS
 *   (`getStartOfHubDay(hub, 0)`), not the day being written. Unknown: only undated keys go.
 */
export function pruneSwapSnapshots(storage, hub, dir, todayStartSec) {
  try {
    if (!storage) return;
    const prefix = `bb_sched_${hub}_${dir}_`;
    const today = Number(todayStartSec);
    // Collect first: removing while indexing shifts the keys under the loop.
    const stale = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      const suffix = key.slice(prefix.length);
      const dayStart = /^\d+$/.test(suffix) ? Number(suffix) : NaN;
      const undated = !(dayStart >= MIN_DAY_START_SEC);
      const outside =
        dayStart < today - SWAP_SNAPSHOT_WINDOW_SEC || dayStart > today + SWAP_SNAPSHOT_WINDOW_SEC;
      if (undated || outside) stale.push(key);
    }
    for (const key of stale) storage.removeItem(key);
  } catch {
    /* storage unavailable or full: nothing to bound */
  }
}

/**
 * Backoff before retry `attempt` (0-based; attempt 0 never waits).
 * 1 s, 2 s, then capped at 4 s — `min(1000 * 2^(attempt-1), 4000)`.
 */
export function retryDelayMs(attempt) {
  if (!Number.isFinite(attempt) || attempt <= 0) return 0;
  return Math.min(1000 * Math.pow(2, attempt - 1), 4000);
}

/**
 * The board's cache indicator — the shipped `main.js:4763` string, verbatim.
 *
 * It exists to explain an instant board: a load that never touched AeroDataBox lands with
 * no perceptible delay, and without this line the only available reading is "the refresh
 * did nothing". The count is the RAW flight total the cached response carried, before any
 * filter — the same `allUAFlights.length` the shipped line used, so a filtered view can
 * never make the cached board look smaller than it is.
 *
 * Empty string for a board that was really fetched, so the caller renders nothing at all
 * rather than an empty element.
 *
 * @param {{fromCache?: boolean, count?: number}} [board]
 * @returns {string}
 */
export function boardLoadMessage({ fromCache, count } = {}) {
  if (!fromCache) return '';
  // No ⚡: on this site ⚡ means Starlink (DESIGN.md), and under a board full of Starlink rows the
  // cache line read as one more of them. The words carry it.
  return `Served from cache · ${Number(count) || 0} UA flights`;
}

/**
 * Should a PARTIAL board be thrown away and refetched?
 *
 * Yes for a board that lost some pages — another attempt usually completes it. No when the
 * first page itself failed and nothing came back: that is a known upstream outage, and
 * hammering it costs AeroDataBox units for a result we already know.
 *
 * @param {{partial?:boolean, total?:number, meta?:{partialReason?:string}}} result
 * @param {number} attempt  0-based attempt just completed.
 * @param {number} [maxRetries]
 */
export function shouldRetryPartial(result, attempt, maxRetries = MAX_SCHEDULE_RETRIES) {
  if (!result || !result.partial) return false;
  if (attempt >= maxRetries - 1) return false;
  const reason = result.meta?.partialReason || '';
  const failedBeforeAnyFlight = reason === 'first_page_failed' && Number(result.total || 0) === 0;
  return !failedBeforeAnyFlight;
}

/**
 * Client→server clock offset in SECONDS, learned from the schedule response's `Date` and
 * `Age` headers. `Date` is serve time and `Age` is how long the response sat in a CDN
 * cache, so the edge's "now" is `Date + Age`.
 *
 * Positive means the device clock runs AHEAD of the server. `classifySchedStatus()`
 * reclassifies long-past scheduled flights as departed, so a kiosk or EFB with bad NTP
 * would otherwise hide genuinely-upcoming flights or fabricate departures.
 *
 * @returns {number|null} null when the headers are unusable — the caller keeps its offset.
 */
export function serverClockOffsetSec(dateHeaderMs, ageSec, nowMs = Date.now()) {
  const serverMs = Number(dateHeaderMs);
  if (!Number.isFinite(serverMs) || serverMs <= 0) return null;
  const age = Number.isFinite(Number(ageSec)) ? Math.max(0, Math.floor(Number(ageSec))) : 0;
  return Math.floor(nowMs / 1000) - (Math.floor(serverMs / 1000) + age);
}

/**
 * The absolute instant (ms) a board's statuses are valid "as of".
 *
 * `meta.generatedAt` when the API stamped one (Unix SECONDS as /api/schedule sends it; epoch ms
 * or an ISO string are accepted too), else fetch time minus `meta.dataAge`, else the fetch time
 * itself. Every field is defensive: a board restored from an older cache shape may carry none
 * of them. The fallback is a last resort: `dataAge` is the age when the server answered, so it
 * misses any time the answer then spent in the network cache or the offline copy.
 */
export function boardAsOfMs(meta, fetchedAtMs, nowMs = Date.now()) {
  const built = generatedAtMs(meta?.generatedAt);
  if (built !== null) return built;
  const base = Number(fetchedAtMs) || nowMs;
  const age = Number(meta?.dataAge);
  if (meta && meta.dataAge != null && Number.isFinite(age)) return base - age * 1000;
  return base;
}

/**
 * How old the board is now, in whole seconds: the later of the server's clock for the answer
 * (`serverNowMs`, the `Date` header plus `Age`) and the device clock, minus `meta.generatedAt`.
 * `meta.dataAge` is the age when the server answered, so a board that then sat in the network
 * cache or the offline copy is older than it says. The later clock errs towards calling the
 * board older, the safe side for a label that warns about age. And it is never less than
 * `meta.dataAge` when the server gave one: with no server clock, a device clock running slow
 * would otherwise call a board the server knew to be two hours old "just now".
 *
 * @param {{generatedAt?: unknown, dataAge?: unknown}|null|undefined} meta
 * @param {number|null|undefined} serverNowMs
 * @param {number} [nowMs]  the device clock.
 * @returns {number|null}  null without a usable `generatedAt`: the caller keeps `meta.dataAge`.
 */
export function boardAgeSec(meta, serverNowMs, nowMs = Date.now()) {
  const built = generatedAtMs(meta?.generatedAt);
  if (built === null) return null;
  const server = Number(serverNowMs);
  const latest = Number.isFinite(server) && server > 0 ? Math.max(server, nowMs) : nowMs;
  const served = meta?.dataAge == null || meta.dataAge === '' ? NaN : Number(meta.dataAge);
  const atLeast = Number.isFinite(served) && served > 0 ? Math.floor(served) : 0;
  return Math.max(atLeast, Math.floor((latest - built) / 1000));
}

/**
 * "7:12 PM CDT" in the board's hub timezone — the absolute stamp the staleness banner, the quiet
 * "data as of" label and the "Scheduled (as of …)" rows show. A relative age alone made viewers
 * do clock maths.
 *
 * A board built on another hub-local date than `nowMs`'s gets the site's short date in front,
 * "Dec 11, 3:10 PM CST", so a copy from another day (the offline copy can be served hours or days
 * later) never reads as today's. The dates are the HUB's, never the device's.
 *
 * @param {number} ms  when the board was built (boardAsOfMs).
 * @param {string} timeZone  the hub's zone.
 * @param {number} [nowMs]  the device clock.
 */
export function formatBoardAsOf(ms, timeZone, nowMs = Date.now()) {
  const date = new Date(ms);
  try {
    const text = date.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
    });
    const named = ZONE_NAMES[timeZone];
    const time = named ? text.replace(/GMT[+-]\d+(:\d+)?$/, named) : text;
    if (!Number.isFinite(nowMs) || hubDate(ms, timeZone) === hubDate(nowMs, timeZone)) return time;
    return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone })}, ${time}`;
  } catch {
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
}

/** "2026-12-11": the calendar date at `ms` in `timeZone`. Throws on a bad zone, as the caller expects. */
function hubDate(ms, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(
    new Date(ms),
  );
}

/**
 * `en-US` has names for the US zones but prints the Pacific hubs as "GMT+9" / "GMT+10" (the NRT
 * board read "── NOW · 12:56 GMT+9 ──"). Neither zone observes DST, so one name each is exact.
 */
const ZONE_NAMES = { 'Asia/Tokyo': 'JST', 'Pacific/Guam': 'ChST' };

/**
 * Board time-zone abbreviation ("CDT", "JST") for the NOW divider and the footer.
 */
export function hubTzAbbrev(timeZone, now = new Date()) {
  try {
    const abbrev = now.toLocaleTimeString('en-US', { timeZone, timeZoneName: 'short' }).split(' ').pop() || '';
    return /^GMT[+-]/.test(abbrev) && ZONE_NAMES[timeZone] ? ZONE_NAMES[timeZone] : abbrev;
  } catch {
    return '';
  }
}

/**
 * The completeness suffix appended to a banner: " 87% loaded." / " 87% previously loaded."
 *
 * Suppressed entirely for `actual_only_official`, where the board is complete for what it
 * claims to be (same-day actuals) and a percentage would read as a failure.
 */
export function completenessSuffix({ partial, degraded, meta }) {
  const completeness = meta?.completeness;
  if (completeness == null) return '';
  if (meta?.partialReason === 'actual_only_official') return '';
  if (!partial && !degraded) return '';
  const pct = Math.round(Number(completeness) * 100);
  if (!Number.isFinite(pct)) return '';
  if (degraded && partial) return ` ${pct}% previously loaded.`;
  if (!degraded) return ` ${pct}% loaded.`;
  return '';
}

/**
 * The staleness / degradation ladder (inventory §20).
 *
 * @param {{partial?:boolean, degraded?:boolean, stale?:boolean, meta?:object}} result
 * @param {{asOf?: string, ageSec?: number|null}} ctx  `asOf`: the hub-local "as of" stamp,
 *   already formatted. `ageSec`: the board's true age (boardAgeSec); when it is null or absent
 *   the age is `meta.dataAge`, the age when the server answered.
 * @returns {{kind:'banner'|'age-chip'|'none', message:string, suffix:string,
 *            tone:'stale'|'aging'|'degraded'|'partial'|'muted', icon:string, asOf:string}}
 *   `tone` is a NAME, never a colour: the TSX maps it to token classes and always pairs it
 *   with `icon` + words, because status is never colour-alone (DESIGN.md).
 */
export function describeBoardCondition(result, { asOf, ageSec } = {}) {
  const meta = result?.meta || {};
  const partial = Boolean(result?.partial);
  const degraded = Boolean(result?.degraded);
  const stale = Boolean(result?.stale);
  const dataAge = ageSec != null && Number.isFinite(Number(ageSec)) ? Number(ageSec) : meta.dataAge;
  const hasAge = dataAge != null && Number.isFinite(Number(dataAge));

  if (!partial && !degraded && !stale) {
    // A clean board can still have been sitting on the CDN for a while (up to 6 h with no
    // staleness flag). A subtle chip keeps that honest without crying wolf.
    if (hasAge && Number(dataAge) > AGE_CHIP_THRESHOLD_SECONDS) {
      return {
        kind: 'age-chip',
        message: `data as of ${asOf}`,
        suffix: '',
        tone: 'muted',
        icon: '',
        asOf: asOf || '',
      };
    }
    return { kind: 'none', message: '', suffix: '', tone: 'muted', icon: '', asOf: asOf || '' };
  }

  const ageText = hasAge ? formatDataAge(dataAge) : '';
  let message;
  if (meta.providerDeferred) {
    // Nothing failed: the server held the fetch back to stay inside the provider's daily budget.
    message = "This board hasn't been fetched yet — the schedule provider is paced to a daily limit.";
  } else if (degraded && hasAge) {
    message = partial
      ? `Statuses as of ${asOf} (partial board, ${ageText} old) — showing the latest data we have.`
      : `Statuses as of ${asOf} (${ageText} old) — showing the latest data we have.`;
  } else if (stale && !partial && hasAge) {
    message = `Statuses as of ${asOf} (${ageText} old) — showing the latest data we have.`;
  } else if (meta.liveFeedFallbackAdded) {
    message = `Added ${meta.liveFeedFallbackAdded} live active flight(s) while the full schedule feed recovers.`;
  } else if (meta.partialReason === 'live_feed_fallback') {
    message = 'Showing live active flights while the full schedule feed recovers.';
  } else if (meta.partialReason === 'deadline_exceeded') {
    message = 'The request timed out before all pages were fetched.';
  } else if (meta.partialReason === 'first_page_failed') {
    message = 'The upstream data source is not responding.';
  } else if (meta.partialReason === 'actual_only_official') {
    message = 'Showing same-day actual flight times; scheduled times are unavailable.';
  } else if (meta.partialReason === 'page_fetch_failed') {
    message = `${meta.pagesFailed || 'Some'} page(s) failed to load.`;
  } else {
    message = 'Some flights may be missing.';
  }

  // Escalate with age: teal reads as "all good", a lie for a board that is hours old.
  const ageSeverity = (degraded || stale) && hasAge ? dataAgeSeverity(dataAge) : null;
  const tone =
    ageSeverity === 'stale' ? 'stale' : ageSeverity === 'aging' ? 'aging' : degraded ? 'degraded' : 'partial';
  const icon = tone === 'aging' || tone === 'degraded' ? '⏳' : '⚠️';

  return {
    kind: 'banner',
    message,
    suffix: completenessSuffix({ partial, degraded, meta }),
    tone,
    icon,
    asOf: asOf || '',
  };
}

/**
 * The board's condition as the Schedule tab shows it (describeBoardCondition), with the banner
 * settled once per board.
 *
 * A banner (a partial, degraded or stale board) is an alert region: a screen reader re-reads it
 * whenever its text changes, and the view re-renders every second. So its age, tone and "as of"
 * stamp are judged at `shownAtMs`, the moment this board object was first shown, and stay
 * byte-identical for as long as it is on screen. The quiet "data as of" label is not an alert and
 * carries no relative age, so it follows `nowMs`: it can appear, or gain its date, while the board
 * is on screen. Whether there is a banner at all depends only on the board's flags, so a board that
 * is clean when shown never turns into one.
 *
 * @param {{partial?: boolean, degraded?: boolean, stale?: boolean, meta?: object|null,
 *   serverNowMs?: number|null}} board
 * @param {{asOfMs: number, timeZone: string, shownAtMs: number, nowMs?: number}} clocks
 *   `asOfMs`: boardAsOfMs(). `shownAtMs`: when this board object was first shown.
 */
export function boardConditionAt(board, { asOfMs, timeZone, shownAtMs, nowMs = Date.now() }) {
  const result = {
    partial: Boolean(board?.partial),
    degraded: Boolean(board?.degraded),
    stale: Boolean(board?.stale),
    meta: board?.meta ?? {},
  };
  const at = (ms) => ({
    asOf: formatBoardAsOf(asOfMs, timeZone, ms),
    ageSec: boardAgeSec(board?.meta, board?.serverNowMs, ms),
  });
  const settled = describeBoardCondition(result, at(shownAtMs));
  return settled.kind === 'banner' ? settled : describeBoardCondition(result, at(nowMs));
}

/**
 * How many advanced filters are narrowing the board. Drives the drawer toggle's label, so
 * a viewer can never be filtered down to 12 rows with no visible reason.
 */
export function activeAdvFilterCount(filters) {
  if (!filters) return 0;
  const keys = ['status', 'aircraft', 'fleetFamily', 'routeType', 'starlink', 'timeRange', 'risk'];
  let count = 0;
  for (const key of keys) if (filters[key]) count += 1;
  if (String(filters.search || '').trim()) count += 1;
  return count;
}

/** The drawer toggle's label — accented once anything is active. */
export function advFilterLabel(count, open) {
  if (count > 0) return `Filters (${count} active) ${open ? '▴' : '▾'}`;
  return open ? 'Less Filters ▴' : 'Filter: Fleet, Aircraft, Starlink… ▾';
}

/**
 * The equipment-swap summary line: "⚠️ 3 equipment swaps detected · 1 downgrade · 2 upgrades".
 * A swap that is neither an upgrade nor a downgrade is still counted in the total.
 */
export function swapSummary(swaps, impactsFor) {
  const list = Array.isArray(swaps) ? swaps : [];
  if (!list.length) return null;
  let upgrades = 0;
  let downgrades = 0;
  for (const swap of list) {
    const impacts = impactsFor(swap) || [];
    if (impacts.some((i) => i.cls === 'downgrade')) downgrades += 1;
    else if (impacts.some((i) => i.cls === 'upgrade')) upgrades += 1;
  }
  return {
    total: list.length,
    upgrades,
    downgrades,
    text: `${list.length} equipment swap${list.length > 1 ? 's' : ''} detected`,
  };
}

/**
 * Should the board the viewer is LOOKING AT scroll itself to the NOW divider?
 *
 * The autoscroll signal is raised by whichever board load finished, and loads are not
 * cancelled when the viewer changes hub or direction mid-flight — a straggler for a board
 * they navigated away from still completes and still raises a signal. A signal that only
 * said "a today board landed" would therefore yank the board they ARE reading to its NOW
 * line, which reads as the page fighting them.
 *
 * So the signal carries the board key it was produced for, and only the board it names
 * responds, once.
 *
 * @param {{key: string, n: number}|null} signal  the latest autoscroll signal.
 * @param {string} currentKey  the board key on screen.
 * @param {number} lastHandledN  the `n` of the last signal this consumer acted on.
 * @returns {boolean}
 */
export function shouldAutoScroll(signal, currentKey, lastHandledN) {
  if (!signal || !signal.key) return false;
  if (!Number.isFinite(signal.n) || signal.n <= 0) return false;
  if (signal.n === lastHandledN) return false;
  return signal.key === currentKey;
}

/**
 * Why a board paints no rows (F14): the viewer's filters hid them, the server has not fetched it
 * yet because the provider's daily budget held it back (meta.providerDeferred — e.g. a hub's new
 * tomorrow board just after its local midnight), the provider failed (a 200 with no rows and
 * partial:true — e.g. partialReason 'first_page_failed'), or the day simply has no published
 * board yet. The table used to say "No flights match your filters" for all of them.
 *
 * @param {{rawCount: number, partial?: boolean, deferred?: boolean}} board  the board's RAW
 *   (unfiltered) row count.
 * @returns {('filtered'|'deferred'|'upstream'|'none')}
 */
export function emptyBoardReason({ rawCount, partial, deferred }) {
  if (Number(rawCount) > 0) return 'filtered';
  if (deferred) return 'deferred';
  return partial ? 'upstream' : 'none';
}

/**
 * F16: the first viewer of a today board older than the 1h TTL is served that old board while
 * the server refreshes it in the background — and, with no polling on the board, kept looking at
 * it. Re-request such a board once, after the stale serve's 60s CDN object has expired, so the
 * viewer picks up the refresh their own visit triggered.
 *
 * @param {{day: number, stale?: boolean, dataAge?: number, followUp?: boolean}} input
 *   `followUp` marks a load that is itself the re-request (never chain them).
 * @returns {number|null}  delay in ms, or null for no re-request.
 */
export const STALE_FOLLOW_UP_MS = 75_000;
export function staleFollowUpDelayMs({ day, stale, dataAge, followUp = false }) {
  if (followUp || day !== 0) return null;
  const old = Number(dataAge) > 3600;
  return stale || old ? STALE_FOLLOW_UP_MS : null;
}
