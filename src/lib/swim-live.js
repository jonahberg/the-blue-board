import { XMLValidator } from 'fast-xml-parser';
import { icaoToIata } from './airport-metadata.js';
import { parseTfms } from './swim-tfms.js';

const FRESH = 120_000;
const RETAIN = 6 * 60 * 60_000;
const CAP = 8192;
// Inspect the first payload tag, never a mention in text or an advisory.
const envelope = /^(?:<\?xml\s[^?]*\?>\s*)?(?:<(?:[\w.-]+:)?tfmDataService\b[^>]*>\s*)?<(?:[\w.-]+:)?([\w.-]+)(?=[\s/>])/;

function service(xml) {
  if (typeof xml !== 'string' || !xml || xml.length > 2_097_152 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return;
  xml = xml.trimStart();
  try {
    if (XMLValidator.validate(xml) !== true) return;
    switch (envelope.exec(xml)?.[1]) {
      case 'fltdOutput':
      case 'fltdMessage': return 'flightDeliveries';
      case 'fiOutput': return 'flowDeliveries';
      case 'tfmsStatusOutput': return 'statusDeliveries';
      default: return 'otherDeliveries';
    }
  } catch {
    return;
  }
}

// Copy small identifiers so string slices cannot keep entire XML batches alive.
const copy = value => Buffer.from(value).toString();
const ended = new Set(['COMPLETED', 'CANCELLED', 'CANCELED', 'ARRIVED', 'LANDED']);

function observe(leg, event) {
  const { sourceAt, callsign, origin, destination, igtd, gufi, kind, position, eta } = event;
  if (leg.closed) return;
  const identity = [callsign, icaoToIata(origin), icaoToIata(destination)].join('/');
  if ((leg.identity && leg.identity !== identity) || (igtd && leg.igtd && igtd !== leg.igtd)
    || (gufi && (typeof gufi !== 'string' || gufi.length > 128 || (leg.gufi && gufi !== leg.gufi)))
    || event.landedAt || event.gateInAt || ended.has(event.status)
    || kind === 'flightPlanCancellation' || kind === 'arrivalInformation') {
    // A late track must not reopen a completed or ambiguous leg.
    leg.closed = true;
    return;
  }
  leg.identity = identity;
  leg.igtd ??= igtd;
  if (gufi) leg.gufi ??= copy(gufi);
  if (event.points) leg.plan = Math.max(leg.plan ?? 0, sourceAt);
  if (typeof event.route === 'string' && event.route.trim()) leg.route = Math.max(leg.route ?? 0, sourceAt);
  if (position && position.at <= event.receivedAt) {
    leg.position = Math.max(leg.position ?? 0, Math.min(position.at, sourceAt));
  }
  if (eta && sourceAt > (leg.estimate ?? 0)) {
    leg.estimate = sourceAt;
    leg.eta = eta;
  }
}

/** Private feed health. Count deliveries and parsed UAL events, including retries.
 * Snapshot gauges count distinct flight references, never messages or callsigns.
 * Plan and route gauges indicate recent availability, not current clearance. */
export function createSwimLive() {
  const legs = new Map();
  const counts = {
    deliveries: 0, flightDeliveries: 0, flowDeliveries: 0, statusDeliveries: 0,
    otherDeliveries: 0, droppedDeliveries: 0, ualEvents: 0, evictions: 0,
  };
  let lastReceipt;

  function accept(xml, receivedAt) {
    counts.deliveries++;
    if (!Number.isSafeInteger(receivedAt) || receivedAt <= 0) {
      counts.droppedDeliveries++;
      return;
    }
    lastReceipt = Math.max(receivedAt, lastReceipt ?? 0);
    const bucket = service(xml) ?? 'droppedDeliveries';
    counts[bucket]++;
    if (bucket !== 'flightDeliveries') return;
    for (const event of parseTfms(xml, receivedAt)) {
      counts.ualEvents++;
      if (event.sourceAt > receivedAt || event.sourceAt <= lastReceipt - RETAIN) continue;
      const ref = copy(event.ref);
      let leg = legs.get(ref);
      if (!leg || leg.last <= lastReceipt - RETAIN) leg = {};
      legs.delete(ref);
      if (legs.size >= CAP) {
        legs.delete(legs.keys().next().value);
        counts.evictions++;
      }
      leg.last = Math.max(leg.last ?? 0, event.sourceAt);
      observe(leg, event);
      legs.set(ref, leg);
    }
  }

  function snapshot(now) {
    if (!Number.isSafeInteger(now) || now <= 0) throw new RangeError('Expected epoch milliseconds');
    const gauges = {
      positionFlights: 0, planFlights: 0, positionedWithPlan: 0, routeFlights: 0, etaFlights: 0,
      lastReceiptAgeMs: lastReceipt == null ? -1 : Math.max(0, now - lastReceipt),
    };
    for (const [ref, leg] of legs) {
      if (leg.last <= now - RETAIN) legs.delete(ref);
      else if (!leg.closed) {
        const positioned = leg.position > now - FRESH && leg.position <= now;
        const planned = leg.plan > now - RETAIN && leg.plan <= now;
        if (positioned) gauges.positionFlights++;
        if (planned) gauges.planFlights++;
        if (positioned && planned) gauges.positionedWithPlan++;
        if (leg.route > now - RETAIN && leg.route <= now) gauges.routeFlights++;
        if (leg.estimate > now - FRESH && leg.estimate <= now && leg.eta > now) gauges.etaFlights++;
      }
    }
    return { ...counts, ...gauges };
  }
  return { accept, snapshot };
}
