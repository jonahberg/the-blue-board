/**
 * My Flights (inventory §19) — the watch list as a working itinerary.
 *
 * This view owns the STORES and the arithmetic that needs several of them at once; the
 * files under `myflight/` render what it decides, and every decision itself comes from
 * `src/lib`. Three cross-cutting rules shape the whole file:
 *
 *  1. The risk badge never defaults to LOW. With its own inputs it scores the flight;
 *     without them it reuses the Schedule board's score for the same flight; with
 *     neither it says "RISK N/A". A confident green badge derived from a dark feed,
 *     beside a board reading V.HIGH for that flight, is the failure this rule exists
 *     for (audit Jul 3 2026).
 *  2. The 1 s countdown runs only while this tab is the visible one. Views here are
 *     force-mounted and merely hidden, so "on mount" would mean a timer per tab for the
 *     life of the session.
 *  3. Nothing writes storage during a render. The shipped `buildMyFlightCard` backfilled
 *     `watched.route` inline; here the card model reports that a backfill is due and an
 *     effect performs it.
 *
 * The parallel preload the shipped `renderMyFlights()` did — weather, FAA and IROPS
 * before scoring — is now the providers' own eager load, so the risk model has real
 * inputs by the time anyone reaches this tab.
 */

import { trackFeature, trackWatch } from '@/lib/feature-events';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { readSavedRoutes, savedRouteHref, SAVED_ROUTES_KEY } from '@/lib/saved-routes.js';
import { scrollBehavior } from '@/lib/motion.js';
import { cityFor } from '@/lib/airports.js';
import { findBoardRiskEntryForFlight } from '@/lib/board-risk.js';
import {
  buildConnectionIndex,
  computeConnectionRisk,
  connectionContextStr,
  findWatchedConnections,
} from '@/lib/connection-pairing.js';
import { onFlightInteraction, requestViewedBoard } from '@/lib/viewed-flight-board';
import { connectionPin } from '@/lib/connection-watch.js';
import { formatDelayExplainFAAStatus } from '@/lib/delay-explain-context.js';
import { myFlightExplainFacts, myFlightRiskTimes } from '@/lib/delay-explain-inputs.js';
import { myFlightOtherLegNote } from '@/lib/my-flight-leg-note.js';
import { faaFeedCurrent } from '@/lib/faa-freshness.js';
import { fleetTypeCodeFor } from '@/lib/fleet-type-link.js';
import { HUB_COORDINATES, HUB_RISK_PROFILES, computeDelayRiskModel } from '@/lib/delay-risk.js';
import { resolveFlightStatus } from '@/lib/flight-status-resolve.js';
import { HUB_ORDER } from '@/lib/hub-health.js';
import { airportTz } from '@/lib/time-format.js';
import { AIRPORT_COORDS } from '@/lib/airports.js';
import { buildJourneyContextStr, landedInboundLeg, resolveJourneyStatuses, shapeJourney } from '@/lib/journey.js';
import {
  buildInboundRiskContext,
  findInboundAircraft,
  liveFlightForLeg,
  myFlightRiskFaaMark,
  reconcileLiveArrival,
  resolveMyFlightRoute,
} from '@/lib/my-flights.js';
import { providerTypeText } from '@/lib/name-links.js';
import type { Flight, FlightTimes, WatchedFlight } from '../data/types';
import { useFeed } from '../state/feed';
import { useFleet } from '../state/fleet';
import { useIrops } from '../state/irops';
import { useHubHealth, useSchedule } from '../state/schedule';
import { useUi } from '../state/ui';
import { useWatch } from '../state/watch';
import { useWeather } from '../state/weather';
import { UnmatchedTripAlert } from './myflight/TripNotifications';
import { TripBriefs } from './myflight/TripBriefs';
import { ManualConnectionCheck, PlanningLinks } from './myflight/ConnectionPanel';
import type { ConnectionPair, ConnectionRisk } from './myflight/ConnectionPanel';
import { FlightCard } from './myflight/FlightCard';
import type { MyFlightCardModel, RiskModel } from './myflight/FlightCard';
import { QuickAdd } from './myflight/QuickAdd';
import { useConnectionRefresh } from './myflight/refresh-connection';
import { useAircraftJourney } from './myflight/useAircraftJourney';
import { useFlightTimes } from './myflight/useFlightTimes';

const HUB_CODES = HUB_ORDER as string[];

