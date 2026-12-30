// Flight Times API — departure/arrival times for one United flight number
// Usage: /api/flight-times?flight=UA2221[&date=YYYY-MM-DD][&from=ORD][&dep=<epoch s>][&officialFallback=0]
// `from` pins the leg DEPARTING that airport — a multi-leg flight number (UA786 ICT→ORD→LGA)
// otherwise resolves to whichever leg is in the air, which is not the one a connecting
// passenger boards (live audit Sep 28 2026, D2).
// `dep` pins the leg by its SCHEDULED departure (epoch seconds or ISO): the answer is that leg or a
// 404, never another day's. The watch cron asks this way once a watch is tied to one dated leg, so a
// hub-day rollover can never swap the leg under it (Oct 4 2026 audit, finding 2).
//
// Status is built from the best evidence for the leg (Oct 4 2026 audit, finding 1): the SAME leg's
// arrivals-board row (destination hub) lends its arrival times and further-along status to the
// departures row, and the reg_sightings ledger upgrades a leg the live feed saw airborne to departed
// and one it then saw on the ground at the destination to landed (src/lib/watch-leg.js).
// Returns scheduled, estimated, and actual gate/takeoff/landing times
//
// Source chain:
//   1. Schedule snapshot layer (source: 'schedule-cache') — the hub boards already hold
//      sched/est/real times and gates server-side; free, and the only tier that knows a leg
//      before it departs.
//   2. FR24 Official API flight-summary — ON by default, turned off by
//      SCHEDULE_OFFICIAL_FALLBACK_ENABLED=false and skipped for officialFallback=0 callers. Used
//      as an OVERLAY on the board's leg (source: 'schedule-cache+fr24': takeoff/landing actuals,
//      tail, airborne/landed), or alone (source: 'fr24', timesUnavailable) when no board lists
//      the flight — and then only for a leg that is live or just ended (Sep 2026 audit F0/F1).
// Only when every tier fails does the endpoint return success:false with a reason.

import type { VercelRequest, VercelResponse } from './_types.js';
import { flightRoster, loadFleet } from './_aircraft-plans.js';
import { aircraftPlan } from '../src/lib/united-aircraft.js';
import { getQuery } from './_query.js';
import { storedOnly } from './_lookup-traffic.js';
import { measured, sharePaid } from './_share-paid.js';
import { observeLookup } from './_traffic-policy.js';
import { icaoToIata } from '../src/lib/airport-metadata.js';
import { isOfficialFr24Enabled, isOfficialApiQuotaBlocked, recordOfficialApi402, fr24Datetime, pickFr24SummaryLeg, FR24_LEG_EARLY_MS } from './_official-fr24.js';
import { airportTz } from '../src/lib/time-format.js';
import { loadBoardsListingFlight, type BoardsListingFlight } from './_schedule-snapshots.js';
import { UNITED_HUBS } from './_hubs.js';
import { getStartOfHubDay, getHubLocalDate } from '../src/lib/hubTz.js';
import { sanitizeBoardFlights } from '../src/lib/schedule-actuals.js';
import { returnedToGate } from '../src/lib/schedule-status.js';
import { pickScheduleLeg as pickLeg, scheduleLegPhase as legPhase } from '../src/lib/flight-page.js';
import { applySightingsToBoard } from '../src/lib/reg-overlay.js';
import { awaitRegSightings, type SightingRecord } from './_reg-sightings.js';
import { applyLegEvidence, mergeLegRows } from '../src/lib/watch-leg.js';
import { normalizeFlightNum } from '../src/lib/reg-ledger.js';
import { getFr24SummaryLimitMode, reserveFr24SummaryCall } from './_cost-state.js';
import { createCountTally } from '../src/lib/count-tally.js';

const CACHE_TTL_MS = 60_000; // 1 minute
const cache = new Map<string, { data: any; ts: number }>();

function getCached(key: string): any | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) { cache.delete(key); return null; }
  return entry.data;
}
function setCache(key: string, data: any): void {
  if (cache.size > 200) { const oldest = cache.keys().next().value; if (oldest !== undefined) cache.delete(oldest); }
  cache.set(key, { data, ts: Date.now() });
}

// Rate limiting: 30 req/min per IP
const rateLimitByIp = new Map<string, number[]>();

// Count mode (FR24_SUMMARY_LIMIT_MODE unset): what enforce mode would have done differently, counted
// and logged at most once a minute (src/lib/count-tally.js).
let countTally = createCountTally('flight-times');

/** Test seam: module state (response cache, snapshot memo, rate-limit log) otherwise leaks
 *  between tests and makes them order-dependent (F138). */
