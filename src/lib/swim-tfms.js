import { XMLParser, XMLValidator } from 'fast-xml-parser';

// Private TFMS R14 replay and receiver. A delivery can batch unrelated flights in a
// single message. Keep only the fields needed for United mainline comparisons.
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: false,
  jPath: false,
  maxNestedTags: 40,
});

const flightKinds = new Set([
  'trackInformation', 'oceanicReport', 'flightPlanInformation', 'flightPlanAmendmentInformation',
  'flightPlanCancellation', 'departureInformation', 'arrivalInformation', 'boundaryCrossingUpdate',
  'ncsmFlightTimes', 'ncsmFlightCreate', 'ncsmFlightModify', 'ncsmFlightScheduleActivate',
  'ncsmFlightRoute', 'ncsmFlightSectors',
]);
const list = value => value == null ? [] : Array.isArray(value) ? value : [value];
const text = value => typeof value === 'string' ? value : value?.['#text'];

function timestamp(value) {
  const iso = text(value);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(iso)) return;
  const ms = Date.parse(iso);
  if (ms > 0) return ms;
}

function decimal(value) {
  return /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
}

// A missing or corrupt waypoint must not create a shortcut across the route.
// Fix and waypoint sequence numbers index different lists. Attach a fix only
// where the two lists unambiguously agree on elapsed time.
function plannedPoints(traversal) {
  const waypoints = list(traversal?.waypoint);
  if (waypoints.length < 2 || waypoints.length > 512) return;
  const fixes = new Map();
  for (const fix of list(traversal.fix)) {
    const t = fix['@elapsedTime'];
    if (t != null) fixes.set(t, fixes.has(t) ? undefined : text(fix));
  }
  const points = [];
  for (const wp of waypoints) {
    const lat = decimal(wp['@latitudeDecimal']);
    const lon = decimal(wp['@longitudeDecimal']);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (lat === 0 && lon === 0)) return;
    if (wp['@sequenceNumber'] !== String(points.length + 1)) return;
    const point = { lat, lon };
    const fix = fixes.get(wp['@elapsedTime']);
    if (fix && /^[A-Z0-9]{2,8}$/.test(fix)) point.fix = fix;
    points.push(point);
  }
  return points;
}

function coordinate(axis, positive, negative) {
  if (!axis) return NaN;
  const dms = axis.latitudeDMS ?? axis.longitudeDMS;
  if (!dms) return decimal(text(axis.latitudeDecimal ?? axis.longitudeDecimal));
  const degrees = decimal(dms['@degrees']);
  const minutes = decimal(dms['@minutes']);
  const seconds = decimal(dms['@seconds'] ?? '0');
  if (!(degrees >= 0 && minutes >= 0 && minutes < 60 && seconds >= 0 && seconds < 60)) return NaN;
  const sign = dms['@direction'] === positive ? 1 : dms['@direction'] === negative ? -1 : NaN;
  return sign * (degrees + minutes / 60 + seconds / 3600);
}

function positionReport(body, kind) {
  const report = kind === 'oceanicReport' ? body.reportedPositionData : body;
  const pos = report?.position;
  const at = timestamp(report?.timeAtPosition ?? report?.time);
  if (!at || !pos) return;
  const lat = coordinate(pos.latitude, 'NORTH', 'SOUTH');
  const lon = coordinate(pos.longitude, 'EAST', 'WEST');
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (lat === 0 && lon === 0)) return;
  const point = { lat, lon, at };
  const speed = decimal(text(body.speed));
  if (speed > 0 && speed < 800) point.speedKt = speed;
  return point;
}

