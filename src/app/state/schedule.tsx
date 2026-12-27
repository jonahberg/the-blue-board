/**
 * Schedule boards + the merged hub on-time reading.
 *
 * The loading policy here is the part that took several incidents to get right, so it is
 * stated once (inventory §20 "Data loading"):
 *
 *  - 60 s `AbortController` per attempt → "Schedule request timed out". A board that never
 *    answers must not leave the tab spinning forever.
 *  - An in-memory `agg-<hub>-<dir>-<ts>` cache, and a PARTIAL response is never cached —
 *    caching one would freeze a half-loaded board for the rest of the session.
 *  - The server clock is learned from the `Date` + `Age` headers, because
 *    `classifySchedStatus()` reclassifies long-past scheduled flights as departed and a
 *    device with bad NTP would otherwise hide upcoming flights or fabricate departures.
 *  - Three attempts with 1 / 2 / 4 s backoff; a partial board is retried EXCEPT when the
 *    first page failed and nothing came back (a known outage, not a transient).
 *  - `hub/dir/day` are frozen for the whole load (F034): the retry loop used to re-read the
 *    mutable selection, so switching hubs mid-backoff filed the new hub's flights under the
 *    old hub's key and poisoned the hub-health and IROPS aggregates.
 *  - One user load in flight at a time, with the latest request held as pending — a viewer
 *    clicking through four hubs must not open four concurrent aggregations.
 *  - The idle preload warms ORD/DEN/EWR sequentially, once per 10 minutes
 *    (`sessionStorage.bb_sched_preload_ts`), each with its OWN start-of-hub-day (F022 — one
 *    Eastern timestamp reused for three hubs fetched YESTERDAY's Denver board round the clock).
 *
 * `useHubHealth()` is the arbitration the hub-health strip renders (inventory §3): a SERVER
 * reading from `/api/irops` `hubMetrics` wins unless the hub's loaded today departures board is
 * clearly newer, and client readings (that board alone) fill hubs the server has not spoken for.
 * That ordering is why it lives next to the board store rather than in the strip component.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { detectEquipmentSwaps } from '@/lib/equipment-swaps.js';
import {
  HUB_ORDER,
  arbitrateHubHealth,
  computeBoardOtp,
  serverOtpFromMetrics,
  todayDepartureBoards,
} from '@/lib/hub-health.js';
import { HUB_TZ, defaultSchedDayOffset, getStartOfHubDay } from '@/lib/hubTz.js';
import {
  MAX_SCHEDULE_RETRIES,
  PRELOAD_HUBS,
  PRELOAD_TTL_MS,
  SCHEDULE_TIMEOUT_MS,
  aggCacheGet,
  aggCacheKey,
  aggCacheSet,
  boardIsForDay,
  pruneSwapSnapshots,
  retryDelayMs,
  serverClockOffsetSec,
  shouldRetryPartial,
  staleFollowUpDelayMs,
  swapStorageKey,
} from '@/lib/schedule-load.js';
import { classifySchedStatus } from '@/lib/schedule-status.js';
import { observationFromBoardRow } from '@/lib/watch-utils.js';
import { ApiError, fetchSchedule } from '../data/api';
import type { ScheduleMeta, ScheduleResponse } from '../data/types';
import { useIrops } from './irops';
import { STORAGE_KEYS, safeLocalStorage, safeSessionStorage } from './storage';
import { useUi } from './ui';
import { useWatch } from './watch';
import { useWatchAlerts } from './watch-alerts';
import type { WatchObservation } from './watch-alerts';

export type BoardDirection = 'departures' | 'arrivals';

/** `${hub}-${dir}-${dayOffset}` — the key every board is cached and looked up under. */
export type BoardKey = string;

export function boardKey(hub: string, dir: BoardDirection, day: number): BoardKey {
  return `${hub}-${dir}-${day}`;
}

/** One detected equipment change, as `detectEquipmentSwaps()` reports it. */
export type EquipmentSwap = {
  flight: string;
  oldAc: string;
  newAc: string;
  reg?: string;
};

