// Global cost-guard state shared across serverless instances via Supabase.
//
// Currently tracks the FR24 official-API quota block (402 "credit limit reached"). Once ANY lambda
// hits the credit ceiling, every other lambda should also stop calling the paid official API until
// the block expires. Without a shared store, each cold instance independently re-discovers the 402,
// so real spend scales with instance fan-out (N x the intended per-instance 30-min block).
// (Audit P1/HIGH: per-lambda cost guards do not bound global spend under Vercel fan-out.)
//
// Design: the schedule hot path makes SYNC guard checks, so we mirror the global block into an
// in-memory value rather than awaiting Supabase per request. The async handler calls
// hydrateQuotaBlock() (internally rate-limited to one read per HYDRATE_TTL_MS) before its
// official-fallback decisions, and persistQuotaBlock() write-through fires when a 402 is hit.
// Every Supabase interaction is fully guarded: any failure (unavailable, migration not applied, or
// a test that mocks away the client) degrades to in-memory-only — behaviour is never worse than the
// prior per-instance guard.

import { waitUntil } from '@vercel/functions';
import { getSupabaseAdmin } from './_schedule-snapshots.js';
import { boundedQuery } from './_bounded.js';
import { FEATURE_SPEND_RPC, FEATURE_SPEND_TABLE, isMissingSpendSchema } from './_feature-spend.js';
import { nextUtcDayStart, parseDailyCallCap, parseLimitMode } from '../src/lib/flight-lookup-checks.js';
import { FR24_LOOKUPS_PAUSED } from '../src/lib/fr24-lookup.js';

const COST_KEY = 'official_quota_block';
const HYDRATE_TTL_MS = 10_000;

// Time limits for every Supabase call in this file (api/_bounded.ts). The reads sit in front of a
// paid fallback (hydrateQuotaBlock) or a provider call (hydrateAdbSpend), so they are short: a read
// that runs out of time keeps the in-memory value, exactly as a failed read always has. The writes
// run in waitUntil and only need to finish well inside the calling function's limit.
export const COST_STATE_READ_TIMEOUT_MS = 1500;
const COST_STATE_WRITE_TIMEOUT_MS = 3000;

let mirroredBlockedUntil = 0; // global block (epoch ms) as last read from / written to Supabase
let lastHydratedAt = 0;
let quotaRead: Promise<number> | null = null;

/** The latest global quota block (epoch ms) known to this instance. Sync; safe in the hot path. */
export function getMirroredQuotaBlockedUntil(): number {
  return mirroredBlockedUntil;
}

/** Clear the in-memory mirror. Used by schedule.ts's resetFallbackBreaker() so module state does
 *  not leak across tests (production never calls it). */
export function resetMirroredQuotaBlock(): void {
  mirroredBlockedUntil = 0;
  lastHydratedAt = 0;
  quotaRead = null;
}

/**
 * Pull the latest global quota block from Supabase into the in-memory mirror, at most once per
 * HYDRATE_TTL_MS. Returns the (possibly updated) mirrored value. Never throws; on any failure it
 * returns the current in-memory value so callers degrade to per-instance behaviour.
 */
export async function hydrateQuotaBlock(timeoutMs = COST_STATE_READ_TIMEOUT_MS): Promise<number> {
  // The TTL dates a read, not a result. Concurrent callers must wait for
  // the same block decision before any of them spends credits.
  if (quotaRead) return quotaRead;
  const now = Date.now();
  if (now - lastHydratedAt < HYDRATE_TTL_MS) return mirroredBlockedUntil;
  lastHydratedAt = now;
  const pending = readQuotaBlock(now + timeoutMs);
  quotaRead = pending;
  try {
    return await pending;
  } finally {
    if (quotaRead === pending) quotaRead = null;
  }
}

async function readQuotaBlock(deadline: number): Promise<number> {
  try {
    const supabase = typeof getSupabaseAdmin === 'function' ? await getSupabaseAdmin() : null;
    if (!supabase) return mirroredBlockedUntil;

    const { data, error } = await boundedQuery<any>(
      supabase
        .from('schedule_cost_state')
        .select('blocked_until')
        .eq('key', COST_KEY)
        .limit(1)
        .retry(false),
      deadline - Date.now(),
    );
    if (error) {
      console.error('cost-state read failed:', error.message);
      return mirroredBlockedUntil;
    }
    const row = (data as Array<{ blocked_until: string | null }> | null)?.[0];
    const until = row?.blocked_until ? Date.parse(row.blocked_until) : 0;
    if (Number.isFinite(until)) mirroredBlockedUntil = Math.max(mirroredBlockedUntil, until);
    return mirroredBlockedUntil;
  } catch (error: any) {
    console.error('cost-state read threw:', error?.message || error);
    return mirroredBlockedUntil;
  }
}

