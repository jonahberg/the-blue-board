// The flight page's data — one United flight number, from stored data only.
// GET /api/flight?ident=UA929   (ua929, UA 929, UAL929 and 929 are accepted; anything else → 400)
//     [&from=ORD&to=IAH&date=2026-12-10]  one leg of the number (src/lib/flight-leg.js): the archive's
//     key, all three or none. With it the payload is that leg or not-found, never another leg.
//
// → 200 { v, ident, status: 'ok' | 'not-found' | 'unavailable', servedAt,
//         leg: { row, source: 'board'|'history', dir, hub, serviceDate, boardAt } | null,
//         aircraft: {...} | null,
//         history: { origin, dest, today, rows: [...] } | null,
//         tail: { reg, rows: [...] } | null,
//         lastSeen: { date, origin, dest } | null,
//         legs: [{ from, to, date, dep, selected }],   the number's legs, yesterday → tomorrow
//         asked: { from, to, date } | null }            the leg the address named
//   `leg.row` is the board's own row for the leg "now" (merged across its departures and arrivals
//   boards, sightings overlay applied), trimmed; the page words it with src/lib/flight-verdict.js.
//   A well-formed number we do not have is `status: 'not-found'` (200, briefly cached) — never a
//   404 page and never an invented flight. A database failure is `status: 'unavailable'`.
//
// ZERO PER-REQUEST COST, BY CONSTRUCTION. Crawlers load flight pages and the schedule provider is
// metered, so this function only READS what the site already stores:
//   1. flight_history (the archive, sql/021) for the number — one primary-key range read, memoized
//      per number for a minute; for the tail's recent legs — one read narrowed by date; a number
//      with no archive rows answers not-found without reading anything else, unless the address
//      names a leg a board can hold (below);
//   2. schedule snapshot rows (hub boards), through the same loadScheduleSnapshot() /api/hub-board
//      uses: only boards this function keeps — each hub's departures for yesterday through
//      tomorrow and its arrivals for yesterday through the day after (BOARD_KEYS_MAX = 63) — each
//      memoized for 5 minutes, or one minute for imminent departures. The memo is shared by
//      board key across all flight numbers, with at most one read per key per minute, whatever
//      visitors ask for; a leg that names no hub, or a day no kept board covers, reads none;
//   3. the reg_sightings cache (awaitRegSightings, the read-only overlay /api/irops uses);
//   4. the Starlink roster from the stored tracker snapshot (starlink_snapshot, one JSON path), or
//      the committed public/data/starlink.json; and public/data/fleet.json from the bundle.
// It never imports api/schedule.ts, _schedule-aerodatabox.ts, _cost-state.ts, flight-times.ts,
// _official-fr24.ts or the live-feed modules, never calls fetch, never writes. The tests in
// tests/flight-api.test.js pin all of that (fetch stubbed and asserted unused, the mocked client
// records every method and allows only reads, and the import graph cannot reach a provider).
//
// Public, unauthenticated, identical for every visitor → CDN-cached 60 s + SWR. Junk query strings
// and made-up legs that bust the CDN do not multiply Supabase reads: the archive read is memoized
// per flight number, a leg's payload sits in its own bounded memo (it cannot push out a number's),
// a leg outside the days the page can show reads nothing more, and board reads have the ceiling
// above. A leg is canonical before it is a key (parseLegPin: `ord` and `ORD` are one leg).

import { createRequire } from 'node:module';
import type { VercelRequest, VercelResponse } from './_types.js';
import { getQuery } from './_query.js';
import { createRateLimiter } from './_rate-limit.js';
import { getSupabaseAdmin, loadScheduleSnapshot, type PersistedScheduleSnapshot } from './_schedule-snapshots.js';
import { awaitRegSightings, type SightingRecord } from './_reg-sightings.js';
import { normalizeFlightNum } from '../src/lib/reg-ledger.js';
import { HUB_TZ, getStartOfHubDay } from '../src/lib/hubTz.js';
import { localDate } from '../src/lib/flight-history.js';
import { applyVerifiedStarlinkOverrides } from '../src/lib/starlink-overrides.js';
import { addDays, HISTORY_WINDOW_DAYS, parseFlightIdent, pickScheduleLeg, sortTailLegs } from '../src/lib/flight-page.js';
import { archiveRowLeg, boardRowLeg, boardRowServiceDate, legIs, legMatches, legQuery, parseLegPin } from '../src/lib/flight-leg.js';
import { laterDepartures } from '../src/lib/flight-page-options.js';
import { airportTz } from '../src/lib/time-format.js';
import {
  HISTORY_COLUMNS,
  TAIL_COLUMNS,
  aircraftFacts,
  boardHubFor,
  boardKeysForLeg,
  boardRowForLeg,
  historyLegs,
  indexStarlinkRoster,
  legChoices,
  legRegistration,
  pickCurrentLeg,
  trimBoardRow,
} from '../src/lib/flight-page-data.js';

