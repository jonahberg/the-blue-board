import { describe, expect, it } from 'vitest';
import { compareDepartures } from '../src/lib/route-comparison.js';

const minute = 60_000;
const nowMs = Date.parse('2026-12-20T14:00:00Z'); // 6 am in San Francisco
const now = nowMs / minute;
const day = 24 * 60;

function flight(number, hour = 8, offset = 0, extra = {}) {
  const dep = now + offset * day + (hour - 6) * 60;
  return {
    flight_no: 'UA' + number, origin: 'SFO', dest: 'ORD', service_date: new Date((dep - 480) * minute).toISOString().slice(0, 10),
    sched_dep: dep, sched_arr: dep + 240, aircraft_code: 'A21N', outcome: 'unknown', final: false,
    last_seen: offset < 0 ? dep + 255 : now - 10, ...extra,
  };
}
function past(number, offset, depDelay = 0, arrDelay = 0, extra = {}) {
  const row = flight(number, 8, offset);
  return { ...row, outcome: 'operated', dep_basis: 'gate', dep_at: row.sched_dep + depDelay,
    arr_basis: 'actual', arr_at: row.sched_arr + arrDelay, final: true, ...extra };
}
const compare = (rows, options = {}, route = {}) => compareDepartures({
  from: 'SFO', to: 'ORD', today: '2026-12-20', asOf: nowMs, rows, ...route,
}, { nowMs, ...options });

