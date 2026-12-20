import { ChevronDown } from 'lucide-react';
import { memo, useEffect, useState } from 'react';

import { airportTz, formatTimeWithTz } from '@/lib/time-format.js';
import { observeTrip, tripIdentity } from '@/lib/trip-changes.js';
import type { ConnectionPair } from './ConnectionPanel';

type Props = {
  conn: ConnectionPair;
  outlook: { level: string; arrivalMs: number | null; departureMs: number | null; gapMin: number | null };
};

export const TripChanges = memo(function TripChanges({ conn, outlook }: Props) {
  const [history, setHistory] = useState<ReturnType<typeof observeTrip>>(null);
  useEffect(() => {
    const now = Date.now();
    setHistory((previous) => observeTrip(previous, conn, outlook, now));
  }, [conn, outlook]);

  if (!history?.updates.length || history.id !== tripIdentity(conn) || outlook.gapMin === null) return null;
  const zone = airportTz(conn.hub);
  const latest = history.updates[0];
  const stamp = (at: number) => (
    <time dateTime={new Date(at).toISOString()} className="whitespace-nowrap font-mono tabular-nums text-muted-foreground">
      {formatTimeWithTz(at, zone)}
    </time>
  );
  return (
    <details className="group border-t text-xs">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-1 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium">What changed</span>
          <span className="group-open:hidden">{latest.changes[0]}</span>
        </span>
        {stamp(latest.at)}
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
      </summary>
      <p className="text-muted-foreground">Seen in this tab, newest first. Times are local to {conn.hub}.</p>
      <ol className="mt-1 divide-y">
        {history.updates.map(({ at, changes }, index) => (
          <li key={at + '-' + index} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
            {stamp(at)}{' '}
            <span>{changes.join(' · ')}</span>
          </li>
        ))}
      </ol>
    </details>
  );
});
