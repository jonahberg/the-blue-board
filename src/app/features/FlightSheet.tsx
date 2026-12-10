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

import { Eye, Star, Zap } from 'lucide-react';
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
import { modalityOf, openFocusOptions } from '@/lib/input-modality.js';
import { flightLegPath, legDay, legDayLabel, legDayWords, legIsCurrent, liveFlightIsLeg, timesAreLeg, writeLegParams } from '@/lib/flight-leg.js';
import { parseFlightIdent } from '@/lib/flight-page.js';
import { unmatchedTailLinks } from '@/lib/name-links.js';
import { STARLINK_TAB_HREF } from '@/lib/starlink-link.js';
import { liveryForTail } from '@/lib/special-livery.js';
import { resolveFlightRoute } from '../data/route';
import { airportTz, formatTimeWithTz } from '@/lib/time-format.js';
import { flightTimesErrorText } from '@/lib/watch-utils.js';
import { scheduledAircraftLine, TAIL_PENDING_WORDS } from '@/lib/schedule-phone-row.js';
import { ApiError, fetchFlightTimes } from '../data/api';
import { shareUrl } from '../data/share';
import type { ExpressAircraft, Flight, FlightTimes, TimeTriple } from '../data/types';
import { useFeed } from '../state/feed';
import { useFleet } from '../state/fleet';
import { useMediaQuery } from '../state/hooks';
import { useUi } from '../state/ui';
import type { FlightLeg } from '../state/ui';
import { useWatch } from '../state/watch';
import { DashLink } from './DashLink';
import { HubLink, TailLink, TypeLink } from './EntityLinks';
import { SpecialLiveryBadge } from './SpecialLiveryBadge';

/** Write or clear `?flight=` without adding a history entry. */
/** `?flight=` names the flight and, when the panel shows one leg of it, that leg (reloads open it). */
function flightParams(url: URL, ident: string | null, leg: FlightLeg | null) {
  if (ident) url.searchParams.set('flight', ident);
  else url.searchParams.delete('flight');
  writeLegParams(url.searchParams, ident ? leg : null);
}

function setFlightParam(ident: string | null, leg: FlightLeg | null = null) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  flightParams(url, ident, leg);
  window.history.replaceState(null, '', url);
}

// The clipboard-with-fallbacks helper moved to `../data/share` when the aircraft dialog
// needed the same behaviour.

/**
 * actual → expected → scheduled, with the delta against scheduled when it is material.
 * /api/flight-times sends "" for a time it does not have, so the fallback is `||`, never `??`.
 * The kind is a word, the one the flight page uses ("Expected"; "EST" would read as Eastern time).
 */
function resolveTime(triple: TimeTriple | undefined, tz: string | null | undefined) {
  if (!triple) return null;
  const chosen = triple.actual || triple.estimated || triple.scheduled || null;
  if (!chosen) return null;
  const kind: 'Actual' | 'Expected' | 'Scheduled' = triple.actual
    ? 'Actual'
    : triple.estimated
      ? 'Expected'
      : 'Scheduled';
  const text = formatTimeWithTz(chosen, tz ?? undefined) as string | null;
  if (!text) return null;

  let delta: { label: string; tone: 'ok' | 'late' | 'early' } | null = null;
  let scheduledText: string | null = null;
  // One badge rule: an actual or an expected time is measured against the schedule (On time within
  // five minutes, else the difference); the schedule itself gets no badge.
  if (triple.scheduled && (triple.actual || triple.estimated)) {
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
  // Two columns: every label shares one left edge and every time another, and whatever follows a
  // time (its kind, the delta, the schedule note) wraps inside the time's column, never under the label.
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-baseline gap-x-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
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
          <span className="text-[11px] text-muted-foreground">Scheduled {resolved.scheduledText}</span>
        ) : null}
      </span>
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

