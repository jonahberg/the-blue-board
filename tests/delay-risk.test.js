import { describe, expect, it, vi } from 'vitest';
import { computeDelayRiskModel } from '../src/lib/delay-risk.js';

function componentPoints(result, id) {
  const component = result.components.find((c) => c.id === id);
  return component ? component.points : null;
}

describe('computeDelayRiskModel', () => {
  it('treats an existing large delay as the dominant signal', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      comparisonTime: '2026-03-18T20:05:00Z',
      originHub: 'EWR',
      destinationHub: 'SFO',
      timeZone: 'America/New_York',
    });

    expect(result.label).toBe('HIGH');
    expect(result.score).toBeGreaterThanOrEqual(55);
    expect(result.factors[0]).toContain('Already 125min delayed');
    expect(result.components[0].id).toBe('actual-delay');
  });

  it('caps stacked severe operational signals at very high risk', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T22:15:00Z'),
      scheduledTime: '2026-03-18T23:00:00Z',
      originHub: 'EWR',
      destinationHub: 'SFO',
      timeZone: 'America/New_York',
      originFaa: { groundStop: true },
      originWeather: {
        level: 'severe',
        reasons: ['thunderstorms', 'low visibility'],
        fltCat: 'LIFR',
        hasThunderstorms: true,
        hasFreezingPrecip: false,
        hasSnow: false,
        hasFog: true,
        gustKt: 42,
        tempC: 18,
      },
      originIrops: { cancellationRate: 20, delayed60Rate: 24 },
      inboundFlight: {
        origin: 'ORD',
        lat: 41.97,
        lon: -87.9,
        spd: 230,
        alt: 10000,
        vr: 0,
        acType: 'B739',
        originWeatherLevel: 'warning',
        originFaaGroundStop: false,
        originFaaGroundDelay: true,
      },
    });

    expect(result.score).toBe(100);
    expect(result.label).toBe('V.HIGH');
    expect(result.factors).toContain('Ground stop at EWR');
    expect(result.factors).toContain('Multiple severe disruptions compounding');
  });

  it('uses the scheduled hub-local hour for cascade scoring', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T15:00:00Z'),
      scheduledTime: '2026-03-19T04:30:00Z',
      originHub: 'LAX',
      destinationHub: 'ORD',
      timeZone: 'America/Los_Angeles',
    });

    expect(result.factors).toContain('Late evening - high cascade risk');
  });

  it('handles numeric avgDelay from JSON endpoint', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'LGA',
      destinationHub: 'ORD',
      timeZone: 'America/New_York',
      originFaa: { groundDelay: true, avgDelay: 95, maxDelay: 120 },
    });

    expect(result.score).toBeGreaterThanOrEqual(25);
    // The label leads with the average (Dec 2026); the points still come from the 120-minute maximum.
    expect(result.factors).toContain('Ground delay program at LGA (avg 95m)');
    expect(result.components.find(c => c.id === 'origin-faa-gdp').points).toBe(24);
  });

  it('handles string avgDelay from XML fallback', () => {
    // parseDelayNumber extracts max number from string: "5 hours and 45 minutes" → 45
    // In new API, server normalizes to numeric minutes. Old parseDelayNumber is defensive fallback.
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'LGA',
      destinationHub: 'ORD',
      timeZone: 'America/New_York',
      originFaa: { groundDelay: true, avgDelay: '5 hours and 45 minutes' },
    });

    expect(result.score).toBeGreaterThanOrEqual(20);
    expect(result.factors.some(f => f.includes('Ground delay program'))).toBe(true);
  });

  it('handles null avgDelay gracefully', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'LGA',
      destinationHub: 'ORD',
      timeZone: 'America/New_York',
      originFaa: { groundDelay: true, avgDelay: null, maxDelay: null },
    });

    expect(result.factors.some(f => f.includes('Ground delay program'))).toBe(true);
  });

  it('adds probability-of-extension signal for ground stops', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'EWR',
      destinationHub: 'ORD',
      timeZone: 'America/New_York',
      originFaa: {
        groundStop: true,
        probabilityOfExtension: 'HIGH',
        programs: [{ type: 'ground_stop', probabilityOfExtension: 'HIGH' }],
      },
    });

    expect(result.factors.some(f => f.includes('GS extension likely'))).toBe(true);
    expect(result.components.some(c => c.id === 'origin-faa-gs-ext')).toBe(true);
  });

  // The "reduced arrival rate" part was removed Dec 2 2026: 163 of its 165 logged firings were San
  // Diego, whose normal rate is 24 an hour, and those flights ran at the baseline.
  it('scores nothing for an airport\'s arrival rate, on either side', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'SFO',
      destinationHub: 'SAN',
      timeZone: 'America/Los_Angeles',
      originFaa: { runwayConfig: { arrivalRunways: '28L', departureRunways: '28R', arrivalRate: 20 } },
      destinationFaa: { runwayConfig: { arrivalRunways: '27', departureRunways: '27', arrivalRate: 24 } },
    });

    expect(result.components.map((c) => c.id).filter((id) => id.includes('-faa-'))).toEqual([]);
    expect(result.factors.some((f) => /arrival rate/i.test(f))).toBe(false);
  });

  it('adds planned TMI signals for hub airports', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'EWR',
      destinationHub: 'ORD',
      timeZone: 'America/New_York',
      plannedTmis: [
        { time: 'AFTER 1800', event: 'EWR GDP POSSIBLE', type: 'terminal', affectedAirports: ['EWR'] },
      ],
    });

    expect(result.factors.some(f => f.includes('Planned ground delay'))).toBe(true);
    expect(result.components.some(c => c.id === 'origin-planned-gdp')).toBe(true);
  });

  // --- Actual-delay magnitude bands (the exact scoring class of the runway-vs-gate incident) ---

  const delayBands = [
    { minutes: 20, points: 15, factor: '20min delay', notAlready: true },
    { minutes: 45, points: 30, factor: '45min delay', notAlready: true },
    { minutes: 75, points: 40, factor: 'Already 75min delayed', notAlready: false },
  ];

  for (const band of delayBands) {
    it(`buckets a ${band.minutes}min actual delay into the ${band.points}-point band`, () => {
      const scheduled = Date.parse('2026-03-18T18:00:00Z');
      const result = computeDelayRiskModel({
        nowMs: Date.parse('2026-03-18T17:00:00Z'),
        scheduledTime: scheduled,
        comparisonTime: scheduled + band.minutes * 60000,
        originHub: 'ORD',
        destinationHub: 'MCI',
        timeZone: 'America/Chicago',
      });

      expect(componentPoints(result, 'actual-delay')).toBe(band.points);
      expect(result.factors).toContain(band.factor);
      if (band.notAlready) {
        expect(result.factors.some((f) => f.startsWith('Already'))).toBe(false);
      }
    });
  }

  it('emits no actual-delay signal below the 15-minute floor', () => {
    const scheduled = Date.parse('2026-03-18T18:00:00Z');
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: scheduled,
      comparisonTime: scheduled + 10 * 60000,
      originHub: 'ORD',
      destinationHub: 'MCI',
      timeZone: 'America/Chicago',
    });

    expect(componentPoints(result, 'actual-delay')).toBeNull();
  });

  // --- Inbound-aircraft turnaround engine (haversine ETA + widebody thresholds) ---

  it('scores an inbound that cannot make its turnaround at 28 points', () => {
    const nowMs = Date.parse('2026-03-18T12:00:00Z');
    const result = computeDelayRiskModel({
      nowMs,
      scheduledTime: nowMs + 60 * 60000,
      originHub: 'ORD',
      destinationHub: 'DEN',
      timeZone: 'America/Chicago',
      inboundFlight: { origin: 'LAX', lat: 33.942, lon: -118.408, spd: 230, acType: 'B738' },
    });

    expect(componentPoints(result, 'inbound-turn')).toBe(28);
    expect(result.factors.some((f) => f.includes('cannot make turnaround'))).toBe(true);
  });

  it('requires more buffer for a widebody than a narrowbody on identical geometry', () => {
    const nowMs = Date.parse('2026-03-18T12:00:00Z');
    const base = {
      nowMs,
      scheduledTime: nowMs + 85 * 60000,
      originHub: 'ORD',
      destinationHub: 'DEN',
      timeZone: 'America/Chicago',
    };
    const inbound = { origin: 'STL', lat: 41.5, lon: -87.9, spd: 230 };

    const narrow = computeDelayRiskModel({ ...base, inboundFlight: { ...inbound, acType: 'B738' } });
    const wide = computeDelayRiskModel({ ...base, inboundFlight: { ...inbound, acType: 'B789' } });

    // Same ETA, but the widebody needs a 75m turn vs the narrowbody's 45m, so it lands a worse tier.
    expect(componentPoints(narrow, 'inbound-turn')).toBe(12);
    expect(componentPoints(wide, 'inbound-turn')).toBe(28);
  });

  it('uses the no-position fallback for an inbound still airborne without a fix', () => {
    const nowMs = Date.parse('2026-03-18T12:00:00Z');
    const result = computeDelayRiskModel({
      nowMs,
      scheduledTime: nowMs + 30 * 60000,
      originHub: 'ORD',
      destinationHub: 'DEN',
      timeZone: 'America/Chicago',
      inboundFlight: { origin: 'DEN', spd: 0 },
    });

    expect(componentPoints(result, 'inbound-turn')).toBe(22);
    expect(result.factors.some((f) => f.includes('still airborne'))).toBe(true);
  });

  // --- Destination-role scoring (distinct weights + arrival wording) ---

  // A ground stop at the destination holds this flight at its gate; one at the origin does not. The
  // destination weight went from 20 to 35 on Dec 2 2026, measured on the prediction log (delay-risk.js).
  it('scores a destination ground stop at the arrival weight, above an origin one', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'ORD',
      destinationHub: 'SFO',
      timeZone: 'America/Chicago',
      destinationFaa: { groundStop: true },
    });

    expect(componentPoints(result, 'destination-faa-gs')).toBe(35);
    expect(result.factors).toContain('Ground stop at SFO');
    const origin = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'SFO',
      destinationHub: 'ORD',
      timeZone: 'America/Los_Angeles',
      originFaa: { groundStop: true },
    });
    expect(componentPoints(origin, 'origin-faa-gs')).toBe(25);
  });

  // Dec 2 2026: departure delays at the destination slow flights LEAVING it. On the prediction log
  // 21% of such flights left 30+ min late against a 17% baseline, so they score nothing, and they no
  // longer hide the destination's arrival delays (the branch used to return before reaching them).
  describe('departure delays at the destination', () => {
    const at = (destinationFaa, originFaa) =>
      computeDelayRiskModel({
        nowMs: Date.parse('2026-03-18T17:00:00Z'),
        scheduledTime: '2026-03-18T18:00:00Z',
        originHub: 'ORD',
        destinationHub: 'SFO',
        timeZone: 'America/Chicago',
        originFaa,
        destinationFaa,
      });

    it('add no part', () => {
      const result = at({ departureDelay: true, minDelay: 46, maxDelay: 120, programs: [{ type: 'departure_delay', minDelay: 46, maxDelay: 120 }] });
      expect(componentPoints(result, 'destination-faa-dep')).toBeNull();
      expect(result.factors.some((f) => f.startsWith('Departure delays'))).toBe(false);
    });

    it('no longer stop the arrival delays there from scoring', () => {
      const result = at({
        departureDelay: true,
        arrivalDelay: true,
        minDelay: 31,
        maxDelay: 45,
        programs: [
          { type: 'departure_delay', minDelay: 16, maxDelay: 30 },
          { type: 'arrival_delay', minDelay: 31, maxDelay: 45 },
        ],
      });
      expect(componentPoints(result, 'destination-faa-dep')).toBeNull();
      expect(componentPoints(result, 'destination-faa-arr')).toBe(8);
      expect(result.factors).toContain('Arrival delays at SFO (31-45m)');
    });

    it('leave the origin side as it was: departure delays there still score, and still come first', () => {
      const result = at(null, { departureDelay: true, arrivalDelay: true, maxDelay: 50 });
      expect(componentPoints(result, 'origin-faa-dep')).toBe(13);
      expect(componentPoints(result, 'origin-faa-arr')).toBeNull();
    });
  });

  it('scores destination LIFR weather at the arrival weight', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'ORD',
      destinationHub: 'DEN',
      timeZone: 'America/Chicago',
      destinationWeather: { fltCat: 'LIFR' },
    });

    expect(componentPoints(result, 'destination-weather-lifr')).toBe(5);
  });

  it('labels destination cancellations as arrival disruptions', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'ORD',
      destinationHub: 'DEN',
      timeZone: 'America/Chicago',
      destinationIrops: { cancellationRate: 15 },
    });

    expect(componentPoints(result, 'destination-irops-cancel')).toBe(7);
    expect(result.factors.some((f) => f.includes('(arrival disruptions)'))).toBe(true);
  });

  // --- FAA airport-closure branch (highest-severity FAA signal, early-returns) ---

  it('scores an origin closure at 35 points and suppresses lower FAA signals', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'ORD',
      destinationHub: 'DEN',
      timeZone: 'America/Chicago',
      originFaa: { closure: true, groundStop: true },
    });

    expect(componentPoints(result, 'origin-faa-closure')).toBe(35);
    expect(result.factors).toContain('Airport closed at ORD');
    // Closure short-circuits collectFaaSignals, so the ground stop must NOT also score.
    expect(componentPoints(result, 'origin-faa-gs')).toBeNull();
  });

  it('scores a destination closure at 25 points', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'ORD',
      destinationHub: 'SFO',
      timeZone: 'America/Chicago',
      destinationFaa: { closure: true },
    });

    expect(componentPoints(result, 'destination-faa-closure')).toBe(25);
    expect(result.factors).toContain('Airport closed at SFO');
  });

  // --- Hub-specific LIFR weights (the operational facts the AI system prompt cites) ---

  it('weights SFO origin LIFR at 14 with single-stream wording', () => {
    const result = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'SFO',
      destinationHub: 'ORD',
      timeZone: 'America/Los_Angeles',
      originWeather: { fltCat: 'LIFR' },
    });

    expect(componentPoints(result, 'origin-weather-lifr')).toBe(14);
    expect(result.factors.some((f) => f.includes('single-stream'))).toBe(true);
  });

  it('weights EWR origin LIFR at 12 and a generic hub at 10', () => {
    const ewr = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'EWR',
      destinationHub: 'ORD',
      timeZone: 'America/New_York',
      originWeather: { fltCat: 'LIFR' },
    });
    const iah = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'IAH',
      destinationHub: 'ORD',
      timeZone: 'America/Chicago',
      originWeather: { fltCat: 'LIFR' },
    });

    expect(componentPoints(ewr, 'origin-weather-lifr')).toBe(12);
    expect(componentPoints(iah, 'origin-weather-lifr')).toBe(10);
  });

  it('fires the compound-severe signal only at three or more severe signals', () => {
    const twoSevere = computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'EWR',
      destinationHub: 'ORD',
      timeZone: 'America/New_York',
      originFaa: { groundStop: true },
      originWeather: { level: 'severe', reasons: ['thunderstorms'] },
    });

    expect(twoSevere.factors).not.toContain('Multiple severe disruptions compounding');
    expect(componentPoints(twoSevere, 'compound-severe')).toBeNull();
  });

  // --- getLocalHour ICU midnight quirk (hour="24") ---

  it('normalizes an ICU hour="24" midnight so it is not scored as late evening', () => {
    const spy = vi.spyOn(Date.prototype, 'toLocaleTimeString').mockReturnValue('24');
    try {
      const result = computeDelayRiskModel({
        nowMs: Date.parse('2026-03-18T05:00:00Z'),
        scheduledTime: '2026-03-19T06:00:00Z',
        originHub: 'ORD',
        destinationHub: 'DEN',
        timeZone: 'America/Chicago',
      });

      expect(result.factors).not.toContain('Late evening - high cascade risk');
      expect(componentPoints(result, 'time-of-day')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});

// Dec 2026: the FAA factor labels lead with the typical figure. A program the FAA listed as
// "avg 43 min, max 9 h 47 min" read "(up to 587m)", and the AI explanation repeated it as "up to
// about 10 hours". Only the words changed: every case below checks the points are as before.
describe('FAA factor labels lead with the typical figure', () => {
  const scoreWith = (originFaa, destinationFaa) =>
    computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'DEN',
      destinationHub: 'PHX',
      timeZone: 'America/Denver',
      originFaa,
      destinationFaa,
    });
  const component = (result, id) => result.components.find((c) => c.id === id);

  it('a ground delay program with an average reads "(avg Nm)", scored on its maximum as before', () => {
    const phx = {
      groundDelay: true,
      avgDelay: 43,
      maxDelay: 587,
      programs: [{ type: 'ground_delay', avgDelay: 43, maxDelay: 587 }],
    };
    const gdp = component(scoreWith(null, phx), 'destination-faa-gdp');
    expect(gdp.factor).toBe('Ground delay program at PHX (avg 43m)');
    expect(gdp.points).toBe(20); // 12 for a destination program + 8 for a window of 90 min or more
  });

  it('a ground delay program with only a maximum still reads "(up to Nm)"', () => {
    const gdp = component(scoreWith({ groundDelay: true, avgDelay: null, maxDelay: 120 }), 'origin-faa-gdp');
    expect(gdp.factor).toBe('Ground delay program at DEN (up to 120m)');
    expect(gdp.points).toBe(24);
  });

  it("a program's own average is used, not the airport's worst across its programs", () => {
    // The airport-level avgDelay (60) is the departure delay's; the program lists none of its own.
    const den = {
      groundDelay: true,
      departureDelay: true,
      avgDelay: 60,
      minDelay: 16,
      maxDelay: 75,
      programs: [
        { type: 'ground_delay', avgDelay: null, maxDelay: 75 },
        { type: 'departure_delay', avgDelay: 60, minDelay: 16, maxDelay: 30 },
      ],
    };
    const gdp = component(scoreWith(den), 'origin-faa-gdp');
    expect(gdp.factor).toBe('Ground delay program at DEN (up to 75m)');
    expect(gdp.points).toBe(20);
  });

  it('departure delays with a minimum and a maximum read as the range', () => {
    const den = {
      departureDelay: true,
      minDelay: 16,
      maxDelay: 30,
      programs: [{ type: 'departure_delay', minDelay: 16, maxDelay: 30 }],
    };
    const dep = component(scoreWith(den), 'origin-faa-dep');
    expect(dep.factor).toBe('Departure delays at DEN (16-30m)');
    expect(dep.points).toBe(10);
  });

  it('departure delays with only a maximum still read "(up to Nm)"', () => {
    const dep = component(scoreWith({ departureDelay: true, maxDelay: 45 }), 'origin-faa-dep');
    expect(dep.factor).toBe('Departure delays at DEN (up to 45m)');
    expect(dep.points).toBe(13);
  });

  it('arrival delays read as the range from the flat fields when there is no program list', () => {
    const arr = component(scoreWith(null, { arrivalDelay: true, minDelay: 31, maxDelay: 45 }), 'destination-faa-arr');
    expect(arr.factor).toBe('Arrival delays at PHX (31-45m)');
    expect(arr.points).toBe(8);
  });

  it('a range whose ends are equal or reversed falls back to "(up to Nm)"', () => {
    const same = component(scoreWith(null, { arrivalDelay: true, minDelay: 30, maxDelay: 30 }), 'destination-faa-arr');
    expect(same.factor).toBe('Arrival delays at PHX (up to 30m)');
  });

  it('a label with no figures has no brackets', () => {
    const gdp = component(scoreWith({ groundDelay: true }), 'origin-faa-gdp');
    expect(gdp.factor).toBe('Ground delay program at DEN');
    expect(gdp.points).toBe(16);
  });
});
