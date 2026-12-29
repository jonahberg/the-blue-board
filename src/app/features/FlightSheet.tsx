/**
 * The flight detail panel — the shadcn Sheet that replaces the old Leaflet popup.
 *
 * Moving out of the map's popup layer fixes three things the popup could not: it is a real
 * dialog (focus trap, Escape, an accessible name), it is not clipped by the map viewport,
 * and it survives a poll that moves or drops the marker underneath it.
 *
 * Behaviour carried over verbatim (inventory §18 "Flight popup", §16):
 *  - `?flight=<ident>` is written on open and removed on close, so the panel is shareable.
 *  - Route: FR24's own origin/dest when present, otherwise `estimateRoute()` with the
 *    "estimated route" note. An estimate is never presented as fact.
 *  - `/api/flight-times` is fetched per flight with precedence actual → estimated →
 *    scheduled, every time labelled with its airport's timezone.
 *  - Share falls back from the async clipboard to `execCommand` to `window.prompt`, because
 *    the first two are unavailable in exactly the mobile contexts that share most.
 *
 * The names it prints link to their homes in the dashboard (links part 2): a hub end of the big
 * route to its Schedule board, the type to the Fleet tab filtered to it, the tail to its aircraft
 * dialog and the Starlink badge to the Starlink tab; a ★ name stays a plain badge, as it is on
 * every other dashboard row. The ones that go to a tab are `fromOverlay`: following one closes this sheet (and any other
 * overlay) and lands as an arrival. The tail links are not, the one exception among the overlays'
 * links: a tail opens the aircraft dialog OVER this sheet, as its button did, so the
 * reader keeps their flight and the map's selection, and Escape returns focus to the tail. A tail
 * neither fleet knows links only when the Starlink roster knows it (`unmatchedTailLinks`). The
 * title stays plain; "Open flight page" under it is the flight's link.
 */

import { ChevronDown, ChevronUp, Eye, PlaneLanding, Split, Star, Zap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { cityFor } from '@/lib/airports.js';
import { normalizeWifi } from '@/lib/fleet-utils.js';
import { flightAwareIdent, isExpressFlight, operatedByLine } from '@/lib/express-operators.js';
import { matchExpress } from '@/lib/express-fleet.js';
import { expressDateLabel, expressOperatorLine, expressWifiLabel } from '@/lib/express-fleet-view.js';
import { decodeSquawk, getPhase } from '@/lib/flight-phase.js';
import { matchAircraft, unmatchedAircraftNote } from '@/lib/fleet-match.js';
import { fleetTypeCodeFor } from '@/lib/fleet-type-link.js';
import { getFlightPopupMetrics } from '@/lib/flight-popup.js';
import { openFocusOptions } from '@/lib/input-modality.js';
import { parseFlightIdent } from '@/lib/flight-page.js';
import { gatePreview, inconsistentFlightTimes, sameFlightNumber } from '@/lib/flight-preview';
import { flightLegPath, legDay, legDayWords, liveFlightIsLeg } from '@/lib/flight-leg.js';
import { flightActions } from '@/lib/flight-actions';
import { trackFeature, trackSignal, trackWatch } from '@/lib/feature-events';
import { useVisibleSignal } from '../hooks/useVisibleSignal';
import { unmatchedTailLinks } from '@/lib/name-links.js';
import { STARLINK_TAB_HREF } from '@/lib/starlink-link.js';
import { liveryForTail } from '@/lib/special-livery.js';
import { resolveFlightRoute } from '../data/route';
import { airportTz, formatTimeWithTz } from '@/lib/time-format.js';
import { flightTimesErrorText } from '@/lib/watch-utils.js';
import { ApiError, fetchFlightTimes } from '../data/api';
import { shareUrl } from '../data/share';
import type { ExpressAircraft, Flight, FlightTimes, TimeTriple } from '../data/types';
import { useFeed } from '../state/feed';
import { useFleet } from '../state/fleet';
import { useOpeningInput, useMediaQuery } from '../state/hooks';
import { useUi } from '../state/ui';
import { useWatch } from '../state/watch';
import { DashLink } from './DashLink';
import { HubLink, TailLink, TypeLink } from './EntityLinks';
import { SpecialLiveryBadge } from './SpecialLiveryBadge';

/**
 * Write or clear `?flight=` without adding a history entry. Clearing also takes out `?q=`, the
 * flight link's older name (`useDeepLinks` opens the sheet from either), so a reload after the
 * sheet is closed does not open it again.
 */
function setFlightParam(ident: string | null) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (ident) url.searchParams.set('flight', ident);
  else {
    url.searchParams.delete('flight');
    url.searchParams.delete('q');
  }
  window.history.replaceState(null, '', url);
}

