/**
 * METAR, FAA and NAS weather state.
 *
 * Publish each feed as it arrives. The nine hubs use the URL warmed by the scheduled job,
 * even for returning visitors with other airports on their watch list. The
 * provider, the store shape and the five-minute refresh live here rather than in the view
 * because the ticker and the hub-health strip read `faaIndex` from day one — a hub under a
 * ground stop has to show the ⛔ glyph even before the Weather tab has ever been opened.
 *
 * Every decision about what a station's observation MEANS (the worst-of category, the ops
 * impact, the colours) belongs to `src/lib/weather-cards.js`; this file is fetch policy and
 * nothing else.
 *
 * FAA programs are held with the moment they describe (Nov 2026). The last good answer is kept
 * through a failed refresh, as before, but `faaIndex` is the CURRENT picture worked out from the
 * clock (src/lib/faa-freshness.js): a program past its own end time drops out, and once the answer
 * is older than FAA_STALE_AFTER_MS the index is empty and `faaStale` is set, so the hub strip, the
 * ticker and the delay risk never present an old program as a live one, and the NAS panel prints
 * "FAA status as of HH:MMZ" instead. A one-minute clock re-checks this between fetches (and on
 * returning to the tab), changing state only when the picture actually changes.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { getMetarStationForIata } from '@/lib/airport-metadata.js';
import { currentFaaPicture, FAA_STALE_AFTER_MS, faaUnknownSince, faaUnknownSinceWithoutAnswer } from '@/lib/faa-freshness.js';
import { METAR_BACKFILL_MAX_AGE_MS } from '@/lib/metar.js';
import { hasRenderableMetarData } from '@/lib/metar-explain.js';
import {
  WX_HUBS,
  collectMetarStations,
  indexMetarByKey,
  legacyWatchedRoutes,
  resolveWeather,
} from '@/lib/weather-cards.js';
import { fetchFaa, fetchMetarBatch, fetchNas } from '../data/api';
import type { FaaAirport, FaaIndex, MetarRecord, NasData } from '../data/types';
import { useLatest } from './hooks';
import { useSchedule } from './schedule';
import { STORAGE_KEYS, readString } from './storage';
import { useWatch } from './watch';

/** The Weather tab's own refresh cadence (inventory §30). */
export const WEATHER_REFRESH_MS = 5 * 60 * 1000;

/** How often the held FAA/NAS answers are re-checked against the clock between fetches. */
const FAA_CLOCK_TICK_MS = 60 * 1000;

/**
 * What `computeOpsImpact()` decided about one airport, in the exact shape
 * `src/lib/delay-risk.js` reads by name. Produced by `weatherOpsEntry()`.
 */
export type WeatherOps = {
  level: string;
  reasons: string[];
  fltCat: string;
  hasThunderstorms: boolean;
  hasFreezingPrecip: boolean;
  hasSnow: boolean;
  hasFog: boolean;
  gustKt: number;
  tempC: number | null;
};

export type WeatherValue = {
  /** Keyed by hub code, plus the non-hub IATA codes pulled off watches and boards. */
  metarByHub: Record<string, MetarRecord>;
  /**
   * Airport code → its FAA record, as `buildFaaIndex()` shapes it — the programs CURRENT now:
   * none past their own end time, and empty once the answer is stale (`faaStale`).
   */
  faaIndex: FaaIndex;
  /** The moment the held FAA answer describes (epoch ms); null before the first answer. */
  faaAsOf: number | null;
  /** The held FAA answer is older than FAA_STALE_AFTER_MS: nothing from it is shown as current. */
  faaStale: boolean;
  /**
   * While `faaStale`: the moment the FAA picture became unknown, held steady across polls that
   * bring the same old snapshot back (faa-freshness.js `faaUnknownSince`), so the ticker and the
   * hub strip's network chip can say "FAA status unknown since 14:05" without the words moving
   * on every poll. Null whenever the answer is current.
   */
  faaUnknownSince: number | null;
  nas: NasData | null;
  /** When the held NAS answer arrived (epoch ms); null before the first. */
  nasAsOf: number | null;
  /** The held NAS answer is older than FAA_STALE_AFTER_MS. */
  nasStale: boolean;
  weatherOpsByHub: Record<string, WeatherOps>;
  updatedAt: number | null;
  loading: boolean;
  /**
   * No hub has a RENDERABLE observation — the tab shows its retry state instead of nine
   * cards of dashes. Not the same as "the request failed": a 200 carrying rows with no
   * usable fields is just as unreadable, and the shipped tab counted it the same way.
   */
  metarFailed: boolean;
  refresh: () => void;
};

const WeatherContext = createContext<WeatherValue | null>(null);

export function useWeather(): WeatherValue {
  const ctx = useContext(WeatherContext);
  if (!ctx) throw new Error('useWeather() outside <WeatherProvider>');
  return ctx;
}

/** useWeather() for a panel that also renders on its own (tests): null outside the provider. */
export function useWeatherOptional(): WeatherValue | null {
  return useContext(WeatherContext);
}

