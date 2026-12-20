// These groups define a search area, not interchangeable fares or guaranteed routes.
// Only the original hub's departure boards can supply a flight.
import { rankRecoveryOptions } from './recovery-options.js';

const AREAS = [
  ['LAX', 'BUR', 'SNA', 'ONT'],
  ['SFO', 'SJC', 'OAK'],
  ['EWR', 'LGA', 'JFK'],
  ['IAD', 'DCA', 'BWI'],
  ['MIA', 'FLL'],
  ['ORD', 'MDW'],
];

export function nearbyDestinations(conn) {
  const booked = conn.outbound.td.destination?.iata;
  const from = conn.inbound.td.origin?.iata;
  const group = AREAS.find((codes) => codes.includes(booked));
  return (group ?? []).filter((code) => code !== booked && code !== conn.hub && code !== from);
}

/** One choice per alternative airport, with exactly the same time and safety filters as
 * the booked destination. No assumption about door-to-door travel time enters the order. */
export function nearbyRecoveryOptions({ conn, boards, nowMs }) {
  const results = nearbyDestinations(conn).map((iata) => {
    const outbound = { ...conn.outbound, td: { ...conn.outbound.td, destination: { iata } } };
    return rankRecoveryOptions({ conn: { ...conn, outbound }, boards, nowMs, limit: 1 });
  });
  const options = results.flatMap((result) => result.options);
  options.sort((a, b) => Number(a.marginMin < 0) - Number(b.marginMin < 0) ||
    a.arrMs - b.arrMs || a.depMs - b.depMs || a.destination.localeCompare(b.destination));
  // All searches use the same departure boards, even when a destination has no match.
  return {
    options,
    reason: options.length ? null : results[0]?.reason,
    coverage: results[0]?.coverage,
  };
}
