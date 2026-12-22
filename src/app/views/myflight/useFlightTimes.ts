/**
 * One `/api/flight-times` answer per watched flight, kept fresh at the right cadence.
 *
 * The TTL ladder is `flightTimesCacheTtl()` in `src/lib/watch-utils.js` and is not
 * restated here: a resolved flight re-asks in five minutes, and a flight about to leave
 * every 45 s — each plus a per-flight jitter so twenty watched flights do not all re-poll
 * on the same tick. A failure caches nothing, so it is asked again on the next sweep;
 * a definite "not found" (a 404) for the number waits instead, once it has happened twice in
 * a row (`flightTimesNotFoundWaitMs`: a minute, doubling to five). Only the number-only ask
 * waits, and only its own answers count: the live-leg retry below is never held, and its
 * "not found" counts for nothing. Before Dec 2026 a number the server does not know went back
 * to it on every sweep for as long as a tab was open.
 * Removing a card forgets its misses, so a card added again asks at once.
 *
 * The cache and the failure counters are MODULE-level, not component state, because
 * this view unmounts nothing but is hidden and shown constantly: a tab switch must not
 * re-spend twenty lookups. The counters drive the terminal "STATUS UNAVAILABLE" chip
 * (F008) — a card that says "LOADING…" for the twentieth consecutive poll is lying
 * about the state of the world.
 *
 * Two components hold this hook at once (the watch-alerts provider, always; My Flights, once
 * opened), so they share one poller: the cache, the counters and the in-flight set. Every
 * answer therefore goes to EVERY mounted instance, whichever one's sweep asked for it. It used
 * to reach only the asker, and an instance that found the request already open, or the entry
 * already refetched by the other one, never heard it (Dec 2 2026: three cards on "LOADING…"
 * through eight good answers).
 *
 * Through flights (phone QA Oct 4 2026): one flight number can fly two legs a day, and the
 * server's "current leg" can be the wrong one while the first is still in the air (UA1872
 * MCO→IAH→MSP). Given the live feed, the sweep asks again with `from=<the airborne aircraft's
 * origin>` whenever the aircraft is flying a different leg than the cached answer describes —
 * once per origin per five minutes, so a leg the boards do not know cannot loop.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { bookedConnectionLeg, connectionPin, currentConnectionDeparture, matchesConnectionPin } from '@/lib/connection-watch.js';
import { findLiveFlight, liveLegOrigin } from '@/lib/my-flights.js';
import { flightTimesCacheTtl, flightTimesNotFoundWaitMs } from '@/lib/watch-utils.js';
import { withNewestBoard } from '@/lib/connection-refresh.js';
import { ApiError, fetchFlightTimes } from '../../data/api';
import type { Flight, FlightTimes, WatchedFlight } from '../../data/types';

export type FlightTimesEntry = { data: FlightTimes | null; failures: number };
export type FlightTimesMap = Record<string, FlightTimesEntry>;

/** How often the hook re-examines the ladder. The TTL, not this, decides what refetches. */
const SWEEP_MS = 15000;

/** `from` = the origin the answer was pinned to, when the sweep asked for a specific leg. */
type CacheEntry = { data: FlightTimes; ts: number; from?: string; refreshedAt?: number };
/** Longer than the network cache can repeat an answer from before a connection check's refresh. */
const CACHED_ANSWER_MS = 10 * 60_000;

const cache = new Map<string, CacheEntry>();
const failures = new Map<string, number>();
/** flight → consecutive "not found" answers, and when the last came; cleared by any other outcome. */
const notFound = new Map<string, { count: number; at: number }>();
/** flight → the last leg-origin retry, so an unanswerable one is not re-asked every sweep. */
const legRetries = new Map<string, { from: string; ts: number }>();
const LEG_RETRY_MS = 5 * 60000;
/** In-flight requests, so a sweep landing on a slow lookup does not start a second one. */
const inFlight = new Set<string>();
/** One `publish` per mounted instance, each told about every flight whose request settles. */
const subscribers = new Set<(flight: string) => void>();