const isRateLimited = createRateLimiter('flight', 30);

export const OK_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=30';
export const NOT_FOUND_CACHE_CONTROL = 'public, s-maxage=120, stale-while-revalidate=300';
export const UNAVAILABLE_CACHE_CONTROL = 'public, s-maxage=30';

export const PAYLOAD_MEMO_MS = 60_000;
export const SNAPSHOT_MEMO_MS = 5 * 60_000;
export const ROSTER_MEMO_MS = 60 * 60_000;
/** How long a cold instance waits for the sightings cache before answering without it. */
export const SIGHTINGS_WAIT_MS = 1500;
/** At most this many distinct flights' payloads are memoized per instance. */
const PAYLOAD_MEMO_MAX = 300;

const payloadMemo = new Map<string, { at: number; body: any }>();
/** One leg's payloads, apart from the numbers' so made-up legs cannot push those out. */
const legMemo = new Map<string, { at: number; body: any }>();
const LEG_MEMO_MAX = 100;
/** The archive read, per flight number: every leg of a number shares it. */
const historyMemo = new Map<string, { at: number; value: { data: any; error: any } }>();
const HISTORY_MEMO_MAX = 300;
const snapshotMemo = new Map<string, { at: number; value: PersistedScheduleSnapshot | null }>();

const HUB_CODES = Object.keys(HUB_TZ);
/** The boards this function reads at all: per hub, departures for 3 days and arrivals for 4. */
export const BOARD_KEYS_MAX = HUB_CODES.length * (3 + 4);
/** The board memo holds every kept board, plus each hub's next day at its midnight. */
const SNAPSHOT_MEMO_MAX = BOARD_KEYS_MAX + 2 * HUB_CODES.length;

/** The keys of every board this function may read at `nowSec` (BOARD_KEYS_MAX of them). */
export function boardKeysKept(nowSec: number): Set<string> {
  const now = new Date(nowSec * 1000);
  const keys = new Set<string>();
  for (const hub of HUB_CODES) {
    for (const off of [-1, 0, 1]) keys.add(`agg:${hub}:departures:${getStartOfHubDay(hub, off, now)}`);
    for (const off of [-1, 0, 1, 2]) keys.add(`agg:${hub}:arrivals:${getStartOfHubDay(hub, off, now)}`);
  }
  return keys;
}
const snapshotInFlight = new Map<string, Promise<PersistedScheduleSnapshot | null>>();
let rosterMemo: { at: number; map: Map<string, any> } | null = null;
let fleetCache: any[] | null = null;
let staticRosterCache: any[] | null = null;

/** Test seam: the module-level memos would otherwise leak across cases. */
export function __resetFlightForTests(): void {
  payloadMemo.clear();
  legMemo.clear();
  historyMemo.clear();
  snapshotMemo.clear();
  snapshotInFlight.clear();
  rosterMemo = null;
}

// Loaded lazily via createRequire, never a bare JSON import (api/starlink-data.ts explains why), in
// the exact shape that file uses (a const-bound require, a literal path) so @vercel/nft traces it;
// vercel.json `includeFiles` names both files as well, so a missed trace cannot drop them.
function loadFleet(): any[] {
  if (fleetCache) return fleetCache;
  try {
    const requireJson = createRequire(import.meta.url);
    const data = requireJson('../public/data/fleet.json');
    fleetCache = Array.isArray(data) ? data : [];
  } catch (err: any) {
    console.error('flight: fleet data unavailable:', err?.message || err);
    fleetCache = [];
  }
  return fleetCache;
}

function loadStaticRoster(): any[] {
  if (staticRosterCache) return staticRosterCache;
  try {
    const requireJson = createRequire(import.meta.url);
    const data = requireJson('../public/data/starlink.json');
    staticRosterCache = Array.isArray(data) ? data : [];
  } catch {
    staticRosterCache = [];
  }
  return staticRosterCache;
}

