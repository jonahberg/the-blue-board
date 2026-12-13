// Previous-day boards (Dec 2026). /api/irops reads each hub's previous local day's board from its
// local midnight until its 6 AM rollover. Once another hub's board began more than 12 hours after
// such a board, the previous-day board is left out of the network index: the index divides by the
// flights due so far, and a finished day would otherwise outweigh a morning that has just begun.
// Every board here is invented.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock(process.cwd() + '/api/_reg-sightings.ts', () => ({ awaitRegSightings: vi.fn(async () => new Map()) }));

import handler, { __resetIropsForTests, computeMetrics, getHubBoardDay } from '../api/irops.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { IROPS_DIVISOR_FLOOR, IROPS_PREVIOUS_DAY_GAP_SEC, iropsHubsLeftOut, iropsScoreLabel } from '../src/lib/irops-score.js';

const H = 3600;
const HUBS = { EWR: 600, IAD: 350, ORD: 600, IAH: 600, DEN: 600, SFO: 350, LAX: 350, NRT: 40, GUM: 40 };
const WEST = new Set(['DEN', 'SFO', 'LAX']);
const EAST = new Set(['EWR', 'IAD']);

const daysAt = (iso, hubs = Object.keys(HUBS)) =>
  Object.fromEntries(hubs.map((hub) => [hub, getHubBoardDay(hub, new Date(iso))]));
const leftOutAt = (iso, hubs) => iropsHubsLeftOut(daysAt(iso, hubs), Date.parse(iso) / 1000);

describe('iropsHubsLeftOut: which boards the network index leaves out', () => {
  it('is 12 hours', () => {
    expect(IROPS_PREVIOUS_DAY_GAP_SEC).toBe(12 * H);
  });

  it('overnight in the US every hub stays in: Tokyo and Guam began their day less than 12 h after the US hubs began theirs', () => {
    expect(leftOutAt('2026-12-15T08:00:00Z')).toEqual([]); // 03:00 ET, 17:00 JST
    expect(leftOutAt('2026-07-15T08:00:00Z')).toEqual([]); // 04:00 EDT, 17:00 JST: Tokyo 11 h after Newark
  });

  it('from 06:00 ET the hubs still on the previous day are left out, each until its own 6 AM', () => {
    expect(leftOutAt('2026-12-15T11:30:00Z')).toEqual(['DEN', 'IAH', 'LAX', 'ORD', 'SFO']); // 06:30 ET
    expect(leftOutAt('2026-12-15T12:30:00Z')).toEqual(['DEN', 'LAX', 'SFO']); // 07:30 ET
    expect(leftOutAt('2026-12-15T13:30:00Z')).toEqual(['LAX', 'SFO']); // 08:30 ET
    // 09:00 ET: the US hubs are all on today's boards; Guam (00:00 ChST) has just begun its own
    // previous-day window, and Newark's day began 15 h after Guam's previous one.
    expect(leftOutAt('2026-12-15T14:00:00Z')).toEqual(['GUM']);
    expect(leftOutAt('2026-07-15T10:30:00Z')).toEqual(['DEN', 'IAH', 'LAX', 'ORD', 'SFO']); // 06:30 EDT
  });

  for (const [season, prevDayWindow, currentDay] of [
    // Tokyo 02:00 JST and Guam 03:00 ChST, US afternoon; then Tokyo 07:00 and Guam 08:00
    ['winter', '2026-12-14T17:00:00Z', '2026-12-14T22:00:00Z'],
    ['July', '2026-07-14T17:00:00Z', '2026-07-14T22:00:00Z'],
  ]) {
    it(`Tokyo and Guam (${season}): left out from their midnight to 6 AM, never while on their current day's board`, () => {
      expect(leftOutAt(prevDayWindow)).toEqual(['GUM', 'NRT']);
      expect(leftOutAt(currentDay)).toEqual([]);
    });
  }

  it('Tokyo and Guam on their current day never push a US hub out, and a hub on its current day is never left out', () => {
    for (const date of ['2026-12-15', '2026-07-15']) {
      for (let m = 0; m < 24 * 60; m += 15) {
        const iso = new Date(Date.parse(`${date}T00:00:00Z`) + m * 60_000).toISOString();
        const days = daysAt(iso);
        const out = iropsHubsLeftOut(days, Date.parse(iso) / 1000);
        // Never every hub: the board that began last is never left out.
        expect(out.length).toBeLessThan(Object.keys(HUBS).length);
        for (const hub of out) expect(days[hub].dayOffset).toBe(-1);
        // The US hubs are only ever left out by another US hub's new day.
        const usOnly = iropsHubsLeftOut(Object.fromEntries(Object.entries(days).filter(([h]) => !['NRT', 'GUM'].includes(h))), Date.parse(iso) / 1000);
        expect(out.filter((h) => !['NRT', 'GUM'].includes(h))).toEqual(usOnly);
      }
    }
  });

  it('a board whose day is over but that nothing began 12 h after stays in; unknown days are ignored', () => {
    const nowSec = 2_000_000_000;
    expect(iropsHubsLeftOut({ A: { startSec: nowSec - 30 * H, endSec: nowSec - 6 * H }, B: { startSec: nowSec - 20 * H, endSec: nowSec + 4 * H } }, nowSec)).toEqual([]);
    expect(iropsHubsLeftOut({ A: { startSec: nowSec - 30 * H, endSec: nowSec - 6 * H }, B: { startSec: nowSec - 6 * H, endSec: nowSec + 18 * H }, C: null }, nowSec)).toEqual(['A']);
    expect(iropsHubsLeftOut({}, nowSec)).toEqual([]);
  });
});

