import { expect, it } from 'vitest';
import { connectionOutlook, gateTimeMs } from '../src/lib/connection-outlook.js';
import { computeConnectionRisk, manualConnectionOutcome } from '../src/lib/connection-pairing.js';
import { computeDelayRiskModel } from '../src/lib/delay-risk.js';

const nowMs = Date.parse('2026-12-21T23:00:00Z');
const time = (minutes) => new Date(nowMs + minutes * 60_000).toISOString();
function pair() {
  const a = {
    origin: { iata: 'ALB' }, destination: { iata: 'ORD', terminal: '2' },
    departure: { gate: { scheduled: time(30) } }, arrival: { gate: { scheduled: time(150) } },
  };
  const b = {
    origin: { iata: 'ORD', terminal: '1' }, destination: { iata: 'LAX' },
    departure: { gate: { scheduled: time(250) } },
  };
  const { conn } = manualConnectionOutcome(a, b, 'UA1215', 'UA786');
  return { a, b, read: (opts = {}) => connectionOutlook({ conn, nowMs, feedFreshness: 'live', ...opts }) };
}

it('shows the booked gap, time gained/lost and planning margin as distinct quantities', () => {
  const { a, b, read } = pair();
  expect(read()).toMatchObject({ level: 'steady', scheduledMin: 100, gapMin: 100, walkMin: 8, marginMin: 17, changeMin: 0 });
  a.arrival.gate.estimated = time(166);
  expect(read()).toMatchObject({ level: 'watch', gapMin: 84, changeMin: -16, marginMin: 1 });
  a.arrival.gate.estimated = time(212);
  a.arrival.etaSource = 'live';
  expect(read()).toMatchObject({ level: 'urgent', gapMin: 38, canRecover: true, source: expect.stringMatching(/Live/) });
  b.departure.gate.estimated = time(310);
  expect(read()).toMatchObject({ level: 'watch', title: 'Relying on a delay', gapMin: 98, marginMin: 15 });
  a.arrival.gate.estimated = time(320);
  expect(read()).toMatchObject({ level: 'urgent', gapMin: -10, detail: expect.stringContaining('10 min after') });
});

it('warns before the arrival estimate changes, with no delay fiction in the gate math', () => {
  const { a, read } = pair();
  a.departure.gate.estimated = time(51);
  expect(read()).toMatchObject({ level: 'watch', detail: expect.stringContaining('21 min late'), gapMin: 100 });
  a.status = 'en-route';
  expect(read().level).toBe('steady'); // A past estimate cannot predict departure once airborne.
  a.departure.gate.actual = time(51);
  expect(read({ nowMs: Date.parse(time(60)) }).detail).toContain('left 21 min late');
  delete a.status;
  delete a.departure.gate.actual;
  delete a.departure.gate.estimated;
  const inbound = { lat: 43, lon: -73, spd: 180 };
  const risk = computeDelayRiskModel({
    scheduledTime: a.departure.gate.scheduled, originHub: 'ALB', originCoordinates: { lat: 42.75, lon: -73.8 },
    inboundFlight: inbound, nowMs,
  });
  const card = { risk, inbound };
  expect(read({ inboundCard: card })).toMatchObject({
    level: 'watch', detail: expect.stringContaining('turnaround'), gapMin: 100, canRecover: true,
  });
  expect(read({ inboundCard: card, feedFreshness: 'stale' }).level).toBe('steady');
  a.departure.takeoff = { actual: time(-4) };
  expect(read({ inboundCard: card }).level).toBe('steady');
});

it('uses an actual gate arrival over an old estimate, and does not assume the passenger missed a departure', () => {
  const { a, b, read } = pair();
  a.arrival.gate.estimated = time(212);
  a.arrival.gate.actual = time(160);
  expect(gateTimeMs(a.arrival.gate)).toBe(Date.parse(time(160)));
  expect(read({ nowMs: Date.parse(time(170)) })).toMatchObject({ gapMin: 90, marginMin: 7, level: 'steady' });
  b.departure.gate.actual = time(253);
  expect(read({ nowMs: Date.parse(time(255)) })).toMatchObject({ level: 'departed', canRecover: false, gapMin: null });
  a.arrival.gate.actual = time(254);
  expect(read({ nowMs: Date.parse(time(255)) })).toMatchObject({ level: 'departed', canRecover: true });
});

