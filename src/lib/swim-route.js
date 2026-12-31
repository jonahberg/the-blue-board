// Geometry only. A TFMS traversal describes a planned path. It isn't a flown track,
// a clearance, a diversion notice or evidence of any change to a gate time.
import { bearing, greatCirclePoints, haversineNm, normalizeLonContinuity } from './geo.js';

/** @typedef {{lat: number, lon: number, fix?: string, time?: number}} SwimPoint */

const distance = (a, b) => haversineNm(a.lat, a.lon, b.lat, b.lon);
// TFMS rounds many coordinates to hundredths of a degree. A fix name alone is
// unreliable: there are also unnamed waypoints at airspace boundaries.
const samePoint = (a, b) => Math.abs(a.lat - b.lat) < 0.02 && distance(a, b) <= 1;

// Never bridge across a broken waypoint or sort the supplied route. A time, if
// known, must be epoch milliseconds. TFMS elapsedTime by itself isn't a clock.
function firstRemaining(points, asOfMs) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 512 ||
      !Number.isSafeInteger(asOfMs) || asOfMs < 0) return -1;
  let first = 0, lastTime = 0, length = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!Number.isFinite(p?.lat) || Math.abs(p.lat) > 90 ||
        !Number.isFinite(p.lon) || Math.abs(p.lon) > 180 || (p.lat === 0 && p.lon === 0)) return -1;
    if (p.time != null) {
      if (!Number.isSafeInteger(p.time) || p.time < lastTime) return -1;
      lastTime = p.time;
      if (p.time < asOfMs) first = i + 1;
    }
    if (i) {
      const step = distance(points[i - 1], p);
      // Reject a single near-antipodal jump. Its arc is ambiguous.
      if (step > 10000) return -1;
      length += step;
    }
  }
  // Bound interpolation work and reject degenerate or implausible traversals.
  return length > 0 && length <= 12000 ? first : -1;
}

/**
 * Continuous [latitude, longitude] line for a selected plan, with the same
 * longitude convention as LiveMap. Never invent a link to a live position.
 * @param {SwimPoint[]} points
 * @param {number} [asOfMs]
 * @returns {Array<[number, number]>}
 */
export function swimRouteLine(points, asOfMs = 0) {
  const first = firstRemaining(points, asOfMs);
  if (first < 0 || first >= points.length - 1) return [];
  const line = [[points[first].lat, points[first].lon]];
  for (let i = first + 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const steps = Math.ceil(distance(a, b) / 40);
    if (steps > 1) line.push(...greatCirclePoints(a.lat, a.lon, b.lat, b.lon, steps).slice(1, -1));
    if (steps) line.push([b.lat, b.lon]);
  }
  return line.length > 1 ? normalizeLonContinuity(line) : [];
}

function lengthNm(points, first) {
  let total = 0;
  for (let i = first + 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  return total;
}

function commonStart(previous, current, a, b) {
  const endA = previous.length - 1, endB = current.length - 1;
  if (a >= endA || b >= endB) return null;
  // A hold can visit the same fix twice. If one plan is the entire tail of
  // the other, use that alignment before looking for a shared fix from the front.
  let i = endA, j = endB;
  while (i > a && j > b && samePoint(previous[i - 1], current[j - 1])) { i--; j--; }
  if (i === a || j === b) return [i, j];
  for (j = b; j < endB; j++) {
    for (i = a; i < endA; i++) if (samePoint(previous[i], current[j])) return [i, j];
  }
  return null;
}

// Distance to the finite great-circle segment, including its endpoints. Comparing
// only to the nearest waypoint would mistake a resampled straight leg for a turn.
function toSegmentNm(p, a, b) {
  const radius = 3440.065; // same sphere as haversineNm
  const ap = distance(a, p), ab = distance(a, b);
  if (!ab || !ap) return ap;
  const angle = (bearing(a.lat, a.lon, p.lat, p.lon) - bearing(a.lat, a.lon, b.lat, b.lon)) * Math.PI / 180;
  const along = Math.atan2(Math.sin(ap / radius) * Math.cos(angle), Math.cos(ap / radius)) * radius;
  if (along <= 0) return ap;
  if (along >= ab) return distance(b, p);
  return Math.abs(Math.asin(Math.sin(ap / radius) * Math.sin(angle))) * radius;
}

function deviationNm(points, other) {
  let max = 0;
  for (const p of points) {
    let nearest = Infinity;
    for (let i = 1; i < other.length; i++) {
      nearest = Math.min(nearest, toSegmentNm(p, other[i - 1], other[i]));
      if (nearest <= max) break;
    }
    max = Math.max(max, nearest);
  }
  return max;
}

function skipped(reason) {
  return { changed: false, reason, previousNm: null, currentNm: null, deltaNm: null,
    maxDeviationNm: null, previousRange: null, currentRange: null };
}

/**
 * Shadow comparison of two successive plans for ONE independently matched leg.
 * Caller checks flight identity, airports, message order and status first.
 * Compare only from a shared waypoint to the same endpoint. A plan may drop
 * passed fixes or start at a new position. Without absolute times or a clipped
 * trace, the result refers to the plan as supplied, possibly including past legs.
 *
 * Distances are nautical miles. deltaNm is signed (current minus previous).
 * Ranges include both anchors in the original arrays, for highlighting changes.
 * @param {SwimPoint[]} previous
 * @param {SwimPoint[]} current
 * @param {number} [asOfMs]
 */
export function compareSwimRoutes(previous, current, asOfMs = 0) {
  const a = firstRemaining(previous, asOfMs), b = firstRemaining(current, asOfMs);
  if (a < 0 || b < 0) return skipped('invalid');
  let endA = previous.length - 1, endB = current.length - 1;
  if (!samePoint(previous[endA], current[endB])) return skipped('different-endpoint');
  const start = commonStart(previous, current, a, b);
  if (!start) return skipped('no-overlap');
  let [i, j] = start;
  const previousNm = lengthNm(previous, i), currentNm = lengthNm(current, j);
  const deltaNm = currentNm - previousNm;

  // Skip the shared prefix and suffix before doing point-to-path comparisons.
  while (i + 1 < endA && j + 1 < endB && samePoint(previous[i + 1], current[j + 1])) { i++; j++; }
  while (i + 1 < endA && j + 1 < endB && samePoint(previous[endA - 1], current[endB - 1])) { endA--; endB--; }
  const oldPart = previous.slice(i, endA + 1), newPart = current.slice(j, endB + 1);
  const maxDeviationNm = Math.max(deviationNm(oldPart, newPart), deviationNm(newPart, oldPart));
  // Trial thresholds, not FAA rules. A large lateral shift can leave mileage
  // unchanged. Small bends or extra samples alone should stay quiet.
  const changed = maxDeviationNm >= 50 || (maxDeviationNm >= 15 && Math.abs(deltaNm) >= 30);
  return {
    changed, reason: changed ? 'route-change' : 'minor',
    previousNm, currentNm, deltaNm, maxDeviationNm,
    previousRange: changed ? [i, endA] : null,
    currentRange: changed ? [j, endB] : null,
  };
}
