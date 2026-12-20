// Local comparison of United departures already on hand. A schedule says nothing
// about available seats, ticket eligibility, or whether an agent can rebook a leg.
import { disruption, gateTimeMs } from './connection-outlook.js';
import { computeConnectionRisk } from './connection-pairing.js';
import { dataAgeSeverity } from './data-age.js';
import { boardRowLeg, flightLegPath } from './flight-leg.js';
import { flightLink } from './flight-link.js';
import { getStartOfHubDay, HUB_TZ } from './hubTz.js';
import { boardAgeSec, boardAsOfMs } from './schedule-load.js';
import { isPlausibleDelta, MAX_PLAUSIBLE_BLOCK_SECONDS } from './schedule-plausibility.js';
import { classifySchedStatus } from './schedule-status.js';

function candidate(row, inbound, readyMs, flight, board, flags) {
  const t = row.time;
  if (t.real?.departure || t.real?.arrival || row._source?.scheduleTimeDerivedFromActual?.departure) return null;
  const status = classifySchedStatus(row, 'departures', flags.nowMs / 1000);
  if (!['scheduled', 'estimated', 'delayed'].includes(status.key) || status.pastDue) return null;

  const dep = t.scheduled.departure;
  const arr = t.scheduled.arrival;
  const depEst = t.estimated?.departure;
  const arrEst = t.estimated?.arrival;
  if (!Number.isFinite(arr) || !(arr > dep) || arr - dep > MAX_PLAUSIBLE_BLOCK_SECONDS ||
      !isPlausibleDelta(depEst, dep, { estimate: true }) ||
      !isPlausibleDelta(arrEst, arr, { estimate: true })) return null;

  // Don't gain a connection by assuming a delay will hold. If only departure
  // slipped, carry it through to arrival for ranking instead of promising recovery.
  const depMs = (depEst || dep) * 1000;
  const arrMs = (arrEst || arr + Math.max(0, (depEst || dep) - dep)) * 1000;
  const usableDepMs = Math.min(depMs, dep * 1000);
  if (!(usableDepMs > readyMs && arrMs > depMs && arrMs - depMs <= MAX_PLAUSIBLE_BLOCK_SECONDS * 1000)) return null;
  const leg = boardRowLeg(row, board);
  if (!leg) return null;

  const terminal = String(row.airport.origin.info?.terminal || '').trim();
  const gate = String(row.airport.origin.info?.gate || '').trim();
  const risk = computeConnectionRisk({
    hub: leg.from,
    inbound,
    outbound: { td: {
      origin: { iata: leg.from, terminal }, destination: { iata: leg.to },
      departure: { gate: { scheduled: new Date(usableDepMs).toISOString() } },
    } },
  });
  if (risk.risk !== 'SAFE' && risk.risk !== 'MODERATE') return null;
  return {
    flight, origin: leg.from, destination: leg.to, leg, href: flightLegPath(flight, leg),
    depMs, arrMs, scheduledDepMs: dep * 1000, day: flags.day, terminal, gate,
    connectionMin: risk.connectionMin, walkMin: risk.walkTime, marginMin: risk.buffer - risk.mct,
    estimated: !!(depEst || arrEst), stale: flags.stale, partial: flags.partial,
  };
}

/** Use the reconciled connection and raw departure boards, independent of display filters. */
export function rankRecoveryOptions({ conn, boards, nowMs, limit = 3 }) {
  const coverage = { days: [], asOfMs: null, partial: false, stale: false };
  const empty = (reason) => ({ coverage, options: [], reason });
  const hub = conn?.hub;
  const first = conn?.inbound?.td;
  const last = conn?.outbound?.td;
  const dest = last?.destination?.iata;
  if (!Object.hasOwn(HUB_TZ, hub) || first?.destination?.iata !== hub || last?.origin?.iata !== hub ||
      !/^[A-Z]{3}$/.test(dest) || dest === hub || first?.success === false || last.success === false || first.stale || last.stale) {
    return empty('Check both flight routes with United before choosing another flight.');
  }
  if (disruption(first)) return empty('Ask United to reroute you from your current airport.');
  const eta = gateTimeMs(first.arrival?.gate);
  const bookedMs = gateTimeMs({ scheduled: last.departure?.gate?.scheduled });
  const overdue = eta < nowMs && !first.arrival?.gate?.actual && first.arrival?.etaSource !== 'live-ground';
  const runwayOnly = first.arrival?.landing?.actual && !first.arrival.gate?.actual && !first.arrival.gate?.estimated;
  if (!eta || !bookedMs || overdue || runwayOnly || first.timesUnavailable || !Number.isFinite(nowMs)) {
    return empty('Confirm your gate times with United before choosing a backup.');
  }

  const readyMs = Math.max(eta, nowMs);
  const inbound = { td: { ...first, arrival: { gate: { scheduled: new Date(readyMs).toISOString() } } } };
  const starts = [0, 1, 2].map((day) => getStartOfHubDay(hub, day, new Date(nowMs)));
  const bookedDay = starts.findLastIndex((start) => start * 1000 <= bookedMs);
  const choices = [];
  for (const day of [0, 1]) {
    // The relative board key can belong to yesterday after hub midnight. If
    // two keys now refer to one date, use just the newest copy of that board.
    const board = Object.values(boards ?? {}).filter((b) =>
      b?.hub === hub && b.dir === 'departures' && b.dayStartSec === starts[day] && Array.isArray(b.rows),
    ).sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
    if (!board || board.meta?.providerDeferred) continue;
    const asOf = boardAsOfMs(board.meta, board.fetchedAt, 0);
    const age = boardAgeSec(board.meta, board.serverNowMs, nowMs) ?? (nowMs - asOf) / 1000;
    const partial = Boolean(board.partial || board.error || board.meta?.pagesFailed);
    const severity = dataAgeSeverity(age);
    const stale = Boolean(board.stale || board.degraded || severity !== 'recent');
    coverage.partial ||= partial;
    coverage.stale ||= stale;
    if (severity === 'stale' || !(asOf > 0)) continue;
    coverage.days.push(day);
    coverage.asOfMs = Math.min(coverage.asOfMs ?? asOf, asOf);
    const matches = new Map();
    for (const row of board.rows) {
      if (row?.airport?.origin?.code?.iata !== hub || row.airport.destination?.code?.iata !== dest) continue;
      const flight = flightLink(row.identification?.number?.default)?.ident;
      const dep = row.time?.scheduled?.departure;
      if (!flight || !Number.isFinite(dep) || !(dep >= starts[day] && dep < starts[day + 1]) || dep * 1000 <= bookedMs) continue;
      if (flight === conn.outbound.w?.flight && day === bookedDay) continue;
      // Same number, route and local date is one leg. A conflicting cancellation
      // or departure always disqualifies the leg, regardless of row order.
      if (matches.get(flight) === null) continue;
      const option = candidate(row, inbound, readyMs, flight, board, { nowMs, day, stale, partial });
      matches.set(flight, option);
    }
    for (const option of matches.values()) if (option) choices.push(option);
  }

  if (!coverage.days.length) return empty('No current departure board. Check later flights with United.');
  if (!choices.length) return empty('No later nonstop fits on the boards checked. Ask United about other routes.');
  choices.sort((a, b) =>
    Number(a.marginMin < 0) - Number(b.marginMin < 0) ||
    a.arrMs - b.arrMs || a.depMs - b.depMs || a.flight.localeCompare(b.flight),
  );
  return { coverage, options: choices.slice(0, limit), reason: null };
}
