// The disruption index divides by the flights due so far (Dec 2026), not by every row on today's
// boards. Dividing by the whole day put only the flights already due on top and the whole day
// underneath, so the index started each morning near zero and crept up all day whatever was
// happening. Every board here is invented.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const sightingsMock = vi.hoisted(() => ({ map: new Map() }));
vi.mock(process.cwd() + '/api/_reg-sightings.ts', () => ({
  awaitRegSightings: vi.fn(async () => sightingsMock.map),
}));

import handler, { __resetIropsForTests, computeMetrics } from '../api/irops.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { IROPS_DIVISOR_FLOOR, iropsScoreLabel } from '../src/lib/irops-score.js';

const H = 3600;
const DAY = 1_790_035_200; // a midnight, in the boards' own clock

/** A departure row in the shape /api/schedule serves. */
function row(hub, i, { sched, status = 'departed', realDep = null, estDep = null, schedArr = sched + 3 * H }) {
  return {
    identification: { number: { default: `UA${i}` } },
    airport: { origin: { code: { iata: hub } }, destination: { code: { iata: 'XXX' } } },
    status: { generic: { status: { text: status } } },
    time: {
      scheduled: { departure: sched, arrival: schedArr },
      real: { departure: realDep },
      estimated: { departure: estDep },
    },
  };
}

// Bad: one in twenty canceled, 30% an hour and a half late, 20% 45 minutes late, the rest 5 minutes.
const BAD = (i) => { const r = i % 20; return r === 0 ? { late: 90, canceled: true } : { late: r <= 6 ? 90 : r <= 10 ? 45 : 5 }; };
// Calm: 2% an hour and a half late, 8% 45 minutes late, the rest 5 minutes.
const CALM = (i) => { const r = i % 50; return { late: r === 0 ? 90 : r <= 4 ? 45 : 5 }; };

/**
 * `n` departures spread evenly from `first` to `last` (seconds after DAY), as a board built at `now`
 * would show them: a flight that has not left yet is still "scheduled" (held at the gate once past
 * its time), a canceled one reads canceled once it would have left.
 */
function board(hub, n, now, mix, { first = 6 * H, last = 23 * H } = {}) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const sched = DAY + first + Math.floor((i * (last - first)) / n);
    const { late, canceled } = mix(i);
    if (sched + late * 60 > now) rows.push(row(hub, i, { sched, status: 'scheduled' }));
    else if (canceled) rows.push(row(hub, i, { sched, status: 'canceled' }));
    else rows.push(row(hub, i, { sched, realDep: sched + late * 60 }));
  }
  return rows;
}

function network(now, mixForBigHubs, span) {
  const byHub = {};
  for (const h of ['ORD', 'DEN', 'IAH', 'EWR']) byHub[h] = board(h, 600, now, mixForBigHubs, span);
  for (const h of ['SFO', 'IAD', 'LAX']) byHub[h] = board(h, 350, now, CALM, span);
  for (const h of ['NRT', 'GUM']) byHub[h] = board(h, 40, now, CALM, span);
  return byHub;
}

const builtJustNow = (byHub, now) => Object.fromEntries(Object.keys(byHub).map((h) => [h, now - 600]));
const scheduledBy = (byHub, clock) =>
  Object.values(byHub).flat().filter((fl) => fl.time.scheduled.departure <= clock).length;
/** The score as it was computed before Dec 2026: every row on the boards underneath. */
const wholeDayScore = (m) =>
  parseFloat(((m.cancellations * 3 + m.delayed60 * 2 + Math.max(0, m.delayed30 - m.delayed60) + m.diversions * 2) / m.totalFlights * 100).toFixed(1));

const READINGS = [['09:00', 9], ['12:00', 12], ['18:00', 18], ['end of day', 26]];