// ── AeroDataBox daily unit budget ──
//
// The schedule provider is METERED (RapidAPI bills per call: 1 board = 2 FIDS calls = 4 units).
// The per-IP rate limiter is in-memory per lambda instance, so it cannot bound global spend under
// fan-out — one IP at the allowed rate can drain a monthly tier in hours. This counter is the
// cross-instance hard stop: once the day's units cross the budget, fetchViaAeroDataBox refuses to
// call upstream until the next UTC day. Persistence uses the increment_adb_units RPC
// (sql/009_provider_spend.sql); like the quota block above, every Supabase failure degrades to
// in-memory per-instance accounting — never worse than no guard at all.

const ADB_HYDRATE_TTL_MS = 10_000;

let adbDay = '';            // UTC day (YYYY-MM-DD) the counter applies to
let adbUnits = 0;           // units spent today, as best known by this instance
let lastAdbHydratedAt = 0;

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

// Schema-missing must be loudly distinguishable from a transient Supabase blip: with sql/009
// unapplied, the cross-instance ceiling silently doesn't exist (per-instance only) while
// everything else looks healthy — the same invisible-drift failure mode as the migration-006
// incident. PGRST202 = missing RPC; 42P01 = missing table.
let warnedAdbSchemaMissing = false;
function logAdbPersistError(op: string, error: { code?: string; message?: string }): void {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  if (code === 'PGRST202' || code === '42P01' || /increment_adb_units.*not.*found|schedule_provider_spend.*does not exist/i.test(message)) {
    if (!warnedAdbSchemaMissing) {
      warnedAdbSchemaMissing = true;
      console.error(
        'sql/009_provider_spend.sql is NOT applied — the AeroDataBox budget is per-instance only (no cross-instance ceiling). Apply it via the Supabase SQL editor.'
      );
    }
    return;
  }
  console.error(`adb-spend ${op} failed:`, message);
}

function rollAdbDay(): void {
  const today = utcToday();
  if (adbDay !== today) {
    adbDay = today;
    adbUnits = 0;
  }
}

export function getAdbUnitsToday(): number {
  rollAdbDay();
  return adbUnits;
}

export function getAdbDailyUnitBudget(): number {
  // An explicit 0 is a kill switch (operator says: stop all metered spend NOW) and must be
  // honoured — substituting the default would fail open with real money. Garbage (negative,
  // NaN) falls back to the default.
  const configured = Number(process.env.AERODATABOX_DAILY_UNIT_BUDGET);
  return Number.isFinite(configured) && configured >= 0 ? configured : 400;
}

/** True once today's known spend has reached the daily budget. Sync; safe in the hot path. */
export function isAdbBudgetExhausted(): boolean {
  return getAdbUnitsToday() >= getAdbDailyUnitBudget();
}

// ── Pacing the organic share of that budget across the UTC day ──
//
// The budget resets at UTC midnight, which is 7 PM CDT — the middle of the US evening. A flat
// first-come-first-served gate therefore hands the whole day's pool to whoever asks first: US
// evening traffic plus the overnight warm crons (~768 units/day, recorded against the organic pool
// even though the cron path bypasses this gate) drain it by ~18:00 UTC, leaving ZERO organic units
// for 18:00–24:00 UTC — 1 PM to 7 PM CDT, the exact hours delay drama peaks. Observed Aug 4 2026:
// 732/700 units spent by 21:00 UTC with boards frozen at warm-ring cadence since "1:02 PM CDT
// (3h old)".
//
// Linear pacing gives each moment of the UTC day only its pro-rated slice, so organic refreshes
// trickle all day instead of binging early and starving the peak. The 1h head start means the pool
// is never at literally zero right after rollover (~budget/24 is available immediately), which
// keeps the first evening hour usable. The TOTAL daily ceiling is unchanged — at 23:00 UTC the
// allowance is the full budget — and cron warms are unaffected (they take the bypassDailyBudget
// path with its own 3x absolute ceiling).

/** Units the organic path is allowed to have spent by `nowMs` within the current UTC day. */
export function getAdbPacedAllowance(nowMs = Date.now()): number {
  const budget = getAdbDailyUnitBudget();
  if (budget <= 0) return 0;
  const DAY_MS = 86_400_000;
  const HEAD_START_MS = 3_600_000;
  // Modulo twice so a negative epoch (pre-1970 clock skew) still lands inside the day.
  const msIntoDay = ((nowMs % DAY_MS) + DAY_MS) % DAY_MS;
  // Floor at 1 for any non-zero budget. floor(budget × 1h/24h) is 0 for every budget under 24, so a
  // small-but-deliberate budget (say 12 units/day) would be gated to a complete standstill right
  // after rollover — the opposite of the "never literally zero" promise above, and a silent full
  // stop for exactly the operators who tuned the knob down on purpose. Only an explicit budget of 0
  // — the kill switch, already returned above — is allowed to hand out nothing.
  return Math.max(1, Math.min(budget, Math.floor((budget * (msIntoDay + HEAD_START_MS)) / DAY_MS)));
}

