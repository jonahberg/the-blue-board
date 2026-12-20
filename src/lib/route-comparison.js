// Pre-booking comparisons use only the route archive. Its timestamps are Unix
// MINUTES, including last_seen. UI-facing timestamps and the request clock are ms.
import { isInternationalRoute } from './airport-metadata.js';
import { minFeasibleBlockSeconds } from './board-delay.js';
import { MIN_CONNECTION_TIMES, TERMINAL_WALK_TIMES } from './connection-risk.js';
import { localDate, MIN_LEG_BLOCK_SECONDS } from './flight-history.js';
import { archiveRowLeg, flightLegPath } from './flight-leg.js';
import { addDays, FLIGHT_IDENT_RE, historyDayKind } from './flight-page.js';
import { ON_TIME_GRACE_MIN } from './hub-health.js';
import { isPlausibleDelta, MAX_PLAUSIBLE_BLOCK_SECONDS } from './schedule-plausibility.js';
import { airportTz } from './time-format.js';
import { phaseOfStatusText } from './watch-rules.js';

const MINUTE = 60_000;
const MIN_SAMPLE = 7;
const WINDOWS = ['Before 9 am', '9 am – noon', 'Noon – 4 pm', '4 pm – 8 pm', '8 pm or later'];
const timestamp = (t) => Number.isSafeInteger(t) && t > 0 && t < 1e11;
const code = (iata) => /^[A-Z]{3}$/.test(iata);

// With no terminal assignments, use our hub's default walk. When a domestic
// transfer is not established, use the more conservative international target.
function connectionTarget(from, to, onward, connectionMin) {
  if (!Object.hasOwn(MIN_CONNECTION_TIMES, to) || !Number.isInteger(connectionMin) ||
      connectionMin < 1 || connectionMin > 480) return null;
  const incoming = isInternationalRoute(from, to) ? 'i' : 'd';
  const domestic = onward === 'domestic' || (code(onward) && !isInternationalRoute(to, onward));
  return MIN_CONNECTION_TIMES[to][incoming + (domestic ? 'd' : 'i')] + TERMINAL_WALK_TIMES[to].default;
}

function summarize(rows, marginMin, nowMs) {
  const stats = { observed: rows.length, onTime: 0, late: 0, canceled: 0, diverted: 0, unknown: 0,
    runway: 0, arrivals: 0, met: 0 };
  for (const row of rows) {
    const { kind, basis } = historyDayKind(row);
    if (kind === 'on-time' || kind === 'late') {
      stats[kind === 'late' ? 'late' : 'onTime']++;
      if (basis === 'runway') stats.runway++;
    } else if (kind === 'canceled' || kind === 'diverted') stats[kind]++;
    else stats.unknown++;

    // A real departure is unnecessary for this separate comparison. A runway
    // arrival, an estimate or a diversion tells us nothing about time at the gate.
    if (row.outcome !== 'operated' || !['actual', 'gate'].includes(row.arr_basis) ||
        !timestamp(row.arr_at) || !timestamp(row.sched_arr) || row.arr_at * MINUTE > nowMs ||
        !isPlausibleDelta(row.arr_at * 60, row.sched_arr * 60)) continue;
    stats.arrivals++;
    // As in compareLayovers, never rely on an early arrival to rescue a short layover.
    if (marginMin !== null && Math.max(0, row.arr_at - row.sched_arr) <= marginMin) stats.met++;
  }
  const timed = stats.onTime + stats.late;
  const thin = timed < MIN_SAMPLE;
  return { ...stats, timed, thin, onTimePct: thin ? null : Math.round(100 * stats.onTime / timed) };
}

