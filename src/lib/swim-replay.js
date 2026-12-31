// Historical experiment only. Do not pass these estimates to Watch or a user.
// All clocks are epoch ms except flight_history tuples, which use UTC minutes.
import { icaoToIata } from './airport-metadata.js';
import { HUB_COORDINATES } from './delay-risk.js';
import { haversineNm } from './geo.js';
import { compareSwimRoutes } from './swim-route.js';

const MIN = 60_000;
const HUBS = new Set(['DEN', 'EWR', 'IAD', 'IAH', 'LAX', 'ORD', 'SFO']);
const round = n => Math.round(n * 100) / 100;
const ordered = values => [...values].sort((a, b) => a - b);
const quantile = (a, p) => a[Math.ceil(a.length * p) - 1];

function score(rows, field, truth) {
  if (!rows.length) return null;
  const errors = rows.map(r => (r[field] - r[truth]) / MIN);
  const abs = ordered(errors.map(Math.abs));
  return {
    meanAbsoluteMin: round(abs.reduce((a, b) => a + b, 0) / abs.length),
    medianAbsoluteMin: round(quantile(abs, 0.5)),
    p90AbsoluteMin: round(quantile(abs, 0.9)),
    optimisticBy10: errors.filter(x => x <= -10).length,
    ...(rows[0].scheduled ? {
      late15Detected: rows.filter(r => r[field] - r.scheduled >= 15 * MIN && r[truth] - r.scheduled >= 15 * MIN).length,
      falseLate15: rows.filter(r => r[field] - r.scheduled >= 15 * MIN && r[truth] - r.scheduled < 15 * MIN).length,
    } : {}),
  };
}

function report(rows) {
  return {
    pairs: rows.length,
    baselineFallbacks: rows.filter(r => r.runwayEstimate == null).length,
    ...(rows[0]?.scheduled ? { late15: rows.filter(r => r.actual - r.scheduled >= 15 * MIN).length } : {}),
    directPlus15: score(rows, 'baseline', 'actual'),
    tfmsPlusTaxi: score(rows, 'candidate', 'actual'),
    tfmsPlus15: score(rows, 'fixed', 'actual'),
    candidateCloser: rows.filter(r => Math.abs(r.candidate - r.actual) < Math.abs(r.baseline - r.actual)).length,
  };
}

// Use a taxi duration only after BOTH events have been received. No same-day
// averages from the future, and no inferred gate-in based on airlineInTime.
function taxiMinutes(samples, at) {
  const recent = ordered(samples.filter(x => x.seen <= at && x.gate >= at - 120 * MIN).map(x => x.duration));
  return recent.length >= 5 ? quantile(recent, 0.5) : 10;
}

function forecast(leg, at, taxi) {
  const sample = leg.tracks.findLast(t => t.receivedAt <= at && t.sourceAt <= at && t.at <= at);
  if (!sample || at - sample.at > 2 * MIN || at - sample.sourceAt > 2 * MIN ||
      !(sample.speedKt > 0)) return null;
  const hub = HUB_COORDINATES[leg.dest];
  const direct = haversineNm(sample.lat, sample.lon, hub.lat, hub.lon) * 60 / sample.speedKt;
  // Equivalent to collectInboundSignals in delay-risk.js, using the same
  // position and speed as the trial. These positions are not FR24 captures.
  const baseline = at + (direct + 15) * MIN;
  // Missing, expired or implausible estimates stay in the comparison as ties.
  // The archive includes a 14-hour remaining ETA on a short domestic leg.
  const usable = sample.eta > at && Math.abs((sample.eta - at) / MIN - direct) <= 90;
  return {
    baseline,
    candidate: usable ? sample.eta + taxiMinutes(taxi, at) * MIN : baseline,
    fixed: usable ? sample.eta + 15 * MIN : baseline,
    runwayEstimate: usable ? sample.eta : null,
  };
}

// Match before considering actual arrival or delay. One-to-one pairing only.
// A callsign is not a leg ID, and a marketing number is not an Express callsign.
function pairHistory(legs, history) {
  const byRoute = new Map();
  for (const leg of legs) {
    if (!leg.igtd || !/^UAL\d+$/.test(leg.callsign)) continue;
    const key = [leg.callsign.replace(/^UAL/, 'UA'), leg.origin, leg.dest].join('|');
    if (!byRoute.has(key)) byRoute.set(key, []);
    byRoute.get(key).push(leg);
  }
  const matches = new Map();
  const used = new Set();
  for (const [number, origin, dest, departure, scheduled, actual] of history) {
    if (![departure, scheduled, actual].every(x => Number.isSafeInteger(x) && x > 0)) continue;
    const group = byRoute.get([number, origin, dest].join('|')) || [];
    const candidates = group.filter(l => Math.abs(l.igtd - departure * MIN) <= 15 * MIN);
    for (const leg of candidates) {
      if (used.has(leg) || candidates.length !== 1) matches.delete(leg);
      else matches.set(leg, { scheduled: scheduled * MIN, actual: actual * MIN });
      used.add(leg);
    }
  }
  return matches;
}

function updateIdentity(leg, event) {
  for (const [key, value] of Object.entries({
    callsign: event.callsign, origin: icaoToIata(event.origin), dest: icaoToIata(event.destination),
    igtd: event.igtd, gufi: event.gufi,
  })) {
    if (!value) continue;
    if (leg[key] && leg[key] !== value) leg.ambiguous = true;
    leg[key] = value;
  }
}

