import type { VercelRequest, VercelResponse } from './_types.js';
import { getQuery } from './_query.js';
import { storedOnly } from './_lookup-traffic.js';
import { measured } from './_share-paid.js';
import { createRateLimiter } from './_rate-limit.js';
import { loadScheduleSnapshot, saveScheduleSnapshot, isSnapshotCandidateBetter } from './_schedule-snapshots.js';
import { budgetWithin, withinBudget, DEADLINE_SAFETY_MARGIN_MS } from './_bounded.js';
import { hydrateQuotaBlock, getMirroredQuotaBlockedUntil, persistQuotaBlock, resetMirroredQuotaBlock, __resetAdbSpendForTests, isOfficialFr24DailyCapReached, recordOfficialFr24Call, getOfficialFr24CallsToday, getOfficialFr24DailyCap, isAdbOrganicRefreshGated, isAdbFirstLoadGated, isAdbBudgetExhausted } from './_cost-state.js';
import { UNITED_HUB_SET, getHubTerminal } from './_hubs.js';
import { isAuthorizedCronRequest } from './_cron-auth.js';
import { isOfficialFr24Enabled } from './_official-fr24.js';
import { fetchViaAeroDataBox } from './_schedule-aerodatabox.js';
import {
  FR24_SCHEDULE_HEADERS,
  fetchFr24ScheduleViaScraperTransport,
  hasConfiguredFr24ScraperTransport,
} from './_fr24-scraper-transport.js';
import { getStartOfDayForHub } from './irops.js';
import { peekHubDisruptionMinutes, kickDisruptionRefresh } from './faa.js';
import { waitUntil } from '@vercel/functions';
import { icaoToIata, isInternationalRoute } from '../src/lib/airport-metadata.js';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { isScheduleFetchDay } from '../src/lib/schedule-day-range.js';
import { fetchUnitedFeed } from './_united-feed.js';
import { peekRegSightings, kickRegSightingsRefresh, peekRegSightingsLoadedAt } from './_reg-sightings.js';
import { applySightingsToBoard } from '../src/lib/reg-overlay.js';
import { sanitizeServedBoard } from '../src/lib/schedule-actuals.js';
import { dedupeServedBoard } from '../src/lib/board-dedupe.js';

const isRateLimited = createRateLimiter('schedule', 30);

type ScheduleFetchOptions = {
  allowTargetedOfficialRescue?: boolean;
  disableOfficialSource?: boolean;
  disableProviderFallback?: boolean;
  disableScraperFallback?: boolean;
  // Authorized cron warms only: their provider spend is already hard-bounded by the warm ring
  // (~768 units/day), so the organic daily budget must not starve the one path that keeps boards
  // from freezing. Never set from user input.
  providerBudgetExempt?: boolean;
  // Set by triggerBackgroundRefresh only. Never set from user input.
  backgroundRefresh?: boolean;
  // Set by the on-demand handler only, for a yesterday/today/tomorrow board with no complete copy
  // anywhere (any copy would already have been served). The provider may then run a little ahead
  // of the paced line (isAdbFirstLoadGated) instead of serving an empty board. Never set from user
  // input.
  providerFirstLoad?: boolean;
};

// In-memory LRU cache for FR24 schedule data
const cache = new Map<string, { data: any; expires: number; time: number }>();
const MAX_CACHE_SIZE = 400;

// Separate cache for last-known-complete aggregates (fallback when fresh fetch is partial)
const lastCompleteCache = new Map<string, { data: any; time: number }>();
// Broader fallback cache keyed by hub+direction (survives day-key misses)
const lastCompleteByHubDir = new Map<string, { data: any; time: number; sourceKey: string }>();
const MAX_COMPLETE_CACHE_SIZE = 128;
const COMPLETE_CACHE_MAX_AGE = 21600000; // 6 hours
const BATCH_DELAY = 500; // 500ms pause between parallel batches
const STALE_GRACE = 120000; // serve stale data for up to 2min past expiry
const TARGETED_OFFICIAL_RESCUE_HUBS: ReadonlySet<string> = UNITED_HUB_SET; // same 9 hubs; alias keeps the call site self-describing

// Busy hubs get more time to fetch all pages (capped at 55s for Vercel's 60s maxDuration)
const HUB_TIMEOUT_MS: Record<string, number> = { ORD: 55000, EWR: 55000, IAH: 55000, SFO: 55000, LAX: 55000, DEN: 55000, IAD: 55000, NRT: 55000, GUM: 55000 };
const MAX_FR24_RETRY_AFTER_MS = 3000;
const MAX_RATE_LIMITED_PAGES_PER_SCRAPE = 6;
const MAX_CONSECUTIVE_RATE_LIMIT_BATCHES = 2;
const MIN_REMAINING_MS_TO_KEEP_PAGING = 8000;

// ── The request deadline ──
// maxDuration is 60 s (vercel.json), and the work handed to waitUntil dies with the invocation. Two
// invocations ran into that limit on Nov 7 2026 because nothing on the request or background path
// had a bound on its Supabase calls, and the deadlines that did exist were counted from the wrong
// moment. Now the handler derives ONE deadline from the start of the request and every await is
// bounded by min(its own budget, deadline − DEADLINE_SAFETY_MARGIN_MS) (api/_bounded.ts). A bound
// that is hit takes the path a failure already took: serve what is cached, skip the write.
const FUNCTION_DEADLINE_MS = 57000;
// The persisted-snapshot read: before the fetch, after a partial fetch, and on the error path.
// 6 s, up from 2.5 s: the read before the fetch decides whether a metered provider is called at all,
// so a slow database must cost seconds, not provider units. (A read that still runs out of time
// serves a copy already in memory rather than fetching: see `snapshotReadTimedOut` below.)
const SNAPSHOT_READ_BUDGET_MS = 6000;
// The snapshot write after a fetch: read-before-write + upsert of a board-sized JSON payload.
const SNAPSHOT_WRITE_BUDGET_MS = 4000;
// A fetch stops this long before the function deadline, leaving room for the snapshot write and,
// on a partial board, the second snapshot read. The arithmetic, from the request's start T:
//   before the fetch   snapshot read ≤ 6 s                               → fetch starts by T+6 s
//   the fetch          stops at T + 57 − 10.5 = T+46.5 s (was T+50 s)     → ≥ 40.5 s of fetching
//   after the fetch    write ≤ 4 s (T+50.5) + second read ≤ 6 s (T+56.5)  = deadline − 0.5 s margin
// and a request joining another's in-flight fetch waits until T + 57 − 10.5 − 8 = T+38.5 s.
const POST_FETCH_RESERVE_MS = SNAPSHOT_WRITE_BUDGET_MS + SNAPSHOT_READ_BUDGET_MS + DEADLINE_SAFETY_MARGIN_MS;
// A background refresh's own ceiling, still cut to the triggering request's deadline.
const BACKGROUND_FETCH_MS = 55000;
// The FAA-context and reg-sightings refreshes kicked into waitUntil on every serve (their own
// timeouts are 5 s and 8 s; this is the outer bound).
const BACKGROUND_KICK_BUDGET_MS = 10000;
// Slack on top of the budget fetchViaAeroDataBox is given, for the work it does around its timed
// requests (the spend hydrate, the queue wait, the 2 s per-window floor that can outrun a small
// budget). The call is raced against budget + slack, capped at the fetch deadline. (Each window's
// own timer now covers its body read too — api/_schedule-aerodatabox.ts fetchWindow — so this race
// is the outer bound, not the only one.)
const PROVIDER_CALL_GRACE_MS = 3000;

/** fetchViaAeroDataBox, bounded from this side (see PROVIDER_CALL_GRACE_MS). Null when cut off. */
function boundedProviderCall(
  logHub: string,
  dir: string,
  ts: number,
  timeoutMs: number,
  deadlineMs: number,
  opts: Parameters<typeof fetchViaAeroDataBox>[4],
): ReturnType<typeof fetchViaAeroDataBox> {
  const budget = Math.max(0, Math.min(timeoutMs + PROVIDER_CALL_GRACE_MS, deadlineMs - Date.now()));
  return withinBudget(fetchViaAeroDataBox(logHub, dir, ts, timeoutMs, opts), budget, null, () => {
    console.warn(`AeroDataBox call for ${logHub} ${dir} passed its ${budget}ms bound; serving without it`);
  });
}

// Terminal assignments live in api/_hubs.ts (shared with _schedule-aerodatabox.ts).

// Every retry / backoff / batch wait in this file goes through here. SCHEDULE_RETRY_DELAY_SCALE
// (default 1) exists for the test suite, which sets it to 0 so the upstream-failure paths run in
// milliseconds instead of ~35s of real sleeps — same pattern as AERODATABOX_INTER_WINDOW_DELAY_MS.
function scheduleSleep(ms: number): Promise<void> {
  const configured = Number(process.env.SCHEDULE_RETRY_DELAY_SCALE);
  const scale = Number.isFinite(configured) && configured >= 0 ? configured : 1;
  const wait = Math.max(0, Math.round(ms * scale));
  return wait === 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, wait));
}

// Global concurrency limiter for FR24 outbound requests
const MAX_CONCURRENT_FR24 = 6;
let activeFR24 = 0;
const fr24Queue: (() => void)[] = [];

/**
 * Wait for one of the MAX_CONCURRENT_FR24 slots. Resolves false when `deadlineMs` passes first: the
 * waiter is taken out of the queue (so a later release cannot hand it a slot nobody will free) and
 * the caller treats the page as failed, as it would a timed-out request.
 */
function acquireFR24Slot(deadlineMs?: number): Promise<boolean> {
  if (activeFR24 < MAX_CONCURRENT_FR24) {
    activeFR24++;
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waiter = () => {
      if (timer) clearTimeout(timer);
      resolve(true);
    };
    fr24Queue.push(waiter);
    if (deadlineMs) {
      timer = setTimeout(() => {
        const index = fr24Queue.indexOf(waiter);
        if (index >= 0) fr24Queue.splice(index, 1);
        resolve(false);
      }, Math.max(0, deadlineMs - Date.now()));
    }
  });
}

function releaseFR24Slot(): void {
  activeFR24--;
  if (fr24Queue.length > 0) {
    activeFR24++;
    fr24Queue.shift()!();
  }
}

function cacheGet(key: string) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expires) return null;
  return entry;
}

function cacheGetStale(key: string) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expires + STALE_GRACE) {
    cache.delete(key);
    return null;
  }
  return entry;
}

function saveComplete(key: string, data: any, savedAtMs = Date.now()): void {
  if (data.partial) return;
  // Never record an empty board (total===0) as authoritative "complete" truth. A transient
  // empty 200 (FR24 throttle interstitial, clean-empty scrape, or the official-priority empty
  // path) would otherwise be pinned for COMPLETE_CACHE_MAX_AGE, re-served as the "good" degraded
  // fallback, and reloaded into memory on every cold start via getPersistentFallback — a
  // self-sustaining 0-flight board. United hubs are never legitimately empty same-day, so
  // recomputing an empty board is far cheaper than serving a poisoned one.
  // (Audit P0: empty-complete-poisons-fallback)
  if (Number(data?.total || 0) === 0) return;
  if (lastCompleteCache.size >= MAX_COMPLETE_CACHE_SIZE) {
    lastCompleteCache.delete(lastCompleteCache.keys().next().value!);
  }
  lastCompleteCache.set(key, { data, time: savedAtMs });

  // Also populate hub+direction+day level cache for broader fallback
  const aggMatch = /^agg:([A-Z]{3,4}):(departures|arrivals):(\d+)$/i.exec(key);
  if (aggMatch) {
    const hdKey = `${aggMatch[1].toUpperCase()}:${aggMatch[2]}:${aggMatch[3]}`;
    if (lastCompleteByHubDir.size >= MAX_COMPLETE_CACHE_SIZE) {
      lastCompleteByHubDir.delete(lastCompleteByHubDir.keys().next().value!);
    }
    lastCompleteByHubDir.set(hdKey, { data, time: savedAtMs, sourceKey: key });
  }
}

function getLastComplete(key: string) {
  const entry = lastCompleteCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.time > COMPLETE_CACHE_MAX_AGE) {
    lastCompleteCache.delete(key);
    return null;
  }
  return entry;
}

function getLastCompleteByHubDir(hub: string, dir: string, ts: number) {
  const hdKey = `${hub.toUpperCase()}:${dir}:${ts}`;
  const entry = lastCompleteByHubDir.get(hdKey);
  if (!entry) return null;
  if (Date.now() - entry.time > COMPLETE_CACHE_MAX_AGE) {
    lastCompleteByHubDir.delete(hdKey);
    return null;
  }
  return entry;
}

async function getPersistentFallback(key: string, timeoutMs: number, onTimeout?: () => void) {
  // Nothing left to read with: no snapshot, the same answer a failed read gives.
  if (timeoutMs <= 0) {
    onTimeout?.();
    return null;
  }
  const snapshot = await loadScheduleSnapshot(key, { timeoutMs, onTimeout });
  if (!snapshot) return null;
  if (!snapshot.data?.partial) {
    saveComplete(key, snapshot.data, snapshot.refreshedAt);
  }
  return {
    data: snapshot.data,
    time: snapshot.refreshedAt,
    fallbackScope: snapshot.data?.partial ? 'persistent_partial' as const : 'persistent' as const,
  };
}

// A board served from the fallback tier is not automatically "degraded". 'degraded' must mean the
// board is INCOMPLETE (partial), and 'stale' must mean it is old (>=1h) OR incomplete — not merely
// "served from cache". The old blanket stale:true + degraded:true mislabeled a complete board that
// the cron warmed minutes ago as a degraded/stale snapshot. 1h mirrors the frontend recent<1h
// bucket in src/lib/data-age.js (dataAgeSeverity). cached:true is always set so the client still
// knows the board came from a cache/snapshot tier; meta.dataAge stays informational.
const STALE_AGE_SECONDS = 3600;