/**
 * True when AERODATABOX_BUDGET_PACING is explicitly switched off, restoring the flat
 * first-come-first-served gate. Trimmed + lowercased and accepting the same off-words as the rest
 * of the codebase (see _official-fr24.ts), so a value pasted with stray whitespace or written as
 * 'false' still does what the operator plainly meant.
 */
export function isAdbBudgetPacingDisabled(): boolean {
  const setting = String(process.env.AERODATABOX_BUDGET_PACING ?? '').trim().toLowerCase();
  return setting === '0' || setting === 'off' || setting === 'false' || setting === 'no';
}

// The half-hourly warm cron BYPASSES the organic gate but still records its units against this same
// counter (~768/day at the default stride: 192 boards x 4 units). So the pool the organic path is
// paced against is really "budget minus whatever the cron already booked" — and at the code default
// of 400 that leaves ~16 units for the entire day. The boards do not break; they just quietly stop
// refreshing outside the cron's ~3h ring, which reads as "the data is old" rather than "the budget
// is misconfigured". Prod runs 1400 for exactly this reason. One warn per instance per UTC day: this
// is a config mistake that will not fix itself, and a per-call warn would drown the gate's own
// (already hourly-throttled) log line.
const ADB_CRON_UNITS_PER_DAY = 768;
const ADB_MIN_WORKABLE_BUDGET = 850;
let warnedStarvedBudgetDay = '';
function warnIfBudgetStarvesOrganic(budget: number): void {
  if (budget <= 0 || budget > ADB_MIN_WORKABLE_BUDGET) return;
  const today = utcToday();
  if (warnedStarvedBudgetDay === today) return;
  warnedStarvedBudgetDay = today;
  console.warn(
    `AERODATABOX_DAILY_UNIT_BUDGET=${budget} cannot fund the warm cron AND organic refreshes: the ` +
    `half-hourly warm cron alone consumes ~${ADB_CRON_UNITS_PER_DAY} units/day of this shared budget, so ` +
    `organic refreshes will be starved from the start of the day. Raise it (production runs 1400).`
  );
}

/**
 * True when the ORGANIC path should stop calling the provider right now — either the absolute
 * daily budget is gone or today's spend has run ahead of its paced allowance. Sync; hot-path safe.
 */
export function isAdbOrganicRefreshGated(nowMs = Date.now()): boolean {
  const budget = getAdbDailyUnitBudget();
  warnIfBudgetStarvesOrganic(budget);
  // The explicit-0 kill switch is absolute and must never be softened by pacing arithmetic.
  if (budget === 0) return true;
  // Escape hatch: AERODATABOX_BUDGET_PACING off restores the flat first-come-first-served gate
  // (e.g. during a one-off backfill where front-loading the day is actually what you want).
  if (isAdbBudgetPacingDisabled()) return isAdbBudgetExhausted();
  return getAdbUnitsToday() >= getAdbPacedAllowance(nowMs);
}

// ── First loads get a small head start on the paced line ──
//
// Pacing exists so REFRESHES of boards people already have cannot binge the day's pool early. It
// was also holding back FIRST loads — a board with no complete copy anywhere — and those have
// nothing to fall back on: the FR24 web scrape is Cloudflare-challenged from Vercel, so the viewer
// got an empty "Couldn't load" board. That happened nightly: the warm ring reaches each hub's new
// TOMORROW board up to ~9h after the hub's local midnight, and the US evening is when the paced
// allowance is smallest (the UTC day starts at 7 PM CDT). Seen live Oct 4 2026 05:20Z: 372 of
// 1,400 units spent, paced line 370, ORD and IAH tomorrow boards empty.
//
// A first load may run ahead of the paced line by the headroom (10% of the budget: 140 units = 35
// boards in prod). It is measured on the same cross-instance counter, so it bounds GLOBAL spend;
// the absolute budget and the explicit-0 kill switch still hold; and pacing catches up later in
// the day, so the daily TOTAL is unchanged.
const ADB_FIRST_LOAD_HEADROOM_FRACTION = 0.1;

export function getAdbFirstLoadHeadroom(): number {
  return Math.ceil(getAdbDailyUnitBudget() * ADB_FIRST_LOAD_HEADROOM_FRACTION);
}

/** isAdbOrganicRefreshGated for a board with no complete copy anywhere. Sync; hot-path safe. */
export function isAdbFirstLoadGated(nowMs = Date.now()): boolean {
  const budget = getAdbDailyUnitBudget();
  if (budget === 0) return true;
  if (isAdbBudgetExhausted()) return true;
  if (isAdbBudgetPacingDisabled()) return false;
  return getAdbUnitsToday() >= Math.min(budget, getAdbPacedAllowance(nowMs) + getAdbFirstLoadHeadroom());
}

/**
 * Record provider spend: bump the in-memory counter immediately, then write-through via the
 * atomic increment RPC and adopt the returned cross-instance total. Callers may ignore the
 * promise (fire-and-forget); never throws.
 */
