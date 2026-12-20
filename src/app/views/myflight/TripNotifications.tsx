import { useState } from 'react';

import { Button } from '@/components/ui/button';
import type { PushConnection } from '../../data/api';
import type { FlightTimes } from '../../data/types';
import { checkedTrip } from '../../state/trip-alerts';
import { useWatch } from '../../state/watch';
import type { ConnectionPair } from './ConnectionPanel';

function leg({ w, td }: ConnectionPair['inbound'] | ConnectionPair['outbound']) {
  const times = td as FlightTimes;
  return {
    flight: w.flight,
    route: `${times.origin?.iata}→${times.destination?.iata}`,
    dep: Math.floor(Date.parse(times.departure?.gate?.scheduled ?? '') / 1000),
  };
}

const button = 'min-h-11 text-xs pointer-fine:md:min-h-9';

/** A separately consented, single connection. Never ask permission while rendering. */
export function TripNotifications({ conn, ended = false }: { conn: ConnectionPair; ended?: boolean }) {
  const { push, watched } = useWatch();
  const [message, setMessage] = useState<string | null>(null);
  const trip = push?.trip;
  if (!trip?.available || !push.bootstrapped || !push.configured || push.permission === 'unsupported' ||
      !('serviceWorker' in navigator) || !('PushManager' in window)) return null;

  const raw = JSON.stringify({ inbound: leg(conn.inbound), outbound: leg(conn.outbound) });
  const pair = checkedTrip(raw, watched);
  const selected = trip.selected === raw;
  const removing = trip.selected === 'off';
  const replacing = !!trip.selected && !selected && !removing;
  const on = selected && trip.confirmed && push.backgroundActive;
  async function update(next: PushConnection | null) {
    setMessage(null);
    const error = await trip.change(next);
    setMessage(error ?? (next ? null : 'Connection alert off. Individual flight alerts stay on.'));
  }

  if (ended && !selected && !removing) return null;
  if (push.permission === 'denied') {
    return <p className="text-xs text-muted-foreground">Notifications are blocked in your browser’s site settings.</p>;
  }
  if (!pair && !selected) {
    return <p className="text-xs text-muted-foreground">To get a connection alert, check these flights below and save both legs.</p>;
  }
  return (
    <div className="space-y-2 border-t pt-2 text-xs">
      {on ? (
        <p>Connection alert on. We’ll warn you once if gate estimates show a tighter, high-risk connection.</p>
      ) : (
        <p className="text-muted-foreground">
          Get one warning with this tab closed if gate estimates show a tighter, high-risk connection.
          {' '}This shares both routes and scheduled departures with The Blue Board.
          {!push.backgroundActive ? ' It also turns on alerts for watched flight numbers.' : ''}
          {replacing ? ' This replaces your other connection alert.' : ''}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!on && pair && (
          <Button variant="outline" className={button} disabled={trip.busy} onClick={() => void update(pair)}>
            {selected ? 'Retry connection alert' : replacing ? 'Switch connection alert' : 'Turn on connection alert'}
          </Button>
        )}
        {(selected || removing) && (
          <Button variant="outline" className={button} disabled={trip.busy} onClick={() => void update(null)}>
            {removing ? 'Retry turning off' : 'Turn off connection alert'}
          </Button>
        )}
      </div>
      <p role="status" className="text-muted-foreground empty:hidden">
        {trip.busy ? 'Saving…' : on ? '' : message ?? (selected ? 'Waiting for confirmation.' : '')}
      </p>
    </div>
  );
}
