import { useEffect, useRef } from 'react';
import { observeScreens, skipUsage, type Screen } from '@/lib/screen-time';
import { createAircraftDepth, createFlightDepth, recordVisitDay } from '@/lib/visit-depth';
import { endSearchAttempt, observeSearchResolution } from '@/lib/search-resolution';
import { safeLocalStorage } from '../state/storage';
import type { Selection } from '../state/ui';

export function useDashboardUsage(screen: Screen, selection: Selection, lookupOpen: boolean, aircraftReg?: string | null) {
  const screens = useRef<ReturnType<typeof observeScreens> | null>(null);
  const depth = useRef<ReturnType<typeof createFlightDepth> | null>(null);
  const aircraft = useRef<ReturnType<typeof createAircraftDepth> | null>(null);
  const tail = screen === 'aircraft' ? aircraftReg
    : screen === 'flight_sheet' && selection?.kind === 'flight' ? selection.flight.reg : null;
  const flight = selection?.kind === 'flight'
    ? selection.flight.flightIATA || selection.flight.callsign
    : selection?.ident ?? null;
  useEffect(() => {
    if (skipUsage(window)) return;
    screens.current = observeScreens(document);
    depth.current ??= createFlightDepth();
    aircraft.current ??= createAircraftDepth();
    const stopSearch = observeSearchResolution(window);
    function countVisit() {
      if (document.visibilityState !== 'visible') return;
      recordVisitDay(safeLocalStorage(), Date.now());
    }
    document.addEventListener('visibilitychange', countVisit);
    countVisit();
    return () => {
      document.removeEventListener('visibilitychange', countVisit);
      stopSearch();
      screens.current?.stop();
      screens.current = null;
    };
  }, []);
  useEffect(() => { screens.current?.view(screen); }, [screen]);
  useEffect(() => {
    if (!depth.current || (!tail && !(flight && screen === 'flight_sheet'))) return;
    const countFlight = () => {
      if (document.visibilityState !== 'visible') return;
      if (flight && screen === 'flight_sheet') depth.current?.(flight);
      if (tail) aircraft.current?.(tail);
    };
    countFlight();
    document.addEventListener('visibilitychange', countFlight);
    return () => document.removeEventListener('visibilitychange', countFlight);
  }, [flight, screen, tail]);
  useEffect(() => { if (!lookupOpen) endSearchAttempt('lookup_closed'); }, [lookupOpen]);
}
