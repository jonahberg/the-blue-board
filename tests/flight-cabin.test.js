import { expect, it } from 'vitest';
import fleet from '../public/data/fleet.json';
import { aircraftFacts, boardRowForLeg, legRegistration } from '../src/lib/flight-page-data.js';
import { aircraftView } from '../src/lib/flight-page-view.js';
import { findUnitedAircraft } from '../src/lib/united-aircraft.js';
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

it('requires a unique United ship number and compatible model, and pins a known tail', () => {
  const types = ['737-800'];
  const row = findUnitedAircraft(fleet, '#3515', types);
  expect(row.r).toBe('N76515');
  expect(findUnitedAircraft(fleet, '3515', ['737 MAX 8'])).toBeNull();
  expect(findUnitedAircraft([row, row], '3515', types)).toBeNull();
  expect(findUnitedAircraft(fleet, 'UA3515', types)).toBeNull();
  const view = aircraftView(aircraftFacts(row.r, { fleet }), null, {});
  expect(view.seatMaps[0].href).toBe('/fleet/737-800?tail=N76515#seat-map');
  expect(view.lookupTypes).toEqual([]);
  expect(view.summary).not.toContain('Typical');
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
