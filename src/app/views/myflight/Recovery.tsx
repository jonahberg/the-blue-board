import { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, Copy } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useVisibleSignal } from '../../hooks/useVisibleSignal';
import { trackFeature } from '@/lib/feature-events';
import { getStartOfHubDay } from '@/lib/hubTz.js';
import { rankConnectingOptions, rankRecoveryOptions } from '@/lib/recovery-options.js';
import { airportTz, formatTimeWithTz } from '@/lib/time-format.js';
import { fetchOnwardBoards } from '../../data/api';
import type { FlightTimes } from '../../data/types';
import { FlightLink } from '../../features/FlightLink';
import { useSchedule, type Board } from '../../state/schedule';
import { useUi } from '../../state/ui';
import { NearbyOptions } from './NearbyOptions';
import type { ConnectionPair } from './ConnectionPanel';

type Props = { id: string; conn: ConnectionPair; active: boolean; minute: number; urgent: boolean };
type Choice = {
  flight: string; destination: string; origin: string; gate: string; terminal: string;
  leg: { from: string; to: string; date: string };
  depMs: number; scheduledDepMs: number; arrMs: number; stale: boolean; connectionMin: number; marginMin: number; estimated: boolean;
};
type Ranked = {
  options: Choice[]; reason: string | null;
  coverage: { days: number[]; partial: boolean; stale: boolean; asOfMs: number | null };
};

function local(ms: number, airport: string) {
  const tz = airportTz(airport);
  const day = new Date(ms).toLocaleDateString('en-US', { weekday: 'short', timeZone: tz || undefined });
  return day + ' ' + formatTimeWithTz(ms, tz);
}

function AgentNote({ conn, options, via }: { conn: ConnectionPair; options: Choice[]; via?: string }) {
  const { announce } = useUi();
  const [feedback, setFeedback] = useState<'copied' | 'fallback' | null>(null);
  const choices = options.map((o) => o.flight + ' (' + o.origin + ' to ' + o.destination + ', ' + o.leg.date + ', ' + formatTimeWithTz(o.scheduledDepMs, airportTz(o.origin)) + ')');
  const note = 'I’m on ' + conn.inbound.w.flight + ' connecting to ' + conn.outbound.w.flight + ' at ' + conn.hub +
    '. If I miss my connection, could you check seats and rebooking options to ' +
    options.at(-1)!.destination + ' on ' + choices.join(via ? ' connecting to ' : ' or ') + '?';
  async function copy() {
    trackFeature('recovery', via ? 'copy_route' : 'copy_message', 'my_flights');
    try {
      await navigator.clipboard.writeText(note);
      setFeedback('copied');
      announce('Message for United copied');
    } catch {
      setFeedback('fallback');
    }
  }
  return (
    <div>
      <Button variant="outline" className="min-h-11 text-xs pointer-fine:md:min-h-9" onClick={copy}>
        <Copy aria-hidden="true" />{feedback === 'copied' ? 'Message copied' : via ? 'Copy route via ' + via + ' for United' : 'Copy message for United'}
      </Button>
      {feedback === 'fallback' && <p className="mt-2 select-all text-sm">{note}</p>}
    </div>
  );
}

function arrivalDifference(arrival: number, booked: number) {
  if (!Number.isFinite(booked)) return '';
  const minutes = Math.round((arrival - booked) / 60_000);
  if (!minutes) return 'Same arrival';
  const total = Math.abs(minutes);
  const duration = total < 60 ? total + 'm' : Math.floor(total / 60) + 'h' + (total % 60 ? ' ' + total % 60 + 'm' : '');
  return duration + (minutes > 0 ? ' later' : ' earlier');
}

type Via = {
  first: Choice; second: Choice; via: string; marginMin: number; arrMs: number;
  stale: boolean; partial: boolean; asOfMs: number;
};

// Keep the two legs together, with dates and times in each airport's zone.
function Segment({ leg }: { leg: Choice }) {
  return (
    <div className="grid grid-cols-[4.5rem_1fr] items-baseline gap-x-2 gap-y-0.5 sm:grid-cols-[5rem_1fr_1fr]">
      <FlightLink source="one_stop_flight" className="font-mono text-sm font-semibold" ident={leg.flight} leg={leg.leg} />
      <span className="tabular-nums">{leg.origin} {local(leg.depMs, leg.origin)}</span>
      <span className="col-start-2 tabular-nums sm:col-start-3">{leg.destination} {local(leg.arrMs, leg.destination)}</span>
    </div>
  );
}

