import { CircleCheck, TriangleAlert, CircleHelp } from 'lucide-react';
import { memo, useMemo } from 'react';

import { Button } from '@/components/ui/button';
import { connectionOutlook } from '@/lib/connection-outlook.js';
import { airportTz, formatTimeWithTz } from '@/lib/time-format.js';
import type { FlightTimes } from '../../data/types';
import { HubLink } from '../../features/EntityLinks';
import { FlightLink } from '../../features/FlightLink';
import { useFeed } from '../../state/feed';
import { usePublishTripAlert } from '../../state/trip-alert';
import { useUi } from '../../state/ui';
import { legPin, type ConnectionPair } from './ConnectionPanel';
import type { MyFlightCardModel } from './FlightCard';
import { Recovery } from './Recovery';
import { TripChanges } from './TripChanges';
import { TripNotifications } from './TripNotifications';

type Outlook = {
  level: 'disrupted' | 'urgent' | 'watch' | 'steady' | 'departed' | 'unknown';
  title: string; detail: string; source: string; advice: string; canRecover: boolean;
  arrivalMs: number | null; departureMs: number | null; gapMin: number | null;
  changeMin: number | null; walkMin: number | null; marginMin: number | null;
};
const priority = { disrupted: 0, urgent: 1, watch: 2, unknown: 3, steady: 4, departed: 5 };

function Gate({ conn, ms, arriving }: { conn: ConnectionPair; ms: number; arriving?: boolean }) {
  const { w, td } = arriving ? conn.inbound : conn.outbound;
  const data = td as FlightTimes;
  const end = arriving ? data.destination : data.origin;
  const zone = airportTz(conn.hub);
  return (
    <div className={arriving ? '' : 'text-right'}>
      <div className="text-xs font-medium">
        <FlightLink ident={w.flight} leg={legPin(data)} /> {arriving ? 'in' : 'out'}
      </div>
      <div className="mt-1 font-mono text-xs font-semibold tabular-nums sm:text-base">{formatTimeWithTz(ms, zone)}</div>
      <div className="text-[11px] text-muted-foreground">
        {new Date(ms).toLocaleDateString('en-US', { weekday: 'short', timeZone: zone })}
        {end?.gate ? ' · Gate ' + end.gate : end?.terminal ? ' · Terminal ' + end.terminal : ' · Gate TBD'}
      </div>
    </div>
  );
}

function Summary({ conn, outlook: o }: { conn: ConnectionPair; outlook: Outlook }) {
  const normal = o.level === 'steady';
  const uncertain = o.level === 'unknown' || o.level === 'departed';
  const Icon = normal ? CircleCheck : uncertain ? CircleHelp : TriangleAlert;
  const tone = normal ? 'text-bb-ok' : uncertain ? 'text-foreground' : o.level === 'watch' ? 'text-bb-warn' : 'text-destructive';
  return (
    <div className="grid items-center gap-4 lg:grid-cols-2 lg:gap-8">
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-x-3 font-mono text-xs font-medium">
          {conn.inbound.td.origin?.iata} → <HubLink code={conn.hub} /> → {conn.outbound.td.destination?.iata}
        </div>
        <h2 className={'flex items-center gap-2 text-lg font-semibold tracking-tight ' + tone}>
          <Icon className="size-5 shrink-0" aria-hidden="true" />{o.title}
        </h2>
        <p className="mt-1 text-sm">{o.detail} {o.advice}</p>
      </div>
      {o.gapMin !== null && o.arrivalMs && o.departureMs ? (
        <div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1">
            <Gate conn={conn} ms={o.arrivalMs} arriving />
            <div className="text-center">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Layover</div>
              <div className={'font-mono text-lg font-semibold tabular-nums sm:text-2xl ' + tone}>{o.gapMin}m</div>
              <div className="text-[11px] text-muted-foreground">
                {o.changeMin === null ? null : o.changeMin ? Math.abs(o.changeMin) + (o.changeMin > 0 ? 'm gained' : 'm lost') : 'As booked'}
              </div>
            </div>
            <Gate conn={conn} ms={o.departureMs} />
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2 text-xs">
            <span>~{o.walkMin} min walk</span>
            {o.marginMin !== null && <span>{Math.abs(o.marginMin)} min {o.marginMin >= 0 ? 'above' : 'below'} our target</span>}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{o.source}. Our target includes time after walking and is separate from United’s minimum.</p>
        </div>
      ) : (
        <div className="text-sm">{conn.inbound.w.flight} → {conn.outbound.w.flight} · {o.source}</div>
      )}
    </div>
  );
}

