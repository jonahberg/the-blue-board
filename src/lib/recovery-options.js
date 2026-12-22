// Local comparison of United departures already on hand. A schedule says nothing
// about available seats, ticket eligibility, or whether an agent can rebook a leg.
import { blockVerdict, minFeasibleBlockSeconds, scheduledBlockSeconds } from './board-delay.js';
import { disruption, gateTimeMs } from './connection-outlook.js';
import { computeConnectionRisk, MAX_CONNECTION_MINUTES, staleConnectionGate } from './connection-pairing.js';
import { dataAgeSeverity } from './data-age.js';
import { boardRowLeg, flightLegPath } from './flight-leg.js';
import { flightLink } from './flight-link.js';
import { getStartOfHubDay, HUB_TZ } from './hubTz.js';
import { boardAgeSec, boardAsOfMs } from './schedule-load.js';
import { isPlausibleDelta, MAX_PLAUSIBLE_BLOCK_SECONDS } from './schedule-plausibility.js';
import { classifySchedStatus } from './schedule-status.js';
import { phaseOfStatusText } from './watch-rules.js';

const MINUTE = 60_000;
const TRANSFERS = ['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX'];

function departure(row, flight, board, flags, nowMs) {
  const t = row.time;
  if (t.real?.departure || t.real?.arrival ||
      disruption({ status: row.status?.generic?.type }) || row.cancelled || row.diverted) return null;
  const status = classifySchedStatus(row, 'departures', nowMs / 1000);
  if (!['scheduled', 'estimated', 'delayed'].includes(status.key) || status.pastDue) return null;

  const dep = t.scheduled.departure;
  const arr = t.scheduled.arrival;
  const depEst = t.estimated?.departure;
  // A provider can repeat the timetable as its revised arrival even after a slip.
  const arrEst = depEst > dep && t.estimated?.arrival === arr ? null : t.estimated?.arrival;
  const block = scheduledBlockSeconds(row);
  if (!block || !Number.isFinite(arr) || !isPlausibleDelta(depEst, dep, { estimate: true }) ||
      !isPlausibleDelta(arrEst, arr, { estimate: true })) return null;

  // Carry a departure slip through to arrival only if there is no arrival
  // estimate. An older board cannot promise an early arrival or a shorter block.
  const depMs = (depEst || dep) * 1000;
  const projected = arr + Math.max(0, (depEst || dep) - dep);
  const arrMs = (flags.stale ? Math.max(projected, arrEst || 0) : arrEst || projected) * 1000;
  const leg = boardRowLeg(row, board);
  if (!leg) return null;
  const minimum = minFeasibleBlockSeconds(leg.from, leg.to);
  const elapsed = (arrMs - depMs) / 1000;
  if (!(elapsed > 0 && elapsed <= MAX_PLAUSIBLE_BLOCK_SECONDS) || block < minimum ||
      blockVerdict(elapsed, block, minimum) !== 'ok') return null;

  return {
    flight, origin: leg.from, destination: leg.to, leg, href: flightLegPath(flight, leg),
    depMs, arrMs, scheduledDepMs: dep * 1000, scheduledArrMs: arr * 1000,
    terminal: String(row.airport.origin.info?.terminal || '').trim(),
    gate: String(row.airport.origin.info?.gate || '').trim(),
    arrivalTerminal: String(row.airport.destination.info?.terminal || '').trim(),
    estimated: !!(depEst || arrEst), ...flags,
  };
}

function connect(inbound, readyMs, choice, nowMs) {
  // Don't gain a connection by assuming a departure delay will hold.
  const usableDepMs = Math.min(choice.depMs, choice.scheduledDepMs);
  if (usableDepMs <= readyMs) return null;
  const risk = computeConnectionRisk({
    hub: choice.origin,
    inbound: { td: { ...inbound, arrival: { gate: { scheduled: new Date(readyMs).toISOString() } } } },
    outbound: { td: {
      origin: { iata: choice.origin, terminal: choice.terminal }, destination: { iata: choice.destination },
      departure: { gate: { scheduled: new Date(usableDepMs).toISOString() } },
    } },
  }, nowMs);
  if (risk.risk !== 'SAFE' && risk.risk !== 'MODERATE') return null;
  return { ...choice, connectionMin: risk.connectionMin, walkMin: risk.walkTime, marginMin: risk.buffer - risk.mct };
}