// ── Through computeMetrics ──
function row(hub, i, { sched, status = 'departed', realDep = null, estDep = null }) {
  return {
    identification: { number: { default: `UA${i}` } },
    airport: { origin: { code: { iata: hub } }, destination: { code: { iata: 'XXX' } } },
    status: { generic: { status: { text: status } } },
    time: { scheduled: { departure: sched, arrival: sched + 3 * H }, real: { departure: realDep }, estimated: { departure: estDep } },
  };
}

describe('computeMetrics with a previous-day board left out', () => {
  const now = 2_000_000_000;
  // A: a finished previous day (every flight an hour and a half late); B: a morning just begun.
  const days = { A: { dayOffset: -1, startSec: now - 30 * H, endSec: now - 6 * H }, B: { dayOffset: 0, startSec: now - 6 * H, endSec: now + 18 * H } };
  const boardA = () => Array.from({ length: 2000 }, (_, i) => row('A', i, { sched: now - 24 * H + i * 30, realDep: now - 24 * H + i * 30 + 90 * 60 }));

  it('keeps the left-out hub in hubMetrics and the all-board counts, and out of the score, the flights due and indexHubs', () => {
    const b = Array.from({ length: 400 }, (_, i) => {
      const sched = now - 2 * H + i * 60;
      return sched <= now - 300 ? row('B', i, { sched, realDep: sched + 120 }) : row('B', i, { sched, status: 'scheduled', estDep: sched });
    });
    const m = computeMetrics({ A: boardA(), B: b }, now, { A: now - 600, B: now - 600 }, days);
    expect(m.indexHubs).toEqual(['B']);
    expect(m.hubMetrics.A).toMatchObject({ total: 2000, delayed60: 2000, boardDayOffset: -1 });
    expect(m.totalFlights).toBe(2400);
    expect(m.delayed60).toBe(2000);
    expect(m.dueFlights).toBe(121);
    expect(m.score).toBe(0);
  });

  it('the floor stands on the included boards: never above their rows, still 200 when they hold more', () => {
    const late3of5 = (n) => Array.from({ length: n }, (_, i) => {
      const sched = i < 5 ? now - 2 * H + i * 60 : now + H + i * 60;
      return i < 5 ? row('B', i, { sched, realDep: sched + (i < 3 ? 90 : 0) * 60 }) : row('B', i, { sched, status: 'scheduled', estDep: sched });
    });
    // 100 rows included: the divisor is the 100, not the 200 the 2,100 rows on both boards would allow.
    const small = computeMetrics({ A: boardA(), B: late3of5(100) }, now, { A: now - 600, B: now - 600 }, days);
    expect(small.dueFlights).toBe(5);
    expect(small.score).toBe(6);
    // 1,000 rows included, five due: the floor of 200.
    const big = computeMetrics({ A: boardA(), B: late3of5(1000) }, now, { A: now - 600, B: now - 600 }, days);
    expect(IROPS_DIVISOR_FLOOR).toBe(200);
    expect(big.score).toBe(3);
  });

  it('with no board days (older callers) nothing is left out', () => {
    const m = computeMetrics({ A: boardA() }, now, { A: now - 600 });
    expect(m.indexHubs).toEqual(['A']);
    expect(m.score).toBe(200);
  });
});

