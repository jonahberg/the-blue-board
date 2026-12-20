import { describe, expect, it } from 'vitest';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { rankConnectingOptions, rankRecoveryOptions } from '../src/lib/recovery-options.js';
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

// At the fixture time it's Saturday evening in San Francisco and Denver. The
// flight to Denver leaves on Saturday and connects after midnight on Sunday.
function leg(number, from, to, dep, arr, fromTerminal = '2', toTerminal = 'B') {
  return { ...row(number, dep, arr), airport: {
    origin: { code: { iata: from }, info: { gate: 'D5', terminal: fromTerminal } },
    destination: { code: { iata: to }, info: { terminal: toTerminal } },
  } };
}
function onward(hub, rows, extra = {}) {
  return board(rows, 1, { hub, dayStartSec: getStartOfHubDay(hub, 1, new Date(nowMs)), ...extra });
}
const toDenver = () => leg(3, 'SFO', 'DEN', 90, 230);
const toChicago = () => leg(4, 'DEN', 'ORD', 300, 450, 'A');
function via(rows, onwardBoards, overrides) {
  return rankConnectingOptions({ conn: connection(), boards: { today: board(rows) }, onwardBoards, nowMs, ...overrides });
}

describe('one-stop alternatives', () => {
  it('pins both local days and scores actual terminals and the smaller margin, even for a canceled original', () => {
    const conn = connection();
    conn.outbound.td.cancelled = true;
    const result = via([toDenver()], [onward('DEN', [toChicago()])], { conn });
    expect(result.reason).toBeNull();
    expect(result.options).toMatchObject([{
      via: 'DEN', marginMin: 0, arrMs: seconds(450) * 1000, stale: false, partial: false,
      first: { href: '/flight/UA3?from=SFO&to=DEN&date=2026-09-26', day: 0, gate: 'D5',
        connectionMin: 75, walkMin: 5, marginMin: 10 },
      second: { href: '/flight/UA4?from=DEN&to=ORD&date=2026-09-27', day: 1, terminal: 'A',
        connectionMin: 70, walkMin: 10, marginMin: 0 },
    }]);
  });

  it('requires both targets without relying on early arrivals, later departures or a long stopover', () => {
    const early = toDenver();
    early.time.estimated = { arrival: seconds(220) };
    const late = leg(6, 'DEN', 'ORD', 299, 455);
    late.time.estimated = { departure: seconds(330) };
    const long = leg(7, 'DEN', 'ORD', 710, 850);
    const tight = leg(8, 'SFO', 'DEN', 79, 205);
    expect(via([early, tight], [onward('DEN', [late, long])]).options).toEqual([]);
  });

  it('propagates the first departure slip once and respects a separately estimated arrival', () => {
    const first = toDenver();
    first.time.estimated = { departure: seconds(110) };
    const also = leg(5, 'DEN', 'ORD', 320, 470);
    const next = [onward('DEN', [toChicago(), also])];
    expect(via([first], next).options).toMatchObject([{
      first: { arrMs: seconds(250) * 1000 }, second: { flight: 'UA5', connectionMin: 70 },
    }]);
    first.time.estimated.arrival = first.time.scheduled.arrival;
    expect(via([first], next).options.map(o => o.second.flight)).toEqual(['UA5']);
    first.time.estimated.arrival = seconds(245);
    expect(via([first], next).options[0].second.connectionMin).toBe(75);
    const older = board([first], 0, { meta: { dataAge: 3600 } });
    expect(via([], next, { boards: [older] }).options[0].second.connectionMin).toBe(70);
  });

  it('keeps the earliest arrivals across different hubs, removes duplicates and fills remaining slots', () => {
    const rows = [toDenver(), toDenver(), leg(5, 'SFO', 'IAH', 100, 300)];
    const boards = [
      onward('DEN', [leg(6, 'DEN', 'ORD', 320, 475), toChicago(), toChicago()]),
      onward('IAH', [leg(7, 'IAH', 'ORD', 390, 545)]),
    ];
    const result = via(rows, boards);
    expect(result.options.map(({ second }) => second.flight)).toEqual(['UA4', 'UA7', 'UA6']);
    expect(via(rows, boards, { limit: 1 }).options).toEqual(result.options.slice(0, 1));
  });

  it('prefers fresh data, labels older and partial legs, and excludes expired or superseded departures', () => {
    const older = onward('DEN', [toChicago()], { partial: true, meta: { dataAge: 3600 } });
    const fresh = onward('IAH', [leg(7, 'IAH', 'ORD', 390, 545)]);
    const choices = via([toDenver(), leg(5, 'SFO', 'IAH', 100, 300)], [older, fresh]).options;
    expect(choices).toMatchObject([
      { via: 'IAH', stale: false },
      { via: 'DEN', stale: true, partial: true, asOfMs: nowMs - 3600000, second: { stale: true } },
    ]);
    for (const extra of [{ meta: { dataAge: 21600 } }, { dayStartSec: 0 }, { meta: { providerDeferred: true } }]) {
      expect(via([toDenver()], [{ ...older, ...extra }]).options).toEqual([]);
    }
    const removed = onward('DEN', []);
    expect(via([toDenver()], [{ ...older, fetchedAt: nowMs - 1 }, removed]).options).toEqual([]);
  });

  it('avoids international transfers and cross-country detours for short hops', () => {
    const conn = connection();
    conn.outbound.td.destination.iata = 'SAN';
    expect(via([toDenver()], [onward('DEN', [leg(5, 'DEN', 'SAN', 300, 460)])], { conn }).options).toEqual([]);
    expect(via([leg(5, 'SFO', 'NRT', 90, 660)], [
      onward('NRT', [leg(6, 'NRT', 'ORD', 800, 1450)]),
    ]).options).toEqual([]);
  });

  it('rejects unavailable, duplicate-number, canceled, departed, misrouted and physically impossible legs', () => {
    const next = onward('DEN', [
      toChicago(), { ...toChicago(), status: { text: 'Canceled' } },
      leg(2, 'DEN', 'ORD', 320, 470), leg(3, 'DEN', 'ORD', 330, 480),
      leg(6, 'DEN', 'ORD', 400, 410), leg(7, 'DEN', 'MDW', 330, 475),
      { ...leg(8, 'DEN', 'ORD', 350, 490), status: { text: 'CanceledUncertain' } },
      { ...leg(9, 'DEN', 'ORD', 360, 490), status: { text: 'Departed' } },
    ]);
    expect(via([toDenver()], [next]).options).toEqual([]);
    const valid = [onward('DEN', [toChicago()])];
    for (const inbound of [{ cancelled: true }, { boardUpdatedAt: nowMs - 3600001 }, { origin: { iata: 'DEN' } }]) {
      const conn = connection();
      Object.assign(conn.inbound.td, inbound);
      expect(via([toDenver()], valid, { conn }).options).toEqual([]);
    }
  });
});