function itinerary(conn, nowMs) {
  const hub = conn?.hub;
  const first = conn?.inbound?.td;
  const last = conn?.outbound?.td;
  const dest = last?.destination?.iata;
  if (!Object.hasOwn(HUB_TZ, hub) || first?.destination?.iata !== hub || last?.origin?.iata !== hub ||
      !/^[A-Z]{3}$/.test(dest) || dest === hub || first?.success === false || last.success === false || first.stale || last.stale) {
    return { reason: 'Check both flight routes with United before choosing another flight.' };
  }
  if (disruption(first)) return { reason: 'Ask United to reroute you from your current airport.' };
  const eta = gateTimeMs(first.arrival?.gate);
  const bookedMs = gateTimeMs({ scheduled: last.departure?.gate?.scheduled });
  // A canceled onward flight has no departure left to confirm. Only the arrival must be current.
  const staleGate = staleConnectionGate(conn, nowMs);
  const unconfirmed = staleGate === 'arrival' || (staleGate && !disruption(last));
  const overdue = eta < nowMs && !first.arrival?.gate?.actual && first.arrival?.etaSource !== 'live-ground';
  const runwayOnly = first.arrival?.landing?.actual && !first.arrival.gate?.actual && !first.arrival.gate?.estimated;
  if (!eta || !bookedMs || overdue || runwayOnly || first.timesUnavailable || !Number.isFinite(nowMs) ||
      (first.arrival.gate.actual && eta > nowMs) || phaseOfStatusText(first.status) === 'likely_canceled' ||
      unconfirmed) {
    return { reason: 'Confirm your gate times with United before choosing a backup.' };
  }
  return { hub, dest, first, readyMs: Math.max(eta, nowMs), bookedMs, flight: conn.outbound.w?.flight };
}

function departures(boards, hub, destinations, nowMs, booked, coverage) {
  const starts = [0, 1, 2].map((day) => getStartOfHubDay(hub, day, new Date(nowMs)));
  const bookedDay = booked && starts.findLastIndex((start) => start * 1000 <= booked.bookedMs);
  const choices = [];
  for (const day of [0, 1]) {
    // The relative board key can belong to yesterday after hub midnight. Never
    // restore a flight absent from the newest copy of this hub's local day.
    const board = Object.values(boards ?? {}).filter((b) =>
      b?.hub === hub && b.dir === 'departures' && b.dayStartSec === starts[day] && Array.isArray(b.rows),
    ).sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
    if (!board || board.meta?.providerDeferred) continue;
    const asOfMs = boardAsOfMs(board.meta, board.fetchedAt, 0);
    const age = boardAgeSec(board.meta, board.serverNowMs, nowMs) ?? (nowMs - asOfMs) / 1000;
    const partial = Boolean(board.partial || board.error || board.meta?.pagesFailed);
    const severity = dataAgeSeverity(age);
    const stale = Boolean(board.stale || board.degraded || severity !== 'recent');
    if (coverage) {
      coverage.partial ||= partial;
      coverage.stale ||= stale;
    }
    if (severity === 'stale' || !(asOfMs > 0 && asOfMs <= nowMs + 5 * MINUTE)) continue;
    if (coverage) {
      coverage.days.push(day);
      coverage.asOfMs = Math.min(coverage.asOfMs ?? asOfMs, asOfMs);
    }
    const matches = new Map();
    for (const row of board.rows) {
      const dest = row?.airport?.destination?.code?.iata;
      if (row?.airport?.origin?.code?.iata !== hub || !destinations.has(dest)) continue;
      const flight = flightLink(row.identification?.number?.default)?.ident;
      const dep = row.time?.scheduled?.departure;
      if (!flight || !Number.isFinite(dep) || !(dep >= starts[day] && dep < starts[day + 1])) continue;
      if (booked && (dep * 1000 <= booked.bookedMs || (flight === booked.flight && day === bookedDay))) continue;
      // Same number, route and local date is one leg. A conflicting cancellation
      // or departure always disqualifies the leg, regardless of row order.
      const key = flight + dest;
      const prior = matches.get(key);
      if (prior === null) continue;
      const option = departure(row, flight, board, { day, stale, partial, asOfMs }, nowMs);
      matches.set(key, prior && prior.scheduledDepMs !== option?.scheduledDepMs ? null : option);
    }
    for (const option of matches.values()) if (option) choices.push(option);
  }
  return choices;
}