function upcoming(row, context, day) {
  const { nowMs, asOf, minBlock } = context;
  if (row.outcome !== 'unknown' || row.final || row.airborne_at ||
      (row.status && !['scheduled', 'unknown'].includes(phaseOfStatusText(row.status))) ||
      /closed/i.test(row.status) || !timestamp(row.last_seen) || !timestamp(row.sched_arr)) return null;
  const asOfMs = row.last_seen * MINUTE;
  const cutoff = nowMs - (day === 0 ? 6 : 12) * 60 * MINUTE;
  if (!(asOf >= cutoff && asOf <= nowMs + 5 * MINUTE && asOfMs >= cutoff &&
        asOfMs <= Math.min(nowMs, asOf) + 5 * MINUTE)) return null;

  const block = (row.sched_arr - row.sched_dep) * 60;
  if (!(block >= minBlock && block <= MAX_PLAUSIBLE_BLOCK_SECONDS)) return null;
  for (const side of ['dep', 'arr']) {
    const basis = row[side + '_basis'];
    const at = row[side + '_at'];
    if (!basis && !at) continue;
    if (basis !== 'estimate' || !timestamp(at) ||
        !isPlausibleDelta(at * 60, row['sched_' + side] * 60, { estimate: true })) return null;
  }
  // A slipping departure may move back. Do not revive a flight near or past
  // its published departure, or one whose estimate says it will leave early.
  if (Math.min(row.dep_at || Infinity, row.sched_dep) * MINUTE < nowMs + 30 * MINUTE) return null;
  if (row.arr_at && (row.arr_at - (row.dep_at || row.sched_dep)) * 60 < minBlock) return null;
  const leg = archiveRowLeg(row);
  if (!leg) return null;
  return {
    flight: row.flight_no, day, date: leg.date, href: flightLegPath(row.flight_no, leg),
    depMs: row.sched_dep * MINUTE, arrMs: row.sched_arr * MINUTE, asOfMs,
    delayMin: row.dep_at ? row.dep_at - row.sched_dep : null,
    aircraft: /^[A-Z0-9]{2,6}$/.test(row.aircraft_code) ? row.aircraft_code : '',
  };
}

function describe({ stats, connection, laterCount, delayMin }) {
  const parts = [];
  if (delayMin > 0) parts.push('Departure estimated ' + delayMin + ' min late.');
  if (connection && !connection.thin) {
    parts.push(connection.met + ' of ' + connection.total + ' recorded arrivals left the target time.');
  } else if (!stats.thin) {
    parts.push(stats.onTime + ' of ' + stats.timed + ' timed departures within ' + ON_TIME_GRACE_MIN + ' min.');
  } else {
    parts.push('Too few timed departures to compare reliably.');
  }
  if (stats.canceled) parts.push(stats.canceled + ' canceled.');
  parts.push(laterCount ? laterCount + ' later ' + (laterCount === 1 ? 'nonstop' : 'nonstops') + ' listed.'
    : 'No later backup listed.');
  return parts.join(' ');
}

// Use one comparable outcome for the whole list. Cancellations and diversions
// count against a choice here, never in the displayed departure on-time rate.
function rank(options, sort) {
  if (!options.length) return null;
  const arrival = (a, b) => a.arrMs - b.arrMs || a.depMs - b.depMs || a.flight.localeCompare(b.flight);
  if (sort === 'arrival') {
    options.sort(arrival);
    return 'Earliest scheduled arrival first.';
  }
  const byConnection = options.some((o) => o.connection && !o.connection.thin);
  function record({ stats, connection }) {
    const n = byConnection ? connection.total : stats.timed;
    if (n < MIN_SAMPLE) return -1;
    return (byConnection ? connection.met : stats.onTime) / (n + stats.canceled + stats.diverted);
  }
  options.sort((a, b) => Number(a.delayMin >= 30) - Number(b.delayMin >= 30) ||
    record(b) - record(a) || b.laterCount - a.laterCount || arrival(a, b));
  const delayed = options.some((o) => o.delayMin >= 30) ? ' Departures estimated 30 min late or more rank last.' : '';
  if (!byConnection && options.every((o) => o.stats.thin)) {
    return 'No choice has seven timed departures. More later flights come first, then earlier arrival.' + delayed;
  }
  const metric = byConnection ? 'arrivals leaving the target time' : 'on-time departures';
  return 'We favor ' + metric + ' with at least seven measured flights. Cancellations and diversions count against a flight. ' +
    'Ties favor more backup flights, then earlier arrival.' + delayed;
}