function buildDegradedResponse(
  entry: { data: any; time: number },
  fallbackScope: 'exact' | 'hub_dir' | 'persistent' | 'persistent_partial'
) {
  const dataAge = Math.max(0, Math.round((Date.now() - entry.time) / 1000));
  const isBestKnownPartial = entry.data?.partial === true;
  // F037/F026: prefer a generatedAt already stamped on the underlying board (set when it was
  // originally fetched — see the aggPromise/triggerBackgroundRefresh callbacks below); fall back to
  // this cache entry's own timestamp for older snapshots persisted before this field existed.
  const generatedAt = Number(entry.data?.meta?.generatedAt) || Math.floor(entry.time / 1000);
  return {
    ...entry.data,
    cached: true,
    stale: isBestKnownPartial || dataAge >= STALE_AGE_SECONDS,
    degraded: isBestKnownPartial,
    meta: {
      ...(entry.data?.meta || {}),
      dataAge,
      generatedAt,
      fallbackScope,
      bestKnownPartial: isBestKnownPartial,
    }
  };
}

// A board is "fresh + complete" when it is non-partial AND younger than the staleness threshold.
// Such a board has nothing to refresh — a background refresh can only DEGRADE it (the live-feed
// fallback returns a ~35% partial that would then poison the hot cache and flap the board). The
// fallback serve tiers use this to skip the pointless refresh. (Audit: busy-hub board flapping.)
function isFreshComplete(entry: { data: any; time: number }): boolean {
  return entry.data?.partial !== true && (Date.now() - entry.time) < STALE_AGE_SECONDS * 1000;
}

function shouldAttemptTargetedOfficialRescue(hub: string, ts: number, options?: ScheduleFetchOptions): boolean {
  if (!options?.allowTargetedOfficialRescue || !process.env.FR24_API_TOKEN) return false;
  if (!isOfficialFr24Enabled()) return false;
  const hubUpper = hub.toUpperCase();
  if (!TARGETED_OFFICIAL_RESCUE_HUBS.has(hubUpper)) return false;

  // Accept BOTH the IROPS display value (getStartOfDayForHub rolls back to yesterday before 6 AM
  // hub-local) AND the canonical hub-local start-of-today the dashboard actually sends
  // (getStartOfHubDay(hub, 0)). Before 6 AM the two differ, which previously disabled this
  // same-day official rescue for the genuinely-current board — and because the 9 hubs span 6
  // timezones, some hub is always in that dead-zone. Widening only: never suppresses a rescue.
  // (Audit P1: client/server start-of-day divergence.)
  const startOfToday = getStartOfDayForHub(hubUpper);
  return ts === startOfToday || ts === getStartOfHubDay(hubUpper, 0);
}

function cacheSet(key: string, data: any, ttlMs: number): void {
  if (cache.size >= MAX_CACHE_SIZE) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, { data, expires: Date.now() + ttlMs, time: Date.now() });
}

// Mirror saveComplete's empty/partial protection on the HOT cache: never let a partial (or empty)
// result overwrite an existing complete, non-empty board for the same key. A background refresh
// that returns the ~35%-complete live-feed partial would otherwise replace the full ~650-flight
// board in memory and make the very next request serve the 74-flight partial — the busy-hub flap.
// A complete (or higher-value) result always writes through. (Audit: partial-overwrites-complete.)
function cacheSetGuarded(key: string, data: any, ttlMs: number): void {
  const incomingIsWorse = data?.partial === true || Number(data?.total || 0) === 0;
  if (incomingIsWorse) {
    const existing = cache.get(key);
    if (existing && existing.data?.partial !== true && Number(existing.data?.total || 0) > 0) {
      return; // keep the better complete entry
    }
  }
  cacheSet(key, data, ttlMs);
}

function setAggregateCacheHeader(res: VercelResponse, data: any, cdnMaxAge: number, swr: number, noStore = false): void {
  // Any forceRefresh-flavored URL must never pin a CDN object — the warm URL is predictable
  // from the public repo, and a 1h object stored on it by an UNAUTHENTICATED probe would be
  // served back to the next half-hourly cron warm as a frozen-but-green board.
  if (noStore) {
    res.setHeader('Cache-Control', 'no-store');
    return;
  }
  const isPartial = data?.partial === true;
  const total = Number(data?.total || 0);
  // A degraded-but-NON-EMPTY board is still useful to show; re-validating it every 30s at the CDN
  // just hammers FR24 and burns paid fallback credits during a block. Serve it for 120s and only
  // fall back to the aggressive 30s window when the partial board is also EMPTY (total===0), where
  // fast recovery matters more than cost. (Audit P7: partial-response-short-cdn-ttl-rescrape-loop.)
  const maxAge = isPartial ? (total > 0 ? 120 : 30) : cdnMaxAge;
  const stale = isPartial ? (total > 0 ? 120 : 60) : swr;
  res.setHeader('Cache-Control', `s-maxage=${maxAge}, stale-while-revalidate=${stale}`);
}

function getSingleQueryValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] || '' : value || '';
}

function shouldDisableOfficialFallback(req: VercelRequest): boolean {
  const queryValue = getSingleQueryValue((getQuery(req) as Record<string, string | string[] | undefined>)?.officialFallback).toLowerCase();
  const headerValue = getSingleQueryValue(req.headers?.['x-blueboard-official-fallback'] as string | string[] | undefined).toLowerCase();
  return ['0', 'false', 'off', 'no'].includes(queryValue) || ['0', 'false', 'off', 'no'].includes(headerValue);
}

function shouldDisableProviderFallback(req: VercelRequest): boolean {
  const queryValue = getSingleQueryValue((getQuery(req) as Record<string, string | string[] | undefined>)?.providerFallback).toLowerCase();
  const headerValue = getSingleQueryValue(req.headers?.['x-blueboard-provider-fallback'] as string | string[] | undefined).toLowerCase();
  return ['0', 'false', 'off', 'no'].includes(queryValue) || ['0', 'false', 'off', 'no'].includes(headerValue);
}

function shouldDisableScraperFallback(req: VercelRequest): boolean {
  const queryValue = getSingleQueryValue((getQuery(req) as Record<string, string | string[] | undefined>)?.scraperFallback).toLowerCase();
  const headerValue = getSingleQueryValue(req.headers?.['x-blueboard-scraper-fallback'] as string | string[] | undefined).toLowerCase();
  return ['0', 'false', 'off', 'no'].includes(queryValue) || ['0', 'false', 'off', 'no'].includes(headerValue);
}

/**
 * forceRefresh=1 + the cron secret skips every cached/stale/persistent serve path and runs a full
 * fetch. This is how the warm cron actually REFRESHES a board: without it, the handler serves the
 * frozen snapshot back to the cron, reports "ok", and a complete board is never refetched all day
 * (the frozen-board failure mode). Unauthorized force params are silently ignored — the request is
 * served like any other, so probing this surface costs an attacker nothing and gains them nothing.
 */
function hasForceRefreshParam(req: VercelRequest): boolean {
  return ['1', 'true', 'yes', 'on'].includes(
    getSingleQueryValue((getQuery(req) as Record<string, string | string[] | undefined>)?.forceRefresh).toLowerCase()
  );
}

// ── Background provider refresh gate ──
// The degraded serve paths trigger a background refresh, but letting every user request fan that
// refresh out to the metered provider would let traffic stampede the quota. Gate it: the provider
// joins a background refresh only when the board being served is older than 1h, and at most once
// per board per hour per instance (so ≤24 provider refreshes per board per day per instance). The
// threshold was 3h until v1.8.2; with the then-6h hot/CDN TTL that left viewed boards 3-6h+ stale
// while ~900 units/day went unused (Sep 26 2026).
// The cross-instance ceiling is the PACED organic allowance in _cost-state.ts, and at scale it —
// not this 1h threshold — sets freshness: if every today board were viewed hourly, demand
// (~1.7k units/day) would exceed the budget left after the warm cron, and viewed boards fall back
// toward the cron's ~3h cadence. Raise AERODATABOX_DAILY_UNIT_BUDGET only if daily spend actually
// approaches the paced ceiling.
const PROVIDER_REFRESH_STALE_MS = 60 * 60 * 1000;
const PROVIDER_REFRESH_KEY_COOLDOWN_MS = 60 * 60 * 1000;
const MAX_PROVIDER_REFRESH_KEYS = 512; // keyspace is ~270 (9 hubs x 2 dirs x ~15 days): eviction is a guard rail, currently unreachable
const lastProviderRefreshAt = new Map<string, number>();

export function shouldEnableProviderForBackgroundRefresh(
  aggKey: string,
  dataAgeMs: number,
  allowProviderFallback: boolean,
  nowMs = Date.now()
): boolean {
  // NOTE: this is an ACQUIRE, not a pure check — a true return consumes the key's hourly
  // cooldown slot. Callers must only invoke it when the refresh will actually be dispatched
  // (i.e. no in-flight refresh for the key), or the slot is burned for nothing.
  if (!allowProviderFallback || !process.env.AERODATABOX_API_KEY) return false;
  if (dataAgeMs <= PROVIDER_REFRESH_STALE_MS) return false;
  const last = lastProviderRefreshAt.get(aggKey) || 0;
  if (nowMs - last < PROVIDER_REFRESH_KEY_COOLDOWN_MS) return false;
  if (lastProviderRefreshAt.size >= MAX_PROVIDER_REFRESH_KEYS) {
    lastProviderRefreshAt.delete(lastProviderRefreshAt.keys().next().value!);
  }
  lastProviderRefreshAt.set(aggKey, nowMs);
  return true;
}

// A provider refresh that did not produce a complete AeroDataBox board (429 after retries,
// timeout, a failed window) must not hold the key for the full cooldown: back-date its slot so the
// next attempt is allowed PROVIDER_REFRESH_RETRY_AFTER_FAILURE_MS later. Not zero — a board held
// back by the paced budget gate would otherwise retry (and run the fallback rescue) on every
// request.
const PROVIDER_REFRESH_RETRY_AFTER_FAILURE_MS = 5 * 60 * 1000;
export function noteProviderRefreshFailed(aggKey: string, nowMs = Date.now()): void {
  if (!lastProviderRefreshAt.has(aggKey)) return;
  lastProviderRefreshAt.set(aggKey, nowMs - PROVIDER_REFRESH_KEY_COOLDOWN_MS + PROVIDER_REFRESH_RETRY_AFTER_FAILURE_MS);
}

// F036: the official (paid, per-call) FR24 API had NO equivalent gate — background refreshes could
// reach it on every degraded serve as long as the 1h isFreshComplete threshold + the env kill switch
// allowed it, with no per-key cooldown and no minimum data age beyond that 1h check. Mirror the
// provider gate's thresholds/shape exactly (>3h age + 1h per-key cooldown) so a credit-exhausted
// account cannot be hammered by background traffic. This gate applies ONLY to background refreshes
// (the triggerBackgroundRefresh call sites in the handler below); the user-facing on-demand fetch of
// a genuinely uncached board (fetchAllPages's provider-first rescue) is untouched and keeps working on every request.
const OFFICIAL_REFRESH_KEY_COOLDOWN_MS = PROVIDER_REFRESH_KEY_COOLDOWN_MS;
// Deliberately NOT tied to PROVIDER_REFRESH_STALE_MS: the official API bills per call against a
// credit allowance, so making the AeroDataBox refresh more eager must not make this one eager too.
const OFFICIAL_REFRESH_STALE_MS = 3 * 60 * 60 * 1000;
const lastOfficialRefreshAt = new Map<string, number>();

export function shouldEnableOfficialForBackgroundRefresh(
  aggKey: string,
  dataAgeMs: number,
  allowOfficialFallback: boolean,
  nowMs = Date.now()
): boolean {
  // Same ACQUIRE contract as shouldEnableProviderForBackgroundRefresh: only call when the refresh
  // will actually be dispatched (callers short-circuit on pendingAggs.has(aggKey) first).
  if (!allowOfficialFallback || !process.env.FR24_API_TOKEN) return false;
  if (dataAgeMs <= OFFICIAL_REFRESH_STALE_MS) return false;
  const last = lastOfficialRefreshAt.get(aggKey) || 0;
  if (nowMs - last < OFFICIAL_REFRESH_KEY_COOLDOWN_MS) return false;
  if (lastOfficialRefreshAt.size >= MAX_PROVIDER_REFRESH_KEYS) {
    lastOfficialRefreshAt.delete(lastOfficialRefreshAt.keys().next().value!);
  }
  lastOfficialRefreshAt.set(aggKey, nowMs);
  return true;
}

/**
 * Reject with an AbortError when `signal` aborts first. The fetch runtime already fails a body read
 * on an aborted signal; this makes the bound hold for any Response-like object as well.
 */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const abortError = () => Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(abortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

type TimedFetch = {
  resp: Response;
  /** The body as JSON, inside the same timeout as the request. */
  json(): Promise<any>;
  /** Stop the timer; call once the response is finished with. */
  dispose(): void;
};

/**
 * One timeout for the whole exchange: the timer stays armed until the caller disposes of the
 * response, so the body read is bounded too. It used to be cleared as soon as the headers arrived,
 * which left `resp.json()` free to hang past every deadline.
 */
async function fetchWithTimeout(url: string, deadlineMs?: number): Promise<TimedFetch> {
  const remaining = deadlineMs ? Math.max(0, deadlineMs - Date.now()) : 45000;
  const fetchTimeout = Math.min(remaining, 45000);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), fetchTimeout);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: FR24_SCHEDULE_HEADERS
    });
    return {
      resp,
      json: () => untilAborted(Promise.resolve().then(() => resp.json()), controller.signal),
      dispose: () => clearTimeout(timeout),
    };
  } catch (e) {
    clearTimeout(timeout);
    throw e;
  }
}

function extractFr24SchedulePayload(data: any, dir: string, page: number): any | null {
  const airportData = data?.result?.response?.airport;
  const sched = airportData?.pluginData?.schedule?.[dir];
  if (!sched) {
    if (airportData && page === 1) {
      return { page: { current: page, total: 1 }, data: [] };
    }
    return null;
  }
  return sched;
}

function isDirectFr24Block(resp: Response): boolean {
  const cfMitigated = String(resp.headers?.get?.('cf-mitigated') || '').toLowerCase();
  return resp.status === 403 || resp.status === 429 || cfMitigated === 'challenge';
}

