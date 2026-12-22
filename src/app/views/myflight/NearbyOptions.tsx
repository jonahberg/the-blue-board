import { ChevronDown } from 'lucide-react';
import { useId, useMemo, useState } from 'react';

import { cityFor } from '@/lib/airports.js';
import { nearbyDestinations, nearbyRecoveryOptions } from '@/lib/nearby-options.js';
import { airportTz, formatTimeWithTz } from '@/lib/time-format.js';
import type { FlightTimes } from '../../data/types';
import { FlightLink } from '../../features/FlightLink';
import type { Board } from '../../state/schedule';
import type { ConnectionPair } from './ConnectionPanel';

type Props = { conn: ConnectionPair; boards: Board[]; nowMs: number; onExpand: () => void };
type Choice = {
  flight: string; origin: string; destination: string; depMs: number; arrMs: number;
  leg: { from: string; to: string; date: string };
  estimated: boolean; connectionMin: number; marginMin: number;
};

function AirportTime({ ms, code }: { ms: number; code: string }) {
  const tz = airportTz(code);
  const date = new Date(ms);
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: tz || undefined });
  return (
    <time dateTime={date.toISOString()} className="tabular-nums">
      {day} · {formatTimeWithTz(ms, tz)}
    </time>
  );
}

function Results({ conn, boards, nowMs }: Omit<Props, 'onExpand'>) {
  const { options, reason, coverage } = useMemo(
    () => nearbyRecoveryOptions({ conn, boards, nowMs }),
    [conn, boards, nowMs],
  );
  return (
    <div className="space-y-2 pb-2 text-xs">
      <p className="text-muted-foreground">
        These flights change your arrival airport from {conn.outbound.td.destination?.iata}.
        {' '}Ground travel time and cost are unknown. Confirm seats, ticket changes and bags with United.
      </p>
      {options.length ? (
        <ul className="divide-y">
          {(options as Choice[]).map((o) => (
            <li key={o.destination} className="grid items-center gap-x-4 gap-y-1 py-2 sm:grid-cols-3">
              <div>
                <div className="font-semibold">{cityFor(o.destination)} ({o.destination})</div>
                <FlightLink source="nearby_flight" ident={o.flight} leg={o.leg} className="font-mono text-sm font-medium" />
                <span className="ml-3 text-muted-foreground">{o.estimated ? 'Estimated' : 'Scheduled'}</span>
              </div>
              <div className="space-y-1">
                <p>{o.origin} <AirportTime ms={o.depMs} code={o.origin} /></p>
                <p>{o.destination} <AirportTime ms={o.arrMs} code={o.destination} /></p>
              </div>
              <div className="sm:text-right">
                <p>{o.connectionMin} min to connect at {o.origin}</p>
                <p className={o.marginMin < 0 ? 'text-bb-warn' : 'text-muted-foreground'}>
                  {o.marginMin === 0 ? 'Meets our target'
                    : Math.abs(o.marginMin) + ' min ' + (o.marginMin < 0 ? 'below' : 'above') + ' our target'}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : <p role="status">{reason}</p>}
      {(coverage?.partial || coverage?.stale) && (
        <p className="text-muted-foreground">
          {coverage.partial && 'Incomplete departure board. '}{coverage.stale && 'Older data. Verify times.'}
        </p>
      )}
    </div>
  );
}

/** The normal results always keep the destination on the ticket. Alternative airports
 * are a separate, deliberate search and are never added to the message for United. */
export function NearbyOptions({ conn, boards, nowMs, onExpand }: Props) {
  const id = useId();
  const [expandedKey, setExpandedKey] = useState('');
  const airports = nearbyDestinations(conn);
  if (!airports.length) return null;
  const booked = (conn.outbound.td as FlightTimes).departure?.gate?.scheduled;
  const key = [conn.inbound.w.flight, conn.hub, conn.outbound.w.flight, conn.outbound.td.destination?.iata, booked].join('/');
  const open = expandedKey === key;
  return (
    <div className="border-t">
      <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-xs font-medium"
        aria-controls={id} aria-expanded={open} onClick={() => {
          setExpandedKey(open ? '' : key);
          if (!open) onExpand();
        }}>
        <span>Compare nearby airports <span className="ml-1 font-mono text-muted-foreground">{airports.join(' · ')}</span></span>
        <ChevronDown aria-hidden="true" className={open ? 'size-4 shrink-0 rotate-180' : 'size-4 shrink-0'} />
      </button>
      <div id={id} hidden={!open}>
        {open && <Results conn={conn} boards={boards} nowMs={nowMs} />}
      </div>
    </div>
  );
}