// The clipboard-with-fallbacks helper moved to `../data/share` when the aircraft dialog
// needed the same behaviour.

/** actual → estimated → scheduled, with the delta against scheduled when it is material. */
function resolveTime(triple: TimeTriple | undefined, tz: string | null | undefined) {
  if (!triple) return null;
  const chosen = triple.actual ?? triple.estimated ?? triple.scheduled ?? null;
  if (!chosen) return null;
  const kind: 'Actual' | 'Est' | 'Sched' = triple.actual
    ? 'Actual'
    : triple.estimated
      ? 'Est'
      : 'Sched';
  const text = formatTimeWithTz(chosen, tz ?? undefined) as string | null;
  if (!text) return null;

  let delta: { label: string; tone: 'ok' | 'late' | 'early' } | null = null;
  let scheduledText: string | null = null;
  if (triple.scheduled && chosen !== triple.scheduled) {
    const diffMin = Math.round(
      (Date.parse(chosen) - Date.parse(triple.scheduled)) / 60000,
    );
    if (Number.isFinite(diffMin)) {
      if (Math.abs(diffMin) <= 5) delta = { label: 'On time', tone: 'ok' };
      else if (diffMin > 0) delta = { label: `+${diffMin}m`, tone: 'late' };
      // `${diffMin}m` already carries the minus sign; "-7m early" read as a double negative.
      else delta = { label: `${diffMin}m`, tone: 'early' };
      if (Math.abs(diffMin) > 5) {
        scheduledText = formatTimeWithTz(triple.scheduled, tz ?? undefined) as string | null;
      }
    }
  }
  return { kind, text, delta, scheduledText };
}

function TimeRow({
  label,
  triple,
  tz,
}: {
  label: string;
  triple: TimeTriple | undefined;
  tz: string | null | undefined;
}) {
  const resolved = resolveTime(triple, tz);
  if (!resolved) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
      <span className="w-28 shrink-0 text-muted-foreground">{label}</span>
      <span className="font-mono tabular-nums">{resolved.text}</span>
      <span className="text-[10px] uppercase text-muted-foreground">{resolved.kind}</span>
      {resolved.delta ? (
        <Badge
          variant="outline"
          className={
            resolved.delta.tone === 'late'
              ? 'border-bb-warn/30 text-bb-warn'
              : resolved.delta.tone === 'early'
                ? 'border-bb-info/30 text-bb-info'
                : 'border-bb-ok/30 text-bb-ok'
          }
        >
          {resolved.delta.label}
        </Badge>
      ) : null}
      {resolved.scheduledText ? (
        <span className="text-[11px] text-muted-foreground">Sched {resolved.scheduledText}</span>
      ) : null}
    </div>
  );
}

/** What the source field means, in words (the raw tier ids are internal). */
const TIMES_SOURCE_LABEL: Record<string, string> = {
  'schedule-cache': 'hub schedule board',
  'schedule-cache+fr24': 'hub schedule board + Flightradar24 live',
  fr24: 'Flightradar24 live tracking (no schedule times)',
};

/**
 * The violet Starlink fact, as a quiet link to the Starlink tab (the badge is not a control). As a
 * link the badge would take the default variant's `[a]:hover:` fill, United blue under violet
 * text; its own hover replaces it (tailwind-merge in `Badge` keeps the later class).
 */
function StarlinkBadgeLink() {
  return (
    <Badge
      asChild
      className="overflow-visible border-bb-starlink/30 bg-bb-starlink/10 text-bb-starlink [a]:hover:bg-bb-starlink/20"
    >
      <DashLink href={STARLINK_TAB_HREF} fromOverlay>
        <Zap aria-hidden="true" /> Starlink confirmed
      </DashLink>
    </Badge>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="font-mono tabular-nums">{value}</dd>
    </div>
  );
}

