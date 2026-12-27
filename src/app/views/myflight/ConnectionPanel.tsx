/**
 * Connection risk — the cards found among the watch list, and the manual checker
 * (inventory §19).
 *
 * The verdict is `classifyConnection()` and the pairing is `connection-pairing.js`; this
 * file renders them. Two things in the copy are load-bearing and must not be tightened
 * into something snappier:
 *
 *  - the MCT honesty clause. `MIN_CONNECTION_TIMES` is OUR padded comfort guidance and
 *    United's published minimum is lower, so presenting our number as the airline's
 *    would tell someone to rebook a connection the airline sells.
 *  - the manual checker's three outcomes. A dark feed is not the passenger's typo; the
 *    shipped checker said "check the flight numbers" for every valid input during the
 *    months flight-times was down.
 */

import { ArrowRight, Clock3, PlaneTakeoff, Route } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { trackFeature, trackSignal } from '@/lib/feature-events';
import { ambiguousConnectionGap, knownConnectionGate } from '@/lib/connection-gate-detail';
import { routeLink } from '@/lib/route-link.js';
import { useVisibleSignal } from '../../hooks/useVisibleSignal';
import type { ConnectionLeg, ConnectionSeed } from '@/lib/connection-seed';
import { bookedConnectionLeg, matchesConnectionPin, planConnectionWatch } from '@/lib/connection-watch.js';
import { legDay, legDayWords } from '@/lib/flight-leg.js';
import { FLIGHT_IDENT_RE } from '@/lib/flight-page.js';
import { cityFor } from '@/lib/airports.js';
import {
  computeConnectionRisk,
  connectionCardNames,
  connectionDetailLine,
  findWatchedConnections,
  manualConnectionOutcome,
  normalizeConnectionFlight,
  outboundNeedsOriginHint,
} from '@/lib/connection-pairing.js';
import { liveFlightForLeg, reconcileLiveArrival } from '@/lib/my-flights.js';
import { lookupConnectionFlight } from './manual-lookup';
import type { Flight, FlightTimes } from '../../data/types';
import { HubLink } from '../../features/EntityLinks';
import { FlightLink } from '../../features/FlightLink';
import type { WatchValue } from '../../state/watch';
import { boardsNeeded, refreshConnection, repairInbound } from './refresh-connection';
import { primeConnectionLeg } from './useFlightTimes';

export type ConnectionRisk = {
  state: 'scored' | 'insufficient' | 'disrupted';
  hasData: boolean;
  risk: string;
  missing?: string;
  color: string;
  label: string;
  connectionMin: number | null;
  buffer: number | null;
  mct: number;
  walkTime: number;
  inTerminal: string;
  outTerminal: string;
};

export type ConnectionPair = {
  hub: string;
  inbound: { w: { flight: string }; td: { origin?: { iata?: string } } };
  outbound: { w: { flight: string }; td: { destination?: { iata?: string } } };
};

export function legPin(td: FlightTimes) {
  const from = td.origin?.iata;
  const to = td.destination?.iata;
  const date = from && legDay(from, Date.parse(td.departure?.gate?.scheduled ?? '') / 1000);
  return from && to && date ? { from, to, date } : null;
}

type CardNames = {
  hub: string;
  inbound: { flight: string; origin: string; originLinks: boolean };
  outbound: { flight: string; destination: string; destinationLinks: boolean };
};

/**
 * One leg of the connection on one line: its number in link colour (the flight page; a number
 * with no page is plain), its far end quiet. Wherever touch boxes are drawn the line is 44 px tall
 * and its names sit far apart, so no box covers another (JourneyChain's legs, the Starlink
 * roster's Upcoming Flights).
 */
const LEG_LINE =
  'flex min-h-11 flex-wrap items-center gap-x-7 pointer-fine:md:min-h-0 pointer-fine:md:items-baseline pointer-fine:md:gap-x-2';
const LEG_ARROW = 'mx-3 pointer-fine:md:mx-1';

/**
 * Each code links once per card (`connectionCardNames`): the airport where the legs meet in the
 * title, the far ends where they first print; the repeats are plain. Any of them links only when it
 * is a hub with a board (the manual check can meet anywhere).
 */