async function fetchOnePageViaScraperTransport(url: string, dir: string, page: number, deadlineMs?: number): Promise<any | null> {
  const result = await fetchFr24ScheduleViaScraperTransport(url, deadlineMs);
  if (!result) return null;

  const sched = extractFr24SchedulePayload(result.data, dir, page);
  if (!sched) return null;
  return {
    ...sched,
    _scrapeTransport: result.transport,
  };
}

// Resilient page fetch — returns null on failure instead of throwing (matches irops pattern)
async function fetchOnePage(
  hub: string,
  dir: string,
  timestamp: number,
  page: number,
  deadlineMs?: number,
  options: Pick<ScheduleFetchOptions, 'disableScraperFallback'> = {}
): Promise<any | null> {
  const url = `https://api.flightradar24.com/common/v1/airport.json?code=${encodeURIComponent(hub)}&plugin[]=schedule&plugin-setting[schedule][mode]=${encodeURIComponent(dir)}&plugin-setting[schedule][timestamp]=${timestamp}&page=${page}&limit=100`;
  const MAX_RETRIES = 2;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (deadlineMs && Date.now() > deadlineMs - 500) return null;
    // Bounded like everything else: a queue that does not move before the deadline is a failed
    // page (returned before the try, so the finally never releases a slot this call never held).
    if (!(await acquireFR24Slot(deadlineMs ? deadlineMs - 500 : undefined))) {
      console.warn(`FR24 slot wait passed the deadline for ${hub} page ${page}`);
      return null;
    }
    let slotReleased = false;
    let timed: TimedFetch | null = null;
    try {
      timed = await fetchWithTimeout(url, deadlineMs);
      const resp = timed.resp;
      if (resp.ok) {
        const data = await timed.json();
        const sched = extractFr24SchedulePayload(data, dir, page);
        return sched;
      }
      if (!options.disableScraperFallback && hasConfiguredFr24ScraperTransport() && isDirectFr24Block(resp)) {
        const recovered = await fetchOnePageViaScraperTransport(url, dir, page, deadlineMs);
        if (recovered) return recovered;
        if (resp.status === 403) {
          console.error(`FR24 direct scrape blocked for ${hub} page ${page}; configured scraper transport did not recover`);
          return { _rateLimited: true };
        }
      }
      if (resp.status === 403 && String(resp.headers?.get?.('cf-mitigated') || '').toLowerCase() === 'challenge') {
        console.error(`FR24 Cloudflare challenge for ${hub} page ${page}`);
        return { _rateLimited: true };
      }
      if ([403, 429, 502, 503].includes(resp.status) && attempt < MAX_RETRIES) {
        // Honor Retry-After header if present (capped at 30s)
        const retryAfter = resp.headers?.get?.('retry-after');
        const retryDelaySec = retryAfter ? parseInt(retryAfter, 10) : NaN;
        if (!isNaN(retryDelaySec) && retryDelaySec > 0 && retryDelaySec <= 30) {
          const remainingMs = deadlineMs ? Math.max(0, deadlineMs - Date.now() - 1000) : MAX_FR24_RETRY_AFTER_MS;
          const retryDelayMs = Math.min(retryDelaySec * 1000, MAX_FR24_RETRY_AFTER_MS, remainingMs);
          if (retryDelayMs < 250) {
            return { _rateLimited: true };
          }
          releaseFR24Slot();
          slotReleased = true;
          await scheduleSleep(retryDelayMs);
          continue;
        }
        // fall through to retry with default backoff
      } else if ([403, 429].includes(resp.status)) {
        console.error(`FR24 rate limited ${resp.status} for ${hub} page ${page}`);
        return { _rateLimited: true };
      } else {
        console.error(`FR24 returned ${resp.status} for ${hub} page ${page}`);
        return null;
      }
    } catch (e: any) {
      if (attempt >= MAX_RETRIES || e.name === 'AbortError') {
        return null;
      }
      // fall through to retry
    } finally {
      timed?.dispose();
      if (!slotReleased) releaseFR24Slot();
    }
    const baseDelay = 1000 * Math.pow(2, attempt);
    const jitter = Math.floor(Math.random() * 500);
    await scheduleSleep(baseDelay + jitter);
  }
  return null;
}

// ── Official FR24 API support ──
const FR24_API_BASE = 'https://fr24api.flightradar24.com';

