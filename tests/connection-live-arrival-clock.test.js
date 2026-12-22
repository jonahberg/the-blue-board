// An airborne inbound's arrival time comes from its live position. The connection verdict must be
// dated by that position, not by an arrivals board the refresh job reaches every few hours.
import { describe, expect, it } from 'vitest';
import { computeConnectionRisk, gateObservation } from '../src/lib/connection-pairing.js';
import { parseFr24Feed } from '../src/lib/feed-health.js';
import { reconcileLiveArrival } from '../src/lib/my-flights.js';

const NOW = Date.parse('2026-12-22T19:55:00Z');
const MIN = 60_000;
const iso = (min) => new Date(NOW + min * MIN).toISOString();
const OLD = NOW - 118 * MIN;

/** MCO→DEN over Kansas, about 300 nm out at 450 kt: 40 min to fly plus the 10 min allowance. */
const live = (over = {}) => ({
  flightIATA: 'UA1520', origin: 'MCO', dest: 'DEN', lat: 38.5, lon: -98.4,
  spd: 450 / 1.944, alt: 11000, vr: 0, onGround: false, positionEstimated: false,
  positionAt: NOW - 20_000, ...over,
});
const inbound = (over = {}) => ({
  success: true, flight: 'UA1520', status: 'en-route', boardUpdatedAt: OLD,
  origin: { iata: 'MCO', terminal: 'B' }, destination: { iata: 'DEN', terminal: 'B' },
  departure: { gate: { scheduled: iso(-125), estimated: iso(-120), actual: '' }, takeoff: { actual: iso(-120) } },
  arrival: { gate: { scheduled: iso(75), estimated: iso(52), actual: '' }, landing: { actual: '' } },
  ...over,
});
const outbound = (depMin, readAt = NOW - 10 * MIN) => ({
  success: true, flight: 'UA2013', status: 'scheduled', boardUpdatedAt: readAt,
  origin: { iata: 'DEN', terminal: 'B' }, destination: { iata: 'SEA', terminal: 'A' },
  departure: { gate: { scheduled: iso(depMin), estimated: iso(depMin), actual: '' }, takeoff: { actual: '' } },
  arrival: { gate: { scheduled: iso(depMin + 170), estimated: '', actual: '' }, landing: { actual: '' } },
});
const verdict = (row, out, td = inbound()) => computeConnectionRisk({
  hub: 'DEN', outbound: { w: { flight: 'UA2013' }, td: out },
  inbound: { w: { flight: 'UA1520' }, td: reconcileLiveArrival(td, row, NOW) },
}, NOW).risk;

describe('the live position dates the arrival', () => {
  it('scores an airborne inbound whose arrivals board is two hours old', () => {
    expect(verdict(live(), outbound(160))).toBe('SAFE');
    expect(['HIGH', 'MISSED']).toContain(verdict(live(), outbound(60)));
  });

  it('scores the live estimate, not the old board time, even when the two are close', () => {
    const td = inbound();
    const result = reconcileLiveArrival(td, live(), NOW);
    expect(result.arrival.etaSource).toBe('live');
    expect(result.arrival.gate.estimated).not.toBe(td.arrival.gate.estimated);
    expect(gateObservation(result, 'arrival')).toBe(NOW - 20_000);
    // The departure still carries the board's clock, and the cached answer is untouched.
    expect(gateObservation(result, 'departure')).toBe(OLD);
    expect(td).toEqual(inbound());
  });

  it('keeps a current board estimate that agrees with the sky', () => {
    const td = inbound({ boardUpdatedAt: NOW - 20 * MIN });
    expect(reconcileLiveArrival(td, live(), NOW)).toBe(td);
  });

  it('stays out of date without a recent, real position', () => {
    expect(verdict(null, outbound(160))).toBe('STALE');
    expect(verdict(live({ positionAt: NOW - 6 * MIN }), outbound(160))).toBe('STALE');
    expect(verdict(live({ positionAt: undefined }), outbound(160))).toBe('STALE');
    expect(verdict(live({ positionEstimated: true }), outbound(160))).toBe('STALE');
  });

  it('never freshens the onward departure', () => {
    expect(verdict(live(), outbound(160, OLD))).toBe('STALE');
  });
});

it('reads the time of each position from the feed row', () => {
  const row = ['A1', 38.5, -98.4, 270, 36000, 450, '', 'F-KDEN1', 'A21N', 'N14507', 1797969784, 'MCO', 'DEN', 'UA1520', 0, 0, 'UAL1520', 0, 'UAL'];
  expect(parseFr24Feed({ a: row })[0].positionAt).toBe(1797969784000);
  expect(parseFr24Feed({ a: row.with(10, 0) })[0]).not.toHaveProperty('positionAt');
});
