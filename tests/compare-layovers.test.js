import { describe, expect, it } from 'vitest';
import { compareLayovers, DOMESTIC_AIRPORTS, DOMESTIC_HUBS } from '../src/lib/compare-layovers.js';
import { addDays } from '../src/lib/flight-page.js';

const plans = [
  { hub: 'ORD', minutes: 90, departAt: '14:00' }, // 87 min target
  { hub: 'DEN', minutes: 95, departAt: '14:30' }, // 70 min target
];
const input = { from: 'BOS', to: 'SAN', plans };
const start = '2026-11-16';
const today = addDays(start, 28);
const timestamp = (day, time) => Date.parse(day + 'T' + time) / 60000;
function route(from, to, rows) {
  return {
    from, to, start, end: addDays(today, -1), today, asOf: Date.parse(today + 'T18:00Z'),
    rows: rows.map(r => ({ origin: from, dest: to, outcome: 'operated', ...r })),
  };
}
function arrival(local_date, delay, overrides = {}) {
  const sched_arr = timestamp(local_date, '16:00Z');
  return {
    flight_no: 'UA1', local_date, service_date: local_date,
    sched_arr, arr_at: sched_arr + delay, arr_basis: 'gate', ...overrides,
  };
}
function departure(local_date, time, flight_no, extras = {}) {
  return { flight_no, local_date, service_date: local_date, sched_dep: timestamp(local_date, time), ...extras };
}
const dates = Array.from({ length: 28 }, (_, i) => addDays(start, i));
function sample({ ord = 0, den = 40, ordBackup = true, days = dates } = {}) {
  const flights = (hub, delay) => route('BOS', hub, days.flatMap(day =>
    [arrival(day, delay), arrival(day, delay, { flight_no: 'UA2', arr_basis: 'actual' })]));
  const backups = hub => route(hub, 'SAN', days.flatMap(day => [
    departure(day, '20:00Z', 'UA33'),
    departure(day, '23:00Z', 'UA44', { outcome: hub === 'ORD' && !ordBackup ? 'canceled' : 'operated' }),
  ]));
  return [backups('DEN'), flights('ORD', ord), backups('ORD'), flights('DEN', den)];
}