function formatForFR24(date: Date): string {
  // FR24 API expects YYYY-MM-DDTHH:MM:SSZ format (with trailing Z, no milliseconds)
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const ICAO_TO_IATA_AIRLINE: Record<string, string> = { UAL:'UA', AAL:'AA', DAL:'DL', SWA:'WN', JBU:'B6', ASA:'AS', SKW:'OO', RPA:'YX', ENY:'MQ', GJS:'G7', ACA:'AC', BAW:'BA', DLH:'LH', AFR:'AF', KLM:'KL' };
function icaoFlightToIata(icaoFlight: string): string {
  if (!icaoFlight) return '';
  const match = /^([A-Z]{3})(\d+)$/.exec(icaoFlight);
  if (!match) return icaoFlight;
  const iataAirline = ICAO_TO_IATA_AIRLINE[match[1]];
  return iataAirline ? iataAirline + match[2] : icaoFlight;
}

function normalizeFlightId(value: any): string {
  if (!value) return '';
  return String(value).trim().replace(/\s+/g, '').toUpperCase();
}

function toUnix(val: any): number | null {
  if (!val) return null;
  if (typeof val === 'number') return val > 1e12 ? Math.floor(val / 1000) : val;
  if (typeof val === 'string') {
    const num = Number(val);
    if (Number.isFinite(num)) return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
  }
  const ms = Date.parse(val);
  return isNaN(ms) ? null : Math.floor(ms / 1000);
}

function mapStatus(f: any) {
  const s = (f.status || '').toLowerCase();
  const ended = !!f.flight_ended;
  const hasTakeoff = !!(f.datetime_takeoff || f.departure?.actual);
  const hasLanding = !!(f.datetime_landed || f.arrival?.actual);

  let text = 'scheduled';
  let type = '';
  let diverted = false;
  let live = false;
  let icon = '';

  if (s === 'canceled' || s === 'cancelled' || s === 'c') {
    type = 'canceled';
    text = 'canceled';
    icon = 'red';
  } else if (s === 'diverted' || s === 'd') {
    diverted = true;
    text = 'landed';
    icon = 'red';
  } else if (hasLanding || s === 'landed' || s === 'l') {
    text = 'landed';
    icon = 'green';
  } else if (ended) {
    // A track can close after a gate return without a landing.
    text = 'scheduled';
  } else if (hasTakeoff || s === 'active' || s === 'en-route' || s === 'a' || s === 'en route' || s === 'airborne') {
    text = 'departed';
    live = true;
    icon = 'green';
  } else if (s === 'estimated' || s === 'delayed') {
    text = 'estimated';
    icon = 'yellow';
  }

  if (f.dest_icao_actual && f.dest_icao && f.dest_icao !== f.dest_icao_actual) {
    diverted = true;
  }

  return {
    generic: { status: { text, diverted }, type },
    text: s,
    icon,
    live
  };
}

function normalizeSummaryFlight(f: any) {
  const rawFlightId = normalizeFlightId(f.flight_iata || f.flight_number?.iata || f.flight || f.flight_icao || f.callsign || f.flight_number?.icao || '');
  const flightNum = icaoFlightToIata(rawFlightId);
  const callsign = normalizeFlightId(f.callsign || f.flight_icao || f.flight_number?.icao || f.flight || '');

  const origIata = f.orig_iata || f.origin?.iata || icaoToIata(f.orig_icao || f.origin?.icao || '');
  const destIata = f.dest_iata || f.destination?.iata || icaoToIata(f.dest_icao_actual || f.dest_icao || f.destination?.icao || '');
  const origName = f.origin?.name || f.orig_name || '';
  const destName = f.destination?.name || f.dest_name || '';

  const rawSchedDep = toUnix(f.departure?.scheduled || f.scheduled_departure || f.datetime_scheduled_departure);
  const rawSchedArr = toUnix(f.arrival?.scheduled || f.scheduled_arrival || f.datetime_scheduled_arrival);
  const realDep = toUnix(f.departure?.actual || f.actual_departure || f.datetime_takeoff || f.datetime_actual_departure);
  const realArr = toUnix(f.arrival?.actual || f.actual_arrival || f.datetime_landed || f.datetime_actual_arrival);
  const estDep = toUnix(f.departure?.estimated || f.estimated_departure || f.datetime_estimated_departure);
  const estArr = toUnix(f.arrival?.estimated || f.estimated_arrival || f.datetime_estimated_arrival);
  const derivedScheduledDeparture = !rawSchedDep && !!realDep;
  const derivedScheduledArrival = !rawSchedArr && !!realArr;
  const schedDep = rawSchedDep || (derivedScheduledDeparture ? realDep : null);
  const schedArr = rawSchedArr || (derivedScheduledArrival ? realArr : null);

  const acType = f.aircraft?.type || f.aircraft_type || f.type || '';
  const acReg = f.aircraft?.registration || f.registration || f.reg || '';

  // Extract gate/terminal from API response if available (try multiple field name conventions)
  const origGate = f.origin?.gate || f.orig_gate || f.departure_gate || '';
  const origTerminal = f.origin?.terminal || f.orig_terminal || f.departure_terminal || '';
  const destGate = f.destination?.gate || f.dest_gate || f.arrival_gate || '';
  const destTerminal = f.destination?.terminal || f.dest_terminal || f.arrival_terminal || '';

  // Fall back to known United hub terminal if API didn't provide terminal data
  const isIntl = isInternationalRoute(origIata, destIata);
  const fallbackOrigTerminal = origTerminal || getHubTerminal(origIata, isIntl);
  const fallbackDestTerminal = destTerminal || getHubTerminal(destIata, isIntl);

  return {
    identification: { number: { default: flightNum }, callsign },
    airline: { code: { iata: 'UA' } },
    status: mapStatus(f),
    time: {
      scheduled: { departure: schedDep, arrival: schedArr },
      real: { departure: realDep, arrival: realArr },
      estimated: { departure: estDep, arrival: estArr }
    },
    airport: {
      origin: { code: { iata: origIata }, name: origName, info: { gate: origGate, terminal: fallbackOrigTerminal } },
      destination: { code: { iata: destIata }, name: destName, info: { gate: destGate, terminal: fallbackDestTerminal } }
    },
    aircraft: { model: { code: acType, text: '' }, registration: acReg },
    _source: {
      officialApi: true,
      hasOfficialScheduledTime: {
        departure: !!rawSchedDep,
        arrival: !!rawSchedArr
      },
      scheduleTimeDerivedFromActual: {
        departure: derivedScheduledDeparture,
        arrival: derivedScheduledArrival
      }
    }
  };
}

const OFFICIAL_API_PAGE_SIZE = 10000; // FR24 API allows up to 20,000 per request; use 10k to get most hubs in a single page
const OFFICIAL_QUOTA_BLOCK_MS = 30 * 60 * 1000;
let officialQuotaBlockedUntil = 0;

const LIVE_FEED_CACHE_TTL_MS = 15_000;
const LIVE_FEED_TIMEOUT_MS = 10_000;
const HUB_COORDS: Record<string, { lat: number; lon: number }> = {
  ORD: { lat: 41.974, lon: -87.907 },
  DEN: { lat: 39.856, lon: -104.674 },
  IAH: { lat: 29.99, lon: -95.336 },
  EWR: { lat: 40.693, lon: -74.169 },
  SFO: { lat: 37.621, lon: -122.379 },
  IAD: { lat: 38.953, lon: -77.456 },
  LAX: { lat: 33.942, lon: -118.408 },
  NRT: { lat: 35.764, lon: 140.386 },
  GUM: { lat: 13.484, lon: 144.797 },
};

let liveFeedCache: { data: any; expires: number } | null = null;
let liveFeedInFlight: Promise<any | null> | null = null;

function parseRetryAfterMs(headerValue: string | null): number {
  if (!headerValue) return 0;
  const numeric = Number.parseInt(headerValue, 10);
  if (Number.isFinite(numeric) && numeric > 0) return numeric * 1000;

  const retryAt = Date.parse(headerValue);
  if (Number.isFinite(retryAt)) {
    return Math.max(0, retryAt - Date.now());
  }
  return 0;
}

function isOfficialQuotaBlocked(): boolean {
  // Honour BOTH this instance's block and the global block mirrored from Supabase, so a 402 hit by
  // any other lambda also stops this one from calling the paid official API. (Audit: global guard.)
  return Date.now() < Math.max(officialQuotaBlockedUntil, getMirroredQuotaBlockedUntil());
}

function blockOfficialQuota(reason: string): void {
  officialQuotaBlockedUntil = Date.now() + OFFICIAL_QUOTA_BLOCK_MS;
  console.warn(`Official FR24 API quota blocked for 30m: ${reason}`);
  // Propagate the block to all other instances (fire-and-forget; never throws).
  void persistQuotaBlock(officialQuotaBlockedUntil, reason);
}

function isLiveFeedFallbackEnabled(): boolean {
  const setting = String(process.env.SCHEDULE_LIVE_FEED_FALLBACK_ENABLED || 'true').toLowerCase();
  return !['0', 'false', 'off', 'no'].includes(setting);
}

function shouldAttemptLiveFeedFallback(hub: string, ts: number): boolean {
  if (!isLiveFeedFallbackEnabled()) return false;
  const hubUpper = hub.toUpperCase();
  // The live feed only ever shows today's aircraft, so it stands in only for the hub's calendar
  // today (the day the dashboard calls Today). The IROPS 6 AM day (getStartOfDayForHub) is not
  // accepted: before 06:00 hub-local it is YESTERDAY's start, and the Yesterday board was then
  // filled with this morning's flights.
  return ts === getStartOfHubDay(hubUpper, 0);
}

/**
 * The day test the hot-cache decision uses (hasImmediateScheduleRecovery): the IROPS 6 AM day or the
 * hub's calendar today. This is the live-feed gate's body before the rescue was narrowed to the
 * calendar today, kept as it was so that the cache decision (skip a cached empty partial, try to
 * recover a stored partial) is unchanged for every request. Only the rows the live feed may fill
 * changed (shouldAttemptLiveFeedFallback).
 */
function isHotCacheRecoveryDay(hub: string, ts: number): boolean {
  if (!isLiveFeedFallbackEnabled()) return false;
  const hubUpper = hub.toUpperCase();
  return ts === getStartOfDayForHub(hubUpper) || ts === getStartOfHubDay(hubUpper, 0);
}

function toFiniteNumber(value: any): number | null {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function haversineNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => deg * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 3440.065 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimateLiveArrivalTime(flight: any, hub: string, lastSeen: number): number {
  if (flight.onGround) return lastSeen;
  const coords = HUB_COORDS[hub.toUpperCase()];
  const lat = toFiniteNumber(flight.lat);
  const lon = toFiniteNumber(flight.lon);
  const speedKt = toFiniteNumber(flight.spdKt);
  if (!coords || lat === null || lon === null || !speedKt || speedKt < 120) {
    return lastSeen;
  }
  const distanceNm = haversineNm(lat, lon, coords.lat, coords.lon);
  const etaMinutes = Math.max(5, Math.min(18 * 60, (distanceNm / speedKt) * 60 + 12));
  return lastSeen + Math.round(etaMinutes * 60);
}

async function fetchUnitedLiveFeed(deadlineMs?: number): Promise<any | null> {
  if (liveFeedCache && Date.now() < liveFeedCache.expires) {
    return liveFeedCache.data;
  }
  if (liveFeedInFlight) {
    // Another caller's fetch may run to ITS deadline; this caller waits only to its own.
    return deadlineMs ? withinBudget(liveFeedInFlight, Math.max(0, deadlineMs - Date.now()), null) : liveFeedInFlight;
  }
  const remaining = deadlineMs ? deadlineMs - Date.now() : LIVE_FEED_TIMEOUT_MS;
  // Not worth starting with under half a second left (it used to start anyway, past the deadline).
  if (remaining < 500) return null;

  liveFeedInFlight = (async () => {
    try {
      // The complete United feed: airline=UAL plus the United-numbered flights FR24 files under
      // their Express operator (api/_united-feed.ts).
      const data = await fetchUnitedFeed(Math.min(remaining, LIVE_FEED_TIMEOUT_MS));
      if (!data) {
        console.warn('FR24 live feed fallback returned an HTTP error');
        return null;
      }
      liveFeedCache = { data, expires: Date.now() + LIVE_FEED_CACHE_TTL_MS };
      return data;
    } catch (error: any) {
      console.warn('FR24 live feed fallback failed:', error?.message || error);
      return null;
    } finally {
      liveFeedInFlight = null;
    }
  })();

  return liveFeedInFlight;
}

function normalizeLiveFeedFlight(id: string, arr: any[], hub: string, dir: string, ts: number): any | null {
  if (!Array.isArray(arr) || arr.length < 19) return null;

  const origin = String(arr[11] || '').toUpperCase();
  const destination = String(arr[12] || '').toUpperCase();
  const hubUpper = hub.toUpperCase();
  if (dir === 'departures' && origin !== hubUpper) return null;
  if (dir === 'arrivals' && destination !== hubUpper) return null;

  const rawFlightId = normalizeFlightId(arr[13] || arr[16] || '');
  const flightNum = icaoFlightToIata(rawFlightId);
  const callsign = normalizeFlightId(arr[16] || rawFlightId);
  if (!flightNum && !callsign) return null;

  const lastSeen = toFiniteNumber(arr[10]) || Math.floor(Date.now() / 1000);
  const dayEnd = ts + 86400;
  if (lastSeen < ts - 6 * 3600 || lastSeen >= dayEnd + 6 * 3600) return null;

  const onGround = arr[14] === 1;
  const acType = String(arr[8] || '');
  const acReg = String(arr[9] || '');
  const arrivalEstimate = dir === 'arrivals'
    ? estimateLiveArrivalTime({
        lat: arr[1],
        lon: arr[2],
        spdKt: arr[5],
        onGround,
      }, hubUpper, lastSeen)
    : null;

  const statusText = onGround
    ? (dir === 'arrivals' ? 'landed' : 'scheduled')
    : (dir === 'arrivals' ? 'en-route' : 'departed');

  const isIntl = isInternationalRoute(origin, destination);
  const scheduledDeparture = dir === 'departures' ? lastSeen : null;
  const scheduledArrival = dir === 'arrivals' ? arrivalEstimate : null;

  return {
    identification: { number: { default: flightNum }, callsign },
    airline: { code: { iata: 'UA' } },
    status: {
      generic: { status: { text: statusText, diverted: false }, type: '' },
      text: statusText,
      icon: onGround && dir === 'departures' ? '' : 'green',
      live: !onGround,
    },
    time: {
      scheduled: { departure: scheduledDeparture, arrival: scheduledArrival },
      real: {
        departure: dir === 'departures' && !onGround ? lastSeen : null,
        arrival: dir === 'arrivals' && onGround ? lastSeen : null,
      },
      estimated: {
        departure: dir === 'departures' && onGround ? lastSeen : null,
        arrival: dir === 'arrivals' && !onGround ? arrivalEstimate : null,
      },
    },
    airport: {
      origin: {
        code: { iata: origin },
        name: '',
        info: { gate: '', terminal: getHubTerminal(origin, isIntl) },
      },
      destination: {
        code: { iata: destination },
        name: '',
        info: { gate: '', terminal: getHubTerminal(destination, isIntl) },
      },
    },
    aircraft: { model: { code: acType, text: '' }, registration: acReg },
    _source: {
      liveFeedFallback: true,
      fr24Id: id,
      lastSeen,
      scheduleTimeDerivedFromActual: {
        departure: dir === 'departures' && !onGround,
        arrival: dir === 'arrivals' && onGround,
      },
      scheduleTimeDerivedFromLiveEstimate: {
        departure: false,
        arrival: dir === 'arrivals' && !onGround,
      },
    },
  };
}

async function fetchViaLiveFeedFallback(hub: string, dir: string, ts: number, effectiveDeadline: number): Promise<any | null> {
  const logHub = hub.toUpperCase();
  if (!shouldAttemptLiveFeedFallback(logHub, ts)) return null;
  const feed = await fetchUnitedLiveFeed(effectiveDeadline);
  if (!feed) return null;

  const flights: any[] = [];
  let totalFetched = 0;
  for (const [id, arr] of Object.entries(feed)) {
    if (!Array.isArray(arr)) continue;
    totalFetched++;
    const normalized = normalizeLiveFeedFlight(id, arr, logHub, dir, ts);
    if (normalized) flights.push(normalized);
  }

  if (!flights.length) return null;
  const dirTimeKey = dir === 'departures' ? 'departure' : 'arrival';
  flights.sort((a, b) => {
    const aTime = a.time?.scheduled?.[dirTimeKey] || 0;
    const bTime = b.time?.scheduled?.[dirTimeKey] || 0;
    return aTime - bTime;
  });

  return {
    flights,
    total: flights.length,
    totalFetched,
    pagesScanned: 1,
    totalPages: 1,
    cached: false,
    partial: true,
    hub: logHub,
    dir,
    meta: {
      partialReason: 'live_feed_fallback',
      pagesRequested: 1,
      pagesSucceeded: 1,
      pagesFailed: 0,
      missingPages: [] as number[],
      completeness: 0.35,
      elapsedMs: 0,
      source: 'live-feed',
      liveFeedFallbackTotal: flights.length,
      liveFeedFetched: totalFetched,
    },
  };
}

function scheduleFlightKey(flight: any): string {
  const ident = normalizeFlightId(flight?.identification?.number?.default || flight?.identification?.callsign || '');
  const origin = String(flight?.airport?.origin?.code?.iata || '').toUpperCase();
  const dest = String(flight?.airport?.destination?.code?.iata || '').toUpperCase();
  return `${ident}|${origin}|${dest}`;
}

function mergeLiveFeedFallback(base: any, live: any): any {
  const existing = new Set((base.flights || []).map(scheduleFlightKey).filter(Boolean));
  const additions = (live.flights || []).filter((flight: any) => {
    const key = scheduleFlightKey(flight);
    if (!key || existing.has(key)) return false;
    existing.add(key);
    return true;
  });
  if (!additions.length) return base;

  const dirTimeKey = base.dir === 'departures' ? 'departure' : 'arrival';
  const flights = [...(base.flights || []), ...additions].sort((a, b) => {
    const aTime = a.time?.scheduled?.[dirTimeKey] || 0;
    const bTime = b.time?.scheduled?.[dirTimeKey] || 0;
    return aTime - bTime;
  });

  // Recompute completeness for the MERGED board instead of inheriting the official base's value.
  // An actual-only official base carries completeness ~0.25, but the combined board (official
  // completed/scheduled + deduped live-feed active flights) is the richest single board available,
  // so it must rank ABOVE the bare live-feed snapshot (0.35) — otherwise the handler discards it and
  // serves stale live-feed, and it can never overwrite the live-feed snapshot. Floor just above 0.35
  // so a genuinely-merged board always beats live-feed, while preserving a higher official base when
  // the official board already had many real scheduled (upcoming) flights. It stays partial
  // (degraded), so we do NOT claim full completeness. Pure arithmetic — ZERO additional FR24 calls.
  const baseCompleteness = Number(base.meta?.completeness) || 0;
  const mergedCompleteness = Math.max(baseCompleteness, 0.4);

  return {
    ...base,
    flights,
    total: flights.length,
    totalFetched: Number(base.totalFetched || base.total || 0) + additions.length,
    partial: true,
    meta: {
      ...(base.meta || {}),
      partialReason: base.meta?.partialReason || 'live_feed_augmented',
      completeness: mergedCompleteness,
      liveFeedFallbackAdded: additions.length,
      liveFeedFallbackTotal: live.total,
      liveFeedFallbackSource: live.meta?.source || 'live-feed',
    },
  };
}

async function maybeAugmentWithLiveFeedFallback(result: any, hub: string, dir: string, ts: number, effectiveDeadline: number): Promise<any> {
  if (!result?.partial) return result;
  const live = await fetchViaLiveFeedFallback(hub, dir, ts, effectiveDeadline);
  if (!live) return result;
  if (Number(result.total || 0) === 0) {
    return {
      ...live,
      meta: {
        ...live.meta,
        fallbackFrom: result.meta?.source || 'schedule',
        fallbackFromReason: result.meta?.partialReason || null,
      },
    };
  }
  return mergeLiveFeedFallback(result, live);
}

async function fetchViaOfficialAPI(hub: string, dir: string, ts: number, timeoutMs?: number) {
  const logHub = String(hub);
  const token = process.env.FR24_API_TOKEN;
  if (!token) {
    console.log('Official FR24 API: no FR24_API_TOKEN configured');
    return null;
  }
  if (isOfficialQuotaBlocked()) {
    // Include the Supabase-mirrored block: on an instance that never saw the 402 itself the
    // local blockedUntil is 0 and this log printed a nonsense negative epoch.
    const blockedUntil = Math.max(officialQuotaBlockedUntil, getMirroredQuotaBlockedUntil());
    const secondsRemaining = Math.ceil((blockedUntil - Date.now()) / 1000);
    console.warn(`Official FR24 API: quota block active for ${logHub}, skipping for ${secondsRemaining}s`);
    return null;
  }
  // Proactive absolute daily ceiling on paid official-API calls (denial-of-wallet guard): the 402
  // block and 15-min circuit breaker are reactive/resetting, so this hard-stops before we ever reach
  // the account credit limit. Every caller of the paid API funnels through here, so this is the one
  // chokepoint that bounds the day. See _cost-state.ts for the per-instance limitation.
  if (isOfficialFr24DailyCapReached()) {
    console.warn(`Official FR24 API: daily call cap reached (${getOfficialFr24CallsToday()}/${getOfficialFr24DailyCap()}), skipping ${logHub} ${dir} until next UTC day`);
    return null;
  }

  timeoutMs = timeoutMs || HUB_TIMEOUT_MS[logHub.toUpperCase()] || 45000;
  const startTime = Date.now();
  const deadline = startTime + timeoutMs;

  const dayStart = new Date(ts * 1000);
  const dayEnd = new Date((ts + 86400 - 1) * 1000);

  // FR24 rejects any window whose "from" falls on tomorrow's UTC date or later ("The flight
  // datetime from field must be a date before tomorrow"), so a tomorrow-day board can never be
  // served here — skip instead of burning an upstream call, a circuit-breaker slot, and log noise.
  const tomorrowUtcMidnightMs = new Date().setUTCHours(0, 0, 0, 0) + 86400_000;
  if (dayStart.getTime() >= tomorrowUtcMidnightMs) {
    console.log(`Official FR24 API: window for ${logHub} ${dir} starts ${formatForFR24(dayStart)} (tomorrow UTC or later) — FR24 cannot serve it, skipping`);
    return null;
  }

  // Count this as a committed paid official-API call for today's proactive ceiling. Recorded here —
  // past all pre-flight skips (no token / quota block / cap reached / unservable-tomorrow window) —
  // so skipped requests never burn the budget; the cap itself is enforced by the gate above.
  recordOfficialFr24Call();

  console.log(`Official FR24 API: fetching ${logHub} ${dir} (filter=${dir === 'departures' ? 'outbound' : 'inbound'}:${logHub}) from=${formatForFR24(dayStart)} to=${formatForFR24(dayEnd)} limit=${OFFICIAL_API_PAGE_SIZE}`);

  const allRawFlights: any[] = [];
  let page = 1;
  let totalPages = 1;
  let retried1 = false;
  let officialPartial = false;
  let partialReason: string | null = null;
  let pagesFailed = 0;
  const MAX_OFFICIAL_PAGES = 50;

  while (page <= MAX_OFFICIAL_PAGES) {
    if (Date.now() > deadline - 1000) {
      console.log(`Official FR24 API: deadline approaching for ${logHub}, stopping at page ${page}`);
      break;
    }

    // Use direction-aware airport filter: "outbound:ORD" for departures, "inbound:ORD" for arrivals
    const airportFilter = dir === 'departures' ? `outbound:${logHub}` : `inbound:${logHub}`;
    const params = new URLSearchParams({
      airports: airportFilter,
      operating_as: 'UAL',
      flight_datetime_from: formatForFR24(dayStart),
      flight_datetime_to: formatForFR24(dayEnd),
      limit: String(OFFICIAL_API_PAGE_SIZE),
      page: String(page)
    });

    const url = `${FR24_API_BASE}/api/flight-summary/light?${params}`;
    const controller = new AbortController();
    // The loop only gets here with more than a second left, and the timer now covers the body read
    // too (it used to be cleared once the headers arrived): no floor that outlives the deadline.
    const remaining = Math.max(0, deadline - Date.now());
    const timeout = setTimeout(() => controller.abort(), Math.min(remaining, 30000));

    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
          'Accept-Version': 'v1',
          'User-Agent': 'TheBlueBoardDashboard/1.0 (https://theblueboard.co)',
        },
      });

      if (!resp.ok) {
        measured('schedule', resp.status);
        const body = await untilAborted(Promise.resolve().then(() => resp.text()), controller.signal).catch(() => '');
        clearTimeout(timeout);
        console.error(`Official FR24 API returned ${resp.status} for ${logHub} (page ${page}): ${body.slice(0, 200)}`);

        if (resp.status === 402) {
          blockOfficialQuota(body || `HTTP ${resp.status}`);
          return null;
        }

        if ([400, 401, 403].includes(resp.status)) {
          return null;
        }

        if ([429, 503].includes(resp.status) && Date.now() < deadline - 2500) {
          const retryAfterMs = parseRetryAfterMs(resp.headers.get('retry-after'));
          const waitMs = Math.max(1200, Math.min(retryAfterMs || 4000, 8000));
          await scheduleSleep(waitMs);
        }

        if (page === 1) {
          // Retry page 1 once after a brief pause before giving up
          if (Date.now() < deadline - 5000 && !retried1) {
            retried1 = true;
            console.log(`Official FR24 API: retrying page 1 for ${logHub} after ${resp.status}`);
            await scheduleSleep(1500);
            continue;
          }
          return null;
        }
        pagesFailed++;
        officialPartial = true;
        partialReason = 'upstream_http_error';
        break;
      }

      const data = await untilAborted(Promise.resolve().then(() => resp.json()), controller.signal);
      clearTimeout(timeout);
      measured('schedule', resp.status, data);
      const flights = (data as any)?.data || [];

      if (page === 1) {
        console.log(`Official FR24 API [${logHub}] page 1: ${flights.length} flights, keys: ${flights.length > 0 ? Object.keys(flights[0]).join(',') : 'N/A'}`);
        if (flights.length > 0) {
          const s = flights[0];
          console.log(`Official FR24 API [${logHub}] sample: ${JSON.stringify(s).slice(0, 500)}`);
        }
      } else {
        console.log(`Official FR24 API [${logHub}] page ${page}: ${flights.length} flights`);
      }

      allRawFlights.push(...flights);

      if (flights.length < OFFICIAL_API_PAGE_SIZE) break;

      page++;

      if (page <= MAX_OFFICIAL_PAGES && Date.now() < deadline - 1000) {
        await scheduleSleep(50);
      }
    } catch (e: any) {
      clearTimeout(timeout);
      if (e.name === 'AbortError') {
        console.error(`Official FR24 API timeout for ${logHub} (page ${page})`);
      } else {
        console.error(`Official FR24 API error for ${logHub} (page ${page}):`, e.message);
      }
      if (page === 1) {
        if (Date.now() < deadline - 5000 && !retried1) {
          retried1 = true;
          console.log(`Official FR24 API: retrying page 1 for ${logHub} after error`);
          await scheduleSleep(1500);
          continue;
        }
        return null;
      }
      pagesFailed++;
      officialPartial = true;
      partialReason = e.name === 'AbortError' ? 'upstream_timeout' : 'upstream_fetch_error';
      break;
    }
  }

  totalPages = page;
  if (page > 1 && Date.now() > deadline - 1000) {
    officialPartial = true;
    partialReason = partialReason || 'deadline_exceeded';
  }

  if (!allRawFlights.length) {
    console.log(`Official FR24 API returned 0 flights for ${logHub} ${dir}`);
    return {
      flights: [],
      total: 0,
      totalFetched: 0,
      pagesScanned: totalPages,
      totalPages,
      cached: false,
      partial: false,
      hub: logHub,
      dir,
      meta: {
        partialReason,
        pagesRequested: totalPages,
        pagesSucceeded: Math.max(0, totalPages - pagesFailed),
        pagesFailed,
        missingPages: [] as number[],
        completeness: officialPartial ? 0.9 : 1,
        elapsedMs: Date.now() - startTime,
        source: 'official-api'
      }
    };
  }

  const hubUpper = logHub.toUpperCase();
  const hubIcao = logHub.length === 3 ? ('K' + logHub).toUpperCase() : logHub.toUpperCase();
  const allUAFlights: any[] = [];
  for (const f of allRawFlights) {
    const rawOrigIcao = (f.orig_icao || f.origin?.icao || '').toUpperCase();
    const rawDestIcao = (f.dest_icao || f.destination?.icao || '').toUpperCase();
    const rawOrigIata = (f.orig_iata || f.origin?.iata || icaoToIata(rawOrigIcao)).toUpperCase();
    const rawDestIata = (f.dest_iata || f.destination?.iata || icaoToIata(rawDestIcao)).toUpperCase();

    const origMatchesHub = rawOrigIata === hubUpper || rawOrigIcao === hubIcao || rawOrigIcao === hubUpper;
    const destMatchesHub = rawDestIata === hubUpper || rawDestIcao === hubIcao || rawDestIcao === hubUpper;

    if (dir === 'departures' && !origMatchesHub) continue;
    if (dir === 'arrivals' && !destMatchesHub) continue;

    allUAFlights.push(normalizeSummaryFlight(f));
  }

  // Quality gate: reject sparse payloads where most flights lack any usable time,
  // but keep FR24's actual-only summary rows as a degraded same-day fallback.
  const dirTimeKey = dir === 'departures' ? 'departure' : 'arrival';
  let sparseCount = 0;
  let derivedScheduleCount = 0;
  let officialScheduleCount = 0;
  const qualityFiltered: any[] = [];
  for (const fl of allUAFlights) {
    const schedTime = fl.time?.scheduled?.[dirTimeKey];
    if (schedTime && schedTime > 0) {
      qualityFiltered.push(fl);
      if (fl._source?.scheduleTimeDerivedFromActual?.[dirTimeKey]) derivedScheduleCount++;
      else officialScheduleCount++;
    } else {
      sparseCount++;
    }
  }

  if (allUAFlights.length > 0 && qualityFiltered.length === 0) {
    console.warn(`Official FR24 API: ${allUAFlights.length} flights for ${logHub} ${dir} lack usable ${dirTimeKey} times — rejecting as sparse`);
    return null;
  }

  if (allUAFlights.length > 0 && sparseCount / allUAFlights.length > 0.5 && derivedScheduleCount === 0) {
    console.warn(`Official FR24 API: ${sparseCount}/${allUAFlights.length} flights for ${logHub} ${dir} lack scheduled times — rejecting as sparse`);
    return null; // fall through to scraping fallback
  }

  const elapsedMs = Date.now() - startTime;
  const hasDerivedScheduleTimes = derivedScheduleCount > 0;
  const responsePartial = officialPartial || hasDerivedScheduleTimes;
  const responsePartialReason = partialReason || (hasDerivedScheduleTimes ? 'actual_only_official' : null);
  const completeness = hasDerivedScheduleTimes ? Math.max(0.25, Math.min(1, officialScheduleCount / qualityFiltered.length || 0.25)) : (officialPartial ? 0.9 : 1);
  console.log(`Official FR24 API: ${allRawFlights.length} total flights (${totalPages} pages), ${qualityFiltered.length} ${dir} for ${logHub} in ${elapsedMs}ms${sparseCount > 0 ? ` (${sparseCount} sparse filtered)` : ''}${derivedScheduleCount > 0 ? ` (${derivedScheduleCount} actual-time fallback)` : ''}`);

  return {
    flights: qualityFiltered,
    total: qualityFiltered.length,
    totalFetched: allRawFlights.length,
    pagesScanned: totalPages,
    totalPages,
    cached: false,
    partial: responsePartial,
    hub: logHub,
    dir,
    meta: {
      partialReason: responsePartialReason,
      pagesRequested: totalPages,
      pagesSucceeded: Math.max(0, totalPages - pagesFailed),
      pagesFailed,
      missingPages: [] as number[],
      completeness,
      elapsedMs,
      source: 'official-api',
      sparseFiltered: sparseCount,
      actualTimeFallbackCount: derivedScheduleCount,
      officialScheduleCount
    }
  };
}