// ── Through the real /api/irops handler, clock faked ──
// Each hub's departures run 06:00–23:00 local. `rate(hub, previousDay)` is roughly the board's
// whole-day index: one share canceled (x3), four an hour and a half late (x2), four 45 minutes late (x1).
function boardFor(hub, startSec, nowSec, rate) {
  const n = HUBS[hub];
  const u = rate / 100 / 15;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const sched = startSec + 6 * H + Math.floor((i * 17 * H) / n);
    const f = ((i * 7919) % 1000) / 1000;
    const canceled = f < u;
    const late = f < 5 * u ? 90 : f < 9 * u ? 45 : 5;
    if (sched + late * 60 > nowSec) rows.push(row(hub, i, { sched, status: 'scheduled', estDep: sched + late * 60 }));
    else if (canceled) rows.push(row(hub, i, { sched, status: 'canceled' }));
    else rows.push(row(hub, i, { sched, realDep: sched + late * 60 }));
  }
  return rows;
}

/** The /api/irops answer at `iso`, each hub's board built by `boards(hub, boardStartSec, nowSec, previousDay)`. */
async function answerAt(iso, boards) {
  vi.setSystemTime(new Date(iso));
  __resetIropsForTests();
  __resetRateLimitersForTests();
  const nowSec = Math.floor(Date.now() / 1000);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const p = new URL(String(url)).searchParams;
    const hub = p.get('hub');
    // The board the real 6 AM rule asked for: its own day's start.
    const startSec = Number(p.get('timestamp'));
    const previousDay = getHubBoardDay(hub, new Date(nowSec * 1000)).dayOffset === -1;
    return { ok: true, json: async () => ({ flights: boards(hub, startSec, nowSec, previousDay), meta: { generatedAt: nowSec - 600 } }) };
  });
  const res = {
    statusCode: 200, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await handler({ method: 'GET', headers: {}, query: {} }, res);
  expect(res.statusCode).toBe(200);
  return res.body;
}
const byRate = (rate) => (hub, startSec, nowSec, previousDay) => boardFor(hub, startSec, nowSec, rate(hub, previousDay));

/** The index as it was computed before Dec 2026: every row on every board underneath. */
const wholeDayIndex = (a) =>
  parseFloat(((a.cancellations * 3 + a.delayed60 * 2 + Math.max(0, a.delayed30 - a.delayed60) + a.diversions * 2) / a.totalFlights * 100).toFixed(1));

/** 15-minute steps, US Eastern (UTC-5 on this date). */
const etSteps = (from, to) => {
  const out = [];
  for (let m = from * 60; m <= to * 60; m += 15) out.push({ et: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, iso: new Date(Date.UTC(2026, 11, 15, 5) + m * 60_000).toISOString() });
  return out;
};

