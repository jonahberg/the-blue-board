import { describe, expect, it } from 'vitest';
import { parseTfms } from '../src/lib/swim-tfms.js';

// Synthetic R14 records. No archived flights or identifying data in fixtures.
const ms = clock => Date.parse(`2026-12-30T${clock}:00Z`);
const received = ms('19:31');
const batch = (...flights) => `<ds:tfmDataService><fltdOutput>${flights.join('')}</fltdOutput></ds:tfmDataService>`;
function flight(kind, detail, acid = 'UAL123') {
  return `<fdm:fltdMessage acid="${acid}" depArpt="KDEN" arrArpt="LAX"
      flightRef="012345" sourceTimeStamp="2026-12-30T19:30:00Z">
    <fdm:${kind}>
      <nxcm:qualifiedAircraftId>
        <nxce:aircraftId>${acid}</nxce:aircraftId>
        <nxce:gufi>KExample1</nxce:gufi>
        <nxce:igtd>2026-12-30T17:30:00Z</nxce:igtd>
      </nxcm:qualifiedAircraftId>
      ${detail}
    </fdm:${kind}>
  </fdm:fltdMessage>`;
}
const position = `<nxcm:position>
  <nxce:latitude><nxce:latitudeDMS degrees="35" minutes="30" direction="NORTH"/></nxce:latitude>
  <nxce:longitude><nxce:longitudeDMS degrees="115" minutes="14" seconds="36" direction="WEST"/></nxce:longitude>
</nxcm:position>`;
const track = flight('trackInformation', `
  ${position}<nxcm:speed>435</nxcm:speed><nxcm:timeAtPosition>2026-12-30T19:29:00Z</nxcm:timeAtPosition>
  <nxcm:ncsmTrackData><nxcm:eta etaType="ESTIMATED" timeValue="2026-12-30T20:03:00Z"/></nxcm:ncsmTrackData>`);