const pendingAggs = new Map<string, Promise<any>>();
let warnedWaitUntilUnavailable = false;

function enqueueBackgroundTask(promise: Promise<any>): void {
  try {
    waitUntil(promise);
  } catch (error: any) {
    if (!warnedWaitUntilUnavailable) {
      console.warn('waitUntil unavailable; schedule background refresh is best-effort:', error?.message || error);
      warnedWaitUntilUnavailable = true;
    }
  }
}

function triggerBackgroundRefresh(
  hub: string,
  dir: string,
  ts: number,
  aggKey: string,
  ttl: number,
  functionDeadline: number,
  options: ScheduleFetchOptions = {}
): void {
  if (pendingAggs.has(aggKey)) return;
  const refreshHub = String(hub);
  const providerAttempted = options.disableProviderFallback === false;
  // The refresh runs in waitUntil, which dies with the invocation: its deadline is the triggering
  // request's (counted from the request's start, not from this call), less room for the write.
  const fetchDeadline = Math.min(Date.now() + BACKGROUND_FETCH_MS, functionDeadline - SNAPSHOT_WRITE_BUDGET_MS - DEADLINE_SAFETY_MARGIN_MS);
  const promise = fetchAllPages(refreshHub, dir, ts, undefined, fetchDeadline, { ...options, backgroundRefresh: true }).then(async result => {
    if (providerAttempted && (result?.partial || result?.meta?.source !== 'aerodatabox')) {
      noteProviderRefreshFailed(aggKey);
    }
    // F037/F026: stamp the build-time generatedAt on every freshly-fetched board, at the source, so
    // every downstream serve path (hot cache, stale, degraded/fallback tiers) can report a real age
    // instead of carrying zero staleness signal.
    result.meta = { ...(result.meta || {}), generatedAt: Math.floor(Date.now() / 1000) };
    cacheSetGuarded(aggKey, result, result.partial ? 60000 : ttl);
    saveComplete(aggKey, result);
    await saveScheduleSnapshot({
      cacheKey: aggKey, hub: refreshHub, dir, ts, data: result,
      timeoutMs: budgetWithin(SNAPSHOT_WRITE_BUDGET_MS, functionDeadline),
    });
    return result;
  }).catch(e => {
    if (providerAttempted) noteProviderRefreshFailed(aggKey);
    console.error(`Background refresh failed for ${refreshHub} [${aggKey}]:`, e.message);
  }).finally(() => {
    // Compare-and-delete: a forced warm may have overwritten this entry with its own fetch —
    // an unconditional delete would evict that still-in-flight fetch and break dedupe for it.
    if (pendingAggs.get(aggKey) === promise) pendingAggs.delete(aggKey);
  });
  pendingAggs.set(aggKey, promise);
  enqueueBackgroundTask(promise);
}

// ── Circuit breaker: stop falling back to official API during sustained scraping outages ──
const fallbackLog: number[] = [];
const FALLBACK_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FALLBACKS_PER_WINDOW = 5;

export function shouldAttemptOfficialFallback(): boolean {
  if (isOfficialQuotaBlocked()) {
    // Mirror-aware, same as isOfficialQuotaBlocked(): local-only blockedUntil is 0 on instances
    // that never saw the 402 themselves, which printed "-<epoch>s" here.
    const blockedUntil = Math.max(officialQuotaBlockedUntil, getMirroredQuotaBlockedUntil());
    const secondsRemaining = Math.ceil((blockedUntil - Date.now()) / 1000);
    console.warn(`Circuit breaker tripped: official API quota block active for ${secondsRemaining}s, skipping`);
    return false;
  }
  const now = Date.now();
  while (fallbackLog.length && fallbackLog[0] < now - FALLBACK_WINDOW_MS) fallbackLog.shift();
  if (fallbackLog.length >= MAX_FALLBACKS_PER_WINDOW) {
    console.warn(`Circuit breaker tripped: ${fallbackLog.length} official API fallbacks in 15min, skipping`);
    return false;
  }
  return true;
}

export function recordFallback(): void {
  fallbackLog.push(Date.now());
}

export function resetFallbackBreaker(): void {
  fallbackLog.length = 0;
  officialQuotaBlockedUntil = 0;
  liveFeedCache = null;
  liveFeedInFlight = null;
  resetMirroredQuotaBlock();
  __resetAdbSpendForTests();
}

/**
 * Test helper: clear the in-memory schedule caches so a board cached by one test does not leak
 * into another that happens to use the same hub/dir/day cache key. Production never calls this.
 */
export function __resetScheduleCachesForTests(): void {
  cache.clear();
  lastCompleteCache.clear();
  lastCompleteByHubDir.clear();
  pendingAggs.clear();
  lastProviderRefreshAt.clear();
  lastOfficialRefreshAt.clear();
}

