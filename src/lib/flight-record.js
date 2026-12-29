import { cityFor } from './airports.js';
import { addDays, historyPeriod, summarizeHistory, historyWords, FLIGHT_IDENT_RE } from './flight-page.js';
import { ON_TIME_GRACE_MIN } from './hub-health.js';
import { fleetTypeLink } from './fleet-type-link.js';
import { localDate } from './flight-history.js';
import { HUB_TZ } from './hubTz.js';
import { directory } from './flight-directory.js';
import { routeLink } from './route-link.js';

// Only the same route seen repeatedly can name a flight. Require all current
// legs to agree. In particular, never infer a through flight's final city.
const airport = /^[A-Z]{3}$/;
const valid = r => r && airport.test(r.origin) && airport.test(r.dest) &&
  r.origin !== r.dest && /^\d{4}-\d{2}-\d{2}$/.test(r.service_date);
const pair = r => r.origin + '-' + r.dest;

export function flightRecord(ident, rows, today, nowSec) {
  if (!FLIGHT_IDENT_RE.test(ident) || !Array.isArray(rows)) return null;
  // The archive files departures by origin hub day, other flights by arrival
  // hub day. After midnight UTC the US departure day can still be in progress.
  if (!today) {
    const first = rows.find(valid);
    if (!first) return null;
    today = localDate(HUB_TZ[first.origin] || HUB_TZ[first.dest] || 'UTC', nowSec);
  }
  const recent = rows.filter(r => valid(r) && r.service_date >= addDays(today, -2) &&
    r.service_date <= addDays(today, 1));
  if (!recent.length || new Set(recent.map(pair)).size !== 1) return null;
  const {origin, dest} = recent[0];
  const summary = summarizeHistory(rows.filter(valid), {origin, dest, today});
  if (summary.withTime < 2) return null;
  const from = cityFor(origin) || origin;
  const to = cityFor(dest) || dest;
  const route = from + ' to ' + to;
  const title = 'United ' + ident + ' Flight Status — ' + route;
  const words = historyWords(summary);
  const period = historyPeriod(summary);
  const reliability = `${summary.counts['on-time']} of ${summary.withTime} recorded departures left within ${ON_TIME_GRACE_MIN} minutes of schedule`;
  const typical = summary.typicalLateMin
    ? ` Median delay when late ≈ ${summary.typicalLateMin} min.`
    : ' Check times and the inbound plane.';
  // This is a dated example of a type used on this route, never today's assignment.
  const sample = today < '2026-12-24' ? [] : directory.filter(r => r.origin === origin && r.dest === dest);
  const aircraft = fleetTypeLink(sample.find(r => r.ident === ident)?.type, 'site');
  const others = sample.filter(r => r.ident !== ident).slice(0,4).map(r => r.ident);
  return {
    title: title.length <= 65 ? title : 'United ' + ident + ' Flight Status — ' + origin + ' to ' + dest,
    description: `United ${ident} ${origin} to ${dest}. ${reliability} (${period}).${typical}`,
    lead: `On ${ident} from ${origin} to ${dest}, ${reliability} (${period}).`,
    aircraft,
    origin, dest, route, others, compare: routeLink(origin,dest)?.href,
    period: summary.start + ' – ' + summary.end,
    record: [words.count, words.typical, words.note].filter(Boolean).join(' '),
    recent: summary.days.filter(day => day.kind !== 'no-data').slice(-3).reverse().map(day =>
      day.date + ' · ' + (day.delayMin == null || day.kind === 'diverted' ? day.kind :
        day.delayMin === 0 ? 'on schedule' : Math.abs(day.delayMin) + ' min ' +
        (day.delayMin > 0 ? 'after schedule' : 'early'))),
  };
}

// Sitemap membership is reevaluated against completed, timed flights.
// Require three distinct departure days in the past week, one within 3 days.
export function activeNumbers(rows, today) {
  const dates = new Map();
  const current = new Map();
  const start = addDays(today,-7);
  const recent = addDays(today,-2);
  const end = addDays(today,1);
  for (const r of rows) {
    if (!valid(r) || !FLIGHT_IDENT_RE.test(r.flight_no) || r.service_date < start || r.service_date > end) continue;
    if (r.service_date >= recent) {
      if (!current.has(r.flight_no)) current.set(r.flight_no, new Set());
      current.get(r.flight_no).add(pair(r));
    }
    if (r.outcome !== 'operated' ||
        !['gate','actual','runway'].includes(r.dep_basis) || !(r.sched_dep > 0 && r.dep_at > 0) ||
        r.service_date >= today) continue;
    const key = r.flight_no + pair(r);
    if (!dates.has(key)) dates.set(key, new Set());
    dates.get(key).add(r.service_date);
  }
  const cutoff = addDays(today,-3);
  return directory.filter(r => {
    const days = dates.get(r.ident + pair(r));
    const routes = current.get(r.ident);
    return routes?.size === 1 && routes.has(pair(r)) && days?.size >= 3 && [...days].some(day => day >= cutoff);
  }).map(r => r.ident);
}