export type Board = {
  hub: string;
  dir: BoardDirection;
  day: number;
  /**
   * Start of the hub-local day this board was asked for (the request's `timestamp`, seconds). `day`
   * is relative and names a new day at the hub's midnight; this does not (boardIsForDay).
   */
  dayStartSec: number;
  /** Raw rows exactly as `/api/schedule` returned them — the filters are applied downstream. */
  rows: Record<string, unknown>[];
  meta: ScheduleMeta | null;
  /** Server clock at fetch time (`Date` header + `Age`), for operated/on-time arbitration. */
  serverNowMs: number | null;
  fetchedAt: number;
  degraded: boolean;
  stale: boolean;
  partial: boolean;
  error: string | null;
  /**
   * This board came back without an AeroDataBox call — the in-memory aggregation cache, or
   * the API's own cache hit. Drives the shipped "⚡ Served from cache" line: an instant
   * board is otherwise indistinguishable from a refresh that did nothing.
   */
  fromCache: boolean;
  /** Equipment changes seen when THIS board landed (inventory §20 "Equipment swap detection"). */
  swaps: EquipmentSwap[];
};

// Keep the time of the network response through local cache hits. Revisiting the
// Schedule tab must never turn an old board into a fresh connection check.
type FetchedBoard = ScheduleResponse & { fetchedAt: number };
const RECOVERY_BOARD_TTL_MS = 5 * 60_000;

export type ScheduleCurrent = { hub: string; dir: BoardDirection; day: number };

/**
 * Why the board shows its hub: the fallback board, ORD with no home hub saved (`default`), the
 * visitor's saved home hub (`saved`), the board's hub control (`chosen`), or an address or
 * followed link naming it (`link`). The reasons a counted hub view may carry
 * (src/lib/view-tracking.js).
 */
export type HubHow = 'default' | 'saved' | 'chosen' | 'link';

/** A row the search palette asked the board to reveal. Cleared once the table has scrolled. */
type ScheduleTarget = Partial<ScheduleCurrent> & { flight: string; dep?: number };
export type ScheduleGoto = { board: BoardKey; flight: string; dep?: number; key: number } | null;

/**
 * "Board `key` landed; anchor it at NOW."
 *
 * The key is the whole point. Loads are not cancelled when the viewer changes hub or
 * direction mid-flight, so a straggler for a board they navigated away from still completes
 * and still raises this. A bare counter would make that straggler scroll-jump whatever board
 * they ARE reading; naming the board means only that board responds.
 */
export type AutoScrollSignal = { key: BoardKey; n: number } | null;

export type ScheduleValue = {
  boards: Record<BoardKey, Board>;
  /** Per-key loading flags, so one board reloading never blanks another. */
  loading: Record<BoardKey, boolean>;
  /** Per-key load failures — the message the tab shows in place of a table. */
  errors: Record<BoardKey, string>;
  meta: ScheduleMeta | null;
  load: (hub: string, dir: BoardDirection, day: number) => Promise<void>;
  /** Silently check a connection hub's departures without changing the selected board. */
  loadRecovery: (hub: string, day: 0 | 1) => Promise<void>;
  /** Refetch the current board, dropping its aggregation cache entry first. */
  refresh: () => void;
  /** Search can observe a real sweep, including one already started by the idle warm-up. */
  preload: (onPending?: (pending: Promise<void>) => void) => void;
  current: ScheduleCurrent;
  /** `how` says why a new hub was set; a hub set without one has no reason. */
  setCurrent: (next: Partial<ScheduleCurrent>, how?: HubHow) => void;
  /**
   * Why the board shows `current.hub`: `saved` or `default` for the board the page opens on;
   * null for a search result's board (`goto`) and a hub set without a `how`.
   */
  hubHow: HubHow | null;
  /** Select a board and reveal one flight on it (the palette's `goto-schedule-result`). */
  goto: (target: ScheduleTarget) => void;
  pendingGoto: ScheduleGoto;
  clearGoto: () => void;
  /** Raised when a FRESH today board lands, naming the board, so only it anchors at NOW. */
  autoScroll: AutoScrollSignal;
  /** Board-time "now" in seconds, anchored to the schedule server rather than the device. */
  nowSec: () => number;
  /** Loaded rows grouped by hub — the input `computeBoardOtp()` takes. */
  rawByHub: Record<string, Record<string, unknown>[]>;
};

const ScheduleContext = createContext<ScheduleValue | null>(null);

export function useSchedule(): ScheduleValue {
  const ctx = useContext(ScheduleContext);
  if (!ctx) throw new Error('useSchedule() outside <ScheduleProvider>');
  return ctx;
}

/** `{hubDisruptionMinutes}` for `classifySchedStatus` — 0 unless the board reported a program. */
export function classifyOptsFor(meta: ScheduleMeta | null | undefined): {
  hubDisruptionMinutes: number;
} {
  const value = Number(meta?.hubDisruptionMinutes);
  return { hubDisruptionMinutes: Number.isFinite(value) && value > 0 ? value : 0 };
}