/** The Starlink roster the dashboard uses: the stored tracker snapshot's aircraft, else the committed list. */
async function loadRoster(supabase: any, nowMs: number): Promise<Map<string, any>> {
  if (rosterMemo && nowMs - rosterMemo.at < ROSTER_MEMO_MS) return rosterMemo.map;
  let list: any[] | null = null;
  try {
    const { data, error } = await supabase
      .from('starlink_snapshot')
      .select('aircraft:payload->aircraft')
      .eq('key', 'current')
      .limit(1);
    const aircraft = !error && Array.isArray(data) ? data[0]?.aircraft : null;
    if (Array.isArray(aircraft) && aircraft.length) list = aircraft;
  } catch {
    /* fall back to the committed roster */
  }
  const map = indexStarlinkRoster(applyVerifiedStarlinkOverrides(list || loadStaticRoster()));
  rosterMemo = { at: nowMs, map };
  return map;
}

async function readSnapshot(key: string, nowMs: number, ttl: number): Promise<PersistedScheduleSnapshot | null> {
  const hit = snapshotMemo.get(key);
  if (hit && nowMs - hit.at < ttl) return hit.value;
  const pending = snapshotInFlight.get(key);
  if (pending) return pending;
  const read = loadScheduleSnapshot(key)
    .then((value) => {
      const at = Date.now();
      for (const [k, v] of snapshotMemo) if (at - v.at >= SNAPSHOT_MEMO_MS) snapshotMemo.delete(k);
      if (snapshotMemo.size >= SNAPSHOT_MEMO_MAX) snapshotMemo.delete(snapshotMemo.keys().next().value as string);
      snapshotMemo.set(key, { at, value });
      return value;
    })
    .finally(() => snapshotInFlight.delete(key));
  snapshotInFlight.set(key, read);
  return read;
}

async function readBoards(keys: { key: string; hub: string; dir: 'departures' | 'arrivals' }[], nowMs: number, scheduledDepMs = 0) {
  const until = scheduledDepMs - nowMs;
  const imminent = until >= -60 * 60_000 && until <= 180 * 60_000;
  // Never a board outside the kept set: no request can widen what is read.
  const kept = boardKeysKept(Math.floor(nowMs / 1000));
  const boards = await Promise.all(
    keys.filter((k) => kept.has(k.key)).map(async (k) => {
      const snap = await readSnapshot(k.key, nowMs, imminent ? PAYLOAD_MEMO_MS : SNAPSHOT_MEMO_MS);
      return snap ? { dir: k.dir, hub: k.hub, data: snap.data, refreshedAt: snap.refreshedAt } : null;
    }),
  );
  return boards.filter((b): b is NonNullable<typeof b> => b !== null);
}

type Body = Record<string, any>;
type LegPin = { from: string; to: string; date: string };

function baseBody(ident: string, nowSec: number, status: string, pin: LegPin | null = null): Body {
  return { v: 1, ident, status, servedAt: nowSec, leg: null, aircraft: null, history: null, tail: null, lastSeen: null, legs: [], asked: pin };
}

const HUB_ZONES = HUB_TZ as Record<string, string>;
const isHub = (code: string) => Object.prototype.hasOwnProperty.call(HUB_ZONES, code);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400e3);

/**
 * Whether a named leg is on a day the page can show: the archive's window back, tomorrow forward.
 * A leg outside it is "no record" without another read.
 */
function legInWindow(pin: LegPin, nowSec: number): boolean {
  const utcToday = new Date(nowSec * 1000).toISOString().slice(0, 10);
  return pin.date >= addDays(utcToday, -(HISTORY_WINDOW_DAYS + 2)) && pin.date <= addDays(utcToday, 2);
}

/**
 * Whether a named leg can be on a board: one end a hub, its day from yesterday through tomorrow at
 * its origin. The boards are read for it whether or not the archive knows the route, so a row the
 * visitor just clicked never comes back as "no record".
 */
function legOnBoards(pin: LegPin, nowSec: number): boolean {
  if (!isHub(pin.from) && !isHub(pin.to)) return false;
  const tz = airportTz(pin.from) || HUB_ZONES[pin.from] || HUB_ZONES[pin.to];
  return Math.abs(daysBetween(pin.date, localDate(tz, nowSec))) <= 1;
}

