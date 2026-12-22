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
import { staleGateBoards, withNewestBoard } from '@/lib/connection-refresh.js';
import { liveFlightForLeg, reconcileLiveArrival } from '@/lib/my-flights.js';
import { fetchStoredGates, requestBoardRefresh } from '../../data/api';
import type { Flight, FlightTimes, WatchedFlight } from '../../data/types';
import type { ConnectionPair } from './ConnectionPanel';
import { type FlightTimesMap, updateFlightTimes } from './useFlightTimes';

export type Legs = { inbound: FlightTimes; outbound: FlightTimes };
type StaleBoard = { end: 'arrival' | 'departure'; hub: string; dir: string; timestamp: number };

/** A new board is usually stored within seven seconds. */
export const READ_AGAIN_MS = [5_000, 6_000, 9_000];
/** The server lets a failed refresh try again after five minutes, so asking sooner does nothing. */
const ASK_AGAIN_MS = 5 * 60_000;
const asked = new Map<string, number>();

export function __resetConnectionRefreshForTests() {
  asked.clear();
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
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
  const due = boardsNeeded(legs, flights, now).filter(({ hub, dir }) => now - (asked.get(hub + dir) ?? 0) >= ASK_AGAIN_MS);
  for (const { hub, dir } of due) asked.set(hub + dir, now);
  await Promise.all(due.map((board) => requestBoardRefresh(board, signal).catch(() => {})));
  // Nothing to wait for when these boards were just asked for. Read once, in case they landed.
  for (const ms of due.length ? READ_AGAIN_MS : [0]) {
    await wait(ms, signal);
    const read = async (td: FlightTimes) => {
      const dep = Math.floor(Date.parse(td.departure.gate.scheduled ?? '') / 1000);
      const next = await fetchStoredGates(td.flight!, td.origin.iata!, dep, signal).catch(() => null);
      return withNewestBoard(td, next) as FlightTimes;
    };
    const ends = boardsNeeded(legs, flights).map(({ end }) => end);
    if (!ends.length) break;
    const [inbound, outbound] = await Promise.all([
      ends.includes('arrival') ? read(legs.inbound) : legs.inbound,
      ends.includes('departure') ? read(legs.outbound) : legs.outbound,
    ]);
    signal.throwIfAborted();
    legs = { inbound, outbound };
    if (!boardsNeeded(legs, flights).length) break;
  }
  return legs;
}

const pairId = (conn: ConnectionPair) => conn.inbound.w.flight + '-' + conn.outbound.w.flight;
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
    for (const conn of connections) {
      const id = pairId(conn);
      const inbound = times[conn.inbound.w.flight]?.data;
      const outbound = times[conn.outbound.w.flight]?.data;
      if (!inbound || !outbound || outbound.departure.gate.actual || now - (tried.current.get(id) ?? 0) < ASK_AGAIN_MS ||
          Date.parse(outbound.departure.gate.scheduled ?? '') < now - TRIP_OVER_MS ||
          !boardsNeeded({ inbound, outbound }, flights, now).length) continue;
      tried.current.set(id, now);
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
  }, [active, connections, times, watched, flights, minute]);
  return refreshing;
}
