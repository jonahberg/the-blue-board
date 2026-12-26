/**
 * The Live Ops Leaflet map.
 *
 * Leaflet owns its own DOM, so this component holds the map in a ref and drives it through
 * effects rather than re-rendering it. Two details are load-bearing:
 *
 *  - Markers are DIFFED by `fr24id`. There are 600+ of them and a poll lands every 30 s;
 *    rebuilding the layer each time drops a click mid-gesture and churns the whole pane.
 *  - The wrapper is `isolate` (applied by the caller). Leaflet's panes sit at z-index 400+,
 *    which would paint straight over a shadcn Sheet or Dialog at z-50 — a new stacking
 *    context keeps the map's internal ladder from escaping into the page.
 *
 * Marker colours, sizes and the SVG come from `src/lib/plane-icon.js`; the phase from
 * `mapMarkerPhase` in `src/lib/live-stats.js` (the sidebar counts' Ground rule, then
 * `src/lib/flight-phase.js`); the long-haul test and the great-circle maths from
 * `src/lib/geo.js`; the operating carrier from `src/lib/express-operators.js`; the region
 * presets from `src/lib/map-regions.js`. Nothing about those rules is re-implemented here.
 */

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

import { AIRPORTS, AIRPORT_COORDS, IATA_CITIES } from '@/lib/airports.js';
import { resolveFlightRoute } from '../data/route';
import { centreForOcclusion, flightPanelOcclusion } from '@/lib/flight-panel-occlusion.js';
import { operatorFromCallsign } from '@/lib/express-operators.js';
import { drawMarkerBatches } from '@/lib/marker-batches';
import { mapMarkerFlights } from '@/lib/live-filters.js';
import { mapMarkerPhase } from '@/lib/live-stats.js';
import { greatCirclePoints, isLonghaul, normalizeLonContinuity, wrapLonNear } from '@/lib/geo.js';
import { northAnchoredView } from '@/lib/map-fit.js';
import { getRegion, regionBounds } from '@/lib/map-regions.js';
import { prefersReducedMotion } from '@/lib/motion.js';
import { HUB_RING, PLANE_PATH, planeIconSpec } from '@/lib/plane-icon.js';
import { radarLabelPlacement } from '@/lib/weather-cards.js';
import type { Flight } from '../data/types';
import { useWeatherOptional } from '../state/weather';
import { mapConditions } from '../views/live/hub-observation';
import { makeBasemapLayer, makeRadarLayer } from './basemap';

/** The opening view when the viewer has no home hub. Region presets fly to bounds instead. */
export const US_VIEW = { center: [39, -98] as [number, number], zoom: 4 };

/**
 * A request to fly to a region preset. `key` changes on every pick, so choosing the region the
 * map was last sent to — after panning away from it — still recentres.
 */
export type RegionRequest = { id: string; key: number };

/**
 * A preset view's zoom for a map this wide. Zoom 4 spans the lower 48 in ~660px, so on a
 * phone it cropped SFO and LAX off the left edge (F78); one step out fits them. Now only the
 * fallback for a phone map that has no height yet: a sized one opens on `portraitUsView`.
 */
export function viewZoom(zoom: number, widthPx: number): number {
  return isNarrow(widthPx) ? zoom - 1 : zoom;
}

/** A phone-width map (the F78 threshold). */
function isNarrow(widthPx: number): boolean {
  return widthPx > 0 && widthPx < 640;
}

/**
 * The zoom step of a phone (or upright touch tablet) map. Whole zoom levels are a factor of two
 * apart, so the lower 48 fitted to a 390 px map at zoom 3 used 85% of its width; a tenth of a
 * level lets the fit fill it and lets a pinch stop where the fingers do. Other maps keep whole
 * levels (sharp tiles, the wheel's familiar steps).
 */
export const PHONE_ZOOM_SNAP = 0.1;

/** px kept clear of the toolbar above the US box: the overlay's 8 px pad, a 36 px row, 8 px air. */
const TOOLBAR_CLEARANCE = 52;

/**
 * Does this map open on the lower-48 framing? A phone-width map, or a PORTRAIT map under a finger:
 * an upright tablet (an iPad at 820 × 1180 has a 820 × 974 map) opened on `US_VIEW` with the
 * country in a band across its middle and a large empty Canada above it, the phone's problem at a
 * larger size (Nov 2026). A landscape tablet and every desktop keep `US_VIEW`; a mouse never gets
 * fractional zoom.
 */