describe('the disruption index divides by the flights due so far', () => {
  it('a bad day reads the same band at 09:00, noon, 18:00 and the end of the day, and it is not NORMAL', () => {
    const readings = READINGS.map(([, hour]) => {
      const now = DAY + hour * H;
      const byHub = network(now, BAD);
      return { byHub, now, m: computeMetrics(byHub, now, builtJustNow(byHub, now)) };
    });
    const labels = readings.map(({ m }) => iropsScoreLabel(m.score));
    expect(new Set(labels).size).toBe(1);
    expect(labels[0]).not.toBe('NORMAL OPERATIONS');
    for (const { byHub, now, m } of readings) expect(m.dueFlights).toBe(scheduledBy(byHub, now));
  });

  it('a calm day reads NORMAL at each of those times, and at 06:00 with only 3% of its flights due', () => {
    const span = { first: 5.5 * H, last: 23 * H };
    for (const hour of [6, ...READINGS.map(([, h]) => h)]) {
      const now = DAY + hour * H;
      const byHub = network(now, CALM, span);
      const m = computeMetrics(byHub, now, builtJustNow(byHub, now));
      expect(m.dueFlights).toBe(scheduledBy(byHub, now));
      if (hour === 6) expect(m.dueFlights / m.totalFlights).toBeLessThan(0.035);
      expect(iropsScoreLabel(m.score)).toBe('NORMAL OPERATIONS');
    }
  });

  it('three late flights among the first five due do not move the label off NORMAL (the floor)', () => {
    const now = DAY + 6 * H + 95 * 60;
    const rows = [];
    for (let i = 0; i < 5; i++) {
      const sched = DAY + 6 * H + i * 60;
      rows.push(row('ORD', i, { sched, realDep: sched + (i < 3 ? 90 : 0) * 60 }));
    }
    for (let i = 5; i < 1000; i++) {
      const sched = now + 600 + i * 50;
      rows.push(row('ORD', i, { sched, status: 'scheduled', estDep: sched }));
    }
    const m = computeMetrics({ ORD: rows }, now, { ORD: now - 300 });
    expect(m.delayed60).toBe(3);
    // Three flights an hour late, 2 points each, per 100 of the floor's 200 flights.
    expect(m.score).toBe(3);
    expect(iropsScoreLabel(m.score)).toBe('NORMAL OPERATIONS');
    expect(IROPS_DIVISOR_FLOOR).toBe(200);
    expect(m.dueFlights).toBe(5);
  });

  it('a flight canceled six hours before its time counts in neither the top nor the bottom until its time comes', () => {
    // Nothing counts before its scheduled time (Dec 2026 review): a cancellation known in the morning
    // for the afternoon would otherwise be weighed against the morning's few flights due.
    const now = DAY + 12 * H;
    const rows = [];
    for (let i = 0; i < 250; i++) {
      const sched = now - 6 * H + i * 60;
      rows.push(row('EWR', i, { sched, realDep: sched + 120 }));
    }
    for (let i = 250; i < 400; i++) {
      const sched = now + H + i * 60;
      rows.push(row('EWR', i, { sched, status: 'scheduled', estDep: sched }));
    }
    rows.push(row('EWR', 999, { sched: now + 6 * H, status: 'canceled' }));
    const m = computeMetrics({ EWR: rows }, now, { EWR: now - 300 });
    // The card's Canceled figure counts it at once, as on the live site.
    expect(m.cancellations).toBe(1);
    expect(m.totalFlights).toBe(401);
    expect(m.score).toBe(0);
    expect(m.dueFlights).toBe(250);
    // Once its time has come it counts in both (the later board: every other flight has left on time).
    const later = now + 8 * H;
    const laterRows = rows.map((r) => (r.status.generic.status.text === 'scheduled'
      ? row('EWR', 0, { sched: r.time.scheduled.departure, realDep: r.time.scheduled.departure + 120 })
      : r));
    const at = computeMetrics({ EWR: laterRows }, later, { EWR: later - 300 });
    expect(at.dueFlights).toBe(401);
    expect(at.score).toBe(parseFloat(((3 / 401) * 100).toFixed(1)));
  });

  it('a delay stamped on a flight not yet due counts in neither until its time (the all-board count keeps it)', () => {
    // /api/schedule sets a real departure only on a flight that has left, so this row cannot come
    // from it; a feed that did send one would still not score before the flight's time.
    const now = DAY + 12 * H;
    const rows = [];
    for (let i = 0; i < 250; i++) {
      const sched = now - 6 * H + i * 60;
      rows.push(row('IAH', i, { sched, realDep: sched + 120 }));
    }
    rows.push(row('IAH', 998, { sched: now + 1800, status: 'scheduled', realDep: now + 1800 + 2 * H }));
    const m = computeMetrics({ IAH: rows }, now, { IAH: now - 300 });
    expect(m.delayed60).toBe(1);
    expect(m.dueFlights).toBe(250);
    expect(m.score).toBe(0);
  });

  it('a diverted flight counts once its time has come, like every other row', () => {
    const now = DAY + 12 * H;
    const rows = Array.from({ length: 300 }, (_, i) => row('DEN', i, { sched: now - 6 * H + i * 60, realDep: now - 6 * H + i * 60 + 120 }));
    rows.push(row('DEN', 997, { sched: now - H, status: 'diverted', realDep: now - H + 600 }));
    // Left 35 minutes early and diverted before its scheduled time: not counted until that time.
    rows.push(row('DEN', 996, { sched: now + 20 * 60, status: 'diverted', realDep: now - 15 * 60 }));
    const m = computeMetrics({ DEN: rows }, now, { DEN: now - 300 });
    expect(m.diversions).toBe(2);
    expect(m.dueFlights).toBe(301);
    expect(m.score).toBe(parseFloat(((2 / 301) * 100).toFixed(1)));
  });

  it("is measured on each board's own clock, and a row with no scheduled time counts as due", () => {
    const now = DAY + 15 * H;
    const built = now - 3 * H; // the clock this board can speak for is built + 30 min
    const rows = [];
    for (let i = 0; i < 300; i++) {
      const sched = built - 6 * H + i * 60;
      rows.push(row('LAX', i, { sched, realDep: sched + 120 }));
    }
    for (let i = 300; i < 360; i++) {
      const sched = built + 40 * 60 + (i - 300) * 60; // after the board's clock, before the wall clock
      rows.push(row('LAX', i, { sched, status: 'scheduled', estDep: sched }));
    }
    for (let i = 360; i < 560; i++) {
      const sched = now + (i - 359) * 60;
      rows.push(row('LAX', i, { sched, status: 'scheduled', estDep: sched }));
    }
    const untimed = row('LAX', 999, { sched: null, schedArr: null, status: 'scheduled' });
    const m = computeMetrics({ LAX: [...rows, untimed] }, now, { LAX: built });
    expect(m.totalFlights).toBe(561);
    expect(m.dueFlights).toBe(301);
  });

  it('at the end of the day the score is what the whole-day formula gives, to one decimal', () => {
    for (const mix of [BAD, CALM]) {
      const now = DAY + 26 * H;
      const byHub = network(now, mix);
      const m = computeMetrics(byHub, now, builtJustNow(byHub, now));
      expect(m.dueFlights).toBe(m.totalFlights);
      expect(m.score).toBe(wholeDayScore(m));
    }
  });

  it('keeps totalFlights as every row on the boards and adds dueFlights beside it', () => {
    const now = DAY + 9 * H;
    const byHub = network(now, BAD);
    const m = computeMetrics(byHub, now, builtJustNow(byHub, now));
    expect(m.totalFlights).toBe(Object.values(byHub).flat().length);
    expect(m.dueFlights).toBeLessThan(m.totalFlights);
    expect(computeMetrics({})).toMatchObject({ score: 0, totalFlights: 0, dueFlights: 0 });
  });
});

describe('/api/irops answer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    __resetRateLimitersForTests();
    __resetIropsForTests();
    // 18:00 ET: every hub on its current day's board, so none is left out of the index.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T23:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('carries totalFlights (every row) and dueFlights', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const hub = new URL(String(url)).searchParams.get('hub');
      const flights = [
        row(hub, 1, { sched: nowSec - 2 * H, realDep: nowSec - 2 * H + 120 }),
        row(hub, 2, { sched: nowSec + 2 * H, status: 'scheduled', estDep: nowSec + 2 * H }),
      ];
      return { ok: true, json: async () => ({ flights, meta: { generatedAt: nowSec - 60 } }) };
    });
    const res = {
      statusCode: 200, headers: {}, body: null,
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    await handler({ method: 'GET', headers: {}, query: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.totalFlights).toBe(18);
    expect(res.body.dueFlights).toBe(9);
    expect(res.body.indexHubs).toEqual(['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX', 'NRT', 'GUM']);
  });
});
