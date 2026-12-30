import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { computeScheduleRowRisk } from '../src/lib/board-risk.js';
import { renderDelayExplainSheet } from '../src/lib/delay-explain-facts.js';
import { myFlightExplainFacts, scheduleRowExplainFacts, myFlightOtherLeg, myFlightRiskTimes } from '../src/lib/delay-explain-inputs.js';
import { computeDelayRiskModel } from '../src/lib/delay-risk.js';
import { buildFlightRead, riskLine } from '../src/lib/flight-page-read.js';

// 10:00 in Chicago, Sun Sep 13 2026. Date is pinned here because the risk engine reads Date.now().
const NOW_MS = Date.parse('2026-09-13T15:00:00Z');
const NOW = NOW_MS / 1000;
const HOUR = 3600;
const iso = (sec) => new Date(sec * 1000).toISOString();

const RISK = {
  label: 'HIGH',
  score: 55,
  factors: ['Ground delay program at ORD (avg 55m)'],
  components: [{ id: 'origin-faa-gdp', points: 20, factor: 'Ground delay program at ORD (avg 55m)' }],
};

const INPUTS = {
  faaAvailable: true,
  faaIndex: {
    ORD: { groundDelay: true, avgDelay: 55, maxDelay: 120, programs: [{ type: 'ground_delay', reason: 'weather', avgDelay: 55, maxDelay: 120 }] },
  },
  plannedTmis: null,
  weatherOpsByHub: { ORD: { level: 'warning', fltCat: 'IFR', reasons: ['thunderstorms'] } },
  iropsHubRates: { ORD: { cancellations: 40, total: 400, cancellationRate: 10, delayed60Rate: 22 } },
  hubOtp: { ORD: 38, DEN: 90 },
};

describe('scheduleRowExplainFacts', () => {
  it('decides "today’s conditions apply" exactly as the engine does: scheduled departure, departure hub’s zone', () => {
    const late = NOW + 20 * HOUR; // 06:00 tomorrow in Chicago
    const base = { risk: RISK, nowMs: NOW_MS, ...INPUTS, rowTime: { scheduled: { departure: late } } };
    expect(scheduleRowExplainFacts({ ...base, riskContext: { origCode: 'ORD', destCode: 'DEN', depHub: 'ORD', arrHub: 'DEN' } }).live).toBe(false);
    // Within six hours a later hub-local day still counts as tonight's operation.
    const redEye = { ...base, rowTime: { scheduled: { departure: NOW + 5 * HOUR } } };
    expect(scheduleRowExplainFacts({ ...redEye, riskContext: { origCode: 'ORD', destCode: 'DEN', depHub: 'ORD', arrHub: 'DEN' } }).live).toBe(true);
    // No departure: the scheduled arrival, as riskTimesForRow falls back.
    const arrivalOnly = { ...base, rowTime: { scheduled: { arrival: late } } };
    expect(scheduleRowExplainFacts({ ...arrivalOnly, riskContext: { origCode: 'ORD', destCode: 'DEN', depHub: 'ORD', arrHub: 'DEN' } }).live).toBe(false);
  });
});

