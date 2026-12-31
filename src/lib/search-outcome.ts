import { matchScheduleFlights } from './global-search.js';
import { parseFlightIdent } from './flight-page.js';
import { boardIsForDay, PRELOAD_HUBS } from './schedule-load.js';

type SearchBoard = {
  dir: string;
  hub: string;
  dayStartSec: number;
  rows: Record<string, unknown>[];
  degraded?: boolean;
  partial?: boolean;
  stale?: boolean;
};

// A prefix hit for UA1234 doesn't answer UA123. Count only exact flight numbers.
// Even a healthy warm-up covers just the preload hubs, never the whole network.
export function flightSearchOutcome(
  ident: string,
  live: readonly { flightIATA: string; callsign: string }[],
  scheduled: readonly { flight: string }[],
  boards: Record<string, SearchBoard>,
) {
  if (live.some(row => parseFlightIdent(row.flightIATA || row.callsign)?.ident === ident)) return 'match_live';
  if (scheduled.some(row => parseFlightIdent(row.flight)?.ident === ident)) return 'match_schedule';
  const departures = Object.values(boards).filter(board =>
    board.dir === 'departures' && board.rows.length && boardIsForDay(board, board.hub, 0),
  );
  if (!departures.length) return 'no_coverage';
  const ready = PRELOAD_HUBS.every(hub => departures.some(board =>
    board.hub === hub && !board.stale && !board.partial && !board.degraded,
  ));
  return ready ? 'no_match' : 'partial_coverage';
}

type ScheduleRow = {
  identification?: { number?: { default?: string } };
  airport?: { origin?: { code?: { iata?: string } }; destination?: { code?: { iata?: string } } };
  time?: { scheduled?: { departure?: number } };
};

// An exact scheduled flight outranks every prefix, including one on an earlier
// board. Preserve separate legs and days. An old Today key can become Yesterday
// at the hub's midnight, so derive the day from the board's own service date.
export function rankedScheduleMatches(
  boards: Record<string, SearchBoard>, query: string, limit: number, nowMs = Date.now(),
) {
  const requested = parseFlightIdent(query)?.ident;
  const days = [0, 1, -1];
  const seen = new Set<string>();
  const exactRows = [];
  const otherRows = [];
  // A hub-to-hub leg can be present on both boards. Prefer departures
  // when both copies are fresh. Otherwise keep the less ambiguous reading.
  const available = Object.values(boards).flatMap(board => {
    const dir = board.dir;
    if (dir !== 'departures' && !(requested && dir === 'arrivals')) return [];
    const day = days.find(offset => boardIsForDay(board, board.hub, offset, nowMs));
    return day === undefined ? [] : [{ board, day, dir: dir as 'departures' | 'arrivals' }];
  }).sort((a, b) => Number(Boolean(a.board.stale)) - Number(Boolean(b.board.stale)) ||
    days.indexOf(a.day) - days.indexOf(b.day) || Number(a.dir === 'arrivals') - Number(b.dir === 'arrivals'));
  for (const { board, day, dir } of available) {
    if (!requested && otherRows.length >= limit) break;
    for (const match of matchScheduleFlights(board.rows, query)) {
      const row = match.flight as ScheduleRow;
      const flight = row.identification?.number?.default;
      if (!flight) continue;
      const exact = Boolean(requested && parseFlightIdent(flight)?.ident === requested);
      // Arrival boards can answer an exact number from outside the hubs.
      // Keep unrelated prefix and aircraft searches on departure boards.
      if (!exact && (dir === 'arrivals' || otherRows.length >= limit)) continue;
      const hub = board.hub;
      const from = row.airport?.origin?.code?.iata;
      const to = row.airport?.destination?.code?.iata;
      const dep = row.time?.scheduled?.departure;
      const key = from && to && dep ? `${flight}-${from}-${to}-${dep}` : `${hub}-${dir}-${day}-${flight}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = { key, hub, dir, day, flight, exact, from, label: match.label, stale: board.stale,
        dep: dep && Number.isSafeInteger(dep) && dep > 0 ? dep : undefined };
      if (exact) exactRows.push(entry);
      else otherRows.push(entry);
    }
  }
  return [...exactRows, ...otherRows].slice(0, limit);
}