export function ConnectionCard({ conn, risk, verdictRef }: {
  conn: ConnectionPair; risk: ConnectionRisk; verdictRef?: React.Ref<HTMLDivElement>;
}) {
  const detail = connectionDetailLine(risk) as { tone: string; text: string };
  const names = connectionCardNames(conn) as CardNames;
  const arriving = legPin(conn.inbound.td as FlightTimes);
  const departing = legPin(conn.outbound.td as FlightTimes);
  return (
    <Card
      className="gap-2 border-l-4 p-3 text-[11px]"
      style={{ borderLeftColor: risk.color }}
    >
      <div ref={verdictRef} className="flex flex-wrap items-center justify-between gap-2">
        {/* 44 px tall on touch (`hit="inline"`): a box would reach down over the first leg's. */}
        <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          Connection at <HubLink code={names.hub} hit="inline" /> ({cityFor(names.hub) || names.hub})
        </span>
        <span
          className="rounded-md px-1.5 py-0.5 text-[9px] font-bold"
          style={{ backgroundColor: `${risk.color}20`, color: risk.color }}
        >
          {risk.risk}
        </span>
      </div>
      <div className="space-y-0.5 font-mono">
        <div data-link-row="" className={LEG_LINE}>
          <FlightLink ident={names.inbound.flight} leg={arriving} />
          <span>
            {names.inbound.originLinks ? <HubLink code={names.inbound.origin} /> : names.inbound.origin}
            <span className={LEG_ARROW}>→</span>
            <strong>{names.hub}</strong>
          </span>
          {arriving && <span className="text-muted-foreground">{legDayWords(arriving.date)}</span>}
        </div>
        <div data-link-row="" className={LEG_LINE}>
          <FlightLink ident={names.outbound.flight} leg={departing} />
          <span>
            <strong>{names.hub}</strong>
            <span className={LEG_ARROW}>→</span>
            {names.outbound.destinationLinks ? <HubLink code={names.outbound.destination} /> : names.outbound.destination}
          </span>
          {departing && <span className="text-muted-foreground">{legDayWords(departing.date)}</span>}
        </div>
      </div>
      <p className="text-muted-foreground">
        {detail.text}
      </p>
      <p style={{ color: risk.color }}>{risk.label}</p>
    </Card>
  );
}

type CheckedPair = ConnectionPair & { inbound: { td: FlightTimes }; outbound: { td: FlightTimes } };

// A manual verdict is measured only when its heading has actually been in view.
function riskSignal(risk: string) {
  switch (risk) {
    case 'SAFE': return 'result_safe';
    case 'MODERATE': return 'result_moderate';
    case 'HIGH': return 'result_high';
    case 'MISSED': return 'result_missed';
    case 'AT RISK': return 'result_disrupted';
    default: return 'result_insufficient';
  }
}

type ManualState =
  | { phase: 'idle' }
  | { phase: 'checking'; refreshing?: boolean }
  | { phase: 'message'; tone: 'muted' | 'error'; text: string; signal?: 'result_unmatched' | 'result_outage' }
  | { phase: 'result'; conn: CheckedPair; rawInbound: FlightTimes; checkedAt: number };

const PLANNING_TOOLS = [
  { href: '/routes', action: 'compare_flights', label: 'Compare flights', detail: 'Departure times and backups', icon: PlaneTakeoff },
  { href: '/routes/compare', action: 'compare_layovers', label: 'Compare layovers', detail: 'Choose between two tickets', icon: Route },
  { href: '/connections', action: 'connections', label: 'Test a delay', detail: 'See how much time you’d have', icon: Clock3 },
] as const;

export function PlanningLinks() {
  return (
    <nav aria-labelledby="planning-heading">
      <h2 id="planning-heading" className="mb-2 text-xl font-semibold tracking-tight md:mb-3 md:text-2xl">Before you book</h2>
      <div className="grid divide-y overflow-hidden rounded-xl border bg-card md:grid-cols-3 md:divide-x md:divide-y-0">
        {PLANNING_TOOLS.map(({ href, label, detail, icon: Icon, action }, i) => (
          <a
            key={href}
            href={href}
            onClick={() => trackFeature('trip_tools', action, 'my_flights')}
            aria-label={label}
            aria-describedby={`planning-detail-${i}`}
            className="group flex min-h-11 items-center gap-3 px-4 py-2 text-primary hover:bg-accent focus-visible:-outline-offset-2 md:py-5"
          >
            <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <span>
              <span className="block text-sm font-semibold md:text-base">{label}</span>
              <span id={`planning-detail-${i}`} className="mt-0.5 block text-xs leading-4 text-muted-foreground">{detail}</span>
            </span>
            <ArrowRight aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
          </a>
        ))}
      </div>
    </nav>
  );
}