describe('TFMS replay', () => {
  it('keeps arrival estimates, position and receipt clocks separate within mixed batches', () => {
    const xml = batch(flight('trackInformation', '', 'AAL123'), track, flight('trackInformation', '', 'UAL12345'));
    const events = parseTfms(xml, received);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      ref: '012345', callsign: 'UAL123', origin: 'KDEN', destination: 'LAX',
      kind: 'trackInformation', gufi: 'KExample1', igtd: ms('17:30'),
      receivedAt: received, sourceAt: ms('19:30'), eta: ms('20:03'),
      position: { lat: 35.5, lon: expect.closeTo(-115.243333), speedKt: 435, at: ms('19:29') },
    });
    expect(events[0].landedAt).toBeUndefined();
    expect(parseTfms(track, received)).toEqual(events);
    expect(parseTfms(batch('<fdm:fltdMessage acid="DAL1"/>', track), received)).toEqual(events);
    expect(parseTfms(batch('<fdm:fltdMessage acid="DAL1"><broken></fdm:fltdMessage>', track), received)).toEqual([]);
    expect(parseTfms(batch(track, track.replaceAll('UAL123', 'UAL321')), received).map(e => e.callsign))
      .toEqual(['UAL123', 'UAL321']);
  });

  it('distinguishes the airline estimates, touchdown and gate-in', () => {
    const times = flight('ncsmFlightModify', `<nxcm:airlineData>
      <nxcm:flightStatusAndSpec><nxcm:flightStatus>COMPLETED</nxcm:flightStatus></nxcm:flightStatusAndSpec>
      <nxcm:eta etaType="ACTUAL" timeValue="2026-12-30T19:17:00Z"/>
      <nxcm:flightTimeData airlineOnTime="2026-12-30T19:15:00Z" airlineInTime="2026-12-30T19:27:00Z"
        runwayDeparture="2026-12-30T17:42:00Z" runwayArrival="2026-12-30T19:18:00Z"
        gateArrival="2026-12-30T19:29:00Z"/>
    </nxcm:airlineData>`);
    const [event] = parseTfms(times, received);
    expect(event.eta).toBeUndefined();
    expect(event).toMatchObject({
      status: 'COMPLETED', airlineEta: ms('19:15'), airlineGateEta: ms('19:27'),
      departedAt: ms('17:42'), runwayArrival: ms('19:18'), landedAt: ms('19:18'), gateInAt: ms('19:29'),
    });
  });

  it('does not promote scheduled times or estimated arrivals to actuals', () => {
    const planned = flight('ncsmFlightScheduleActivate', `<nxcm:ncsmRouteData>
      <nxcm:eta etaType="SCHEDULED" timeValue="2026-12-30T21:00:00Z"/>
    </nxcm:ncsmRouteData>`);
    const arrival = flight('arrivalInformation', `<nxcm:timeOfArrival estimated="true">2026-12-30T19:28:00Z</nxcm:timeOfArrival>
      <nxcm:ncsmFlightTimeData><nxcm:eta etaType="ACTUAL" timeValue="2026-12-30T19:29:00Z"/></nxcm:ncsmFlightTimeData>`);
    const [a, b] = parseTfms(batch(planned, arrival), received);
    expect(a.eta).toBeUndefined();
    expect(a.landedAt).toBeUndefined();
    expect(b.landedAt).toBe(ms('19:29'));
    expect(b.runwayArrival).toBeUndefined();
    expect(b.gateInAt).toBeUndefined();
  });

  it('reads route text and modeled geometry separately, matching fixes by elapsed seconds', () => {
    const xml = flight('flightPlanInformation', `
      <nxcm:routeOfFlight legacyFormat="KDEN..ABCDE..KLAX"/>
      <nxcm:ncsmRouteData><nxcm:flightTraversalData2>
        <nxce:fix elapsedTime="900" sequenceNumber="1">ABCDE</nxce:fix>
        <nxce:waypoint latitudeDecimal="39.86" longitudeDecimal="-104.67" sequenceNumber="1"/>
        <nxce:waypoint elapsedTime="900" latitudeDecimal="39.22" longitudeDecimal="-105.55" sequenceNumber="2"/>
      </nxcm:flightTraversalData2></nxcm:ncsmRouteData>`);
    expect(parseTfms(xml, received)[0]).toMatchObject({
      route: 'KDEN..ABCDE..KLAX',
      points: [{ lat: 39.86, lon: -104.67 }, { lat: 39.22, lon: -105.55, fix: 'ABCDE' }],
    });
    for (const invalid of [xml.replace('39.22', '91'), xml.replace('sequenceNumber="2"', 'sequenceNumber="3"')]) {
      expect(parseTfms(invalid, received)[0].points).toBeUndefined();
    }
  });

  it('keeps amended text, without deriving coordinates from it', () => {
    const xml = flight('flightPlanAmendmentInformation',
      '<nxcm:amendmentData><nxcm:newRouteOfFlight legacyFormat="KDEN..NEWPT..KLAX"/></nxcm:amendmentData>');
    const [event] = parseTfms(xml, received);
    expect(event.route).toBe('KDEN..NEWPT..KLAX');
    expect(event.points).toBeUndefined();
  });

  it('uses only the reported position over water', () => {
    const xml = flight('oceanicReport', `
      <nxcm:plannedPositionData>${position}<nxce:time>2026-12-30T19:50:00Z</nxce:time></nxcm:plannedPositionData>
      <nxcm:reportedPositionData>${position.replace('35', '28')}<nxce:time>2026-12-30T19:27:00Z</nxce:time></nxcm:reportedPositionData>`);
    expect(parseTfms(xml, received)[0].position).toMatchObject({ lat: 28.5, at: ms('19:27') });
    expect(parseTfms(track.replace('WEST', 'NORTH'), received)[0].position).toBeUndefined();
    expect(parseTfms(track.replace('minutes="14"', 'minutes="65"'), received)[0].position).toBeUndefined();
  });

  it('rejects malformed, oversized, conflicting or out-of-scope records', () => {
    for (const xml of [
      undefined, batch(track).slice(0, -10), track.replace('19:30:00Z', '19:30:00'),
      track.replace('>UAL123<', '>UAL222<'), track.replace('flightRef', 'noFlightRef'),
      '<!DOCTYPE a [<!ENTITY x "X">]>' + track, ' '.repeat(2_097_152) + track,
      `<ds:tfmDataService><fiOutput>${track}</fiOutput></ds:tfmDataService>`,
    ]) expect(parseTfms(xml, received)).toEqual([]);
    expect(parseTfms(track, NaN)).toEqual([]);
  });
});
