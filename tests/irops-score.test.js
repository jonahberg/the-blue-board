import { describe, it, expect } from 'vitest';
import {
  iropsScore, iropsScoreCls, iropsScoreLabel, iropsRateFloor, iropsHubRates, iropsDivisor,
  IROPS_MINOR_AT, IROPS_SIGNIFICANT_AT, IROPS_BANDS_TEXT, IROPS_DIVISOR_FLOOR,
  IROPS_BAND_DOWN_MARGIN, IROPS_BAND_LABEL, iropsBand, iropsBandHeld,
} from '../src/lib/irops-score.js';

describe('iropsScore (F017 weighting)', () => {
  it('returns 0 with no flights (never divides by zero)', () => {
    expect(iropsScore({ total: 0 })).toBe(0);
    expect(iropsScore({ cancellations: 3, total: 0 })).toBe(0);
    expect(iropsScore()).toBe(0);
  });

  it('weights a cancellation (x3) above any single delay', () => {
    const cancel = Number(iropsScore({ cancellations: 1, total: 100 }));
    const delay30to60 = Number(iropsScore({ delayed30: 1, delayed60: 0, total: 100 })); // 30-60 bucket, x1
    const delay60plus = Number(iropsScore({ delayed30: 1, delayed60: 1, total: 100 })); // 60m+, x2
    expect(cancel).toBe(3.0);
    expect(delay30to60).toBe(1.0);
    expect(delay60plus).toBe(2.0);
    // The incident-#1 invariant: a 61-min delay must NOT score as much as a cancellation.
    expect(delay60plus).toBeLessThan(cancel);
    expect(delay30to60).toBeLessThan(cancel);
  });

  it('does not double-count a 60m+ delay in the exclusive 30-60 bucket', () => {
    // delayed30 is cumulative (>30m includes >60m); the exclusive bucket must clamp at 0.
    expect(iropsScore({ delayed30: 2, delayed60: 3, total: 100 })).toBe((3 * 2 / 100 * 100).toFixed(1));
  });

  it('weights diversions x2', () => {
    expect(Number(iropsScore({ diversions: 1, total: 100 }))).toBe(2.0);
  });
});

describe('iropsScoreLabel / iropsScoreCls thresholds', () => {
  // v1.12.0 (Oct 3 2026): the bands moved from <5 / <15 to <20 / <40. Measured full-day scores,
  // Likely Canceled flights seen flying removed: Sat Oct 3 (calm) ≈ 18, Wed Sep 30 (66% D15) ≈ 23–27,
  // Fri Oct 2 (57%) ≈ 32–35, Thu Oct 1 (46%) ≈ 34–38 — all four read SIGNIFICANT under the old bands.
  // The Jul 3 2026 meltdown (151 cancellations, 17 ground stops) scored 56.7.
  it('pins the band constants', () => {
    expect(IROPS_MINOR_AT).toBe(20);
    expect(IROPS_SIGNIFICANT_AT).toBe(40);
  });

  it('labels at the 20 and 40 boundaries', () => {
    expect(iropsScoreLabel(0)).toBe('NORMAL OPERATIONS');
    expect(iropsScoreLabel(19.9)).toBe('NORMAL OPERATIONS');
    expect(iropsScoreLabel(20)).toBe('MINOR DISRUPTION');
    expect(iropsScoreLabel(39.9)).toBe('MINOR DISRUPTION');
    expect(iropsScoreLabel(40)).toBe('SIGNIFICANT DISRUPTION');
    expect(iropsScoreLabel(56.7)).toBe('SIGNIFICANT DISRUPTION'); // Jul 3 2026
  });

  it('classes at the 20 and 40 boundaries', () => {
    expect(iropsScoreCls(19.9)).toBe('low');
    expect(iropsScoreCls(20)).toBe('med');
    expect(iropsScoreCls(39.9)).toBe('med');
    expect(iropsScoreCls(40)).toBe('high');
  });

  it('a calm Saturday (≈18) is normal; the old SIGNIFICANT floor (15) is no longer disruption', () => {
    expect(iropsScoreLabel(18)).toBe('NORMAL OPERATIONS');
    expect(iropsScoreCls(15)).toBe('low');
    expect(iropsScoreLabel(35.3)).toBe('MINOR DISRUPTION'); // the Sep 26 audit's "SIGNIFICANT" reading
  });

  it('coerces the stringified toFixed score correctly', () => {
    const s = iropsScore({ cancellations: 8, total: 100 }); // "24.0" (string)
    expect(typeof s).toBe('string');
    expect(iropsScoreLabel(s)).toBe('MINOR DISRUPTION');
    expect(iropsScoreCls(s)).toBe('med');
    expect(iropsScoreCls('19.9')).toBe('low');
    expect(iropsScoreCls('40.0')).toBe('high');
  });

  it('states the bands in words for the tooltips, from the same constants', () => {
    expect(IROPS_BANDS_TEXT).toBe('Normal under 20 · Minor 20–40 · Significant 40+');
  });
});

