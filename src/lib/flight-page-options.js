// Same-day options from the selected flight's already-loaded board. Never treat
// a schedule as inventory or substitute a different local day for the ticket.
import { dataAgeSeverity } from './data-age.js';
import { boardRowLeg, flightLegPath, legDay, legIs } from './flight-leg.js';
import { FLIGHT_IDENT_RE, shortDate } from './flight-page.js';
import { flightLegState, formatLocalTime, minutesPhrase } from './flight-verdict.js';
import { routeLink } from './route-link.js';
import { classifySchedStatus, returnedToGate } from './schedule-status.js';
import { isPlausibleDelta } from './schedule-plausibility.js';
import { airportTz } from './time-format.js';

const disruption = new Set(['canceled', 'delayed', 'gate-return', 'overdue']);
const beforeDeparture = new Set([...disruption, 'scheduled', 'boarding']);
const recent = (at, now) => at > 0 && at <= now && dataAgeSeverity(now - at) === 'recent';

function ticket(row) {
  const from = row?.airport?.origin?.code?.iata;
  const to = row?.airport?.destination?.code?.iata;
  const dep = Number(row?.time?.scheduled?.departure);
  if (!routeLink(from, to) || !Number.isSafeInteger(dep) || dep > 8640000000000 || row?._source?.scheduleTimeDerivedFromActual?.departure) return null;
  const date = legDay(from, dep);
  return date ? { from, to, dep, date } : null;
}

// Prefer the origin's departures. An arrival board at the destination may
// cover only part of the departure day, so never claim these are all flights.
export function laterDepartures(boards, row, ident, nowSec) {
  const current = ticket(row);
  if (!current || current.dep < nowSec - 86400 || row.time.real?.departure || row.time.real?.arrival) return [];
  if (!beforeDeparture.has(flightLegState(row, nowSec).state)) return [];
  const choices = new Map();
  for (const board of boards) {
    const at = Number(board.data?.meta?.generatedAt);
    if (!recent(at, nowSec) || !Array.isArray(board.data?.flights)) continue;
    for (const flight of board.data.flights) {
      const number = flight?.identification?.number?.default;
      if (number === ident || typeof number !== 'string' || !FLIGHT_IDENT_RE.test(number) ||
          flight.airport?.origin?.code?.iata !== current.from || flight.airport?.destination?.code?.iata !== current.to) continue;
      const dep = Number(flight.time?.scheduled?.departure);
      if (!Number.isSafeInteger(dep) || !(dep > current.dep) || dep - current.dep > 25 * 3600 ||
          flight._source?.scheduleTimeDerivedFromActual?.departure || !legIs(boardRowLeg(flight, board), current)) continue;
      // Conflicting boards, or two departures under one number that cannot be
      // distinguished by the dated link, are unsafe options.
      const old = choices.get(number);
      const status = classifySchedStatus(flight, 'departures', nowSec);
      if (old === null || (old && old.dep !== dep) || dep <= nowSec || status.pastDue ||
          flight.time?.real?.departure || flight.time?.real?.arrival || returnedToGate(flight.status) ||
          !['scheduled', 'estimated', 'delayed'].includes(status.key)) {
        choices.set(number, null);
        continue;
      }
      if (!old || board.dir === 'departures') choices.set(number, { ident: number, dep, at });
    }
  }
  return [...choices.values()].filter(Boolean).sort((a, b) => a.dep - b.dep).slice(0, 3);
}

export function backupView(payload, state, nowSec) {
  if (!beforeDeparture.has(state)) return null;
  const current = ticket(payload.leg.row);
  if (!current || current.date < legDay(current.from, nowSec) || (payload.asked && !legIs(current, payload.asked))) return null;
  const { from, to, date, dep } = current;
  const flights = [];
  for (const alt of payload.later || []) {
    if (!Number.isSafeInteger(alt?.dep) || !recent(alt.at, nowSec) || alt.dep <= nowSec || alt.dep <= dep || alt.dep - dep > 25 * 3600 ||
        legDay(from, alt.dep) !== date || alt.ident === payload.ident || !FLIGHT_IDENT_RE.test(alt.ident)) continue;
    flights.push({
      text: `${alt.ident} · ${formatLocalTime(alt.dep, airportTz(from))}`,
      href: flightLegPath(alt.ident, current),
    });
  }
  if (!flights.length && !disruption.has(state)) return null;
  return {
    flights,
    title: flights.length ? `Later nonstops from ${from} to ${to} · ${shortDate(date)}` : `Later nonstops from ${from} to ${to}`,
    note: flights.length
      ? 'Scheduled departure times. Check flight status, seats and rebooking with United.'
      : 'We can’t verify a later nonstop for this date. Check other departures and confirm seats with United.',
    compare: routeLink(from, to).href,
  };
}

// Only an arrival change can quantify a loss of connection time. A delay
// leaving the origin, touchdown or a lower bound cannot establish gate time.
export function connectionNote(leg, dest, boardAt, nowSec) {
  if (!dest) return '';
  if (leg.state === 'canceled') return `Connecting at ${dest}? Ask United to rebook both legs together.`;
  if (leg.state === 'diverted') return `Check with United before counting on a connection at ${dest}.`;
  if (leg.state === 'arrival-unconfirmed' || leg.state === 'gate-return') return 'Confirm your arrival and onward boarding times with United.';
  const { actualTimeSec: at, schedTimeSec: sched, basis, derivedActual } = leg.arrEv;
  const estimate = ['estimate', 'derived', 'live'].includes(basis);
  const gate = basis === 'gate' && at <= nowSec && nowSec - at < 3600;
  if (!derivedActual && sched > 0 && at > sched + 300 && isPlausibleDelta(at, sched, { estimate }) &&
      (gate || (estimate && at > nowSec && recent(boardAt, nowSec)))) {
    const lost = minutesPhrase((at - sched) / 60);
    return `If your next flight leaves on schedule, ${gate ? 'you have' : 'you could have'} ${lost} less time to connect at ${dest}. Check when boarding closes.`;
  }
  return leg.state === 'delayed' ? `A departure delay can shrink in the air. Check the arrival estimate at ${dest} against your next boarding deadline.` : '';
}

export function inboundNote(inbound, origin, depSec, nowSec) {
  if (!inbound?.arrMin || !(depSec > nowSec)) return '';
  const at = inbound.arrMin * 60;
  const estimate = inbound.arrBasis === 'estimate' && at >= nowSec && recent(inbound.seenSec, nowSec);
  if (!estimate && !(inbound.arrBasis === 'gate' && at <= nowSec)) return '';
  const gap = Math.round((depSec - at) / 60);
  const subject = estimate ? 'Your inbound plane is due' : 'Your inbound plane reached the gate';
  const offset = gap === 0 ? 'at your scheduled departure time' :
    `${minutesPhrase(gap)} ${gap < 0 ? 'after' : 'before'} your scheduled departure`;
  return `${subject} at ${origin} ${offset}. ${gap <= 0 ? 'Check for a new departure time or aircraft change.' : 'United can still change the aircraft.'}`;
}
