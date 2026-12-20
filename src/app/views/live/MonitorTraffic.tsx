import { ArrowUpRight, PlaneLanding, PlaneTakeoff } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { isOnGround } from '@/lib/flight-phase.js';
import type { Flight } from '../../data/types';
import { useFeed } from '../../state/feed';
import { trackFeature } from '@/lib/feature-events';
import { useUi } from '../../state/ui';

const WINDOW = 30 * 60_000;
const MAX_GAP = 60_000; // Two normal poll intervals.
const LIMIT = 500; // Keep network history across hub filter changes.
const VISIBLE_LIMIT = 60;

type Movement = { flight: Flight; ground: boolean; detected: number; key: string };
type Snapshot = { ts: number; detected: number; flights: Map<string, Flight> };

function sameLeg(a: Flight, b: Flight) {
  return a.origin === b.origin && a.dest === b.dest && a.flightIATA === b.flightIATA &&
    a.callsign === b.callsign && a.reg === b.reg && a.icao24 === b.icao24;
}

// The feed parser converts missing altitude and speed to zero. A pair of zeros
// without an explicit ground flag is insufficient evidence for a landing.
function observed(f: Flight) {
  return !f.positionEstimated && typeof f.onGround === 'boolean' &&
    Number.isFinite(f.alt) && f.alt >= -500 && f.alt <= 15_000 &&
    Number.isFinite(f.spd) && f.spd >= 0 && f.spd <= 500 &&
    (f.onGround || f.spd > 0);
}

function changes(previous: Snapshot, current: Snapshot): Movement[] {
  const events: Movement[] = [];
  for (const [id, flight] of current.flights) {
    const before = previous.flights.get(id);
    if (!before || !sameLeg(before, flight) || !observed(before) || !observed(flight)) continue;
    const { origin, dest, flightIATA, callsign } = flight;
    if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(dest) || origin === dest || !(flightIATA || callsign)) continue;
    const ground = isOnGround(flight);
    if (isOnGround(before) === ground) continue;
    // Suppress repeated reports of the same direction if the flag flickers.
    const key = [id, origin, dest, flightIATA || callsign, ground].join('/');
    events.push({ key, flight, ground, detected: current.detected });
  }
  return events;
}

function useMovements(flights: Flight[]) {
  const { lastGoodTs, freshness, countdown, retrying } = useFeed();
  const [events, setEvents] = useState<Movement[]>([]);
  const previous = useRef<Snapshot | null>(null);
  const byId = useMemo(() => {
    const result = new Map<string, Flight>();
    for (const f of flights) if (f.fr24id) result.set(f.fr24id, f);
    return result;
  }, [flights]);

  // FeedContext already ticks every second, including during a retry.
  const now = Date.now();
  const live = freshness === 'live' && countdown !== null && !retrying && lastGoodTs !== null &&
    lastGoodTs > 0 && now >= lastGoodTs && now - lastGoodTs <= MAX_GAP && byId.size > 0;

  useEffect(() => {
    if (!live || lastGoodTs === null) {
      previous.current = null;
      return;
    }
    const prior = previous.current;
    if (prior && lastGoodTs <= prior.ts) {
      if (lastGoodTs < prior.ts || prior.flights !== byId) previous.current = null;
      return;
    }
    const current = { ts: lastGoodTs, detected: Date.now(), flights: byId };
    previous.current = current;
    if (!prior || lastGoodTs - prior.ts > MAX_GAP || current.detected - prior.detected > MAX_GAP) return;
    const added = changes(prior, current);
    if (!added.length) return;
    setEvents(history => {
      const recent = history.filter(event => current.detected - event.detected < WINDOW);
      const seen = new Set(recent.map(event => event.key));
      return [...added.filter(event => !seen.has(event.key)), ...recent].slice(0, LIMIT);
    });
  }, [byId, lastGoodTs, live]);

  return { live, byId, events, now };
}

