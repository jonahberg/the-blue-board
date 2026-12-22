import type { Flight, FlightTimes } from '../app/data/types';
import { connectionLeg } from './connection-seed';
import { liveFlightIsLeg } from './flight-leg.js';
import { findInboundAircraft } from './my-flights.js';
import { routeLink } from './route-link.js';

// FR24 may be flying a different sector of this number than the schedule
// describes. Never mix endpoints, use a guessed map route or pin the other day.
export function flightActions(ident: string, flight: Flight | null, times: FlightTimes | null, flights: Flight[], nowSec: number) {
  const from = flight ? flight.origin : times?.origin?.iata;
  const to = flight ? flight.dest : times?.destination?.iata;
  const scheduled = Math.floor(Date.parse(times?.departure?.gate?.scheduled || '') / 1000);
  const timedLeg = connectionLeg(times?.origin?.iata, times?.destination?.iata, scheduled);
  const sameLeg = !flight || (timedLeg && liveFlightIsLeg(flight, timedLeg, nowSec));
  const trusted = sameLeg ? times : null;
  // Keep partial schedules when there is no contradiction, but suppress a
  // different sector's times and badges, including cancellations.
  const mismatch = Boolean(flight && times && !sameLeg && (
    (flight.origin && times.origin?.iata && flight.origin !== times.origin.iata) ||
    (flight.dest && times.destination?.iata && flight.dest !== times.destination.iata) ||
    (flight.origin && flight.dest && timedLeg)
  ));
  const leg = connectionLeg(from, to, trusted ? scheduled : undefined);
  const compare = routeLink(from, to);
  const gate = trusted?.departure?.gate;
  const departed = Boolean((flight && !flight.onGround) || gate?.actual || trusted?.departure?.takeoff?.actual ||
    trusted?.arrival?.landing?.actual || trusted?.arrival?.gate?.actual);
  const delayed = !departed && Date.parse(gate?.estimated || '') / 1000 - scheduled >= 15 * 60;
  const alternatives = Boolean(trusted?.cancelled || trusted?.diverted || delayed);
  const reg = (trusted?.registration || flight?.reg || '').replace('-', '');
  const inbound = trusted && !departed && !trusted.cancelled && !trusted.diverted && from && reg &&
    Math.max(scheduled || 0, Date.parse(gate?.estimated || '') / 1000 || 0) > nowSec
    ? findInboundAircraft(flights, reg, ident, from, false) as Flight | null : null;
  return { leg, compare, alternatives, inbound, delayed, mismatch };
}
