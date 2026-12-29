/**
 * Live Ops — the map, its layer controls, the filter sidebar and the stat strip.
 *
 * The map is the page here, so the layout is a flex row that fills the view area rather
 * than the old fixed full-bleed background map. `isolate` on the map wrapper is not
 * cosmetic: Leaflet's panes sit at z-index 400+, and without a fresh stacking context they
 * paint straight over the flight Sheet (z-50) and the ⌘K dialog.
 *
 * Every filter is one piece of state read by both the map and the sidebar, so what the
 * sidebar counts is exactly what the map draws.
 */

import { Monitor, SlidersHorizontal, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { focusContentOnOpen } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { computeLiveStats } from '@/lib/live-stats.js';
import { filterLiveFlights, liveAircraftTypes } from '@/lib/live-filters.js';
import { matchAircraft } from '@/lib/fleet-match.js';
import { HUB_ORDER } from '@/lib/hub-health.js';
import { AIRPORTS } from '@/lib/airports.js';
import { DEFAULT_REGION_ID, resolveRegionId } from '@/lib/map-regions.js';
import { nextMapLookup } from '@/lib/map-lookup';
import { LiveMap } from '../map/LiveMap';
import type { RegionRequest } from '../map/LiveMap';
import type { Flight } from '../data/types';
import { readLiveHubDeepLink } from '../state/deep-links';
import { useFeed } from '../state/feed';
import { useFleet } from '../state/fleet';
import { useMediaQuery } from '../state/hooks';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { useWatch } from '../state/watch';
import { LiveRail } from './live/LiveRail';
import { cn } from '@/lib/utils';
import { AirborneHistoryDialog, useAirborneHistory } from './live/AirborneHistory';
import { LiveSidebar } from './live/LiveSidebar';
import { ICON_ONLY, LABEL, MAP_BUTTON, MapControls } from './live/MapControls';
import type { LayerKey } from './live/MapControls';
import { MapLegend } from './live/MapLegend';
import { useVisibleTripAlert } from '../state/trip-alert';
import { OpenTripTools, TripTools, useTripTools } from './live/TripTools';
import { MonitorContext } from '../state/monitor';
import { trackFeature } from '@/lib/feature-events';
import { AirborneChip, MonitorStats, StatsBar } from './live/StatsBar';
import type { LiveStats } from './live/stats';
import { makeIsStarlinkFlight } from './live/starlink-match';

const OpsMonitor = lazy(() => import('./live/OpsMonitor'));

type Airport = { iata: string; lat: number; lon: number; hub?: boolean };

/** The callback shapes `src/lib/*.js` declares via JSDoc (`@param {Object}`). */
type LibPredicate = (f: Object) => boolean;
type LibMatcher = (f: Object) => { r: string } | null;

const HUB_AIRPORTS: Airport[] = (AIRPORTS as Airport[]).filter((a) => a.hub);
const HUB_CODES: string[] = HUB_ORDER as string[];

export default function LiveView() {
  const feed = useFeed();
  const controls = useContext(MonitorContext);
  const monitor = !!controls?.active;
  const surface = monitor ? 'ops_monitor' : 'live_map';
  const trigger = useRef<HTMLButtonElement>(null);
  const previous = useRef(monitor);
  const { tab, selection, select, focus, focusOn, announce, starlinkFilter, setStarlinkFilter, arrivalSearch } = useUi();
  useEffect(() => {
    if (!monitor && previous.current && tab === 'live') trigger.current?.focus({ preventScroll: true });
    previous.current = monitor;
  }, [monitor, tab]);
  const { fleetDb, fleetByReg, starlink } = useFleet();
  const { homeAirport } = usePrefs();
  const watch = useWatch();

  // Every layer except Starlink is local. Starlink's toggle is shared state because the
  // Starlink tab's "● N AIRBORNE NOW" chip switches to this tab with the filter already on.
  const [layers, setLayers] = useState<LayerKey[]>(['hubs']);
  // The region preset last picked. Local, like the layers (neither has ever been persisted);
  // null until a pick, so the map keeps the home-hub / US opening view it was built with.
  const [regionRequest, setRegionRequest] = useState<RegionRequest | null>(null);
  const onRegion = useCallback((id: string) => {
    // A fresh key per pick: re-picking the same region after panning away still recentres.
    setRegionRequest((prev) => ({ id: resolveRegionId(id) as string, key: (prev?.key ?? 0) + 1 }));
  }, []);
  // `?hub=den` (hub guides, the hub strip's share links) opens the map filtered to that hub. Read
  // from the arrival link (`arrivalSearch`, state/ui.tsx), which the visitor's first change of tab
  // uses up: a visitor who has moved on gets no hub, so this never centres or switches them back.
  const [deepLinkHub] = useState(() => readLiveHubDeepLink(HUB_CODES, arrivalSearch));
  const [hubFilter, setHubFilter] = useState(deepLinkHub ?? '');
  const [phaseFilter, setPhaseFilter] = useState('');
  const [aircraftFilter, setAircraftFilter] = useState('');
  const [radarStatus, setRadarStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const desktop = useMediaQuery('(min-width: 1024px)');
  // On a 320×568 phone a pinned panel leaves the radar indicator over the Gulf Coast
  // and the key over the second attribution line. Use the same sheet as landscape.
  const short = useMediaQuery('(max-height: 540px), (max-width: 767px) and (max-height: 620px)');
  const tools = useTripTools(short);
  const alert = useVisibleTripAlert();
  const compact = !tools.show || short;
  // The 24-hour airborne graph: one poll and one dialog, behind the map chip and the stat bar.
  const airborneHistory = useAirborneHistory();
  const [graphOpen, setGraphOpen] = useState(false);

  function enterMonitor() {
    setSidebarOpen(false);
    trackFeature('ops_monitor', 'open', 'live_map');
    controls?.enter();
  }
  function openGraph() {
    trackFeature('airborne_history', 'open', surface);
    setGraphOpen(true);
  }

  const starlinkAvailable = starlink.tails.size > 0 && !starlink.degraded;
  const isStarlinkFlight = useMemo(
    () => makeIsStarlinkFlight(starlink.tails, fleetByReg),
    [starlink.tails, fleetByReg],
  );

  // v1.16.0: the Starlink control HIGHLIGHTS Starlink aircraft violet, like Long-haul highlights
  // amber; it no longer filters the map. By default the map draws two things only: mainline and
  // United Express (owner, Oct 4 2026: "mainline and Express colors different, with no other
  // filters, and then people can click for Starlink or long haul"). The shared `starlinkFilter`
  // state keeps its name because the Starlink tab's "● N AIRBORNE NOW" chip still switches here
  // with it on. A highlight that survives the roster going away would light nothing, so it reads
  // as on only while the roster is usable.
  const starlinkHighlight = starlinkFilter && starlinkAvailable;

  const activeLayers = useMemo<LayerKey[]>(
    () => (starlinkHighlight ? [...layers, 'starlink'] : layers),
    [layers, starlinkHighlight],
  );

  const onLayersChange = useCallback(
    (next: LayerKey[]) => {
      const added = next.find(key => !activeLayers.includes(key));
      if (added) trackFeature('map_layers', added === 'wx' ? 'radar' : added, surface);
      setStarlinkFilter(next.includes('starlink'));
      setLayers(next.filter((key) => key !== 'starlink'));
    },
    [activeLayers, setStarlinkFilter, surface],
  );

  // The lib modules are JSDoc'd against `Object` (they predate this TSX layer and stay
  // framework-free), so the callbacks are widened here rather than loosening the modules.
  // Count each designator after the hub and phase, but before the type selection:
  // changing the picker never hides the other choices or changes the feed-wide graph.
  const inScope = useMemo(
    () => filterLiveFlights(feed.flights, { hub: hubFilter, phaseGroup: phaseFilter }, { hubs: HUB_AIRPORTS }) as Flight[],
    [feed.flights, hubFilter, phaseFilter],
  );
  const aircraftTypes = useMemo(() => liveAircraftTypes(inScope, aircraftFilter), [inScope, aircraftFilter]);
  const filtered = useMemo(
    () => aircraftFilter ? filterLiveFlights(inScope, { aircraftType: aircraftFilter }) as Flight[] : inScope,
    [inScope, aircraftFilter],
  );

  // LiveMap keeps a separately selected flight visible (search, a link or a tail
  // dialog), even when the filters exclude it. It isn't part of the matching count.
  const selectedId = selection?.kind === 'flight' ? selection.flight.fr24id : null;
  const extraSelection = useMemo(() => Boolean((aircraftFilter || hubFilter || phaseFilter) && selectedId &&
    !filtered.some((flight) => flight.fr24id === selectedId) &&
    feed.flights.some((flight) => flight.fr24id === selectedId)),
    [aircraftFilter, hubFilter, phaseFilter, selectedId, filtered, feed.flights]);

  const onAircraftFilter = useCallback((code: string) => {
    if (code) trackFeature('map_filters', 'filter_type', surface);
    setAircraftFilter(code);
    setSidebarOpen(false);
    if (!code) {
      announce('Aircraft type filter cleared');
      return;
    }
    const count = aircraftTypes.find((item) => item.code === code)?.count ?? 0;
    announce(`${code} filter on. ${count} matching flight${count === 1 ? '' : 's'}.`);
  }, [aircraftTypes, announce, surface]);

  const stats = useMemo(
    () =>
      // The same predicate as the Starlink filter, so the stat and the filtered map agree.
      computeLiveStats(feed.flights, filtered, fleetDb.length, isStarlinkFlight as LibPredicate, {
        matchAircraft: ((f: Flight) => matchAircraft(f, fleetByReg)) as LibMatcher,
        isFiltered: Boolean(hubFilter || phaseFilter || aircraftFilter),
      }) as LiveStats,
    [feed.flights, filtered, fleetDb.length, isStarlinkFlight, fleetByReg, hubFilter, phaseFilter, aircraftFilter],
  );

  const watchedIdents = useMemo(
    () => new Set(monitor ? [] : watch.watched.map((entry) => entry.flight)),
    [watch.watched, monitor],
  );

  const recentPicks = useRef<number[]>([]);
  const onSelect = useCallback(
    (flight: Flight) => {
      trackFeature('flight_detail', 'open', surface);
      setSidebarOpen(false);
      if (surface === 'live_map') {
        // A second tap on the open flight must not restart its lookup.
        if (selectedId === flight.fr24id) return;
        const { recent, delayMs } = nextMapLookup(recentPicks.current, performance.now());
        recentPicks.current = recent;
        select({ kind: 'flight', flight, mapDelayMs: delayMs });
      } else {
        select({ kind: 'flight', flight });
      }
    },
    [select, surface, selectedId],
  );

  const onHubFilter = useCallback(
    (hub: string) => {
      if (hub) trackFeature('map_filters', 'filter_hub', surface);
      setHubFilter(hub);
      const airport = HUB_AIRPORTS.find((a) => a.iata === hub);
      if (airport) focusOn(airport.lat, airport.lon);
      setSidebarOpen(false);
    },
    [focusOn, surface],
  );

  // Centre on a deep-linked hub once, on mount.
  useEffect(() => {
    if (!deepLinkHub) return;
    const airport = HUB_AIRPORTS.find((a) => a.iata === deepLinkHub);
    if (airport) focusOn(airport.lat, airport.lon);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only by design
  }, []);

  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  const clearFilters = useCallback(() => {
    setHubFilter('');
    setPhaseFilter('');
    setAircraftFilter('');
    if (!monitor) setStarlinkFilter(false);
    announce('Map filters cleared');
  }, [setStarlinkFilter, announce, monitor]);

  const sidebar = (
    <LiveSidebar
      flights={feed.flights}
      filtered={filtered}
      hubCodes={HUB_CODES}
      hubFilter={hubFilter}
      phaseFilter={phaseFilter}
      aircraftFilter={aircraftFilter}
      aircraftTypes={aircraftTypes}
      aircraftTotal={inScope.length}
      onAircraftFilter={onAircraftFilter}
      phaseCounts={stats.phaseGroups}
      onHubFilter={onHubFilter}
      onPhaseFilter={phase => {
        if (phase) trackFeature('map_filters', 'filter_phase', surface);
        setPhaseFilter(phase);
      }}
      onClearFilters={clearFilters}
      onSelect={onSelect}
      // Below `lg` the sidebar is the Filters sheet: a link followed in place from it (a hub, a
      // tail, "Check the Schedule tab") closes it, or it would stay open over where it went.
      onFollowInPlace={desktop && !monitor ? undefined : closeSidebar}
    />
  );

  return (
    <div data-ops-monitor={monitor || undefined} className="flex h-full min-h-0 flex-col">
      <div className={cn("flex min-h-0 flex-1", monitor && 'max-md:flex-col')}>
        {/* isolate: keeps Leaflet's z-400 panes out of the page's stacking order. */}
        <div
          className="relative isolate z-0 min-h-0 flex-1"
          // The flight panel is a non-modal sheet pinned to the right: it overlaps the map's
          // bottom-right corner, which is where Leaflet puts the zoom control. global.css
          // slides that control stack clear while the panel is open.
          data-flight-panel={selection ? 'open' : undefined}
        >
          <LiveMap
            className="absolute inset-0 bg-background"
            flights={feed.flights}
            filtered={filtered}
            selectedId={selectedId}
            onSelect={onSelect}
            watchedIdents={watchedIdents}
            starlinkTails={starlink.tails}
            focus={focus}
            layers={{
              hubs: layers.includes('hubs'),
              wx: layers.includes('wx'),
              longhaul: layers.includes('longhaul'),
              starlink: starlinkHighlight,
            }}
            onRadarStatus={setRadarStatus}
            regionRequest={regionRequest}
            homeAirport={homeAirport}
          />

          <div className="pointer-events-none absolute inset-x-0 top-0 z-[500] flex items-start justify-between gap-2 p-2">
            <MapControls
              // One row rather than a wrapping block: at 400 px a second row of controls costs
              // ~45 px of map, and the map is the point of this tab. It scrolls only if a long
              // region name overflows it; `p-1 -m-1` keeps the 44 px hit boxes inside the
              // scroller's clip (shell/touch-target).
              className="pointer-events-auto -m-1 flex min-w-0 items-center gap-2 overflow-x-auto p-1 [scrollbar-width:none]"
              active={activeLayers}
              onChange={onLayersChange}
              region={regionRequest?.id ?? DEFAULT_REGION_ID}
              onRegion={onRegion}
              starlinkAvailable={starlinkAvailable}
              refreshing={feed.refreshing}
              onRefresh={feed.refresh}
            />
            {/* Pinned outside the scroller, so nothing can slide under it. An icon on a phone
                (below `sm`, or on its side), like the layer toggles, with its name kept for
                assistive tech. */}
            {!monitor && controls && (
              <Button type="button" variant="outline" ref={trigger}
                className={cn(MAP_BUTTON, 'pointer-events-auto hidden shrink-0 gap-2 px-3 md:inline-flex')}
                onClick={enterMonitor} title="Live traffic, hub performance, METARs and fleet activity">
                <Monitor aria-hidden="true" /> Ops Monitor
              </Button>
            )}
            {!desktop || monitor ? (
              <Button
                variant="outline"
                className={cn(MAP_BUTTON, 'pointer-events-auto shrink-0 gap-1.5 px-2.5', ICON_ONLY)}
                onClick={() => { trackFeature('map_filters', 'filters', surface); setSidebarOpen(true); }}
              >
                <SlidersHorizontal aria-hidden="true" /> <span className={LABEL}>Filters</span>
              </Button>
            ) : null}
          </div>

          {monitor && (hubFilter || aircraftFilter || phaseFilter) ? (
            <Button type="button" variant="outline" className={cn(MAP_BUTTON, 'absolute top-14 left-2 z-[500] gap-2 px-3')}
              onClick={clearFilters} aria-label="Clear map filters">
              <span className="font-mono">{[hubFilter, phaseFilter, aircraftFilter].filter(Boolean).join(' · ')}</span>
              {filtered.length.toLocaleString()} matched{extraSelection ? ' + selected' : ''}
              <X aria-hidden="true" />
            </Button>
          ) : aircraftFilter ? (
            <Button
              type="button"
              variant="outline"
              className={cn(MAP_BUTTON, 'absolute top-14 left-2 z-[500] gap-1.5 px-2.5')}
              aria-label={`Clear ${aircraftFilter} aircraft filter, ${filtered.length} matching flight${filtered.length === 1 ? '' : 's'}${extraSelection ? ', plus selected flight' : ''}`}
              onClick={() => onAircraftFilter('')}
            >
              <span className="font-mono font-semibold">{aircraftFilter}</span>
              <span className="tabular-nums text-muted-foreground">
                {filtered.length.toLocaleString()}{extraSelection ? ' + selected' : ''}
              </span>
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          ) : null}

          {/* Bottom-left: the map key and, below 1081 px, the airborne count with its 24-hour
              sparkline (Nov 2026: it was a 45 px row under the map). Leaflet's attribution owns
              the bottom-right corner, and its zoom buttons too wherever the pointer is fine.
              Below `sm` the pair sits one attribution line higher: on a 375 px map the chip
              reached the start of the OpenStreetMap/CARTO credit, which must stay legible. */}
          {/* The map key replaces the old desktop-only "Starlink-equipped" chip. */}
          <MapLegend
            watching={!monitor}
            weather={layers.includes('wx') ? radarStatus : undefined}
            className={cn('pointer-events-none absolute left-2 z-[500]',
              layers.includes('wx') ? 'bottom-6 max-sm:bottom-10' : 'bottom-2 max-sm:bottom-6')}
            longhaulLayer={layers.includes('longhaul')}
            starlinkLayer={starlinkHighlight}
            hubsLayer={layers.includes('hubs')}
            aside={!monitor && (
              <>
                <AirborneChip
                  className={cn('pointer-events-auto min-[1081px]:hidden', !desktop && compact && 'max-[420px]:[&_svg]:hidden')}
                  airborne={stats.airborneAll}
                  history={airborneHistory.data}
                  onOpen={openGraph}
                />
                {!alert && !desktop && compact && <OpenTripTools controls={tools} phone />}
              </>
            )}
          />

          {/* The overlay appears only when the feed has NEVER produced flights: one failed
              poll against three-minute-old data must not blank a working map. */}
          {feed.failed ? (
            <div className="absolute inset-0 z-[600] flex flex-col items-center justify-center gap-3 bg-background/95 p-6 text-center">
              <p className="text-sm font-medium">Live flight feed unavailable</p>
              <p className="text-xs text-muted-foreground">
                Retrying automatically{feed.countdown !== null ? ` in ${feed.countdown}s` : ''}…
              </p>
              <Button size="sm" variant="outline" onClick={feed.refresh}>
                Retry now
              </Button>
            </div>
          ) : null}
        </div>

        {monitor && (
          <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Loading monitor…</div>}>
            <OpsMonitor hub={hubFilter} onHub={onHubFilter} aircraft={aircraftFilter} onAircraft={onAircraftFilter}
              flights={feed.flights} inScope={inScope} filtered={filtered} />
          </Suspense>
        )}
        {desktop && !monitor ? (
          <aside className="hidden w-80 shrink-0 flex-col overflow-hidden border-l bg-background lg:flex xl:w-[22rem]">
            <LiveRail count={[hubFilter, phaseFilter, aircraftFilter].filter(Boolean).length}>{sidebar}</LiveRail>
            {!alert && (compact
              ? <div className="shrink-0 border-t px-3 py-2"><OpenTripTools controls={tools} /></div>
              : <TripTools controls={tools} />)}
          </aside>
        ) : (
          <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
            <SheetContent
              side={monitor && desktop ? "right" : "bottom"}
              className="data-[side=bottom]:h-[80vh]"
              // Radix focuses the first tabbable element on open, which is the search input:
              // on a phone that raises the soft keyboard over the sheet the visitor opened to
              // tap filters. Focus the sheet itself instead — still inside the focus trap,
              // announced by its title, no keyboard.
              onOpenAutoFocus={focusContentOnOpen}
            >
              <SheetHeader>
                <SheetTitle>Filters</SheetTitle>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-hidden px-4 pb-4">{sidebar}</div>
            </SheetContent>
          </Sheet>
        )}
      </div>

      {!monitor && !alert && !desktop && !compact && <TripTools controls={tools} mobile />}
      {/* A landscape phone needs its whole map. Only open a sheet on explicit request. */}
      {!monitor && short && !alert && (
        <Sheet open={tools.show} onOpenChange={(open) => { if (open !== tools.show) tools.change(); }}>
          <SheetContent side="bottom" className="max-h-[95svh] overflow-y-auto p-0" showCloseButton={false}
            onOpenAutoFocus={focusContentOnOpen}>
            <SheetTitle className="sr-only">Trip tools</SheetTitle>
            <TripTools controls={tools} />
          </SheetContent>
        </Sheet>
      )}
      {monitor ? <MonitorStats stats={stats} ready={!!feed.flights.length} history={airborneHistory.data} onOpenGraph={openGraph} /> :
        <StatsBar stats={stats} history={airborneHistory.data} onOpenGraph={openGraph} />}
      {/* One graph, opened from the map chip below 1081 px or the stat bar's "24h" above it. */}
      <AirborneHistoryDialog
        open={graphOpen}
        onOpenChange={setGraphOpen}
        history={airborneHistory}
        liveAirborne={stats.airborneAll}
        liveFresh={feed.freshness === 'live' && feed.flights.length > 0}
      />
    </div>
  );
}
