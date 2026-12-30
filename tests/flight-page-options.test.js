import { describe, expect, it } from 'vitest';
import { boardRowForLeg } from '../src/lib/flight-page-data.js';
import { laterDepartures, backupView, connectionNote } from '../src/lib/flight-page-options.js';
import { flightPageView } from '../src/lib/flight-page-view.js';
import { flightRecord } from '../src/lib/flight-record.js';
import { A, D, canceledCase, delayedCase, historyRows, likelyCanceledCase, payloadFor, ua929Aircraft, ua929Row } from './fixtures/flight-page-fixtures.js';

const now = D - 600;
const next = (ident, offset, row = ua929Row()) => {
  row.time.scheduled = { departure: D + offset, arrival: A + offset };
  row.identification.number.default = ident;
  return row;
};
const board = (flights, generatedAt = now - 180) => ({
  hub: 'ORD', dir: 'departures', data: { flights, meta: { generatedAt } },
});
const later = (flights) => laterDepartures([board(flights)], canceledCase().row, 'UA929', now);
describe('later nonstops from the same stored schedule', () => {
  it('offers the first three later departures in time order, each pinned to the local departure date', () => {
    const flights = [4,1,2,3].map(n => next('UA' + n, 3600 * n));
    const options = later([...flights, ...flights]);
    expect(options.map(x => x.ident)).toEqual(['UA1','UA2','UA3']);
    const data = { ...payloadFor(canceledCase().row), later: options };
    const backup = flightPageView(data, now).trip.backup;
    expect(backup.flights[0]).toEqual({ href: '/flight/UA1?from=ORD&to=LHR&date=2026-11-11', text: 'UA1 · 4:45 PM CST' });
    expect(backup.compare).toBe('/routes?from=ORD&to=LHR');
    expect(backup.note).toContain('seats and rebooking with United');
    expect(backupView(data, 'in-air', now)).toBeNull();
    expect(backupView(data, 'diverted', now)).toBeNull();
    const scheduled = laterDepartures([board(flights)], ua929Row(), 'UA929', now);
    expect(scheduled).toEqual(options);
    for (const state of ['scheduled', 'boarding']) {
      expect(backupView(data, state, now).flights).toEqual(backup.flights);
      expect(backupView({ ...data, later: [] }, state, now)).toBeNull();
    }
    expect(backupView({ ...data, asked: {from:'ORD',to:'LHR',date:'2026-11-12'} }, 'delayed', now)).toBeNull();
    expect(backupView(data, 'canceled', now + 3600).flights).toEqual([]);
  });
  it('excludes other routes and days, ambiguity, uncertain or canceled service and completed legs', () => {
    const other = next('UA1', 3600);
    other.airport.destination.code.iata = 'DEN';
    const departed = next('UA2', 600);
    departed.time.real.departure = now - 1;
    const hidden = [
      other, departed, next('UA3', 9 * 3600), next('UA4', -1), next('UA5', 900, likelyCanceledCase().row),
      next('UA6', 700, canceledCase().row), next('UA929', 600), next('UA526H', 600), next('UA9', 800), next('UA9', 900),
    ];
    expect(later(hidden)).toEqual([]);
    expect(laterDepartures([board([next('UA1', 3600)], now - 3600)], canceledCase().row, 'UA929', now)).toEqual([]);
    expect(laterDepartures([board([next('UA1', 3600)], now + 30)], canceledCase().row, 'UA929', now)).toEqual([]);
    expect(laterDepartures([board([next('UA1', 3600)])], canceledCase().row, 'UA929', D + 3700)).toEqual([]);
    const changed = ua929Row();
    changed.airport.destination.code.iata = 'DEN';
    expect(boardRowForLeg([board([changed])], {ident:'UA929',origin:'ORD',dest:'LHR',schedDepSec:D}, now)).toBeNull();
  });
});

describe('flight-specific context', () => {
  it('measures a possible connection change from the arrival estimate, never from departure slip or a runway time', () => {
    const data = payloadFor(delayedCase().row, { boardAt: now - 30 });
    expect(flightPageView(data, now).trip.connectionNote).toContain('40 minutes less time to connect at LHR');
    expect(flightPageView(data, now + 3600).trip.connectionNote).not.toContain('minutes less');
    for (const basis of ['runway', 'sighting', 'actual']) {
      const leg = { state: 'landed', arrEv: { actualTimeSec: A+60*20, schedTimeSec:A, basis } };
      expect(connectionNote(leg, 'LHR', A, A+60*30)).toBe('');
    }
  });
  it('shows only the matched preceding aircraft, with no gate claim for a touchdown', () => {
    const incoming = { flight_no:'UA930', origin:'LHR', dest:'ORD', last_seen:now/60, sched_dep:D/60 - 600, arr_at:D/60 - 5, arr_basis:'estimate' };
    const data = payloadFor(ua929Row(), { aircraft: ua929Aircraft, tail:{reg:'N686UA', rows:[incoming]} });
    const note = () => flightPageView(data, now).trip.inboundNote;
    expect(note()).toContain('due at ORD 5 minutes before your scheduled departure');
    incoming.last_seen -= 61;
    expect(note()).toBe('');
    incoming.last_seen = now/60;
    incoming.arr_basis = 'runway';
    expect(note()).toBe('');
    incoming.arr_basis = 'estimate';
    incoming.outcome = 'diverted';
    expect(note()).toBe('');
    incoming.outcome = 'operated';
    data.tail.reg = 'N900UA';
    expect(note()).toBe('');
    data.tail.reg = 'N686UA';
    data.tail.rows.push({ ...incoming, origin:'EWR', dest:'BUF', sched_dep:D/60-300 });
    expect(note()).toBe('');
  });
  it('ends on the previous hub day after UTC midnight and labels both years across New Year', () => {
    const rows = historyRows(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    const record = flightRecord('UA929', rows, '', Date.parse('2027-01-03T02:00:00Z') / 1000);
    expect(record.lead).toContain('3 of 3 recorded departures');
    expect(record.lead).toContain('Dec 3, 2026–Jan 1, 2027');
  });
  it('uses dated reliability and a rounded median only when supported on this route', () => {
    const rows = historyRows(['2026-12-20','2026-12-21','2026-12-22','2026-12-23','2026-12-24'], (_, i) => ['canceled','on-time','late','late','late'][i]);
    const record = flightRecord('UA929', rows, '2026-12-25');
    expect(record.description.length).toBeLessThanOrEqual(160);
    expect(record.lead).toContain('1 of 4 recorded departures left within 30 minutes of schedule (Nov 25–Dec 24, 2026)');
    expect(record.description).toContain('Median delay when late ≈ 45 min');
    expect(record.aircraft.href).toBe('/fleet/767-300er');
    const sparse = flightRecord('UA929', rows.slice(-2), '2026-12-25');
    expect(sparse.description).not.toContain('Median');
    const other = flightRecord('UA929', rows.map(r => ({...r,dest:'BUF'})), '2026-12-25');
    expect(other.aircraft).toBeNull();
  });
});