describe('myFlightExplainFacts (My Flights)', () => {
  const td = {
    success: true,
    departure: { gate: { scheduled: iso(NOW + 2 * HOUR), estimated: iso(NOW + 2 * HOUR + 40 * 60), actual: '' } },
    arrival: { gate: { scheduled: iso(NOW + 4.5 * HOUR), estimated: iso(NOW + 4.5 * HOUR + 35 * 60), actual: '' } },
  };
  const inbound = { flightIATA: 'UA1187', origin: 'IAH', onGround: false };
  const connEntry = { connFlight: 'UA596', hub: 'DEN', dest: 'BOS', minutes: 52, risk: 'MODERATE', label: 'Tight but possible', isOutbound: undefined };

  it('its own score: the card’s route, the gate times in the flight-times payload, inbound and connection', () => {
    const facts = myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td, risk: RISK, nowMs: NOW_MS, ...INPUTS, inbound, connection: connEntry });
    expect(facts).toMatchObject({ origin: 'ORD', destination: 'DEN', live: true });
    expect(facts.times).toEqual({ schedDep: NOW + 2 * HOUR, schedArr: NOW + 4.5 * HOUR, estDep: NOW + 2 * HOUR + 2400, estArr: NOW + 4.5 * HOUR + 2100 });
    expect(facts.faa.available).toBe(true);
    expect(facts.faa.origin.programs[0]).toMatchObject({ type: 'ground_delay', avg: 55, max: 120 });
    expect(facts.ops.origin).toMatchObject({ otp: 38, cancelRate: 10 });
    expect(facts.ops.destination).toMatchObject({ otp: 90 });
    expect(facts.inbound).toEqual({ flight: 'UA1187', from: 'IAH', airborne: true });
    expect(facts.connection).toEqual({ outbound: false, flight: 'UA596', hub: 'DEN', dest: 'BOS', minutes: 52, risk: 'MODERATE' });

    const sheet = renderDelayExplainSheet(facts, { status: 'Delayed', nowMs: NOW_MS });
    expect(sheet).toContain('AIRCRAFT: the plane for this flight is arriving as UA1187 from Houston (IAH) and is in the air now.');
    expect(sheet).toContain(
      "READER'S CONNECTION: after this flight they connect to UA596 at DEN with 52 min between flights, which the site rates as tight but workable if nothing else slips. That figure already counts the arrival estimate above; only landing later than that shortens it.",
    );
    expect(sheet).toContain(
      'POSTED DELAY: the new departure estimate is 12:40 PM Chicago time, 40 min later than scheduled. The new arrival estimate is 2:05 PM Denver time, 35 min later than scheduled.',
    );
  });

  it('with no aircraft in the air, the leg that has landed at the origin says the plane is already there', () => {
    const landedLeg = { flightNumber: 'UA1978', origin: 'IAH' };
    const facts = myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td, risk: RISK, nowMs: NOW_MS, ...INPUTS, inbound: null, inboundLanded: landedLeg });
    expect(facts.inbound).toEqual({ flight: 'UA1978', from: 'IAH', airborne: false, landed: true });
    expect(renderDelayExplainSheet(facts, { status: 'Delayed', nowMs: NOW_MS })).toContain(
      'AIRCRAFT: the plane assigned to this flight has already landed at ORD (it came in as UA1978 from Houston (IAH)), so a late inbound aircraft is not a risk right now.',
    );
    // An aircraft the live feed sees in the air wins: that is the one this flight is waiting for.
    const both = myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td, risk: RISK, nowMs: NOW_MS, ...INPUTS, inbound, inboundLanded: landedLeg });
    expect(both.inbound).toEqual({ flight: 'UA1187', from: 'IAH', airborne: true });
    expect(myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td, risk: RISK, nowMs: NOW_MS, ...INPUTS }).inbound).toBeUndefined();
  });

  describe('a multi-leg flight number whose times are for another leg', () => {
    // The card keeps the watched route; the times poll follows the leg in the air.
    const otherTd = { ...td, origin: { iata: 'CVG' }, destination: { iata: 'ORD' } };
    const scored = { ...RISK, components: [
      { id: 'actual-delay', points: 30, factor: '40min delay' },
      { id: 'inbound-turn', points: 12, factor: 'Inbound UA1187 lands 14:10 (9m buffer)' },
      { id: 'time-of-day', points: 6, factor: 'Evening - cascade risk' },
      { id: 'origin-faa-gdp', points: 25, factor: 'Ground delay program at ORD (avg 55m)' },
    ] };

    it('myFlightOtherLeg: the payload names other airports', () => {
      expect(myFlightOtherLeg('ORD', 'DEN', otherTd)).toEqual({ origin: 'CVG', destination: 'ORD' });
      expect(myFlightOtherLeg('ord', 'den', { origin: { iata: 'ORD' }, destination: { iata: 'DEN' } })).toBeNull();
      // A payload that names no airports, or only one, says nothing about which leg it is.
      expect(myFlightOtherLeg('ORD', 'DEN', td)).toBeNull();
      expect(myFlightOtherLeg('ORD', 'DEN', { origin: { iata: 'CVG' } })).toBeNull();
      expect(myFlightOtherLeg('', '', otherTd)).toBeNull();
      expect(myFlightOtherLeg('ORD', 'DEN', null)).toBeNull();
    });

    it("leaves out that leg's times, the parts of the score that came from them, and the connection timed from them", () => {
      const facts = myFlightExplainFacts({
        origCode: 'ORD', destCode: 'DEN', td: otherTd, status: 'en-route', risk: scored, nowMs: NOW_MS, ...INPUTS, inbound, connection: connEntry,
      });
      expect(facts).toMatchObject({ origin: 'ORD', destination: 'DEN', live: true, otherLeg: { origin: 'CVG', destination: 'ORD' } });
      expect(facts.times).toEqual({ schedDep: null, schedArr: null, estDep: null, estArr: null });
      expect(facts.risk.parts.map((p) => p.id)).toEqual(['origin-faa-gdp']);
      expect(facts.connection).toBeUndefined();
      // The airports are still this card's, so their conditions still are.
      expect(facts.faa.origin.programs[0]).toMatchObject({ type: 'ground_delay' });

      const sheet = renderDelayExplainSheet(facts, { status: 'en-route', nowMs: NOW_MS });
      expect(sheet).toContain("the site's live times are for another one right now (Cincinnati (CVG) to Chicago O'Hare (ORD))");
      expect(sheet).not.toContain('THIS FLIGHT');
      expect(sheet).not.toContain('POSTED DELAY');
      expect(sheet).not.toContain('the delay already posted for this flight');
      expect(sheet).not.toContain("READER'S CONNECTION");
    });

    it('the same leg is untouched', () => {
      const same = { ...td, origin: { iata: 'ORD' }, destination: { iata: 'DEN' } };
      const facts = myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td: same, risk: scored, nowMs: NOW_MS, ...INPUTS });
      expect(facts.otherLeg).toBeUndefined();
      expect(facts.times.schedDep).toBe(NOW + 2 * HOUR);
      expect(facts.risk.parts.map((p) => p.id)).toContain('actual-delay');
    });

    // Dec 2026: a destination ground delay program's end is read against the flight's own arrival.
    // Another leg's times say nothing about this one, so the card's own score does not read it, and its
    // `-faa-gdp` part is the one the explanation keeps (OTHER_LEG_PART_IDS does not drop it).
    it("myFlightRiskTimes flags another leg's times, and the score then reads no program end", () => {
      expect(myFlightRiskTimes('ORD', 'DEN', otherTd).timesDescribeOtherLeg).toBe(true);
      expect(myFlightRiskTimes('ORD', 'DEN', td).timesDescribeOtherLeg).toBe(false);
      expect(myFlightRiskTimes('ORD', 'DEN', { ...td, origin: { iata: 'ORD' }, destination: { iata: 'DEN' } }).timesDescribeOtherLeg).toBe(false);

      // A DEN program that ends two hours before the other leg's times "land": read against them it
      // would be 4 points, but those times are not this flight's, so it takes the plain weights.
      const denGdp = {
        DEN: {
          groundDelay: true,
          avgDelay: 95,
          programs: [{ type: 'ground_delay', avgDelay: 95, endTime: iso(NOW + 2.5 * HOUR) }],
        },
      };
      const scoreFor = (flightTd) =>
        computeDelayRiskModel({
          nowMs: NOW_MS,
          ...myFlightRiskTimes('ORD', 'DEN', flightTd),
          originHub: 'ORD',
          destinationHub: 'DEN',
          destinationFaa: denGdp.DEN,
          timeZone: 'America/Chicago',
        });
      const gdpPoints = (risk) => risk.components.find((c) => c.id === 'destination-faa-gdp').points;
      expect(gdpPoints(scoreFor(td))).toBe(4); // this leg lands 2 h after the program's end
      expect(gdpPoints(scoreFor(otherTd))).toBe(20); // 12 + 8 for a 95-minute average
    });
  });

  describe('myFlightRiskTimes (the card\'s own score)', () => {
    it('the gate times as the engine compares them: departure against departure, never the arrival', () => {
      expect(myFlightRiskTimes('ORD', 'DEN', td)).toEqual({
        scheduledTime: iso(NOW + 2 * HOUR),
        comparisonTime: iso(NOW + 2 * HOUR + 40 * 60),
        scheduledArrivalTime: iso(NOW + 4.5 * HOUR),
        delayBasis: 'departure',
        timesDescribeOtherLeg: false,
      });
    });

    it('the actual departure when there is no estimate, and the estimate when nothing is scheduled', () => {
      const left = { departure: { gate: { scheduled: iso(NOW - HOUR), estimated: '', actual: iso(NOW - 20 * 60) } }, arrival: { gate: {} } };
      expect(myFlightRiskTimes('ORD', 'DEN', left)).toMatchObject({ comparisonTime: iso(NOW - 20 * 60), delayBasis: 'departure', scheduledArrivalTime: '' });
      const unscheduled = { departure: { gate: { estimated: iso(NOW + HOUR) } } };
      expect(myFlightRiskTimes('ORD', 'DEN', unscheduled)).toMatchObject({ scheduledTime: iso(NOW + HOUR), comparisonTime: iso(NOW + HOUR), delayBasis: '' });
    });

    it('an empty payload gives empty times', () => {
      expect(myFlightRiskTimes('ORD', 'DEN', null)).toEqual({
        scheduledTime: '', comparisonTime: '', scheduledArrivalTime: '', delayBasis: '', timesDescribeOtherLeg: false,
      });
    });
  });

  it('the outbound leg of a connection reads as the flight they arrive on', () => {
    const facts = myFlightExplainFacts({
      origCode: 'DEN', destCode: 'BOS', td, risk: RISK, nowMs: NOW_MS, ...INPUTS,
      connection: { connFlight: 'UA200', hub: 'DEN', orig: 'ORD', minutes: 52, risk: 'HIGH', isOutbound: true },
    });
    expect(facts.connection).toMatchObject({ outbound: true, flight: 'UA200', hub: 'DEN' });
    expect(renderDelayExplainSheet(facts, { status: '', nowMs: NOW_MS })).toContain(
      "READER'S CONNECTION: they arrive on UA200 at DEN and have 52 min to make this flight, which the site rates as very tight, with a high risk of missing it.",
    );
  });

  // The posted delay in the sheet and the score's `actual-delay` part must agree. MyFlightsView's
  // engine call compares the gate departure's estimate, else its actual time, against the
  // scheduled departure, and never the arrival; this is that call (myFlightRiskTimes).
  const ownScore = (flightTd) =>
    computeDelayRiskModel({
      currentFlightNumber: 'UA328',
      nowMs: NOW_MS,
      ...myFlightRiskTimes('ORD', 'DEN', flightTd),
      originHub: 'ORD',
      destinationHub: 'DEN',
      timeZone: 'America/Chicago',
    });
  const sheetFor = (flightTd) =>
    renderDelayExplainSheet(
      myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td: flightTd, risk: ownScore(flightTd), nowMs: NOW_MS, ...INPUTS }),
      { status: '', nowMs: NOW_MS },
    );

  it('a flight that left late with no estimate: the actual departure is the delay, as the score counts it', () => {
    const departed = {
      success: true,
      departure: { gate: { scheduled: iso(NOW - HOUR), estimated: '', actual: iso(NOW - 20 * 60) } },
      arrival: { gate: { scheduled: iso(NOW + 1.5 * HOUR), estimated: iso(NOW + 1.5 * HOUR + 30 * 60), actual: '' } },
    };
    expect(ownScore(departed).components.find((c) => c.id === 'actual-delay')).toMatchObject({ points: 30, factor: '40min delay' });
    expect(sheetFor(departed)).toMatch(/POSTED DELAY: the new departure estimate is 9:40 AM Chicago time, 40 min later than scheduled\./);
    expect(sheetFor(departed)).toContain('- [30] the delay already posted for this flight');
  });

  it('a flight that has gone: the times are what happened, actual first, and the arrival is always sent', () => {
    const airborne = {
      success: true,
      // A stale estimate beside the actual gate departure, and no departure for the arrival to lean on.
      departure: { gate: { scheduled: iso(NOW - HOUR), estimated: iso(NOW - HOUR + 5 * 60), actual: iso(NOW - HOUR + 22 * 60) } },
      arrival: { gate: { scheduled: iso(NOW + 1.5 * HOUR), estimated: iso(NOW + 1.5 * HOUR + 12 * 60), actual: '' } },
    };
    const facts = myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td: airborne, status: 'en-route', risk: RISK, nowMs: NOW_MS, ...INPUTS });
    expect(facts.times).toEqual({ schedDep: NOW - HOUR, schedArr: NOW + 1.5 * HOUR, estDep: NOW - HOUR + 22 * 60, estArr: NOW + 1.5 * HOUR + 12 * 60 });
    const sheet = renderDelayExplainSheet(facts, { status: 'en-route', nowMs: NOW_MS });
    expect(sheet).toContain('THIS FLIGHT HAS ALREADY LEFT and is in the air now.');
    expect(sheet).toMatch(/the latest departure time on record is .* Chicago time, 22 min later than scheduled\./);
    expect(sheet).toMatch(/the latest arrival estimate is .* Denver time, 12 min later than scheduled\./);

    // Seen in the air with no gate times at all: the arrival estimate still goes.
    const noGateTimes = { ...airborne, departure: { gate: { scheduled: iso(NOW - HOUR), estimated: '', actual: '' } } };
    const bare = myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td: noGateTimes, status: 'en-route', risk: RISK, nowMs: NOW_MS, ...INPUTS });
    expect(bare.times).toMatchObject({ estDep: null, estArr: NOW + 1.5 * HOUR + 12 * 60 });

    // Landed: the actual arrival, not the last estimate.
    const landed = { ...airborne, arrival: { gate: { scheduled: iso(NOW - 600), estimated: iso(NOW - 300), actual: iso(NOW - 120) } } };
    expect(myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td: landed, status: 'landed', risk: RISK, nowMs: NOW_MS, ...INPUTS }).times.estArr).toBe(NOW - 120);
  });

  it('a later arrival alone counts once against scheduled arrival, including a repeated departure time', () => {
    const arrivalOnly = {
      success: true,
      departure: { gate: { scheduled: iso(NOW + 2 * HOUR), estimated: '', actual: '' } },
      arrival: { gate: { scheduled: iso(NOW + 4.5 * HOUR), estimated: iso(NOW + 4.5 * HOUR + 50 * 60), actual: '' } },
    };
    for (const estimated of ['', arrivalOnly.departure.gate.scheduled]) {
      arrivalOnly.departure.gate.estimated = estimated;
      expect(ownScore(arrivalOnly).components.filter((c) => c.id === 'actual-delay')).toMatchObject([
        { points: 30, factor: 'Arrival estimate 50min late' },
      ]);
      expect(sheetFor(arrivalOnly)).toMatch(/POSTED DELAY: the arrival estimate .*50 min later than scheduled/);
    }
  });

  it('leaves inbound and connection out when there are none', () => {
    const facts = myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td, risk: RISK, nowMs: NOW_MS, ...INPUTS });
    expect(facts).not.toHaveProperty('inbound');
    expect(facts).not.toHaveProperty('connection');
  });

  it('takes "today’s conditions apply" from the engine’s own scheduledTime: the gate departure, else its estimate', () => {
    const tomorrowTd = { ...td, departure: { gate: { scheduled: '', estimated: iso(NOW + 24 * HOUR) } }, arrival: { gate: {} } };
    const facts = myFlightExplainFacts({ origCode: 'ORD', destCode: 'DEN', td: tomorrowTd, risk: RISK, nowMs: NOW_MS, ...INPUTS, inbound });
    expect(facts.live).toBe(false);
    expect(facts).not.toHaveProperty('faa');
    expect(facts).not.toHaveProperty('inbound');
  });

  it('a board’s score: that board row’s times and airports, and the board row’s later-day answer', () => {
    // The flight-times feed is dark (no td); the score is the DEN arrivals board's, for tomorrow.
    const tomorrow = NOW + 22 * HOUR;
    const row = {
      identification: { number: { default: 'UA328' } },
      airport: { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: 'DEN' } } },
      time: { scheduled: { departure: tomorrow, arrival: tomorrow + 2.5 * HOUR }, estimated: { arrival: tomorrow + 2.5 * HOUR + 600 }, real: {} },
    };
    const facts = myFlightExplainFacts({
      origCode: 'ORD', destCode: 'DEN', td: null, risk: RISK, nowMs: NOW_MS, ...INPUTS,
      boardEntry: { risk: RISK, row, hub: 'DEN', dir: 'arrivals' },
      connection: connEntry,
    });
    expect(facts.times).toEqual({ schedDep: tomorrow, schedArr: tomorrow + 9000, estDep: null, estArr: tomorrow + 9600 });
    expect(facts.live).toBe(false);
    expect(facts.connection.flight).toBe('UA596');
  });

  it('a board’s score for a flight today carries that board’s lookups', () => {
    const soon = NOW + 2 * HOUR;
    const row = {
      identification: { number: { default: 'UA328' } },
      airport: { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: 'DEN' } } },
      time: { scheduled: { departure: soon, arrival: soon + 9000 }, estimated: {}, real: {} },
    };
    const facts = myFlightExplainFacts({
      origCode: 'ORD', destCode: 'DEN', td: null, risk: RISK, nowMs: NOW_MS, ...INPUTS,
      boardEntry: { risk: RISK, row, hub: 'ORD', dir: 'departures' },
    });
    expect(facts.live).toBe(true);
    expect(facts.faa.origin.programs[0].type).toBe('ground_delay');
    expect(facts.times.schedDep).toBe(soon);
  });
});

