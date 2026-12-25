/**
 * Newer gate times for a connection whose board reading is too old to score.
 *
 * Asking for an old board makes the server fetch a new one (api/schedule.ts), at most once an hour
 * per board and inside the daily allowance, exactly as opening the Schedule tab does. This asks for
 * the one or two boards the pair needs, then reads the legs again as the new copy lands. When the
 * server holds a refresh back, the old reading stands and the check still says so.
 */
import { useEffect, useRef, useState } from 'react';

import { manualConnectionOutcome } from '@/lib/connection-pairing.js';
import { bookedConnectionLeg } from '@/lib/connection-watch.js';
import { needsGateRepair, staleGateBoards, withNewestBoard } from '@/lib/connection-refresh.js';
import { liveFlightForLeg, reconcileLiveArrival } from '@/lib/my-flights.js';
import { fetchStoredGates, requestBoardRefresh } from '../../data/api';
import type { Flight, FlightTimes, WatchedFlight } from '../../data/types';
import type { ConnectionPair } from './ConnectionPanel';
import { type FlightTimesMap, updateFlightTimes } from './useFlightTimes';

export type Legs = { inbound: FlightTimes; outbound: FlightTimes };
type StaleBoard = { end: 'arrival' | 'departure'; hub: string; dir: string; day: number; timestamp: number };

/** When to read again after a board was asked for. A new one is usually stored within seven seconds. */
const READ_AT_MS = [5_000, 11_000, 20_000];
/** The server lets a failed refresh try again after five minutes, so asking sooner does nothing. */
const ASK_AGAIN_MS = 5 * 60_000;
const ASK_TIMEOUT_MS = 30_000;
const READ_TIMEOUT_MS = 6_000;
/** Pairs that share a leg share its read, and only this many pairs update at once. */
const SHARE_READ_MS = 3_000;
const MAX_AT_ONCE = 3;
const asked = new Map<string, number>();
const reads = new Map<string, { at: number; answer: Promise<FlightTimes | null> }>();

export function __resetConnectionRefreshForTests() {
  asked.clear();
  reads.clear();
}

/** When this board was last asked for, asking now if that was too long ago. Nobody waits on the reply. */
function askFor(board: StaleBoard, now: number): number {
  const key = board.hub + board.dir + board.day;
  const last = asked.get(key);
  if (last !== undefined && now - last < ASK_AGAIN_MS) return last;
  asked.set(key, now);
  requestBoardRefresh(board, AbortSignal.timeout(ASK_TIMEOUT_MS)).catch(() => {
    if (asked.get(key) === now) asked.delete(key);
  });
  return now;
}