async function tryOfficialFallback(
  logHub: string, dir: string, ts: number, effectiveDeadline: number
): Promise<any | null> {
  if (!process.env.FR24_API_TOKEN || !isOfficialFr24Enabled() || !shouldAttemptOfficialFallback()) return null;
  // Only a paid rescue needs the cross-instance 402 check. Cache hits, warm
  // boards and successful primary responses never wait on schedule_cost_state.
  // Leave the last 3s for the minimum call and response margin. A concurrent
  // rescue may have consumed the last breaker slot while this one waited.
  if (isOfficialFr24DailyCapReached() || effectiveDeadline - Date.now() < 3000) return null;
  const quota = await withinBudget(hydrateQuotaBlock(), effectiveDeadline - Date.now() - 3000, null);
  if (quota === null || !shouldAttemptOfficialFallback()) return null;
  // No 2-second floor any more: with less than that left, the paid call would start past the
  // deadline (and a background refresh past the function's limit).
  const remaining = effectiveDeadline - Date.now() - 1000;
  if (remaining < 2000) return null;
  recordFallback();
  try {
    const result = await fetchViaOfficialAPI(logHub, dir, ts, Math.min(remaining, 30000));
    if (result && result.total > 0) {
      result.meta = { ...(result.meta as any), fallbackFrom: 'scraping' };
      return result;
    }
  } catch (e: any) {
    console.error(`Official API fallback failed for ${logHub}:`, e.message);
  }
  return null;
}

async function tryScheduleProviderFallback(
  logHub: string, dir: string, ts: number, effectiveDeadline: number, budgetExempt = false
): Promise<any | null> {
  if (!process.env.AERODATABOX_API_KEY) return null;
  try {
    const remaining = Math.max(0, effectiveDeadline - Date.now() - 1000);
    if (remaining < 2000) return null;
    const result = await boundedProviderCall(logHub, dir, ts, Math.min(remaining, 12000), effectiveDeadline, { bypassDailyBudget: budgetExempt });
    if (result && result.total > 0) {
      result.meta = { ...(result.meta as any), fallbackFrom: 'scraping' };
      return result;
    }
  } catch (e: any) {
    console.error(`AeroDataBox schedule fallback failed for ${logHub}:`, e.message);
  }
  return null;
}

async function tryScheduleRescue(
  logHub: string,
  dir: string,
  ts: number,
  effectiveDeadline: number,
  allowProviderFallback: boolean,
  allowOfficialFallback: boolean,
  budgetExempt = false
): Promise<any | null> {
  if (allowProviderFallback) {
    const providerFallback = await tryScheduleProviderFallback(logHub, dir, ts, effectiveDeadline, budgetExempt);
    if (providerFallback) return providerFallback;
  }
  if (allowOfficialFallback) {
    const officialFallback = await tryOfficialFallback(logHub, dir, ts, effectiveDeadline);
    if (officialFallback) {
      return await maybeAugmentWithLiveFeedFallback(officialFallback, logHub, dir, ts, effectiveDeadline);
    }
  }
  const liveFallback = await fetchViaLiveFeedFallback(logHub, dir, ts, effectiveDeadline);
  if (liveFallback) {
    liveFallback.meta = {
      ...(liveFallback.meta || {}),
      fallbackFrom: 'scraping',
    };
  }
  return liveFallback;
}