function OneStopResults({ conn, boards, minute, nonstop, busy }: {
  conn: ConnectionPair; boards: Board[]; minute: number; nonstop?: Choice; busy: boolean;
}) {
  const destination = conn.outbound.td.destination?.iata;
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof fetchOnwardBoards>>>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let request: AbortController | undefined;
    let disposed = false;
    async function refresh() {
      if (!destination || request || document.hidden) return;
      const controller = new AbortController();
      request = controller;
      const timeout = setTimeout(() => controller.abort(), 12_000);
      try {
        const next = await fetchOnwardBoards(destination, controller.signal);
        if (!disposed) { setSnapshot(next); setError(false); }
      } catch {
        if (!disposed) { setSnapshot(undefined); setError(true); }
      } finally {
        clearTimeout(timeout);
        request = undefined;
      }
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    const interval = setInterval(refresh, 300_000);
    return () => {
      disposed = true;
      request?.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [destination, retry]);

  const result = useMemo(() => snapshot && rankConnectingOptions({
    conn, boards, onwardBoards: snapshot.boards, nowMs: Date.now(),
  }) as { options: Via[]; reason: string | null }, [boards, snapshot, conn, minute]);
  if (error) return (
    <div role="status">
      Other hubs’ schedules are unavailable.
      <Button variant="ghost" className="min-h-11 text-xs" onClick={() => {
        setError(false);
        setRetry(n => n + 1);
      }}>Retry one-stop search</Button>
    </div>
  );
  if (!result || (busy && !result.options.length)) return <p role="status">Checking routes through other hubs…</p>;
  return (
    <div className="space-y-2 pb-2">
      <p role="status" className="text-muted-foreground">
        {result.reason || 'Both transfers meet our planning targets, including walking time. Confirm seats and ticket changes with United.'}
        {snapshot?.partial && ' Some hub schedules are incomplete.'}
      </p>
      <ol className="divide-y">
        {result.options.map(({ via, first, second, arrMs, marginMin, stale, partial, asOfMs }) => {
          const age = Math.max(0, Math.floor((Date.now() - asOfMs) / 60_000));
          return (
            <li key={via + first.flight + first.depMs + second.flight + second.depMs} className="space-y-2 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <strong className="text-sm">Via {via}</strong>
                <span className="font-medium tabular-nums">
                  {nonstop && !stale && !nonstop.stale
                    ? arrivalDifference(arrMs, nonstop.arrMs) + ' vs ' + nonstop.flight
                    : 'Arrive ' + local(arrMs, second.destination)}
                </span>
              </div>
              <Segment leg={first} />
              <Segment leg={second} />
              <p className="font-medium tabular-nums">{first.connectionMin} min at {first.origin} · {second.connectionMin} min at {via}</p>
              <p className="text-muted-foreground">
                {marginMin ? marginMin + ' min above target at the tighter transfer.' : 'One transfer is right at our target.'}
                {' '}{first.estimated || second.estimated ? 'Estimated' : 'Scheduled'} · {age ? 'Oldest update ' + age + 'm ago.' : 'Just updated.'}
                {stale && ' Older times. Check before switching.'}{partial && ' Incomplete board.'}
              </p>
              <AgentNote conn={conn} options={[first, second]} via={via} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Departures({ conn, minute }: Pick<Props, 'conn' | 'minute'>) {
  const { boards, loadRecovery } = useSchedule();
  const { hub } = conn;
  const [includeTomorrow, extend] = useState(false);
  const [oneStop, setOneStop] = useState(false);
  const panel = useId();
  const destination = conn.outbound.td.destination?.iata;
  const available = useMemo(() => Object.values(boards), [boards]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const booked = Date.parse((conn.outbound.td as FlightTimes).departure?.gate?.scheduled ?? '');
  const tomorrow = getStartOfHubDay(hub, 1, new Date(minute * 60_000)) * 1000;
  const nextDay = booked >= tomorrow;
  const result = useMemo(() => rankRecoveryOptions({ conn, boards, nowMs: Date.now() }) as Ranked,
    [conn, boards, minute]);
  const { coverage, options, reason } = result;

  // No new board polls on other tabs or a collapsed comparison. A refresh uses the
  // same in-flight requests and cache as Schedule, never its visible board selection.
  useEffect(() => {
    let disposed = false;
    let busy = false;
    async function refresh() {
      if (busy || document.hidden || !loadRecovery) return;
      busy = true;
      setLoading(true);
      const days: (0 | 1)[] = nextDay ? [1] : includeTomorrow ? [0, 1] : [0];
      const responses = await Promise.allSettled(days.map((day) => loadRecovery(hub, day)));
      if (!disposed) {
        setFailed(responses.some((r) => r.status === 'rejected'));
        setLoading(false);
      }
      busy = false;
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    const timer = setInterval(refresh, 300_000);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [hub, tomorrow, nextDay, includeTomorrow, loadRecovery, retry]);

  const scheduledArrival = Date.parse((conn.outbound.td as FlightTimes).arrival?.gate?.scheduled ?? '');
  const more = !nextDay && !includeTomorrow && !coverage.days.includes(1);
  // When today offers no viable nonstop, try tomorrow once automatically.
  useEffect(() => {
    if (more && !failed && !loading && coverage.days.includes(0) && !options.length) extend(true);
  }, [more, failed, loading, coverage.days, options.length]);
  const age = coverage.asOfMs ? Math.max(0, Math.floor((Date.now() - coverage.asOfMs) / 60_000)) : null;
  return (
    <div className="space-y-2 pb-2 text-xs">
      <p className="font-medium">Later nonstops</p>
      {options.length > 0 ? (
        <>
          <p className="text-muted-foreground">Flights that meet our target come first. Arrival times are compared with your original schedule. Confirm seats with United.</p>
          <ol className="divide-y">
            {options.map((o) => (
              <li key={o.flight + o.leg.date} className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-1 py-2 sm:grid-cols-[6rem_1fr_1fr_1fr]">
                <div className="row-span-2 sm:row-span-1">
                  <FlightLink source="nonstop_flight" className="font-mono text-sm font-semibold" ident={o.flight} leg={o.leg} />
                  <div className="mt-1 text-muted-foreground">{o.gate ? 'Gate ' + o.gate : o.terminal ? 'Terminal ' + o.terminal : 'Gate TBD'}</div>
                </div>
                <div><span className="text-muted-foreground">{o.origin} </span><span className="tabular-nums">{local(o.depMs, o.origin)}</span></div>
                <div><span className="text-muted-foreground">{o.destination} </span><span className="tabular-nums">{local(o.arrMs, o.destination)}</span></div>
                <div className="col-span-2 flex flex-wrap gap-x-2 sm:col-span-1 sm:block sm:text-right">
                  <div className={o.marginMin < 0 ? 'text-bb-warn' : 'font-medium'}>{o.connectionMin} min to connect{o.marginMin < 0 && ' · Tight'}</div>
                  <div className="text-muted-foreground">{o.estimated ? 'Estimated' : 'Scheduled'}{Number.isFinite(scheduledArrival) && ' · ' + arrivalDifference(o.arrMs, scheduledArrival)}</div>
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : !loading && <p>{reason}</p>}
      <p className="text-muted-foreground" role="status">
        {coverage.days.length > 0 && hub + ' departures · ' + coverage.days.map((d) => d ? 'tomorrow' : 'today').join(' + ') +
          ' · ' + (age ? age + ' min ago' : 'just updated') + '. '}
        {coverage.partial && 'Incomplete board. '}{coverage.stale && 'Older data. Verify times. '}
        {loading ? 'Checking departures…' : failed ? 'Some departures could not be refreshed.' : ''}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {options.length > 0 && <AgentNote key={options.map(o => o.flight + o.depMs).join()} conn={conn} options={options} />}
        {more && <Button variant="ghost" disabled={loading} className="min-h-11 px-1 text-xs" onClick={() => {
          trackFeature('recovery', 'tomorrow', 'my_flights');
          extend(true);
        }}>Check tomorrow</Button>}
        {!loading && (failed || !coverage.days.length) && <Button variant="ghost" className="min-h-11 text-xs" onClick={() => setRetry((n) => n + 1)}>Try again</Button>}
      </div>
      {destination && (
        <div className="border-t">
          <button type="button" aria-expanded={oneStop} aria-controls={panel}
            className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-xs font-medium"
            onClick={() => {
              if (!oneStop) {
                trackFeature('recovery', 'one_stop', 'my_flights');
                extend(true);
              }
              setOneStop(!oneStop);
            }}>
            Compare one-stop routes
            <ChevronDown aria-hidden="true" className={oneStop ? 'size-4 rotate-180' : 'size-4'} />
          </button>
          <div id={panel} hidden={!oneStop}>
            {oneStop && <OneStopResults key={destination} conn={conn} boards={available} minute={minute}
              busy={loading} nonstop={options[0]} />}
          </div>
        </div>
      )}
      <NearbyOptions conn={conn} boards={available} nowMs={Date.now()} onExpand={() => {
        trackFeature('recovery', 'nearby', 'my_flights');
        extend(true);
      }} />
    </div>
  );
}

export function Recovery({ id, conn, minute, active, urgent }: Props) {
  const { pendingScroll } = useUi();
  const requested = pendingScroll === id;
  const [reason, setReason] = useState<'shown_auto' | 'shown_link' | 'shown_manual' | null>(
    requested ? 'shown_link' : urgent ? 'shown_auto' : null,
  );
  useEffect(() => {
    if (requested || urgent) setReason(current => current ?? (requested ? 'shown_link' : 'shown_auto'));
  }, [urgent, requested]);
  const expanded = reason !== null;
  const shown = useVisibleSignal('recovery', reason ?? 'shown_auto', 'my_flights', active && expanded);
  return (
    <div className="border-y">
      <button ref={shown} id={id} type="button" className="flex min-h-11 w-full items-center justify-between text-left text-sm font-medium"
        aria-expanded={expanded} onClick={() => {
          if (!expanded) trackFeature('recovery', 'open', 'my_flights');
          setReason(expanded ? null : 'shown_manual');
        }}>
        Backup flights to {conn.outbound.td.destination?.iata}
        <ChevronDown className={expanded ? 'size-4 rotate-180' : 'size-4'} aria-hidden="true" />
      </button>
      {active && expanded && <Departures conn={conn} minute={minute} />}
    </div>
  );
}