describe('two domestic layovers', () => {
  it('validates airport coverage and inputs before fetching any route history', () => {
    expect(DOMESTIC_HUBS.slice().sort()).toEqual(['DEN', 'EWR', 'IAD', 'IAH', 'LAX', 'ORD', 'SFO']);
    for (const airport of ['ZZZ', 'NRT', 'GUM', 'YYZ', 'LHR']) {
      expect(DOMESTIC_AIRPORTS).not.toContain(airport);
      expect(compareLayovers({ ...input, from: airport }).error).toBeTruthy();
    }
    for (const invalid of [
      { hub: 'BOS' }, { hub: 'DEN' }, { hub: 'JFK' }, { hub: 'NRT' }, { hub: 'SAN' },
      { minutes: 480 }, { minutes: 0 }, { minutes: '90' }, { minutes: 10.5 },
      { departAt: '9:00' }, { departAt: '12:60' }, { departAt: '24:00' },
    ]) {
      expect(compareLayovers({ ...input, plans: [{ ...plans[0], ...invalid }, plans[1]] }).error).toBeTruthy();
    }
    expect(compareLayovers({ ...input, to: input.from }).error).toBeTruthy();
    expect(compareLayovers({ ...input, plans: [plans[1]] }).error).toBeTruthy();
    expect(compareLayovers({ ...input, from: ' bos ' })).toMatchObject({ error: null, recommendation: null });
  });

  it('tests the fixed target against measured arrivals across all times without rewarding early flights', () => {
    const flights = route('BOS', 'ORD', [
      arrival(dates[0], -10), arrival(dates[1], 3, { arr_basis: 'actual' }), arrival(dates[2], 4),
      arrival(dates[3], 0, { arr_basis: 'runway' }), arrival(dates[4], 0, { arr_basis: 'estimate' }),
      arrival(dates[5], 0, { outcome: 'unknown' }), arrival(dates[6], 0, { outcome: 'diverted' }),
      arrival(dates[7], 0, { dest: 'DEN' }), arrival(dates[8], 1000), arrival(dates[9], 0, { arr_at: null }),
      arrival(today, 0), arrival(addDays(start, -1), 0, { service_date: start }),
    ]);
    const comparison = compareLayovers(input, [flights]);
    expect(comparison.plans[0]).toMatchObject({
      hub: 'ORD', target: 87, margin: 3, measured: 3, arrivalDays: 3, kept: 2, pct: 67,
      medianBackups: null, noBackupDays: 0, backupDays: 0,
    });
    expect(comparison.plans[1]).toMatchObject({ measured: 0, pct: null });
    const short = { ...input, plans: [{ ...plans[0], minutes: 86 }, plans[1]] };
    expect(compareLayovers(short, [flights]).plans[0].kept).toBe(0);
    expect(comparison.recommendation).toBeNull();
  });

  it('uses hub-local schedules at the 90 min boundary, includes observed zero days and omits gaps', () => {
    const backup = departure(dates[0], '21:30Z', 'UA2'); // 15:30 Chicago
    const ord = route('ORD', 'SAN', [
      departure(dates[0], '21:29Z', 'UA1'), backup, { ...backup },
      departure(dates[1], '22:00Z', 'UA3', { outcome: 'canceled' }),
      departure(dates[1], '22:45Z', 'UA4', { outcome: 'diverted' }),
      departure(dates[1], '23:00Z', 'UA5', { outcome: 'unknown', status: 'canceleduncertain' }),
      departure(dates[1], '23:30Z', 'UA6', { outcome: 'canceled_unconfirmed' }),
      departure(dates[2], '20:00Z', 'UA1'),
      departure(dates[3], '22:30Z', 'UA1'), departure(dates[3], '23:30Z', 'UA2'),
      departure(today, '23:00Z', 'UA1'),
    ]);
    const den = route('DEN', 'SAN', [departure(dates[0], '22:59Z', 'UA9')]); // 15:59 Denver
    const summary = compareLayovers(input, [ord, den]);
    expect(summary.plans[0]).toMatchObject({ backupDays: 4, noBackupDays: 2, medianBackups: 0.5 });
    expect(summary.plans[1]).toMatchObject({ backupDays: 1, noBackupDays: 1, medianBackups: 0 });
  });

  it('counts 90 elapsed minutes even over the spring clock change and never borrows tomorrow', () => {
    const day = '2026-03-08';
    const ord = {
      ...route('ORD', 'SAN', [
        departure(day, '08:00Z', 'UA11'), // 03:00 CDT, only one hour after 01:00 CST
        departure(day, '08:30Z', 'UA12'),
      ]),
      start: '2026-03-01', end: '2026-03-28', today: '2026-03-29',
    };
    const compareAt = departAt => compareLayovers({
      ...input, plans: [{ ...plans[0], departAt }, plans[1]],
    }, [ord]).plans[0];
    expect(compareAt('01:00').medianBackups).toBe(1);
    expect(compareAt('23:00').medianBackups).toBe(0);
  });

  it('recommends a hub only on a sizable advantage with comparable evidence and no worse backup record', () => {
    expect(compareLayovers(input, sample())).toMatchObject({ recommendation: 'ORD' });
    expect(compareLayovers(input, sample({ ord: 15, den: 5 })).recommendation).toBe('DEN');
    for (const records of [
      sample({ den: 0 }), sample({ ordBackup: false }), sample({ days: dates.slice(0, 20) }),
      sample().slice(1), sample().map(p => p.to === 'DEN' ? { ...p, partial: true } : p),
    ]) expect(compareLayovers(input, records).recommendation).toBeNull();
    const differentTimes = { ...input, plans: [plans[0], { ...plans[1], departAt: '18:00' }] };
    expect(compareLayovers(differentTimes, sample()).recommendation).toBeNull();
  });
});
