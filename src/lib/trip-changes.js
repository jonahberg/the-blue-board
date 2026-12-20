// A connection's time gained/lost since the last observation shown in this tab.
// The headline in TripBriefs compares with the booked schedule instead.
const STEP_MIN = 5;
const MAX_UPDATES = 5;

export function tripIdentity({ hub, inbound, outbound }) {
  return [hub, ...[inbound, outbound].flatMap(({ w, td }) => [
    w.flight, td.origin?.iata, td.destination?.iata,
    Date.parse(td.departure?.gate?.scheduled || td.arrival?.gate?.scheduled || ''),
  ])].join('|');
}

function gateName(value) {
  const gate = String(value || '').trim().toUpperCase();
  return /^(TBD|N\/A|UNKNOWN|NONE|NA|TBA)$/.test(gate) || !/^[A-Z0-9][A-Z0-9 -]{0,9}$/.test(gate) ? '' : gate;
}

const minutes = (after, before) => Math.round((after - before) / 60000);
const shift = (label, min) => label + ' ' + Math.abs(min) + ' min ' + (min > 0 ? 'later' : 'earlier');

/**
 * Observe only usable outlooks. Never treat the first reading, missing gates,
 * withdrawn estimates or the moving "just landed" clock as schedule changes.
 * @typedef {{at: number, changes: string[]}} TripUpdate
 * @typedef {{arrivalMs: number, departureMs: number, gapMin: number | null, arrivalEstimate: boolean, departureEstimate: boolean}} Timing
 * @typedef {{id: string, arrivalGate: string, departureGate: string, timing: Timing, updates: TripUpdate[]}} TripLog
 * @param {TripLog | null} previous
 * @returns {TripLog | null}
 */
export function observeTrip(previous, conn, outlook, nowMs) {
  const id = tripIdentity(conn);
  const last = previous?.id === id ? previous : null;
  const { arrivalMs, departureMs, gapMin } = outlook;
  if (!['steady', 'watch', 'urgent'].includes(outlook.level) ||
      ![arrivalMs, departureMs, gapMin, nowMs].every(Number.isFinite)) return last;

  const a = conn.inbound.td;
  const b = conn.outbound.td;
  const arrivalGate = gateName(a.destination?.gate) || last?.arrivalGate || '';
  const departureGate = gateName(b.origin?.gate) || last?.departureGate || '';
  const timing = {
    arrivalMs, departureMs, gapMin: a.arrival?.etaSource === 'live-ground' ? null : gapMin,
    arrivalEstimate: Boolean(a.arrival?.gate?.estimated || a.arrival?.gate?.actual),
    departureEstimate: Boolean(b.departure?.gate?.estimated),
  };
  if (!last) return { id, timing, arrivalGate, departureGate, updates: [] };

  const changes = [];
  if (last.departureGate && departureGate !== last.departureGate) {
    changes.push('Departure gate ' + last.departureGate + ' → ' + departureGate);
  }
  if (last.arrivalGate && arrivalGate !== last.arrivalGate) {
    changes.push('Arrival gate ' + last.arrivalGate + ' → ' + arrivalGate);
  }
  const before = last.timing;
  // A missing inbound estimate mustn't hide a genuine outbound change, or vice versa.
  if (timing.gapMin === null || (before.arrivalEstimate && !timing.arrivalEstimate)) {
    timing.arrivalMs = before.arrivalMs;
    timing.arrivalEstimate = before.arrivalEstimate;
    timing.gapMin = null;
  }
  if (before.departureEstimate && !timing.departureEstimate) {
    timing.departureMs = before.departureMs;
    timing.departureEstimate = true;
    timing.gapMin = null;
  }
  const gap = timing.gapMin === null || before.gapMin === null ? 0 : gapMin - before.gapMin;
  const arrival = minutes(timing.arrivalMs, before.arrivalMs);
  const departure = minutes(timing.departureMs, before.departureMs);
  const moved = Math.max(Math.abs(gap), Math.abs(arrival), Math.abs(departure)) >= STEP_MIN;
  if (moved) {
    if (Math.abs(gap) >= STEP_MIN) changes.push(Math.abs(gap) + ' min ' + (gap > 0 ? 'more' : 'less') + ' to connect');
    if (departure) changes.push(shift('Departure', departure));
    if (arrival) changes.push(shift('Arrival', arrival));
  }

  // Keep the timing baseline across small drifts, gate moves and estimate dropouts.
  const refresh = moved || (before.gapMin === null && timing.gapMin !== null);
  if (!refresh && arrivalGate === last.arrivalGate && departureGate === last.departureGate) return last;
  const updates = changes.length ? [{ at: nowMs, changes }, ...last.updates].slice(0, MAX_UPDATES) : last.updates;
  return { id, timing: refresh ? timing : before, arrivalGate, departureGate, updates };
}