export async function recordAdbUnits(units: number): Promise<void> {
  const n = Number(units);
  if (!Number.isFinite(n) || n <= 0) return;
  rollAdbDay();
  adbUnits += n;
  const issuedForDay = adbDay;

  try {
    const supabase = typeof getSupabaseAdmin === 'function' ? await getSupabaseAdmin() : null;
    if (!supabase || typeof supabase.rpc !== 'function') return;

    const { data, error } = await boundedQuery<any>(
      supabase.rpc('increment_adb_units', { p_day: issuedForDay, p_units: n }),
      COST_STATE_WRITE_TIMEOUT_MS,
    );
    if (error) {
      logAdbPersistError('increment', error);
      return;
    }
    const total = Number(data);
    rollAdbDay();
    // Only adopt the returned total if UTC midnight did not pass mid-flight — it is the running
    // total for the day the RPC was issued for, and adopting yesterday's total into a fresh day
    // would falsely block the provider until the next reset.
    if (Number.isFinite(total) && adbDay === issuedForDay) adbUnits = Math.max(adbUnits, total);
  } catch (error: any) {
    console.error('adb-spend increment threw:', error?.message || error);
  }
}

/**
 * Pull today's cross-instance spend into the in-memory counter, at most once per
 * ADB_HYDRATE_TTL_MS. Never throws; on any failure the in-memory value stands.
 */
export async function hydrateAdbSpend(): Promise<number> {
  rollAdbDay();
  const now = Date.now();
  if (now - lastAdbHydratedAt < ADB_HYDRATE_TTL_MS) return adbUnits;
  lastAdbHydratedAt = now;
  const issuedForDay = adbDay;

  try {
    const supabase = typeof getSupabaseAdmin === 'function' ? await getSupabaseAdmin() : null;
    if (!supabase || typeof supabase.from !== 'function') return adbUnits;

    const { data, error } = await boundedQuery<any>(
      supabase
        .from('schedule_provider_spend')
        .select('units')
        .eq('day', issuedForDay)
        .limit(1),
      COST_STATE_READ_TIMEOUT_MS,
    );
    if (error) {
      logAdbPersistError('read', error);
      return adbUnits;
    }
    const units = Number((data as Array<{ units: number }> | null)?.[0]?.units);
    rollAdbDay();
    // Same mid-flight day-rollover guard as recordAdbUnits: never adopt yesterday's total into a
    // fresh day.
    if (Number.isFinite(units) && adbDay === issuedForDay) adbUnits = Math.max(adbUnits, units);
    return adbUnits;
  } catch (error: any) {
    console.error('adb-spend read threw:', error?.message || error);
    return adbUnits;
  }
}

// ── Official FR24 API daily call ceiling (proactive, per-instance) ──
//
// The paid FR24 Official API (schedule.ts's fetchViaOfficialAPI) is bounded only REACTIVELY today:
// the cross-instance 402 "credit limit reached" block (persistQuotaBlock/getMirroredQuotaBlockedUntil)
// and an in-memory 15-min sliding-window circuit breaker (MAX_FALLBACKS_PER_WINDOW). Neither is an
// ABSOLUTE daily ceiling — the 15-min window resets, so a low-and-slow attacker forcing scrape
// outages on the public /api/schedule endpoint can keep the paid official API firing all day, each
// 402 block expiring after 30m and spend resuming, up to the account credit limit. This counter is a
// PROACTIVE absolute per-UTC-day cap so we stop before ever hitting the paid credit ceiling.
//
// LIMITATION: unlike the AeroDataBox unit budget above, this is in-memory PER LAMBDA INSTANCE (no
// Supabase write-through) — matching the existing 15-min circuit breaker's own scope. Under wide
// fan-out the cross-instance bound remains the reactive 402 block. A fully cross-instance ceiling
// would need a new provider-spend row/RPC (see sql/009 for the ADB pattern); this in-file counter is
// the smaller extension that closes the "window resets → unbounded daily total" gap without new DDL.

let officialFr24Day = '';
let officialFr24Calls = 0;

function rollOfficialFr24Day(): void {
  const today = utcToday();
  if (officialFr24Day !== today) {
    officialFr24Day = today;
    officialFr24Calls = 0;
  }
}

export function getOfficialFr24CallsToday(): number {
  rollOfficialFr24Day();
  return officialFr24Calls;
}

export function getOfficialFr24DailyCap(): number {
  // An explicit 0 is a kill switch (stop ALL paid official-API calls now) and must be honoured.
  // Garbage (negative, NaN) falls back to the default. Default 200 sits comfortably above organic
  // official-fallback volume (bounded to 5/15min by the circuit breaker) while capping an attacker-
  // driven day well under the account credit limit.
  const configured = Number(process.env.OFFICIAL_FR24_DAILY_CALL_CAP);
  return Number.isFinite(configured) && configured >= 0 ? configured : 200;
}

