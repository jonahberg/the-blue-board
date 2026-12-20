import { describe, expect, it } from 'vitest';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { rankRecoveryOptions } from '../src/lib/recovery-options.js';
import fixture from './fixtures/schedule-board-rows.json';

// Real SFO → ORD row. Numbers below are elapsed minutes after the observation.
const source = fixture.UA2278_SFO_departures;
const nowMs = Math.floor(fixture.capturedAt / 60) * 60000;
const seconds = (min) => nowMs / 1000 + min * 60;
const iso = (min) => new Date(seconds(min) * 1000).toISOString();
function connection() {
  return {
    hub: 'SFO',
    inbound: { w: { flight: 'UA1' }, td: {
      origin: { iata: 'LAX' }, destination: { iata: 'SFO', terminal: '2' },
      arrival: { gate: { scheduled: iso(5), estimated: iso(15) } },
    } },
    outbound: { w: { flight: 'UA2' }, td: {
      origin: { iata: 'SFO' }, destination: { iata: 'ORD' },
      departure: { gate: { scheduled: iso(45) } },
    } },
  };
}
function row(number, dep, arr = dep + 230) {
  return {
    ...source, identification: { number: { default: 'UA' + number } },
    time: { scheduled: { departure: seconds(dep), arrival: seconds(arr) } },
  };
}
function board(rows, day = 0, extra = {}) {
  return { hub: 'SFO', dir: 'departures', rows, day, fetchedAt: nowMs,
    dayStartSec: getStartOfHubDay('SFO', day, new Date(nowMs)), ...extra };
}
const rank = (boards, conn = connection()) => rankRecoveryOptions({ conn, boards, nowMs });

describe('backup departures from an existing connection', () => {
  it('ranks enough time first, then earliest arrival, pinning the exact dated leg', () => {
    const result = rank({ today: board([source, row(3, 90, 345), row(4, 95, 330), row(5, 120, 395)]) });
    expect(result.options.map((o) => o.flight)).toEqual(['UA4', 'UA3', 'UA5']);
    expect(result.options[0]).toMatchObject({
      href: '/flight/UA4?from=SFO&to=ORD&date=2026-09-26',
      connectionMin: 80, walkMin: 5, marginMin: 15, day: 0, terminal: '2', gate: 'D5',
    });
    expect(rank([board([source])]).options[0]).toMatchObject({ flight: 'UA2278', estimated: true, marginMin: -18 });
  });

  it('keeps a canceled onward route, removes the original and collapses duplicates across midnight', () => {
    const conn = connection();
    conn.outbound.td.cancelled = true;
    const tomorrow = board([row(2, 180), row(8, 90)], 1);
    const today = board([row(2, 90), row(7, 90), row(7, 90), row(5, 181)]);
    const { options, coverage } = rank([tomorrow, today], conn);
    expect(options.map((o) => [o.flight, o.day])).toEqual([['UA7', 0], ['UA2', 1]]);
    expect(options[1].leg.date).toBe('2026-09-27');
    expect(coverage.days).toEqual([0, 1]);
  });

  it('excludes disputed, diverted, cancelled, unconfirmed, operated and synthetic rows', () => {
    const canceled = { ...row(4, 90), status: { text: 'Canceled' } };
    const rows = [
      canceled, row(4, 90), { ...row(5, 95), status: { generic: { status: { diverted: true } } } },
      { ...row(6, 100), status: { text: 'CanceledUncertain' } },
      { ...row(7, 105), status: { text: 'departed' } },
      { ...row(8, 110), _source: { liveFeedFallback: true } },
      { ...row(9, 115), identification: { number: { default: 'AA9' } } },
      { ...row(10, 120), airport: { ...source.airport, destination: { code: { iata: 'MDW' } } } },
    ];
    expect(rank([board(rows)]).options).toEqual([]);
    expect(rank([board(rows.reverse())]).options).toEqual([]);
  });

  it('does not count a delay as extra boarding time or promise an on-time arrival after a departure slip', () => {
    const tight = row(3, 48);
    tight.time.estimated = { departure: seconds(120) };
    const delayed = row(4, 90, 350);
    delayed.time.estimated = { departure: seconds(110) };
    const out = rank([board([row(5, 42), tight, delayed, row(6, 100, 355), row(7, 125, 90)])]);
    expect(out.options.map((o) => o.flight)).toEqual(['UA6', 'UA4']);
    expect(out.options[1]).toMatchObject({ depMs: seconds(110) * 1000, arrMs: seconds(370) * 1000, marginMin: 10 });
  });

  it('honors actual arrival and never credits time already spent at the hub', () => {
    const conn = connection();
    conn.inbound.td.arrival.gate.actual = iso(-12);
    expect(rank([board([row(3, 75)])], conn).options[0].connectionMin).toBe(75);
    conn.inbound.td.arrival.gate = {};
    expect(rank([board([row(3, 75)])], conn).options).toEqual([]);
    for (const flag of ['diverted', 'cancelled']) {
      const broken = connection();
      broken.inbound.td[flag] = true;
      expect(rank([board([source])], broken).reason).toMatch(/reroute/);
    }
  });

  it('never lets a missed or missing estimate create a new itinerary', () => {
    const conn = connection();
    conn.inbound.td.arrival.gate.estimated = iso(-1);
    expect(rank([board([source])], conn).options).toEqual([]);
    conn.inbound.td.arrival = { landing: { actual: iso(-1) }, gate: { scheduled: iso(10) } };
    expect(rank([board([source])], conn).options).toEqual([]);
    conn.inbound.td.arrival.gate.estimated = iso(15);
    conn.outbound.td.departure.gate.scheduled = null;
    expect(rank([board([source])], conn).options).toEqual([]);
  });

  it('reports limited coverage, respects the board generation clock, rejects expired or off-day boards', () => {
    const old = board([source], 0, { meta: { generatedAt: nowMs / 1000 - 21600 } });
    const fresh = board([source], 0, { partial: true, meta: { dataAge: 3900 } });
    const result = rank([fresh, { ...old, dir: 'arrivals' }, board([source], -1)]);
    expect(result.coverage).toEqual({ days: [0], stale: true, partial: true, asOfMs: nowMs - 3900000 });
    expect(result.options[0]).toMatchObject({ partial: true, stale: true });
    expect(rank([old]).coverage).toMatchObject({ stale: true, days: [] });
    expect(rank([old]).options).toEqual([]);
  });
});