/** The stored gate times for one leg, with a diverted leg kept on its booked route. */
async function readLeg(td: FlightTimes): Promise<FlightTimes> {
  const dep = Math.floor(Date.parse(td.departure.gate.scheduled ?? '') / 1000);
  const route = td.origin.iata + '→' + td.destination.iata;
  const key = td.flight + '@' + dep + '@' + route;
  const now = Date.now();
  for (const [id, { at }] of reads) if (now - at >= SHARE_READ_MS) reads.delete(id);
  const shared = reads.get(key) ?? { at: now, answer:
    fetchStoredGates(td.flight!, td.origin.iata!, dep, AbortSignal.timeout(READ_TIMEOUT_MS))
      .then((next) => (next?.success ? bookedConnectionLeg(next, route) as FlightTimes : null), () => null) };
  reads.set(key, shared);
  return withNewestBoard(td, await shared.answer) as FlightTimes;
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

// A single cache-bypassing, stored-only read can fill a partial response.
// readLeg rechecks the scheduled departure, route and flight before merging.
export async function repairInbound(td: FlightTimes, signal: AbortSignal): Promise<FlightTimes> {
  if (!needsGateRepair(td, 'arrival')) return td;
  signal.throwIfAborted();
  const result = await readLeg(td);
  signal.throwIfAborted();
  return result;
}

/** The boards the pair still needs, scoring an airborne inbound on its live position. */
export function boardsNeeded(legs: Legs, flights: Flight[], now = Date.now()): StaleBoard[] {
  const { inbound, outbound } = legs;
  if (!inbound.flight || !outbound.flight) return [];
  const live = reconcileLiveArrival(inbound, liveFlightForLeg(flights, inbound.flight, inbound), now);
  const { conn } = manualConnectionOutcome(live, outbound, inbound.flight, outbound.flight);
  return conn ? staleGateBoards(conn, now) as StaleBoard[] : [];
}

export async function refreshConnection(start: Legs, flights: Flight[], signal: AbortSignal): Promise<Legs> {
  let legs = start;
  const now = Date.now();
  const askedAt = Math.max(...boardsNeeded(legs, flights, now).map((board) => askFor(board, now)));
  // Someone may have asked for these boards a moment ago: wait out what is left. Long ago: read once.
  const due = READ_AT_MS.map((ms) => askedAt + ms - now).filter((ms) => ms > 0);
  for (const ms of due.length ? due : [0]) {
    await wait(now + ms - Date.now(), signal);
    const ends = boardsNeeded(legs, flights).map(({ end }) => end);
    if (!ends.length) break;
    const [inbound, outbound] = await Promise.all([
      ends.includes('arrival') ? readLeg(legs.inbound) : legs.inbound,
      ends.includes('departure') ? readLeg(legs.outbound) : legs.outbound,
    ]);
    signal.throwIfAborted();
    legs = { inbound, outbound };
    if (inbound.cancelled || inbound.diverted || outbound.cancelled || outbound.diverted ||
        !boardsNeeded(legs, flights).length) break;
  }
  return legs;
}

const pairId = (conn: ConnectionPair) => conn.inbound.w.flight + '-' + conn.outbound.w.flight;
const departs = (conn: ConnectionPair) => Date.parse((conn.outbound.td as FlightTimes).departure?.gate?.scheduled ?? '') || Infinity;
/** A trip whose onward flight left this long ago is over. */
const TRIP_OVER_MS = 3 * 3600_000;

/**
 * Keeps saved connections current while My Flights is on screen. Returns the pairs being updated.
 * Each pair is tried at most every five minutes, and only while its reading is too old to score.
 */
export function useConnectionRefresh({ connections, times, watched, flights, active, minute }: {
  connections: ConnectionPair[]; times: FlightTimesMap; watched: WatchedFlight[];
  flights: Flight[]; active: boolean; minute: number;
}): ReadonlySet<string> {
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(new Set());
  const tried = useRef(new Map<string, number>());
  const unmounted = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    unmounted.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const signal = unmounted.current?.signal;
    if (!active || document.hidden || !signal) return;
    const now = Date.now();
    let running = refreshing.size;
    const soonest = connections.slice().sort((a, b) => departs(a) - departs(b));
    for (const conn of soonest) {
      if (running >= MAX_AT_ONCE) break;
      const id = pairId(conn);
      const inbound = times[conn.inbound.w.flight]?.data;
      const outbound = times[conn.outbound.w.flight]?.data;
      if (!inbound || !outbound || outbound.departure.gate.actual || now - (tried.current.get(id) ?? 0) < ASK_AGAIN_MS ||
          Date.parse(outbound.departure.gate.scheduled ?? '') < now - TRIP_OVER_MS ||
          !boardsNeeded({ inbound, outbound }, flights, now).length) continue;
      tried.current.set(id, now);
      running += 1;
      setRefreshing((prev) => new Set(prev).add(id));
      void refreshConnection({ inbound, outbound }, flights, signal).then((legs) => {
        for (const td of [legs.inbound, legs.outbound]) {
          const entry = watched.find(({ flight }) => flight === td.flight);
          if (entry && td !== inbound && td !== outbound) updateFlightTimes(entry, td);
        }
      }).catch(() => {}).finally(() => {
        if (!signal.aborted) setRefreshing((prev) => new Set([...prev].filter((other) => other !== id)));
      });
    }
  }, [active, connections, times, watched, flights, minute, refreshing]);
  return refreshing;
}