/**
 * Compare one route's prior 28 complete origin-local dates and its next departures.
 * @param {any} payload
 * @param {{nowMs?: number, connectionMin?: number|null, onward?: string, sort?: string, day?: number|null}} [options]
 */
export function compareDepartures(payload, { nowMs = Date.now(), connectionMin = null, onward = '', sort = 'resilience', day = null } = {}) {
  const { from, to, asOf, rows } = payload ?? {};
  const zone = code(from) && airportTz(from);
  const today = localDate(zone || 'UTC', nowMs / 1000);
  const start = addDays(today, -28);
  const end = addDays(today, -1);
  const tomorrow = addDays(today, 1);
  const targetMin = connectionTarget(from, to, onward, connectionMin);
  const marginMin = targetMin === null ? null : connectionMin - targetMin;
  const hour = zone && new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' });
  const band = (min) => {
    if (!hour || !timestamp(min)) return -1;
    const h = Number(hour.format(min * MINUTE));
    return h < 9 ? 0 : h < 12 ? 1 : h < 16 ? 2 : h < 20 ? 3 : 4;
  };

  // A non-hub origin is filed under the hub's ARRIVAL day. Group on departure
  // day instead, and never let an unfinished duplicate revive a settled flight.
  const byLeg = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.origin !== from || row.dest !== to || from === to || !FLIGHT_IDENT_RE.test(row.flight_no)) continue;
    const date = zone && timestamp(row.sched_dep) ? localDate(zone, row.sched_dep * 60) : row.local_date || row.service_date;
    if (!(date >= start && date <= tomorrow)) continue;
    const key = row.flight_no + date;
    const previous = byLeg.get(key)?.row;
    if (previous && (previous.outcome !== 'unknown' && row.outcome === 'unknown' ||
        previous.outcome === row.outcome && previous.last_seen >= row.last_seen)) continue;
    byLeg.set(key, { row, date });
  }

  const history = [];
  const bands = WINDOWS.map(() => []);
  const byFlight = new Map();
  const choices = [];
  const minBlock = Math.max(MIN_LEG_BLOCK_SECONDS, minFeasibleBlockSeconds(from, to));
  for (const { row, date } of byLeg.values()) {
    const index = band(row.sched_dep);
    if (date < today) {
      history.push(row);
      if (index >= 0) bands[index].push(row);
      if (!byFlight.has(row.flight_no)) byFlight.set(row.flight_no, []);
      byFlight.get(row.flight_no).push(row);
      continue;
    }
    const offset = date === today ? 0 : 1;
    if (index < 0 || (day !== null && day !== offset)) continue;
    const option = upcoming(row, { nowMs, asOf, minBlock }, offset);
    if (option) choices.push({ ...option, window: WINDOWS[index] });
  }

  const stats = summarize(history, marginMin, nowMs);
  const windows = bands.flatMap((group, i) => group.length
    ? [{ label: WINDOWS[i], stats: summarize(group, marginMin, nowMs) }] : []);
  const options = choices.map((choice) => {
    const stats = summarize(byFlight.get(choice.flight) ?? [], marginMin, nowMs);
    const connection = targetMin === null ? null : {
      targetMin, marginMin, met: stats.met, total: stats.arrivals, thin: stats.arrivals < MIN_SAMPLE,
    };
    const after = choice.depMs + (90 + Math.max(0, choice.delayMin)) * MINUTE;
    const laterCount = choices.filter((other) => other.day === choice.day &&
      other.depMs + Math.min(0, other.delayMin) * MINUTE >= after).length;
    const option = { ...choice, stats, laterCount, connection };
    return { ...option, evidence: describe(option) };
  });
  const recommendation = rank(options, sort);
  const reason = options.length ? null : 'No recent, upcoming nonstops found for the selected dates.';
  return { from, to, today, tomorrow, start, end, asOf, targetMin, stats, windows, options, recommendation, reason };
}
