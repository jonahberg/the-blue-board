import { expect, it } from 'vitest';
import fleet from '../public/data/fleet.json';
import { aircraftFacts, boardRowForLeg, legRegistration } from '../src/lib/flight-page-data.js';
import { aircraftView } from '../src/lib/flight-page-view.js';
import { aircraftPlan, indexAircraftPlans } from '../src/lib/united-aircraft.js';
import { D, ua929Row } from './fixtures/flight-page-fixtures.js';

it('offers a typical cabin without assigning a tail or promising its amenities', () => {
  const facts = aircraftFacts('', { fleet, modelCode: 'B738' });
  expect(facts).toMatchObject({ seats: null, wifi: null, reg: null, typeCode: null, ife: null });
  const view = aircraftView(facts, null, {});
  expect(view.summary).toContain('Boeing 737-800 · Typical layout');
  expect(view.cabinLine).toMatch(/First.*Economy Plus.*Economy/);
  expect(view.seatMaps.map(link => link.href)).toEqual(['/fleet/737-800#seat-map']);
  expect(aircraftFacts('', { fleet, modelCode: 'B739' }).preview.types).toEqual(['737-900', '737-900ER']);
  expect(aircraftFacts('', { fleet, modelCode: 'B772' }).preview.types).toEqual(['777-200', '777-200ER']);
  expect(aircraftFacts('', { fleet, modelCode: 'E75L', operator: 'SKW' }).preview).toBeUndefined();
  expect(aircraftFacts('', { fleet, modelText: 'Boeing 737' }).preview).toBeUndefined();
});

it('leaves out counts for a tie, ignoring stored and inconsistent records', () => {
  const a = { t: '737-800', seats: { F: 16, Y: 150 }, tot: 166 };
  const b = { ...a, seats: { F: 12, Y: 154 } };
  const rows = [a, b, { ...a, s: 'Stored' }, { ...b, tot: 999 }];
  expect(aircraftFacts('', { fleet: rows, modelCode: 'B738' }).preview).toEqual({ types: ['737-800'] });
});

it('uses a unique planned tail for this exact flight, route, time and compatible equipment only', () => {
  const leg = { flight_number: 'UAL2462', airline: 'UA', origin: 'RSW', destination: 'ORD', departure_ts: D };
  const lookup = { flight: 'UA2462', from: 'RSW', to: 'ORD', dep: D, model: 'B738', now: D - 600 };
  const make = (extra = {}, age = 1800) => indexAircraftPlans({
    syncedAt: new Date((lookup.now - age) * 1000).toISOString(),
    flightsByTail: { N76515: [leg], N28478: [{ ...leg, departure_ts: D + 86400 }], ...extra },
  });
  const plan = aircraftPlan(make(), fleet, lookup);
  expect(plan.reg).toBe('N76515');
  for (const change of [{ from:'TPA' }, { to:'DEN' }, { flight:'UA246' }, { dep:D+60 }, { model:'B39M' }, { now:D }]) {
    expect(aircraftPlan(make(), fleet, { ...lookup, ...change })).toBeNull();
  }
  for (const index of [make({ N28478:[leg] }), make({}, 5 * 3600), make({}, -1), indexAircraftPlans(null)]) {
    expect(aircraftPlan(index, fleet, lookup)).toBeNull();
  }
  const view = aircraftView({ ...aircraftFacts(plan.reg, { fleet }), plannedAt: plan.syncedAt }, null, {});
  expect(view.seatMaps[0].href).toBe('/fleet/737-800?tail=N76515#seat-map');
  expect(view.summary).toContain('Planned aircraft');
  expect(view.note).toContain('United Starlink Tracker');
});

it('takes swaps from either board without reviving an incompatible archive assignment', () => {
  const dep = ua929Row();
  dep.aircraft.registration = 'N686UA';
  const arr = ua929Row();
  arr.aircraft = { model: { code: 'B738' }, registration: 'N76515' };
  const merge = () => boardRowForLeg([
    { dir: 'departures', hub: 'ORD', data: { flights: [dep], meta: { generatedAt: D - 200 } } },
    { dir: 'arrivals', hub: 'LHR', data: { flights: [arr], meta: { generatedAt: D - 100 } } },
  ], { ident: 'UA929', origin: 'ORD', dest: 'LHR', schedDepSec: D }, D).row;
  expect(merge().aircraft).toEqual(arr.aircraft);
  arr.aircraft.registration = '';
  expect(legRegistration(merge(), { aircraft_code: 'B763', registration: 'N686UA' })).toBe('');
  expect(dep.aircraft.registration).toBe('N686UA');
});