/** A board's score for a watched flight, with the row it scored (board-risk.js findBoardRiskEntryForFlight). */
type BoardRiskEntry = { risk: RiskModel; row: object; hub: string; dir: string };

/** Do not guess the live aircraft while the explicitly selected leg is unavailable. */
function watchedLiveFlight(flights: Flight[], entry: WatchedFlight, td?: FlightTimes | null) {
  if (!td && connectionPin(entry) !== entry.flight) return null;
  return liveFlightForLeg(flights, entry.flight, td) as Flight | null;
}

function SavedRouteLinks() {
  const [routes, setRoutes] = useState(() => readSavedRoutes());
  useEffect(() => {
    const refresh = () => setRoutes(readSavedRoutes());
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === SAVED_ROUTES_KEY) refresh();
    };
    window.addEventListener('storage', sync);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);
  if (!routes.length) return null;
  return (
    <nav className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" aria-label="Saved routes">
      <span className="text-muted-foreground">Saved routes</span>
      {routes.map(pair => (
        <a key={pair.from + pair.to} href={savedRouteHref(pair)}
          onClick={() => trackFeature('route_compare', 'open', 'my_flights')}
          className="inline-flex min-h-11 items-center rounded-md border px-3 font-mono text-xs font-semibold text-primary hover:bg-accent">
          {pair.from} → {pair.to}
        </a>
      ))}
    </nav>
  );
}