function recordPlan(leg, event) {
  const { receivedAt, sourceAt, points } = event;
  if (event.route) leg.routeAt ??= receivedAt;
  if (event.kind === 'flightPlanAmendmentInformation') leg.amendedAt ??= receivedAt;
  if (!points || sourceAt <= (leg.planSource || 0) || sourceAt > receivedAt) return;
  if (points.some(p => p.lat === 0 && p.lon === 0)) return;
  leg.geometryAt ??= receivedAt;
  if (leg.points && compareSwimRoutes(leg.points, points).changed) leg.changedAt ??= receivedAt;
  leg.planSource = sourceAt;
  leg.points = points;
}

/** Consume one bounded archive window in receipt order. Only aggregates leave the replay. */
export function createSwimReplay() {
  const legs = new Map();
  const taxi = new Map([...HUBS].map(hub => [hub, []]));
  let start, end, events = 0;
  function add(event) {
    const { ref, receivedAt, sourceAt, position, runwayArrival, gateInAt } = event;
    if (receivedAt < end) throw new Error('Replay requires chronological receipt times');
    start ??= receivedAt;
    end = receivedAt;
    events++;
    if (!legs.has(ref)) legs.set(ref, { tracks: [] });
    const leg = legs.get(ref);
    updateIdentity(leg, event);
    if (leg.ambiguous) return;
    if (event.igtd) leg.identifiedAt ??= receivedAt;
    if (runwayArrival && runwayArrival <= receivedAt && sourceAt >= (leg.outcomeSource || 0)) {
      leg.runway = runwayArrival;
      leg.outcomeSource = sourceAt;
    }
    if (gateInAt && gateInAt <= receivedAt && sourceAt >= (leg.gateSource || 0)) {
      leg.gate = gateInAt;
      leg.gateSource = sourceAt;
    }
    if (leg.gate >= leg.runway && !leg.taxiLogged && HUBS.has(leg.dest)) {
      taxi.get(leg.dest).push({
        seen: Math.max(receivedAt, leg.outcomeSource, leg.gateSource),
        gate: leg.gate,
        duration: (leg.gate - leg.runway) / MIN,
      });
      leg.taxiLogged = true;
    }
    if (leg.runway || event.landedAt || event.status === 'COMPLETED') return;
    recordPlan(leg, event);
    if (position && position.at <= receivedAt && sourceAt <= receivedAt && position.at > (leg.tracks.at(-1)?.at || 0)) {
      leg.tracks.push({ ...position, receivedAt, sourceAt, eta: event.eta });
    }
  }

  function summary(history) {
    const all = [...legs.values()];
    const tracked = all.filter(l => l.tracks.length && !l.ambiguous);
    const inTime = key => tracked.filter(l => l[key] <= l.tracks.at(-1).receivedAt).length;
    const arrivals = tracked.filter(l => HUBS.has(l.dest) && l.runway >= start && l.runway <= end);
    const paired = {};
    for (const lead of [60, 30, 15]) {
      const rows = [];
      for (const leg of arrivals) {
        const prediction = forecast(leg, leg.runway - lead * MIN, taxi.get(leg.dest));
        if (prediction) rows.push({ ...prediction, runway: leg.runway, actual: leg.gate });
      }
      const usable = rows.filter(r => r.runwayEstimate != null);
      paired[lead] = {
        runwayPairs: usable.length,
        tfmsRunway: score(usable, 'runwayEstimate', 'runway'),
        gate: report(rows.filter(r => r.actual >= r.runway)),
      };
    }
    const result = {
      firstEvent: start ? new Date(start).toISOString() : null,
      lastEvent: end ? new Date(end).toISOString() : null,
      events, references: all.length,
      conflictingReferences: all.filter(l => l.ambiguous).length,
      tracked: tracked.length,
      geometryByFirstPosition: tracked.filter(l => l.geometryAt <= l.tracks[0].receivedAt).length,
      withRouteText: inTime('routeAt'), withGeometry: inTime('geometryAt'),
      withAmendment: inTime('amendedAt'), withMaterialPlanChange: inTime('changedAt'),
      hubLandings: arrivals.length, minutesBeforeLanding: paired,
    };
    if (history) {
      const matches = pairHistory(tracked.filter(l => HUBS.has(l.dest)), history);
      result.history = { supplied: history.length, matched: matches.size, minutesBeforeScheduledGate: {} };
      for (const lead of [60, 30, 15]) {
        const rows = [];
        for (const [leg, outcome] of matches) {
          const at = outcome.scheduled - lead * MIN;
          const prediction = forecast(leg, at, taxi.get(leg.dest));
          if (prediction && leg.identifiedAt <= at && at < outcome.actual && (!leg.runway || at < leg.runway)) {
            rows.push({ ...prediction, ...outcome, otherGate: leg.gate, runway: leg.runway });
          }
        }
        const common = rows.filter(r => r.otherGate >= r.runway);
        result.history.minutesBeforeScheduledGate[lead] = {
          ...report(rows),
          crossCheck: {
            bothGateTimes: common.length,
            gateDifferenceOver5: common.filter(r => Math.abs(r.actual - r.otherGate) > 5 * MIN).length,
            historyBeforeLanding: common.filter(r => r.actual < r.runway).length,
            directOnOtherGate: score(common, 'baseline', 'otherGate'),
            candidateOnOtherGate: score(common, 'candidate', 'otherGate'),
          },
        };
      }
    }
    return result;
  }
  return { add, summary };
}
