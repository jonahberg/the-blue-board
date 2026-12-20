import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { MAX_CONNECTION_MINUTES } from '@/lib/connection-pairing.js';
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

function tripKey(conn: ConnectionPair) {
  return JSON.stringify({ inbound: leg(conn.inbound), outbound: leg(conn.outbound) });
}

/** Match the cron's gate schedule test. A shorter live estimate cannot qualify a long layover. */
function eligibleSchedule(conn: ConnectionPair, pair: PushConnection) {
  const inbound = conn.inbound.td as FlightTimes;
  const arrival = Date.parse(inbound.arrival?.gate?.scheduled ?? '');
  const departure = pair.outbound.dep * 1000;
  return arrival > pair.inbound.dep * 1000 && arrival < departure &&
    departure - arrival < MAX_CONNECTION_MINUTES * 60_000;
}

/** Keep a single removal control even when the flight-times feed cannot rebuild the card.
 * The 'off' marker identifies an unconfirmed deletion, never a new opt-in opportunity. */
export function UnmatchedTripAlert({ connections }: { connections: ConnectionPair[] }) {
  const { push, watched } = useWatch();
  const [error, setError] = useState<string | null>(null);
  const trip = push?.trip;
  if (!trip?.selected || connections.some((conn) => tripKey(conn) === trip.selected)) return null;
  const removing = trip.selected === 'off';
  const pair = checkedTrip(trip.selected, watched);
  async function stop() {
    setError(null);
    setError(await trip.change(null));
  }
  return (
    <div className="space-y-2 rounded-md border p-3 text-xs">
      <p>
        {removing ? 'Turning off your connection alert hasn’t been confirmed yet.'
          : pair ? `Your saved alert for ${pair.inbound.flight} → ${pair.outbound.flight} can be turned off here.`
            : 'You can turn off your saved connection alert here.'}
      </p>
      <Button variant="outline" className={button} disabled={trip.busy} onClick={() => void stop()}>
        {removing ? 'Retry turning off' : 'Turn off connection alert'}
      </Button>
      <p role="status" className="text-muted-foreground empty:hidden">
        {trip.busy ? 'Saving…' : push.permission === 'denied'
          ? 'Notifications are blocked in your browser’s site settings.' : error}
      </p>
    </div>
  );
}

/** A separately consented, single connection. Never ask permission while rendering. */
export function TripNotifications({ conn, ended = false }: { conn: ConnectionPair; ended?: boolean }) {
  const { push, watched } = useWatch();
  const [notice, setNotice] = useState<{ text: string; choice: string | null } | null>(null);
  const trip = push?.trip;
  if (!trip || trip.selected === 'off') return null;

  const raw = tripKey(conn);
  const pair = checkedTrip(raw, watched);
  const selected = trip.selected === raw;
  const replacing = !!trip.selected && !selected;
  const supported = trip.available && push.bootstrapped && push.configured &&
    push.permission !== 'unsupported' && 'serviceWorker' in navigator && 'PushManager' in window;
  const eligible = supported && !ended && pair && eligibleSchedule(conn, pair);
  const on = selected && trip.confirmed && push.backgroundActive;
  const message = notice?.choice === trip.selected ? notice.text : null;
  async function update(next: PushConnection | null) {
    setNotice(null);
    const error = await trip.change(next);
    if (error) setNotice({ text: error, choice: next ? raw : trip.selected });
    else if (!next) setNotice({ text: 'Connection alert off. Individual flight alerts stay on.', choice: null });
  }

  if (!selected && (!supported || ended || (pair && !eligible))) return null;
  if (!selected && push.permission === 'denied') {
    return <p className="text-xs text-muted-foreground">Notifications are blocked in your browser’s site settings.</p>;
  }
  if (!pair && !selected) {
    return <p className="text-xs text-muted-foreground">To get a connection alert, check these flights below and save both legs.</p>;
  }
  return (
    <div className="space-y-2 border-t pt-2 text-xs">
      {selected && (!eligible || push.permission === 'denied') ? (
        <p>Saved connection alert for {conn.inbound.w.flight} → {conn.outbound.w.flight}.</p>
      ) : on ? (
        <p>Connection alert on. One warning is possible if fresh estimates show high risk and at least 10 minutes lost. Updates may arrive late or be unavailable.</p>
      ) : (
        <p className="text-muted-foreground">
          Allow one background warning if fresh estimates show high risk and at least 10 minutes lost. Updates can lag.
          {' '}This shares both routes and scheduled departures with The Blue Board.
          {!push.backgroundActive ? ' It also turns on alerts for watched flight numbers.' : ''}
          {replacing ? ' This replaces your other connection alert.' : ''}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!on && eligible && push.permission !== 'denied' && pair && (
          <Button variant="outline" className={button} disabled={trip.busy} onClick={() => void update(pair)}>
            {selected ? 'Retry connection alert' : replacing ? 'Switch connection alert' : 'Turn on connection alert'}
          </Button>
        )}
        {selected && (
          <Button variant="outline" className={button} disabled={trip.busy} onClick={() => void update(null)}>
            Turn off connection alert
          </Button>
        )}
      </div>
      <p role="status" className="text-muted-foreground empty:hidden">
        {trip.busy ? 'Saving…' : on ? '' : message ?? (selected && eligible ? 'Waiting for confirmation.' : '')}
      </p>
    </div>
  );
}