function leaders(scope: Flight[], byId: Snapshot['flights']) {
  let highest: Flight | undefined;
  let fastest: Flight | undefined;
  for (const candidate of scope) {
    const f = byId.get(candidate.fr24id);
    if (!f || !sameLeg(f, candidate) || !(f.flightIATA || f.callsign || f.reg) || !observed(f) || isOnGround(f)) continue;
    if (f.alt > (highest?.alt ?? 0)) highest = f;
    if (f.spd > (fastest?.spd ?? 0)) fastest = f;
  }
  return [
    { title: 'Highest altitude', flight: highest, value: highest && Math.round(highest.alt * 3.28084), unit: 'ft' },
    { title: 'Fastest groundspeed', flight: fastest, value: fastest && Math.round(fastest.spd * 1.944), unit: 'kt' },
  ];
}

function Identity({ flight }: { flight: Flight }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 font-mono text-sm 2xl:text-base">
      <strong className="truncate">{flight.flightIATA || flight.callsign || flight.reg}</strong>{' '}
      <span className="text-xs text-muted-foreground 2xl:text-sm">{flight.origin || '?'} → {flight.dest || '?'}</span>
    </span>
  );
}

export function MonitorTraffic({ flights, hub, scope }: { flights: Flight[]; hub: string; scope: Flight[] }) {
  const { select } = useUi();
  function show(flight: Flight) {
    trackFeature('flight_detail', 'open', 'ops_monitor');
    select({ kind: 'flight', flight });
  }
  const { live, byId, events, now } = useMovements(flights);
  const highlights = useMemo(() => leaders(scope, byId), [scope, byId]);
  const recent = events.filter(({ flight, detected }) =>
    now - detected < WINDOW && detected <= now && (!hub || flight.origin === hub || flight.dest === hub)
  ).slice(0, VISIBLE_LIMIT);

  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-contain p-3">
      <h3 className="text-sm font-semibold 2xl:text-lg">Airborne · current filters</h3>
      {!live ? (
        <p className="py-3 text-sm text-muted-foreground">Waiting for a fresh feed.</p>
      ) : !highlights.some(h => h.flight) ? (
        <p className="py-3 text-sm text-muted-foreground">No measured airborne flights match.</p>
      ) : (
        <div className="mt-2 divide-y rounded-md border bg-card">
          {highlights.map(({ title, flight, value, unit }) => flight && value ? (
            <button type="button" key={title} onClick={() => show(flight)}
              className="flex min-h-11 w-full items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-accent focus-visible:-outline-offset-2">
              <span className="min-w-0">
                <span className="block text-xs text-muted-foreground 2xl:text-sm">{title}</span>{' '}
                <Identity flight={flight} />{' '}
              </span>
              <span className="shrink-0 font-mono font-semibold 2xl:text-xl">{value.toLocaleString('en-US')} <span className="text-xs">{unit}</span></span>
            </button>
          ) : null)}
        </div>
      )}
      <h3 className="mt-4 text-sm font-semibold 2xl:text-lg">Movements · last 30 min</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground 2xl:text-sm">
        {hub ? 'To or from ' + hub : 'Network-wide'} · all types and phases. Z marks the UTC detection time. Gate times can differ.
        {recent.length === VISIBLE_LIMIT && ' Showing the latest ' + VISIBLE_LIMIT + '.'}
      </p>
      {!recent.length ? (
        <p className="py-4 text-sm text-muted-foreground">No recent movements detected. Keep this monitor open to log changes.</p>
      ) : (
        <ol className="mt-2 divide-y border-t">
          {recent.map(({ flight, key, detected, ground }) => {
            const current = live && byId.get(flight.fr24id);
            const match = current && sameLeg(current, flight) ? current : null;
            const Icon = ground ? PlaneLanding : PlaneTakeoff;
            const stamp = new Date(detected).toISOString();
            return (
              <li key={key}>
                <button type="button" disabled={!match} onClick={() => match && show(match)}
                  className="flex min-h-11 w-full items-center gap-2 py-2 text-left enabled:hover:bg-accent focus-visible:-outline-offset-2">
                  <Icon aria-hidden="true" className="size-5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <Identity flight={flight} />{' '}
                    <span className="block text-xs text-muted-foreground 2xl:text-sm">{ground ? 'On ground' : 'Airborne'}{flight.acType && ' · ' + flight.acType}</span>
                  </span>{' '}
                  <time className="font-mono text-sm 2xl:text-base" dateTime={stamp}>{stamp.slice(11, 16)}Z</time>
                  {match && <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