/** The manual check already fetched these legs. Start the usual TTL at the check, not the click. */
export function primeConnectionLeg(flight: string, data: FlightTimes, checkedAt: number) {
  const route = `${data.origin.iata}→${data.destination.iata}`;
  const connectionDep = Math.floor(Date.parse(data.departure.gate.scheduled ?? '') / 1000);
  const key = connectionPin({ flight, route, connectionDep });
  if (key === flight || (cache.get(key)?.ts ?? 0) >= checkedAt) return;
  cache.set(key, { data, ts: checkedAt, refreshedAt: checkedAt });
  failures.delete(key);
  notFound.delete(key);
}

/** Newer gate times for a watched leg (refresh-connection.ts), told to every holder. */
export function updateFlightTimes(entry: WatchedFlight, data: FlightTimes): void {
  const key = connectionPin(entry);
  const held = cache.get(key);
  if (!held) return;
  cache.set(key, { ...held, data: withNewestBoard(held.data, data) as FlightTimes, refreshedAt: Date.now() });
  for (const publish of Array.from(subscribers)) publish(key);
}

/** Exported for the view's "force a refresh" control and for test isolation. */
export function clearFlightTimesCache(): void {
  cache.clear();
  failures.clear();
  notFound.clear();
  legRetries.clear();
}

/** Tests only: what is still subscribed and still in flight once every instance has unmounted. */
export function __peekFlightTimesForTests(): { subscribers: number; inFlight: number } {
  return { subscribers: subscribers.size, inFlight: inFlight.size };
}

function snapshot(flights: string[]): FlightTimesMap {
  const map: FlightTimesMap = {};
  for (const flight of flights) {
    map[flight] = {
      data: cache.get(flight)?.data ?? null,
      failures: failures.get(flight) ?? 0,
    };
  }
  return map;
}

/** One request per flight at a time, whoever asks; its answer goes to every subscriber. */
async function fetchOne(flight: string, from?: string): Promise<void> {
  if (inFlight.has(flight)) return;
  inFlight.add(flight);
  try {
    // Connection watches opt in to a precise departure. A number-only request already in
    // flight cannot overwrite this result, even when a watch is changed mid-request.
    const [ident, dep, route] = flight.split('@');
    // An expired pin would make the endpoint return a different day's leg.
    if (dep && !currentConnectionDeparture(Number(dep))) {
      throw new ApiError(404, 'The checked leg has expired');
    }
    const data = dep
      ? await fetchFlightTimes(ident, undefined, route?.slice(0, 3), Number(dep))
      : await fetchFlightTimes(flight, undefined, from);
    if (dep && !matchesConnectionPin(data, ident, Number(dep), route)) {
      throw new ApiError(404, 'The checked leg is no longer available');
    }
    // A cached answer can carry an older board than the one a connection check just fetched.
    // Only for as long as that can happen: after it, the server's answer always stands.
    const { data: held, refreshedAt = 0 } = cache.get(flight) ?? {};
    const answer = dep ? bookedConnectionLeg(data, route) : data;
    const guard = Date.now() - refreshedAt < CACHED_ANSWER_MS;
    const newest = guard ? withNewestBoard(answer, held) as FlightTimes : answer;
    cache.set(flight, { data: newest, ts: Date.now(), ...(guard ? { refreshedAt } : {}), ...(from ? { from } : {}) });
    failures.set(flight, 0);
    notFound.delete(flight);
  } catch (error) {
    // A 4xx/5xx is a miss; so is a network failure. Both count towards the terminal
    // state, and neither drops a cached answer we already have — a stale gate is
    // more use than a blank card.
    if (error instanceof ApiError || error instanceof Error) {
      failures.set(flight, (failures.get(flight) ?? 0) + 1);
      // Only the number's own answer counts: a "not found" for one leg (the live-leg retry's
      // `from=`) says nothing about the flight, and must never hold it up.
      if (!from) {
        if (error instanceof ApiError && error.status === 404) {
          notFound.set(flight, { count: (notFound.get(flight)?.count ?? 0) + 1, at: Date.now() });
        } else {
          notFound.delete(flight);
        }
      }
    }
  } finally {
    inFlight.delete(flight);
    for (const publish of Array.from(subscribers)) publish(flight);
  }
}

