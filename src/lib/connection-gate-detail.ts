import { MAX_CONNECTION_MINUTES } from './connection-pairing.js';
import { legDay, legDayWords } from './flight-leg.js';
import { airportTz, formatTimeWithTz } from './time-format.js';

type Gate = { actual?: string | null; estimated?: string | null; scheduled?: string | null };

// The manual checker calls this only for current gate readings. Keep times on
// the connecting airport's clock. Never substitute a runway event.
export function knownConnectionGate(
  hub: string, flight: string, end: 'arrival' | 'departure', gate?: Gate,
) {
  const raw = gate?.actual || gate?.estimated || gate?.scheduled;
  const zone = airportTz(hub);
  if (!raw || !zone) return null;
  const day = legDay(hub, Date.parse(raw) / 1000);
  const clock = formatTimeWithTz(raw, zone);
  if (!day || !clock) return null;
  const basis = gate?.actual ? 'actual' : gate?.estimated ? 'estimated' : 'scheduled';
  return `${flight} · ${basis} gate ${end} at ${hub} · ${legDayWords(day)}, ${clock}`;
}

// Two unpinned numbers can resolve to adjacent days at the same airport.
// Guard only gaps outside the usual pairing window on BOTH clocks, so an
// actual delay does not disqualify an otherwise valid scheduled connection.
export function ambiguousConnectionGap(arrival?: Gate, departure?: Gate) {
  const latest = (gate?: Gate) => Date.parse(gate?.actual || gate?.estimated || gate?.scheduled || '');
  const scheduled = Date.parse(departure?.scheduled ?? '') - Date.parse(arrival?.scheduled ?? '');
  const limit = MAX_CONNECTION_MINUTES * 60_000;
  return scheduled >= limit && latest(departure) - latest(arrival) >= limit;
}
