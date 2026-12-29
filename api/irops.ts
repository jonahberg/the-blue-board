// Server-side IROPS aggregation — fetches schedule data for all UA hubs
// via the internal /api/schedule endpoint (which benefits from cron cache warming),
// computes disruption metrics, caches for up to 15 minutes including revalidation.

import type { VercelRequest, VercelResponse } from './_types.js';
import { createRateLimiter } from './_rate-limit.js';
import { CacheStore } from './_cache.js';
import { boundedQuery, budgetWithin, withinBudget } from './_bounded.js';
import { getSupabaseAdmin, isCompleteSnapshotAcceptable } from './_schedule-snapshots.js';
import { scheduleSnapshotKey } from '../src/lib/hub-board.js';
import { newerDepartureSnapshot } from '../src/lib/irops-snapshot.js';
import { getStartOfHubDay, defaultSchedDayOffset } from '../src/lib/hubTz.js';
import {
  HUB_READING_STALE_MS, boardAsOfMs, boardCoverageGapSec, boardLacksActualTimes, hubBoardCoverage, operatedOutcome,
} from '../src/lib/hub-health.js';
import { cancellationKind, isCanceledUncertainStatus } from '../src/lib/cancellation.js';
import { iropsDivisor, iropsHubsLeftOut } from '../src/lib/irops-score.js';
import { applySightingsToBoard } from '../src/lib/reg-overlay.js';
import { awaitRegSightings, type SightingRecord } from './_reg-sightings.js';

const isRateLimited = createRateLimiter('irops', 60);

const HUBS = ['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX', 'NRT', 'GUM'];
export const HUB_TZ: Record<string, string> = {ORD:'America/Chicago',DEN:'America/Denver',IAH:'America/Chicago',EWR:'America/New_York',SFO:'America/Los_Angeles',IAD:'America/New_York',LAX:'America/Los_Angeles',NRT:'Asia/Tokyo',GUM:'Pacific/Guam'};
const FRESH_SEC = 12 * 60;
const iropsCache = new CacheStore<ReturnType<typeof computeMetrics>>('irops', { maxSize: 1, defaultTTL: FRESH_SEC * 1000 });
// An instance hit shares the original build's lifetime with the edge. A hit
// eleven minutes in gets one more minute there, then up to three for SWR.
function setIropsCacheHeader(res: VercelResponse, generatedAt: string) {
  const elapsed = Math.max(0, Math.floor((Date.now() - Date.parse(generatedAt)) / 1000));
  res.setHeader('Cache-Control', `s-maxage=${Math.max(0, FRESH_SEC - elapsed)}, stale-while-revalidate=180`);
}
let fetching: Promise<any> | null = null;
// Persistent per-hub cache — survives full refresh failures
let hubCache: Record<string, SelectedBoard> = {};

/** Test helper: drop the response cache, the per-hub cache and any in-flight build. */
export function __resetIropsForTests(): void {
  iropsCache.clear();
  hubCache = {};
  fetching = null;
}

/** One hub's departures board plus when /api/schedule built it (Unix seconds, null if unknown). */
interface HubBoard {
  flights: any[];
  generatedAt: number | null;
}

interface SelectedBoard extends HubBoard {
  hub: string;
  day: HubBoardDay;
  fetchedAt: number;
  shared: boolean;
}

/** Which hub-local day a board covers: 0 today, -1 yesterday (before 06:00 local), and when it ends. */
export interface HubBoardDay {
  dayOffset: number;
  startSec: number;
  endSec: number;
}

const BASE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : 'https://theblueboard.co';

