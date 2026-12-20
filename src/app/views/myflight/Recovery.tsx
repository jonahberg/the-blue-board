import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Copy } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { getStartOfHubDay } from '@/lib/hubTz.js';
import { rankRecoveryOptions } from '@/lib/recovery-options.js';
import { airportTz, formatTimeWithTz } from '@/lib/time-format.js';
import type { FlightTimes } from '../../data/types';
import { FlightLink } from '../../features/FlightLink';
import { useSchedule } from '../../state/schedule';
import { useUi } from '../../state/ui';
import type { ConnectionPair } from './ConnectionPanel';

type Props = { conn: ConnectionPair; active: boolean; minute: number; urgent: boolean };
type Choice = {
  flight: string; destination: string; origin: string; gate: string; terminal: string;
  leg: { from: string; to: string; date: string };
  depMs: number; arrMs: number; connectionMin: number; marginMin: number; estimated: boolean;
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

function AgentNote({ conn, options }: { conn: ConnectionPair; options: Choice[] }) {
  const { announce } = useUi();
  const [feedback, setFeedback] = useState<'copied' | 'fallback' | null>(null);
  const choices = options.map((o) => o.flight + ' (' + local(o.depMs, o.origin) + ')');
  const note = 'I’m on ' + conn.inbound.w.flight + ' connecting to ' + conn.outbound.w.flight + ' at ' + conn.hub +
    '. If I miss my connection, could you check seats and rebooking options to ' +
    options[0].destination + ' on ' + choices.join(' or ') + '?';
  async function copy() {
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
        <Copy aria-hidden="true" />{feedback === 'copied' ? 'Message copied' : 'Copy message for United'}
      </Button>
      {feedback === 'fallback' && <p className="mt-2 select-all text-sm">{note}</p>}
    </div>
  );
}

function arrivalDifference(arrival: number, booked: number) {
  if (!Number.isFinite(booked)) return '';
  const minutes = Math.round((arrival - booked) / 60_000);
  if (!minutes) return ' · Same arrival';
  const total = Math.abs(minutes);
  const duration = total < 60 ? total + 'm' : Math.floor(total / 60) + 'h ' + total % 60 + 'm';
  return ' · ' + duration + (minutes > 0 ? ' later' : ' earlier');
}

function Departures({ conn, minute }: Pick<Props, 'conn' | 'minute'>) {
  const { boards, loadRecovery } = useSchedule();
  const { hub } = conn;
  const [includeTomorrow, extend] = useState(false);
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
      {options.length > 0 ? (
        <>
          <p className="text-muted-foreground">Flights meeting our target come first, then earliest arrival. Confirm seats and changes with United.</p>
          <ol className="divide-y">
            {options.map((o) => (
              <li key={o.flight + o.leg.date} className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-1 py-2 sm:grid-cols-[6rem_1fr_1fr_1fr]">
                <div className="row-span-2 sm:row-span-1">
                  <FlightLink className="font-mono text-sm font-semibold" ident={o.flight} leg={o.leg} />
                  <div className="mt-1 text-muted-foreground">{o.gate ? 'Gate ' + o.gate : o.terminal ? 'Terminal ' + o.terminal : 'Gate TBD'}</div>
                </div>
                <div><span className="text-muted-foreground">{o.origin} </span><span className="tabular-nums">{local(o.depMs, o.origin)}</span></div>
                <div><span className="text-muted-foreground">{o.destination} </span><span className="tabular-nums">{local(o.arrMs, o.destination)}</span></div>
                <div className="col-span-2 flex flex-wrap gap-x-2 sm:col-span-1 sm:block sm:text-right">
                  <div className={o.marginMin < 0 ? 'text-bb-warn' : 'font-medium'}>{o.connectionMin} min to connect{o.marginMin < 0 && ' · Tight'}</div>
                  <div className="text-muted-foreground">{o.estimated ? 'Estimated' : 'Scheduled'}{arrivalDifference(o.arrMs, scheduledArrival)}</div>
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
        {more && <Button variant="ghost" disabled={loading} className="min-h-11 px-1 text-xs" onClick={() => extend(true)}>Check tomorrow</Button>}
        {!loading && (failed || !coverage.days.length) && <Button variant="ghost" className="min-h-11 text-xs" onClick={() => setRetry((n) => n + 1)}>Try again</Button>}
      </div>
    </div>
  );
}

export function Recovery({ conn, minute, active, urgent }: Props) {
  const [expanded, setExpanded] = useState(urgent);
  useEffect(() => { if (urgent) setExpanded(true); }, [urgent]);
  return (
    <div className="border-y">
      <button type="button" className="flex min-h-11 w-full items-center justify-between text-left text-sm font-medium"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        Later nonstops to {conn.outbound.td.destination?.iata}
        <ChevronDown className={expanded ? 'size-4 rotate-180' : 'size-4'} aria-hidden="true" />
      </button>
      {active && expanded && <Departures conn={conn} minute={minute} />}
    </div>
  );
}
