// United Starlink Tracker's published upcoming schedules, already synchronized
// for the fleet dashboard. A plan can change. Never infer one from Wi-Fi odds.
import { normalizeFlightNum } from './reg-ledger.js';
import { fleetTypes } from './flight-cabin.js';

const MAX_AGE = (4 * 60 + 15) * 60; // one scheduled sync plus a short grace period
const key = (flight, from, to, dep) => [flight, from, to, dep].join('|');

export function indexAircraftPlans(snapshot) {
  const synced = Date.parse(snapshot?.syncedAt) / 1000;
  const byLeg = new Map();
  if (Number.isFinite(synced)) {
    for (const [tail, rows] of Object.entries(snapshot?.flightsByTail || {})) {
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        const flight = normalizeFlightNum(row?.flight_number);
        if (!flight || (row.airline && row.airline !== 'UA' && row.airline !== 'UAL') ||
            !Number.isSafeInteger(row.departure_ts)) continue;
        const id = key(flight, row.origin, row.destination, row.departure_ts);
        // A tail swap with both records still present stays unresolved.
        byLeg.set(id, byLeg.has(id) && byLeg.get(id) !== tail ? null : tail);
      }
    }
  }
  return { synced, byLeg };
}

export function aircraftPlan(index, fleet, { flight, from, to, dep, model, text, now }) {
  if (!index || !(index.synced <= now && now - index.synced <= MAX_AGE) ||
      !(dep > now && dep <= now + 48 * 3600) || !/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) return null;
  const reg = index.byLeg.get(key(normalizeFlightNum(flight), from, to, dep));
  if (!reg || typeof reg !== 'string' || !/^N[1-9][A-Z0-9]{1,4}$/.test(reg)) return null;
  const row = fleet.find(a => a.r === reg);
  if (!row || !fleetTypes(model, text).includes(row.t)) return null;
  return { reg, syncedAt: Math.floor(index.synced) };
}