/**
 * The boards that can hold a named leg: its origin hub's departures board for its day (noon UTC
 * falls inside the same calendar date at every hub), and its destination hub's arrivals boards
 * for every hub day it can land on — from the half day before to a day and a half after (a
 * Honolulu to Guam leg leaving Wednesday evening lands on Guam's Friday). The kept set filters
 * them (readBoards).
 */
function legBoardKeys(pin: LegPin) {
  const noon = Date.parse(`${pin.date}T12:00:00Z`) / 1000;
  const keys = [
    ...(isHub(pin.from) ? boardKeysForLeg({ origin: pin.from, dest: '', schedDepSec: noon, schedArrSec: 0 }) : []),
    ...(isHub(pin.to)
      ? [-12, 0, 12, 24, 36].flatMap((h) => boardKeysForLeg({ origin: '', dest: pin.to, schedDepSec: 0, schedArrSec: noon + h * 3600 }))
      : []),
  ];
  return keys.filter((k, i, all) => all.findIndex((o) => o.key === k.key) === i);
}

async function readHistory(supabase: any, ident: string, nowMs: number): Promise<{ data: any; error: any }> {
  const hit = historyMemo.get(ident);
  if (hit && nowMs - hit.at < PAYLOAD_MEMO_MS) return hit.value;
  const utcToday = new Date(nowMs).toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('flight_history')
    .select(HISTORY_COLUMNS.join(','))
    .eq('flight_no', ident)
    .gte('service_date', addDays(utcToday, -(HISTORY_WINDOW_DAYS + 2)))
    .order('service_date', { ascending: false })
    .limit(240);
  const value = { data, error };
  if (!error) {
    if (historyMemo.size >= HISTORY_MEMO_MAX) historyMemo.delete(historyMemo.keys().next().value as string);
    historyMemo.set(ident, { at: nowMs, value });
  }
  return value;
}

const historyRowsForRoute = (rows: any[], origin: string, dest: string, since: string) =>
  rows
    .filter((r) => r.origin === origin && r.dest === dest && r.service_date >= since)
    .map((r) => ({
      service_date: r.service_date,
      origin: r.origin,
      dest: r.dest,
      outcome: r.outcome,
      final: r.final,
      sched_dep: r.sched_dep,
      dep_at: r.dep_at,
      dep_basis: r.dep_basis,
    }));

