import { parseFlightIdent } from './flight-page.js';
import { boardIsForDay, PRELOAD_HUBS } from './schedule-load.js';

type Departure = {
  dir: string;
  hub: string;
  dayStartSec: number;
  rows: unknown[];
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
  boards: Record<string, Departure>,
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
