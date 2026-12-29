// Lookup is deliberately on demand. Flight numbers use the flight page's existing
// aircraft join. Tail numbers need only the small roster, never the schedules feed.
import { parseFlightIdent, flightPagePath } from './flight-page.js';
import { tailLink } from './tail-link.js';
import { servedStarlinkSyncedAt, starlinkRosterAsOf } from './starlink-facts.js';

/** @param {string} input */
export function starlinkQuery(input) {
  const flight = parseFlightIdent(input);
  if (flight) return {
    flight: true, key: flight.ident, href: flightPagePath(flight.ident),
    api: '/api/flight?ident=' + flight.ident,
  };
  const tail = tailLink(input);
  if (!tail) return null;
  return { flight: false, key: tail.reg, href: tail.href, api: '/api/starlink-data?fields=roster' };
}

/** @param {NonNullable<ReturnType<typeof starlinkQuery>>} query
 *  @param {any} data */
export function starlinkResult(query, data) {
  const link = query.flight ? { label: 'View ' + query.key, href: query.href } : null;
  const unknown = { title: query.key + ' · Unable to check', note: 'Try again in a moment.', link };
  const unconfirmed = 'Starlink unconfirmed';
  if (!data) return unknown;
  if (query.flight) {
    if (data.ident !== query.key || data.status !== 'ok' || !data.leg?.row) {
      if (data.status === 'unavailable') return unknown;
      return { title: query.key + ' · No matching flight', note: 'Check the United flight number or try a tail number.', link };
    }
    const { origin, destination } = data.leg.row.airport || {};
    const from = origin?.code?.iata;
    const to = destination?.code?.iata;
    const flight = [query.key, from && to && from + ' → ' + to, data.leg.serviceDate].filter(Boolean).join(' · ');
    const ac = data.aircraft;
    const reg = tailLink(ac?.reg)?.reg;
    if (!reg) return { title: flight, note: 'No tail number yet. Check again closer to departure.', link };
    const evidence = ac.starlink === true ? 'Starlink listed' : unconfirmed;
    return { title: flight, note: [reg, ac.type, evidence].filter(Boolean).join(' · '), link };
  }
  if (!Array.isArray(data.aircraft) || !data.aircraft.length) return unknown;
  const date = servedStarlinkSyncedAt(data);
  const asOf = date ? 'Roster synced ' + starlinkRosterAsOf(date) + ' UTC' : 'Backup roster · date unavailable';
  const match = data.aircraft.find((a) => tailLink(a?.tail)?.reg === query.key);
  if (!match) return { title: query.key + ' · ' + unconfirmed, note: asOf + '. No match on the equipped list.', link: null };
  return {
    title: query.key + ' · Starlink listed',
    note: [match.type, match.operator, match.fleet, asOf].filter(Boolean).join(' · '),
    link: { label: 'View aircraft ' + query.key, href: query.href },
  };
}
