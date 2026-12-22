// A saved connection must never hide the news it is watched for: a cancellation on an old board,
// a small schedule change, or a diversion.
import { describe, expect, it } from 'vitest';
import { subscriptionWatches } from '../api/_watch-connection.ts';
import { evaluateWatch } from '../api/_watch-diff.ts';
import { mergeFr24IntoSchedule } from '../api/flight-times.ts';
import { connectionOutlook } from '../src/lib/connection-outlook.js';
import { findWatchedConnections } from '../src/lib/connection-pairing.js';
import { bookedConnectionLeg, matchesConnectionPin } from '../src/lib/connection-watch.js';
import { rankRecoveryOptions } from '../src/lib/recovery-options.js';

const NOW = Date.parse('2026-12-22T20:00:00Z');
const MIN = 60_000;
const iso = (min) => new Date(NOW + min * MIN).toISOString();
const sec = (min) => (NOW + min * MIN) / 1000;
const leg = (flight, from, to, dep, arr, ageMin, over = {}) => ({
  success: true, flight, status: 'scheduled', boardUpdatedAt: NOW - ageMin * MIN,
  origin: { iata: from }, destination: { iata: to },
  departure: { gate: { scheduled: iso(dep) }, takeoff: {} },
  arrival: { gate: { scheduled: iso(arr) }, landing: {} }, ...over,
});
const canceled = { cancelled: true, status: 'canceled' };
const conn = (a, b) => ({ hub: 'ORD', inbound: { w: { flight: 'UA1' }, td: a }, outbound: { w: { flight: 'UA2' }, td: b } });
const read = (c) => connectionOutlook({ conn: c, feedFreshness: 'live', nowMs: NOW });

describe('an old board', () => {
  it('still reports a canceled onward flight, with backups while the arrival is current', () => {
    const c = conn(leg('UA1', 'LGA', 'ORD', -60, 60, 5), leg('UA2', 'ORD', 'DEN', 150, 300, 118, canceled));
    expect(read(c)).toMatchObject({ level: 'disrupted', title: 'UA2 cancelled', canRecover: true });
    expect(rankRecoveryOptions({ conn: c, boards: {}, nowMs: NOW }).reason ?? '').not.toContain('Confirm your gate times');
  });

  it('reports the cancellation but offers no backup against an old arrival time', () => {
    const c = conn(leg('UA1', 'LGA', 'ORD', -60, 60, 118), leg('UA2', 'ORD', 'DEN', 150, 300, 118, canceled));
    expect(read(c)).toMatchObject({ level: 'disrupted', canRecover: false, arrivalMs: null });
    expect(read(c).departureMs).toBe(NOW + 150 * MIN);
  });

  it('still reports a canceled inbound, and still refuses to score a layover', () => {
    const onward = leg('UA2', 'ORD', 'DEN', 270, 400, 5);
    expect(read(conn(leg('UA1', 'LGA', 'ORD', 60, 180, 118, canceled), onward)))
      .toMatchObject({ level: 'disrupted', title: 'UA1 cancelled', canRecover: false });
    expect(read(conn(leg('UA1', 'LGA', 'ORD', 60, 180, 118), onward)).level).toBe('unknown');
  });
});

describe('a saved leg', () => {
  const pin = { dep: sec(120), route: 'ORD→DEN' };
  const watch = { flight: 'UA2', legDep: iso(120), legOrigin: 'ORD', legDest: 'DEN', legDate: '2026-12-22', phase: 'scheduled', delayBucket: 0 };

  it('keeps its alerts when the schedule moves five minutes', () => {
    const answer = leg('UA2', 'ORD', 'DEN', 125, 300, 5, canceled);
    const plain = evaluateWatch(watch, answer, NOW);
    const pinned = evaluateWatch({ ...watch, pin }, answer, NOW);
    expect(plain.notify).toBe(true);
    expect(pinned).toMatchObject({ notify: true, title: plain.title });
  });

  it('keeps its alert state when the browser subscribes again after a retime', () => {
    const pair = { inbound: { flight: 'UA1', dep: sec(-60), route: 'LGA→ORD' }, outbound: { flight: 'UA2', ...pin } };
    const list = [{ flight: 'UA1' }, { flight: 'UA2' }];
    const moved = { ...watch, pin, legDep: iso(125), delayBucket: 60 };
    const [, again] = subscriptionWatches(list, [{ flight: 'UA1' }, moved], pair);
    expect(again).toMatchObject({ legDep: iso(125), delayBucket: 60, phase: 'scheduled' });
    expect(evaluateWatch(again, leg('UA2', 'ORD', 'DEN', 125, 300, 5, canceled), NOW).notify).toBe(true);
    const [, other] = subscriptionWatches(list, [{ flight: 'UA1' }, { ...moved, legDep: iso(300) }], pair);
    expect(other.legDep).toBeUndefined();
  });

  it('rejects another departure, route or flight', () => {
    expect(matchesConnectionPin(leg('UA2', 'ORD', 'DEN', 241, 400, 5), 'UA2', pin.dep, pin.route)).toBe(false);
    expect(matchesConnectionPin(leg('UA2', 'ORD', 'SFO', 120, 400, 5), 'UA2', pin.dep, pin.route)).toBe(false);
    expect(matchesConnectionPin(leg('UA3', 'ORD', 'DEN', 120, 300, 5), 'UA2', pin.dep, pin.route)).toBe(false);
    expect(matchesConnectionPin(leg('UA2', 'IAH', 'MKE', 120, 300, 5, { diverted: true }), 'UA2', pin.dep, pin.route)).toBe(false);
    expect(matchesConnectionPin({ ...leg('UA2', 'ORD', 'DEN', 120, 300, 5), departure: {} }, 'UA2', pin.dep, pin.route)).toBe(false);
  });

  it('reports a diversion the tracker supplies, on the pair it breaks', () => {
    const answer = mergeFr24IntoSchedule(leg('UA1', 'LGA', 'ORD', -120, 10, 5, { status: 'departed' }), {
      origin: { iata: 'LGA' }, destination: { iata: 'MKE', tz: '' }, departure: { takeoff: { actual: iso(-110) } },
      arrival: { landing: { actual: iso(-5) } }, diverted: true, status: 'landed',
    });
    expect(answer.destination.iata).toBe('MKE');
    expect(matchesConnectionPin(answer, 'UA1', sec(-120), 'LGA→ORD')).toBe(true);
    const inbound = bookedConnectionLeg(answer, 'LGA→ORD');
    expect(inbound.destination).toMatchObject({ iata: 'ORD', tz: 'America/Chicago' });
    const [pair] = findWatchedConnections([{ flight: 'UA1' }, { flight: 'UA2' }], [inbound, leg('UA2', 'ORD', 'DEN', 90, 240, 5)], ['ORD']);
    expect(read(pair)).toMatchObject({ level: 'disrupted', title: 'UA1 diverted', canRecover: false });
  });
});