type Props = { connections: ConnectionPair[]; cards: MyFlightCardModel[]; active: boolean; minute: number; refreshing?: ReadonlySet<string> };

export const TripBriefs = memo(function TripBriefs({ connections, cards, active, minute, refreshing }: Props) {
  const { freshness } = useFeed();
  const { openDelayExplain } = useUi();
  const trips = useMemo(() => {
    const byNumber = new Map(cards.map((card) => [card.entry.flight, card]));
    return connections.map((conn) => {
      const { inbound, outbound } = conn;
      const first = byNumber.get(inbound.w.flight);
      const second = byNumber.get(outbound.w.flight);
      const id = 'connection-' + inbound.w.flight + '-' + outbound.w.flight;
      const key = id + '-' + (outbound.td as FlightTimes).departure?.gate?.scheduled;
      const outlook = connectionOutlook({
        conn, inboundCard: first, outboundCard: second, feedFreshness: freshness, nowMs: Date.now(),
        refreshing: refreshing?.has(inbound.w.flight + '-' + outbound.w.flight),
      }) as Outlook;
      return { conn, id, backupId: id + '-backups', key, outlook, explain: first?.explainContext };
    }).sort((a, b) => priority[a.outlook.level] - priority[b.outlook.level] ||
      (a.outlook.departureMs ?? Infinity) - (b.outlook.departureMs ?? Infinity));
  }, [cards, connections, freshness, minute, refreshing]);
  const now = Date.now();
  const actionable = trips.filter(({ outlook: o }) => (priority[o.level] <= 2 || o.canRecover) &&
    o.departureMs && o.departureMs < now + 86_400_000 && o.departureMs > now - 3_600_000);
  const next = actionable.find(({ outlook: o }) => o.departureMs! > now) ?? actionable[0];
  usePublishTripAlert(next ? {
    // A tight connection that loses its entire gap escalates within 'urgent'.
    id: next.id, key: next.key + next.outlook.level + (next.outlook.level === 'urgent' ? next.outlook.title : ''),
    message: next.conn.hub + ' · ' + next.outlook.title,
    urgent: next.outlook.level !== 'watch',
    gapMin: next.outlook.gapMin, onward: next.conn.outbound.w.flight,
    backupId: next.outlook.canRecover ? next.backupId : undefined,
  } : null);
  return (
    <div className="space-y-3">
      {trips.map(({ conn, key, id, backupId, outlook, explain }) => (
        <section key={key} id={id} tabIndex={-1} role="group"
          aria-label={'Watching ' + conn.inbound.w.flight + ' to ' + conn.outbound.w.flight + ' at ' + conn.hub}
          className="space-y-3 rounded-lg border bg-card p-3.5 focus-visible:ring-2 focus-visible:ring-ring sm:p-5">
          <Summary conn={conn} outlook={outlook} />
          <TripChanges conn={conn} outlook={outlook} />
          {outlook.canRecover || outlook.level === 'steady' ? (
            <Recovery id={backupId} conn={conn} active={active} minute={minute} urgent={outlook.canRecover} />
          ) : null}
          <div className="flex flex-wrap items-center gap-x-5 text-xs">
            <a className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
              href="https://www.united.com/en/us/flightstatus" target="_blank" rel="noopener noreferrer">
              Check with United ↗
            </a>
            {explain && outlook.level !== 'unknown' && outlook.level !== 'departed' && (
              <Button variant="ghost" className="min-h-11 px-0 text-xs" onClick={() => openDelayExplain(explain)}>
                Explain {conn.inbound.w.flight} risk
              </Button>
            )}
          </div>
          <TripNotifications conn={conn} ended={outlook.level === 'departed' || outlook.level === 'disrupted'} />
        </section>
      ))}
    </div>
  );
});
