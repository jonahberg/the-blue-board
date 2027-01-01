import { describe, expect, it } from 'vitest';
import { greatCirclePoints, haversineNm } from '../src/lib/geo.js';
import { compareSwimRoutes, swimRouteLine } from '../src/lib/swim-route.js';

// Synthetic traversals shaped like TFMS flightTraversalData2 after parsing.
const a = { lat: 40, lon: -107 };
const b = { lat: 40, lon: -105 };
const c = { lat: 40, lon: -103 };
const d = { lat: 40, lon: -101 };
const e = { lat: 40, lon: -99 };
const north = { lat: 41.5, lon: -103 };
const start = Date.UTC(2026, 11, 30, 21);
const timed = points => points.map((point, i) => ({ ...point, time: start + i * 600_000 }));

describe('compareSwimRoutes', () => {
  it('measures signed mileage from the common start and locates the changed section', () => {
    const oldPlan = [a, b, c, d, e];
    const newPlan = [b, north, d, e];
    const change = compareSwimRoutes(oldPlan, newPlan);
    expect(change).toMatchObject({
      changed: true, reason: 'route-change', previousRange: [1, 3], currentRange: [0, 2],
    });
    expect(change.previousNm).toBeCloseTo(3 * haversineNm(40, -105, 40, -103));
    expect(change.deltaNm).toBeCloseTo(change.currentNm - change.previousNm);
    expect(change.deltaNm).toBeGreaterThan(60);
    expect(compareSwimRoutes(newPlan, oldPlan).deltaNm).toBeCloseTo(-change.deltaNm);
  });

  it('distinguishes paths of nearly equal length on opposite sides of a corridor', () => {
    const change = compareSwimRoutes([a, north, e], [a, { lat: 38.5, lon: -103 }, e]);
    expect(Math.abs(change.deltaNm)).toBeLessThan(10);
    expect(change.maxDeviationNm).toBeGreaterThan(100);
    expect(change.changed).toBe(true);
  });

  it('recognizes a material detour under 50 NM wide, and a direct shortcut back', () => {
    const oldPlan = [b, c];
    const newPlan = [b, { lat: 40.75, lon: -104 }, c];
    const result = compareSwimRoutes(oldPlan, newPlan);
    expect(result.maxDeviationNm).toBeLessThan(50);
    expect(result.deltaNm).toBeGreaterThan(30);
    expect(result.changed).toBe(true);
    expect(compareSwimRoutes(newPlan, oldPlan).changed).toBe(true);
  });

  it('ignores passed fixes, rounded coordinates, fix names and re-timing', () => {
    const next = [{ ...c, lon: -102.99, fix: 'POINT' }, d, e];
    const change = compareSwimRoutes(timed([a, north, c, d, e]), timed(next));
    expect(change).toMatchObject({ changed: false, reason: 'minor', currentRange: null });
    expect(Math.abs(change.deltaNm)).toBeLessThan(1);
    expect(compareSwimRoutes([a, b, c, d], [b, c, d]).deltaNm).toBe(0);
  });

  it('compares only the remaining part when absolute times are known', () => {
    const oldPlan = timed([a, b, c, d, e]), newPlan = timed([a, b, north, d, e]);
    const result = compareSwimRoutes(oldPlan, newPlan, start + 3 * 600_000);
    expect(result).toMatchObject({ changed: false, deltaNm: 0, reason: 'minor' });
    expect(compareSwimRoutes(oldPlan, newPlan, start + 4 * 600_000).reason).toBe('no-overlap');
  });

  it('uses the later passage through a repeated fix when earlier points fall off', () => {
    const result = compareSwimRoutes([a, b, north, b, d, e], [b, d, e]);
    expect(result).toMatchObject({ changed: false, deltaNm: 0, reason: 'minor' });
  });

  it('does not turn missing overlap or a different endpoint into an alert', () => {
    expect(compareSwimRoutes([a, b, e], [c, d, e]))
      .toMatchObject({ changed: false, reason: 'no-overlap', deltaNm: null });
    expect(compareSwimRoutes([a, b, c], [a, north, e]))
      .toMatchObject({ changed: false, reason: 'different-endpoint', deltaNm: null });
  });

  it('ignores small bends and extra samples along a polar great circle', () => {
    expect(compareSwimRoutes([a, c, e], [a, { ...c, lat: 40.35 }, e]).changed).toBe(false);
    const points = greatCirclePoints(57, 155, 58, -150, 20).map(([lat, lon]) => ({ lat, lon }));
    const change = compareSwimRoutes([points[0], points.at(-1)], points);
    expect(change.changed).toBe(false);
    expect(change.maxDeviationNm).toBeCloseTo(0, 6);
    expect(change.deltaNm).toBeCloseTo(0, 6);
  });

  it('rejects malformed plans instead of bridging across gaps', () => {
    for (const points of [null, [], [a], [a, a], [a, null, b], [a, { fix: 'POINT' }, b],
      [a, { lat: 91, lon: -112 }, b], [a, { lat: 41, lon: 181 }], [a, { lat: 0, lon: 0 }, b],
      [a, { lat: NaN, lon: -102 }, b], [a, { lat: '40', lon: -102 }, b], timed([a, b]).reverse(),
      [a, { ...b, time: Infinity }], [{ lat: 0, lon: 90 }, { lat: 0, lon: -90 }],
      [...Array(512).fill(b), c]]) {
      expect(compareSwimRoutes(points, [a, b])).toMatchObject({ changed: false, reason: 'invalid' });
      expect(swimRouteLine(points)).toEqual([]);
    }
  });
});

describe('swimRouteLine', () => {
  it('keeps the planned turn, removes duplicate points and never fabricates a live position', () => {
    const points = Object.freeze(timed([a, b, b, north, d]));
    const line = swimRouteLine(points, start + 600_000);
    expect(line[0]).toEqual([40, -105]);
    expect(line.filter(([lat, lon]) => lat === 40 && lon === -105)).toHaveLength(1);
    expect(line).toContainEqual([north.lat, north.lon]);
    expect(line.at(-1)).toEqual([d.lat, d.lon]);
    expect(swimRouteLine(points, start + 4 * 600_000)).toEqual([]);
  });

  it('uses the short path across the date line without changing input longitudes', () => {
    const points = [{ lat: 52, lon: 178 }, { lat: 52, lon: -179 }, { lat: 53, lon: -176 }];
    const line = swimRouteLine(points);
    expect(line.length).toBeGreaterThan(3);
    expect(line.at(-1)).toEqual([53, 184]);
    expect(points[2].lon).toBe(-176);
    expect(line.every(([, lon]) => lon >= 178 && lon <= 184)).toBe(true);
  });
});
