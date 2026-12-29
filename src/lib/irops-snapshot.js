import { scheduleSnapshotKey } from './hub-board.js';
import { sanitizeServedBoard } from './schedule-actuals.js';
import { dedupeServedBoard } from './board-dedupe.js';

// Snapshot writes carry the board build time in Unix seconds. The database
// write time alone cannot make an old or undated board current.
export function newerDepartureSnapshot(row, hub, day, previousSec, nowSec) {
  const board = row?.payload;
  const built = board?.meta?.generatedAt;
  if (day.dayOffset !== 0 || row?.cache_key !== scheduleSnapshotKey(hub, day.startSec) ||
      row.hub !== hub || row.direction !== 'departures' || Number(row.day_ts) !== day.startSec ||
      board?.hub !== hub || board.dir !== 'departures' || board.partial !== false ||
      board.meta?.completeness !== 1 || !Number.isSafeInteger(built) ||
      built < day.startSec || built > nowSec || built <= previousSec ||
      !Array.isArray(board.flights) || !board.flights.length || board.total !== board.flights.length) return null;

  for (const flight of board.flights) {
    const departure = flight?.time?.scheduled?.departure;
    const origin = flight?.airport?.origin?.code?.iata;
    if (!flight?.time || (origin && origin !== hub) ||
        typeof (flight.status?.generic?.status?.text ?? '') !== 'string' ||
        (departure && !(departure >= day.startSec && departure < day.endSec))) return null;
  }
  // Mirror /api/schedule's serve-time cleanup. The caller overlays sightings
  // on all selected boards together before scoring.
  const clean = dedupeServedBoard(sanitizeServedBoard(board, nowSec), 'departures');
  return clean.flights.length ? clean : null;
}