function readFlight(message, receivedAt) {
  const { '@acid': callsign, '@flightRef': ref, '@depArpt': origin, '@arrArpt': destination } = message;
  if (!/^UAL\d{1,4}[A-Z]?$/.test(callsign) || !/^\d{1,20}$/.test(ref)) return;
  if (!/^[A-Z0-9]{3,4}$/.test(origin) || !/^[A-Z0-9]{3,4}$/.test(destination)) return;
  const sourceAt = timestamp(message['@sourceTimeStamp']);
  const bodies = Object.keys(message).filter(key => !key.startsWith('@') && key !== '#text');
  if (!sourceAt || bodies.length !== 1) return;
  const kind = bodies[0];
  const body = message[kind];
  if (!flightKinds.has(kind) || !body || typeof body !== 'object' || Array.isArray(body)) return;
  const id = body.qualifiedAircraftId;
  if (id?.aircraftId && text(id.aircraftId) !== callsign) return;

  const event = { ref, callsign, origin, destination, receivedAt, sourceAt, kind };
  const data = body.ncsmTrackData ?? body.ncsmRouteData ?? body.ncsmFlightTimeData ?? body.airlineData ?? body;
  const times = data.flightTimeData;
  const route = body.amendmentData?.newRouteOfFlight ?? body.routeOfFlight ?? data.routeOfFlight;
  const eta = data.eta;
  const etd = data.etd;

  event.igtd = timestamp(id?.igtd);
  event.gufi = text(id?.gufi);
  event.status = text((body.flightStatusAndSpec ?? data.flightStatusAndSpec)?.flightStatus);
  event.route = route?.['@legacyFormat'] ?? text(route);
  event.points = plannedPoints(data.flightTraversalData2);
  if (kind === 'trackInformation' || kind === 'oceanicReport') event.position = positionReport(body, kind);

  // These clocks are not interchangeable. The airline's ON and IN estimates
  // can remain in FlightModify even after observed runway and gate arrivals.
  if (eta?.['@etaType'] === 'ESTIMATED') event.eta = timestamp(eta['@timeValue']);
  event.airlineEta = timestamp(times?.['@airlineOnTime']);
  event.airlineGateEta = timestamp(times?.['@airlineInTime']);
  event.runwayArrival = timestamp(times?.['@runwayArrival']);
  event.gateInAt = timestamp(times?.['@gateArrival']);
  event.departedAt = timestamp(times?.['@runwayDeparture'])
    ?? (etd?.['@etdType'] === 'ACTUAL' ? timestamp(etd['@timeValue']) : undefined);
  event.landedAt = event.runwayArrival
    ?? (eta?.['@etaType'] === 'ACTUAL' ? timestamp(eta['@timeValue']) : undefined);
  return event;
}

/** Parse one delivery using the local or archived receipt clock. All times are epoch ms. */
export function parseTfms(xml, receivedAt) {
  if (!Number.isSafeInteger(receivedAt) || receivedAt <= 0 || typeof xml !== 'string'
    || xml.length > 2_097_152 || !xml.includes('fltdMessage') || !/\sacid\s*=\s*["']UAL\d/.test(xml)
    || /<!DOCTYPE|<!ENTITY/i.test(xml)) return [];
  try {
    // Validate the entire document first, including unrelated siblings.
    xml = xml.trimStart();
    if (XMLValidator.validate(xml) !== true) return [];
    // R14 batches use this exact qualified element with acid first. Strip
    // complete non-United siblings before parsing the rest. Other namespace
    // prefixes and attribute orders fall through to the normal XML parser.
    if (xml.includes('<fdm:fltdMessage acid="') && !xml.includes('<!')) {
      xml = xml.replace(/<fdm:fltdMessage acid="(?!UAL)[^<>]*?(?:\/>|>.*?<\/fdm:fltdMessage>)/gs, '');
    }
    const doc = parser.parse(xml);
    const events = [];
    const outputs = doc.fltdMessage ? [doc] : list(doc.tfmDataService?.fltdOutput);
    for (const output of outputs) {
      for (const message of list(output.fltdMessage)) {
        const flight = readFlight(message, receivedAt);
        if (flight) events.push(flight);
      }
    }
    return events;
  } catch {
    // Includes over-nested XML the validator accepts but the parser rejects.
    return [];
  }
}