describe('iropsDivisor (Dec 2026: the flights due so far, with a floor)', () => {
  it('divides by the flights due once there are enough of them', () => {
    expect(iropsDivisor(640, 1800)).toBe(640);
    expect(iropsDivisor(1800, 1800)).toBe(1800);
  });

  it('never divides by fewer than IROPS_DIVISOR_FLOOR flights, or every row when the boards hold fewer', () => {
    expect(IROPS_DIVISOR_FLOOR).toBe(200);
    expect(iropsDivisor(5, 1000)).toBe(200);
    expect(iropsDivisor(5, 150)).toBe(150);
    expect(iropsDivisor(0, 0)).toBe(0);
  });
});

describe('iropsBandHeld (Dec 2026: what the announcer and the brief act on)', () => {
  it('names the band of a reading, and none for a reading that is not a number', () => {
    expect(iropsBand(19.9)).toBe('normal');
    expect(iropsBand('20.0')).toBe('minor');
    expect(iropsBand(39.9)).toBe('minor');
    expect(iropsBand(40)).toBe('significant');
    expect(iropsBand(null)).toBeNull();
    expect(iropsBand('x')).toBeNull();
    expect(IROPS_BAND_LABEL).toEqual({ normal: 'NORMAL OPERATIONS', minor: 'MINOR DISRUPTION', significant: 'SIGNIFICANT DISRUPTION' });
  });

  it('moves up as soon as the index reaches a line, one band or two', () => {
    expect(iropsBandHeld('normal', 19.9)).toBe('normal');
    expect(iropsBandHeld('normal', 20)).toBe('minor');
    expect(iropsBandHeld('normal', 40)).toBe('significant');
    expect(iropsBandHeld('minor', 39.9)).toBe('minor');
    expect(iropsBandHeld('minor', 40)).toBe('significant');
  });

  it('moves down only once the index is the margin below the line (20 → 16, 40 → 36)', () => {
    expect(IROPS_BAND_DOWN_MARGIN).toBe(4);
    expect(iropsBandHeld('minor', 19.9)).toBe('minor');
    expect(iropsBandHeld('minor', 16.1)).toBe('minor');
    expect(iropsBandHeld('minor', 16)).toBe('normal');
    expect(iropsBandHeld('significant', 39.9)).toBe('significant');
    expect(iropsBandHeld('significant', 36.1)).toBe('significant');
    expect(iropsBandHeld('significant', 36)).toBe('minor');
    expect(iropsBandHeld('significant', 17)).toBe('minor');
    expect(iropsBandHeld('significant', 16)).toBe('normal');
  });

  it('with no band acted on yet, or none it knows, takes the reading; with no reading, keeps the band', () => {
    expect(iropsBandHeld(null, 18)).toBe('normal');
    expect(iropsBandHeld(undefined, 25)).toBe('minor');
    expect(iropsBandHeld('watch', 45)).toBe('significant');
    expect(iropsBandHeld('minor', NaN)).toBe('minor');
    expect(iropsBandHeld(null, null)).toBeNull();
  });
});

describe('iropsRateFloor (small-sample guard)', () => {
  it('withholds a rate below the floor (incident #3 phantom-rate case)', () => {
    // 1 cancel on a 4-flight board is not a "25% rate".
    expect(iropsRateFloor(4, 1)).toBe(false);
    expect(iropsRateFloor(9, 2)).toBe(false);
  });

  it('publishes once total >= 10 OR cancellations >= 3', () => {
    expect(iropsRateFloor(10, 0)).toBe(true);
    expect(iropsRateFloor(4, 3)).toBe(true);
  });
});

describe('iropsHubRates (the §24 rate-floor application)', () => {
  it('publishes counts AND rates once the hub clears the floor', () => {
    expect(iropsHubRates({ ORD: { total: 100, cancellations: 7, delayed60: 12 } })).toEqual({
      ORD: { cancellations: 7, total: 100, cancellationRate: 7, delayed60Rate: 12 },
    });
  });

  it('withholds only the RATES below the floor — the raw counts still ship', () => {
    // The incident-#3 case: 1 cancelled GUM flight on a 4-flight board is not "25%".
    expect(iropsHubRates({ GUM: { total: 4, cancellations: 1, delayed60: 1 } })).toEqual({
      GUM: { cancellations: 1, total: 4, cancellationRate: null, delayed60Rate: null },
    });
  });

  it('clears the floor on cancellations alone, even on a tiny board', () => {
    const rates = iropsHubRates({ GUM: { total: 4, cancellations: 3, delayed60: 0 } });
    expect(rates.GUM.cancellationRate).toBe(75);
    expect(rates.GUM.delayed60Rate).toBe(0);
  });

  it('skips a hub with no flights rather than dividing by zero', () => {
    expect(iropsHubRates({ NRT: { total: 0, cancellations: 0 } })).toEqual({});
    expect(iropsHubRates({ NRT: null })).toEqual({});
  });

  it('defaults missing counters to 0 and rounds each rate', () => {
    // 1/3 of 30 = 33.3…% → 33; delayed60 absent → 0.
    expect(iropsHubRates({ DEN: { total: 30, cancellations: 10 } })).toEqual({
      DEN: { cancellations: 10, total: 30, cancellationRate: 33, delayed60Rate: 0 },
    });
  });

  it('never throws on a missing or non-object payload', () => {
    expect(iropsHubRates(undefined)).toEqual({});
    expect(iropsHubRates(null)).toEqual({});
  });
});