async function buildBody(ident: string, nowMs: number, pin: LegPin | null): Promise<Body> {
  const nowSec = Math.floor(nowMs / 1000);
  const base = (status: string) => baseBody(ident, nowSec, status, pin);
  const supabase = await getSupabaseAdmin();
  if (!supabase) return base('unavailable');

  const utcToday = new Date(nowMs).toISOString().slice(0, 10);
  const { data: histData, error: histError } = await readHistory(supabase, ident, nowMs);
  if (histError) {
    console.error(`flight: history read failed for ${ident}:`, histError.message);
    return base('unavailable');
  }
  // Newest first (the query orders so; sorted again so nothing below depends on it).
  const hist: any[] = (Array.isArray(histData) ? [...histData] : []).sort(
    (a, b) => String(b.service_date).localeCompare(String(a.service_date)) || (Number(b.sched_dep) || 0) - (Number(a.sched_dep) || 0),
  );
  // A named leg on a day the page cannot show: "no record", nothing more is read.
  const inWindow = !pin || legInWindow(pin, nowSec);
  // A named leg that can be on a board is looked for there even when the archive lacks it.
  const pinBoardable = !!pin && inWindow && legOnBoards(pin, nowSec);
  // Never flown in the archive's window (and no board to look at): nothing to read, nothing to invent.
  if (!hist.length && !pinBoardable) return base('not-found');

  const sightings: Map<string, SightingRecord> = await awaitRegSightings(SIGHTINGS_WAIT_MS);
  const sighting = sightings.get(normalizeFlightNum(ident) || ident) || null;

  // 1. The leg: the one the address names (any day the archive holds), else the one "now" means.
  //    `nearLegs` (yesterday through tomorrow) is what the rule picks from and what the page offers.
  const nearLegs = historyLegs(hist, nowSec, sightings);
  const current = pin
    ? (inWindow ? historyLegs(hist.filter((r) => legMatches(r, pin)), nowSec, sightings, { anyDay: true })[0] || null : null)
    : pickCurrentLeg(nearLegs, nowSec, sighting);
  // A named leg the archive does not have (a new route, or the archive minutes behind the board).
  const pinRouteFlown = !!pin && hist.some((r) => r.origin === pin.from && r.dest === pin.to);
  const pinOnBoards = !current && pinBoardable;

  // 2. Its board row: only that leg's boards are read, and only for a leg from yesterday through
  //    tomorrow (no board is kept longer). Without an archive leg, the boards for the named leg, or
  //    today's for the number's most recent route, are read once, in case the archive lags the board.
  const route = current
    ? { origin: current.history.origin, dest: current.history.dest }
    : pin && (pinRouteFlown || pinOnBoards) ? { origin: pin.from, dest: pin.to } : { origin: hist[0].origin, dest: hist[0].dest };
  let boardLeg: ReturnType<typeof boardRowForLeg> = null;
  let boards: Awaited<ReturnType<typeof readBoards>> = [];
  if (current && Math.abs(current.off) <= 1) {
    const h = current.history;
    const keys = boardKeysForLeg({
      origin: h.origin,
      dest: h.dest,
      schedDepSec: (Number(h.sched_dep) || Number(h.dep_at) || 0) * 60,
      schedArrSec: (Number(h.sched_arr) || Number(h.arr_at) || 0) * 60,
    });
    boards = await readBoards(keys, nowMs, Number(h.sched_dep) * 60_000);
    boardLeg = boardRowForLeg(boards, { ident, origin: h.origin, dest: h.dest, schedDepSec: (Number(h.sched_dep) || Number(h.dep_at) || 0) * 60 }, nowSec, sightings);
  } else if (!current && (!pin || pinOnBoards)) {
    const keys = pin && pinOnBoards
      ? legBoardKeys(pin)
      : boardKeysForLeg({ origin: route.origin, dest: route.dest, schedDepSec: nowSec, schedArrSec: nowSec });
    boards = await readBoards(keys, nowMs);
    const candidates = boards.flatMap((b) =>
      (Array.isArray(b.data?.flights) ? b.data.flights : [])
        .filter((f: any) => String(f?.identification?.number?.default || '').toUpperCase() === ident
          && String(f?.airport?.origin?.code?.iata || '').toUpperCase() === route.origin
          && String(f?.airport?.destination?.code?.iata || '').toUpperCase() === route.dest
          && (!pin || legIs(boardRowLeg(f, b), pin)))
        .map((row: any) => ({ row, schedDep: Number(row?.time?.scheduled?.departure) || 0 })),
    );
    const picked = pickScheduleLeg(candidates, nowSec, sighting);
    if (picked) {
      boardLeg = boardRowForLeg(boards, { ident, origin: route.origin, dest: route.dest, schedDepSec: picked.schedDep }, nowSec, sightings);
    }
  }

  // The nearest board time may cross the ticket's local midnight.
  if (pin && boardLeg && !legIs(boardRowLeg(boardLeg.row, boardLeg), pin)) boardLeg = null;
  const row = boardLeg?.row || current?.row || null;
  const boardHub = boardHubFor(route);
  const hubToday = boardHub ? localDate((HUB_TZ as Record<string, string>)[boardHub.hub], nowSec) : utcToday;
  // The archive's day for the leg's record: the archive row's, else the board row's as the archive
  // would file it (boardRowServiceDate: an arrivals leg by the hub's arrival day).
  const serviceDate = current?.history?.service_date
    || (boardLeg ? boardRowServiceDate(boardLeg.row, { hub: boardLeg.hub, dir: boardLeg.dir }) : '')
    || hubToday;
  // The record ends the day before the leg at the top of the page (a red-eye still flying from
  // yesterday is the page's subject, not a square).
  const recordToday = serviceDate && serviceDate < hubToday ? serviceDate : hubToday;
  // The record is the named route's, or none when the number does not fly it: never another
  // route's record under the leg the reader asked for.
  const history = pin && !current && !pinRouteFlown ? null : {
    origin: route.origin,
    dest: route.dest,
    today: recordToday,
    rows: historyRowsForRoute(hist, route.origin, route.dest, addDays(recordToday, -HISTORY_WINDOW_DAYS)),
  };

  const legs = legChoices(nearLegs, current);
  if (!row) {
    return {
      ...base('not-found'),
      history,
      lastSeen: hist.length ? { date: archiveRowLeg(hist[0])?.date || hist[0].service_date, origin: hist[0].origin, dest: hist[0].dest } : null,
      legs,
    };
  }

  // 3. The aircraft and its recent legs.
  const reg = legRegistration(row, current?.history);
  const roster = await loadRoster(supabase, nowMs);
  const aircraft = aircraftFacts(reg, {
    fleet: loadFleet(),
    starlink: roster,
    modelCode: row?.aircraft?.model?.code || current?.history?.aircraft_code || '',
    modelText: row?.aircraft?.model?.text || '',
    operator: current?.history?.operator || '',
  });

  let tail = null;
  if (reg) {
    const { data: tailData, error: tailError } = await supabase
      .from('flight_history')
      .select(TAIL_COLUMNS.join(','))
      .eq('registration', reg)
      .gte('service_date', addDays(utcToday, -3))
      .limit(60);
    if (tailError) console.error(`flight: tail read failed for ${reg}:`, tailError.message);
    else tail = { reg, rows: sortTailLegs(Array.isArray(tailData) ? tailData : []).slice(0, 30) };
  }

  const source = boardLeg ? 'board' : 'history';
  // Never lose a valid flight if an unrelated schedule row is malformed.
  let later: ReturnType<typeof laterDepartures> = [];
  try {
    later = laterDepartures(boards, row, ident, nowSec);
  } catch {
    // The route comparison link remains available.
  }
  return {
    ...base('ok'),
    ...(later.length ? { later } : {}),
    legs,
    leg: {
      row: trimBoardRow(row),
      source,
      dir: boardLeg?.dir || boardHub?.dir || 'departures',
      hub: boardLeg?.hub || boardHub?.hub || null,
      serviceDate,
      boardAt: boardLeg ? boardLeg.boardAtSec || null : (Number(current?.history?.last_seen) || 0) * 60 || null,
    },
    aircraft,
    history,
    tail,
  };
}