// Dec 2026: the score's `-faa-gdp` part and the sheet's line about the program read one rule
// (faa-program-window.js), so a board row's chip and its explanation cannot disagree about whether a
// ground delay program covers it. The real PHX program of Dec 2 2026, scheduled to end at 04:59Z; the
// feed also listed a 19:00Z start, which neither reads (flights due to land earlier were being held).
describe('the score and the explanation agree on a ground delay program\'s end', () => {
  const nowMs = Date.parse('2026-12-02T15:30:00Z');
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(nowMs);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const sec = (text) => Date.parse(text) / 1000;
  const faaIndex = {
    PHX: {
      airportCode: 'PHX',
      groundDelay: true,
      avgDelay: 43,
      maxDelay: 587,
      programs: [{ type: 'ground_delay', reason: 'LOW', avgDelay: 43, maxDelay: 587, startTime: '2026-12-02T19:00:00Z', endTime: '2026-12-03T04:59:00Z' }],
      delays: [],
    },
  };
  const cases = [
    { lands: '2026-12-02T17:00:00Z', points: 12, label: '(avg 43m)', line: 'inside the hours the program is scheduled to cover' },
    { lands: '2026-12-02T22:00:00Z', points: 12, label: '(avg 43m)', line: 'inside the hours the program is scheduled to cover' },
    { lands: '2026-12-03T06:30:00Z', points: 4, label: '(ends before this flight lands)', line: "AFTER the program's scheduled end" },
  ];
  for (const { lands, points, label, line } of cases) {
    it(`a DEN to PHX flight landing at ${lands}`, () => {
      const row = {
        identification: { number: { default: 'UA1' } },
        status: { text: 'Expected', generic: { status: { text: 'scheduled' } } },
        airport: { origin: { code: { iata: 'DEN' } }, destination: { code: { iata: 'PHX' } } },
        time: { scheduled: { departure: sec(lands) - 5400, arrival: sec(lands) }, estimated: {}, real: {} },
      };
      const risk = computeScheduleRowRisk(row, 'DEN', 'departures', nowMs / 1000, { faaIndex });
      expect(risk.components.find((c) => c.id === 'destination-faa-gdp')).toMatchObject({ points, factor: `Ground delay program at PHX ${label}` });
      const facts = scheduleRowExplainFacts({
        riskContext: { origCode: 'DEN', destCode: 'PHX', depHub: 'DEN', arrHub: 'PHX' },
        rowTime: row.time,
        risk,
        nowMs,
        faaAvailable: true,
        faaIndex,
      });
      const sheet = renderDelayExplainSheet(facts, { status: 'Expected', nowMs });
      expect(sheet).toContain(line);
      expect(sheet).toContain(`- [${points}] Ground delay program at PHX\n`);
    });
  }
});