export function __resetFlightTimesCache(): void {
  cache.clear();
  rateLimitByIp.clear();
  snapshotMemo.clear();
  countTally = createCountTally('flight-times');
}
export function getClientIp(req: VercelRequest): string {
  const realIp = req.headers?.['x-real-ip'];
  if (realIp) return Array.isArray(realIp) ? realIp[0] : realIp;
  const xff = req.headers?.['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : (typeof xff === 'string' ? xff : '');
  return raw.split(',')[0]?.trim() || 'unknown';
}
let lastRateLimitCleanup = Date.now();
function isRateLimited(req: VercelRequest): boolean {
  const now = Date.now();
  const ip = getClientIp(req);
  if (!rateLimitByIp.has(ip)) rateLimitByIp.set(ip, []);
  const ipLog = rateLimitByIp.get(ip)!;
  while (ipLog.length && ipLog[0] < now - 60_000) ipLog.shift();
  if (ipLog.length >= 30) return true;
  ipLog.push(now);
  // Evict stale IPs every 5 minutes
  if (now - lastRateLimitCleanup > 300_000) {
    lastRateLimitCleanup = now;
    for (const [k, v] of rateLimitByIp) {
      while (v.length && v[0] < now - 60_000) v.shift();
      if (!v.length) rateLimitByIp.delete(k);
    }
  }
  return false;
}

function corsHeaders(req: VercelRequest): Record<string, string> {
  const origin = req.headers?.origin || '';
  const allowed = origin === 'https://theblueboard.co' || /^http:\/\/localhost(:\d+)?$/.test(origin as string);
  return {
    'Access-Control-Allow-Origin': allowed ? (origin as string) : 'https://theblueboard.co',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

export function normalizeFlightNumber(raw: string | string[]): string {
  const str = Array.isArray(raw) ? raw[0] : (raw || '');
  let q = String(str).trim().toUpperCase().replace(/\s+/g, '');
  if (q.startsWith('UA') && !q.startsWith('UAL')) q = 'UAL' + q.slice(2);
  if (/^\d{1,4}$/.test(q)) q = 'UAL' + q;
  return q;
}

export function epochToISO(epoch: number | undefined | null): string {
  if (!epoch) return '';
  return new Date(epoch * 1000).toISOString();
}

// FR24 Official API flight-summary tier. Returns a result payload or null — never writes the
// response itself, so the caller can continue down the fallback chain. `schedDepMs` is the
// scheduled departure of the leg the hub boards resolved, when there is one: FR24 legs that
// started well before it are an earlier day's flight and are rejected (F0). `clientKey` is the
// address the per-address limits use; `outcome.addressLimited` is set when this address's
// per-address limit (not the shared ceiling) kept the call from being made, and
// `outcome.callFailed` when the call was made but FR24 did not answer (an error status, a network
// failure, a timeout or an unreadable body).
async function fetchFr24Summary(
  flight: string,
  schedDepMs: number | null = null,
  clientKey = 'unknown',
  outcome: { addressLimited?: boolean; callFailed?: boolean; credits: number },
): Promise<any | null> {
  if (!process.env.FR24_API_TOKEN) return null;
  // Paid official API: honour the operator kill switch (SCHEDULE_OFFICIAL_FALLBACK_ENABLED=false).
  if (!isOfficialFr24Enabled()) return null;
  // F038: honour the shared cross-instance 402 quota block before spending a call — this tier used
  // to gate solely on the kill switch and ignore a credit-exhaustion block recorded by any other
  // official-API caller (schedule.ts, fr24-flight, aircraft-history). Skips straight to the next
  // fallback tier (schedule-cache) via the null return, same as any other tier failure.
  if (await isOfficialApiQuotaBlocked()) return null;
  // The limits on flight-summary calls (api/_cost-state.ts): the shared daily ceiling and the
  // per-address limit. With them enforced (FR24_SUMMARY_LIMIT_MODE=enforce), when either is reached
  // this tier steps aside and the boards answer alone, exactly as for an officialFallback=0 caller.
  // In ceiling mode only the daily ceiling does so. In count mode (the default) the call is only
  // counted.
  const refusal: { refusedBy?: 'ceiling' | 'address' } = {};
  const booking = await reserveFr24SummaryCall(clientKey, refusal);
  if (!booking) {
    if (refusal.refusedBy === 'address') outcome.addressLimited = true;
    return null;
  }
  try {
    // Convert UAL2221 -> UA2221 for FR24
    const fr24Flight = flight.replace('UAL', 'UA');
    const now = new Date();
    const from = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const to = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const resp = await fetch(
      `https://fr24api.flightradar24.com/api/flight-summary/light?flights=${encodeURIComponent(fr24Flight)}&flight_datetime_from=${fr24Datetime(from)}&flight_datetime_to=${fr24Datetime(to)}`,
      {
        signal: controller.signal,
        headers: {
          'Authorization': `Bearer ${process.env.FR24_API_TOKEN}`,
          'Accept': 'application/json',
          'Accept-Version': 'v1',
        },
      }
    );
    clearTimeout(timeout);
    booking.settle(resp.status); // counted once FR24 answers; a 5xx gives the place back
    if (!resp.ok) {
      measured('flight-times', resp.status);
      outcome.callFailed = true;
      if (resp.status === 402) {
        const body = await resp.text().catch(() => '');
        recordOfficialApi402(body || 'flight-times 402');
      }
      return null;
    }
    const data = await resp.json();
    outcome.credits = measured('flight-times', resp.status, data);
    // F0: never `flights[0]` — that is whichever leg last OPERATED, usually yesterday's.
    const picked = pickFr24SummaryLeg((data as any)?.data || [], { nowMs: now.getTime(), schedDepMs });
    if (!picked) return null;
    const f = picked.leg;
    const originIata = f.orig_icao ? icaoToIata(f.orig_icao) : '';
    const destIata = (f.dest_icao_actual || f.dest_icao) ? icaoToIata(f.dest_icao_actual || f.dest_icao) : '';
    // A closed track after taxi-out or a gate return is not a landing.
    if (f.flight_ended && !f.datetime_landed) return null;
    const landed = !!f.datetime_landed;
    return {
      success: true,
      flight: fr24Flight,
      origin: { iata: originIata, name: '', terminal: '', gate: '', tz: airportTz(originIata) },
      destination: { iata: destIata, name: '', terminal: '', gate: '', tz: airportTz(destIata) },
      departure: {
        gate: { scheduled: '', estimated: '', actual: '' },
        takeoff: {
          scheduled: '',
          estimated: '',
          actual: f.datetime_takeoff || '',
        },
      },
      arrival: {
        landing: {
          scheduled: '',
          estimated: '',
          actual: f.datetime_landed || '',
        },
        gate: { scheduled: '', estimated: '', actual: '' },
      },
      aircraft: f.type || '',
      registration: f.reg || f.registration || '',
      status: landed ? 'landed' : 'en-route',
      cancelled: false,
      diverted: !!(f.dest_icao_actual && f.dest_icao && f.dest_icao !== f.dest_icao_actual),
      // flight-summary/light carries no scheduled or estimated times at all: say so, rather
      // than let a client read the empty gate fields as "no schedule exists" (F1).
      timesUnavailable: true,
      source: 'fr24',
      cached: false,
    };
  } catch (e) {
    measured('flight-times', 0);
    booking.release(); // no answer (network error, timeout): not counted; no effect once counted
    outcome.callFailed = true;
    return null;
  }
}

// Schedule snapshot tier: the hub boards already carry scheduled/estimated/real times server-side
// (api/schedule.ts caches + api/_schedule-snapshots.ts persistence). Reads only the durable
// snapshot layer (shared across lambdas); no upstream calls.
//
// A board row is ~1 KB but a board is ~300 KB, and there are 18 boards a day. Until Nov 2026 each
// lookup read every board it might need, whole, one request per board (src/lib/snapshot-read.js has
// the Nov 16 burst that caused). Now each day's boards are ONE query that returns only the boards
// listing the flight, cut to its rows. The answer is memoised per instance for a minute, and an
// in-flight read is shared, so a burst of polls for one flight costs one read. A read that failed
// is not memoised: the next lookup asks again rather than treating "no answer" as "no flight".
const SNAPSHOT_MEMO_TTL_MS = 60_000;
const SNAPSHOT_MEMO_MAX = 200;
const snapshotMemo = new Map<string, { p: Promise<BoardsListingFlight>; ts: number }>();
function loadBoardsMemo(keys: string[], flightNum: string): Promise<BoardsListingFlight> {
  const memoKey = `${flightNum}|${keys.join(',')}`;
  const hit = snapshotMemo.get(memoKey);
  if (hit && Date.now() - hit.ts <= SNAPSHOT_MEMO_TTL_MS) return hit.p;
  if (snapshotMemo.size >= SNAPSHOT_MEMO_MAX) {
    const oldest = snapshotMemo.keys().next().value;
    if (oldest !== undefined) snapshotMemo.delete(oldest);
  }
  const p = loadBoardsListingFlight(keys, flightNum).catch(() => ({ boards: new Map(), failed: true }));
  const entry = { p, ts: Date.now() };
  snapshotMemo.set(memoKey, entry);
  void p.then((result) => {
    if (result.failed && snapshotMemo.get(memoKey) === entry) snapshotMemo.delete(memoKey);
  });
  return p;
}

/** Several people can wait on one refresh: reads this close together still share an answer. */
const FRESH_SHARE_MS = 3_000;
function forgetBoards(flightNum: string): void {
  for (const [key, entry] of snapshotMemo) {
    if (key.startsWith(`${flightNum}|`) && Date.now() - entry.ts > FRESH_SHARE_MS) snapshotMemo.delete(key);
  }
}

/** A batch of boards could not be read: the schedule tier cannot say which leg this is. */
class BoardsUnavailableError extends Error {
  constructor() {
    super('schedule boards could not be read');
    this.name = 'BoardsUnavailableError';
  }
}

export type ScheduleLegPhase = 'active' | 'recent' | 'upcoming' | 'landed';
export interface ScheduleLeg { row: any; boardUpdatedAt?: number; boardsReadAt?: number[]; gateUpdatedAt?: { departure: number; arrival: number }; dir: 'departures' | 'arrivals'; schedDep: number; off: number; }

/** Where a board row's leg is at `nowSec`. Boards can be an hour stale, so a leg whose times say
 *  it should be flying counts as active even before a real departure lands in the snapshot. */
export function scheduleLegPhase(row: any, nowSec: number): { phase: ScheduleLegPhase; depSec: number; arrSec: number } {
  return legPhase(row, nowSec);
}

// The flight page and watched flights must pick the same dated instance.
export function pickScheduleLeg(legs: ScheduleLeg[], nowSec: number, sighting?: SightingRecord | null): ScheduleLeg | null {
  return pickLeg(legs, nowSec, sighting);
}

type BoardRead = { hub: string; dir: 'departures' | 'arrivals'; off: number };

/** Board reads for today-relative day offsets, optionally only the hub days that ARE `dateParam`. */
function offsetReads(offsets: number[], dateParam = ''): BoardRead[] {
  const reads: BoardRead[] = [];
  for (const off of offsets) {
    for (const dir of ['departures', 'arrivals'] as const) {
      for (const hub of UNITED_HUBS) {
        if (dateParam) {
          const d = getHubLocalDate(hub, getStartOfHubDay(hub, off) * 1000);
          if (`${d.year}-${d.month}-${d.day}` !== dateParam) continue;
        }
        reads.push({ hub, dir, off });
      }
    }
  }
  return reads;
}

/** The boards that can hold the leg scheduled to depart at `depSec`: each hub's departures board
 *  for the hub day containing it, and its arrivals boards for that day and the next (a red-eye lands
 *  on the destination's next day). */
export function pinnedLegReads(depSec: number): BoardRead[] {
  const reads: BoardRead[] = [];
  for (const hub of UNITED_HUBS) {
    for (let off = -2; off <= 2; off++) {
      if (depSec >= getStartOfHubDay(hub, off) && depSec < getStartOfHubDay(hub, off + 1)) {
        reads.push({ hub, dir: 'departures', off }, { hub, dir: 'arrivals', off }, { hub, dir: 'arrivals', off: off + 1 });
        break;
      }
    }
  }
  return reads;
}

/** A `dep` query value (epoch seconds or ISO) → epoch seconds within four days of now, else 0. */
export function parseDepParam(raw: unknown, nowSec: number): number {
  if (typeof raw !== 'string' || !raw.trim()) return 0;
  const v = raw.trim();
  const sec = /^\d{9,11}$/.test(v) ? Number(v) : Math.floor(Date.parse(v) / 1000);
  if (!Number.isFinite(sec) || Math.abs(sec - nowSec) > 4 * 86400) return 0;
  return sec;
}

/** Between legs this far apart, a pinned `dep` names the nearer one; further, neither. */
const PINNED_LEG_TOLERANCE_SEC = 2 * 3600;

async function collectScheduleLegs(
  flightNum: string,
  plan: BoardRead[],
  origin = '',
  nowSec = Math.floor(Date.now() / 1000),
  sightings: Map<string, SightingRecord> = new Map(),
): Promise<ScheduleLeg[]> {
  const keyed = plan.map((read) => ({ ...read, key: `agg:${read.hub}:${read.dir}:${getStartOfHubDay(read.hub, read.off)}` }));
  const { boards, failed } = await loadBoardsMemo(keyed.map((read) => read.key), flightNum);
  // A board the read never reached may be the one with the leg in the air. Answering from the
  // others (or walking on to tomorrow's boards, as an empty answer does) could name the wrong leg.
  if (failed) throw new BoardsUnavailableError();
  const reads = keyed.map(({ key, dir, off }) => {
    const snapshot = boards.get(key) ?? null;
    return {
      dir,
      off,
      boardUpdatedAt: snapshot?.refreshedAt || 0,
      // v1.11.3: these rows come straight from the persisted snapshot — /api/schedule's serve
      // pass never sees them, and the watch-alerts cron reads them through here. A real time
      // still in the future is not an arrival, and a date-shifted earlier leg is not this
      // flight: either one would push a false "Landed".
      //
      // v1.12.0: the same seen-airborne override /api/schedule serves with. A "Likely Canceled"
      // row the live feed saw fly reads departed here too — the watch cron resolves flights
      // through this tier, and an unconfirmed cancellation must never become a push.
      rows: applySightingsToBoard(
        {
          dir,
          flights: sanitizeBoardFlights(
            (Array.isArray(snapshot?.data?.flights) ? snapshot.data.flights : []).filter(
              (f: any) => String(f?.identification?.number?.default || '').toUpperCase() === flightNum
                && (!origin || String(f?.airport?.origin?.code?.iata || '').toUpperCase() === origin)
            ),
            nowSec,
          ).flights as any[],
        },
        sightings,
        nowSec * 1000,
        { dir },
      ).flights as any[],
    };
  });
  // One leg per scheduled departure. The origin hub's departures row is the base (it has the
  // departure gate); the same leg's arrivals row — the only one that ever advances to landed —
  // lends its arrival times, its further-along status and its destination gate (mergeLegRows).
  // Before Oct 4 2026 it lent only the gate, so a hub-to-hub watch never saw "landed".
  const byDep = new Map<number, ScheduleLeg>();
  for (const { rows, dir, off, boardUpdatedAt } of reads.sort((a, b) => (a.dir === b.dir ? 0 : a.dir === 'departures' ? -1 : 1))) {
    for (const row of rows) {
      const schedDep = row?.time?.scheduled?.departure || 0;
      const existing = byDep.get(schedDep);
      if (!existing) { byDep.set(schedDep, { row, dir, schedDep, off, boardUpdatedAt, boardsReadAt: [boardUpdatedAt] }); continue; }
      if (dir === 'arrivals' && existing.dir === 'departures') {
        // A merged time is only as fresh as its oldest contributing board.
        const sameRoute = existing.row?.airport?.destination?.code?.iata === row?.airport?.destination?.code?.iata &&
          existing.row?.airport?.origin?.code?.iata === row?.airport?.origin?.code?.iata;
        // Preserve the oldest clock for the whole flight. For a transfer, use
        // the observation behind each gate time. An old arrival board at the
        // final destination says nothing about a fresh departure at the hub.
        const depAt = existing.gateUpdatedAt?.departure ?? existing.boardUpdatedAt ?? 0;
        const priorArrAt = existing.gateUpdatedAt?.arrival ?? existing.boardUpdatedAt ?? 0;
        const merged = mergeLegRows(existing.row, row) as {
          time: Record<string, Partial<Record<'departure' | 'arrival', number>>>;
        };
        const gateAt = (end: 'arrival' | 'departure', prior: number) => {
          if (!sameRoute || !prior || !boardUpdatedAt) return 0;
          // A scheduled time matching a live estimate isn't a new observation
          // of that estimate. Require the same kind and the same timestamp.
          const kind = ['real', 'estimated', 'scheduled'].find(k => Number(merged.time?.[k]?.[end]) > 0);
          if (!kind) return 0;
          const value = merged.time[kind][end];
          return Math.max(existing.row.time?.[kind]?.[end] === value ? prior : 0,
            row.time?.[kind]?.[end] === value ? boardUpdatedAt : 0);
        };
        existing.gateUpdatedAt = { departure: gateAt('departure', depAt), arrival: gateAt('arrival', priorArrAt) };
        existing.boardUpdatedAt = sameRoute ? Math.min(existing.boardUpdatedAt || 0, boardUpdatedAt) : 0;
        existing.row = merged;
        existing.boardsReadAt = [...(existing.boardsReadAt ?? []), boardUpdatedAt].sort((a, b) => b - a);
      }
    }
  }
  return [...byDep.values()];
}

function scheduleLegPayload(flightNum: string, { row: match, boardUpdatedAt, gateUpdatedAt, boardsReadAt }: ScheduleLeg) {
  const time = match.time || {};
  const generic = match.status?.generic?.status || {};
  const originIata = match.airport?.origin?.code?.iata || '';
  const destIata = match.airport?.destination?.code?.iata || '';
  return {
    success: true,
    flight: flightNum,
    origin: {
      iata: originIata,
      name: match.airport?.origin?.name || '',
      terminal: match.airport?.origin?.info?.terminal || '',
      gate: match.airport?.origin?.info?.gate || '',
      tz: airportTz(originIata),
    },
    destination: {
      iata: destIata,
      name: match.airport?.destination?.name || '',
      terminal: match.airport?.destination?.info?.terminal || '',
      gate: match.airport?.destination?.info?.gate || '',
      tz: airportTz(destIata),
    },
    departure: {
      gate: {
        scheduled: epochToISO(time.scheduled?.departure),
        estimated: epochToISO(time.estimated?.departure),
        actual: epochToISO(time.real?.departure),
      },
      takeoff: { scheduled: '', estimated: '', actual: '' },
    },
    arrival: {
      landing: { scheduled: '', estimated: '', actual: '' },
      gate: {
        scheduled: epochToISO(time.scheduled?.arrival),
        estimated: epochToISO(time.estimated?.arrival),
        actual: epochToISO(time.real?.arrival),
      },
    },
    aircraft: match.aircraft?.model?.text || match.aircraft?.model?.code || '',
    registration: match.aircraft?.registration || '',
    status: returnedToGate(match.status) ? 'returned-to-gate' : generic.text || '',
    cancelled: match.status?.generic?.type === 'canceled' || generic.text === 'canceled',
    diverted: !!generic.diverted,
    source: 'schedule-cache',
    boardUpdatedAt,
    ...(gateUpdatedAt ? { gateUpdatedAt } : {}),
    // Every board behind this answer, newest first: which of two answers is later. The gate clocks
    // above say how old each TIME is, and a new board can turn those back (a cancellation without times).
    ...(boardsReadAt ? { boardsReadAt } : {}),
    cached: false,
  };
}

async function fetchScheduleCacheTimes(
  flight: string,
  dateParam = '',
  origin = '',
  depSec = 0,
  sightings: Map<string, SightingRecord> = new Map(),
): Promise<{ sched: any | null; unavailable: boolean }> {
  const flightNum = flight.replace('UAL', 'UA');
  const nowSec = Math.floor(Date.now() / 1000);
  const sighting = sightings.get(normalizeFlightNum(flightNum) || flightNum) || null;
  const answer = (sched: any | null) => ({ sched, unavailable: false });
  try {
    let legs: ScheduleLeg[];
    if (depSec) {
      // A pinned leg: that scheduled departure (the nearest within two hours) or nothing.
      legs = (await collectScheduleLegs(flightNum, pinnedLegReads(depSec), origin, nowSec, sightings))
        .filter((leg) => Math.abs(leg.schedDep - depSec) <= PINNED_LEG_TOLERANCE_SEC)
        .sort((a, b) => Math.abs(a.schedDep - depSec) - Math.abs(b.schedDep - depSec));
      return answer(legs.length ? scheduleLegPayload(flightNum, legs[0]) : null);
    }
    if (dateParam) {
      // F005/F013: each hub reads only the offset whose hub-local date is the one asked for.
      legs = await collectScheduleLegs(flightNum, offsetReads([0, 1, -1], dateParam), origin, nowSec, sightings);
    } else {
      // Today's boards, both directions: the destination hub's arrivals board carries a leg that
      // left the origin hub "yesterday" (a red-eye past midnight).
      legs = await collectScheduleLegs(flightNum, offsetReads([0]), origin, nowSec, sightings);
      let best = pickScheduleLeg(legs, nowSec, sighting);
      let phase = best ? scheduleLegPhase(best.row, nowSec).phase : null;
      // Only an upcoming leg (or nothing) is left today: yesterday's board may still hold the one
      // in the air — a red-eye out of a hub to a non-hub never appears on today's boards.
      if (!best || phase === 'upcoming' || phase === 'landed') {
        legs = legs.concat(await collectScheduleLegs(flightNum, offsetReads([-1]), origin, nowSec, sightings));
        best = pickScheduleLeg(legs, nowSec, sighting);
        phase = best ? scheduleLegPhase(best.row, nowSec).phase : null;
      }
      // No leg on today's boards at all: the next occurrence is tomorrow's. Today's LANDED leg
      // keeps answering until the hub day rolls over, as it always has. (The watch cron no longer
      // depends on this: a watch is pinned to one leg and asks for it by `dep`.)
      if (!legs.some((leg) => leg.off === 0) && (!best || phase === 'landed')) {
        legs = legs.concat(await collectScheduleLegs(flightNum, offsetReads([1]), origin, nowSec, sightings));
      }
    }
    const best = pickScheduleLeg(legs, nowSec, sighting);
    return answer(best ? scheduleLegPayload(flightNum, best) : null);
  } catch (e: any) {
    // The failed read already logged its one line (loadBoardsListingFlight).
    if (e instanceof BoardsUnavailableError) return { sched: null, unavailable: true };
    console.warn('flight-times schedule-cache lookup failed:', e?.message || e);
  }
  return answer(null);
}

const PRE_DEPARTURE_STATUS = /^(|expected|scheduled|estimated|unknown|on ?time|delayed)$/i;

/** A recorded takeoff (or pushback) outranks a status word that has not caught up (live audit
 *  Sep 28 2026, D1): AeroDataBox held UA1215 at 'expected' — real.departure null — for a leg that
 *  had been airborne for two hours. Only pre-departure words are rewritten; a cancelled leg, a
 *  leg with an arrival actual, and any other status text pass through untouched. */
export function normalizeLegStatus(payload: any): any {
  if (!payload || payload.cancelled) return payload;
  const takeoff = payload.departure?.takeoff?.actual;
  const out = payload.departure?.gate?.actual;
  if (!takeoff && !out) return payload;
  if (payload.arrival?.landing?.actual || payload.arrival?.gate?.actual) return payload;
  if (!PRE_DEPARTURE_STATUS.test(String(payload.status || '').trim())) return payload;
  return { ...payload, status: takeoff ? 'en-route' : 'departed' };
}

/** Overlay FR24's live facts for the SAME leg onto the board's schedule. The board keeps every
 *  gate time (what My Flights, the connection checker and the risk model read); FR24 adds what
 *  only a tracker knows — takeoff/landing actuals, the tail once assigned, airborne/landed. */
export function mergeFr24IntoSchedule(sched: any, fr24: any): any {
  if (!fr24) return sched;
  const sameRoute = (!sched.origin.iata || !fr24.origin.iata || sched.origin.iata === fr24.origin.iata);
  if (!sameRoute) return sched;
  return {
    ...sched,
    departure: { ...sched.departure, takeoff: { ...sched.departure.takeoff, actual: fr24.departure.takeoff.actual || sched.departure.takeoff.actual } },
    arrival: { ...sched.arrival, landing: { ...sched.arrival.landing, actual: fr24.arrival.landing.actual || sched.arrival.landing.actual } },
    destination: fr24.diverted && fr24.destination.iata
      ? { ...sched.destination, iata: fr24.destination.iata, gate: '', terminal: '', tz: fr24.destination.tz }
      : sched.destination,
    aircraft: sched.aircraft || fr24.aircraft,
    registration: fr24.registration || sched.registration,
    status: sched.cancelled ? sched.status : fr24.status,
    diverted: sched.diverted || fr24.diverted,
    source: 'schedule-cache+fr24',
  };
}

/** The 404 body, and the response-cache entry that stands for it. */
const NOT_FOUND = Object.freeze({
  success: false,
  error: 'No flight data available',
  reason: 'schedule-cache and fr24 tiers unavailable',
});

// Resolve a flight through the schedule boards and FR24, and write the response.
//
// Boards first (F0/F1): they are free, they know TONIGHT's leg before it departs, and they carry
// the gate times every consumer needs. FR24 is then asked only about that leg, and only once it
// could have started — an hour before its departure — so a not-yet-departed flight never pays for
// (or is answered with) the previous day's leg.
async function respondFromChain(res: VercelResponse, flight: string, cacheKey: string, dateParam = '', allowOfficial = true, origin = '', depSec = 0, clientKey = 'unknown', fresh = false, stored = false) {
  // allowOfficial=false lets a caller (e.g. api/cron/watch-alerts.ts) skip the paid FR24 official
  // API tier entirely and resolve only from the free schedule-snapshot cache.
  //
  // Waited for (bounded): a cold lambda must not resolve a seen-flying flight as Likely Canceled,
  // nor miss the airborne / on-the-ground evidence a watch alert is built from.
  const sightings = await awaitRegSightings(2000);
  const { sched, unavailable } = await fetchScheduleCacheTimes(flight, dateParam, origin, depSec, sightings);
  let result: any = sched;
  // Set when this address's per-address limit kept FR24 out of the answer: the answer is then for
  // this visitor only, neither remembered here nor kept by the network cache, so other visitors
  // still get FR24's part. `callFailed`: FR24 was asked and did not answer (see fetchFr24Summary).
  const fr24Outcome: { addressLimited?: boolean; callFailed?: boolean } = {};
  if (allowOfficial) {
    const schedDepMs = sched ? Date.parse(sched.departure.gate.scheduled) : NaN;
    const legStarted = !sched
      || !Number.isFinite(schedDepMs)
      || !!sched.departure.gate.actual
      || Date.parse(sched.departure.gate.estimated || sched.departure.gate.scheduled) - Date.now() <= FR24_LEG_EARLY_MS;
    // A pinned leg the boards do not hold is not answered from FR24's guess at "the" leg.
    if (legStarted && !sched?.cancelled && !(depSec && !sched)) {
      const paid = await sharePaid('flight-times', cacheKey + ':' + schedDepMs, async () => {
        const outcome: typeof fr24Outcome & { credits: number } = { credits: 0 };
        const data = await fetchFr24Summary(flight, Number.isFinite(schedDepMs) ? schedDepMs : null, clientKey, outcome);
        return { data, outcome, credits: outcome.credits };
      });
      Object.assign(fr24Outcome, paid.outcome);
      const fr24 = paid.data && { ...paid.data };
      result = sched ? mergeFr24IntoSchedule(sched, fr24) : fr24;
    }
  }
  // An origin-pinned lookup answers about THAT leg or not at all (D2).
  if (result && origin && result.origin?.iata && result.origin.iata !== origin) result = null;
  result = normalizeLegStatus(result);
  // The live feed's word on THIS leg: airborne → departed, then on the ground at the destination →
  // landed. Only ever an upgrade (src/lib/watch-leg.js applyLegEvidence).
  const flightKey = normalizeFlightNum(flight) || flight.replace('UAL', 'UA');
  result = applyLegEvidence(result, sightings.get(flightKey), Date.now());
  // Supplemental display only. Never generate a swap alert, paid journey
  // lookup or a tracking observation from a scheduled aircraft.
  if (result && !result.registration && !result.cancelled && !result.diverted &&
      !result.departure?.gate?.actual && !result.departure?.takeoff?.actual && !result.arrival?.gate?.actual &&
      !/depart|landed|arrived|airborne|en.route/i.test(result.status || '')) {
    const now = Date.now();
    const dep = Date.parse(result.departure?.gate?.scheduled) / 1000;
    if (dep > now / 1000 && dep <= now / 1000 + 48 * 3600 && result.aircraft) {
      const { plans } = await flightRoster(now);
      const plan = aircraftPlan(plans, loadFleet(), {
        flight: flightKey, from: result.origin?.iata, to: result.destination?.iata,
        dep, model: result.aircraft, text: result.aircraft, now: now / 1000,
      });
      if (plan) result = { ...result, plannedAircraft: plan };
    }
  }
  // A request-specific downgrade must never fill either shared cache, even
  // with a negative answer. Preserve a board timeout as a retryable failure.
  if (stored && result) return res.status(200).json(result);
  if (stored && !unavailable) {
    return res.status(429).json({ success: false, error: 'Live lookup deferred', reason: 'STORED_ONLY' });
  }
  if (result && (unavailable || fr24Outcome.addressLimited)) {
    // The boards could not be read, so this is FR24's word alone (no gate times): fine for this
    // visitor, but not worth keeping for the next one — the boards may answer a second from now.
    // (Or the board's word alone for one address at its per-address limit, see fr24Outcome.)
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(result);
  }
  if (result) {
    setCache(cacheKey, result);
    res.setHeader('Cache-Control', fresh ? 'no-store' : 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json(result);
  }
  if (unavailable) {
    // Not a 404: the flight may well be on the boards. Every caller already keeps what it last
    // had on a failed lookup (My Flights, the watch cron) and asks again.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', '30');
    return res.status(503).json({
      success: false,
      error: 'Flight times are taking too long to load. Try again in a minute.',
      reason: 'schedule boards did not answer in time',
    });
  }
  // Count mode (the default) and ceiling mode: the answer as before this memory existed, kept
  // nowhere and sent with no cache header. Only the answers enforce mode would have remembered
  // (below: not after a failed call, nor one cut short for one address) are counted.
  if (getFr24SummaryLimitMode() !== 'enforce') {
    if (!fr24Outcome.callFailed && !fr24Outcome.addressLimited) {
      countTally.add('remembered a not-found answer for a minute');
    }
    return res.status(404).json({ ...NOT_FOUND });
  }
  // Enforce mode: remembered for a minute like a found leg, under the same key, so a repeat of the
  // same lookup is answered here (and by the network cache) instead of asking FR24 again. A
  // remembered answer is sent again with a fresh 60-second network-cache life, so a visitor can see
  // a "not found" up to about two minutes old; a flight that appears on a board or in FR24 is found
  // after that.
  // Only when FR24 answered that it has no such leg, or was rightly not asked (officialFallback=0,
  // switched off, a pinned leg the boards do not hold, the daily ceiling): a call that failed says
  // nothing about the flight, so that 404 is kept by no cache and the next request asks again.
  if (fr24Outcome.addressLimited || fr24Outcome.callFailed) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).json({ ...NOT_FOUND });
  }
  setCache(cacheKey, NOT_FOUND);
  res.setHeader('Cache-Control', 's-maxage=60');
  return res.status(404).json({ ...NOT_FOUND });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const cors = corsHeaders(req);
  for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const rawFlight = getQuery(req).flight as string;
  if (!rawFlight) return res.status(400).json({ success: false, error: 'Missing flight parameter' });

  const flight = normalizeFlightNumber(rawFlight);
  if (!/^UAL\d{1,5}[A-Z]?$/i.test(flight)) {
    return res.status(400).json({ success: false, error: 'Invalid flight number' });
  }

  // Optional date dimension (F005/F013): YYYY-MM-DD (flight's local date). Lets a
  // caller resolve tomorrow's scheduled leg instead of today's completed one.
  // Anything malformed is ignored (treated as "today or next occurrence").
  const rawDate = getQuery(req).date;
  const dateParam = (typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) ? rawDate : '';

  // officialFallback=0 skips the paid FR24 official-API tier (used by the watch-alerts cron so a
  // background diff never burns FR24 credits). Default on for interactive callers.
  const allowOfficial = String(getQuery(req).officialFallback ?? '1').toLowerCase() !== '0';

  // Optional origin hint (D2): the leg departing this airport. Validated like the flight number
  // — it is part of the cache key.
  const rawFrom = getQuery(req).from;
  const origin = typeof rawFrom === 'string' ? rawFrom.trim().toUpperCase() : '';
  if (origin && !/^[A-Z]{3}$/.test(origin)) {
    return res.status(400).json({ success: false, error: 'Invalid from parameter' });
  }

  // Optional scheduled-departure pin: that leg or a 404. Anything malformed or more than four days
  // from now is ignored, like `date`.
  const pinnedDep = parseDepParam(getQuery(req).dep, Math.floor(Date.now() / 1000));

  // The official-tier flag is part of the key (F138): an officialFallback=0 caller (the watch cron)
  // must never be handed an answer the paid tier produced for somebody else.
  const cacheKey = `ft:${flight}:${dateParam}:${origin}:${pinnedDep || ''}:${allowOfficial ? 1 : 0}`;
  // fresh=1: a connection check waiting for a board it just asked for reads the stored copy, past
  // the minute-long memories. Boards only, so repeating it can never spend a paid call.
  const fresh = !allowOfficial && getQuery(req).fresh === '1';
  const cached = fresh ? null : getCached(cacheKey);
  if (allowOfficial && cached) observeLookup(req, 'flight-times', null, flight, true);
  if (cached === NOT_FOUND) {
    // A fresh 60-second network-cache life on an answer up to a minute old: see respondFromChain.
    res.setHeader('Cache-Control', 's-maxage=60');
    return res.status(404).json({ ...NOT_FOUND });
  }
  if (cached) {
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ ...cached, cached: true });
  }

  if (isRateLimited(req)) {
    return res.status(429).json({ success: false, error: 'Rate limited' });
  }

  if (fresh) forgetBoards(flight.replace('UAL', 'UA'));
  const stored = allowOfficial && storedOnly(req, res, 'flight-times', flight);
  return await respondFromChain(res, flight, cacheKey, dateParam, allowOfficial && !stored, origin, pinnedDep, getClientIp(req), fresh, stored);
}
