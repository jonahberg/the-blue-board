import { describe, expect, it } from 'vitest';
import { createSwimReplay } from '../src/lib/swim-replay.js';

const min = 60000;
const zero = Date.UTC(2026, 11, 30, 22);
const t = minutes => zero + minutes * min;
const point = { lat: 36, lon: -115, speedKt: 410, at: t(0) };
const row = ['UA123', 'DEN', 'LAX', t(-90) / min, t(30) / min, t(45) / min];
function event(m, values) {
  return { ref: '1', callsign: 'UAL123', origin: 'KDEN', destination: 'KLAX', igtd: t(-90),
    sourceAt: t(m), receivedAt: t(m), kind: 'trackInformation', ...values };
}
const track = event(0, { position: point, eta: t(30) });
const touchdown = event(31, { runwayArrival: t(30) });
const gate = event(46, { gateInAt: t(45) });
function replay(...events) {
  const replay = createSwimReplay();
  for (const item of events) replay.add(item);
  return replay.summary([row]);
}

describe('United TFMS replay', () => {
  it('keeps runway truth and gate truth separate, even in different messages', () => {
    const result = replay(track, touchdown, gate);
    const arrivals = result.minutesBeforeLanding[30];
    expect(arrivals.tfmsRunway.meanAbsoluteMin).toBe(0);
    expect(arrivals.gate.tfmsPlusTaxi.meanAbsoluteMin).toBe(5);
    expect(arrivals.gate.tfmsPlus15.meanAbsoluteMin).toBe(0);
    expect(result.history.matched).toBe(1);
    const check = result.history.minutesBeforeScheduledGate[30];
    expect(check.late15).toBe(1);
    expect(check.tfmsPlusTaxi.late15Detected).toBe(0);
    expect(check.tfmsPlus15.late15Detected).toBe(1);
    expect(check.crossCheck.gateDifferenceOver5).toBe(0);
    expect(replay(track, touchdown).minutesBeforeLanding[30].gate.pairs).toBe(0);
    expect(replay(track, gate).hubLandings).toBe(0);
  });

  it('does not look ahead, including a backdated correction received after cutoff', () => {
    const later = event(1, { position: { ...point, at: t(0) }, sourceAt: t(0), eta: t(90) });
    expect(replay(track, later, touchdown).minutesBeforeLanding[30].tfmsRunway.meanAbsoluteMin).toBe(0);
    for (const bad of [later, { ...track, sourceAt: t(1) }, { ...track, position: { ...point, at: t(1) } },
      { ...track, position: { ...point, at: t(-3) } }]) {
      expect(replay(bad, touchdown).minutesBeforeLanding[30].runwayPairs).toBe(0);
    }
    expect(() => replay(touchdown, track)).toThrow(/chronological/);
  });

  it('retains expired, missing and implausible ETAs as baseline ties', () => {
    for (const eta of [undefined, t(-3), t(840)]) {
      const { gate: result, runwayPairs } = replay({ ...track, eta }, touchdown, gate).minutesBeforeLanding[30];
      expect(runwayPairs).toBe(0);
      expect(result.baselineFallbacks).toBe(1);
      expect(result.tfmsPlusTaxi).toEqual(result.directPlus15);
    }
  });

  it('only uses earlier completed taxi observations at this airport, once each', () => {
    const taxis = Array.from({ length: 5 }, (_, i) => event(-1, {
      ref: String(i + 10), runwayArrival: t(-17), gateInAt: t(-2),
    }));
    const mae = events => replay(...events, touchdown, gate).minutesBeforeLanding[30].gate.tfmsPlusTaxi.meanAbsoluteMin;
    expect(mae([...taxis, track])).toBe(0);
    expect(mae([...taxis.slice(0, 4), taxis[0], track])).toBe(5);
    expect(mae([track, ...taxis.map(e => ({ ...e, receivedAt: t(1) }))])).toBe(5);
    expect(mae([...taxis.map(e => ({ ...e, destination: 'KORD' })), track])).toBe(5);
  });

  it('does not join by callsign alone or silently reassign an ambiguous leg', () => {
    const duplicate = { ...track, ref: '2' };
    expect(replay(track, duplicate).history.matched).toBe(0);
    expect(replay(track, { ...duplicate, destination: 'KORD' }).history.matched).toBe(1);
    expect(replay({ ...track, igtd: t(-114) }).history.matched).toBe(0);
    expect(replay(track, { ...track, destination: 'LAX' }).tracked).toBe(1);
    for (const change of [{ destination: 'KSFO' }, { igtd: t(-1) }, { callsign: 'UAL543' }]) {
      expect(replay(track, { ...track, ...change }).tracked).toBe(0);
    }
    const single = createSwimReplay();
    single.add(track);
    expect(single.summary([row, row]).history.matched).toBe(0);
    expect(JSON.stringify(single.summary())).not.toContain('UAL123');
  });

  it('counts route availability by observation time and distinguishes amendments from detours', () => {
    const points = [{ lat: 38, lon: -105 }, { lat: 37, lon: -111 }, { lat: 34, lon: -118 }];
    const plan = event(-1, { points, kind: 'flightPlanAmendmentInformation' });
    const next = event(1, { points: [points[0], { lat: 42, lon: -112 }, points[2]] });
    const end = event(2, { position: { ...point, at: t(2) } });
    expect(replay(plan, track, next)).toMatchObject({ withGeometry: 1, withAmendment: 1, withMaterialPlanChange: 0 });
    expect(replay(plan, track, next, end).withMaterialPlanChange).toBe(1);
    expect(replay(plan, track, { ...next, sourceAt: t(-2) }, end).withMaterialPlanChange).toBe(0);
    expect(replay(track, next, end)).toMatchObject({ withGeometry: 1, geometryByFirstPosition: 0 });
  });
});