async function fetchAllPages(
  hub: string,
  dir: string,
  ts: number,
  timeoutMs?: number,
  overallDeadline?: number,
  options: ScheduleFetchOptions = {}
) {
  const logHub = String(hub);
  const now = Date.now();
  const effectiveDeadline = overallDeadline || (now + (timeoutMs || HUB_TIMEOUT_MS[logHub.toUpperCase()] || 45000));
  const allowTargetedOfficialRescue = shouldAttemptTargetedOfficialRescue(logHub, ts, options);
  const allowProviderFallback = !options.disableProviderFallback;
  const allowScraperFallback = !options.disableScraperFallback;

  // ── Source routing ──
  // AeroDataBox first: the only source that still returns the FULL forward board — scheduled +
  // active + completed incl. upcoming — from Vercel datacenter IPs. FR24's web schedule is
  // Cloudflare-challenge-dead from Vercel and the FR24 official API has no schedule endpoint (it is
  // a same-day actuals rescue only). The legacy SCHEDULE_SOURCE_PRIORITY modes ('scrape' /
  // 'official' / 'scrape-only') that put those first were removed in v1.9.0 — production ran
  // 'provider' and only the test suite exercised them — so the env var is now ignored.
  {
    // SPEND GUARD, SNAPSHOT BEFORE THE PROVIDER CALL: fetchViaAeroDataBox returns null for the PACED
    // organic gate too — spend is ahead of the day's pro-rated line while the absolute budget is
    // untouched (_cost-state.ts). That state covers many more hours/day than the old flat gate ever
    // did, and falling through it to the PAID official API would push organic traffic onto a
    // COSTLIER provider whose only daily ceiling is per-instance — the pacing guard would then
    // increase spend instead of bounding it. So: while only pacing is holding the provider back,
    // official stays off. When the budget is TRULY exhausted the legacy behaviour is preserved
    // (official still allowed, bounded by its own 402 block / 15-min breaker / daily cap), as it is
    // for budget-exempt cron warms. The FREE live-feed rescue inside tryScheduleRescue runs either
    // way, so the board still degrades gracefully.
    //
    // Read BEFORE the attempt, not after, because the attempt itself moves both inputs. The provider
    // records its units before the HTTP call, so a call that then 5xx'd or timed out can push spend
    // past the paced line and self-trigger this guard — suppressing the healthy paid rescue for a
    // failure that had nothing to do with pacing. Same for a missing key or a thrown error landing
    // near the line. Suppression must mean "pacing was already gating us when we asked", so a
    // provider FAILURE with the gate open beforehand keeps the official rescue available exactly as
    // it was before pacing existed.
    const organicGated = options.providerFirstLoad ? isAdbFirstLoadGated() : isAdbOrganicRefreshGated();
    const pacedOnlyGate = !options.providerBudgetExempt && organicGated && !isAdbBudgetExhausted();

    // Primary: AeroDataBox returns the full forward schedule (incl. not-yet-departed flights).
    if (allowProviderFallback && process.env.AERODATABOX_API_KEY) {
      try {
        const providerTimeout = Math.min(Math.floor((effectiveDeadline - Date.now()) * 0.7), 30000);
        const providerResult = await boundedProviderCall(logHub, dir, ts, providerTimeout, effectiveDeadline, {
          bypassDailyBudget: !!options.providerBudgetExempt,
          firstLoad: !!options.providerFirstLoad,
        });
        if (providerResult && providerResult.total > 0) {
          // Overlay the free live feed for active flights only when the provider board is partial.
          return await maybeAugmentWithLiveFeedFallback(providerResult, logHub, dir, ts, effectiveDeadline);
        }
      } catch (e: any) {
        console.error(`Provider (AeroDataBox) primary failed for ${logHub}:`, e.message);
      }
    }
    // Provider unavailable/empty -> FR24 official (active+completed, breaker-gated) + free live feed.
    // disableOfficialSource (officialFallback=0, e.g. cron) keeps official off so background warming
    // never burns FR24 credits; it then degrades to the free live feed. `pacedOnlyGate` is the
    // snapshot taken above, before the provider attempt (see its comment for why).
    const fallback = await tryScheduleRescue(
      logHub, dir, ts, effectiveDeadline, false, !options.disableOfficialSource && !pacedOnlyGate, !!options.providerBudgetExempt
    );
    if (fallback) return fallback;

    // Background refreshes and authorized cron warms stop here instead of falling
    // through to the FR24 web scrape below: it is Cloudflare-challenged from Vercel, so all it could
    // return is the same partial first_page_failed board, which cacheSetGuarded refuses to store
    // over a complete one. That fall-through was ~200 error-level "FR24 Cloudflare challenge"
    // lines/day of pure waste (Sep 2026). On-demand requests keep the legacy path unchanged
    // (including ?scraperFallback=0, which only turns off the paid scraper PROXY, not the scrape).
    if (options.backgroundRefresh || options.providerBudgetExempt) {
      const providerUnavailable = { flights: [], total: 0, totalFetched: 0, pagesScanned: 0, totalPages: 1, cached: false, partial: true, hub: logHub, dir,
        meta: { partialReason: 'provider_unavailable', pagesRequested: 0, pagesSucceeded: 0, pagesFailed: 0, missingPages: [], completeness: 0, elapsedMs: 0, source: 'scraping' as const, scrapeSkipped: true }
      };
      return await maybeAugmentWithLiveFeedFallback(providerUnavailable, logHub, dir, ts, effectiveDeadline);
    }
  }

  // Last resort for ON-DEMAND requests only (background/cron stopped above): the unauthenticated
  // FR24 web scrape (paginated). Cloudflare-challenged from Vercel today, so it mostly yields a
  // partial first_page_failed board that the live-feed overlay below fills in.
  const deadline = effectiveDeadline;
  const dayEnd = ts + 86400;
  const allUAFlights: any[] = [];
  let totalPages = 1;
  let totalFetched = 0;
  let partial = false;
  let pagesScanned = 0;
  const failedPages: number[] = [];
  const rateLimitedPages: number[] = [];
  let consecutiveRateLimitedBatches = 0;
  const BATCH_SIZE = 3;
  const MAX_PAGES = 50;
  const scraperTransports = new Set<string>();
  let scraperRecoveredPages = 0;

  function processPage(sched: any): boolean {
    if (sched?._scrapeTransport) {
      scraperTransports.add(String(sched._scrapeTransport));
      scraperRecoveredPages++;
    }
    if (!sched.data || sched.data.length === 0) return false;
    totalFetched += sched.data.length;
    for (const entry of sched.data) {
      const fl = entry.flight;
      if (!fl) continue;
      if (fl.airline?.code?.iata !== 'UA') continue;
      const schedDep = fl.time?.scheduled?.departure;
      const schedArr = fl.time?.scheduled?.arrival;
      const flightTime = dir === 'departures' ? schedDep : schedArr;
      if (flightTime && flightTime >= dayEnd) return true;
      allUAFlights.push(fl);
    }
    return false;
  }

  const startTime = Date.now();
  const firstPage = await fetchOnePage(logHub, dir, ts, 1, deadline, {
    disableScraperFallback: !allowScraperFallback,
  });
  if (!firstPage || firstPage._rateLimited) {
    const failedResult = { flights: [], total: 0, totalFetched: 0, pagesScanned: 0, totalPages: 1, cached: false, partial: true, hub: logHub, dir,
      meta: { partialReason: 'first_page_failed', pagesRequested: 1, pagesSucceeded: 0, pagesFailed: 1, missingPages: [1], completeness: 0, elapsedMs: Date.now() - startTime, source: 'scraping' as const }
    };
    return await maybeAugmentWithLiveFeedFallback(failedResult, logHub, dir, ts, effectiveDeadline);
  }
  totalPages = firstPage.page?.total || 1;
  pagesScanned = 1;
  const pastDay = processPage(firstPage);

  if (!pastDay && totalPages > 1) {
    const pagesToFetch = Math.min(totalPages, MAX_PAGES);
    let pageNum = 2;

    while (pageNum <= pagesToFetch) {
      if (Date.now() > deadline - 2000) { partial = true; break; }

      const batchEnd = Math.min(pageNum + BATCH_SIZE - 1, pagesToFetch);
      const batchPages: number[] = [];
      for (let p = pageNum; p <= batchEnd; p++) batchPages.push(p);

      const batchResults = await Promise.allSettled(
        batchPages.map(p => fetchOnePage(logHub, dir, ts, p, deadline, {
          disableScraperFallback: !allowScraperFallback,
        }))
      );

      let batchDone = false;
      let hitRateLimit = false;
      for (let i = 0; i < batchResults.length; i++) {
        const result = batchResults[i];
        pagesScanned++;
        if (result.status === 'rejected' || !result.value) {
          failedPages.push(batchPages[i]);
          continue;
        }
        if (result.value._rateLimited) {
          rateLimitedPages.push(batchPages[i]);
          hitRateLimit = true;
          continue;
        }
        const sched = result.value;
        if (!sched.data || sched.data.length === 0) { batchDone = true; break; }
        if (processPage(sched)) { batchDone = true; break; }
      }
      if (hitRateLimit && batchDone) break;
      if (hitRateLimit) {
        consecutiveRateLimitedBatches++;
        const remainingMs = deadline - Date.now();
        const shouldStopForHeavyRateLimit =
          rateLimitedPages.length >= MAX_RATE_LIMITED_PAGES_PER_SCRAPE ||
          consecutiveRateLimitedBatches >= MAX_CONSECUTIVE_RATE_LIMIT_BATCHES ||
          remainingMs < MIN_REMAINING_MS_TO_KEEP_PAGING;
        if (shouldStopForHeavyRateLimit) {
          partial = true;
          break;
        }
        // Allow a single rate-limited batch to settle before continuing.
        await scheduleSleep(2000);
      } else {
        consecutiveRateLimitedBatches = 0;
      }
      if (batchDone) break;

      pageNum = batchEnd + 1;

      if (pageNum <= pagesToFetch && Date.now() < deadline - 2000) {
        await scheduleSleep(BATCH_DELAY);
      }
    }
  }

  if (rateLimitedPages.length > 0) {
    partial = true;
  }

  if (failedPages.length > 0 && rateLimitedPages.length === 0 && Date.now() < deadline - 5000) {
    const cooldown = Math.min(1500, failedPages.length * 150);
    await scheduleSleep(cooldown);
  }

  if (failedPages.length > 0 && rateLimitedPages.length === 0 && Date.now() < deadline - 3000) {
    const RETRY_BATCH = 2;
    const RETRY_DELAY = 800;
    const stillFailed: number[] = [];

    for (let i = 0; i < failedPages.length; i += RETRY_BATCH) {
      if (Date.now() > deadline - 2000) {
        stillFailed.push(...failedPages.slice(i));
        break;
      }

      const retryBatch = failedPages.slice(i, i + RETRY_BATCH);
      const retryResults = await Promise.allSettled(
        retryBatch.map(p => fetchOnePage(logHub, dir, ts, p, deadline, {
          disableScraperFallback: !allowScraperFallback,
        }))
      );

      for (let j = 0; j < retryResults.length; j++) {
        const result = retryResults[j];
        if (result.status === 'fulfilled' && result.value && !result.value._rateLimited) {
          processPage(result.value);
        } else {
          stillFailed.push(retryBatch[j]);
        }
      }

      if (i + RETRY_BATCH < failedPages.length && Date.now() < deadline - 2000) {
        await scheduleSleep(RETRY_DELAY);
      }
    }

    failedPages.length = 0;
    failedPages.push(...stillFailed);
    if (stillFailed.length > 0) partial = true;
  } else if (failedPages.length > 0) {
    partial = true;
  }

  const allFailedPages = [...failedPages, ...rateLimitedPages];
  const elapsedMs = Date.now() - startTime;
  const pagesRequested = Math.min(totalPages, MAX_PAGES);
  let partialReason: string | null = null;
  if (partial) {
    if (rateLimitedPages.length > 0) partialReason = 'rate_limited';
    else if (Date.now() > deadline - 2000) partialReason = 'deadline_exceeded';
    else if (failedPages.length > 0) partialReason = 'page_fetch_failed';
    else partialReason = 'unknown';
  }

  const scrapeResult = {
    flights: allUAFlights,
    total: allUAFlights.length,
    totalFetched,
    pagesScanned,
    totalPages,
    cached: false,
    partial,
    hub: logHub,
    dir,
    meta: {
      partialReason,
      pagesRequested,
      pagesSucceeded: pagesScanned - allFailedPages.length,
      pagesFailed: allFailedPages.length,
      missingPages: allFailedPages,
      completeness: pagesRequested > 0 ? Math.round(((pagesScanned - allFailedPages.length) / pagesRequested) * 100) / 100 : 1,
      elapsedMs,
      source: 'scraping' as const,
      scrapeTransport: scraperTransports.size > 0 ? Array.from(scraperTransports).join(',') : 'direct',
      scraperRecoveredPages,
    }
  };

  // An empty-but-200 scrape for a same-day TARGETED United hub is never legitimate: United always
  // has a full day of flights, so a clean HTTP 200 with 0 rows (no 403/429/cf-mitigated) almost
  // always means FR24/Cloudflare returned a soft-blocked empty schedule page to our datacenter IP.
  // Left partial=false it would be cached as a clean, authoritative empty board (1h hot + CDN,
  // durable snapshot). Mark it partial so the empty-board guards apply (60s hot, 30s CDN, never
  // snapshotted) and the live-feed overlay below can fill it. Scoped to allowTargetedOfficialRescue
  // (the 9 hubs, FR24 token present, current day, USER requests only).
  if (scrapeResult.total === 0 && !scrapeResult.partial && allowTargetedOfficialRescue) {
    scrapeResult.partial = true;
    scrapeResult.meta = {
      ...(scrapeResult.meta as any),
      partialReason: 'empty_200_suspected_block',
      completeness: 0,
    };
  }

  return await maybeAugmentWithLiveFeedFallback(scrapeResult, logHub, dir, ts, effectiveDeadline);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // The one deadline every await below is measured against (see FUNCTION_DEADLINE_MS).
  const functionDeadline = Date.now() + FUNCTION_DEADLINE_MS;
  let aggKey: string | null = null;
  let swr = 600;
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const origin = req.headers?.origin || '';
  if (origin && origin !== 'https://theblueboard.co' && !/^http:\/\/localhost(:\d+)?$/.test(origin)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  if (isRateLimited(req)) {
    return res.status(429).json({ error: 'Rate limited — try again shortly' });
  }

  try {
    const { hub: hubParam, dir = 'departures', timestamp } = getQuery(req) as Record<string, string>;
    if (!hubParam || !timestamp) {
      return res.status(400).json({ error: 'Missing required params: hub, timestamp' });
    }
    if (!['departures', 'arrivals'].includes(dir)) {
      return res.status(400).json({ error: 'dir must be departures or arrivals' });
    }
    // Allowlist, not just a shape check: every distinct hub value mints its own cache keys across
    // all four tiers and fires 2 metered provider calls on a miss, so an open airport parameter is
    // an unmetered spend surface (a crawler iterating IATA codes recreates the quota outage).
    const hub = hubParam.toUpperCase();
    if (!UNITED_HUB_SET.has(hub)) {
      return res.status(400).json({ error: 'Invalid hub code' });
    }

    const tsParam = parseInt(timestamp, 10);
    const now = Math.floor(Date.now() / 1000);
    if (isNaN(tsParam) || tsParam < now - 86400 * 7 || tsParam > now + 86400 * 7) {
      return res.status(400).json({ error: 'Invalid timestamp' });
    }
    // Snap to the start of the hub-local day containing the timestamp. Board content only depends
    // on the hub-local DAY (the provider fetch is windowed by hubLocalDate), so this is lossless —
    // and it collapses cache-key cardinality from ~1.2M second-granularity values per hub/dir to
    // ≤15 day keys, closing the second cache-busting spend surface.
    const ts = getStartOfHubDay(hub, 0, new Date(tsParam * 1000));
    const isOld = (now - ts) > 86400;
    // A clean (non-partial) today board is reused for 1h in-memory + at the edge. The flight LIST is
    // stable but its statuses (delays, gates, cancellations) are what people open the board for, and
    // the 6h reuse this replaced left viewed boards 3-6h+ stale (Sep 26 2026). Spend stays bounded:
    // an expired board only refreshes through the paced organic gate (_cost-state.ts), which caps
    // organic units at the daily budget pro-rated through the day, so a busy board costs at most
    // ~4 units/hour and an unviewed board costs nothing beyond the warm cron. Partial boards are
    // unaffected: setAggregateCacheHeader overrides cdnMaxAge to 120s/30s for partial responses.
    const ttl = isOld ? 600000 : 3600000;      // 1h for today's clean board (was 6h)
    const cdnMaxAge = isOld ? 3600 : 3600;     // 1h per-edge for today's clean board (was 6h)
    swr = 600;
    const allowOfficialFallback = !shouldDisableOfficialFallback(req);
    const allowProviderFallback = !shouldDisableProviderFallback(req);
    const allowScraperFallback = !shouldDisableScraperFallback(req);

    // (The legacy single-page `?page=` mode was removed in v1.9.0: no client, cron or script ever
    // sent it, and it was an uncached-per-page scrape surface. A `page` param is now ignored.)
    const currentAggKey = `agg:${hub}:${dir}:${ts}`;
    aggKey = currentAggKey;
    // Limits (src/lib/schedule-day-range.js): whether this day may reach the outside sources at all,
    // decided once, before any serve path below. A day beyond the range is never refreshed and never
    // takes a board's background-refresh turn (shouldEnable…ForBackgroundRefresh): every
    // triggerBackgroundRefresh call below is behind this check.
    const wantsForce = hasForceRefreshParam(req);
    const forceRefresh = wantsForce && isAuthorizedCronRequest(req);
    // Use the existing snapshot-only path, including its background-refresh
    // checks. A signed warm still needs to populate the shared board.
    const stored = !forceRefresh && storedOnly(req, res, 'schedule');
    const fetchDay = !stored && isScheduleFetchDay(hub, ts);

    // Live FAA disruption magnitude for this hub (meta.hubDisruptionMinutes). The frontend feeds
    // it into classifySchedStatus so a GDP hub stops time-inferring false "Departed" rows.
    // NON-BLOCKING: every serve path below — including sub-millisecond cache hits — attaches the
    // synchronously PEEKED cached value; a cold/expired FAA cache kicks a background refresh via
    // waitUntil instead of making the serve await the (up to 5s) FAA fetch. The first request
    // after a cold start reads 0 and the refresh warms the value for subsequent serves.
    // Both kicks are handed to waitUntil, which keeps the invocation alive until they settle, so
    // each is bounded by the request deadline from this side: the FAA lookup clears its timer
    // before reading the body (api/faa.ts fetchDisruptionMap), and a hung read there would
    // otherwise hold every serve on this instance open to the 60-second limit.
    const disruptionRefresh = kickDisruptionRefresh();
    if (disruptionRefresh) {
      enqueueBackgroundTask(withinBudget(disruptionRefresh, budgetWithin(BACKGROUND_KICK_BUDGET_MS, functionDeadline), null));
    }
    // Phase 2: reg-sightings merge, same non-blocking peek+kick contract as the FAA
    // disruption context above — a cold cache means "no merge this serve", never a wait.
    // applySightingsToBoard NEVER mutates its input (cache entries are shared objects);
    // wrapping here covers every 200 path: hot cache, stale, degraded, snapshot, fresh (and the
    // catch path below). v1.12.0: it also carries the seen-airborne override — a "Likely Canceled"
    // row the live feed saw fly this leg is served as departed (src/lib/reg-overlay.js). That is
    // serve-time only: caches and snapshots keep the provider's row, so a later sighting still
    // applies and nothing stale is persisted.
    const sightingsRefresh = kickRegSightingsRefresh();
    if (sightingsRefresh) {
      enqueueBackgroundTask(withinBudget(sightingsRefresh, budgetWithin(BACKGROUND_KICK_BUDGET_MS, functionDeadline), null));
    }
    //
    // v1.11.3: every 200 path also re-asks "has this actual time happened yet?" against the
    // REQUEST clock. Boards are served from snapshots up to ~3h old, so a provider time that was
    // in the future when it was fetched is cleared here until it is not (and a date-shifted
    // earlier leg in a snapshot written before v1.11.3 is dropped). Non-mutating, like the
    // sightings merge: the payload is a shared cache entry.
    // v1.12.1: and one physical flight is one row — snapshots written before the same-tail dedupe
    // (src/lib/board-dedupe.js) still carry the re-timed copies and "Approaching" ghosts.
    const withDisruption = (payload: any) => {
      // Serve paths set their own cache lifetimes before calling this finalizer.
      if (stored) res.setHeader('Cache-Control', 'private, no-store');
      const board = dedupeServedBoard(
        sanitizeServedBoard(payload, Math.floor(Date.now() / 1000)),
        dir as 'departures' | 'arrivals',
      );
      return {
        ...applySightingsToBoard(board, peekRegSightings(), Date.now(), { dir: dir as 'departures' | 'arrivals' }),
        meta: {
          ...(board?.meta || {}),
          hubDisruptionMinutes: peekHubDisruptionMinutes(hub),
          regSightingsAt: peekRegSightingsLoadedAt() || undefined,
        },
      };
    };

    // Authorized cron warms bypass every serve-from-cache path below: a complete snapshot would
    // otherwise satisfy the warm request, report "ok", and never be refetched — freezing the board
    // for the rest of the day while it self-reports completeness 1.0.
    const cached = forceRefresh ? null : cacheGet(currentAggKey);
    const hasImmediateScheduleRecovery =
      (allowScraperFallback && hasConfiguredFr24ScraperTransport()) ||
      (allowProviderFallback && !!process.env.AERODATABOX_API_KEY) ||
      isHotCacheRecoveryDay(hub, ts);
    const cachedIsPartial = cached?.data?.partial === true;
    const shouldBypassEmptyPartialCache = cachedIsPartial && Number(cached?.data?.total || 0) === 0 && hasImmediateScheduleRecovery;
    // A NONEMPTY cached partial (e.g. the ~35% live-feed fallback) must not outrank a complete board.
    // When the hot cache holds a partial but a complete last-known board is available in memory, fall
    // through so the cascade below serves that complete board (honestly flagged via
    // buildDegradedResponse) instead of the partial. This stops the busy-hub flap between the full
    // board and a 74-flight partial, and prefers the complete AeroDataBox snapshot over the live-feed
    // fallback while the FR24 official rescue is credit-dead. We only bypass when a complete board
    // actually exists, so a usable partial is never discarded for a fresh (metered) fetch with
    // nothing better to serve. (Audit: partial-outranks-complete flap; fix #5.)
    const shouldBypassPartialForComplete = !!cached && cachedIsPartial && Number(cached?.data?.total || 0) > 0 &&
      !!(getLastComplete(currentAggKey) || getLastCompleteByHubDir(hub, dir, ts));
    if (cached && !shouldBypassEmptyPartialCache && !shouldBypassPartialForComplete) {
      // F037/F026: the hot-cache serve path used to return cached.data verbatim with zero staleness
      // signal — a board could sit here for up to 6h (COMPLETE_CACHE_MAX_AGE) with no dataAge and no
      // generatedAt. Stamp both from this cache entry's own timestamp (cached.time), falling back to
      // it only when the board itself carries no generatedAt yet (e.g. a snapshot loaded before this
      // field existed). Server-side only — CDN TTL policy (setAggregateCacheHeader) is unchanged.
      const dataAge = Math.max(0, Math.round((Date.now() - cached.time) / 1000));
      const generatedAt = Number(cached.data?.meta?.generatedAt) || Math.floor(cached.time / 1000);
      setAggregateCacheHeader(res, cached.data, cdnMaxAge, swr, wantsForce);
      return res.status(200).json(withDisruption({
        ...cached.data,
        cached: true,
        meta: { ...(cached.data?.meta || {}), dataAge, generatedAt },
      }));
    }

    const stale = forceRefresh ? null : cacheGetStale(currentAggKey);
    if (stale && !stale.data.partial) {
      // Skip the refresh for a fresh + complete board: there is nothing to refresh and the refresh
      // can only degrade it to a partial. (Audit: busy-hub board flapping.)
      if (fetchDay && !isFreshComplete(stale)) {
        triggerBackgroundRefresh(hub, dir, ts, currentAggKey, ttl, functionDeadline, {
          allowTargetedOfficialRescue: false,
          // F036: background refresh of the paid official API is age+cooldown gated, same shape as
          // the provider gate below — never enabled just because the on-demand param allows it.
          disableOfficialSource: pendingAggs.has(currentAggKey) || !shouldEnableOfficialForBackgroundRefresh(
            currentAggKey, Date.now() - stale.time, allowOfficialFallback
          ),
          disableProviderFallback: pendingAggs.has(currentAggKey) || !shouldEnableProviderForBackgroundRefresh(
            currentAggKey, Date.now() - stale.time, allowProviderFallback
          ),
          disableScraperFallback: true,
        });
      }
      // F037/F026: same dataAge/generatedAt stamp as the hot-cache-hit path above.
      const staleDataAge = Math.max(0, Math.round((Date.now() - stale.time) / 1000));
      const staleGeneratedAt = Number(stale.data?.meta?.generatedAt) || Math.floor(stale.time / 1000);
      res.setHeader('Cache-Control', `s-maxage=60, stale-while-revalidate=${swr}`);
      return res.status(200).json(withDisruption({
        ...stale.data,
        cached: true,
        stale: !isFreshComplete(stale),
        meta: { ...(stale.data?.meta || {}), dataAge: staleDataAge, generatedAt: staleGeneratedAt },
      }));
    }

    const exactLastComplete = forceRefresh ? null : getLastComplete(currentAggKey);
    const fallbackComplete = forceRefresh ? null : (exactLastComplete || getLastCompleteByHubDir(hub, dir, ts));
    if (fallbackComplete) {
      // Skip the refresh for a fresh + complete last-known board: refreshing it can only replace the
      // full board with a partial. Only refresh once it is genuinely old. (Audit: board flapping.)
      if (fetchDay && !isFreshComplete(fallbackComplete)) {
        triggerBackgroundRefresh(hub, dir, ts, currentAggKey, ttl, functionDeadline, {
          allowTargetedOfficialRescue: false,
          // F036: same age+cooldown gate as above — no bare allowOfficialFallback passthrough.
          disableOfficialSource: pendingAggs.has(currentAggKey) || !shouldEnableOfficialForBackgroundRefresh(
            currentAggKey, Date.now() - fallbackComplete.time, allowOfficialFallback
          ),
          disableProviderFallback: pendingAggs.has(currentAggKey) || !shouldEnableProviderForBackgroundRefresh(
            currentAggKey, Date.now() - fallbackComplete.time, allowProviderFallback
          ),
          disableScraperFallback: true,
        });
      }
      res.setHeader('Cache-Control', `s-maxage=60, stale-while-revalidate=${swr}`);
      return res.status(200).json(withDisruption(buildDegradedResponse(fallbackComplete, exactLastComplete ? 'exact' : 'hub_dir')));
    }

    let partialPersistentFallback: Awaited<ReturnType<typeof getPersistentFallback>> | null = null;
    let snapshotReadTimedOut = false;
    const persistentFallback = forceRefresh ? null : await getPersistentFallback(
      currentAggKey, budgetWithin(SNAPSHOT_READ_BUDGET_MS, functionDeadline),
      () => { snapshotReadTimedOut = true; },
    );
    if (persistentFallback) {
      const canAttemptRecoveryNow = persistentFallback.fallbackScope === 'persistent_partial' && hasImmediateScheduleRecovery;
      if (canAttemptRecoveryNow) {
        partialPersistentFallback = persistentFallback;
      } else {
        // Skip the refresh for a fresh + complete persisted snapshot: it is already the best board and
        // a refresh can only degrade it. A partial snapshot (or an old one) still refreshes so the
        // frozen-board recovery path is preserved. (Audit: board flapping.)
        if (fetchDay && !isFreshComplete(persistentFallback)) {
          // F036: same age+cooldown gate as above, computed once so it also governs the targeted
          // rescue flag below — no path may bypass it.
          const officialBackgroundRefreshAllowed = !pendingAggs.has(currentAggKey) && shouldEnableOfficialForBackgroundRefresh(
            currentAggKey, Date.now() - persistentFallback.time, allowOfficialFallback
          );
          triggerBackgroundRefresh(hub, dir, ts, currentAggKey, ttl, functionDeadline, {
            allowTargetedOfficialRescue: officialBackgroundRefreshAllowed && persistentFallback.fallbackScope === 'persistent_partial',
            disableOfficialSource: !officialBackgroundRefreshAllowed,
            disableProviderFallback: pendingAggs.has(currentAggKey) || !shouldEnableProviderForBackgroundRefresh(
              currentAggKey, Date.now() - persistentFallback.time, allowProviderFallback
            ),
            disableScraperFallback: true,
          });
        }
        res.setHeader('Cache-Control', `s-maxage=60, stale-while-revalidate=${swr}`);
        return res.status(200).json(withDisruption(buildDegradedResponse(persistentFallback, persistentFallback.fallbackScope)));
      }
    }

    // The read ran out of time, so it is not known whether a better copy is stored. A slow database
    // must not cost money: a copy already in memory is served rather than fetching from the metered
    // sources. Every complete copy was served above, so what can be in hand here is the hot cache's
    // own entry, a partial; an empty one is not a board (the existing rule above) and the fetch
    // proceeds as before, as it does when nothing at all is in hand. The background refresh it kicks
    // runs with both metered sources off; the next request reads the snapshot again.
    if (snapshotReadTimedOut && !persistentFallback && stale && Number(stale.data?.total || 0) > 0) {
      console.warn(`Schedule snapshot read timed out for ${currentAggKey}; serving the in-memory copy instead of fetching`);
      if (fetchDay && !pendingAggs.has(currentAggKey)) {
        triggerBackgroundRefresh(hub, dir, ts, currentAggKey, ttl, functionDeadline, {
          allowTargetedOfficialRescue: false,
          disableOfficialSource: true,
          disableProviderFallback: true,
          disableScraperFallback: true,
        });
      }
      const inHandDataAge = Math.max(0, Math.round((Date.now() - stale.time) / 1000));
      const inHandGeneratedAt = Number(stale.data?.meta?.generatedAt) || Math.floor(stale.time / 1000);
      res.setHeader('Cache-Control', `s-maxage=60, stale-while-revalidate=${swr}`);
      return res.status(200).json(withDisruption({
        ...stale.data,
        cached: true,
        stale: !isFreshComplete(stale),
        meta: { ...(stale.data?.meta || {}), dataAge: inHandDataAge, generatedAt: inHandGeneratedAt },
      }));
    }

    // A force warm must run its own fetch: the in-flight refresh it would join is often
    // provider-disabled (a user-triggered background refresh below the age gate), which would
    // silently swallow the cron's refetch for this hour. Concurrent user requests still
    // piggyback on the forced fetch via the pendingAggs entry it registers below.
    if (!forceRefresh && pendingAggs.has(currentAggKey)) {
      // The fetch being joined may have been started by another request, against that request's
      // deadline. Wait only to this one's, leaving room for a fetch of its own; past that, this
      // request falls through to the fetch below exactly as it does when the join yields nothing.
      const joinBudget = budgetWithin(
        FUNCTION_DEADLINE_MS,
        functionDeadline - POST_FETCH_RESERVE_MS - MIN_REMAINING_MS_TO_KEEP_PAGING,
      );
      const result = await withinBudget(pendingAggs.get(currentAggKey)!, joinBudget, undefined);
      if (result) {
        setAggregateCacheHeader(res, result, cdnMaxAge, swr, wantsForce);
        return res.status(200).json(withDisruption({ ...result, cached: true }));
      }
    }

    // Limits: only days -2 through +2 from the hub's today (yesterday, today and tomorrow, the days
    // the site asks for, plus one more each side for a device clock wrong by up to a day, with a
    // 70-minute clock grace at the outer edges; see src/lib/schedule-day-range.js) go on to the
    // outside sources below. Any other day is answered from stored copies only: the partial
    // snapshot held back above for a fetch, or else an empty "not loaded yet" board
    // (meta.providerDeferred, as the page already shows for a held-back fetch) with the short CDN
    // life of any empty partial board. Nothing is cached or written.
    if (!fetchDay) {
      if (partialPersistentFallback) {
        res.setHeader('Cache-Control', `s-maxage=60, stale-while-revalidate=${swr}`);
        return res.status(200).json(withDisruption(buildDegradedResponse(partialPersistentFallback, 'persistent_partial')));
      }
      const notStored = {
        flights: [], total: 0, totalFetched: 0, pagesScanned: 0, totalPages: 0, cached: false, partial: true, hub, dir,
        meta: { partialReason: 'not_stored', providerDeferred: true, completeness: 0 },
      };
      setAggregateCacheHeader(res, notStored, cdnMaxAge, swr, wantsForce);
      return res.status(200).json(withDisruption(notStored));
    }

    // Every path above serves a complete copy when one exists, so a request that gets here has
    // none. For the three days the dashboard offers (yesterday/today/tomorrow), the provider may
    // run a little ahead of the paced line instead of serving an empty board — the new tomorrow
    // board after a hub's local midnight is the everyday case (isAdbFirstLoadGated). Any other day
    // stays fully paced, so the ±7-day timestamp range cannot be walked to drain the headroom.
    // Not after a snapshot read that ran out of time: then a complete copy may well be stored and
    // simply not read in time, so this is not known to be a first load, and the fetch stays on the
    // paced line like any other refresh.
    const dayOffset = Math.round((ts - getStartOfHubDay(hub, 0)) / 86400);
    const providerFirstLoad = !forceRefresh && !snapshotReadTimedOut && dayOffset >= -1 && dayOffset <= 1;
    // An empty board because the budget held the provider back is "not loaded yet", not "the
    // provider failed": meta.providerDeferred lets the page say so (src/lib/schedule-load.js).
    // Read after the fetch, which hydrated the cross-instance spend counter.
    const markIfDeferred = (board: any) => {
      const heldBack = !forceRefresh && allowProviderFallback && !!process.env.AERODATABOX_API_KEY &&
        Number(board?.total || 0) === 0 &&
        (providerFirstLoad ? isAdbFirstLoadGated() : isAdbOrganicRefreshGated());
      return heldBack ? { ...board, meta: { ...(board?.meta || {}), providerDeferred: true } } : board;
    };

    // The fetch stops POST_FETCH_RESERVE_MS before the function deadline: the snapshot write and
    // a second snapshot read still fit after it.
    const aggPromise = fetchAllPages(hub, dir, ts, undefined, functionDeadline - POST_FETCH_RESERVE_MS, {
      allowTargetedOfficialRescue: allowOfficialFallback,
      disableOfficialSource: !allowOfficialFallback,
      disableProviderFallback: !allowProviderFallback,
      disableScraperFallback: !allowScraperFallback,
      providerBudgetExempt: forceRefresh,
      providerFirstLoad,
    }).then(async result => {
      // F037/F026: same build-time generatedAt stamp as triggerBackgroundRefresh's callback.
      result.meta = { ...(result.meta || {}), generatedAt: Math.floor(Date.now() / 1000) };
      cacheSetGuarded(currentAggKey, result, result.partial ? 60000 : ttl);
      saveComplete(currentAggKey, result);
      await saveScheduleSnapshot({
        cacheKey: currentAggKey, hub, dir, ts, data: result,
        timeoutMs: budgetWithin(SNAPSHOT_WRITE_BUDGET_MS, functionDeadline),
      });
      return result;
    });

    pendingAggs.set(currentAggKey, aggPromise);
    try {
      const result = await aggPromise;
      if (result.partial) {
        const exactLc = getLastComplete(currentAggKey);
        const lc = exactLc || getLastCompleteByHubDir(hub, dir, ts);
        if (lc) {
          res.setHeader('Cache-Control', `s-maxage=60, stale-while-revalidate=${swr}`);
          return res.status(200).json(withDisruption(buildDegradedResponse(lc, exactLc ? 'exact' : 'hub_dir')));
        }

        const persistentResult = await getPersistentFallback(
          currentAggKey, budgetWithin(SNAPSHOT_READ_BUDGET_MS, functionDeadline),
        );
        if (persistentResult && persistentResult.fallbackScope === 'persistent') {
          res.setHeader('Cache-Control', `s-maxage=60, stale-while-revalidate=${swr}`);
          return res.status(200).json(withDisruption(buildDegradedResponse(persistentResult, 'persistent')));
        }
        // Only prefer the stale persisted partial snapshot when it genuinely outranks the board we
        // just built. The fresh board may be an official+live-feed merge (richer, higher completeness
        // after Change 1) that should be served NOW instead of the older live-feed-only snapshot.
        // Reuses the exact ranking the snapshot writer uses, so serve-path and persist-path agree.
        if (partialPersistentFallback && !isSnapshotCandidateBetter(result, partialPersistentFallback.data)) {
          res.setHeader('Cache-Control', `s-maxage=60, stale-while-revalidate=${swr}`);
          return res.status(200).json(withDisruption(buildDegradedResponse(partialPersistentFallback, 'persistent_partial')));
        }
      }
      // The cron's force URL is its own CDN object (forceRefresh=1 is part of the query string).
      // Never let it pin: a CDN HIT on the warm URL would silently skip the refresh next cycle.
      // (The partial branches above set s-maxage=60, which expires long before the next warm.)
      setAggregateCacheHeader(res, result, cdnMaxAge, swr, wantsForce);
      return res.status(200).json(withDisruption(markIfDeferred(result)));
    } finally {
      // Compare-and-delete (see triggerBackgroundRefresh): never evict an entry that a
      // concurrent forced warm registered over this one.
      if (pendingAggs.get(currentAggKey) === aggPromise) pendingAggs.delete(currentAggKey);
    }
  } catch (e) {
    console.error('Schedule API error:', e);
    if (aggKey) {
      const persistentFallback = await getPersistentFallback(
        aggKey, budgetWithin(SNAPSHOT_READ_BUDGET_MS, functionDeadline),
      );
      if (persistentFallback) {
        // Error-path serve: still attach the disruption context — peeked synchronously (cached
        // value or 0, never fetches, never throws), same non-blocking contract as the main path.
        const keyMatch = /^agg:([A-Z]{3,4}):(departures|arrivals):/.exec(aggKey);
        const hubFromKey = keyMatch?.[1] || '';
        const hubDisruptionMinutes = hubFromKey ? peekHubDisruptionMinutes(hubFromKey) : 0;
        const degraded = dedupeServedBoard(
          sanitizeServedBoard(
            buildDegradedResponse(persistentFallback, persistentFallback.fallbackScope),
            Math.floor(Date.now() / 1000),
          ),
          (keyMatch?.[2] || 'departures') as 'departures' | 'arrivals',
        );
        // Same sightings overlay as every other 200 (peek is synchronous and never throws), so the
        // error path cannot serve a seen-flying flight as Likely Canceled.
        const overlaid = applySightingsToBoard(degraded, peekRegSightings(), Date.now(), {
          dir: keyMatch?.[2] as 'departures' | 'arrivals' | undefined,
        });
        res.setHeader('Cache-Control', `s-maxage=60, stale-while-revalidate=${swr}`);
        return res.status(200).json({ ...overlaid, meta: { ...degraded.meta, hubDisruptionMinutes } });
      }
    }
    return res.status(502).json({ error: 'Upstream service unavailable' });
  }
}