/** True once today's known official-API calls have reached the daily cap. Sync; safe in the hot path. */
export function isOfficialFr24DailyCapReached(): boolean {
  return getOfficialFr24CallsToday() >= getOfficialFr24DailyCap();
}

/** Count one committed paid official-API call against today's ceiling. Never throws. */
export function recordOfficialFr24Call(): void {
  rollOfficialFr24Day();
  officialFr24Calls += 1;
}

// ── FR24 flight-summary limits: one shared daily ceiling, and a per-address limit ──
//
// /api/flight-times, /api/fr24-flight and /api/aircraft-history each call the paid FR24 Official
// API's flight-summary endpoint for a visitor. Two limits apply to those calls:
//  - the daily ceiling (per UTC day) is SHARED: the three functions write every call to one counter
//    in feature_spend_daily (sql/022), under its own feature key, and every instance of every one
//    of them reads that total back;
//  - the per-address limit (per UTC day) is LOCAL: it lives in this module's memory, and on Vercel
//    each file under api/ is its own function, so flight-times, fr24-flight and aircraft-history
//    each keep their own per-address count, on each of their instances. It works like the
//    functions' other per-address limits. It is off unless FR24_SUMMARY_PER_CLIENT_DAILY_CAP is
//    set: with it off, no address is put in its map.
// FR24_SUMMARY_LIMIT_MODE decides whether they refuse anything. The default, "count", refuses
// nothing: every call is made exactly as without these limits, the shared counter is still written
// (so the day's total can be read from feature_spend_daily), and each instance logs one "would have
// limited" line per UTC day for each limit the first time a call passes it. Only "enforce" makes
// the limits refuse calls, as described below. The same setting decides whether flight-times
// remembers "not found" answers and whether fr24-flight and aircraft-history apply their input
// checks; in count mode each of those is only counted (see those files). "ceiling" applies the
// daily ceiling exactly as "enforce" does and leaves everything else as in count mode: the
// per-address limit, the "not found" memory and the input checks are only counted.
// A caller reserves a call before making it (reserveFr24SummaryCall). The check and the count are
// one synchronous step, so simultaneous requests cannot all pass on the last place. The caller then
// settles the booking with FR24's status: a call FR24 answered (2xx or 4xx) is committed and written
// to the shared counter; a call it did not answer (5xx, network error, timeout), or one never made,
// is released. So only answered calls are counted, in both modes.
//
// The shared count follows the AeroDataBox pattern above: count in memory at once, write through
// with the atomic increment, and never adopt a total from a day that has rolled over. One read of
// the shared total is in flight at a time per instance; with the ceiling applied (enforce or
// ceiling mode), every caller that arrives meanwhile waits for it (in count mode none waits). A
// read that worked is not repeated for a minute; one that failed is tried again after
// FR24_SUMMARY_READ_RETRY_MS.
// increment_feature_spend returns the day's USD total, which is always 0 for this key, not the
// calls total, so the shared total is learned only from those reads.
//
// When the shared total cannot be read or written, this instance carries on with its own count and
// lookups continue: a database hiccup must not stop lookups for every visitor.

export const FR24_SUMMARY_FEATURE = 'fr24-summary';
const FR24_SUMMARY_DEFAULT_DAILY_CAP = 1500;
// Off unless FR24_SUMMARY_PER_CLIENT_DAILY_CAP is set: while on, it keeps each visitor's address in
// memory with its count until the UTC day changes, which the privacy page does not describe
// (tests/privacy-page.test.js pins this default at 0).
const FR24_SUMMARY_DEFAULT_PER_CLIENT_CAP = 0;
const FR24_SUMMARY_HYDRATE_TTL_MS = 60_000;
/** After a failed read of the shared total, the next read waits this long (not the full minute). */
export const FR24_SUMMARY_READ_RETRY_MS = 5_000;
/** A bound on the memory the per-address limit may use on one instance: at most this many addresses are tracked. */
export const FR24_SUMMARY_MAX_TRACKED_ADDRESSES = 5_000;

let fr24SummaryDay = '';
let fr24SummaryCalls = 0;
let lastFr24SummaryHydratedAt = 0;
let fr24SummaryRetryReadAt = 0;
let fr24SummaryReadInFlight: Promise<void> | null = null;
// Calls per address today on this instance of this function, at most
// FR24_SUMMARY_MAX_TRACKED_ADDRESSES entries.
const fr24SummaryByClient = new Map<string, number>();
let fr24SummaryCeilingLoggedDay = '';
let fr24SummaryClientLimitLoggedDay = '';
let fr24SummaryCeilingWouldLogDay = '';
let fr24SummaryClientWouldLogDay = '';
let warnedFr24SummarySchemaMissing = false;

function rollFr24SummaryDay(): void {
  const today = utcToday();
  if (fr24SummaryDay !== today) {
    fr24SummaryDay = today;
    fr24SummaryCalls = 0;
    fr24SummaryByClient.clear();
  }
}