export function useFlightTimes(flights: string[], live?: Flight[], watched?: WatchedFlight[]): {
  times: FlightTimesMap;
  /** True until every watched flight has been asked about at least once. */
  loading: boolean;
  refresh: () => void;
} {
  // Both the My Flights view and its alerts provider pass the same list. A plain number
  // keeps its existing cache and retry policy unless the user selected an exact connection.
  const key = useMemo(() => flights.map((flight) => {
    const entry = watched?.find((item) => item.flight === flight);
    return entry ? connectionPin(entry) : flight;
  }).join(','), [flights, watched]);
  const [byKey, setTimes] = useState<FlightTimesMap>(() => snapshot(key ? key.split(',') : []));
  const times = useMemo(() => {
    if (!key.includes('@')) return byKey;
    const records: FlightTimesMap = {};
    for (const id of key.split(',')) {
      records[id.split('@')[0]] = byKey[id] ?? snapshot([id])[id];
    }
    return records;
  }, [key, byKey]);
  const [version, setVersion] = useState(0);
  const mounted = useRef(true);
  /** This instance's last list, so a flight that leaves it has its misses forgotten. */
  const lastList = useRef<string[] | null>(null);
  // Read at sweep time: the feed moves every poll and must not restart the sweep timer.
  const liveRef = useRef(live);
  liveRef.current = live;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(() => {
    clearFlightTimesCache();
    setVersion((n) => n + 1);
  }, []);

  useEffect(() => {
    const list = key ? key.split(',') : [];
    // A card removed from the watch list forgets its misses (and its "not found" wait), so a card
    // added again starts as a new one and asks at once. Every holder sees the same list.
    for (const flight of lastList.current ?? []) {
      if (!list.includes(flight)) {
        failures.delete(flight);
        notFound.delete(flight);
      }
    }
    lastList.current = list;
    if (list.length === 0) {
      setTimes({});
      return undefined;
    }

    let cancelled = false;

    // A request for one of this list's flights settled, whoever started it. The cache has no
    // answer for a flight only after a clear: when another instance's refresh() cleared it and
    // the re-ask failed, this one keeps the answer it shows rather than going blank.
    function publish(flight: string) {
      if (cancelled || !mounted.current || !list.includes(flight)) return;
      setTimes((prev) => ({
        ...prev,
        [flight]: {
          data: cache.get(flight)?.data ?? prev[flight]?.data ?? null,
          failures: failures.get(flight) ?? 0,
        },
      }));
    }
    subscribers.add(publish);

    function sweep() {
      const now = Date.now();
      for (const flight of list) {
        const entry = cache.get(flight);
        // The live aircraft is flying another leg of this number: ask for that one.
        const legFrom = entry && !flight.includes('@') ? (liveLegOrigin(entry.data, findLiveFlight(liveRef.current ?? [], flight)) as string) : '';
        const tried = legRetries.get(flight);
        if (legFrom && entry?.from !== legFrom && !(tried && tried.from === legFrom && now - tried.ts < LEG_RETRY_MS)) {
          legRetries.set(flight, { from: legFrom, ts: now });
          void fetchOne(flight, legFrom);
          continue;
        }
        const ttl = flightTimesCacheTtl(entry?.data ?? null, flight.split('@')[0], now);
        if (!entry || now - entry.ts >= ttl) {
          // A number the server answered "not found" for waits before it is asked by number again
          // (only a definite one; a failure does not). An ask for a leg (`from`) never waits, and nor
          // does the live-leg retry above, so a leg that exists is asked about on time.
          const miss = entry?.from ? undefined : notFound.get(flight);
          if (miss && now - miss.at < flightTimesNotFoundWaitMs(miss.count, flight)) continue;
          void fetchOne(flight, entry?.from);
        }
      }
    }

    setTimes(snapshot(list));
    sweep();
    // Hidden tabs do not poll: twenty lookups with nobody reading them is spend for
    // nothing, and the ladder re-asks the moment the tab comes back.
    const timer = setInterval(() => {
      if (!document.hidden) sweep();
    }, SWEEP_MS);

    return () => {
      cancelled = true;
      subscribers.delete(publish);
      clearInterval(timer);
    };
  }, [key, version]);

  const loading = flights.length > 0 && key.split(',').every((flight) => !cache.has(flight));
  return { times, loading, refresh };
}