// F91 (Sep 2026): /api/schedule can serve a board hours old (per-instance memory tiers, 1h
// CDN s-maxage, lastComplete fallbacks) — an IAH board 593 min old read 93% / 3 cancelled
// while the live board said 90% / 24. The board's meta.generatedAt is kept so every hub's
// metrics carry their age and the client can prefer a fresher board it has loaded itself.
async function fetchHubFromScheduleAPI(hub: string, timestamp: number): Promise<HubBoard> {
  // IROPS only needs aggregate departure counts and tolerates empty per-hub results, so it must
  // NOT trigger the paid FR24/AeroDataBox/ScrapingBee fallbacks — and so it can never refresh a
  // board itself: with providerFallback=0, /api/schedule's background refresh stays off
  // (shouldEnableProviderForBackgroundRefresh). It reads whatever the warm cron (and visitors'
  // own board loads) last wrote to the shared memory and Supabase snapshot tiers.
  // This query string is NOT the warm cron's: buildScheduleWarmUrl() sends providerFallback=1 and
  // forceRefresh=1 (and its response is no-store), so this URL is its own CDN object. When an
  // instance answers it from its hot cache, /api/schedule stamps it s-maxage=3600, so a board can
  // sit at the edge up to ~70 min after a newer snapshot exists. (Corrected Nov 2026; this comment
  // used to call the two byte-identical.)
  const params = new URLSearchParams({
    hub,
    dir: 'departures',
    timestamp: String(timestamp),
    officialFallback: '0',
    providerFallback: '0',
    scraperFallback: '0',
  });
  const url = `${BASE_URL}/api/schedule?${params}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55000);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'BlueBoard-IROPS/1.0' }
    });
    clearTimeout(timeout);
    if (!resp.ok) return { flights: [], generatedAt: null };
    const data = (await resp.json()) as any;
    const asOf = boardAsOfMs(data?.meta?.generatedAt);
    return { flights: data?.flights || [], generatedAt: asOf === null ? null : Math.floor(asOf / 1000) };
  } catch (e: any) {
    clearTimeout(timeout);
    console.error(`IROPS: Failed to fetch schedule for ${hub}:`, e.message);
    return { flights: [], generatedAt: null };
  }
}

interface HubMetric {
  total: number;
  /** Confirmed cancellations — the number the score weights ×3. */
  cancellations: number;
  delayed30: number;
  delayed60: number;
  diversions: number;
  operated: number;
  onTime: number;
  /** When /api/schedule built this hub's board (Unix seconds); null when it did not say. */
  generatedAt: number | null;
  /** Age of that board when these metrics were computed, in seconds; null when unknown. */
  dataAgeSec: number | null;
  /** The same age under the name the disclosure fields use (Nov 2026); `dataAgeSec` stays for old readers. */
  ageSec: number | null;
  /**
   * How much of the board's own day has passed since it was built (src/lib/hub-health.js
   * boardCoverageGapSec): its age for today's board, 0 for a yesterday board built after midnight.
   */
  coverageGapSec: number | null;
  /** 0 when the board is today's, -1 when it is yesterday's (before 06:00 hub-local). Null when unknown. */
  boardDayOffset: number | null;
  /** Unix seconds at which the board's hub-local day ends; null when unknown. */
  boardDayEndSec: number | null;
  /**
   * Rows marked departed/en-route/landed/diverted with no actual departure time. Guam's feed
   * marks some rows departed and never sends a time (0 of 30 rows over Nov 8–10 2026), so its
   * on-time figure cannot exist (src/lib/hub-health.js hubOtpUnavailableReason).
   */
  departedWithoutTime: number;
  /** Rows carrying any provider departure time beyond the schedule: actual or estimated. */
  departureTimesSeen: number;
  /** Rows not marked departed or cancelled, with no departure time at all, over 30 min past due on the board's clock. */
  pastDueUntimed: number;
  /** False when the board carries no departure times (boardLacksActualTimes): no held flights are inferred from it. */
  holdsInferred: boolean;
}

interface WorstDelay {
  ident: string;
  route: string;
  delay: number;
}

// Cancellations come from src/lib/cancellation.js cancellationKind(), the same rule the boards use:
// confirmed cancellations only. AeroDataBox's 'canceled_uncertain' is the provider having no word on
// the flight ("No update" on the board), not a cancellation.

// F073: a flight "held on the ground" during a ground stop keeps a pre-departure
// status (scheduled/delayed) with NO real departure while its scheduled time slides
// into the past. The old code counted it toward totalFlights but never toward
// delayed30/60, so the IROPS index UNDERstated disruption exactly during ground stops
// (the "MINOR DISRUPTION at 13.6 vs the then-≥15 SIGNIFICANT threshold" case). Treat such
// an overdue flight as delayed by the minutes elapsed since its scheduled departure —
// the same time-inference philosophy the board uses for "Departed*" rows.
//
// A flight is NOT overdue once it has left (departed/en-route/landed/diverted) or is
// canceled — those are terminal/resolved and counted elsewhere. We deliberately keep a
// fixed 30/60-min bucketing (rather than importing the schedule pipeline's disruption-
// scaled inference grace) so this module stays self-contained; the buckets already
// mirror the >30/>60 real-delay thresholds below. Returns 0 when not overdue.
//
// F073b: the rule above, unbounded, manufactures disruption. The board carries a FULL
// LOCAL DAY, and a row whose status never advanced to a terminal value is indistinguishable
// from a held flight — so a 07:00 departure that flew but never got a "departed" status was
// still accruing overdue minutes at 23:00. Measured on production 2026-07-08: 548 rows
// scored overdue >30m, 122 of them beyond 6 hours, worst 1028 minutes — a 17.1-hour "hold"
// on a 90-minute regional hop — driving the index to 74.4 against the SIGNIFICANT threshold
// (then 15; 40 since v1.12.0), and putting impossible phantom holds in the user-visible worstDelays list.
//
// Two guards, in order of how much we trust them:
//   1. Scheduled arrival. A plane cannot still be awaiting departure once the clock has
//      passed the time it was scheduled to LAND. This is decisive and removes 332 of the
//      548 (61%) with no policy judgment at all.
//   2. An absolute cap, for the ~25 production rows that carry no scheduled arrival.
//      Beyond it we genuinely cannot tell a held flight from a stale row, so we
//      under-report rather than fabricate — the same honest-degradation rule the boards
//      and the freshness chip already follow. 240min sits above the FAA's 3-hour tarmac
//      limit, past which a hold is cancelled rather than held.
// Together: overdue-driven delayed30 falls 548 -> 186 and the worst hold 1028 -> 235 min,
// while the F073 ground-stop signal the rule exists for is preserved (see tests).
const OVERDUE_MAX_MIN = 240;

// F073c: a CONFIRMED delay is real.departure − scheduled.departure. Unlike the inferred
// overdue path, a real departure timestamp is trustworthy, so genuine multi-hour weather
// holds — exactly the IROPS signal — must survive. But real.departure is a raw provider
// datetime (revisedTime || runwayTime) with no proximity guard, and a value stamped on the
// WRONG calendar day (a known DQ artifact under IROPS) yields an impossible ~24h "delay" that
// would sort to the top of the user-visible worstDelays list and inflate the delay buckets —
// the same index-inflation symptom as the overdue incident, on the real-delay branch. A single
// hub-local day cannot legitimately contain a 16h+ gate delay, so beyond that we drop the row
// rather than fabricate — the same honest-degradation rule as overdueDelayMinutes' cap.
const CONFIRMED_DELAY_MAX_MIN = 16 * 60;

// ── The overdue clock (Nov 11 2026) ──
// F073 measured "overdue" against the wall clock, but a hub board is a snapshot: the warm ring
// rebuilds each today board about every 3 hours, and /api/irops cannot refresh one itself. Every
// departure scheduled after the board was built still reads "scheduled" on it, so on the wall
// clock it turned into a held flight 30 minutes later, and the longer the board went unrefreshed
// the more of them there were. Measured on production boards on Nov 11 2026: LAX's 3-hour-old
// board counted 17 rows as held; its replacement, built 3 hours later, counted 2. The four big
// hubs' 21:00Z boards, read again 18 minutes later with no new data, gained 22 delays over 30
// minutes and 15 over 60 (about +1.4 on the index). Replaying ORD/DEN/IAH/EWR as if their boards
// were 1/2/3 hours old moved the four-hub index from 13.1 to 16.8 / 20.6 / 25.8 (a uniform-lag
// bound, not an observed day), so a 2-hour-old board was enough to cross the MINOR line.
//
// So overdue is measured at what the board can know: its own build time, plus a short grace for
// the minutes it has been on the shelf. On the same replay this gives 13.1 / 12.9 / 11.0 / 10.4:
// a stale board now under-reports by 0–3 points instead of over-reporting by 4–13 (no grace:
// 11.6 / 10.4 / 9.7; a 60-minute grace overshoots). The cost: a hold that starts after the board
// was built stops growing until the next warm. Under an FAA program the warm cron rotates the
// hub's today boards into every 30-minute run (warm-schedules.ts applyIropsPriority), so the
// loss there is minutes; a hold at a hub with no FAA program can wait out a ring cycle (~3 h).
// A board with no known build time (`generatedAt` null) keeps the wall clock, as before.
export const OVERDUE_CLOCK_GRACE_SEC = 30 * 60;

/**
 * The clock overdue is measured against for one hub board: `min(now, generatedAt + grace)`, or
 * `now` when the board's build time is unknown.
 */
export function overdueClockSec(nowSec: number, generatedAt: number | null | undefined): number {
  if (generatedAt === null || generatedAt === undefined || !Number.isFinite(generatedAt) || generatedAt <= 0) {
    return nowSec;
  }
  return Math.min(nowSec, generatedAt + OVERDUE_CLOCK_GRACE_SEC);
}

/** Generic status words that say a flight left the gate. */
const DEPARTED_STATUS: ReadonlySet<string> = new Set(['departed', 'en-route', 'landed', 'diverted']);

/** What one hub board knows about departure times (see HubMetric and boardLacksActualTimes). */
function boardTimeCounts(flights: any[], clockSec: number) {
  let departedWithoutTime = 0, departureTimesSeen = 0, pastDueUntimed = 0;
  for (const fl of flights) {
    const status = fl.status?.generic?.status?.text?.toLowerCase() || '';
    const hasDepTime = Boolean(fl.time?.real?.departure || fl.time?.estimated?.departure);
    if (hasDepTime) { departureTimesSeen++; continue; }
    // A cancellation, or a flight the provider has no word on ("No update"), is not a hold.
    if (cancellationKind(fl) || isCanceledUncertainStatus(fl.status)) continue;
    if (DEPARTED_STATUS.has(status)) departedWithoutTime++;
    else if (fl.time?.scheduled?.departure && clockSec - fl.time.scheduled.departure > 30 * 60) pastDueUntimed++;
  }
  return { departedWithoutTime, departureTimesSeen, pastDueUntimed };
}

function overdueDelayMinutes(fl: any, status: string, clockSec: number): number {
  // Never a delay from the clock alone for a flight the provider has no word on ("No update").
  if (cancellationKind(fl) !== null || isCanceledUncertainStatus(fl.status)) return 0;
  if (status === 'departed' || status === 'en-route' || status === 'landed' || status === 'diverted') return 0;
  if (fl.time?.real?.departure) return 0;
  const schedT = fl.time?.scheduled?.departure;
  if (!schedT || !clockSec || clockSec <= schedT) return 0;

  const schedArr = fl.time?.scheduled?.arrival;
  if (schedArr && clockSec > schedArr) return 0;

  const overdue = Math.round((clockSec - schedT) / 60);
  return overdue > OVERDUE_MAX_MIN ? 0 : overdue;
}

export function computeMetrics(
  flightsByHub: Record<string, any[]>,
  nowSec: number = Math.floor(Date.now() / 1000),
  generatedAtByHub: Record<string, number | null> = {},
  boardDayByHub: Record<string, HubBoardDay | null> = {},
) {
  // Every row with the overdue clock of the board it came from (see overdueClockSec).
  const allRows: Array<{ hub: string; fl: any; clockSec: number; holdsInferred: boolean }> = [];
  const hubMetrics: Record<string, HubMetric> = {};
  let oldestHubAgeSec: number | null = null;

  for (const [hub, flights] of Object.entries(flightsByHub)) {
    const generatedAt = generatedAtByHub[hub] ?? null;
    const clockSec = overdueClockSec(nowSec, generatedAt);
    // SCORING (Nov 2026): a board with no departure times cannot tell a held flight from one that
    // left, so no holds are inferred from it. Guam's rows never get times, and the ones that never
    // leave "scheduled" read as held for up to 4 hours a day.
    const timeCounts = boardTimeCounts(flights, clockSec);
    const holdsInferred = !boardLacksActualTimes(timeCounts);
    for (const fl of flights) allRows.push({ hub, fl, clockSec, holdsInferred });
    const dataAgeSec = generatedAt === null ? null : Math.max(0, nowSec - generatedAt);
    if (dataAgeSec !== null && (oldestHubAgeSec === null || dataAgeSec > oldestHubAgeSec)) oldestHubAgeSec = dataAgeSec;
    const day = boardDayByHub[hub] ?? null;
    const coverageGapSec = boardCoverageGapSec({ generatedAtSec: generatedAt, dayEndSec: day?.endSec ?? null, nowSec });
    hubMetrics[hub] = {
      total: flights.length, cancellations: 0,
      delayed30: 0, delayed60: 0, diversions: 0, operated: 0, onTime: 0, generatedAt, dataAgeSec,
      ageSec: dataAgeSec, coverageGapSec, boardDayOffset: day ? day.dayOffset : null, boardDayEndSec: day ? day.endSec : null,
      ...timeCounts, holdsInferred,
    };

    for (const fl of flights) {
      const status = fl.status?.generic?.status?.text?.toLowerCase() || '';
      const cancelled = cancellationKind(fl);
      if (cancelled) {
        hubMetrics[hub].cancellations++;
        continue;
      }
      if (status === 'diverted') hubMetrics[hub].diversions++;

      // F073: held/overdue flights count toward delayed30/60 (numerator only; total is
      // untouched so the denominator semantics are unchanged). overdueDelayMinutes returns
      // 0 for anything that has already departed, so operated flights are unaffected.
      const overdueMin = holdsInferred ? overdueDelayMinutes(fl, status, clockSec) : 0;
      if (overdueMin > 30) hubMetrics[hub].delayed30++;
      if (overdueMin > 60) hubMetrics[hub].delayed60++;

      // D9: the ONE operated definition (src/lib/hub-health.js operatedOutcome), shared with
      // the schedule stat strip so the board header and the hub strip count the same flights.
      const outcome = operatedOutcome(fl, 'departures');
      if (!outcome) continue;
      const realDep = fl.time.real.departure;
      const schedT = fl.time.scheduled.departure;

      hubMetrics[hub].operated++;
      if (outcome === 'onTime') {
        hubMetrics[hub].onTime++;
      } else {
        const delayMin = Math.round((realDep - schedT) / 60);
        // F073c: ignore an impossible delay from a wrong-calendar-day real departure.
        if (delayMin <= CONFIRMED_DELAY_MAX_MIN) {
          if (delayMin > 30) hubMetrics[hub].delayed30++;
          if (delayMin > 60) hubMetrics[hub].delayed60++;
        }
      }
    }
  }

  // Previous-day boards (Dec 2026, src/lib/irops-score.js iropsHubsLeftOut): a hub still on its
  // previous local day's board is left out of the network index once another hub's board began more
  // than 12 h after its own. Its hubMetrics and the all-board counts below keep it.
  const boardDays: Record<string, HubBoardDay | null> = {};
  for (const [hub, flights] of Object.entries(flightsByHub)) if (flights.length > 0) boardDays[hub] = boardDayByHub[hub] ?? null;
  const leftOut = new Set(iropsHubsLeftOut(boardDays, nowSec));
  const indexHubs = Object.keys(boardDays).filter((hub) => !leftOut.has(hub));

  // Every board: the counts the answer has always carried.
  let cancellations = 0, delayed30 = 0, delayed60 = 0, diversions = 0;
  // The network index's own: the boards in indexHubs only, and on them only the rows whose scheduled
  // departure has come on their own board's clock (Dec 2026, iropsDivisor). Nothing counts before its
  // scheduled time, top or bottom: a cancellation known in the morning for an afternoon flight counts
  // when that flight was due to leave (it is on the Canceled figure at once). A row with no scheduled
  // time counts. A delay cannot score early anyway: a confirmed one needs a real departure after the
  // scheduled time (/api/schedule stamps one only on a flight that has left), a held one the clock past it.
  const index = { rows: 0, due: 0, cancellations: 0, delayed30: 0, delayed60: 0, diversions: 0 };
  const worstDelays: WorstDelay[] = [];

  for (const { hub, fl, clockSec, holdsInferred } of allRows) {
    const schedT = fl.time?.scheduled?.departure || 0;
    const inIndex = !leftOut.has(hub);
    const counted = inIndex && (!schedT || schedT <= clockSec);
    if (inIndex) index.rows++;
    if (counted) index.due++;
    const status = fl.status?.generic?.status?.text?.toLowerCase() || '';
    const cancelled = cancellationKind(fl);
    if (cancelled) { cancellations++; if (counted) index.cancellations++; }
    // F017: a diverted flight is weighted once, as a diversion. It normally has a (late) real
    // departure, so without this early-out it would also fall into the delay buckets below and
    // score diversions*2 + delayed60*2 = 4 points — more than a cancellation (×3).
    if (status === 'diverted') { diversions++; if (counted) index.diversions++; continue; }
    const delayed30Before = delayed30, delayed60Before = delayed60;

    const actT = fl.time?.real?.departure || 0;
    if (schedT && actT && actT > schedT) {
      const delayMin = Math.round((actT - schedT) / 60);
      // F073c: ignore an impossible delay from a wrong-calendar-day real departure — it would
      // otherwise top the worstDelays list and inflate the delay buckets.
      if (delayMin <= CONFIRMED_DELAY_MAX_MIN) {
        if (delayMin > 30) delayed30++;
        if (delayMin > 60) delayed60++;
        if (delayMin > 15) {
          const ident = fl.identification?.number?.default || '?';
          const orig = fl.airport?.origin?.code?.iata || '?';
          const dest = fl.airport?.destination?.code?.iata || '?';
          worstDelays.push({ ident, route: `${orig}→${dest}`, delay: delayMin });
        }
      }
    } else {
      // F073: held/overdue flights (past schedule, not yet departed) — the core of a
      // ground stop. overdueDelayMinutes is 0 for anything already departed, so this
      // never double-counts a flight already scored above.
      const overdueMin = holdsInferred ? overdueDelayMinutes(fl, status, clockSec) : 0;
      if (overdueMin > 30) delayed30++;
      if (overdueMin > 60) delayed60++;
      if (overdueMin > 15) {
        const ident = fl.identification?.number?.default || '?';
        const orig = fl.airport?.origin?.code?.iata || '?';
        const dest = fl.airport?.destination?.code?.iata || '?';
        worstDelays.push({ ident, route: `${orig}→${dest}`, delay: overdueMin });
      }
    }
    if (counted) {
      index.delayed30 += delayed30 - delayed30Before;
      index.delayed60 += delayed60 - delayed60Before;
    }
  }

  worstDelays.sort((a, b) => b.delay - a.delay);

  const totalFlights = allRows.length;
  // F017: delayed30 is CUMULATIVE (every delay >30m, including those >60m) so the UI's
  // ">30m" / ">60m" cards stay backward-compatible and truthful. The SCORE, however,
  // must weight each flight once: a 61-min delay is a single 2-point event, not 1+2=3
  // (which had equalled a cancellation). Split into an exclusive 30–60m bucket (×1) and
  // the 60m+ bucket (×2).
  const delayed30to60 = Math.max(0, index.delayed30 - index.delayed60);
  // Dec 2026: per 100 flights due so far on the boards in the index (never fewer than the smaller of
  // IROPS_DIVISOR_FLOOR and those boards' rows), not per 100 of the whole day's rows; at the end of a
  // day the two are the same.
  const divisor = iropsDivisor(index.due, index.rows);
  const score = divisor > 0
    ? ((index.cancellations * 3 + index.delayed60 * 2 + delayed30to60 + index.diversions * 2) / divisor * 100)
    : 0;

  // Disclosure (Nov 2026): how many of the hub boards are current — the same definition the IROPS
  // card's line (iropsCoverageNote) and the brief use. Counted over every board, in the index or not.
  const coverage = hubBoardCoverage(hubMetrics);

  return {
    score: parseFloat(score.toFixed(1)),
    /** Every row on the hub boards, due or not, left out of the index or not. */
    totalFlights,
    /** The flights due so far on the boards in indexHubs, the only rows the score counts (before the floor): see iropsDivisor. */
    dueFlights: index.due,
    /** The hubs whose boards the score counts (Dec 2026): every hub with rows but those left out (iropsHubsLeftOut). */
    indexHubs,
    cancellations,
    delayed30,
    delayed60,
    diversions,
    worstDelays: worstDelays.slice(0, 8),
    hubMetrics,
    /** The oldest hub board behind these numbers, in seconds; null when no board said. */
    oldestHubAgeSec,
    /** Hub boards whose day is no more than 3 h unseen (HUB_BOARD_CURRENT_MAX_SEC). */
    hubsCurrent: coverage.current.length,
    /** Hub boards in the answer, current or not (indexHubs says which the score counts). */
    hubsTotal: coverage.total,
    generatedAt: new Date().toISOString()
  };
}

export function getStartOfDayForHub(hub: string): number {
  // Single source of truth: the shared, DST-hardened hub-day math in src/lib/hubTz.js.
  // Its partsToObj normalizes the ICU hour="24" midnight quirk, and re-snapping the day
  // offset keeps "yesterday" at exact hub-local midnight the morning after a DST transition —
  // the old inline copy computed startOfToday correctly but then did a naive
  // `startOfToday - 86400` rollback that landed an hour off across a 23/25-hour day.
  // defaultSchedDayOffset encodes the same "before 6 AM local -> yesterday" rule
  // (BOARD_ROLLOVER_HOUR) this function has always applied.
  return getStartOfHubDay(hub, defaultSchedDayOffset(hub));
}

/** The hub-local day /api/irops reads for `hub` at `now`, with its start and end (DST-exact). */
export function getHubBoardDay(hub: string, now: Date = new Date()): HubBoardDay {
  const dayOffset = defaultSchedDayOffset(hub, now);
  return {
    dayOffset,
    startSec: getStartOfHubDay(hub, dayOffset, now),
    endSec: getStartOfHubDay(hub, dayOffset + 1, now),
  };
}

/**
 * The seen-airborne override (src/lib/reg-overlay.js) over every hub's departures board, so a
 * "No update" flight the live feed saw fly counts as the departure it was. /api/schedule
 * already overlays the boards it serves, but this copy can be up to an hour old on the CDN and the
 * per-hub fallback older still; re-applying with this instance's sightings is idempotent.
 * Non-mutating: hubCache keeps the boards exactly as /api/schedule served them.
 */
export function overlayHubBoards(
  flightsByHub: Record<string, any[]>,
  sightings: Map<string, SightingRecord>,
  nowMs: number = Date.now(),
): Record<string, any[]> {
  const out: Record<string, any[]> = {};
  for (const [hub, flights] of Object.entries(flightsByHub)) {
    out[hub] = Array.isArray(flights)
      ? applySightingsToBoard({ dir: 'departures', hub, flights }, sightings, nowMs, { dir: 'departures' }).flights
      : flights;
  }
  return out;
}

// The cron writes shared snapshots without purging /api/schedule's edge copy.
// Recheck only stale today boards in one bounded read. Never force a warm.
async function recheckStaleBoards(boards: SelectedBoard[]) {
  const now = Date.now();
  const stale = boards.filter(b => b.day.dayOffset === 0 && b.flights.length &&
    b.generatedAt !== null && now - b.generatedAt * 1000 >= HUB_READING_STALE_MS);
  if (!stale.length) return;

  const deadline = now + 1_500;
  try {
    const client = await withinBudget(getSupabaseAdmin(), budgetWithin(1_500, deadline, 0), null);
    if (!client) return;
    // Even the oldest board must advance by at least one second. Filter out
    // unmodified snapshots in Postgres before transferring the large JSON rows.
    const earliest = Math.min(...stale.map(b => b.generatedAt!)) + 1;
    const { data, error } = await boundedQuery<any>(
      client.from('schedule_snapshots')
        .select('cache_key,hub,direction,day_ts,payload')
        .in('cache_key', stale.map(b => scheduleSnapshotKey(b.hub, b.day.startSec)))
        .gt('expires_at', new Date(now).toISOString())
        .gte('refreshed_at', new Date(earliest * 1000).toISOString()),
      budgetWithin(1_500, deadline, 0),
    );
    if (error || !Array.isArray(data)) return;
    const nowSec = Math.floor(Date.now() / 1000);
    for (const board of stale) {
      const row = data.find(r => r?.hub === board.hub);
      const newer = newerDepartureSnapshot(row, board.hub, board.day, board.generatedAt, nowSec);
      if (!newer || !isCompleteSnapshotAcceptable(newer, { total: board.flights.length })) continue;
      board.flights = newer.flights;
      board.generatedAt = newer.meta.generatedAt;
      board.shared = true;
      board.fetchedAt = Date.now();
    }
  } catch {
    // The schedule response remains usable when the optional shared read fails.
  }
}

async function buildIropsData() {
  const flightsByHub: Record<string, any[]> = {};
  const generatedAtByHub: Record<string, number | null> = {};
  const boardDayByHub: Record<string, HubBoardDay | null> = {};
  const now = new Date();
  const dayByHub = Object.fromEntries(HUBS.map((hub) => [hub, getHubBoardDay(hub, now)]));

  // Fetch all hubs in parallel via the internal schedule API (cached by cron), and the reg
  // sightings beside them (bounded; never throws — an empty map just means no override).
  const sightingsPromise = awaitRegSightings(5000);
  const results = await Promise.allSettled(
    HUBS.map(async (hub) => {
      const day = dayByHub[hub];
      const board = await fetchHubFromScheduleAPI(hub, day.startSec);
      const held = hubCache[hub];
      // The same older edge copy can outlive several IROPS builds. Reuse a
      // verified snapshot without resetting its clock or downloading it again.
      if (held?.shared && day.dayOffset === 0 && held.day.startSec === day.startSec &&
          Date.now() - held.fetchedAt < HUB_READING_STALE_MS && held.generatedAt !== null &&
          board.generatedAt !== null && held.generatedAt > board.generatedAt) return { ...held };
      return { hub, ...board, day, fetchedAt: Date.now(), shared: false };
    })
  );
  await recheckStaleBoards(results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []));
  const sightings = await sightingsPromise;

  const useHubCache = (hub: string) => {
    flightsByHub[hub] = hubCache[hub].flights;
    generatedAtByHub[hub] = hubCache[hub].generatedAt;
    boardDayByHub[hub] = hubCache[hub].day;
  };

  // `results` is in HUBS order (Promise.allSettled keeps it), so the index names the hub.
  for (const [index, result] of results.entries()) {
    if (result.status === 'fulfilled') {
      const { hub, flights, generatedAt } = result.value;
      if (flights && flights.length > 0) {
        flightsByHub[hub] = flights;
        generatedAtByHub[hub] = generatedAt;
        boardDayByHub[hub] = dayByHub[hub];
        hubCache[hub] = result.value;
        if (generatedAt !== null && Date.now() - generatedAt * 1000 > HUB_READING_STALE_MS) {
          console.warn(`IROPS: ${hub} board is ${Math.round((Date.now() - generatedAt * 1000) / 60000)}m old`);
        }
      } else if (hubCache[hub] && (Date.now() - hubCache[hub].fetchedAt) < 60 * 60 * 1000) {
        console.log(`IROPS: Using cached data for ${hub} (age: ${Math.round((Date.now() - hubCache[hub].fetchedAt) / 60000)}m)`);
        useHubCache(hub);
      } else {
        flightsByHub[hub] = [];
      }
    } else {
      const hub = HUBS[index];
      console.error(`IROPS: Error fetching ${hub}:`, result.reason?.message);
      if (hubCache[hub] && (Date.now() - hubCache[hub].fetchedAt) < 60 * 60 * 1000) {
        useHubCache(hub);
      } else {
        flightsByHub[hub] = [];
      }
    }
  }

  return computeMetrics(overlayHubBoards(flightsByHub, sightings), Math.floor(Date.now() / 1000), generatedAtByHub, boardDayByHub);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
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
    const cached = iropsCache.get('irops');
    if (cached) {
      setIropsCacheHeader(res, cached.generatedAt);
      return res.status(200).json({ ...cached, cached: true });
    }

    if (fetching) {
      try {
        const result = await fetching;
        setIropsCacheHeader(res, result.generatedAt);
        return res.status(200).json({ ...result, cached: true });
      } catch (e) {
        console.error('IROPS concurrent fetch error:', e);
        const stale = iropsCache.getStale('irops', 60 * 60 * 1000);
        if (stale) {
          res.setHeader('Cache-Control', 's-maxage=60');
          return res.status(200).json({ ...stale, cached: true, stale: true });
        }
        return res.status(502).json({ error: 'Failed to compute IROPS data' });
      }
    }

    try {
      fetching = buildIropsData();
      const result = await fetching;
      iropsCache.set('irops', result);
      setIropsCacheHeader(res, result.generatedAt);
      return res.status(200).json({ ...result, cached: false });
    } catch (e) {
      console.error('IROPS API error:', e);
      // Return stale cache if available (up to 1 hour past expiry)
      const stale = iropsCache.getStale('irops', 60 * 60 * 1000);
      if (stale) {
        res.setHeader('Cache-Control', 's-maxage=60');
        return res.status(200).json({ ...stale, cached: true, stale: true });
      }
      return res.status(502).json({ error: 'Failed to compute IROPS data' });
    } finally {
      fetching = null;
    }
  } catch (e) {
    console.error('IROPS API error:', e);
    return res.status(502).json({ error: 'Failed to compute IROPS data' });
  }
}