export function usesLower48Framing(size: { x: number; y: number }, coarse: boolean): boolean {
  if (!(size.x > 0) || !(size.y > 0)) return false;
  return isNarrow(size.x) || (coarse && size.y > size.x);
}

/**
 * The opening view of a phone (or upright touch tablet) map with no home hub: the lower 48 — the
 * "US" region preset — fitted to the map's width with its north edge just under the toolbar, the
 * spare height falling south over Mexico, the Gulf and the Caribbean rather than over southern
 * Canada (src/lib/map-fit.js; Nov 2026, "the first paint spends the top third on Canada"). Null for
 * a map that keeps `US_VIEW` (see `usesLower48Framing`), or a map with no height yet.
 */
export function phoneUsView(
  size: { x: number; y: number },
  { coarse = false }: { coarse?: boolean } = {},
): { center: [number, number]; zoom: number } | null {
  if (!usesLower48Framing(size, coarse)) return null;
  const region = getRegion('us') as { box: { south: number; west: number; north: number; east: number } };
  const view = northAnchoredView(region.box, size, {
    top: TOOLBAR_CLEARANCE,
    bottom: 8,
    side: 4,
    snap: PHONE_ZOOM_SNAP,
  }) as { center: [number, number]; zoom: number } | null;
  return view ? { center: view.center, zoom: view.zoom } : null;
}

type Airport = { iata: string; lat: number; lon: number; hub?: boolean };

const HUBS: Airport[] = (AIRPORTS as Airport[]).filter((a) => a.hub);

export { prefersReducedMotion };

/**
 * Move the map, animated unless the visitor asked for reduced motion. The global CSS
 * reduced-motion rule cannot reach Leaflet's `flyTo`, which animates in JavaScript — a
 * 0.8–1.2 s zoom-and-pan sweep is exactly the vestibular trigger that setting exists for.
 */
export function flyOrJump(
  map: Pick<L.Map, 'flyTo' | 'setView'>,
  center: L.LatLngExpression,
  zoom: number,
  duration: number,
  reduce: boolean = prefersReducedMotion(),
): void {
  if (reduce) map.setView(center, zoom, { animate: false });
  else map.flyTo(center, zoom, { duration });
}

/**
 * Frame a region preset, animated unless the visitor asked for reduced motion — the bounds
 * counterpart of `flyOrJump`. `fitBounds` picks the zoom for the map's own size, so one box
 * serves a phone and a desktop.
 */
export function flyOrJumpToBounds(
  map: Pick<L.Map, 'flyToBounds' | 'fitBounds'>,
  bounds: L.LatLngBoundsExpression,
  duration: number,
  reduce: boolean = prefersReducedMotion(),
): void {
  if (reduce) map.fitBounds(bounds, { animate: false });
  else map.flyToBounds(bounds, { duration });
}

/**
 * The centre that puts `target` in the middle of the part of the map the flight panel leaves
 * visible (F20). The panel is open when an ancestor carries `data-flight-panel="open"` —
 * the same hook global.css uses to slide Leaflet's controls clear of it.
 */
export function panelAwareCentre(
  map: Pick<L.Map, 'getContainer' | 'project' | 'unproject'>,
  target: L.LatLngExpression,
  zoom: number,
): L.LatLngExpression {
  if (typeof window === 'undefined') return target;
  const container = map.getContainer();
  if (!container.closest('[data-flight-panel="open"]')) return target;
  const occlusion = flightPanelOcclusion(
    container.getBoundingClientRect(),
    { width: window.innerWidth, height: window.innerHeight },
    window.matchMedia?.('(min-width: 1024px)').matches ?? true,
  ) as { x: number; y: number };
  if (!occlusion.x && !occlusion.y) return target;
  const centre = centreForOcclusion(map.project(target, zoom), occlusion) as { x: number; y: number };
  return map.unproject(L.point(centre.x, centre.y), zoom);
}

