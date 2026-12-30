// Schedule codes identify equipment, never an individual aircraft. Only send
// cabin counts, not the representative tail, Wi-Fi or entertainment system.
import { ICAO_TO_FLEET_TYPE } from './equipment-swaps.js';
import { categorizeFleetStatus } from './fleet-utils.js';
import { FLEET_TYPE_SLUGS } from './fleet-type-link.js';

export function fleetTypes(code, text = '') {
  const key = String(code || '').trim().toUpperCase();
  const name = String(text || code || '').trim().replace(/^(Boeing|Airbus) +/i, '').toUpperCase();
  const exact = Object.keys(FLEET_TYPE_SLUGS).find(t => t.toUpperCase() === name);
  const type = Object.hasOwn(ICAO_TO_FLEET_TYPE, key) ? ICAO_TO_FLEET_TYPE[key] : exact;
  if (!type) return [];
  const variants = type === '737-900' || type === '777-200' ? [type, type + 'ER'] : [type];
  return exact && variants.includes(exact) && exact.endsWith('ER') ? [exact] : variants;
}

export function cabinPreview(fleet, code, text) {
  const types = fleetTypes(code, text);
  if (!types.length) return null;
  const counts = new Map();
  for (const row of fleet) {
    if (!types.includes(row?.t) || categorizeFleetStatus(row.s) !== 'active' || !row.seats) continue;
    const seats = Object.values(row.seats);
    if (!seats.length || !seats.every(n => Number.isInteger(n) && n > 0) ||
        seats.reduce((sum, n) => sum + n, 0) !== row.tot) continue;
    const key = JSON.stringify(Object.entries(row.seats).sort());
    const entry = counts.get(key) || { seats: row.seats, total: row.tot, count: 0 };
    entry.count++;
    counts.set(key, entry);
  }
  const [first, second] = [...counts.values()].sort((a, b) => b.count - a.count);
  if (!first || first.count === second?.count) return { types };
  return { types, seats: first.seats, total: first.total };
}