export function FlightSheet() {
  const { selection, select, focusOn, announce } = useUi();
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
  const lastInput = useRef<'keyboard' | 'pointer' | null>(null);
  useEffect(() => {
    const note = (event: Event) => {
      lastInput.current = modalityOf(event.type) ?? lastInput.current;
    };
    document.addEventListener('pointerdown', note, true);
    document.addEventListener('keydown', note, true);
    return () => {
      document.removeEventListener('pointerdown', note, true);
      document.removeEventListener('keydown', note, true);
    };
  }, []);
  const focusTitleOnOpen = useCallback((event: Event) => {
    event.preventDefault();
    titleRef.current?.focus(openFocusOptions(lastInput.current));
  }, []);

  // F20: a right-hand panel covers the map centre below ~1024px (and the whole screen on a
  // phone), so every "View on map" landed on a sheet hiding the plane it had just centred.
  // Below lg the panel is a bottom sheet that PEEKS at 40dvh — the map's centre stays in view —
  // and expands on request. It drops back to the peek whenever it gets a new subject or the
  // viewer asks to see the map.
  const wide = useMediaQuery('(min-width: 1024px)');
  const [expanded, setExpanded] = useState(false);
  /**
   * Which leg of the number, when the opener knew (a Schedule row, a leg address): the sheet shows
   * only that leg, if it is yesterday's, today's or tomorrow's. A leg whose day is over is no leg:
   * the panel then answers for the number, as it always has.
   */
  const askedLeg = selection?.kind === 'ident' ? (selection.leg ?? null) : null;
  const leg = askedLeg && legIsCurrent(askedLeg, Date.now() / 1000) ? askedLeg : null;
  const selectionKey =
    selection?.kind === 'flight'
      ? `f:${selection.flight.fr24id}`
      : selection
        ? `i:${selection.ident}${leg ? `:${leg.from}-${leg.to}-${leg.date}` : ''}`
        : '';
  useEffect(() => setExpanded(false), [selectionKey]);

  /** The freshest row for the selected aircraft, so the panel tracks the poll. */
  const flight: Flight | null = useMemo(() => {
    if (!selection) return null;
    if (selection.kind === 'flight') {
      return flights.find((f) => f.fr24id === selection.flight.fr24id) ?? selection.flight;
    }
    // The feed knows a number, not a leg: for a named leg, only an aircraft that IS that leg.
    return (
      flights.find(
        (f) =>
          (f.flightIATA === selection.ident || f.callsign === selection.ident) &&
          (!leg || liveFlightIsLeg(f, leg, Date.now() / 1000)),
      ) ?? null
    );
  }, [selection, flights, leg]);

  const ident =
    selection?.kind === 'ident'
      ? selection.ident
      : flight
        ? flight.flightIATA || flight.callsign
        : null;

  const [times, setTimes] = useState<{
    data: FlightTimes | null;
    error: string | null;
    loading: boolean;
  }>({ data: null, error: null, loading: false });

  // `?flight=` mirrors the open panel — but only ever CLEARS the param on a real close.
  // Clearing it on mount would wipe the incoming deep link before the feed has answered and
  // `useDeepLinks` has had a chance to resolve it, so `/?flight=UA188` would silently do
  // nothing on a cold load.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && ident) setFlightParam(ident, leg);
    else if (wasOpen.current) setFlightParam(null);
    wasOpen.current = open;
    // `leg` by value, as the times request reads it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ident, leg?.from, leg?.to, leg?.date, leg?.dep]);

  useEffect(() => {
    if (!open || !ident) {
      setTimes({ data: null, error: null, loading: false });
      return undefined;
    }
    const controller = new AbortController();
    setTimes({ data: null, error: null, loading: true });
    fetchFlightTimes(ident, controller.signal, leg?.from, leg?.dep).then(
      (data) =>
        setTimes({
          data: data.success ? data : null,
          error: data.success ? null : (data.error ?? 'No schedule data for this flight today.'),
          loading: false,
        }),
      (err: unknown) => {
        if (controller.signal.aborted) return;
        setTimes({
          data: null,
          error: flightTimesErrorText(err instanceof ApiError ? err.status : null),
          loading: false,
        });
      },
    );
    return () => controller.abort();
    // `leg` by value: a re-render with the same leg must not re-ask.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ident, leg?.from, leg?.dep]);

  // Resolved once in src/app/data/route.ts so the map draws exactly the route this panel
  // names — including an estimated one.
  // A named leg with no live aircraft is still that leg's route, never "— → —".
  const route = useMemo(
    () =>
      !flight && leg
        ? { ...resolveFlightRoute(null), originIata: leg.from, destIata: leg.to }
        : resolveFlightRoute(flight),
    [flight, leg],
  );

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
    flightParams(url, ident, leg);
    const result = await shareUrl(url.toString());
    announce(result === 'copied' ? `Link to ${ident} copied` : `Link to ${ident} ready to copy`);
  }, [ident, leg, announce]);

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
  /** With no live aircraft: the tail and type the schedule names, as the board row words them. */
  // The times answer, only when it is the leg this panel shows (a stale or missing departure pin
  // must not put another day's times under this leg).
  const legTimes = times.data && timesAreLeg(times.data, leg) ? times.data : null;
  // No live aircraft: the row's own aircraft line when a row opened the panel, else the answer's.
  const scheduledAircraft = flight
    ? null
    : (selection?.kind === 'ident' ? selection.aircraft : null) ?? scheduledAircraftLine(legTimes, Date.now() / 1000);
  // The leg's day, named when it is not today at the origin: the leg's own, else the answer's.
  const dayLabel = legDayLabel(
    leg ?? (legTimes ? { from: legTimes.origin?.iata ?? '', date: legDay(legTimes.origin?.iata ?? '', Date.parse(legTimes.departure?.gate?.scheduled || '') / 1000) } : null),
    Date.now() / 1000,
  );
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
  // F11: label times in the AIRPORT's clock. Most tiers send no zone; the airport table knows it.
  const originTz =
    legTimes?.origin?.tz || airportTz(legTimes?.origin?.iata || route.originIata) || undefined;
  const destTz =
    legTimes?.destination?.tz || airportTz(legTimes?.destination?.iata || route.destIata) || undefined;

  return (
    <Sheet
      open={open}
      modal={false}
      onOpenChange={(next) => {
        if (!next) select(null);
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
        <SheetHeader>
          {/* pr-12 keeps the row clear of the sheet's absolutely-placed close button. */}
          <div className="flex flex-wrap items-center gap-2 pr-12">
            <SheetTitle ref={titleRef} tabIndex={-1} className="font-mono text-xl">
              {ident ?? 'Flight'}
            </SheetTitle>
            {phase ? (
              <Badge variant="secondary">
                <span aria-hidden="true">{phase.icon}</span> {phase.phase}
              </Badge>
            ) : (
              <Badge variant="outline">Not in the live feed</Badge>
            )}
            {legTimes?.cancelled ? <Badge variant="destructive">Cancelled</Badge> : null}
            {legTimes?.diverted ? <Badge variant="destructive">Diverted</Badge> : null}
            {!wide ? (
              <Button
                size="sm"
                variant="ghost"
                className="min-h-11 text-xs"
                aria-expanded={expanded}
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? 'Show map' : 'More details'}
              </Button>
            ) : null}
          </div>
          <SheetDescription>
            {route.originIata || route.destIata
              ? `${cityFor(route.originIata) || route.originIata || '?'} → ${cityFor(route.destIata) || route.destIata || '?'}${dayLabel ? ` · ${dayLabel}` : ''}`
              : 'Flight details'}
          </SheetDescription>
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

          <div className="rounded-lg border bg-card p-4">
            {/* A hub end links to its Schedule board (quiet); any other airport is plain. */}
            <div className="flex items-center justify-between">
              <div className="font-mono text-3xl font-semibold">
                {route.originIata ? <HubLink code={route.originIata} fromOverlay /> : '—'}
              </div>
              <span aria-hidden="true" className="text-muted-foreground">
                →
              </span>
              <div className="font-mono text-3xl font-semibold">
                {route.destIata ? <HubLink code={route.destIata} fromOverlay /> : '—'}
              </div>
            </div>
            {route.estimated ? (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Route estimated from position and heading — not reported by the feed.
              </p>
            ) : null}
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
              // One box in every state: the line is a 44 px touch row whether or not its tail is a
              // link, so the section keeps its height and the text its baseline.
              <p className="flex min-h-11 items-center text-sm text-muted-foreground pointer-fine:md:min-h-0">
                <span>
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
                  ) : scheduledAircraft ? (
                    // No live aircraft: what the schedule names, in the board row's own words.
                    <>
                      {scheduledAircraft.tail ? (
                        <TailLink reg={scheduledAircraft.tail} hit="inline" />
                      ) : scheduledAircraft.pending ? (
                        TAIL_PENDING_WORDS
                      ) : null}
                      {(scheduledAircraft.tail || scheduledAircraft.pending) && scheduledAircraft.type ? ' · ' : null}
                      {scheduledAircraft.type}
                    </>
                  ) : (
                    'No aircraft reported.'
                  )}
                </span>
              </p>
            )}
            {livery ? <SpecialLiveryBadge livery={livery} className="mt-2" /> : null}
          </div>

          <Separator />

          <div>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Times
            </h3>
            {times.loading ? (
              <div className="space-y-2">
                <Skeleton className="h-5" />
                <Skeleton className="h-5" />
                <Skeleton className="h-5" />
              </div>
            ) : legTimes ? (
              <div className="space-y-1.5">
                <TimeRow
                  label="Gate departure"
                  triple={legTimes.departure?.gate}
                  tz={originTz}
                />
                <TimeRow
                  label="Takeoff"
                  triple={legTimes.departure?.takeoff}
                  tz={originTz}
                />
                <TimeRow
                  label="Landing"
                  triple={legTimes.arrival?.landing}
                  tz={destTz}
                />
                <TimeRow
                  label="Gate arrival"
                  triple={legTimes.arrival?.gate}
                  tz={destTz}
                />
                <p className="pt-1 text-[11px] text-muted-foreground">
                  Times from{' '}
                  {TIMES_SOURCE_LABEL[legTimes.source ?? ''] ?? legTimes.source ?? 'AeroDataBox'} —
                  check united.com or the airport display before you travel.
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {times.data && !legTimes && leg
                  ? `No schedule data for this flight on ${legDayWords(leg.date)}.`
                  : (times.error ?? 'No schedule data for this flight today.')}
              </p>
            )}
          </div>

          <Separator />

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              className="min-h-11 pointer-fine:md:min-h-9"
              variant={watched ? 'default' : 'outline'}
              onClick={() => {
                if (!ident) return;
                const watchRoute = `${route.originIata}→${route.destIata}`;
                // A panel showing one leg watches THAT leg: it is stored with the leg's departure.
                const nowWatched =
                  !watched && leg && leg.dep > 0
                    ? watch.add(ident, watchRoute, phase?.phase ?? '', leg.dep)
                    : watch.toggle(ident, watchRoute, phase?.phase ?? '');
                announce(nowWatched ? `Watching ${ident}` : `Stopped watching ${ident}`);
              }}
              aria-pressed={watched}
            >
              <Eye aria-hidden="true" /> {watched ? 'Watching' : 'Watch'}
            </Button>
            <Button size="sm" variant="outline" className="min-h-11 pointer-fine:md:min-h-9" onClick={() => void onShare()}>
              Share
            </Button>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {/* The flight's own page (/flight/UA929): times, its 30-day record, a link to share. */}
            {ident && parseFlightIdent(ident) ? (
              <a
                className="text-primary underline-offset-2 hover:underline"
                href={flightLegPath(parseFlightIdent(ident)!.ident, leg)}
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