describe('/api/irops across a US morning', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('the answer still carries every field it carried before, with the same types, plus dueFlights and indexHubs', async () => {
    const a = await answerAt('2026-12-15T12:30:00Z', byRate(() => 5)); // 07:30 ET: DEN, SFO and LAX left out
    const before = {
      score: 'number', totalFlights: 'number', cancellations: 'number', delayed30: 'number', delayed60: 'number',
      diversions: 'number', worstDelays: 'object', hubMetrics: 'object', oldestHubAgeSec: 'number',
      hubsCurrent: 'number', hubsTotal: 'number', generatedAt: 'string', cached: 'boolean',
    };
    for (const [key, type] of Object.entries(before)) expect(typeof a[key], key).toBe(type);
    // Every hub keeps its own figures, left out of the index or not.
    expect(Object.keys(a.hubMetrics)).toEqual(['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX', 'NRT', 'GUM']);
    expect(a.hubMetrics.LAX).toMatchObject({ total: 350, boardDayOffset: -1 });
    expect(a.hubsTotal).toBe(9);
    expect(a.totalFlights).toBe(Object.values(HUBS).reduce((s, n) => s + n, 0));
    expect(a.indexHubs).toEqual(['ORD', 'IAH', 'EWR', 'IAD', 'NRT', 'GUM']);
    expect(typeof a.dueFlights).toBe('number');
  });

  it('the western hubs had a bad previous day, every hub is calm today: the index stays normal from 05:00 to 10:00 ET', async () => {
    const rate = (hub, previousDay) => (previousDay && WEST.has(hub) ? 35 : 5);
    const readings = [];
    for (const { et, iso } of etSteps(5, 10)) {
      const a = await answerAt(iso, byRate(rate));
      readings.push(`${et} ${a.score}`);
      expect(iropsScoreLabel(a.score), `${et}: ${a.score}`).toBe('NORMAL OPERATIONS');
    }
    expect(readings).toHaveLength(21);
  });

  it('a bad East Coast morning with calm previous-day boards in the west shows before the west rolls over at 09:00 ET', async () => {
    const rate = (hub, previousDay) => (!previousDay && EAST.has(hub) ? 60 : 5);
    let firstOff = null;
    for (const { et, iso } of etSteps(6, 9)) {
      const a = await answerAt(iso, byRate(rate));
      if (firstOff === null && iropsScoreLabel(a.score) !== 'NORMAL OPERATIONS') firstOff = et;
    }
    // The first eastern departures are at 06:00; a held flight counts once it is 30 minutes overdue,
    // and the divisor's floor of 200 holds the early readings down. As built before this change (the
    // west's finished calm days in the divisor) it waited for 09:00.
    expect(firstOff).toBe('07:45');
  });

  it('a day that turns bad from late morning: the index reaches each band hours before the whole-day formula', async () => {
    // Every hub calm, except departures scheduled from 11:00 local, which run at about 70.
    const boards = (hub, startSec, nowSec) => {
      const calm = boardFor(hub, startSec, nowSec, 5);
      const bad = boardFor(hub, startSec, nowSec, 70);
      return calm.map((fl, i) => (fl.time.scheduled.departure >= startSec + 11 * H ? bad[i] : fl));
    };
    const series = [];
    for (const { et, iso } of etSteps(10, 23).filter(({ et }) => ['10:00', '12:00', '14:00', '16:00', '18:00', '20:00', '23:00'].includes(et))) {
      const a = await answerAt(iso, boards);
      series.push([et, a.score, wholeDayIndex(a)]);
    }
    // [ET, the index, the whole-day formula the live site used]
    expect(series).toEqual([
      ['10:00', 7.3, 2.5],
      ['12:00', 8.4, 3.6],
      ['14:00', 17.1, 8],
      ['16:00', 28.3, 14.2],
      ['18:00', 35.9, 22.3],
      ['20:00', 40.8, 30.1],
      ['23:00', 46.5, 42.5],
    ]);
    // MINOR by 16:00 against 18:00, SIGNIFICANT by 20:00 against 23:00.
    expect(series.find(([, s]) => s >= 20)[0]).toBe('16:00');
    expect(series.find(([, , old]) => old >= 20)[0]).toBe('18:00');
    expect(series.find(([, s]) => s >= 40)[0]).toBe('20:00');
    expect(series.find(([, , old]) => old >= 40)[0]).toBe('23:00');
  });
});