/** FR24_SUMMARY_LIMIT_MODE: "enforce" turns the limits on, "ceiling" the daily ceiling alone; anything else (the default) only counts. */
export function getFr24SummaryLimitMode(): 'count' | 'ceiling' | 'enforce' {
  return parseLimitMode(process.env.FR24_SUMMARY_LIMIT_MODE);
}

/** Calls per UTC day: FR24_SUMMARY_DAILY_CALL_CAP, default 1500; an explicit 0 switches them off when enforced. */
export function getFr24SummaryDailyCap(): number {
  return parseDailyCallCap(process.env.FR24_SUMMARY_DAILY_CALL_CAP, FR24_SUMMARY_DEFAULT_DAILY_CAP);
}

/** Calls per address per UTC day: FR24_SUMMARY_PER_CLIENT_DAILY_CAP. Off (0) unless set to a positive number; blank or garbage means off. */
export function getFr24SummaryPerClientDailyCap(): number {
  return parseDailyCallCap(process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP, FR24_SUMMARY_DEFAULT_PER_CLIENT_CAP);
}

/** Today's flight-summary calls as best known by this instance. Sync. */
export function getFr24SummaryCallsToday(): number {
  rollFr24SummaryDay();
  return fr24SummaryCalls;
}

/** Today's flight-summary calls from one address on this instance. Sync. */
export function getFr24SummaryCallsTodayFor(clientKey: string): number {
  rollFr24SummaryDay();
  return fr24SummaryByClient.get(clientKey) ?? 0;
}

/** How many addresses the per-address limit is tracking on this instance. */
export function getFr24SummaryTrackedAddresses(): number {
  rollFr24SummaryDay();
  return fr24SummaryByClient.size;
}

function countFr24SummaryClientCall(clientKey: string, delta: number): void {
  const next = (fr24SummaryByClient.get(clientKey) ?? 0) + delta;
  fr24SummaryByClient.delete(clientKey);
  if (next <= 0) return;
  fr24SummaryByClient.set(clientKey, next);
  while (fr24SummaryByClient.size > FR24_SUMMARY_MAX_TRACKED_ADDRESSES) {
    const oldest = fr24SummaryByClient.keys().next().value;
    if (oldest === undefined) break;
    fr24SummaryByClient.delete(oldest);
  }
}

function logFr24SummaryStoreError(op: string, error: any): void {
  if (isMissingSpendSchema(error)) {
    if (!warnedFr24SummarySchemaMissing) {
      warnedFr24SummarySchemaMissing = true;
      console.error('fr24-summary ceiling: feature_spend_daily (sql/022) is missing, so the daily ceiling counts per instance only.');
    }
    return;
  }
  console.error(`fr24-summary ceiling ${op} failed:`, error?.message || error);
}

/** The day's shared `calls` total (0 when no call is booked yet), or null when it could not be read. Never throws. */
async function readFr24SummaryCalls(day: string): Promise<number | null> {
  try {
    const supabase = typeof getSupabaseAdmin === 'function' ? await getSupabaseAdmin() : null;
    if (!supabase || typeof supabase.from !== 'function') return null;
    const { data, error } = await boundedQuery<any>(
      supabase
        .from(FEATURE_SPEND_TABLE)
        .select('calls')
        .eq('feature', FR24_SUMMARY_FEATURE)
        .eq('day', day)
        .limit(1),
      COST_STATE_READ_TIMEOUT_MS,
    );
    if (error) {
      logFr24SummaryStoreError('read', error);
      return null;
    }
    const row = (data as Array<{ calls: number | string }> | null)?.[0];
    if (!row) return 0;
    const calls = Number(row.calls);
    return Number.isFinite(calls) ? calls : null;
  } catch (error: any) {
    console.error('fr24-summary ceiling read threw:', error?.message || error);
    return null;
  }
}

/**
 * Bring the day's shared total into this instance when it is due: one read at a time, and every
 * caller that arrives during a read waits for that read. Never throws.
 */
export async function hydrateFr24SummaryCalls(): Promise<number> {
  rollFr24SummaryDay();
  if (!fr24SummaryReadInFlight) {
    const now = Date.now();
    if (now - lastFr24SummaryHydratedAt < FR24_SUMMARY_HYDRATE_TTL_MS || now < fr24SummaryRetryReadAt) {
      return fr24SummaryCalls;
    }
    const day = fr24SummaryDay;
    fr24SummaryReadInFlight = (async () => {
      const total = await readFr24SummaryCalls(day);
      if (total === null) {
        fr24SummaryRetryReadAt = Date.now() + FR24_SUMMARY_READ_RETRY_MS;
        return;
      }
      rollFr24SummaryDay();
      // A total for a day that has rolled over is never taken, and the new day is read next time.
      if (fr24SummaryDay !== day) return;
      fr24SummaryCalls = Math.max(fr24SummaryCalls, total);
      lastFr24SummaryHydratedAt = Date.now();
    })().finally(() => {
      fr24SummaryReadInFlight = null;
    });
  }
  await fr24SummaryReadInFlight;
  return getFr24SummaryCallsToday();
}