describe('buildFlightRead (the flight page’s "The read")', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const row = {
    identification: { number: { default: 'UA328' } },
    status: { text: 'Expected', generic: { status: { text: 'scheduled' } } },
    airport: { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: 'DEN' } } },
    time: { scheduled: { departure: NOW + 2 * HOUR, arrival: NOW + 4.5 * HOUR }, estimated: { arrival: NOW + 4.5 * HOUR + 300 }, real: {} },
  };
  const faa = [{ airportCode: 'ORD', groundDelay: true, avgDelay: 55, maxDelay: 120, programs: [{ type: 'ground_delay', reason: 'weather', avgDelay: 55, maxDelay: 120 }] }];
  const nas = { planned: [{ type: 'terminal', event: 'AFTER 2300 -DEN GROUND STOP POSSIBLE', affectedAirports: ['DEN'] }] };

  it('shows the reported delay for the right phase, but retains predictions below 15 minutes', () => {
    const read = (departure, arrival) => {
      const { scheduled } = row.time;
      const estimated = { departure: scheduled.departure + departure * 60, arrival: scheduled.arrival + arrival * 60 };
      const { risk, body } = buildFlightRead({ ...row, time: { ...row.time, estimated } },
        { hub: 'ORD', dir: 'departures', ident: 'UA328', nowMs: NOW_MS, bodies: { faa, nas } });
      return riskLine(risk, body);
    };
    expect(read(0, 21)).toBe('Last arrival estimate · 21 min late');
    expect(read(43, 28)).toBe('Last departure estimate · 43 min late');
    expect(read(0, 14)).toMatch(/^Board risk:/);
  });

  it('sends `facts` built from the row’s times and the same inputs the score was computed from', () => {
    const { risk, body } = buildFlightRead(row, { hub: 'ORD', dir: 'departures', ident: 'UA328', nowMs: NOW_MS, bodies: { faa, nas } });
    expect(risk).toEqual(computeScheduleRowRisk(row, 'ORD', 'departures', NOW, { faaIndex: { ORD: faa[0] }, nas }));
    expect(body.flight).toBe('UA328');
    expect(body.route).toBe('ORD→DEN');
    const { facts } = body;
    expect(facts).toMatchObject({ origin: 'ORD', destination: 'DEN', live: true });
    expect(facts.times).toEqual({ schedDep: NOW + 2 * HOUR, schedArr: NOW + 4.5 * HOUR, estDep: null, estArr: NOW + 4.5 * HOUR + 300 });
    expect(facts.risk.parts[0]).toMatchObject({ id: 'origin-faa-gdp', text: 'Ground delay program at ORD (avg 55m)' });
    expect(facts.faa.available).toBe(true);
    expect(facts.faa.origin.programs[0]).toMatchObject({ type: 'ground_delay', avg: 55 });
    expect(facts.planned).toEqual([{ airport: 'DEN', kind: 'stop', rel: 'after', hhmm: '2300' }]);
  });

  it('an FAA answer that did not arrive (or was stale) is not read as "nothing listed"', () => {
    // flight-page.ts passes null for a failed or stale /api/faa (faa-freshness.js currentFaaAirportsOrNull).
    const { body } = buildFlightRead(row, { hub: 'ORD', dir: 'departures', ident: 'UA328', nowMs: NOW_MS, bodies: { faa: null, nas: null } });
    expect(body.facts.faa.available).toBe(false);
    const sheet = renderDelayExplainSheet(body.facts, { status: body.status, nowMs: NOW_MS });
    expect(sheet).toContain('the site could not read the FAA status feed just now');
    expect(sheet).not.toMatch(/no ground stop, delay program or delay listed/);
    // With a planned action listed, the sheet gives that line instead, and still never says nothing is listed.
    const withPlan = buildFlightRead(row, { hub: 'ORD', dir: 'departures', ident: 'UA328', nowMs: NOW_MS, bodies: { faa: null, nas } }).body;
    expect(renderDelayExplainSheet(withPlan.facts, { status: '', nowMs: NOW_MS })).not.toMatch(/no ground stop, delay program or delay listed/);
  });
});