export function FlightSheet({ openingInput }: { openingInput?: ReturnType<typeof useOpeningInput> }) {
  const { selection, select, focusOn, announce, seedConnection, setTab } = useUi();
  const { flights } = useFeed();
  const { fleetByReg, expressByReg, starlink, special, loading: fleetLoading } = useFleet();
  const watch = useWatch();

  const open = selection !== null;

  // Where focus lands when the panel opens. Radix would focus the first button ("More details" /
  // "Center map"), and after a click or tap on a map marker that button showed a focus ring the
  // visitor never asked for. The panel's heading takes focus instead (`tabIndex={-1}`: reachable
  // by script, not a Tab stop), so a keyboard or screen-reader user lands on the flight's name and
  // the first Tab reaches the same controls as before. Opened by a pointer, the focus is asked to
  // show no ring (`focusVisible: false`, src/lib/input-modality.js); opened from the keyboard, the
  // heading shows the global ring. No outline is removed anywhere.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const lastInput = useOpeningInput(openingInput);
  const focusTitleOnOpen = useCallback((event: Event) => {
    event.preventDefault();
    titleRef.current?.focus(openFocusOptions(lastInput.current));
  }, [lastInput]);

  // F20: a right-hand panel covers the map centre below ~1024px (and the whole screen on a
  // phone), so every "View on map" landed on a sheet hiding the plane it had just centred.
  // Below lg the panel is a bottom sheet that PEEKS at 40dvh — the map's centre stays in view —
  // and expands on request. It drops back to the peek whenever it gets a new subject or the
  // viewer asks to see the map.
  const wide = useMediaQuery('(min-width: 1024px)');
  const [expanded, setExpanded] = useState(false);
  const pin = selection?.kind === 'ident' ? selection.leg : null;
  /** The freshest row for the selected aircraft, so the panel tracks the poll. */
  const flight: Flight | null = useMemo(() => {
    if (!selection) return null;
    if (selection.kind === 'flight') {
      return flights.find((f) => f.fr24id === selection.flight.fr24id) ?? selection.flight;
    }
    return (
      flights.find(
        (f) => sameFlightNumber(f.flightIATA || f.callsign, selection.ident) &&
          (!pin || (pin.dep > 0 && liveFlightIsLeg(f, pin, Date.now() / 1000))),
      ) ?? null
    );
  }, [selection, flights, pin]);

  const ident =
    selection?.kind === 'ident'
      ? selection.ident
      : flight
        ? flight.flightIATA || flight.callsign
        : null;

  const selectionKey = selection?.kind === 'flight' ? `f:${selection.flight.fr24id}:${ident}`
    : pin ? `board:${ident}:${pin.from}:${pin.to}:${pin.date}:${pin.dep}` : ident || '';
  // Ephemeral timestamps only. A change of subject or dismissal resets
  // both windows. Feed updates that keep this selection never restart them.
  const addedAt = useRef<number | null>(null);
  const rowOpenedAt = useRef<number | null>(null);
  const fromSchedule = selection?.kind === 'ident' && selection.source === 'schedule';
  useEffect(() => {
    setExpanded(false);
    addedAt.current = null;
    rowOpenedAt.current = fromSchedule ? performance.now() : null;
  }, [selectionKey, fromSchedule]);
  const visible = useVisibleSignal('flight_detail', 'visible', 'flight_sheet', Boolean(ident));
  const [answer, setTimes] = useState<{
    key: string;
    data: FlightTimes | null;
    error: string | null;
    loading: boolean;
  }>({ key: '', data: null, error: null, loading: false });
  // Switching markers must drop the previous departure before the new effect runs.
  const response = answer.key === selectionKey ? answer : { data: null, error: null, loading: true };

  // `?flight=` mirrors the open panel — but only ever CLEARS the param on a real close.
  // Clearing it on mount would wipe the incoming deep link before the feed has answered and
  // `useDeepLinks` has had a chance to resolve it, so `/?flight=UA188` would silently do
  // nothing on a cold load.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && ident) setFlightParam(ident);
    else if (wasOpen.current) setFlightParam(null);
    wasOpen.current = open;
  }, [open, ident]);

  const mapDelayMs = selection?.kind === 'flight' ? selection.mapDelayMs ?? 0 : 0;
  useEffect(() => {
    if (!open || !ident) {
      setTimes({ key: '', data: null, error: null, loading: false });
      return undefined;
    }
    const controller = new AbortController();
    setTimes({ key: selectionKey, data: null, error: null, loading: true });
    const lookup = () => fetchFlightTimes(ident, controller.signal, pin?.from, pin?.dep).then(
      (data) => {
        if (controller.signal.aborted) return;
        setTimes({
          key: selectionKey,
          data: data.success ? data : null,
          error: data.success ? null : (data.error ?? 'No schedule data for this flight today.'),
          loading: false,
        });
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        setTimes({
          key: selectionKey,
          data: null,
          error: flightTimesErrorText(err instanceof ApiError ? err.status : null),
          loading: false,
        });
      },
    );
    // The live route, aircraft and share link are already available. Only the
    // schedule request waits for a rapid sequence of map picks to settle.
    const timer = mapDelayMs ? window.setTimeout(lookup, mapDelayMs) : undefined;
    if (!mapDelayMs) void lookup();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, ident, selectionKey, pin?.from, pin?.dep, mapDelayMs]);

  // Resolved once in src/app/data/route.ts so the map draws exactly the route this panel
  // names — including an estimated one.
  const liveRoute = useMemo(() => resolveFlightRoute(flight), [flight]);
  const nowSec = Date.now() / 1000;
  const wrongLeg = inconsistentFlightTimes(ident ?? '', pin, Boolean(flight), response.data, nowSec);
  const actions = flightActions(
    ident ?? '', flight, wrongLeg ? null : response.data, flights, nowSec,
  );
  const { compare, alternatives, inbound, delayed } = actions;
  const mismatch = wrongLeg || actions.mismatch;
  const leg = pin ?? actions.leg;
  const routeVisible = useVisibleSignal(
    'flight_detail', alternatives ? 'alternatives_visible' : 'compare_visible', 'flight_sheet', !response.loading,
  );
  const times = mismatch
    ? { loading: false, data: null, error: 'The schedule returned a different leg. Check United for times on this flight.' }
    : response;
  const route = !flight && leg ? { ...liveRoute, originIata: leg.from, destIata: leg.to } : liveRoute;
  const united = parseFlightIdent(ident)?.ident;
  const pageLeg = pin ?? (leg?.dep ? { ...leg, date: legDay(leg.from, leg.dep) } : null);

  const aircraft = useMemo(
    () => (flight ? (matchAircraft(flight, fleetByReg) as Record<string, unknown> | null) : null),
    [flight, fleetByReg],
  );
  // Only when the mainline database misses: a United Express tail from the Express fleet. It is
  // a separate lookup so `matchAircraft` (and every mainline count) stays mainline-only.
  const expressAircraft = useMemo(
    () => (flight && !aircraft ? (matchExpress(flight, expressByReg) as ExpressAircraft | null) : null),
    [flight, aircraft, expressByReg],
  );

  const onShare = useCallback(async () => {
    if (!ident) return;
    const url = new URL(window.location.href);
    url.hash = '';
    url.searchParams.set('flight', ident);
    trackFeature('flight_detail', 'share', 'flight_sheet');
    const result = await shareUrl(pin && united ? new URL(flightLegPath(united, pin), url).href : url.toString());
    announce(result === 'copied' ? `Link to ${ident} copied` : `Link to ${ident} ready to copy`);
  }, [ident, announce, pin, united]);

  const phase = flight
    ? (getPhase(flight.alt, flight.vr, flight.spd) as { phase: string; icon: string })
    : null;
  const squawk = flight
    ? (decodeSquawk(flight.squawk) as { text: string; cls: string } | null)
    : null;
  const metrics = flight
    ? (getFlightPopupMetrics(flight) as { altFt: number | null; altPct: number; speedText: string })
    : null;
  const reg = (aircraft?.r as string | undefined) ?? expressAircraft?.r ?? flight?.reg ?? '';
  /** Per-cabin blocks, in the database's own order (NJ / NPP / NE+ / NY etc). */
  const seats = Object.entries(
    (aircraft?.seats as Record<string, number> | undefined) ?? {},
  ).filter(([, count]) => Number(count) > 0);
  const isStarlink = Boolean(reg) && starlink.tails.has(reg);
  const expressStarlink = Boolean(expressAircraft) && (isStarlink || expressAircraft?.w === 'Starlink');
  /** 'Starlink', 'No Wi-Fi' (verified for the type) or '' — unknown is not stated. */
  const expressWifi = expressAircraft ? (expressWifiLabel(expressAircraft, expressStarlink) as string) : '';
  /** A cabin only when one is verified for the type and operator — never a guessed seat count. */
  const expressSeats = expressAircraft?.c
    ? Object.entries(expressAircraft.seats ?? {}).filter(([, count]) => Number(count) > 0)
    : [];
  const specialEntry = reg ? special.get(reg) : undefined;
  // The mainline type links by this tail's fleet type, never by the printed string.
  const typeCode = aircraft ? fleetTypeCodeFor({ reg, fleetByReg }) : null;
  const livery = liveryForTail(reg);
  const watched = ident ? watch.isWatched(ident) : false;
  const addVisible = useVisibleSignal('watch', 'add_visible', 'flight_sheet', Boolean(ident) && !watched);
  // F11: label times in the AIRPORT's clock. Most tiers send no zone; the airport table knows it.
  const originTz =
    times.data?.origin?.tz || airportTz(times.data?.origin?.iata || route.originIata) || undefined;
  const destTz =
    times.data?.destination?.tz || airportTz(times.data?.destination?.iata || route.destIata) || undefined;
  const arrival = route.estimated || (flight && !leg?.dep) ? null : gatePreview(times.data, destTz);
  return (
    <Sheet
      open={open}
      modal={false}
      onOpenChange={(next) => {
        if (!next) {
          if (rowOpenedAt.current !== null && performance.now() - rowOpenedAt.current < 3000) {
            trackSignal('flight_detail', 'quick_dismiss', 'schedule');
          }
          rowOpenedAt.current = null;
          select(null);
        }
      }}
    >
      {/*
        Non-modal, with no overlay and no close-on-outside-interaction. This panel sits
        BESIDE the live map rather than over it: a modal Radix dialog dims the map, makes it
        inert to pan, zoom and marker clicks, and closes itself on the first map click — so
        "Center map" would fly a map the viewer could not see or touch. Escape and the ✕ still
        close it, and clicking another aircraft swaps the panel's subject instead.
      */}
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        data-peek={!wide && !expanded ? 'true' : undefined}
        showOverlay={false}
        onOpenAutoFocus={focusTitleOnOpen}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        className={
          wide
            ? 'w-full overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md'
            : `gap-0 overflow-y-auto rounded-t-xl ${expanded ? 'max-h-[85dvh]' : 'max-h-[40dvh]'}`
        }
      >
        <SheetHeader className="gap-1 pb-2 pt-2">
          {/* pr-12 keeps the row clear of the sheet's absolutely-placed close button. */}
          <div key={selectionKey} ref={visible} className="flex flex-wrap items-center gap-2 pr-12">
            <SheetTitle ref={titleRef} tabIndex={-1} className="font-mono text-xl">
              {ident ?? 'Flight'}
            </SheetTitle>
            {ident && (
              <Button
                size="sm"
                className="min-h-11 pointer-fine:md:min-h-9"
                ref={addVisible}
                variant={watched ? 'default' : 'outline'}
                onClick={() => {
                  const nowWatched = watch.toggle(
                    ident,
                    leg ? `${leg.from}→${leg.to}` : '',
                    phase?.phase ?? '',
                  );
                  trackWatch(nowWatched, 'flight_sheet');
                  const now = performance.now();
                  if (!nowWatched && addedAt.current !== null && now - addedAt.current < 10_000) {
                    trackSignal('watch', 'quick_undo', 'flight_sheet');
                  }
                  addedAt.current = nowWatched ? now : null;
                  announce(nowWatched ? `Watching ${ident}` : `Stopped watching ${ident}`);
                }}
                aria-pressed={watched}
              >
                <Eye aria-hidden="true" /> {watched ? 'Watching' : 'Watch'}
              </Button>
            )}
            {!wide ? (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto min-h-11 min-w-11 text-xs"
                aria-expanded={expanded}
                onClick={() => {
                  trackFeature('flight_detail', expanded ? 'collapse' : 'expand', 'flight_sheet');
                  setExpanded((value) => !value);
                }}
              >
                {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
                <span className="max-sm:sr-only">{expanded ? 'Show map' : 'More details'}</span>
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {phase ? (
              <Badge variant="secondary">
                <span aria-hidden="true">{phase.icon}</span> {phase.phase}
              </Badge>
            ) : (
              <Badge variant="outline">Not in the live feed</Badge>
            )}
            {times.data?.cancelled ? <Badge variant="destructive">Cancelled</Badge> : null}
            {times.data?.diverted ? <Badge variant="destructive">Diverted</Badge> : null}
            {delayed && !times.data?.cancelled && !times.data?.diverted && (
              <Badge variant="outline" className="text-bb-warn">Delayed</Badge>
            )}
            <SheetDescription className="text-xs">
              {route.originIata || route.destIata
                ? `${cityFor(route.originIata) || route.originIata || '?'} → ${cityFor(route.destIata) || route.destIata || '?'}`
                : 'Flight details'}
              {pin && <span> · {legDayWords(pin.date)} departure</span>}
            </SheetDescription>
          </div>
          {/* Who actually flies it, from the callsign (the feed's airline field is always UAL).
              Display only — the ident above stays the feed's own. An Express flight also shows
              the operator's own callsign (SKW5123), which is what ATC and FR24 call it. */}
          {flight && operatedByLine(flight) ? (
            <p className="text-xs text-muted-foreground">
              {operatedByLine(flight)}
              {isExpressFlight(flight) && flight.callsign !== ident ? (
                <span className="font-mono"> · {flight.callsign}</span>
              ) : null}
            </p>
          ) : null}
        </SheetHeader>

        <div className="space-y-5 px-4 pb-8">
          {/* Only the three emergency codes get the red banner. decodeSquawk() also decodes
              1200 (VFR) with an empty class, which is routine — the Ticker filters on the
              same `squawk-alert` class for the same reason. */}
          {squawk && squawk.cls === 'squawk-alert' ? (
            <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
              {squawk.text}
            </p>
          ) : null}

          <div className="rounded-lg border bg-card px-3 py-2">
            {/* A hub end links to its Schedule board (quiet); any other airport is plain. */}
            <div className="flex items-center justify-between">
              <div className="font-mono text-3xl font-semibold">
                {route.originIata ? <HubLink code={route.originIata} fromOverlay /> : '—'}
              </div>
              {arrival ? (
                <span className="flex min-w-0 flex-col items-center px-1 text-center text-[11px] leading-4">
                  <span className="text-muted-foreground">{arrival.kind}</span>
                  <span className="font-mono font-medium tabular-nums">{arrival.time}</span>
                </span>
              ) : (
                <span aria-hidden="true" className="text-muted-foreground">→</span>
              )}
              <div className="font-mono text-3xl font-semibold">
                {route.destIata ? <HubLink code={route.destIata} fromOverlay /> : '—'}
              </div>
            </div>
            {route.estimated ? (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Route estimated from position and heading — not reported by the feed.
              </p>
            ) : null}
            {(united || compare) && (
              <div className="mt-2 grid auto-cols-fr grid-flow-col divide-x border-t text-xs font-medium">
                {united && (
                  <button type="button" className="flex min-h-11 items-center justify-center gap-1.5 px-1 text-primary hover:underline"
                    onClick={() => {
                      trackFeature('flight_detail', 'check_connection', 'flight_sheet');
                      seedConnection(united, '', leg);
                      select(null);
                      setTab('myflight', { scrollTo: 'myflight-check' });
                    }}>
                    <Split className="size-4 shrink-0" aria-hidden="true" /> Check connection
                  </button>
                )}
                {compare && (
                  <a key={selectionKey} ref={routeVisible} className="flex min-h-11 items-center justify-center gap-1.5 px-1 text-center text-primary hover:underline"
                    href={compare.href}
                    onClick={() => trackFeature('flight_detail', alternatives ? 'alternatives' : 'compare_flights', 'flight_sheet')}>
                    {alternatives ? 'Find alternatives' : 'Compare flights'}{' '}
                    <span className="sr-only">{compare.from} → {compare.to}</span>
                  </a>
                )}
              </div>
            )}
            {inbound && (
              <button type="button" className="flex min-h-11 w-full items-center gap-2 border-t text-left text-xs text-primary hover:underline"
                onClick={() => {
                  trackFeature('flight_detail', 'inbound', 'flight_sheet');
                  select({ kind: 'flight', flight: inbound });
                  focusOn(inbound.lat, inbound.lon);
                }}>
                <PlaneLanding className="size-4 shrink-0" aria-hidden="true" />
                Track inbound aircraft
                <span className="ml-auto font-mono">{inbound.flightIATA || inbound.callsign} {inbound.origin} → {inbound.dest}</span>
              </button>
            )}
          </div>

          {flight && metrics ? (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {flight.positionEstimated ? 'Estimated position' : 'Live position'}
                </h3>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-11 text-xs pointer-fine:md:h-7 pointer-fine:md:min-h-0"
                  onClick={() => {
                    setExpanded(false);
                    focusOn(flight.lat, flight.lon);
                  }}
                >
                  Center map
                </Button>
              </div>
              {flight.positionEstimated ? (
                <p className="mb-2 text-xs text-muted-foreground">
                  Out of receiver range — Flightradar24 is projecting this position from the flight&apos;s
                  last report and route.
                </p>
              ) : null}
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <Metric
                  label="Altitude"
                  value={metrics.altFt ? `${metrics.altFt.toLocaleString()} ft` : 'N/A'}
                />
                <Metric label="Speed" value={metrics.speedText} />
                <Metric label="Heading" value={`${Math.round(flight.hdg || 0)}°`} />
                <Metric
                  label="V/S"
                  value={
                    flight.vr ? `${Math.round(flight.vr * 196.85).toLocaleString()} fpm` : '—'
                  }
                />
              </dl>
              {/* D10: altitude against a 41,000 ft scale — labelled, because an unlabelled
                  filling bar under the metrics reads as route progress. */}
              <div
                role="meter"
                aria-label={`Altitude: ${metrics.altFt ? `${metrics.altFt.toLocaleString()} ft` : 'unknown'} of a 41,000 ft scale`}
                aria-valuemin={0}
                aria-valuemax={41000}
                aria-valuenow={metrics.altFt ?? 0}
                className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${metrics.altPct}%` }}
                />
              </div>
              <div className="mt-1 flex justify-between text-[10px] text-muted-foreground" aria-hidden="true">
                <span>Altitude scale</span>
                <span>0 – 41,000 ft</span>
              </div>
            </div>
          ) : null}

          <Separator />

          <div>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Aircraft
            </h3>
            {aircraft ? (
              <div className="space-y-1.5 text-sm">
                {/* The tail is this line's identity (link colour), the type and the badges quiet.
                    The two names are 44 px tall on touch (`hit="inline"`) rather than carrying
                    boxes that could overlap side by side. */}
                <div className="flex flex-wrap items-center gap-2">
                  <TypeLink typeCode={typeCode} hit="inline" fromOverlay className="font-medium">
                    {String(aircraft.t ?? '')}
                  </TypeLink>
                  {/* Not `fromOverlay`: the dialog opens over this sheet, which stays. */}
                  <TailLink reg={reg} hit="inline" className="font-mono text-sm" />
                  {isStarlink ? <StarlinkBadgeLink /> : null}
                  {specialEntry ? (
                    // Plain, as a ★ name is on every other dashboard row.
                    <Badge variant="outline">
                      <Star aria-hidden="true" /> {specialEntry.name}
                    </Badge>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  {/* normalizeWifi turns the database's raw codes ("Satl Ku") into the
                      names the rest of the site shows ("Satellite Ku"). */}
                  {[aircraft.c, normalizeWifi(aircraft.w), aircraft.i].filter(Boolean).join(' · ') ||
                    '—'}
                </p>
                {seats.length > 0 ? (
                  <p className="flex flex-wrap items-center gap-1 text-xs">
                    {seats.map(([cabin, count]) => (
                      <span
                        key={cabin}
                        className="rounded border px-1.5 py-0.5 font-mono tabular-nums"
                      >
                        {count}
                        {cabin}
                      </span>
                    ))}
                    {aircraft.tot ? (
                      <span className="text-muted-foreground">({String(aircraft.tot)} total)</span>
                    ) : null}
                  </p>
                ) : aircraft.tot ? (
                  <p className="text-xs text-muted-foreground">{String(aircraft.tot)} seats</p>
                ) : null}
              </div>
            ) : expressAircraft && flight ? (
              <div className="space-y-1.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {/* The Express fleet's type when a board or the roster has named it; otherwise
                      the feed's own designator, which is a reading, not a guess. */}
                  {/* A regional type has no fleet page: plain. */}
                  <span className="font-medium">{expressAircraft.t || flight.acType || 'Type unknown'}</span>
                  <TailLink reg={reg} hit="inline" className="font-mono text-sm" />
                  {expressStarlink ? <StarlinkBadgeLink /> : null}
                </div>
                <p className="text-xs text-muted-foreground">{expressOperatorLine(expressAircraft)}</p>
                {/* Wi-Fi is stated when it is Starlink, or "No Wi-Fi" for a type verified to have
                    none; otherwise it is unknown, and a blank here must not read as "no Wi-Fi". */}
                {expressAircraft.c || expressWifi ? (
                  <p className="text-xs text-muted-foreground">
                    {[expressAircraft.c, expressWifi].filter(Boolean).join(' · ')}
                  </p>
                ) : null}
                {expressSeats.length > 0 ? (
                  <p className="flex flex-wrap items-center gap-1 text-xs">
                    {expressSeats.map(([cabin, count]) => (
                      <span key={cabin} className="rounded border px-1.5 py-0.5 font-mono tabular-nums">
                        {count}
                        {cabin}
                      </span>
                    ))}
                    {expressAircraft.tot ? (
                      <span className="text-muted-foreground">({String(expressAircraft.tot)} total)</span>
                    ) : null}
                  </p>
                ) : expressAircraft.c && expressAircraft.tot ? (
                  <p className="text-xs text-muted-foreground">{String(expressAircraft.tot)} seats</p>
                ) : null}
                {expressDateLabel(expressAircraft.fs) ? (
                  <p className="text-[11px] text-muted-foreground">
                    Seen flying United since {expressDateLabel(expressAircraft.fs)}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {/* "Loading" and "not in the database" are different facts. Asserting the
                    second while the fleet is still downloading tells a mainline passenger
                    their aircraft is a United Express jet. The feed's ICAO code stays plain (it
                    names no one fleet type). The tail links only when the Starlink roster knows
                    it: otherwise the dialog has nothing this line does not already say
                    (`unmatchedTailLinks`). Not `fromOverlay`, as the other tails. */}
                {flight ? (
                  <>
                    {flight.acType || 'Unknown type'}
                    {flight.reg ? (
                      <>
                        {' · '}
                        {unmatchedTailLinks(flight.reg, starlink.aircraft) ? (
                          <TailLink reg={flight.reg} hit="inline" />
                        ) : (
                          flight.reg
                        )}
                      </>
                    ) : null}{' '}
                    ({fleetLoading ? 'Loading aircraft data…' : unmatchedAircraftNote(flight.acType)})
                  </>
                ) : (
                  'No aircraft reported.'
                )}
              </p>
            )}
            {livery ? <SpecialLiveryBadge livery={livery} className="mt-2" /> : null}
          </div>

          <Separator />

          <div>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Times
            </h3>
            {pin && pin.dep > 0 && !times.data && !times.loading && (
              <TimeRow label="Board departure" triple={{ scheduled: new Date(pin.dep * 1000).toISOString() }} tz={originTz} />
            )}
            {times.loading ? (
              <div className="space-y-2">
                <Skeleton className="h-5" />
                <Skeleton className="h-5" />
                <Skeleton className="h-5" />
              </div>
            ) : times.data ? (
              <div className="space-y-1.5">
                <TimeRow
                  label="Gate departure"
                  triple={times.data.departure?.gate}
                  tz={originTz}
                />
                <TimeRow
                  label="Takeoff"
                  triple={times.data.departure?.takeoff}
                  tz={originTz}
                />
                <TimeRow
                  label="Landing"
                  triple={times.data.arrival?.landing}
                  tz={destTz}
                />
                <TimeRow
                  label="Gate arrival"
                  triple={times.data.arrival?.gate}
                  tz={destTz}
                />
                <p className="pt-1 text-[11px] text-muted-foreground">
                  Times from{' '}
                  {TIMES_SOURCE_LABEL[times.data.source ?? ''] ?? times.data.source ?? 'AeroDataBox'} —
                  check united.com or the airport display before you travel.
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {times.error ?? 'No schedule data for this flight today.'}
              </p>
            )}
          </div>

          <Separator />

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="min-h-11 pointer-fine:md:min-h-9" onClick={() => void onShare()}>
              Share
            </Button>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {/* The flight's own page (/flight/UA929): times, its 30-day record, a link to share. */}
            {united ? (
              <a
                className="text-primary underline-offset-2 hover:underline"
                href={flightLegPath(united, pageLeg)}
                onClick={() => trackFeature('flight_detail', 'flight_page', 'flight_sheet')}
              >
                Open flight page
              </a>
            ) : null}
            {ident ? (
              <a
                className="text-primary underline-offset-2 hover:underline"
                // Express flights use their operator's callsign; mainline gets UAL + number
                // (flightAwareIdent — a callsign must not become UALL123).
                href={`https://flightaware.com/live/flight/${flightAwareIdent(ident, flight?.callsign)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                FlightAware
              </a>
            ) : null}
            {reg ? (
              <a
                className="text-primary underline-offset-2 hover:underline"
                href={`https://www.planespotters.net/search?q=${encodeURIComponent(reg)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Planespotters
              </a>
            ) : null}
            {flight?.icao24 ? (
              <a
                className="text-primary underline-offset-2 hover:underline"
                href={`https://globe.adsbexchange.com/?icao=${encodeURIComponent(flight.icao24)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                ADS-B Exchange
              </a>
            ) : null}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