function matchesLeg(leg: ConnectionLeg, td: FlightTimes, flight: string) {
  return leg.dep
    ? matchesConnectionPin(td, flight, leg.dep, leg.from + '→' + leg.to)
    : td.success && td.origin?.iata === leg.from && td.destination?.iata === leg.to;
}

/** `flights` is the live feed, so an airborne inbound is scored on its live ETA (D1). */
export function ManualConnectionCheck({ flights = [], watch, onSaved, initial, showEmptyState = false }: {
  showEmptyState?: boolean;
  initial?: ConnectionSeed | null;
  flights?: Flight[];
  watch?: Pick<WatchValue, 'watched' | 'addConnection'>;
  onSaved?: (conn: ConnectionPair) => void;
}) {
  const [inbound, setInbound] = useState(initial?.inbound ?? '');
  const [outbound, setOutbound] = useState(initial?.outbound ?? '');
  const [state, setState] = useState<ManualState>({ phase: 'idle' });
  const [selected, setSelected] = useState<'first' | 'second' | null>(
    initial?.inbound && !initial.outbound ? 'first' : null,
  );
  const leg = selected ? initial?.leg : undefined;
  const date = leg?.dep && legDay(leg.from, leg.dep);
  const risk = state.phase === 'result' ? computeConnectionRisk(state.conn) as ConnectionRisk : null;
  const reason = risk?.state !== 'insufficient' ? null : risk.risk === 'STALE' ? 'stale_gate' :
    risk.missing === 'arrival' ? 'missing_arrival' : risk.missing === 'departure' ? 'missing_departure' : 'missing_both';
  const knownGate = state.phase !== 'result' ? null : reason === 'missing_arrival'
    ? knownConnectionGate(state.conn.hub, state.conn.outbound.w.flight, 'departure', state.conn.outbound.td.departure?.gate)
    : reason === 'missing_departure'
      ? knownConnectionGate(state.conn.hub, state.conn.inbound.w.flight, 'arrival', state.conn.inbound.td.arrival?.gate)
      : null;
  const seenReason = useVisibleSignal('connection', reason ?? 'missing_both', 'my_flights', Boolean(reason));
  const signal = risk ? riskSignal(risk.risk) : state.phase === 'message' ? state.signal : null;
  const visible = useVisibleSignal('connection', 'visible', 'my_flights');
  const seen = useVisibleSignal('connection', signal ?? 'result_unmatched', 'my_flights', Boolean(signal));
  // The first edit, swap or Check counts once per mounted checker. A preset
  // pair, a visible heading and a background watch refresh are not starts.
  const started = useRef(false);
  function start() {
    if (started.current) return;
    started.current = true;
    trackFeature('connection', 'start', 'my_flights');
  }

  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function reset() {
    request.current?.abort();
    request.current = null;
    setState({ phase: 'idle' });
  }

  async function check() {
    const inFlight = normalizeConnectionFlight(inbound) as string;
    const outFlight = normalizeConnectionFlight(outbound) as string;
    if (state.phase === 'checking') return;
    start();
    if (!FLIGHT_IDENT_RE.test(inFlight) || !FLIGHT_IDENT_RE.test(outFlight)) {
      trackSignal('connection', !inbound.trim() || !outbound.trim() ? 'validation_missing' : 'validation_invalid', 'my_flights');
      setState({ phase: 'message', tone: 'error', text: 'Enter both United flight numbers, like UA708 and UA43.' });
      return;
    }
    trackFeature('connection', 'check', 'my_flights');
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    let checkedAt = Date.now();
    setState({ phase: 'checking' });

    const lookup = (flight: string, from?: string, boardsOnly = false, dep?: number) =>
      lookupConnectionFlight(flight, controller.signal, from, boardsOnly, dep);

    try {
      const inLeg = selected === 'first' ? leg : undefined;
      const outLeg = selected === 'second' ? leg : undefined;
      const [incoming, first] = await Promise.all([
        lookup(inFlight, inLeg?.from, false, inLeg?.dep),
        lookup(outFlight, outLeg?.from, false, outLeg?.dep),
      ]);
      if (controller.signal.aborted) return;
      const chosen = inLeg ? incoming : first;
      if (leg && chosen && !matchesLeg(leg, chosen, inLeg ? inFlight : outFlight)) {
        setState({ phase: 'message', tone: 'error', signal: 'result_unmatched',
          text: 'We couldn’t verify the selected leg. Check the route and date with United before relying on a connection.' });
        return;
      }
      // A diverted leg names another airport. Keep the booked one, so the pair reads "diverted".
      const booked = leg && chosen ? bookedConnectionLeg(chosen, leg.from + '→' + leg.to) as FlightTimes : null;
      const arrival = booked && inLeg ? booked : incoming;
      let onwardFlight = booked && outLeg ? booked : first;
      // A missing unpinned outbound can be recovered from stored departures
      // at the inbound's destination. Never substitute a different selected
      // leg or infer a connection just because two airport codes agree.
      const hub = arrival?.destination?.iata;
      if (onwardFlight === undefined && !outLeg && arrival && hub && !arrival.cancelled && !arrival.diverted) {
        const candidate = await lookup(outFlight, hub, true);
        if (controller.signal.aborted) return;
        if (candidate === null) onwardFlight = null;
        else if (candidate?.origin?.iata === hub && candidate.flight &&
            findWatchedConnections([{ flight: inFlight }, { flight: outFlight }], [arrival, candidate], [hub])
              .some(pair => pair.inbound.td === arrival)) onwardFlight = candidate;
      }
      if (!arrival || !onwardFlight) {
        const missing = { success: false };
        const failure = manualConnectionOutcome(arrival === undefined ? missing : arrival,
          onwardFlight === undefined ? missing : onwardFlight, inFlight, outFlight);
        setState({ phase: 'message', tone: 'muted', text: failure.message ?? '',
          signal: failure.kind === 'outage' ? 'result_outage' : 'result_unmatched' });
        return;
      }
      let inboundTd = arrival;
      // D2: a multi-leg flight number answers with whichever leg is flying. Before saying the
      // flights don't connect, ask for the leg departing where the inbound lands.
      let r2 = onwardFlight;
      const hint = outboundNeedsOriginHint(inboundTd, r2) as string;
      if (hint) {
        // The inbound may also be on its preceding leg (e.g. ORD–EGE–DEN).
        // Look for a continuation from its current destination using only the
        // schedule cache. Require a real, chronological pair before offering it.
        const hub = onwardFlight.origin?.iata;
        const pinned = outLeg ? null : await lookup(outFlight, hint);
        if (controller.signal.aborted) return;
        if (pinned && pinned.success !== false && pinned.origin?.iata === hint) {
          r2 = pinned;
        } else if (!inLeg && hub && hub !== hint) {
          const continuation = await lookup(inFlight, hint, true);
          if (controller.signal.aborted) return;
          const junction = continuation?.destination?.iata;
          if (continuation?.origin?.iata === hint && junction && junction !== hint) {
            // Both numbers can still be flying their previous legs. Only try one
            // further, cache-only lookup when those legs point to the same hub.
            const onward = junction === hub ? onwardFlight :
              !outLeg && onwardFlight.destination?.iata === junction ? await lookup(outFlight, junction, true) : null;
            if (controller.signal.aborted) return;
            if (onward?.origin?.iata === junction &&
                findWatchedConnections([{ flight: inFlight }, { flight: outFlight }], [continuation, onward], [junction])
                  .some((pair) => pair.inbound.td === continuation)) {
              inboundTd = continuation;
              r2 = onward;
            }
          }
        }
      }
      // The schedule boards behind these gate times can be hours old. Ask for new ones and wait.
      // A reported cancellation or diversion is the answer already.
      const disrupted = [inboundTd, r2].some((td) => td?.cancelled || td?.diverted);
      if (!disrupted && inboundTd.destination?.iata && inboundTd.destination.iata === r2.origin?.iata) {
        inboundTd = await repairInbound(inboundTd, controller.signal);
        if (controller.signal.aborted) return;
      }
      if (!disrupted && !inboundTd.cancelled && !inboundTd.diverted && boardsNeeded({ inbound: inboundTd, outbound: r2 }, flights).length) {
        setState({ phase: 'checking', refreshing: true });
        const legs = await refreshConnection({ inbound: inboundTd, outbound: r2 }, flights, controller.signal);
        if (controller.signal.aborted) return;
        inboundTd = legs.inbound;
        r2 = legs.outbound;
        checkedAt = Date.now();
      }
      // D1: an airborne inbound is scored against its live-position ETA.
      const r1 = reconcileLiveArrival(inboundTd, liveFlightForLeg(flights, inFlight, inboundTd), Date.now()) as FlightTimes | null;
      const outcome = manualConnectionOutcome(r1, r2, inFlight, outFlight) as {
        kind: string;
        message?: string;
        conn?: CheckedPair;
      };
      if (outcome.kind === 'outage') {
        setState({ phase: 'message', tone: 'muted', signal: 'result_outage', text: outcome.message ?? '' });
        return;
      }
      if (outcome.kind !== 'ok' || !outcome.conn || !inboundTd) {
        setState({ phase: 'message', tone: 'error', signal: 'result_unmatched', text: outcome.message ?? '' });
        return;
      }
      const conn = outcome.conn;
      // Number-only requests can resolve two different service days. A
      // traveler who chose a dated leg already has that date on the card.
      const arrivingGate = conn.inbound.td.arrival?.gate;
      const departingGate = conn.outbound.td.departure?.gate;
      if (!leg?.dep && ambiguousConnectionGap(arrivingGate, departingGate) &&
          (computeConnectionRisk(conn) as ConnectionRisk).state === 'scored') {
        const times = [
          knownConnectionGate(conn.hub, inFlight, 'arrival', arrivingGate),
          knownConnectionGate(conn.hub, outFlight, 'departure', departingGate),
        ].filter(Boolean).join('. ');
        setState({ phase: 'message', tone: 'muted', signal: 'result_unmatched',
          text: 'These flights are at least eight hours apart. Check the dates on your ticket before relying on this pairing.' +
            (times ? ' ' + times + '.' : '') });
        return;
      }
      setState({
        phase: 'result',
        conn,
        rawInbound: inboundTd,
        checkedAt,
      });
    } catch {
      if (controller.signal.aborted) return;
      setState({ phase: 'message', tone: 'error', signal: 'result_outage', text: 'Error checking connection. Try again.' });
    }
  }

  const onward = state.phase === 'result' ? routeLink(state.conn.hub, state.conn.outbound.td.destination?.iata) : null;
  const plan = state.phase === 'result' && watch ? planConnectionWatch(state.conn, watch.watched) : null;
  function save() {
    if (state.phase !== 'result' || !watch) return;
    const { conn, checkedAt, rawInbound } = state;
    const message = watch.addConnection(conn);
    if (message) {
      setState({ phase: 'message', tone: 'muted', text: message });
      return;
    }
    trackFeature('connection', 'watch_pair', 'my_flights');
    // Seed the raw times, so a live ETA is always recomputed from the latest position.
    primeConnectionLeg(conn.inbound.w.flight, rawInbound, checkedAt);
    primeConnectionLeg(conn.outbound.w.flight, conn.outbound.td, checkedAt);
    reset();
    onSaved?.(conn);
  }

  const inputClass = showEmptyState
    ? 'h-11 min-w-0 flex-1 basis-[calc(50%-0.25rem)] bg-background px-3 font-mono text-base sm:basis-32'
    : 'min-h-11 min-w-0 flex-1 basis-[calc(50%-0.25rem)] font-mono text-base pointer-fine:md:min-h-9 sm:basis-32 md:text-[11px]';

  const onEnter = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void check();
    }
  };

  return (
    <section
      id="myflight-check"
      tabIndex={-1}
      aria-labelledby="connection-heading"
      className={showEmptyState
        ? 'min-w-0 rounded-xl border bg-card p-4 focus-visible:ring-2 focus-visible:ring-ring md:p-5'
        : 'rounded-md border p-3.5 focus-visible:ring-2 focus-visible:ring-ring'}
    >
      <h2 ref={visible} id="connection-heading" className={showEmptyState ? 'text-lg font-semibold tracking-tight' : 'mb-2.5 text-xs font-medium'}>
        Check my connection
      </h2>
      {selected ? (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 text-xs">
          <span>
            <strong>{initial?.inbound}</strong> is your {selected} flight
            {leg && <span className="font-mono"> · {leg.from} → {leg.to}</span>}
            {date && ' · ' + legDayWords(date)}
          </span>
          <button type="button" className="min-h-11 text-primary underline underline-offset-4"
            onClick={() => {
              start();
              reset();
              setInbound(outbound);
              setOutbound(inbound);
              setSelected(selected === 'first' ? 'second' : 'first');
            }}>
            Use as {selected === 'first' ? 'second' : 'first'} flight
          </button>
        </div>
      ) : showEmptyState && <p className="mb-4 mt-1 text-sm text-muted-foreground">Enter both United flights in travel order.</p>}
      <div className="flex flex-wrap gap-2">
        <Input
          id="conn-inbound"
          aria-label="Inbound flight number"
          placeholder={showEmptyState ? 'First UA#' : 'Inbound UA#'}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          // 16px below md: iOS Safari zooms into any focused input smaller than that (F63).
          className={inputClass}
          value={inbound}
          onChange={(event) => { start(); reset(); if (selected === 'first') setSelected(null); setInbound(event.target.value); }}
          onKeyDown={onEnter}
        />
        <Input
          id="conn-outbound"
          aria-label="Outbound flight number"
          placeholder={showEmptyState ? 'Next UA#' : 'Outbound UA#'}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          // 16px below md: iOS Safari zooms into any focused input smaller than that (F63).
          className={inputClass}
          value={outbound}
          onChange={(event) => { start(); reset(); if (selected === 'second') setSelected(null); setOutbound(event.target.value); }}
          onKeyDown={onEnter}
        />
        {/* Below `sm` the two fields share a row and the button takes the next: three in one
            row cut "Outbound UA#" to "Outbound UA" at 16 px mono. */}
        <Button
          className={showEmptyState ? 'h-11 w-full px-4 sm:w-auto' : 'min-h-11 w-full text-xs pointer-fine:md:min-h-9 sm:w-auto md:text-[11px]'}
          onClick={() => void check()}
          disabled={state.phase === 'checking'}
        >
          {state.phase === 'checking' ? 'Checking…' : 'Check'}
        </Button>
      </div>

      <div id="conn-manual-result" aria-live="polite" className="mt-2.5 space-y-2 empty:mt-0">
        {state.phase === 'checking' && state.refreshing ? (
          <p className="text-[11px] text-muted-foreground">Getting the latest gate times. This takes a few seconds.</p>
        ) : null}
        {state.phase === 'message' ? (
          <p
            ref={seen}
            className={`text-[11px] ${state.tone === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}
          >
            {state.text}
          </p>
        ) : null}
        {state.phase === 'result' && risk && (
          <ConnectionCard key={state.checkedAt} conn={state.conn} risk={risk} verdictRef={seen} />
        )}
        {state.phase === 'result' && reason && (
          <p ref={seenReason} className="text-xs text-muted-foreground">
            {knownGate && <span className="mb-1 block text-foreground tabular-nums">{knownGate}</span>}
            {reason === 'stale_gate' ? 'Try again in a few minutes for a newer board.' :
              reason === 'missing_departure' ? 'Confirm the onward departure and boarding deadline with United.' :
              'A landing time alone can’t tell you when you’ll reach the gate.'}
          </p>
        )}
        {(reason || (state.phase === 'message' && state.signal)) && (
          <a className="inline-flex min-h-11 items-center text-xs text-primary underline underline-offset-4"
            href="https://www.united.com/en/us/flightstatus">Check United flight status</a>
        )}
        {plan?.label ? (
          <Button variant="outline" className="min-h-11 w-full text-xs pointer-fine:md:min-h-9 sm:w-auto" onClick={save}>
            {plan.label}
          </Button>
        ) : null}
        {plan?.message ? <p className="text-[11px] text-muted-foreground">{plan.message}</p> : null}
      </div>
      {(!showEmptyState || onward) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 text-xs">
          {PLANNING_TOOLS.map(({ href, label, action }) => {
            const route = href === '/routes' ? onward : null;
            if (showEmptyState && !route) return null;
            return (
              <a key={href} href={route?.href ?? href} onClick={() => trackFeature('trip_tools', action, 'my_flights')}
                className="inline-flex min-h-11 items-center gap-1.5 text-primary underline underline-offset-4 pointer-fine:md:min-h-7">
                {label}{' '}
                {route && <span className="font-mono">{route.from} → {route.to}</span>}
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}