/** Use the reconciled connection and raw departure boards, independent of display filters. */
export function rankRecoveryOptions({ conn, boards, nowMs, limit = 3 }) {
  const coverage = { days: [], asOfMs: null, partial: false, stale: false };
  const empty = (reason) => ({ coverage, options: [], reason });
  const trip = itinerary(conn, nowMs);
  if (trip.reason) return empty(trip.reason);
  const choices = departures(boards, trip.hub, new Set([trip.dest]), nowMs, trip, coverage)
    .map((option) => connect(trip.first, trip.readyMs, option, nowMs)).filter(Boolean);
  if (!coverage.days.length) return empty('No current departure board. Check later flights with United.');
  if (!choices.length) return empty('No later nonstop fits on the boards checked. Ask United about other routes.');
  choices.sort((a, b) =>
    Number(a.marginMin < 0) - Number(b.marginMin < 0) ||
    a.arrMs - b.arrMs || a.depMs - b.depMs || a.flight.localeCompare(b.flight),
  );
  return { coverage, options: choices.slice(0, limit), reason: null };
}

// Allow a useful detour on a short route without sending someone across the
// country and back. Compare fastest plausible blocks, independent of delays.
function reasonableVia({ hub, first, dest }, via) {
  const origin = first.origin?.iata;
  if (!/^[A-Z]{3}$/.test(origin) || origin === dest || origin === hub || [origin, hub, dest].includes(via)) return false;
  const direct = minFeasibleBlockSeconds(hub, dest);
  const onward = minFeasibleBlockSeconds(via, dest);
  return !direct || !onward ||
    minFeasibleBlockSeconds(hub, via) + onward <= direct + Math.max(direct, 75 * 60);
}

/** Two safe transfers, joined in absolute time across each hub's own local dates. */
export function rankConnectingOptions({ conn, boards, onwardBoards, nowMs, limit = 3 }) {
  const trip = itinerary(conn, nowMs);
  if (trip.reason) return { options: [], reason: trip.reason };
  const hubs = new Set(TRANSFERS.filter((hub) => reasonableVia(trip, hub)));
  const onward = new Map();
  const choices = [];
  for (const leg of departures(boards, trip.hub, hubs, nowMs, trip)) {
    const first = connect(trip.first, trip.readyMs, leg, nowMs);
    if (!first || first.marginMin < 0 || first.depMs - trip.readyMs > 24 * 60 * MINUTE) continue;
    const via = first.destination;
    if (!onward.has(via)) onward.set(via, departures(onwardBoards, via, new Set([trip.dest]), nowMs));
    const inbound = { origin: { iata: trip.hub }, destination: { iata: via, terminal: first.arrivalTerminal } };
    // An early arrival is not guaranteed. A late one eats into the transfer once.
    const readyMs = Math.max(first.scheduledArrMs, first.arrMs);
    for (const next of onward.get(via)) {
      if (next.flight === first.flight || next.flight === trip.flight ||
          Math.max(next.depMs - first.arrMs, next.scheduledDepMs - first.scheduledArrMs) >= MAX_CONNECTION_MINUTES * MINUTE) continue;
      const second = connect(inbound, readyMs, next, nowMs);
      if (!second || second.marginMin < 0) continue;
      choices.push({
        via, first, second, marginMin: Math.min(first.marginMin, second.marginMin), arrMs: second.arrMs,
        stale: first.stale || second.stale, partial: first.partial || second.partial,
        asOfMs: Math.min(first.asOfMs, second.asOfMs),
      });
    }
  }
  choices.sort((a, b) => Number(a.stale) - Number(b.stale) || a.arrMs - b.arrMs ||
    b.marginMin - a.marginMin || a.first.depMs - b.first.depMs || a.via.localeCompare(b.via));

  // Keep the strongest pairing for each final flight. Prefer different hubs
  // before repeating a hub within the same freshness group.
  const seen = new Set();
  const hubsUsed = new Set();
  const options = [];
  const repeats = [];
  for (const option of choices) {
    if (seen.has(option.second.href)) continue;
    seen.add(option.second.href);
    (hubsUsed.has(option.via) ? repeats : options).push(option);
    hubsUsed.add(option.via);
  }
  const ranked = options.concat(repeats).sort((a, b) => Number(a.stale) - Number(b.stale));
  return { options: ranked.slice(0, limit), reason: ranked.length ? null :
    'No one-stop route meets both connection targets on the boards checked. Ask United about other routes.' };
}
