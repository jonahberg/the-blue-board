// Cancellations known in advance (Dec 2026 review). The index divides by the flights due so far, never
// fewer than 200; a cancellation that counted as soon as it was known (the morning, for an afternoon
// flight) was weighed against the morning's few flights due, and a calm morning read SIGNIFICANT. A
// row counts in the index, top and bottom, only once its scheduled departure has come on its own
// board's clock. The card's Canceled figure still counts every cancellation at once, as on the live
// site. Every board here is invented.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock(process.cwd() + '/api/_reg-sightings.ts', () => ({ awaitRegSightings: vi.fn(async () => new Map()) }));

import handler, { __resetIropsForTests, HUB_TZ } from '../api/irops.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { iropsScoreLabel } from '../src/lib/irops-score.js';

const H = 3600;
const SIZE = { ORD: 600, DEN: 600, IAH: 600, EWR: 600, SFO: 350, IAD: 350, LAX: 350, NRT: 40, GUM: 40 };
const US = ['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX'];
const THE_DAY = '2026-12-15';

const boardDate = (hub, startSec) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: HUB_TZ[hub], year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date((startSec + 12 * H) * 1000));

/**
 * One hub's departures board as built at `nowSec`: departures every few minutes from 06:00 local (to
 * 23:00, or 19:00 at Tokyo and Guam), a calm day (about 5 on the index), and, on THE_DAY, the flights
 * `canceled(hub, localMinute, i)` picks canceled and known from the start of the day.
 */
function board(hub, startSec, nowSec, canceled) {
  const n = SIZE[hub];
  const last = hub === 'NRT' || hub === 'GUM' ? 19 : 23;
  const theDay = boardDate(hub, startSec) === THE_DAY;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const localMin = 6 * 60 + Math.floor((i * (last - 6) * 60) / n);
    const sched = startSec + localMin * 60;
    const f = ((i * 7919) % 1000) / 1000;
    const late = f < 0.013 ? 90 : f < 0.026 ? 45 : 5; // about 5
    const base = {
      identification: { number: { default: `UA${i}` } },
      airport: { origin: { code: { iata: hub } }, destination: { code: { iata: 'XXX' } } },
    };
    const time = (real, est) => ({ scheduled: { departure: sched, arrival: sched + 3 * H }, real: { departure: real }, estimated: { departure: est } });
    if (theDay && canceled(hub, localMin, i)) rows.push({ ...base, status: { generic: { status: { text: 'canceled' } } }, time: time(null, null) });
    else if (sched + late * 60 > nowSec) rows.push({ ...base, status: { generic: { status: { text: 'scheduled' } } }, time: time(null, sched + late * 60) });
    else rows.push({ ...base, status: { generic: { status: { text: 'departed' } } }, time: time(sched + late * 60, null) });
  }
  return rows;
}

async function answerAt(iso, canceled) {
  vi.setSystemTime(new Date(iso));
  __resetIropsForTests();
  __resetRateLimitersForTests();
  const nowSec = Math.floor(Date.now() / 1000);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const p = new URL(String(url)).searchParams;
    const hub = p.get('hub');
    return { ok: true, json: async () => ({ flights: board(hub, Number(p.get('timestamp')), nowSec, canceled), meta: { generatedAt: nowSec - 600 } }) };
  });
  const res = {
    statusCode: 200, headers: {}, body: null,
    setHeader() {}, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; },
  };
  await handler({ method: 'GET', headers: {}, query: {} }, res);
  expect(res.statusCode).toBe(200);
  return res.body;
}

/** The live site's index: every row on every board underneath. */
const liveIndex = (a) =>
  parseFloat(((a.cancellations * 3 + a.delayed60 * 2 + Math.max(0, a.delayed30 - a.delayed60) + a.diversions * 2) / a.totalFlights * 100).toFixed(1));

/** US Eastern (UTC-5 on these dates) clock times on THE_DAY, in minutes. */
const et = (hhmm, dayOffset = 0) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 15 + dayOffset, 5) + (h * 60 + m) * 60_000).toISOString();
};
const halfHours = (from, to) => {
  const out = [];
  for (let m = from * 60; m <= to * 60; m += 30) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
};

// Newark and Dulles: one in ten of their 13:00–21:00 departures canceled, all known by the morning.
const EAST_AFTERNOON = (hub, localMin, i) => (hub === 'EWR' || hub === 'IAD') && localMin >= 13 * 60 && localMin < 21 * 60 && i % 10 === 0;

describe('cancellations known in advance count once their departure time has come', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('Newark and Dulles cancel a tenth of their afternoon by 05:00: the index stays normal all morning', async () => {
    const morning = [];
    for (const t of halfHours(5, 12)) {
      const a = await answerAt(et(t), EAST_AFTERNOON);
      morning.push([t, a.score, liveIndex(a)]);
      expect(iropsScoreLabel(a.score), `${t}: ${a.score}`).toBe('NORMAL OPERATIONS');
    }
    // Known since the morning, the cancellations are on the card's Canceled figure all along.
    const a = await answerAt(et('07:00'), EAST_AFTERNOON);
    expect(a.cancellations).toBeGreaterThanOrEqual(40);
    expect(morning).toHaveLength(15);
  });

  it('then counts each as it comes due, and ends the day where the live site does', async () => {
    const series = [];
    for (const t of ['12:00', '13:30', '15:30', '17:30', '19:30', '21:30']) {
      const a = await answerAt(et(t), EAST_AFTERNOON);
      series.push([t, a.score, liveIndex(a)]);
    }
    // [ET, the index, the live site's]: the index climbs as the afternoon's cancellations come due.
    expect(series).toEqual([
      ['12:00', 5.3, 5.4],
      ['13:30', 5.6, 5.7],
      ['15:30', 7.2, 6.1],
      ['17:30', 8.1, 6.4],
      ['19:30', 8.7, 6.9],
      ['21:30', 8.9, 7.4],
    ]);
    // 05:45 the next morning: every US board is its finished day, Tokyo's and Guam's every flight is due,
    // and nothing is left out, so the index is the whole-day formula exactly.
    const end = await answerAt(et('05:45', 1), EAST_AFTERNOON);
    expect(end.indexHubs).toHaveLength(9);
    expect(end.dueFlights).toBe(end.totalFlights);
    expect(end.score).toBe(liveIndex(end));
  });

  const SWEEP = [
    ['Newark alone, 15 afternoon flights', (hub, localMin, i) => hub === 'EWR' && localMin >= 13 * 60 && localMin < 21 * 60 && i % 19 === 0],
    ['every US hub, 1% of its flights from noon', (hub, localMin, i) => US.includes(hub) && localMin >= 12 * 60 && i % 100 === 0],
    ['every US hub, 2% of its flights from noon', (hub, localMin, i) => US.includes(hub) && localMin >= 12 * 60 && i % 50 === 0],
    ['every US hub, 8% of its flights from noon', (hub, localMin, i) => US.includes(hub) && localMin >= 12 * 60 && i % 25 < 2],
  ];
  for (const [name, canceled] of SWEEP) {
    it(`${name}, known by 05:00: normal from 05:00 to 12:00 ET, and the day ends where the live site does`, async () => {
      for (const t of halfHours(5, 12)) {
        const a = await answerAt(et(t), canceled);
        expect(iropsScoreLabel(a.score), `${t}: ${a.score}`).toBe('NORMAL OPERATIONS');
      }
      const end = await answerAt(et('05:45', 1), canceled);
      expect(end.dueFlights).toBe(end.totalFlights);
      expect(end.score).toBe(liveIndex(end));
    });
  }
});
