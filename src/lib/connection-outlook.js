import { computeConnectionRisk, staleConnectionGate } from './connection-pairing.js';
import { classifyConnection } from './connection-risk.js';
import { resolveFlightStatus } from './flight-status-resolve.js';
import { phaseOfStatusText } from './watch-rules.js';

const MINUTE = 60_000;
const minutes = (later, earlier) => Math.round((later - earlier) / MINUTE);

// Both the connection and its backups use gate times. A runway touchdown is not a gate arrival.
function instant(iso) {
  const ms = typeof iso === 'string' ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function gateTimeMs(gate) {
  return instant(gate?.actual || gate?.estimated || gate?.scheduled);
}

export function disruption(td) {
  if (td?.cancelled) return 'cancelled';
  if (td?.diverted) return 'diverted';
  const phase = phaseOfStatusText(td?.status);
  return phase === 'cancelled' || phase === 'diverted' ? phase : '';
}

// Use the flight's existing delay model. A late aircraft or a ground stop is a reason
// to compare backups, never a number of minutes to silently add to a gate estimate.
function earlySignal(card, td, flight, margin, feedFreshness) {
  const gate = td.departure?.gate;
  const departure = gateTimeMs(gate);
  const scheduled = instant(gate?.scheduled);
  const slip = departure && scheduled ? minutes(departure, scheduled) : 0;
  const unchanged = !td.arrival?.gate?.estimated || td.arrival.gate.estimated === td.arrival.gate.scheduled;
  const departed = ['en-route', 'departed', 'landed'].includes(resolveFlightStatus(td, card?.liveFlight));
  if ((gate?.actual || !departed) && slip >= 15 && slip >= margin && unchanged && !td.arrival?.etaSource) {
    return `${flight} ${gate.actual ? 'left' : 'is due to leave'} ${slip} min late. If that carries through, it could use up your margin.`;
  }
  if (card?.riskNA || !card?.risk) return '';
  const signals = card.risk.components || [];
  if (!departed && card.inbound && feedFreshness === 'live' &&
      signals.some((signal) => signal.id === 'inbound-turn' && signal.points >= 20)) {
    return `The plane for ${flight} is still flying to ${td.origin.iata}. A short turnaround could delay your departure.`;
  }
  const restriction = signals.find((signal) => /-faa-(gs|closure)$/.test(signal.id));
  if (!departed && restriction?.factor && !card.riskFaaMark) {
    return `${restriction.factor}. This could delay ${flight}.`;
  }
  if (['HIGH', 'V.HIGH'].includes(card.risk.label) && feedFreshness !== 'stale' && !departed) {
    return `Our delay model flags elevated risk for ${flight}. Its arrival time could still change.`;
  }
  return '';
}

/**
 * The watched pair already has the leg-matched live ETA from reconcileLiveArrival.
 * changeMin is the gain or loss vs the booked gap. marginMin is the time above
 * our planning target after walking, never a boarding deadline or a probability.
 */
export function connectionOutlook({ conn, inboundCard, outboundCard, feedFreshness, nowMs, refreshing = false }) {
  const incoming = conn?.inbound;
  const onward = conn?.outbound;
  const a = incoming?.td;
  const b = onward?.td;
  const arr = a?.arrival?.gate;
  const dep = b?.departure?.gate;
  const scheduledArr = instant(arr?.scheduled);
  const scheduledDep = instant(dep?.scheduled);
  const scheduledMin = scheduledArr && scheduledDep ? minutes(scheduledDep, scheduledArr) : null;
  const base = {
    arrivalMs: null, departureMs: null, scheduledMin, gapMin: null,
    walkMin: null, marginMin: null, changeMin: null, canRecover: false,
  };
  const unknown = (detail) => ({
    ...base, level: 'unknown', title: 'Check with United', detail,
    source: 'Update unavailable', advice: 'Verify both flights in the United app.',
  });
  if (!a || !b || a.success === false || b.success === false || !Number.isFinite(nowMs)) {
    return unknown('No current update for one or both flights.');
  }
  if (inboundCard?.failures > 0 || outboundCard?.failures > 0 || a.stale || b.stale) {
    return unknown('The last update failed. Saved times may have changed.');
  }

  const first = incoming.w?.flight || 'Your inbound flight';
  const second = onward.w?.flight || 'Your onward flight';
  const firstIssue = disruption(a);
  const secondIssue = disruption(b);
  if (inboundCard?.otherLegNote || outboundCard?.otherLegNote || !conn.hub ||
      a.destination?.iata !== conn.hub || b.origin?.iata !== conn.hub) {
    return unknown('The reported route differs from the one you’re watching.');
  }
  // An old reading cannot score a layover, but a reported cancellation or diversion still stands.
  const staleGate = staleConnectionGate(conn, nowMs);
  if (staleGate && !firstIssue && !secondIssue && refreshing) {
    return { ...unknown('The ' + staleGate + ' update is over an hour old.'),
      title: 'Getting the latest gate times', source: 'Updating now', advice: 'This takes a few seconds.' };
  }
  if (staleGate && !firstIssue && !secondIssue) return unknown('The ' + staleGate + ' update is out of date.');
  const arrivalMs = gateTimeMs(arr);
  const departureMs = gateTimeMs(dep);
  const liveArrival = Boolean(a.arrival?.etaSource) && !arr?.actual;
  const stalePosition = liveArrival && feedFreshness !== 'live';
  const staleArrival = arr?.actual ? arrivalMs > nowMs
    : (arrivalMs < nowMs && a.arrival?.etaSource !== 'live-ground') ||
      (a.arrival?.landing?.actual && !arr?.estimated);
  const inboundUncertain = phaseOfStatusText(a.status) === 'likely_canceled';
  const canRoute = Boolean(!inboundUncertain && staleGate !== 'arrival' && b.destination?.iata && arrivalMs && !stalePosition && !staleArrival);
  if (firstIssue || secondIssue) {
    const disrupted = firstIssue ? first : second;
    return {
      ...base, level: 'disrupted', title: `${disrupted} ${firstIssue || secondIssue}`,
      detail: firstIssue ? `Arrival at ${conn.hub} is uncertain.` : 'Your onward flight has changed.',
      source: 'Reported flight status', advice: 'Ask United about rebooking before changing your plans.',
      arrivalMs: firstIssue || !canRoute ? null : arrivalMs,
      departureMs: scheduledDep, canRecover: !firstIssue && canRoute && Boolean(scheduledDep),
    };
  }

  const phase = phaseOfStatusText(b.status);
  if (phase === 'likely_canceled' || inboundUncertain) {
    return unknown('A flight is missing a reliable update. No cancellation is confirmed.');
  }
  if (dep?.actual && (!departureMs || departureMs > nowMs)) {
    return unknown('The reported departure time is inconsistent.');
  }
  // A flight number can repeat tomorrow. Count a matching live aircraft only
  // around or after this departure, and never infer that the traveler boarded.
  const outboundLive = feedFreshness === 'live' && outboundCard?.liveFlight?.onGround === false &&
    departureMs && departureMs <= nowMs + 15 * MINUTE ? outboundCard.liveFlight : null;
  const alreadyLeft = phase === 'departed' || ['departed', 'en-route', 'landed'].includes(resolveFlightStatus(b, outboundLive));
  if (alreadyLeft) {
    const gateOut = instant(dep?.actual);
    // A departure alone does not say whether this traveler boarded.
    const noOverlap = gateOut && arrivalMs && gateOut <= nowMs && arrivalMs >= gateOut &&
      (arr?.actual || (a.arrival?.etaSource === 'live' && !stalePosition));
    return {
      ...base, level: 'departed', title: `${second} has departed`,
      detail: noOverlap ? 'The gate times do not overlap.' : 'The onward flight is reported as departed.',
      source: 'Reported departure', advice: 'If you missed it, check your rebooking options with United.',
      arrivalMs: canRoute ? arrivalMs : null, departureMs: gateOut, canRecover: Boolean(noOverlap && canRoute),
    };
  }
  if (!arrivalMs || !departureMs || !a.origin?.iata || !b.destination?.iata || a.timesUnavailable || b.timesUnavailable) {
    return unknown('We need both routes and gate times to judge the connection.');
  }
  if (stalePosition) return unknown('The aircraft position behind this arrival estimate is out of date.');
  if (departureMs <= nowMs) return unknown(`${second} is past its departure time. We can’t confirm whether it left.`);
  if (staleArrival) {
    return unknown(`We need a new gate arrival time for ${first}.`);
  }

  const baseline = computeConnectionRisk(conn, nowMs);
  const { mct, walkTime } = baseline;
  // The manual check scores forecasts. Replace its estimate only after an actual gate arrival.
  const { risk, connectionMin: gapMin, buffer } = arr.actual
    ? classifyConnection({ arrMs: arrivalMs, depMs: departureMs, mct, walkTime }) : baseline;
  const marginMin = buffer - mct;
  const changeMin = scheduledMin === null ? null : gapMin - scheduledMin;
  const arrivalLabel = arr.actual ? 'Reported arrival' : liveArrival ? 'Live arrival estimate'
    : arr.estimated ? 'Estimated arrival' : 'Scheduled arrival';
  const source = arrivalLabel + (dep.estimated ? ' · estimated departure' : ' · scheduled departure');
  const report = (level, title, detail, advice) => ({
    level, title, detail, advice, source, arrivalMs, departureMs, scheduledMin, gapMin,
    walkMin: walkTime, marginMin, changeMin, canRecover: level !== 'steady',
  });

  const compare = 'Check the boarding deadline for ' + second + ' now.';
  if (/^(gate|boarding)[ _-]?closed$/i.test(b.status?.trim())) {
    return report('urgent', 'Boarding may be closed',
      `${second} reports boarding has closed.`, 'Confirm with the gate agent now and check later flights.');
  }
  if (risk === 'MISSED') {
    return report('urgent', 'Times no longer line up',
      `${first} is due at the gate ${gapMin < 0 ? Math.abs(gapMin) + ' min after' : 'as'} ${second} leaves.`,
      'Ask United about a backup now. These times can still change.');
  }
  if (risk === 'HIGH') {
    return report('urgent', 'Very tight connection', buffer > 0
      ? `The walk leaves about ${buffer} min until departure. Boarding closes earlier.`
      : `The estimated ${walkTime} min walk could use all ${gapMin} min between flights.`, compare);
  }
  if (risk === 'MODERATE') {
    return report('watch', 'Tight connection',
      `After walking, you’re ${-marginMin} min below our planning target.`, compare);
  }
  if (scheduledDep && departureMs > scheduledDep && minutes(scheduledDep, arrivalMs) < walkTime + mct) {
    return report('watch', 'Relying on a delay', `${second} could move back toward its original departure time.`, compare);
  }
  if (!arr.actual && !a.arrival?.landing?.actual && a.arrival?.etaSource !== 'live-ground') {
    const signal = earlySignal(inboundCard, a, first, marginMin, feedFreshness);
    if (signal) return report('watch', 'Watch your inbound', signal, compare);
  }
  if (changeMin <= -15 && marginMin < 15) {
    return report('watch', 'Less time to connect', `You’ve lost ${-changeMin} min of your original layover.`, compare);
  }
  if (arr.actual && nowMs > arrivalMs + walkTime * MINUTE) {
    const left = Math.floor((departureMs - nowMs) / MINUTE);
    return report('steady', `At ${conn.hub}`, `${left} min until departure. Boarding closes earlier.`,
      'Check the gate and boarding deadline with United.');
  }
  return report('steady', 'Connection looks workable',
    `About ${buffer} min after the estimated walk, before departure.`,
    'Confirm your gates and boarding deadline with United.');
}