export default function MyFlightsView() {
  const watch = useWatch();
  const { tab, select, focusOn, setTab, openAircraft, openDelayExplain, announce, pendingScroll, clearPendingScroll, connectionSeed } = useUi();
  const { flights } = useFeed();
  const { fleetByReg, starlink } = useFleet();
  const weather = useWeather();
  const { weatherOpsByHub, faaIndex, nas } = weather;
  // The FAA feed has loaded and is current: only then is "nothing listed" a fact for the AI read.
  const faaAvailable = faaFeedCurrent(weather);
  // Set only once the FAA status has failed to load or gone stale (faa-freshness.js).
  const faaUnknownSince = weather.faaUnknownSince;
  const { hubRates } = useIrops();
  const { byHub: hubOtp } = useHubHealth();
  const { boards, nowSec } = useSchedule();

  const watched = watch.watched;
  const idents = useMemo(() => watched.map((entry) => entry.flight), [watched]);
  const { times } = useFlightTimes(idents, flights, watch.watched);

  // ── The 1 s countdown, only while this tab is looked at (inventory §30) ──
  const active = tab === 'myflight';
  useEffect(() => {
    if (!active || !pendingScroll || (pendingScroll !== 'myflight-check' && !pendingScroll.startsWith('connection-'))) return;
    // Wait for the tab to lay out and the search dialog to release focus.
    const frame = requestAnimationFrame(() => {
      const checker = document.getElementById(pendingScroll);
      checker?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
      checker?.focus({ preventScroll: true });
      clearPendingScroll();
    });
    return () => cancelAnimationFrame(frame);
  }, [active, pendingScroll, clearPendingScroll, connectionSeed]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (watched.length === 0 || (!active && watched.length < 2)) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), active ? 1000 : 60_000);
    return () => clearInterval(timer);
  }, [active, watched.length]);

  // ── Per-flight registration, and the journeys they key ──
  const regs = useMemo(
    () =>
      watched
        .map((entry) => {
          const td = times[entry.flight]?.data;
          const live = watchedLiveFlight(flights, entry, td);
          // F001: the live-feed tail first, then flight-times' `registration`.
          // `td.aircraft` is the TYPE string and is never a tail — deriving one from it
          // used to fail aircraft-history's own format check and kill the journey chain.
          return live?.reg?.replace('-', '') || (td?.registration || '').replace('-', '');
        })
        .filter(Boolean),
    [watched, times, flights],
  );
  const journeys = useAircraftJourney(regs);

  // D8: every loaded hub board row, so a journey leg the history endpoint could not name gets
  // its status from the board (or from the tail having departed again since).
  const boardRows = useMemo(
    () => Object.values(boards).flatMap((board) => (board.rows ?? []) as object[]),
    [boards],
  );

  // ── Connections among the watch list, and the index the AI context reads ──
  // While a leg is airborne its live-position ETA outranks a contradicting provider
  // estimate (D1), so the connection is scored against where the aircraft actually is.
  const { connections, connectionIndex } = useMemo(() => {
    const nowMs = Date.now();
    const tds = watched.map((entry) =>
      reconcileLiveArrival(times[entry.flight]?.data ?? null, watchedLiveFlight(flights, entry, times[entry.flight]?.data), nowMs),
    );
    const found = findWatchedConnections(watched, tds, HUB_CODES) as unknown as ConnectionPair[];
    const risks = found.map((conn) => computeConnectionRisk(conn) as ConnectionRisk);
    return {
      connections: found,
      connectionIndex: buildConnectionIndex(found, risks) as Record<string, unknown>,
    };
  }, [watched, times, flights]);

  // A save can insert two tall flight cards above the checker. Bring the live verdict
  // into view once, without moving focus again on subsequent flight-time refreshes.
  const savedPair = useRef<string | null>(null);
  useEffect(() => {
    const id = savedPair.current;
    if (!id) return;
    savedPair.current = null;
    const card = document.getElementById(id);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: 'center' });
  }, [watched]);

  // ── One model per card ──
  const cards = useMemo<MyFlightCardModel[]>(() => {
    return watched.map((entry) => {
      const record = times[entry.flight];
      // Only the live row for THIS leg: a through flight's other leg must not drive the card.
      const liveFlight = watchedLiveFlight(flights, entry, record?.data);
      // D1: live data wins while airborne — `arrival.etaSource === 'live'` marks the swap.
      const td = reconcileLiveArrival(record?.data ?? null, liveFlight, Date.now());
      const failures = record?.failures ?? 0;
      const { origCode, destCode } = resolveMyFlightRoute(entry.route, td) as {
        origCode: string;
        destCode: string;
      };
      const resolvedStatus = td ? (resolveFlightStatus(td, liveFlight) as string) : '';
      const observedReg = liveFlight?.reg?.replace('-', '') || (td?.registration || '').replace('-', '');
      const reg = observedReg || (td?.origin?.iata === origCode && td?.destination?.iata === destCode
        ? td?.plannedAircraft?.reg || '' : '');
      // A provisional tail helps with seats. Don't attach another flight's
      // delay or journey to it before an independent assignment arrives.
      const inboundReg = observedReg;
      const ownFlightAirborne = Boolean(liveFlight && !liveFlight.onGround);
      const segments = observedReg
        ? (resolveJourneyStatuses(journeys[observedReg] ?? null, boardRows, Date.now()) as typeof journeys[string])
        : null;

      // A journey summary is richer AI context than a bare "inbound is airborne" line,
      // so it wins when we have one.
      const shapedJourney = reg && segments && segments.length > 0
        ? shapeJourney(segments, entry.flight, origCode, destCode)
        : null;
      const journeyContext = shapedJourney ? (buildJourneyContextStr(reg, shapedJourney) as string) : '';
      const inbound = findInboundAircraft(
        flights,
        inboundReg,
        entry.flight,
        origCode,
        ownFlightAirborne,
      ) as Flight | null;
      const inboundStr =
        journeyContext ||
        (inbound
          ? `${inbound.flightIATA} from ${cityFor(inbound.origin) || inbound.origin} (${inbound.origin}), airborne`
          : '');

      // ── Risk, in the one order §19 allows ──
      const hasRiskInputs = Boolean(
        td &&
          td.success !== false &&
          (td.departure?.gate?.scheduled || td.departure?.gate?.estimated),
      );
      // One clock for the score and for the explanation's facts built from the same inputs.
      const nowMs = Date.now();
      let risk: RiskModel | null = null;
      let riskNA = false;
      // Set when the board scored this flight, so the explanation is told what that score saw.
      let boardEntry: BoardRiskEntry | null = null;
      if (hasRiskInputs) {
        // The payload's gate times, and whether they are this card's leg at all (delay-explain-inputs.js).
        const times = myFlightRiskTimes(origCode, destCode, td);
        risk = computeDelayRiskModel({
          currentFlightNumber: entry.flight,
          nowMs,
          scheduledTime: times.scheduledTime,
          comparisonTime: times.comparisonTime,
          delayBaseTime: times.delayBaseTime,
          scheduledArrivalTime: times.scheduledArrivalTime,
          delayBasis: times.delayBasis,
          timesDescribeOtherLeg: times.timesDescribeOtherLeg,
          originHub: origCode,
          destinationHub: destCode,
          originFaa: faaIndex[origCode],
          destinationFaa: faaIndex[destCode],
          originWeather: weatherOpsByHub[origCode],
          destinationWeather: weatherOpsByHub[destCode],
          originOtp: hubOtp[origCode],
          timeZone: airportTz(origCode) || 'UTC',
          originCoordinates: (HUB_COORDINATES as Record<string, unknown>)[origCode] || AIRPORT_COORDS[origCode],
          hubProfile: (HUB_RISK_PROFILES as Record<string, unknown>)[origCode],
          originIrops: hubRates[origCode],
          destinationIrops: hubRates[destCode],
          plannedTmis: nas?.planned || null,
          // F134: the aircraft this flight waits for, from the live feed. (The legacy
          // aircraft-journey input is gone: its per-leg delays never exist in production.)
          inboundFlight: buildInboundRiskContext({
            flights,
            reg: inboundReg,
            flightNumber: entry.flight,
            origCode,
            ownFlightAirborne,
            hasTimes: hasRiskInputs,
            weatherOpsByHub,
            faaIndex,
          }),
        }) as unknown as RiskModel;
      } else {
        boardEntry = findBoardRiskEntryForFlight(entry.flight, boards, nowSec(), {
          faaIndex,
          weatherOpsByHub,
          hubOtp,
          iropsHubRates: hubRates,
          nas,
        }) as BoardRiskEntry | null;
        risk = boardEntry ? boardEntry.risk : null;
        if (!risk) riskNA = true;
      }

      const connEntry = connectionIndex[entry.flight];
      // Mirrors the shipped `data-*` payload exactly (§19), so both callers of
      // `openDelayExplain` hand the dialog the same fields.
      const explainContext = risk
        ? {
            flight: entry.flight,
            route: `${origCode}→${destCode}`,
            status: resolvedStatus || 'scheduled',
            scheduledDep: td?.departure?.gate?.scheduled || '',
            riskLabel: risk.label,
            riskScore: risk.score,
            factors: risk.factors,
            hub: origCode,
            otp: hubOtp[origCode],
            weather: weatherOpsByHub[origCode],
            destWeather: weatherOpsByHub[destCode],
            irops: hubRates[origCode],
            faaStatus: formatDelayExplainFAAStatus(origCode, destCode, faaIndex) as string,
            connection: connEntry ? (connectionContextStr(connEntry) as string) : '',
            inbound: inboundStr,
            // What the server builds the model's fact sheet from: the inputs this card's score
            // was computed from (delay-explain-inputs.js), plus the inbound aircraft and connection.
            facts: myFlightExplainFacts({
              origCode,
              destCode,
              td,
              status: resolvedStatus || 'scheduled',
              risk,
              boardEntry,
              nowMs,
              faaAvailable,
              faaIndex,
              plannedTmis: nas?.planned || null,
              weatherOpsByHub,
              iropsHubRates: hubRates,
              hubOtp,
              inbound,
              inboundLanded: landedInboundLeg(shapedJourney) as { flightNumber: string; origin: string } | null,
              connection: connEntry ?? null,
            }),
          }
        : null;

      return {
        entry,
        td,
        failures,
        origCode,
        destCode,
        origCity: cityFor(origCode) || origCode,
        destCity: cityFor(destCode) || destCode,
        resolvedStatus,
        reg,
        liveFlight,
        aircraft: reg ? fleetByReg[reg] : undefined,
        // The card's type links by this tail's fleet type; with no tail, only a provider string
        // that is exactly a fleet type (never an ICAO code) may decide it.
        typeCode: fleetTypeCodeFor({ reg, typeText: providerTypeText(td?.aircraft), fleetByReg }),
        isStarlink: Boolean(reg) && starlink.tails.has(reg),
        inbound,
        journeySegments: segments,
        risk,
        riskNA,
        // Either score (its own or the board's) was computed from this FAA picture.
        riskFaaMark: risk ? (myFlightRiskFaaMark(faaUnknownSince) as MyFlightCardModel['riskFaaMark']) : null,
        explainContext,
        // Words only: the answer shown is another leg of this number (the score's own test, with
        // the same route and payload), so the card says which. Nothing above reads it.
        otherLegNote: myFlightOtherLegNote(entry.flight, origCode, destCode, td) as string,
      };
    });
  }, [
    watched,
    times,
    flights,
    journeys,
    fleetByReg,
    starlink,
    faaIndex,
    faaAvailable,
    faaUnknownSince,
    weatherOpsByHub,
    hubOtp,
    hubRates,
    nas,
    boards,
    boardRows,
    nowSec,
    connectionIndex,
  ]);

  const minute = Math.floor(now / 60_000);
  const interacted = useRef(false);
  useEffect(() => {
    if (!active) return;
    const check = () => requestViewedBoard(cards.flatMap(({ td, origCode, destCode, otherLegNote, resolvedStatus }) =>
      td?.success && !otherLegNote ? [{
        from: origCode, to: destCode, state: resolvedStatus,
        dep: Date.parse(td.departure?.gate?.scheduled ?? ''),
        arr: Date.parse(td.arrival?.gate?.scheduled ?? ''),
        observed: td.gateUpdatedAt?.departure ?? td.boardUpdatedAt ?? 0,
      }] : []), interacted.current);
    check();
    if (!interacted.current) return onFlightInteraction(() => { interacted.current = true; check(); });
  }, [active, cards, minute]);

  // A route learned from the feed is written back to storage HERE, not during the render
  // that discovered it.
  useEffect(() => {
    for (const entry of watched) {
      const td = times[entry.flight]?.data;
      if (!td) continue;
      const { route, needsBackfill } = resolveMyFlightRoute(entry.route, td) as {
        route: string;
        needsBackfill: boolean;
      };
      if (needsBackfill) watch.updateRoute(entry.flight, route);
    }
  }, [watched, times, watch]);

  const onViewOnMap = useCallback(
    (flight: Flight) => {
      trackFeature('flight_detail', 'open', 'my_flights');
      select({ kind: 'flight', flight });
      focusOn(flight.lat, flight.lon);
      setTab('live');
    },
    [select, focusOn, setTab],
  );

  const onAddFlight = useCallback(
    (flight: string) => {
      if (watch.isWatched(flight)) {
        announce(`${flight} is already on your watch list`);
        return;
      }
      trackWatch(watch.toggle(flight, '', ''), 'my_flights');
      announce(`👁️ Watching ${flight}`);
    },
    [watch, announce],
  );

  const onUnwatch = useCallback(
    (flight: string) => {
      trackWatch(watch.toggle(flight), 'my_flights');
      announce(`✕ Removed ${flight} from watched flights`);
    },
    [watch, announce],
  );

  const refreshing = useConnectionRefresh({ connections, times, watched, flights, active, minute: Math.floor(now / 60_000) });
  const showEmptyState = watched.length === 0;
  return (
    <div className={showEmptyState ? 'mx-auto max-w-5xl space-y-4 p-4 md:space-y-6 md:p-6' : 'space-y-4 p-4 md:p-6'}>
      <UnmatchedTripAlert connections={connections} />
      {connections.length > 0 && (
        <TripBriefs connections={connections} cards={cards} active={active} minute={Math.floor(now / 60_000)} refreshing={refreshing} />
      )}
      {showEmptyState && <PlanningLinks />}
      <SavedRouteLinks />
      <div className={showEmptyState ? 'grid gap-3 md:gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start' : 'space-y-4'}>
        <QuickAdd
          showEmptyState={showEmptyState}
          onAddFlight={onAddFlight}
          onOpenAircraft={openAircraft}
        />

        {cards.length > 0 ? (
          <>
            <div className="space-y-3">
              {cards.map((model) => (
                <FlightCard
                  key={model.entry.flight}
                  model={model}
                  now={now}
                  onViewOnMap={onViewOnMap}
                  onAircraftDetail={openAircraft}
                  onExplain={openDelayExplain}
                  onUnwatch={onUnwatch}
                />
              ))}
            </div>

            <Button
              size="sm"
              variant="ghost"
              className="min-h-11 text-xs pointer-fine:md:min-h-0"
              onClick={() => {
                watch.clearAll();
                trackFeature('watch', 'clear_all', 'my_flights');
                announce('Watch list cleared');
              }}
            >
              Clear all watched flights
            </Button>
          </>
        ) : null}

        <ManualConnectionCheck
          key={connectionSeed?.seq ?? 0}
          initial={connectionSeed}
          showEmptyState={showEmptyState}
          flights={flights}
          watch={watch}
          onSaved={({ inbound, outbound, hub }) => {
            savedPair.current = `connection-${inbound.w.flight}-${outbound.w.flight}`;
            announce(`Watching ${inbound.w.flight} and ${outbound.w.flight} via ${hub}`);
          }}
        />
      </div>
    </div>
  );
}