const HUBS = new Set(HUB_ORDER as string[]);

export function ScheduleProvider({
  children,
  defaultHub = 'ORD',
  defaultHubSaved = false,
}: {
  children: ReactNode;
  defaultHub?: string;
  /** True when `defaultHub` is the visitor's saved home hub rather than the fallback. */
  defaultHubSaved?: boolean;
}) {
  const [boards, setBoards] = useState<Record<BoardKey, Board>>({});
  const [loading, setLoading] = useState<Record<BoardKey, boolean>>({});
  const [errors, setErrors] = useState<Record<BoardKey, string>>({});
  const [pendingGoto, setPendingGoto] = useState<ScheduleGoto>(null);
  const [autoScroll, setAutoScroll] = useState<AutoScrollSignal>(null);
  const { announce, select, tab, arrivalSearch } = useUi();
  // A linked board can now mount on the very first render. Seed the same hub as
  // useDeepLinks so Schedule never fetches or counts the saved hub on the way.
  const [linkedHub] = useState(() => {
    if (tab !== 'schedule') return null;
    const hub = new URLSearchParams(arrivalSearch).get('hub')?.toUpperCase();
    if (!hub) return null;
    return HUBS.has(hub) ? hub : ''; // Unknown codes open All Hubs, as in setCurrent.
  });
  // A hub's "today" board is empty until its first departures roll, so before the local
  // rollover hour the completed day is the useful one. Derived in the initialiser rather
  // than in a view effect: doing it later costs one wasted AeroDataBox board (day 0, then
  // day −1 a tick after).
  const [current, setCurrentState] = useState<ScheduleCurrent>(() => ({
    hub: linkedHub ?? defaultHub,
    dir: 'departures',
    day: defaultSchedDayOffset(linkedHub || defaultHub) as number,
  }));
  const [hubHow, setHubHow] = useState<HubHow | null>(linkedHub !== null ? 'link' : defaultHubSaved ? 'saved' : 'default');

  const watch = useWatch();
  // The watch list is read at diff time, never as an effect dependency — a board landing
  // must not be able to re-run because someone starred a flight.
  const watchRef = useRef(watch);
  watchRef.current = watch;
  const { observe: observeWatched } = useWatchAlerts();

  // A `useState` initializer runs once, so a home hub that resolves later (or a viewer who
  // changes it from the canopy) would never reach the board. Follow `defaultHub` until the
  // viewer has chosen a board themselves, then stop — their choice outranks the preference.
  const hubChosenByViewer = useRef(linkedHub !== null);
  useEffect(() => {
    if (hubChosenByViewer.current) return;
    setCurrentState((prev) =>
      prev.hub === defaultHub
        ? prev
        : { ...prev, hub: defaultHub, day: defaultSchedDayOffset(defaultHub) as number },
    );
    setHubHow(defaultHubSaved ? 'saved' : 'default');
  }, [defaultHub, defaultHubSaved]);

  // Refs, not state: none of these should re-render anything, and the loader reads them
  // from inside async callbacks where a captured state value would be stale. The aggregation
  // cache is bounded (AGG_CACHE_MAX_BOARDS): read it through aggCacheGet, write through
  // aggCacheSet. `has()` is a peek that does not count as a use.
  const aggCache = useRef(new Map<string, FetchedBoard>());
  const inFlight = useRef(new Map<string, Promise<FetchedBoard>>());
  const clockOffsetSec = useRef(0);
  const boardsRef = useRef(boards);
  boardsRef.current = boards;
  const activeLoad = useRef<Promise<void> | null>(null);
  const pendingLoad = useRef<ScheduleCurrent | null>(null);
  const preloadRunning = useRef<Promise<void> | null>(null);
  // True once the provider has unmounted: the dashboard's outer error boundary tripped (its "Try
  // again" mounts a fresh provider), or a test ended. A load still running then, a retry waiting out
  // its backoff or a slow board, stops where it is: no further request, no state, no swap snapshot,
  // no watch alert, no follow-up. Set in the unmount cleanup below.
  const unmounted = useRef(false);

  const nowSec = useCallback(() => Math.floor(Date.now() / 1000) - clockOffsetSec.current, []);

  /**
   * One aggregation fetch, cached and deduped.
   *
   * Deduping matters more than it looks: the idle preload and a viewer opening the tab race
   * for the same ORD board on almost every cold load, and two aggregations of the same board
   * are two AeroDataBox charges for one answer.
   */
  const fetchBoard = useCallback(
    async (hub: string, dir: BoardDirection, timestamp: number): Promise<FetchedBoard> => {
      const key = aggCacheKey(hub, dir, timestamp);
      const cached = aggCacheGet(aggCache.current, key);
      if (cached) return cached;
      const existing = inFlight.current.get(key);
      if (existing) return existing;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SCHEDULE_TIMEOUT_MS);
      const promise = (async () => {
        try {
          const data = await fetchSchedule({ hub, dir, timestamp }, controller.signal);
          // `serverNowMs` is the `Date` header plus `Age` (see `data/api.ts`) — the edge's
          // own "now", which is what the status engine has to reason against.
          const offset = serverClockOffsetSec(data.serverNowMs, 0) as number | null;
          if (offset !== null) clockOffsetSec.current = offset;
          if (data.error) throw new Error(data.error);
          if (!Array.isArray(data.flights)) throw new Error('Invalid schedule response');
          const result = { ...data, fetchedAt: Date.now() };
          if (!data.partial && !data.meta?.providerDeferred) aggCacheSet(aggCache.current, key, result);
          return result;
        } catch (error) {
          // An abort surfaces as a DOMException in browsers and a plain Error elsewhere;
          // the NAME is the portable part.
          if ((error as { name?: string })?.name === 'AbortError') {
            throw new Error('Schedule request timed out');
          }
          if (error instanceof ApiError) throw new Error(`Schedule API ${error.status}`);
          throw error;
        } finally {
          clearTimeout(timer);
          inFlight.current.delete(key);
        }
      })();
      inFlight.current.set(key, promise);
      return promise;
    },
    [],
  );

  /** Fetch with the retry ladder. `hub/dir/day` are the caller's FROZEN values. */
  const fetchWithRetries = useCallback(
    async (hub: string, dir: BoardDirection, timestamp: number): Promise<FetchedBoard> => {
      let lastError: unknown = null;
      let result: FetchedBoard | null = null;
      for (let attempt = 0; attempt < MAX_SCHEDULE_RETRIES; attempt += 1) {
        if (attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs(attempt) as number));
        }
        if (unmounted.current) break;
        try {
          result = await fetchBoard(hub, dir, timestamp);
          lastError = null;
          if (shouldRetryPartial(result, attempt)) {
            aggCache.current.delete(aggCacheKey(hub, dir, timestamp));
            continue;
          }
          break;
        } catch (error) {
          lastError = error;
          result = null;
        }
      }
      if (lastError) throw lastError;
      if (!result) throw new Error('Schedule request failed');
      return result;
    },
    [fetchBoard],
  );

  /**
   * The watched-flight diff (inventory §6), run on every board that lands.
   *
   * Each watched row becomes an observation for the shared in-tab alert rule
   * (`useWatchAlerts().observe`, which also hears the My Flights polling path — phone QA Oct 4
   * 2026). Two whole classes of row are skipped rather than announced (observationFromBoardRow):
   * a TIME-INFERRED status (we guessed "Departed" because the clock crossed the grace window) is
   * not evidence, and a transition INTO `unknown` is pipeline noise. Announcing either sends a
   * traveller a speculative alert and, worse, overwrites the stored status so the REAL
   * transition later compares against a fabricated one. The rule itself decides news vs a
   * re-statement and persists the whole board in ONE write.
   */
  const diffWatched = useCallback(
    (rows: Record<string, unknown>[], dir: BoardDirection, meta: ScheduleMeta | null) => {
      const store = watchRef.current;
      if (!store.watched.length) return;
      const opts = classifyOptsFor(meta);
      const now = nowSec();
      const observations: (WatchObservation | null)[] = [];
      for (const row of rows) {
        const ident = (row as { identification?: { number?: { default?: string } } }).identification?.number?.default;
        if (!ident || !store.watched.some((w) => w.flight === ident)) continue;
        const status = classifySchedStatus(row, dir, now, opts) as { key: string; text: string; inferred?: boolean };
        observations.push(observationFromBoardRow(row, status) as WatchObservation | null);
      }
      observeWatched(observations);
    },
    [nowSec, observeWatched],
  );

  /** Store one landed board and run the post-load fan-out. */
  const commitBoard = useCallback(
    (
      hub: string,
      dir: BoardDirection,
      day: number,
      result: FetchedBoard,
      {
        detectSwaps,
        fromCache,
        dayStartSec,
      }: { detectSwaps: boolean; fromCache: boolean; dayStartSec: number },
    ) => {
      const key = boardKey(hub, dir, day);
      const rows = (result.flights || []) as Record<string, unknown>[];
      const meta = (result.meta ?? null) as ScheduleMeta | null;

      // Schedule can be waiting on the same deferred response as a connection check.
      // Retain an earlier usable board for that day in both paths.
      const held = boardsRef.current[key];
      if (!rows.length && meta?.providerDeferred && held?.dayStartSec === dayStartSec && held.rows.length) {
        return held;
      }

      // Swap detection DIFFS against the stored snapshot and then overwrites it, so running
      // it on a cache hit would silently wipe the badges the first load earned. It runs only
      // on a real fetch, and the result rides on the board so revisiting keeps the badges.
      // The snapshot is keyed by the board's own day (`dayStartSec`, the start of day it was
      // fetched for), so a board is never compared with another day's. Storage is bounded around
      // the hub's CURRENT day: yesterday, today and tomorrow stay (pruneSwapSnapshots).
      let swaps: EquipmentSwap[] = [];
      if (detectSwaps) {
        const storage = safeLocalStorage();
        if (storage) {
          try {
            const snapshotKey = swapStorageKey(hub, dir, dayStartSec) as string;
            const detected = detectEquipmentSwaps(rows, snapshotKey, storage) as { swaps: EquipmentSwap[] };
            swaps = detected.swaps || [];
            pruneSwapSnapshots(storage, hub, dir, getStartOfHubDay(hub, 0) as number);
          } catch {
            /* a swap snapshot is an enhancement; never fail a board over it */
          }
        }
      } else {
        // Only badges earned by this same day's board ride along. After the hub's midnight the board
        // under this key can be another day's, and the old day's board can be under another key.
        const sameDay = Object.values(boardsRef.current).find(
          (held) => held.hub === hub && held.dir === dir && held.dayStartSec === dayStartSec,
        );
        swaps = sameDay?.swaps ?? [];
      }

      const board: Board = {
        hub,
        dir,
        day,
        dayStartSec,
        rows,
        meta,
        serverNowMs: result.serverNowMs ?? null,
        fetchedAt: result.fetchedAt,
        degraded: Boolean(result.degraded),
        stale: Boolean(result.stale),
        partial: Boolean(result.partial),
        error: null,
        fromCache,
        swaps,
      };
      setBoards((prev) => ({ ...prev, [key]: board }));
      setErrors((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return board;
    },
    [],
  );

  // One pending stale follow-up per board (F16); see staleFollowUpDelayMs.
  const followUps = useRef(new Map<BoardKey, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    unmounted.current = false;
    const timers = followUps.current;
    return () => {
      unmounted.current = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const runLoad = useCallback(
    async (hub: string, dir: BoardDirection, day: number, followUp = false) => {
      if (unmounted.current) return;
      const key = boardKey(hub, dir, day);
      setLoading((prev) => ({ ...prev, [key]: true }));
      try {
        const timestamp = getStartOfHubDay(hub, day) as number;
        const cacheKey = aggCacheKey(hub, dir, timestamp);
        const wasCached = aggCache.current.has(cacheKey);
        const result = await fetchWithRetries(hub, dir, timestamp);
        if (unmounted.current) return;
        // Both halves of the shipped `result.cached || result.fromLocalCache` test: the
        // API's own cache hit, and this session's in-memory aggregation cache.
        commitBoard(hub, dir, day, result, {
          detectSwaps: !wasCached,
          fromCache: wasCached || Boolean(result.cached),
          dayStartSec: timestamp,
        });
        // Today's board is the only one where "now" is inside the list, so it is the only
        // one worth anchoring. Tomorrow and yesterday open at the top, as they should. The
        // signal names THIS board: by the time a slow load lands the viewer may be reading a
        // different one, and that board must not be yanked to a NOW line it never asked for.
        if (day === 0 && !followUp) setAutoScroll((prev) => ({ key, n: (prev?.n ?? 0) + 1 }));
        diffWatched((result.flights || []) as Record<string, unknown>[], dir, result.meta ?? null);
        const delay = staleFollowUpDelayMs({
          day,
          stale: Boolean(result.stale),
          dataAge: Number(result.meta?.dataAge),
          followUp,
        }) as number | null;
        if (delay !== null && !followUps.current.has(key)) {
          followUps.current.set(
            key,
            setTimeout(() => {
              followUps.current.delete(key);
              aggCache.current.delete(cacheKey);
              void runLoad(hub, dir, day, true);
            }, delay),
          );
        }
      } catch (error) {
        if (unmounted.current) return;
        const message = error instanceof Error ? error.message : 'Schedule load failed';
        setErrors((prev) => ({ ...prev, [key]: message }));
      } finally {
        if (!unmounted.current) {
          setLoading((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
        }
      }
    },
    [commitBoard, diffWatched, fetchWithRetries],
  );

  /**
   * Load a board. One user load runs at a time; a request that arrives mid-flight is held
   * as THE pending one (not queued), so clicking through four hubs opens two aggregations,
   * not four, and always ends on the hub the viewer is actually looking at.
   */
  const load = useCallback(
    async (hub: string, dir: BoardDirection, day: number) => {
      // "All Hubs" is a real selection with no board behind it — the tab shows a prompt.
      if (!hub) return;
      if (activeLoad.current) {
        pendingLoad.current = { hub, dir, day };
        return activeLoad.current;
      }
      const drain = async () => {
        await runLoad(hub, dir, day);
        while (pendingLoad.current) {
          const next = pendingLoad.current;
          pendingLoad.current = null;
          await runLoad(next.hub, next.dir, next.day);
        }
      };
      const promise = drain().finally(() => {
        activeLoad.current = null;
      });
      activeLoad.current = promise;
      return promise;
    },
    [runLoad],
  );

  // Use the same in-flight request as Schedule and the idle preload. A recovery
  // check should neither queue a user load nor scroll, announce or retry one.
  const loadRecovery = useCallback(
    async (hub: string, day: 0 | 1) => {
      if (unmounted.current) return;
      if (!HUBS.has(hub)) throw new Error('Unsupported connection hub');
      const dayStartSec = getStartOfHubDay(hub, day) as number;
      const held = boardsRef.current[boardKey(hub, 'departures', day)];
      const cutoff = Date.now() - RECOVERY_BOARD_TTL_MS;
      if (held?.dayStartSec === dayStartSec && held.fetchedAt > cutoff && !held.meta?.providerDeferred &&
          (!held.partial || held.rows.length)) return;

      const key = aggCacheKey(hub, 'departures', dayStartSec);
      const cached = aggCache.current.get(key);
      if (cached && cached.fetchedAt <= cutoff) aggCache.current.delete(key);
      const result = await fetchBoard(hub, 'departures', dayStartSec);
      if (unmounted.current) return;
      if (!result.flights?.length && (result.meta?.providerDeferred || result.partial)) {
        throw new Error('Departure board unavailable');
      }
      // A request spanning midnight must not overwrite the new day's board.
      if (dayStartSec !== getStartOfHubDay(hub, day)) return;
      commitBoard(hub, 'departures', day, result, {
        detectSwaps: false,
        fromCache: cached === result || Boolean(result.cached),
        dayStartSec,
      });
    },
    [commitBoard, fetchBoard],
  );

  const refresh = useCallback(() => {
    const { hub, dir, day } = current;
    if (!hub) return;
    try {
      aggCache.current.delete(aggCacheKey(hub, dir, getStartOfHubDay(hub, day) as number));
    } catch {
      /* a bad hub cannot have a cache entry */
    }
    void load(hub, dir, day);
  }, [current, load]);

  /**
   * Warm the three busiest hubs so a search for a not-yet-airborne flight can answer, and
   * so hub health has something to say before the viewer opens the Schedule tab.
   *
   * Sequential on purpose: three concurrent aggregations is three times the upstream burst
   * for no perceived gain, and the TTL lives in `sessionStorage` so a soft navigation or a
   * reload inside ten minutes does not pay for it again.
   */
  const preload = useCallback((onPending?: (pending: Promise<void>) => void) => {
    if (preloadRunning.current) {
      onPending?.(preloadRunning.current);
      return;
    }
    const session = safeSessionStorage();
    let last = 0;
    try { last = Number(session?.getItem(STORAGE_KEYS.schedPreloadTs) || '0'); } catch { /* private mode */ }
    if (Number.isFinite(last) && Date.now() - last < PRELOAD_TTL_MS) return;
    preloadRunning.current = (async () => {
      let loaded = 0;
      for (const hub of PRELOAD_HUBS as string[]) {
        if (unmounted.current) break;
        const key = boardKey(hub, 'departures', 0);
        if (boardsRef.current[key]) continue;
        try {
          // F022: each hub gets its OWN start-of-day. One Eastern timestamp reused for
          // ORD/DEN/EWR made the API snap to the hub-local day CONTAINING it, fetching
          // yesterday's Denver board round the clock and burning units on the wrong day.
          const timestamp = getStartOfHubDay(hub, 0) as number;
          const result = await fetchBoard(hub, 'departures', timestamp);
          if (unmounted.current) break;
          if ((result.flights || []).length) {
            commitBoard(hub, 'departures', 0, result, {
              detectSwaps: false,
              fromCache: Boolean(result.cached),
              dayStartSec: timestamp,
            });
            loaded += 1;
          }
        } catch {
          /* the preload is best-effort — a failed hub costs nothing visible */
        }
      }
      if (loaded > 0) {
        try {
          session?.setItem(STORAGE_KEYS.schedPreloadTs, String(Date.now()));
        } catch {
          /* private mode / quota */
        }
      }
    })().finally(() => { preloadRunning.current = null; });
    onPending?.(preloadRunning.current);
  }, [commitBoard, fetchBoard]);

  // The idle warm-up (inventory §30). `requestIdleCallback` where it exists, a 5 s timer
  // where it does not — never on the critical path of first paint.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => number })
      .requestIdleCallback;
    if (typeof idle === 'function') {
      idle(() => preload());
      return undefined;
    }
    const timer = setTimeout(() => preload(), 5000);
    return () => clearTimeout(timer);
  }, [preload]);

  const setCurrent = useCallback((next: Partial<ScheduleCurrent>, how?: HubHow) => {
    if (next.hub !== undefined) {
      hubChosenByViewer.current = true;
      setHubHow(how ?? null);
    }
    setCurrentState((prev) => {
      const merged = { ...prev, ...next };
      // `?hub=` is viewer-supplied. An unknown code would fetch a board that cannot exist and
      // show an error where "All Hubs" is the honest answer.
      if (merged.hub && !HUBS.has(merged.hub)) merged.hub = '';
      // Changing hub re-derives the day ONLY while the viewer has not picked one, so a
      // deep link landing on a hub before its rollover hour still opens the useful board.
      if (next.hub !== undefined && next.day === undefined && merged.hub && HUBS.has(merged.hub)) {
        merged.day = defaultSchedDayOffset(merged.hub) as number;
      }
      if (merged.hub === prev.hub && merged.dir === prev.dir && merged.day === prev.day) return prev;
      return merged;
    });
  }, []);

  /**
   * `goto-schedule-result` (inventory §4): select the board the match is on, load it, and
   * ask the table to scroll to the row and flash it. The table owns the scrolling because
   * only it knows which rows survived the filters.
   */
  const goto = useCallback(
    (target: ScheduleTarget) => {
      const hub = target.hub && HUBS.has(target.hub) ? target.hub : current.hub;
      const dir = target.dir ?? 'departures';
      // The caller names the board its match came from. Without that, a palette hit found on
      // a day-0 board would load the viewer's own day — which before the hub-local rollover
      // is yesterday, where the row does not exist and the highlight silently gives up.
      const day = target.day ?? current.day;
      hubChosenByViewer.current = true;
      setHubHow(null);
      setCurrentState((prev) =>
        prev.hub === hub && prev.dir === dir && prev.day === day ? prev : { ...prev, hub, dir, day },
      );
      setPendingGoto({ board: boardKey(hub, dir, day), flight: target.flight, dep: target.dep, key: Date.now() });
      void load(hub, dir, day);
    },
    [current.hub, current.day, load],
  );

  const clearGoto = useCallback(() => setPendingGoto(null), []);

  const rawByHub = useMemo(() => {
    const grouped: Record<string, Record<string, unknown>[]> = {};
    for (const board of Object.values(boards)) {
      grouped[board.hub] = [...(grouped[board.hub] ?? []), ...board.rows];
    }
    return grouped;
  }, [boards]);

  const meta = boards[boardKey(current.hub, current.dir, current.day)]?.meta ?? null;

  const value = useMemo<ScheduleValue>(
    () => ({
      boards,
      loading,
      errors,
      meta,
      load,
      loadRecovery,
      refresh,
      preload,
      current,
      setCurrent,
      hubHow,
      goto,
      pendingGoto,
      clearGoto,
      autoScroll,
      nowSec,
      rawByHub,
    }),
    [
      boards,
      loading,
      errors,
      meta,
      load,
      loadRecovery,
      refresh,
      preload,
      current,
      setCurrent,
      hubHow,
      goto,
      pendingGoto,
      clearGoto,
      autoScroll,
      nowSec,
      rawByHub,
    ],
  );

  return <ScheduleContext.Provider value={value}>{children}</ScheduleContext.Provider>;
}

/**
 * The loaded boards that are still for the hub day their offset means (boardIsForDay), for the
 * readers of Today's board. Past a hub's midnight its `<hub>-departures-0` board holds the day before
 * until the Schedule tab loads the new one, and must not count as today's meanwhile.
 *
 * Checked whenever the caller renders, with no timer of its own. The result is `boards` itself while
 * every board is for its day, and changes only when `boards` does or a board stops being for its day,
 * so a memo keyed on it does not rerun every second.
 */
export function useBoardsForTheirDay(boards: Record<BoardKey, Board>): Record<BoardKey, Board> {
  const nowMs = Date.now();
  const offDay = Object.keys(boards)
    .filter((key) => !boardIsForDay(boards[key], boards[key].hub, boards[key].day, nowMs))
    .join(' ');
  return useMemo(() => {
    if (!offDay) return boards;
    const kept = { ...boards };
    for (const key of offDay.split(' ')) delete kept[key];
    return kept;
  }, [boards, offDay]);
}

export type HubHealthEntry = {
  hub: string;
  /** On-time percentage, or null when neither source has a reading yet. */
  otp: number | null;
  /** Which source the number came from — the strip labels a client reading differently. */
  source: 'server' | 'client' | null;
  /** When the board behind the reading was built (epoch ms), or null when unknown (F91). */
  asOfMs: number | null;
};

/**
 * The merged per-hub on-time reading, in the dashboard's fixed hub order.
 *
 * Server metrics from `/api/irops` win by default: a five-flight client sample overwriting
 * the server's much larger one made DEN flap 68 → 100 in a single refresh (audit Jul 3
 * 2026). But the server's copy of a board can be hours old, so `arbitrateHubHealth` lets a
 * loaded board replace it once that board is clearly newer (F91).
 */
export function useHubHealth(): { hubs: HubHealthEntry[]; byHub: Record<string, number> } {
  const irops = useIrops();
  const boards = useBoardsForTheirDay(useSchedule().boards);

  return useMemo(() => {
    const serverOtp: Record<string, number> = {};
    const serverAsOf: Record<string, number | null | undefined> = {};
    const metrics = irops.data?.hubMetrics ?? {};
    for (const [hub, entry] of Object.entries(metrics)) {
      const otp = serverOtpFromMetrics(entry) as number | null;
      if (otp !== null) {
        serverOtp[hub] = otp;
        serverAsOf[hub] = entry.generatedAt;
      }
    }

    // The in-browser reading is each hub's TODAY departures board alone, dated by that board
    // (todayDepartureBoards): pooling every loaded board mixed yesterday's flights and arrivals
    // into "operated departures". Its rows stay keyed `<hub>-<dir>-<day>` exactly as they are
    // stored, because `computeBoardOtp` reads the direction out of each key.
    const { rowsByKey, asOfByHub: clientAsOf } = todayDepartureBoards(boards) as {
      rowsByKey: Record<string, Record<string, unknown>[]>;
      asOfByHub: Record<string, number>;
    };
    const optsByKey: Record<string, { hubDisruptionMinutes: number }> = {};
    const nowByKey: Record<string, number> = {};
    for (const [key, board] of Object.entries(boards)) {
      optsByKey[key] = classifyOptsFor(board.meta);
      nowByKey[key] = Math.floor((board.serverNowMs ?? Date.now()) / 1000);
    }
    const clientOtp = computeBoardOtp(rowsByKey, {
      classify: (flight: object, boardDir: string, key: string) =>
        classifySchedStatus(flight, boardDir as BoardDirection, nowByKey[key], optsByKey[key]),
    }) as Record<string, number>;

    const picked = arbitrateHubHealth({ serverOtp, clientOtp, serverAsOf, clientAsOf }) as Record<
      string,
      { otp: number; source: 'server' | 'client'; asOfMs: number | null }
    >;
    const byHub: Record<string, number> = {};
    for (const [hub, entry] of Object.entries(picked)) byHub[hub] = entry.otp;
    const hubs: HubHealthEntry[] = (HUB_ORDER as string[]).map((hub) => ({
      hub,
      otp: picked[hub]?.otp ?? null,
      source: picked[hub]?.source ?? null,
      asOfMs: picked[hub]?.asOfMs ?? null,
    }));
    return { hubs, byHub };
  }, [irops.data, boards]);
}

export { HUB_ORDER, HUB_TZ };
