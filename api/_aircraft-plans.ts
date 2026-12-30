// One indexed read per warm instance, shared across all flight numbers.
// Keep schedule hints separate from real sightings and notification inputs.
import { createRequire } from 'node:module';
import { indexAircraftPlans } from '../src/lib/united-aircraft.js';
import { getSupabaseAdmin } from './_schedule-snapshots.js';

const EMPTY = { aircraft: null, plans: indexAircraftPlans(null) };
let memo: { until: number; promise: Promise<Awaited<ReturnType<typeof readPlans>>> } | null = null;
let fleet: any[] | undefined;
export function resetPlansForTests() { memo = null; }

export function loadFleet(): any[] {
  if (fleet) return fleet;
  try {
    const requireJson = createRequire(import.meta.url);
    const data = requireJson('../public/data/fleet.json');
    return fleet = Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

async function readPlans() {
  try {
    const db = await getSupabaseAdmin();
    if (!db) return EMPTY;
    const { data, error } = await db.from('starlink_snapshot')
      .select('aircraft:payload->aircraft,flightsByTail:payload->flightsByTail,syncedAt:payload->>syncedAt')
      .eq('key', 'current').limit(1);
    const row = !error && data?.[0];
    if (!Array.isArray(row?.aircraft) || !row.aircraft.length) return EMPTY;
    return { aircraft: row.aircraft, plans: indexAircraftPlans(row) };
  } catch {
    return EMPTY;
  }
}

export function flightRoster(now: number) {
  if (!memo || memo.until <= now) {
    // Avoid a slow optional read holding up flight status.
    const promise = new Promise<Awaited<ReturnType<typeof readPlans>>>(resolve => {
      const timer = setTimeout(() => resolve(EMPTY), 1500);
      void readPlans().then(result => { clearTimeout(timer); resolve(result); });
    });
    memo = { until: now + 15 * 60000, promise };
  }
  return memo.promise;
}