it('offers onward options for an outbound cancellation but never assumes arrival after a diversion', () => {
  const { a, b, read } = pair();
  b.status = 'Gate closed';
  expect(read()).toMatchObject({ level: 'urgent', canRecover: true });
  b.status = 'canceled_uncertain';
  expect(read().level).toBe('unknown');
  b.status = 'canceled';
  expect(read()).toMatchObject({ level: 'disrupted', canRecover: true, gapMin: null });
  a.status = 'canceled_uncertain';
  expect(read()).toMatchObject({ level: 'disrupted', canRecover: false, arrivalMs: null });
  a.status = 'landed';
  a.diverted = true;
  expect(read()).toMatchObject({ level: 'disrupted', canRecover: false, arrivalMs: null });
});

it('never treats a lost update, a different leg or a stale position as a fresh, reassuring arrival', () => {
  const { a, read } = pair();
  expect(read({ outboundCard: { failures: 1 } }).level).toBe('unknown');
  expect(read({ inboundCard: { otherLegNote: 'Other leg' } }).level).toBe('unknown');
  a.arrival.etaSource = 'live';
  a.arrival.gate.estimated = time(180);
  expect(read({ feedFreshness: 'stale' })).toMatchObject({ level: 'unknown', canRecover: false });
  delete a.arrival.etaSource;
  delete a.arrival.gate.estimated;
  a.arrival.landing = { actual: time(-2) };
  expect(read().level).toBe('unknown');
  a.arrival.gate.scheduled = null;
  expect(read()).toMatchObject({ level: 'unknown', marginMin: null, gapMin: null, scheduledMin: null });
});

it('distinguishes inconsistent and overdue gate reports from confirmed departures', () => {
  const { a, b, read } = pair();
  a.arrival.gate.actual = time(-15);
  b.departure.gate.actual = time(10);
  expect(read()).toMatchObject({ level: 'unknown', canRecover: false });
  delete b.departure.gate.actual;
  b.departure.gate.estimated = time(-1);
  expect(read()).toMatchObject({ level: 'unknown', detail: expect.stringContaining('can’t confirm') });
  const outboundCard = { liveFlight: { onGround: false } };
  expect(read({ outboundCard, feedFreshness: 'stale' }).level).toBe('unknown');
  expect(read({ outboundCard }).level).toBe('departed');
  b.departure.takeoff = { actual: time(-1) };
  expect(read()).toMatchObject({ level: 'departed', canRecover: false });
});

it('keeps cached or future board clocks from producing a confident outlook', () => {
  const { a, b, read } = pair();
  a.boardUpdatedAt = nowMs - 61 * 60_000;
  expect(read()).toMatchObject({ level: 'unknown', canRecover: false });
  a.boardUpdatedAt = nowMs;
  b.boardUpdatedAt = nowMs + 6 * 60_000;
  expect(read().level).toBe('unknown');
  b.boardUpdatedAt = nowMs - 60_000;
  expect(read().level).toBe('steady');
});

it('judges the same gate readings for the initial check and a saved trip', () => {
  const { a, b, read } = pair();
  const { conn } = manualConnectionOutcome(a, b, 'UA1215', 'UA786');
  const old = nowMs - 71 * 60_000;
  a.boardUpdatedAt = b.boardUpdatedAt = old;
  a.gateUpdatedAt = { departure: old, arrival: nowMs };
  b.gateUpdatedAt = { departure: nowMs, arrival: old };
  expect(read().level).toBe('steady');
  expect(computeConnectionRisk(conn, nowMs).risk).toBe('SAFE');
  b.gateUpdatedAt.departure = old;
  expect(read().level).toBe('unknown');
  expect(computeConnectionRisk(conn, nowMs)).toMatchObject({ risk: 'STALE', hasData: false, connectionMin: null });
});
