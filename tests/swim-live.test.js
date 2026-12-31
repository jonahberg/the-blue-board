import { describe, expect, it } from 'vitest';
import { createSwimLive } from '../src/lib/swim-live.js';

const time = '2026-11-12T13:14:00Z';
const now = Date.parse(time);
const wrap = xml => `<?xml version="1.0" encoding="UTF-8"?><ds:tfmDataService xmlns:ds="test">${xml}</ds:tfmDataService>`;
const batch = (...flights) => wrap(`<fltdOutput>${flights.join('')}</fltdOutput>`);
const flight = (kind, detail = '<qualifiedAircraftId><gufi>synthetic-secret</gufi></qualifiedAircraftId>') => `
  <fdm:fltdMessage flightRef="12345" acid="UAL567" depArpt="KLAX" arrArpt="ORD" sourceTimeStamp="${time}">
    <fdm:${kind}>${detail}</fdm:${kind}>
  </fdm:fltdMessage>`;
const track = flight('trackInformation', `
  <position><latitude><latitudeDecimal>39</latitudeDecimal></latitude>
  <longitude><longitudeDecimal>-105</longitudeDecimal></longitude></position>
  <timeAtPosition>${time}</timeAtPosition>
  <ncsmTrackData><eta etaType="ESTIMATED" timeValue="2026-11-12T13:15:00Z"/></ncsmTrackData>`);
const plan = flight('flightPlanInformation', `
  <qualifiedAircraftId><gufi>synthetic-secret</gufi></qualifiedAircraftId>
  <routeOfFlight legacyFormat="KLAX..PRIVATE..KORD"/>
  <ncsmRouteData><flightTraversalData2>
    <waypoint sequenceNumber="1" latitudeDecimal="39" longitudeDecimal="-105"/>
    <waypoint sequenceNumber="2" latitudeDecimal="41" longitudeDecimal="-87"/>
  </flightTraversalData2></ncsmRouteData>`);

describe('private live TFMS meter', () => {
  it('counts each delivery once, separates all three services and rejects malformed or unsupported input', () => {
    const live = createSwimLive();
    expect(live.snapshot(now).lastReceiptAgeMs).toBe(-1);
    for (const xml of [
      batch(track), wrap('<ns5:fiOutput><fiMessage>fltdOutput</fiMessage></ns5:fiOutput>'),
      wrap('<ns5:tfmsStatusOutput/>'), wrap('<unknown><fltdOutput/></unknown>'),
      '', undefined, '<fiOutput>', '<!DOCTYPE ds>' + track, ' '.repeat(2_097_152) + track,
    ]) live.accept(xml, now);
    live.accept(track, NaN);
    expect(live.snapshot(now + 350)).toMatchObject({
      deliveries: 10, flightDeliveries: 1, flowDeliveries: 1, statusDeliveries: 1,
      otherDeliveries: 1, droppedDeliveries: 6, ualEvents: 1, lastReceiptAgeMs: 350,
    });
  });

  it('counts distinct references with matching observations and never exposes strings or identifiers', () => {
    const live = createSwimLive();
    live.accept(batch(track, track, track.replace('12345', '12346'), track.replace('UAL', 'DAL')), now);
    live.accept(plan.replace('KLAX', 'LAX'), now);
    const result = live.snapshot(now);
    expect(result).toMatchObject({
      ualEvents: 4, positionFlights: 2, planFlights: 1, positionedWithPlan: 1, routeFlights: 1, etaFlights: 2,
    });
    expect(Object.values(result).every(Number.isSafeInteger)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/567|1234|secret|PRIVATE|LAX|ORD/);
    result.deliveries = -1;
    expect(live.snapshot(now).deliveries).toBe(2);
  });

  it('ages position, route, geometry and estimate independently, even with no new messages', () => {
    const live = createSwimLive();
    live.accept(batch(track, plan), now);
    expect(live.snapshot(now + 60_000)).toMatchObject({ etaFlights: 0, positionFlights: 1 });
    expect(live.snapshot(now + 120_000)).toMatchObject({
      positionFlights: 0, planFlights: 1, positionedWithPlan: 0, routeFlights: 1,
    });
    expect(live.snapshot(now + 6 * 3600_000)).toMatchObject({ planFlights: 0, routeFlights: 0 });
  });

  it('does not count a future, stale or delayed source or position as fresh', () => {
    for (const xml of [
      track.replace(time, '2026-11-12T13:15:00Z'),
      track.replace(time, '2026-11-12T13:00:00Z'),
      track.replace('>' + time, '>2026-11-12T13:00:00Z'),
      track.replace('>' + time, '>2026-11-12T13:15:00Z'),
    ]) {
      const live = createSwimLive();
      live.accept(xml, now);
      expect(live.snapshot(now).positionFlights).toBe(0);
    }
  });

  it('quarantines conflicts, arrivals and cancellations across late deliveries', () => {
    for (const terminal of [
      track.replace('ORD', 'DEN'), track.replace('UAL567', 'UAL568'), plan.replace('secret', 'other'),
      flight('flightPlanCancellation'), flight('arrivalInformation'),
      flight('ncsmFlightModify', '<flightStatusAndSpec><flightStatus>COMPLETED</flightStatus></flightStatusAndSpec>'),
      flight('ncsmFlightTimes', `<flightTimeData runwayArrival="${time}"/>`),
    ]) {
      const live = createSwimLive();
      live.accept(batch(track, plan, terminal), now);
      live.accept(track, now + 1000);
      expect(live.snapshot(now + 1000)).toMatchObject({
        positionFlights: 0, planFlights: 0, positionedWithPlan: 0, routeFlights: 0, etaFlights: 0,
      });
    }
  });

  it('bounds the number of in-memory references under high churn', () => {
    const live = createSwimLive();
    for (let group = 0; group < 9; group++) {
      live.accept(batch(...Array.from({ length: 1000 }, (_, i) =>
        track.replace('12345', String(group * 1000 + i)))), now);
    }
    expect(live.snapshot(now)).toMatchObject({ positionFlights: 8192, evictions: 808, ualEvents: 9000 });
  });
});
