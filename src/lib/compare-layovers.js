// A planning comparison, not observed connections: each direction has its own
// archive sample. No traveler data or actual inbound-to-onward pairing is used.
import { US_AIRPORTS, INTL_AIRPORTS } from './airport-metadata.js';
import { MAX_CONNECTION_MINUTES } from './connection-pairing.js';
import { planConnection } from './connection-planner.js';
import { localDate } from './flight-history.js';
import { flightLink } from './flight-link.js';
import { addDays } from './flight-page.js';
import { HUB_TZ } from './hubTz.js';
import { isPlausibleDelta } from './schedule-plausibility.js';

export const DOMESTIC_AIRPORTS = Object.freeze([...US_AIRPORTS].filter(code => !INTL_AIRPORTS.has(code)).sort());
export const DOMESTIC_HUBS = Object.freeze(Object.keys(HUB_TZ).filter(code => DOMESTIC_AIRPORTS.includes(code)));
const code = value => typeof value === 'string' && /^[a-z]{3}$/i.test(value.trim()) ? value.trim().toUpperCase() : '';
const clockMinute = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const epochMinute = n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;
const invalid = error => ({ error, plans: [], recommendation: null, reason: '' });

// The API's local_date is the departure day. For a non-hub origin service_date
// can belong to the arrival day at the hub. Never count today or tomorrow.
function history(payloads, from, to) {
  const payload = payloads.find(p => p?.from === from && p.to === to);
  if (!Array.isArray(payload?.rows) || payload.error || payload.partial ||
      !/^\d{4}-\d{2}-\d{2}$/.test(payload.today) ||
      payload.start !== addDays(payload.today, -28) || payload.end !== addDays(payload.today, -1)) return [];
  const unique = new Map();
  for (const row of payload.rows) {
    const day = row?.local_date;
    if (row?.origin !== from || row.dest !== to || typeof day !== 'string' ||
        day < payload.start || day > payload.end || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (['gate', 'actual'].includes(row.arr_basis) && row.arr_at * 60_000 > payload.asOf) continue;
    const flight = flightLink(row.flight_no)?.ident;
    if (!flight) continue;
    // At most one observation for the same number, direction and local date.
    // Conflicting duplicates cannot be a reliable result or an extra backup.
    const key = day + flight;
    if (!unique.has(key)) unique.set(key, row);
    else if (JSON.stringify(unique.get(key)) !== JSON.stringify(row)) unique.set(key, null);
  }
  return [...unique.values()].filter(Boolean);
}

function evidence(from, to, plan, payloads) {
  const { hub, minutes, departAt } = plan;
  const { target, margin } = planConnection(hub, 'dd', minutes, 0);
  const days = new Set();
  let measured = 0;
  let kept = 0;
  // All inbound departure times on this route, with the same planned layover.
  // Only positive arrival delay consumes it. Early arrivals earn no credit.
  for (const row of history(payloads, from, hub)) {
    if (row.outcome !== 'operated' || !['gate', 'actual'].includes(row.arr_basis) ||
        !epochMinute(row.sched_arr) || !epochMinute(row.arr_at) ||
        !isPlausibleDelta(row.arr_at * 60, row.sched_arr * 60)) continue;
    days.add(row.local_date);
    measured++;
    if (Math.max(0, row.arr_at - row.sched_arr) <= margin) kept++;
  }

  // Count later scheduled departures on observed days only. A day with only
  // canceled flights is a zero. An absent board supplies no evidence either way.
  const byDay = new Map();
  const planned = clockMinute(departAt);
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: HUB_TZ[hub], hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
  for (const row of history(payloads, hub, to)) {
    if (!epochMinute(row.sched_dep) || localDate(HUB_TZ[hub], row.sched_dep * 60) !== row.local_date) continue;
    const previous = byDay.get(row.local_date) ?? 0;
    const eligible = row.outcome === 'operated' ||
      (row.outcome === 'unknown' && !/cancel|divert/i.test(row.status ?? ''));
    // Enforce the clock gap and elapsed time. On a spring-forward morning
    // 03:00 may be only an hour after 01:00. Never borrow the following day.
    const later = eligible && clockMinute(clock.format(row.sched_dep * 60_000)) >= planned + 90 &&
      clockMinute(clock.format((row.sched_dep - 90) * 60_000)) >= planned;
    byDay.set(row.local_date, previous + Number(later));
  }
  const counts = [...byDay.values()].sort((a, b) => a - b);
  const n = counts.length;
  const medianBackups = n ? (counts[Math.floor((n - 1) / 2)] + counts[Math.floor(n / 2)]) / 2 : null;
  return {
    days, byDay,
    stats: {
      hub, minutes, departAt, target, margin, measured, kept, arrivalDays: days.size,
      pct: measured ? Math.round(100 * kept / measured) : null,
      medianBackups, backupDays: n, noBackupDays: counts.filter(count => !count).length,
    },
  };
}

const overlap = (a, b) => [...a.keys()].filter(day => b.has(day)).length;

// Conservative decision rules for comparing the observed samples, not forecasts.
function verdict(a, b) {
  const tradeoff = reason => ({ recommendation: null, reason });
  if (Math.min(a.stats.measured, b.stats.measured) < 30 ||
      overlap(a.days, b.days) < 21 || overlap(a.byDay, b.byDay) < 21) {
    return tradeoff('A comparison needs 30 measured arrivals per route and 21 shared days of both arrival and onward records.');
  }
  if (Math.abs(clockMinute(a.stats.departAt) - clockMinute(b.stats.departAt)) > 120) {
    return tradeoff('The departures are more than two hours apart on their local clocks. Earlier departures usually leave more time for backups.');
  }
  const [first, other] = [a.stats, b.stats].sort((x, y) => y.kept / y.measured - x.kept / x.measured);
  if (first.margin < 0 && other.margin < 0) return tradeoff('Neither planned layover meets our target before any delay.');
  const edge = first.kept * other.measured - other.kept * first.measured;
  if (edge * 10 < first.measured * other.measured) {
    return tradeoff('The shares meeting our target are less than 10 percentage points apart. Compare the extra minutes and later schedules.');
  }
  if (first.medianBackups < other.medianBackups || first.noBackupDays * other.backupDays > other.noBackupDays * first.backupDays) {
    return tradeoff('More of the measured delays fit the ' + first.hub + ' layover, but ' + other.hub + ' had a stronger backup schedule.');
  }
  return {
    recommendation: first.hub,
    reason: 'More of the measured delays fit the ' + first.hub + ' layover. A typical day had at least as many later scheduled departures.',
  };
}

/**
 * Validate without payloads first. Then pass successful /api/route responses in any order.
 * @param {{from:string, to:string, plans: Array<{hub:string, minutes:number, departAt:string}>}} input
 * @param {any[]} [payloads]
 */
export function compareLayovers(input, payloads = []) {
  const from = code(input?.from);
  const to = code(input?.to);
  if (!DOMESTIC_AIRPORTS.includes(from) || !DOMESTIC_AIRPORTS.includes(to) || from === to) {
    return invalid('Choose two different supported U.S. airports.');
  }
  if (!Array.isArray(input.plans) || input.plans.length !== 2) return invalid('Enter two layovers.');
  const plans = Array.from(input.plans, p => ({ hub: code(p?.hub), minutes: p?.minutes, departAt: p?.departAt }));
  if (new Set(plans.map(p => p.hub)).size !== 2 ||
      plans.some(p => !DOMESTIC_HUBS.includes(p.hub) || p.hub === from || p.hub === to)) {
    return invalid('Choose two different U.S. hubs between your departure and destination airports.');
  }
  if (plans.some(p => !Number.isInteger(p.minutes) || p.minutes < 1 || p.minutes >= MAX_CONNECTION_MINUTES)) {
    return invalid('Enter each layover in whole minutes from 1 to 479.');
  }
  if (plans.some(p => typeof p.departAt !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.departAt))) {
    return invalid('Enter both onward departure times in the local time of each hub.');
  }
  const results = plans.map(p => evidence(from, to, p, Array.isArray(payloads) ? payloads : []));
  return { error: null, plans: results.map(r => r.stats), ...verdict(results[0], results[1]) };
}