describe('before-booking route comparison', () => {
  it('uses 28 complete origin-local dates, true departure evidence, and separate cancellation counts', () => {
    const earliest = past(1, -28, 30, 0, { dep_basis: 'runway', final: false });
    const result = compare([
      earliest, earliest, past(1, -1, 31, 0, { dep_basis: 'actual' }),
      past(1, -2, 10, 0, { dep_basis: 'estimate' }),
      flight(1, 8, -3, { outcome: 'canceled' }), past(1, -4, 0, 0, { outcome: 'diverted' }),
      past(1, -29), past(1, -5, 0, 0, { dest: 'MDW' }), past(2, 0), flight(1),
    ]);
    expect(result).toMatchObject({ start: '2026-11-22', end: '2026-12-19', today: '2026-12-20', tomorrow: '2026-12-21' });
    expect(result.options[0].stats).toMatchObject({
      observed: 5, onTime: 1, late: 1, runway: 1, diverted: 1, canceled: 1, unknown: 1, timed: 2, thin: true, onTimePct: null,
    });
    expect(result.windows).toEqual([{ label: 'Before 9 am', stats: result.stats }]);
  });

  it('counts every flight in its local time window, but compares a flight number only against itself', () => {
    const rows = [8, 9, 12, 16, 20].map((hour, i) => flight(i + 1, hour, -1));
    const result = compare([...rows, past(9, -3), flight(1)]);
    expect(result.windows.map(({ stats }) => stats.observed)).toEqual([2, 1, 1, 1, 1]);
    expect(result.options[0].stats.observed).toBe(1);
    expect(result.stats.observed).toBe(6);
  });

  it('uses the scheduled departure day on a non-hub red-eye and keeps epoch minutes out of the UI', () => {
    const row = flight(42, 23, 0, { origin: 'SEA', service_date: '2026-12-21', local_date: '2026-12-20' });
    const route = { from: 'SEA' };
    expect(compare([row], { day: 0 }, route).options).toMatchObject([{
      flight: 'UA42', date: '2026-12-20', day: 0, aircraft: 'A21N', window: '8 pm or later',
      href: '/flight/UA42?from=SEA&to=ORD&date=2026-12-20',
      depMs: row.sched_dep * minute, arrMs: row.sched_arr * minute, asOfMs: (now - 10) * minute,
    }]);
    expect(compare([row], { day: 1 }, route).options).toHaveLength(0);
  });

  it('skips expired or disputed schedules, real movement, implausible times and departures too soon to use', () => {
    const excluded = [
      { outcome: 'canceled' }, { status: 'CanceledUncertain' }, { outcome: 'diverted' }, { final: true },
      { status: 'Departed' }, { airborne_at: now }, { dep_basis: 'runway', dep_at: now },
      { last_seen: now - 361 }, { last_seen: now + 30 }, { last_seen: null }, { sched_dep: now + 29 },
      { sched_arr: now + 150 }, { dep_basis: 'estimate', dep_at: now - 1 },
      { flight_no: 'AA123' }, { origin: 'OAK' }, { sched_arr: null },
    ].map((extra, i) => flight(i + 1, 8, 0, extra));
    excluded.push(flight(99), flight(99, 8, 0, { outcome: 'canceled' }), flight(100, 8, 2));
    const result = compare(excluded);
    expect(result.options).toEqual([]);
    expect(result.reason).toMatch(/upcoming/);
    expect(compare([flight(1)], {}, { asOf: nowMs - 7 * 3600000 }).options).toEqual([]);
    const tomorrow = [flight(2, 8, 1, { last_seen: now - 700 }), flight(3, 8, 1, { last_seen: now - 721 })];
    expect(compare(tomorrow).options.map((o) => o.flight)).toEqual(['UA2']);
  });

  it('breaks reliability ties by earlier arrival even when a slower flight has more backups', () => {
    const slower = flight(1, 8);
    slower.sched_arr += 45;
    const rows = [slower, flight(2, 8.5), flight(3, 9.5)];
    const sparse = compare(rows);
    expect(sparse.options.map(o => o.flight)).toEqual(['UA2', 'UA1', 'UA3']);
    expect(sparse.recommendation).toContain('scheduled arrival');
    for (let i = 1; i <= 7; i++) rows.push(past(1, -i), past(2, -i));
    const tied = compare(rows);
    expect(tied.options.map(o => o.flight)).toEqual(['UA2', 'UA1', 'UA3']);
    expect(tied.options[0]).not.toHaveProperty('laterCount');
    expect(tied.recommendation).not.toMatch(/backup|later flight/i);
  });

  it('uses the hub walk and excludes runway arrivals, estimates and diversions from the layover replay', () => {
    const rows = [
      flight(1), past(1, -1, 0, 13), past(1, -2, 0, 14, { arr_basis: 'gate' }),
      past(1, -3, 0, 2, { arr_basis: 'runway' }), past(1, -4, 0, 2, { arr_basis: 'estimate' }),
      past(1, -5, 0, 2, { outcome: 'diverted' }),
    ];
    const result = compare(rows, { connectionMin: 100, onward: 'domestic' });
    expect(result.options[0].connection).toEqual({ targetMin: 87, marginMin: 13, met: 1, total: 2, thin: true });
    expect(compare(rows, { connectionMin: 100, onward: 'international' }).targetMin).toBe(132);
    expect(compare(rows, { connectionMin: 100 }).targetMin).toBe(132);
    expect(compare(rows).options[0].connection).toBeNull();
    expect(compare([], { connectionMin: 100 }, { to: 'SEA' }).targetMin).toBeNull();
  });

  it('uses domestic guidance for Las Vegas and Colorado Springs without banking early arrivals', () => {
    for (const [from, to, targetMin] of [['LAS', 'SFO', 72], ['COS', 'DEN', 70]]) {
      const route = { from, to };
      const rows = [flight(1), past(1, -1, 0, -15)].map(row => ({ ...row, origin: from, dest: to }));
      const replay = connectionMin => compare(rows, { connectionMin, onward: 'domestic' }, route).options[0].connection;
      expect(replay(targetMin)).toMatchObject({ targetMin, total: 1, met: 1 });
      expect(replay(targetMin - 10)).toMatchObject({ marginMin: -10, total: 1, met: 0 });
    }
  });

  it('changes the ranking when the layover matters and keeps canceled flights out of the on-time denominator', () => {
    const rows = [flight(1), flight(2, 9), flight(3, 7), flight(1, 8, -10, { outcome: 'canceled' }),
      flight(1, 8, -11, { outcome: 'canceled' })];
    for (let i = 1; i <= 7; i++) {
      rows.push(past(1, -i), past(2, -i, i === 1 ? 31 : 0, i <= 4 ? 30 : 0));
      if (i <= 6) rows.push(past(3, -i));
    }
    const normal = compare(rows);
    expect(normal.options.map(({ flight }) => flight)).toEqual(['UA2', 'UA1', 'UA3']);
    expect(normal.options.map(({ stats }) => stats.onTimePct)).toEqual([86, 100, null]);
    const replay = compare(rows, { connectionMin: 100, onward: 'domestic' });
    expect(replay.options[0].flight).toBe('UA1');
    expect(replay.options[0].evidence).toContain('7 of 7');
    expect(compare(rows, { sort: 'arrival' }).options[0].flight).toBe('UA3');
    expect(compare(rows.reverse()).options).toEqual(normal.options);
  });
});