/** Write one call through the shared table, handed to waitUntil so a frozen instance does not drop it. Never throws. */
function writeFr24SummaryCall(day: string): Promise<void> {
  const write = (async () => {
    try {
      const supabase = typeof getSupabaseAdmin === 'function' ? await getSupabaseAdmin() : null;
      if (!supabase || typeof supabase.rpc !== 'function') return;
      const { error } = await boundedQuery<any>(
        supabase.rpc(FEATURE_SPEND_RPC, {
          p_feature: FR24_SUMMARY_FEATURE,
          p_day: day,
          p_usd: 0,
          p_calls: 1,
          p_input_tokens: 0,
          p_output_tokens: 0,
        }),
        COST_STATE_WRITE_TIMEOUT_MS,
      );
      // The RPC answers with the day's USD total, not the calls total, so nothing is adopted here.
      if (error) logFr24SummaryStoreError('increment', error);
    } catch (error: any) {
      console.error('fr24-summary ceiling increment threw:', error?.message || error);
    }
  })();
  try {
    waitUntil(write);
  } catch {
    // Outside a Vercel request (tests, local scripts) the write still runs in-process.
  }
  return write;
}

/**
 * A place for one flight-summary call, held from the check until FR24 has answered or the call is
 * dropped. A call FR24 answered (a 2xx or 4xx status) counts; a call it did not answer (a 5xx, a
 * network error, a timeout) gives its place back and is not written to the shared counter, so an
 * outage at FR24 does not use up the day's allowance.
 */
export interface Fr24SummaryBooking {
  /** FR24 answered: write the call through the shared table. Returns the write (tests). */
  commit(): Promise<void>;
  /** The call was not made, or FR24 did not answer: give the place back. */
  release(): void;
  /** FR24 answered with `status`: commit for a 2xx or 4xx, release for a 5xx. */
  settle(status: number): void;
}

/**
 * Reserve one flight-summary call for `clientKey` (the address the caller's per-address limits
 * use). With the limits enforced, null when the daily ceiling or this address's per-address limit
 * is reached; the caller then skips its call and answers as it does at the ceiling.
 * `outcome.refusedBy` says which, for a caller that must not share an answer cut short for one
 * address. A refusal by a daily ceiling above 0 also sets `outcome.resetsAt`: the start of the next
 * UTC day (ISO), when the count starts again. In ceiling mode only the daily ceiling refuses. In
 * count mode (the default) it never returns null. Never throws.
 */
export async function reserveFr24SummaryCall(
  clientKey: string,
  outcome: { refusedBy?: 'ceiling' | 'address'; resetsAt?: string } = {},
): Promise<Fr24SummaryBooking | null> {
  const key = String(clientKey || 'unknown');
  const cap = getFr24SummaryDailyCap();
  const perClient = getFr24SummaryPerClientDailyCap();
  const clientFull = () => perClient > 0 && getFr24SummaryCallsTodayFor(key) >= perClient;
  const mode = getFr24SummaryLimitMode();
  // "enforce" applies both limits; "ceiling" applies the daily ceiling alone and only counts the
  // per-address limit, as count mode does.
  const applyCeiling = mode !== 'count';
  const applyAddress = mode === 'enforce';
  if (!applyCeiling) {
    // Count mode: the shared total is refreshed in the background (for the log line only), so a
    // lookup never waits for the database. The read is handed to waitUntil so a frozen instance does
    // not cut it short and log a read timeout that did not happen.
    if (cap > 0) {
      const read = hydrateFr24SummaryCalls();
      try {
        waitUntil(read);
      } catch {
        // Outside a Vercel request (tests, local scripts) the read still runs in-process.
      }
    }
  } else if (cap > 0 && !(applyAddress && clientFull())) {
    await hydrateFr24SummaryCalls();
  }

  // Nothing below awaits, so the check and the count happen in one step on this instance.
  rollFr24SummaryDay();
  if (!applyCeiling && fr24SummaryCalls >= cap && fr24SummaryCeilingWouldLogDay !== fr24SummaryDay) {
    fr24SummaryCeilingWouldLogDay = fr24SummaryDay;
    console.warn(`FR24 flight-summary daily ceiling would have limited calls (count mode): ${fr24SummaryCalls + 1} calls today, ceiling ${cap}, UTC ${fr24SummaryDay}`);
  }
  if (applyCeiling && fr24SummaryCalls >= cap) {
    if (fr24SummaryCeilingLoggedDay !== fr24SummaryDay) {
      fr24SummaryCeilingLoggedDay = fr24SummaryDay;
      console.warn(
        `FR24 flight-summary daily ceiling reached (${fr24SummaryCalls}/${cap} calls, UTC ${fr24SummaryDay}): flight-times answers from the boards alone and fr24-flight / aircraft-history answer "temporarily unavailable" until the next UTC day`
      );
    }
    outcome.refusedBy = 'ceiling';
    if (cap > 0) outcome.resetsAt = nextUtcDayStart(fr24SummaryDay);
    return null;
  }
  // The per-address count is local (see the header): this line fires only when one instance of
  // one function has itself seen the whole limit from one address.
  if (!applyAddress && clientFull() && fr24SummaryClientWouldLogDay !== fr24SummaryDay) {
    fr24SummaryClientWouldLogDay = fr24SummaryDay;
    console.warn(`FR24 flight-summary per-address limit would have limited an address (${mode} mode): ${getFr24SummaryCallsTodayFor(key) + 1} calls from one address today on this instance, limit ${perClient}, UTC ${fr24SummaryDay}`);
  }
  if (applyAddress && clientFull()) {
    if (fr24SummaryClientLimitLoggedDay !== fr24SummaryDay) {
      fr24SummaryClientLimitLoggedDay = fr24SummaryDay;
      console.warn(`FR24 flight-summary per-address limit reached by an address (UTC ${fr24SummaryDay}); this function on this instance answers that address as at the daily ceiling until the next UTC day`);
    }
    outcome.refusedBy = 'address';
    return null;
  }
  fr24SummaryCalls += 1;
  if (perClient > 0) countFr24SummaryClientCall(key, 1);

  const day = fr24SummaryDay;
  let state: 'held' | 'committed' | 'released' = 'held';
  const commit = (): Promise<void> => {
    if (state !== 'held') return Promise.resolve();
    state = 'committed';
    return writeFr24SummaryCall(day);
  };
  const release = (): void => {
    if (state !== 'held') return;
    state = 'released';
    rollFr24SummaryDay();
    if (fr24SummaryDay !== day) return;
    fr24SummaryCalls = Math.max(0, fr24SummaryCalls - 1);
    if (fr24SummaryByClient.has(key)) countFr24SummaryClientCall(key, -1);
  };
  return {
    commit,
    release,
    settle(status: number) {
      if (Number(status) >= 500) release();
      else void commit();
    },
  };
}