export type LiveMapProps = {
  /** Every flight in the feed — the click handler resolves against the freshest row. */
  flights: Flight[];
  /** The subset the current filters allow on the map (the selected flight is drawn as well). */
  filtered: Flight[];
  selectedId: string | null;
  onSelect: (flight: Flight) => void;
  /** Registrations/idents drawn in the watched colour, at a raised z-index. */
  watchedIdents: Set<string>;
  starlinkTails: Set<string>;
  focus: { lat: number; lon: number; key: number } | null;
  onRadarStatus?: (state: 'loading' | 'ready' | 'unavailable') => void;
  /** `starlink` = the Starlink highlight is on (v1.16.0 — off by default). */
  layers: { hubs: boolean; wx: boolean; longhaul: boolean; starlink?: boolean };
  /** The last region preset picked, or null until the viewer picks one. */
  regionRequest: RegionRequest | null;
  /** IATA of the viewer's home hub — decides the initial centre and zoom. */
  homeAirport?: string;
  className?: string;
};

/** Cache by appearance. Different flight phases can use the same silhouette. */
const iconCache = new Map<string, L.DivIcon>();

function planeIcon(
  flight: Flight,
  opts: { longhaul: boolean; phase: string; watched: boolean; starlink: boolean; express: boolean },
): L.DivIcon {
  const { size, fill, hdgRounded } = planeIconSpec(flight.hdg, opts) as {
    size: number;
    fill: string;
    hdgRounded: number;
  };
  const key = `${hdgRounded}|${size}|${fill}`;
  const cached = iconCache.get(key);
  if (cached) return cached;
  // Share the decoded silhouette across all headings of each color. Keep the
  // shadow outside the image so it extends past the small marker bounds.
  const art = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><path fill="${fill}" d="${PLANE_PATH}"/></svg>`);
  const icon = L.divIcon({
    html: `<div style="transform:rotate(${hdgRounded}deg);width:100%;height:100%;filter:drop-shadow(0 0 2px ${fill});background:url('data:image/svg+xml,${art}') center/contain no-repeat"></div>`,
    className: 'bb-plane-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
  iconCache.set(key, icon);
  return icon;
}

/**
 * "UA123 ORD to DEN, cruising" — the marker's accessible name. An Express flight also says who
 * flies it, so the white marker is never the only signal.
 */
function markerLabel(flight: Flight, phase: string, operator: { name: string; express: boolean } | null): string {
  const ident = (flight.flightIATA || flight.callsign || 'Flight').trim();
  const base = `${ident} ${flight.origin || '?'} to ${flight.dest || '?'}, ${phase.toLowerCase()}`;
  return operator?.express ? `${base}, United Express (${operator.name})` : base;
}

/** Shift a layer's coordinates by whole turns of longitude (markers, rings and polylines). */
function shiftLayerLon(layer: L.Layer, delta: number): void {
  if (!delta) return;
  if (layer instanceof L.Polyline) {
    const shifted = (layer.getLatLngs() as L.LatLng[]).map((p) => L.latLng(p.lat, p.lng + delta));
    layer.setLatLngs(shifted);
  } else if (layer instanceof L.Marker || layer instanceof L.CircleMarker) {
    const p = layer.getLatLng();
    layer.setLatLng([p.lat, p.lng + delta]);
  }
}

export function LiveMap({
  flights,
  filtered,
  selectedId,
  onSelect,
  watchedIdents,
  starlinkTails,
  focus,
  layers,
  onRadarStatus,
  regionRequest,
  homeAirport,
  className,
}: LiveMapProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  /** A move requested while the map had no size; applied on the next non-zero resize. */
  const pendingMoveRef = useRef<((map: L.Map) => void) | null>(null);

  function hasSize(map: L.Map): boolean {
    const size = map.getSize();
    return size.x > 0 && size.y > 0;
  }

  function runMove(map: L.Map, move: (map: L.Map) => void): void {
    try {
      move(map);
    } catch {
      // A projection failure must never take the dashboard down with it.
    }
  }

  function requestMove(move: (map: L.Map) => void): void {
    const map = mapRef.current;
    if (!map) return;
    map.invalidateSize();
    if (hasSize(map)) {
      pendingMoveRef.current = null;
      runMove(map, move);
    } else {
      pendingMoveRef.current = move;
    }
  }

  function flushPendingMove(): void {
    const map = mapRef.current;
    const move = pendingMoveRef.current;
    if (!map || !move || !hasSize(map)) return;
    pendingMoveRef.current = null;
    runMove(map, move);
  }
  const planeLayerRef = useRef<L.LayerGroup>(L.layerGroup());
  const hubLayerRef = useRef<L.LayerGroup>(L.layerGroup());
  const routeRef = useRef<L.LayerGroup | null>(null);
  /** The selected aircraft's longitude in the route group's own coordinates. */
  const routeAnchorLngRef = useRef<number | null>(null);
  const markersRef = useRef(new Map<string, L.Marker>());
  const flightsRef = useRef(flights);
  flightsRef.current = flights;
  // The init effect runs once; reading through a ref assigned during render means it can
  // never centre on a home hub that had not resolved yet.
  const homeAirportRef = useRef(homeAirport);
  homeAirportRef.current = homeAirport;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // ── Map lifecycle ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!hostRef.current || mapRef.current) return undefined;

    const home = homeAirportRef.current
      ? (AIRPORTS as Airport[]).find((a) => a.iata === homeAirportRef.current)
      : undefined;
    const size = { x: hostRef.current.clientWidth, y: hostRef.current.clientHeight };
    // Pointer, not width, picks the upright-tablet framing: a narrow desktop window is not a tablet.
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const phoneUs = home ? null : phoneUsView(size, { coarse });
    const map = L.map(hostRef.current, {
      center: home ? [home.lat, home.lon] : (phoneUs?.center ?? US_VIEW.center),
      zoom: home ? 5 : (phoneUs?.zoom ?? viewZoom(US_VIEW.zoom, size.x)),
      zoomControl: false,
      zoomSnap: usesLower48Framing(size, coarse) ? PHONE_ZOOM_SNAP : 1,
      // A flight crossing the antimeridian has to stay reachable by panning either way.
      worldCopyJump: true,
    });
    // ODbL: the attribution control stays on. Only the "Leaflet" prefix is dropped — the
    // OpenStreetMap/CARTO credit comes from the tile layer's own `attribution`.
    map.attributionControl.setPrefix('');
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    makeBasemapLayer().addTo(map);
    hubLayerRef.current.addTo(map);
    planeLayerRef.current.addTo(map);
    mapRef.current = map;

    // The map shares its box with a sidebar that collapses at breakpoints and with a Sheet
    // on mobile; without this Leaflet keeps its stale pixel size and tiles stop halfway.
    // It is also how a move requested while the Live panel was hidden gets applied: the
    // panel re-showing is a resize from 0×0.
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
      flushPendingMove();
    });
    observer.observe(hostRef.current);

    // Leaflet draws one copy of each layer, and everything is snapped to the world copy
    // nearest the centre. A region move (US → East Asia or across the date line) changes which
    // copy that is, so without this the aircraft east of ~82°E sat a world away until the next
    // 30 s poll, the West Coast hub rings vanished from the Pacific view and a SFO→SYD route
    // drew off-screen. Re-snap on every settled move; it is a no-op unless a copy changed.
    const resnap = () => {
      const centerLng = map.getCenter().lng;
      for (const marker of markersRef.current.values()) {
        const { lng } = marker.getLatLng();
        shiftLayerLon(marker, wrapLonNear(lng, centerLng) - lng);
      }
      hubLayerRef.current.eachLayer((layer) => {
        if (!(layer instanceof L.CircleMarker)) return;
        const { lng } = layer.getLatLng();
        shiftLayerLon(layer, wrapLonNear(lng, centerLng) - lng);
      });
      const anchor = routeAnchorLngRef.current;
      if (routeRef.current && anchor !== null) {
        const delta = wrapLonNear(anchor, centerLng) - anchor;
        if (delta) {
          routeRef.current.eachLayer((layer) => shiftLayerLon(layer, delta));
          routeAnchorLngRef.current = anchor + delta;
        }
      }
    };
    map.on('moveend', resnap);

    return () => {
      map.off('moveend', resnap);
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      markersRef.current.clear();
      routeRef.current = null;
      routeAnchorLngRef.current = null;
    };
    // Home hub only seeds the FIRST render; changing it later must not yank the viewport
    // out from under someone who has panned somewhere.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const weather = useWeatherOptional();
  const reports = layers.wx ? weather?.metarByHub : undefined;

  // ── Hub rings ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const group = hubLayerRef.current;
    if (!layers.hubs) {
      group.clearLayers();
      return;
    }
    function draw() {
      group.clearLayers();
      const conditions = layers.wx ? mapConditions(reports, Date.now()) : null;
      const centerLng = mapRef.current?.getCenter().lng ?? 0;
      for (const hub of HUBS) {
        const lon = wrapLonNear(hub.lon, centerLng);
        // HUB_RING is also the map key's swatch (MapLegend), so the two cannot drift.
        // Close pairs turn their labels apart, as the Weather radar's already do (one table,
        // weather-cards.js RADAR_LABEL_PLACEMENT: LAX and IAD below, EWR to the right). At the
        // phone's zoom EWR's label sat on IAD's ring (Nov 2026). The gap is this map's own: its
        // rings are larger than the radar's dots.
        const direction = (radarLabelPlacement(hub.iata) as { direction: L.Direction }).direction;
        const offset: [number, number] =
          direction === 'bottom' ? [0, 10] : direction === 'right' ? [10, 0] : direction === 'left' ? [-10, 0] : [0, -10];
        const reading = conditions?.[hub.iata];
        let label: HTMLElement | string = hub.iata;
        if (reading) {
          label = document.createElement('span');
          label.textContent = hub.iata;
          const cat = document.createElement('span');
          cat.className = 'hub-category';
          cat.textContent = reading.category;
          cat.style.setProperty('--category', reading.color);
          label.append(cat);
        }
        L.circleMarker([hub.lat, lon], { ...HUB_RING })
          .bindTooltip(label, {
            permanent: true,
            direction,
            className: 'hub-tooltip',
            offset,
          })
          .addTo(group);
        L.circleMarker([hub.lat, lon], {
          radius: HUB_RING.radius,
          color: HUB_RING.color,
          fillOpacity: 0,
          weight: 1,
          className: 'hub-pulse',
        }).addTo(group);
      }
    }
    draw();
    if (!layers.wx) return;
    // Recheck report age between five-minute updates, including on return to the display.
    const refresh = () => { if (!document.hidden) draw(); };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [layers.hubs, layers.wx, reports]);

  // Loading a roster changes no icons until the highlight is enabled.
  const highlightedTails = layers.starlink ? starlinkTails : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const group = planeLayerRef.current;
    const markers = markersRef.current;
    const center = () => map.getCenter().lng;
    // The selected flight is drawn even when a hub or phase filter hides it: search, "Track" and
    // the aircraft dialog pan here and draw its route, which would otherwise end at no aircraft.
    const drawn = mapMarkerFlights(filtered, flights, selectedId) as Flight[];

    function draw(flight: Flight, centerLng: number) {
      // Snap each aircraft to the world copy nearest the current centre, so an IDL-crossing
      // flight (SFO→SYD) is never drawn a world away from the rest of the fleet.
      const lon = wrapLonNear(flight.lon, centerLng);

      // The counts' rule for the on-ground case: a takeoff or landing roll is drawn and named as on
      // the ground, as the Ground filter that shows it says. Airborne aircraft are unchanged.
      const phase = mapMarkerPhase(flight) as string;
      const ident = flight.flightIATA || flight.callsign || '';
      const watched = Boolean(ident) && watchedIdents.has(ident);
      // Violet only while the Starlink highlight is on; by default the map is mainline vs Express.
      const starlink = Boolean(flight.reg && highlightedTails?.has(flight.reg));
      const longhaul =
        layers.longhaul &&
        Boolean(isLonghaul(flight.origin, flight.dest, flight.callsign, AIRPORT_COORDS));
      // The callsign, not the feed's always-'UAL' airline field, names the operator.
      const operator = operatorFromCallsign(flight.callsign) as
        | { code: string; name: string; express: boolean }
        | null;
      const express = Boolean(operator?.express);
      const icon = planeIcon(flight, { longhaul, phase, watched, starlink, express });
      const selected = flight.fr24id === selectedId;
      const zIndexOffset = selected ? 1200 : watched ? 1000 : 0;

      const existing = markers.get(flight.fr24id);
      const marker =
        existing ??
        L.marker([flight.lat, lon], { icon, zIndexOffset, keyboard: false })
          .on('click', () => {
            const fresh =
              flightsRef.current.find((f) => f.fr24id === flight.fr24id) ?? flight;
            onSelectRef.current(fresh);
          })
          .addTo(group);
      if (existing) {
        const pos = existing.getLatLng();
        if (pos.lat !== flight.lat || pos.lng !== lon) existing.setLatLng([flight.lat, lon]);
        // A refresh can move hundreds of markers. Keep their DOM (and a tap
        // in progress) intact when the cached visual has not changed.
        if (existing.options.icon !== icon) existing.setIcon(icon);
        if (existing.options.zIndexOffset !== zIndexOffset) existing.setZIndexOffset(zIndexOffset);
      } else {
        markers.set(flight.fr24id, marker);
      }
      // The icon object is shared across markers by the cache, so the accessible name has to
      // be written onto each marker's own element rather than baked into the icon HTML.
      const element = marker.getElement();
      if (element) {
        element.classList.toggle('bb-plane-selected', selected);
        if (element.getAttribute('role') !== 'img') element.setAttribute('role', 'img');
        const label = markerLabel(flight, phase, operator);
        if (element.getAttribute('aria-label') !== label) element.setAttribute('aria-label', label);
      }
    }

    // Keep visible markers up to date and interactions immediate. Only
    // expensive new icons can wait. A filter change cancels the old queue.
    const seen = new Set<string>();
    const pending: Flight[] = [];
    const centerLng = center();
    for (const flight of drawn) {
      const id = flight.fr24id;
      if (seen.has(id)) continue;
      seen.add(id);
      if (markers.has(id) || id === selectedId || watchedIdents.has(flight.flightIATA || flight.callsign || '')) {
        draw(flight, centerLng);
      } else {
        pending.push(flight);
      }
    }
    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        group.removeLayer(marker);
        markers.delete(id);
      }
    }
    return drawMarkerBatches(pending, draw, center);
  }, [filtered, flights, selectedId, watchedIdents, highlightedTails, layers.longhaul]);

  // ── NEXRAD overlay ────────────────────────────────────────────────────────
  const radarStatus = useRef(onRadarStatus);
  radarStatus.current = onRadarStatus;
  useEffect(() => {
    const map = mapRef.current;
    const host = hostRef.current;
    if (!map || !host || !layers.wx) return;
    const radar = makeRadarLayer();
    let status: 'loading' | 'ready' | 'unavailable' | undefined;
    function report(next: NonNullable<typeof status>) {
      if (!hostRef.current || next === status) return;
      status = next;
      radarStatus.current?.(next);
    }

    // Leaflet fires "load" even if some tiles failed. Remember those tiles across
    // pans until they're unloaded or the entire frame is refreshed.
    const failed = new Set<HTMLElement>();
    const events: L.LeafletEventHandlerFnMap = {
      loading: () => report('loading'),
      tileerror: ({ tile }) => {
        failed.add(tile);
        report('unavailable');
      },
      tileunload: ({ tile }) => {
        if (failed.delete(tile) && !failed.size && !radar.isLoading()) report('ready');
      },
      load: () => report(failed.size ? 'unavailable' : 'ready'),
    };
    radar.on(events);
    let lastDraw: number | undefined;
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      if (document.hidden || !host.clientWidth || !host.clientHeight) return;
      const now = Date.now();
      if (lastDraw === undefined) {
        lastDraw = now;
        report('loading');
        radar.addTo(map);
      } else if (now - lastDraw >= 300_000) {
        lastDraw = now;
        failed.clear();
        report('loading');
        radar.redraw();
      }
      timer = window.setTimeout(refresh, lastDraw + 300_000 - now);
    };
    // Switching dashboard tabs hides the host without hiding the browser tab.
    const observer = new ResizeObserver(refresh);
    observer.observe(host);
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', refresh);
      radar.off(events);
      if (mapRef.current === map && lastDraw !== undefined) map.removeLayer(radar);
    };
  }, [layers.wx]);

  // ── Great-circle route for the selected flight ────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    if (routeRef.current) {
      map.removeLayer(routeRef.current);
      routeRef.current = null;
      routeAnchorLngRef.current = null;
    }
    const flight = selectedId ? flights.find((f) => f.fr24id === selectedId) : null;
    // Estimated routes draw too — the panel already names them, and a flight whose feed
    // origin/dest are blank is exactly the one a viewer most wants a line for.
    const { origin, dest } = resolveFlightRoute(flight ?? null);
    if (!flight || !origin || !dest) return undefined;

    const rawTraveled = normalizeLonContinuity(
      greatCirclePoints(origin.lat, origin.lon, flight.lat, flight.lon, 60),
    ) as [number, number][];
    // The line is continuous from the ORIGIN, so a transpacific route can land a world away
    // from the marker. Move the whole route by whole turns so the aircraft's own point sits on
    // the copy the map is looking at — where the marker was snapped.
    const planeLng = rawTraveled[rawTraveled.length - 1][1];
    const shift = wrapLonNear(planeLng, map.getCenter().lng) - planeLng;
    const traveled = rawTraveled.map(([lat, lon]) => [lat, lon + shift]) as [number, number][];
    // greatCirclePoints answers in [-180, 180], so the remaining leg is re-joined to the
    // traveled one at the aircraft rather than trusted to start on the same copy.
    const rawRemaining = normalizeLonContinuity(
      greatCirclePoints(flight.lat, flight.lon, dest.lat, dest.lon, 60),
    ) as [number, number][];
    const joinShift = wrapLonNear(rawRemaining[0][1], planeLng + shift) - rawRemaining[0][1];
    const remaining = rawRemaining.map(([lat, lon]) => [lat, lon + joinShift]) as [number, number][];

    const label = (airport: Airport) =>
      airport.iata + (IATA_CITIES[airport.iata] ? ` — ${IATA_CITIES[airport.iata]}` : '');

    const group = L.layerGroup([
      L.polyline(traveled, { color: '#005DAA', weight: 2.5, opacity: 0.8 }),
      L.polyline(remaining, { color: '#005DAA', weight: 1.5, dashArray: '6,4', opacity: 0.4 }),
      // Endpoint dots reuse the route's own normalised longitudes so they land on the same
      // world copy as the line.
      L.circleMarker([origin.lat, traveled[0][1]], {
        radius: 5,
        color: '#005DAA',
        fillColor: '#005DAA',
        fillOpacity: 0.7,
        weight: 1,
      }).bindTooltip(label(origin), { direction: 'top' }),
      L.circleMarker([dest.lat, remaining[remaining.length - 1][1]], {
        radius: 5,
        color: '#005DAA',
        fillColor: '#fff',
        fillOpacity: 0.9,
        weight: 2,
      }).bindTooltip(label(dest), { direction: 'top' }),
    ]).addTo(map);
    routeRef.current = group;
    routeAnchorLngRef.current = planeLng + shift;

    return () => {
      map.removeLayer(group);
      if (routeRef.current === group) {
        routeRef.current = null;
        routeAnchorLngRef.current = null;
      }
    };
  }, [selectedId, flights]);

  // ── Focus + region presets ────────────────────────────────────────────────
  // Every view-on-map action outside Live Ops (My Flights, Starlink "Track", the aircraft
  // dialog, the flight sheet, ⌘K) switches to Live and requests a move in the same commit —
  // while the Live panel is still `display:none` and Leaflet's cached size is 0×0. Animating
  // against a zero-size map projects to NaN and throws "Invalid LatLng object: (NaN, NaN)",
  // which used to unmount the whole dashboard. So: measure first, and if the map has no size
  // yet, hold the move until the ResizeObserver sees the panel again.
  useEffect(() => {
    if (focus) {
      requestMove((map) => {
        const zoom = Math.max(map.getZoom(), 6);
        flyOrJump(map, panelAwareCentre(map, [focus.lat, focus.lon], zoom), zoom, 0.8);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // The opening view comes from the map constructor (home hub or US_VIEW), so nothing moves
  // until the viewer actually picks a region.
  useEffect(() => {
    if (!regionRequest) return;
    const bounds = L.latLngBounds(regionBounds(regionRequest.id) as L.LatLngTuple[]);
    requestMove((m) => {
      // "US" on a phone returns to the phone's own opening framing, not a centred fit.
      const phone = regionRequest.id === 'us' ? phoneUsView(m.getSize()) : null;
      if (phone) flyOrJump(m, phone.center, phone.zoom, 1.2);
      else flyOrJumpToBounds(m, bounds, 1.2);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionRequest?.key]);

  return (
    <div
      ref={hostRef}
      data-map="live"
      className={className}
      role="application"
      aria-label="Live map of United Airlines flights"
    />
  );
}
