import { parseFlightIdent } from './flight-page.js';
import { track } from './track.js';

// Numbered flights only. The bounded set is private to this dashboard mount.
// Count the start of each band so a missing unload beacon cannot lose a visit.
export function createFlightDepth(send = track) {
  return depth('flight_depth', value => parseFlightIdent(value)?.ident, send);
}

// A flight number may be reused across different aircraft and multiple legs.
// Keep the two sets separate and discard them when the dashboard unmounts.
export function createAircraftDepth(send = track) {
  return depth('aircraft_depth', value => {
    const reg = value.toUpperCase().replace(/[-\s]/g, '');
    return /^N[1-9][A-Z0-9]{0,4}$/.test(reg) ? reg : undefined;
  }, send);
}

function depth(event: 'flight_depth' | 'aircraft_depth', key: (value: string) => string | undefined, send: typeof track) {
  const numbers = new Set<string>();
  const bands = new Map([[1, '1'], [2, '2_5'], [6, '6_10'], [11, '11_25'], [26, '26_plus']]);
  return (value: string | null) => {
    if (!value || numbers.size >= 26) return;
    const flight = key(value);
    if (!flight || numbers.has(flight)) return;
    numbers.add(flight);
    const band = bands.get(numbers.size);
    if (band) send(event, { band });
  };
}

export const VISIT_DAYS_KEY = 'bb_activity_days';
const DAY = 86_400_000;
const MASK = (1 << 30) - 1;

// One bit per UTC day, including today. No per-visitor token, precise timestamps,
// navigation history or last-flight information. Skip blocked storage entirely.
export function recordVisitDay(storage: Storage | null, now: number, send = track) {
  if (!storage) return;
  try {
    const today = Math.floor(now / DAY);
    const [day, previous] = (storage.getItem(VISIT_DAYS_KEY) || '').split(':').map(Number);
    const age = today - day;
    const valid = Number.isInteger(day) && Number.isInteger(previous) && previous > 0 &&
      previous <= MASK && (previous & 1) && age >= 0 && age < 30;
    if (valid && age === 0) return;
    const mask = valid ? ((previous << age) & MASK) | 1 : 1;
    storage.setItem(VISIT_DAYS_KEY, today + ':' + mask);
    let count = 0;
    for (let bits = mask; bits; bits &= bits - 1) count++;
    const days = count === 1 ? '1' : count <= 3 ? '2_3' : count <= 7 ? '4_7' : count <= 14 ? '8_14' : '15_30';
    send('visit_frequency', { days });
  } catch {
    // A failed write must not turn a returning browser into a string of first visits.
  }
}