type WeatherState = {
  metarSavedAt: Record<string, number>;
  metarByHub: Record<string, MetarRecord>;
  faaIndex: FaaIndex;
  /** The last FAA answer obtained, as received; `faaIndex` is derived from it and the clock. */
  faaAirports: FaaAirport[] | null;
  faaAsOf: number | null;
  faaStale: boolean;
  faaUnknownSince: number | null;
  /** currentFaaPicture()'s key for `faaIndex`, so a clock tick can tell when nothing changed. */
  faaKey: string;
  nas: NasData | null;
  nasAsOf: number | null;
  nasStale: boolean;
  weatherOpsByHub: Record<string, WeatherOps>;
  updatedAt: number | null;
  loading: boolean;
  metarFailed: boolean;
};

const EMPTY: WeatherState = {
  metarSavedAt: {},
  metarByHub: {},
  faaIndex: {},
  faaAirports: null,
  faaAsOf: null,
  faaStale: false,
  faaUnknownSince: null,
  faaKey: 'none',
  nas: null,
  nasAsOf: null,
  nasStale: false,
  weatherOpsByHub: {},
  updatedAt: null,
  loading: true,
  metarFailed: false,
};

export function WeatherProvider({ children }: { children: ReactNode }) {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<WeatherState>(EMPTY);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  // Watched routes and loaded boards widen the station list, but they must NOT be effect
  // dependencies: a board landing would then refire the whole METAR batch. They are read
  // through refs at fetch time instead, so the next five-minute cycle picks them up.
  const { watched } = useWatch();
  const { boards } = useSchedule();
  const watchedRef = useLatest(watched);
  const boardsRef = useLatest(boards);

  // Skipped while the tab is hidden — three endpoints on a backgrounded tab is spend with
  // no reader (inventory §30).
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setTick((n) => n + 1);
    }, WEATHER_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  // The clock half of the FAA/NAS freshness rule: between fetches a held answer ages, a program
  // passes its end time, and the picture must follow. Returns the same state object when nothing a
  // reader would see changed, so consumers do not re-render.
  //
  // Not while the tab is hidden (the refresh loop is paused then, so the held answer would only
  // age into "stale"). On coming back, a refresh that is due runs at once and decides the picture
  // from a fresh answer; re-checking first would blank a still-active program for the second the
  // fetch takes and then bring it back, and the hub strip (a polite live region) would announce
  // it as new.
  const lastFetchAt = useLatest(state.updatedAt);
  useEffect(() => {
    const recheck = () =>
      setState((prev) => {
        const now = Date.now();
        const picture = currentFaaPicture(prev.faaAirports, prev.faaAsOf, now);
        const nasStale = prev.nasAsOf !== null && now - prev.nasAsOf > FAA_STALE_AFTER_MS;
        if (picture.key === prev.faaKey && nasStale === prev.nasStale) return prev;
        return {
          ...prev,
          faaIndex: picture.index as FaaIndex,
          faaStale: picture.stale,
          faaUnknownSince: faaUnknownSince(prev.faaUnknownSince, picture.stale, prev.faaAsOf),
          faaKey: picture.key,
          nasStale,
        };
      });
    const onTick = () => {
      if (!document.hidden) recheck();
    };
    const onVisibility = () => {
      if (document.hidden) return;
      const last = lastFetchAt.current;
      if (last === null || Date.now() - last >= WEATHER_REFRESH_MS) setTick((n) => n + 1);
      else recheck();
    };
    const timer = setInterval(onTick, FAA_CLOCK_TICK_MS);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [lastFetchAt]);

  const cycle = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Bound the wait for the retry state, including an interrupted response body.
    const timeout = setTimeout(() => controller.abort(), 15_000);
    const mine = (cycle.current += 1);
    setState((prev) => prev.loading ? prev : { ...prev, loading: true });

    const rows: Record<string, unknown>[] = [];
    for (const board of Object.values(boardsRef.current)) rows.push(...board.rows);
    // The shipped station collection — and nothing else in the dashboard — fell back to the
    // pre-rename `watchedFlights` key, so a visitor who has not re-starred anything since
    // still gets their origin/destination airports onto this batch (legacy main.js:5869).
    // Gated on the RAW modern value exactly as that `||` was, not on `watched.length`: a
    // stored `[]` is a viewer who cleared their list, and resurrecting the old key for them
    // would be a new behaviour, not parity.
    const legacyRoutes = readString(STORAGE_KEYS.watchedFlights)
      ? []
      : legacyWatchedRoutes(readString(STORAGE_KEYS.legacyWatchedFlights));
    const { stations, stationToKey } = collectMetarStations({
      routes: [...watchedRef.current.map((entry) => entry.route || ''), ...legacyRoutes],
      rows,
      getStation: getMetarStationForIata,
    }) as { stations: string[]; stationToKey: Record<string, string> };

    // collectMetarStations puts the hubs first and deduplicates by station. Keep the
    // groups disjoint even if a response includes a station we didn't request.
    const hubs = stations.slice(0, WX_HUBS.length);
    const extras = stations.slice(hubs.length);
    const publish = (update: (prev: WeatherState) => WeatherState) => {
      if (cycle.current === mine) setState(update);
    };

    async function observations(ids: string[], isHubBatch: boolean) {
      if (!ids.length) return;
      const records = await fetchMetarBatch(ids, signal).catch(() => []);
      const keys = Object.fromEntries(ids.map((id) => [id, stationToKey[id]]));
      const byKey = indexMetarByKey(records, keys) as Record<string, MetarRecord>;
      const now = Date.now();
      publish((prev) => {
        const metarByHub = { ...prev.metarByHub };
        const metarSavedAt = { ...prev.metarSavedAt };
        const weatherOpsByHub = { ...prev.weatherOpsByHub };
        // Drop airports no longer on a watch or a loaded board, even if there is
        // no extra batch. Otherwise an old report could reappear on a later watch.
        if (isHubBatch) {
          const wanted = new Set(Object.values(stationToKey));
          for (const key of Object.keys(metarSavedAt)) {
            if (wanted.has(key)) continue;
            delete metarByHub[key];
            delete metarSavedAt[key];
            delete weatherOpsByHub[key];
          }
        }
        for (const key of Object.values(keys)) {
          const record = byKey[key];
          const saved = metarSavedAt[key] ?? 0;
          const incoming = record?.stale ? record.cachedAt ?? saved : now;
          if (hasRenderableMetarData(record) && incoming >= saved && now - incoming <= METAR_BACKFILL_MAX_AGE_MS) {
            metarByHub[key] = record;
            metarSavedAt[key] = Math.min(incoming, now);
            // Saved observations may be displayed with a label, never scored as current weather.
            if (record.stale) delete weatherOpsByHub[key];
            else weatherOpsByHub[key] = resolveWeather(record).weatherOps as WeatherOps;
          } else if (metarByHub[key] && now - saved <= METAR_BACKFILL_MAX_AGE_MS) {
            // A missing station must not renew the previous observation's lifetime.
            metarByHub[key] = { ...metarByHub[key], stale: true, cachedAt: saved };
            delete weatherOpsByHub[key];
          } else {
            delete metarByHub[key];
            delete metarSavedAt[key];
            delete weatherOpsByHub[key];
          }
        }
        return {
          ...prev, metarByHub, metarSavedAt, weatherOpsByHub,
          // A route airport alone cannot fill any of the nine hub cards.
          metarFailed: isHubBatch ? !WX_HUBS.some((hub) => metarByHub[hub]) : prev.metarFailed,
        };
      });
    }

    const hubWeather = observations(hubs, true);
    const faa = fetchFaa(signal).catch(() => null).then((answer) => {
      publish((prev) => {
        // Keep a failed or older answer from moving the clock backwards.
        const take = answer !== null && (prev.faaAsOf === null || answer.asOfMs >= prev.faaAsOf);
        const faaAirports = take ? answer.airports : prev.faaAirports;
        const faaAsOf = take ? answer.asOfMs : prev.faaAsOf;
        const now = Date.now();
        const picture = currentFaaPicture(faaAirports, faaAsOf, now);
        return {
          ...prev, faaAirports, faaAsOf,
          faaIndex: picture.index as FaaIndex,
          faaStale: picture.stale,
          faaUnknownSince: faaAsOf === null
            ? faaUnknownSinceWithoutAnswer(prev.faaUnknownSince, answer === null, now)
            : faaUnknownSince(prev.faaUnknownSince, picture.stale, faaAsOf),
          faaKey: picture.key,
        };
      });
    });
    const nas = fetchNas(signal).catch(() => null).then((answer) => {
      const now = Date.now();
      publish((prev) => ({
        ...prev,
        nas: answer ?? prev.nas,
        nasAsOf: answer ? now : prev.nasAsOf,
        nasStale: !answer && prev.nasAsOf !== null && now - prev.nasAsOf > FAA_STALE_AFTER_MS,
      }));
    });

    // Deep links wait for hub cards and the NAS panel, never for route-only data.
    const primary = Promise.allSettled([hubWeather, faa, nas]).then(() => {
      publish((prev) => ({ ...prev, updatedAt: Date.now(), loading: false }));
    });
    void Promise.allSettled([primary, observations(extras, false)]).then(() => clearTimeout(timeout));

    return () => {
      cycle.current += 1;
      clearTimeout(timeout);
      controller.abort();
    };
    // `boardsRef`/`watchedRef` are refs on purpose — see the comment above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  const value = useMemo<WeatherValue>(
    () => ({
      metarByHub: state.metarByHub,
      faaIndex: state.faaIndex,
      faaAsOf: state.faaAsOf,
      faaStale: state.faaStale,
      faaUnknownSince: state.faaUnknownSince,
      nas: state.nas,
      nasAsOf: state.nasAsOf,
      nasStale: state.nasStale,
      weatherOpsByHub: state.weatherOpsByHub,
      updatedAt: state.updatedAt,
      loading: state.loading,
      metarFailed: state.metarFailed,
      refresh,
    }),
    [state, refresh],
  );

  return <WeatherContext.Provider value={value}>{children}</WeatherContext.Provider>;
}
