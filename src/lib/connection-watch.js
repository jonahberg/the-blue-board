// A connection check names two actual legs. Keep those explicit selections separate from
// the rolling 'dep' used for status notifications on an ordinary flight-number watch.
import { findWatchedConnections } from './connection-pairing.js';
import { FLIGHT_IDENT_RE, parseFlightIdent } from './flight-page.js';
import { HUB_ORDER } from './hub-health.js';
import { MAX_WATCHED } from './watch-utils.js';
import { airportTz } from './time-format.js';
import { WATCH_DEP_FUTURE_SEC, WATCH_DEP_PAST_SEC } from './watch-link.js';

const routeOf = (td) => `${td?.origin?.iata}→${td?.destination?.iata}`;
const departure = (td) => Math.floor(Date.parse(td?.departure?.gate?.scheduled) / 1000);
const routePattern = /^[A-Z]{3}→[A-Z]{3}$/;

export function currentConnectionDeparture(dep, now = Date.now()) {
  return dep >= now / 1000 - WATCH_DEP_PAST_SEC && dep <= now / 1000 + WATCH_DEP_FUTURE_SEC;
}

export function connectionPin(entry) {
  return Number.isSafeInteger(entry?.connectionDep) && entry.connectionDep > 0 && routePattern.test(entry.route)
    ? `${entry.flight}@${entry.connectionDep}@${entry.route}` : entry.flight;
}

/** A retimed departure within this much of the saved one is the same leg (the server's own limit). */
export const PIN_TOLERANCE_SEC = 2 * 3600;

/**
 * Check the returned leg as well. The server accepts nearby departures and ignores expired pins.
 * A small schedule change keeps the leg, and so does a diversion, which names another airport as
 * the destination: dropping either would hide the news the pair is watched for.
 */
export function matchesConnectionPin(td, flight, dep, route) {
  const sameRoute = routeOf(td) === route ||
    (td?.diverted === true && routePattern.test(route) && td.origin?.iata === route.slice(0, 3));
  return td?.success !== false && (!td?.flight || parseFlightIdent(td.flight)?.ident === flight) &&
    sameRoute && Math.abs(departure(td) - dep) <= PIN_TOLERANCE_SEC;
}

/** A diverted leg keeps its booked route, so the pair still meets at its hub and says "diverted". */
export function bookedConnectionLeg(td, route) {
  const to = route.slice(-3);
  if (!td.diverted || td.destination?.iata === to) return td;
  return { ...td, destination: { ...td.destination, iata: to, name: '', tz: airportTz(to) } };
}

/** Preview the whole change, then run it again against the latest list on click. Never eject a watch. */
export function planConnectionWatch(conn, current, now = Date.now()) {
  const pair = [conn.inbound, conn.outbound];
  const entries = pair.map(({ w, td }) => ({
    flight: w.flight, route: routeOf(td), dep: departure(td), connectionDep: departure(td), status: '', ts: now,
  }));
  if (entries[0].flight === entries[1].flight) {
    return { message: 'For two legs with the same number, watch that flight individually.' };
  }
  if (!entries.every(({ flight, route, dep }, i) =>
    FLIGHT_IDENT_RE.test(flight) && routePattern.test(route) && currentConnectionDeparture(dep, now) &&
    matchesConnectionPin(pair[i].td, flight, dep, route))) {
    return { message: 'To watch both flights, we need a route and a scheduled departure for each leg.' };
  }
  const connected = findWatchedConnections(entries, pair.map(({ td }) => td), HUB_ORDER);
  if (!connected.some(({ inbound }) => inbound.w === entries[0])) {
    return { message: 'You can watch these flights individually. This connection is outside the live tracker’s coverage.' };
  }

  const additions = [];
  const updated = current.slice();
  for (const leg of entries) {
    const index = current.findIndex((item) => item.flight === leg.flight);
    if (index < 0) {
      additions.push(leg);
      continue;
    }
    const existing = current[index];
    if ((existing.route && existing.route !== leg.route) || (existing.dep && existing.dep !== leg.dep) ||
        (existing.connectionDep && existing.connectionDep !== leg.dep)) {
      return { message: `You’re watching a different ${leg.flight} leg. Remove it first to switch.` };
    }
    if (!existing.connectionDep) {
      updated[index] = { ...existing, route: leg.route, dep: leg.dep, connectionDep: leg.dep };
    }
  }
  if (current.length + additions.length > MAX_WATCHED) {
    const count = current.length + additions.length - MAX_WATCHED;
    return { message: `Remove ${count} watched flight${count === 1 ? '' : 's'} to make room for this connection.` };
  }
  if (!additions.length && updated.every((item, index) => current[index] === item)) {
    return { message: 'You’re already watching this connection.' };
  }
  const label = additions.length === 2 ? 'Watch both flights'
    : additions.length === 1 ? `Watch ${additions[0].flight}` : 'Watch this connection';
  return { label, next: [...additions, ...updated] };
}