/**
 * What fr24-flight and aircraft-history add to their 503 when the daily ceiling refused the call in
 * ceiling mode: the reason, and when the count resets (`outcome` from reserveFr24SummaryCall).
 * Nothing in enforce mode, which answers as it always has, and nothing for a ceiling of 0, which
 * never resets.
 */
export function fr24SummaryPausedFields(
  outcome: { refusedBy?: 'ceiling' | 'address'; resetsAt?: string },
): { reason?: string; resetsAt?: string } {
  if (getFr24SummaryLimitMode() !== 'ceiling' || outcome.refusedBy !== 'ceiling' || !outcome.resetsAt) return {};
  return { reason: FR24_LOOKUPS_PAUSED, resetsAt: outcome.resetsAt };
}

/** Test helper: clear the flight-summary limits. Production never calls it. */
export function __resetFr24SummaryCeilingForTests(): void {
  fr24SummaryDay = '';
  fr24SummaryCalls = 0;
  lastFr24SummaryHydratedAt = 0;
  fr24SummaryRetryReadAt = 0;
  fr24SummaryReadInFlight = null;
  fr24SummaryByClient.clear();
  fr24SummaryCeilingLoggedDay = '';
  fr24SummaryClientLimitLoggedDay = '';
  fr24SummaryCeilingWouldLogDay = '';
  fr24SummaryClientWouldLogDay = '';
  warnedFr24SummarySchemaMissing = false;
}

/** Test helper: clear ADB spend + official-FR24 counters so they do not leak across tests. Production never calls it. */
export function __resetAdbSpendForTests(): void {
  adbDay = '';
  adbUnits = 0;
  lastAdbHydratedAt = 0;
  warnedAdbSchemaMissing = false;
  warnedStarvedBudgetDay = '';
  officialFr24Day = '';
  officialFr24Calls = 0;
}

/**
 * Write-through a new quota block so other instances honour it on their next hydrate. Fire-and-
 * forget from the caller's perspective; never throws.
 */
export async function persistQuotaBlock(blockedUntilMs: number, reason: string): Promise<void> {
  mirroredBlockedUntil = Math.max(mirroredBlockedUntil, blockedUntilMs);

  try {
    const supabase = typeof getSupabaseAdmin === 'function' ? await getSupabaseAdmin() : null;
    if (!supabase) return;

    const { error } = await boundedQuery<any>(
      supabase
        .from('schedule_cost_state')
        .upsert({
          key: COST_KEY,
          blocked_until: new Date(blockedUntilMs).toISOString(),
          reason: String(reason || '').slice(0, 500),
          updated_at: new Date().toISOString(),
        }, { onConflict: 'key' }),
      COST_STATE_WRITE_TIMEOUT_MS,
    );
    if (error) console.error('cost-state write failed:', error.message);
  } catch (error: any) {
    console.error('cost-state write threw:', error?.message || error);
  }
}
