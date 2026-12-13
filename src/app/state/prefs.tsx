/**
 * Viewer preferences. Today that is the home hub, which drives the initial map centre and
 * zoom, the Schedule tab's default hub and the 🏠 marker in the hub-health strip (inventory §1).
 *
 * The read/write/cycle rules live in `src/lib/home-airport.js` — including the detail that
 * clearing the hub REMOVES `bb_home_airport` rather than storing an empty string.
 */

import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import {
  HOME_HUB_CYCLE,
  nextHomeAirport,
  readHomeAirport,
  writeHomeAirport,
} from '@/lib/home-airport.js';
import { removeKey, safeLocalStorage, writeString } from './storage';

export type PrefsValue = {
  /** IATA code, or '' for "no preference". */
  homeAirport: string;
  setHomeAirport: (code: string) => void;
  cycleHomeAirport: () => void;
};

const PrefsContext = createContext<PrefsValue | null>(null);

export function usePrefs(): PrefsValue {
  const ctx = useContext(PrefsContext);
  if (!ctx) throw new Error('usePrefs() outside <PrefsProvider>');
  return ctx;
}

/** A no-op storage so the lib helpers can run before hydration or in private mode. */
const NULL_STORAGE = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

/**
 * Where the home hub is written: the wrapped helpers, so a full or blocked storage loses the
 * preference and never the dashboard. `writeHomeAirport` lets a storage error through, and it runs
 * inside a state updater here, where a throw replaced the whole dashboard with its error screen.
 */
const GUARDED_STORAGE = { setItem: writeString, removeItem: removeKey };

export function PrefsProvider({ children }: { children: ReactNode }) {
  // Read SYNCHRONOUSLY, in the initializer. Reading in an effect meant the first render
  // always had homeAirport='', and anything that captures the value once — the schedule
  // store's default board, the map's initial centre — captured the empty string and never
  // saw the real hub. `safeLocalStorage()` already swallows a private-mode throw, and the
  // island is client:only, so there is no server render to mismatch.
  const [homeAirport, setHome] = useState(
    () => readHomeAirport(safeLocalStorage() ?? NULL_STORAGE) as string,
  );

  const setHomeAirport = useCallback((code: string) => {
    writeHomeAirport(GUARDED_STORAGE, code);
    setHome(code || '');
  }, []);

  const cycleHomeAirport = useCallback(() => {
    setHome((current) => {
      const next = nextHomeAirport(current) as string;
      writeHomeAirport(GUARDED_STORAGE, next);
      return next;
    });
  }, []);

  const value = useMemo<PrefsValue>(
    () => ({ homeAirport, setHomeAirport, cycleHomeAirport }),
    [homeAirport, setHomeAirport, cycleHomeAirport],
  );

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export { HOME_HUB_CYCLE };