function cacheControlFor(body: Body): string {
  if (body?.status === 'ok') return OK_CACHE_CONTROL;
  if (body?.status === 'not-found') return NOT_FOUND_CACHE_CONTROL;
  return UNAVAILABLE_CACHE_CONTROL;
}

/**
 * The payload for one canonical ident, memoized per instance — shared by the share-card function
 * (api/flight-card.ts) so the card and the page say the same thing.
 */
export async function loadFlightPayload(ident: string, nowMs = Date.now(), pin: LegPin | null = null): Promise<Body> {
  // Only a well-formed leg reaches a key (parseLegPin), so junk query strings share one entry; a
  // leg's payload lives in its own bounded memo.
  const memoKey = pin ? `${ident}?${legQuery(pin)}` : ident;
  const store = pin ? legMemo : payloadMemo;
  const cap = pin ? LEG_MEMO_MAX : PAYLOAD_MEMO_MAX;
  const memo = store.get(memoKey);
  if (memo && nowMs - memo.at < PAYLOAD_MEMO_MS) return memo.body;
  let body: Body;
  try {
    body = await buildBody(ident, nowMs, pin);
  } catch (e: any) {
    console.error(`flight: build failed for ${ident}:`, e?.message || e);
    body = baseBody(ident, Math.floor(nowMs / 1000), 'unavailable', pin);
  }
  if (store.size >= cap) store.delete(store.keys().next().value as string);
  store.set(memoKey, { at: nowMs, body });
  return body;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method !== 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Same origin rule as /api/hub-board: the site (and local dev) only.
  const origin = req.headers?.origin || '';
  if (origin && origin !== 'https://theblueboard.co' && !/^http:\/\/localhost(:\d+)?$/.test(String(origin))) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(403).json({ error: 'Forbidden' });
  }

  if (isRateLimited(req)) {
    // Never let a 429 into the shared CDN cache.
    res.setHeader('Cache-Control', 'no-store');
    return res.status(429).json({ error: 'Rate limited — try again shortly' });
  }

  const parsed = parseFlightIdent(getQuery(req).ident as unknown);
  if (!parsed) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({ error: 'ident must be a United flight number, like UA929' });
  }

  const body = await loadFlightPayload(parsed.ident, Date.now(), parseLegPin(getQuery(req)));
  res.setHeader('Cache-Control', cacheControlFor(body));
  return res.status(200).json(body);
}
