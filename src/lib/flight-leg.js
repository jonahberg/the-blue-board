// ═══ ONE LEG OF A FLIGHT NUMBER ═══
// United flies one number on several legs a day: UA564 is ORD → IAH, then IAH → YYC. A flight
// number alone does not say which leg, so every surface that shows one leg carries the leg itself:
// flight number, origin, destination and day.
//
// THE DAY RULE: a leg's day is the calendar date of its scheduled departure in the origin
// airport's own time zone, the date on the ticket (`legDay`). The board row, the address, the API
// and the page's words all use it. The archive (flight_history, sql/021) files a leg from a
// non-hub airport under the destination hub's ARRIVAL day instead, so an archive row is read
// through the same rule (`archiveRowLeg`), never compared by its service_date. With no scheduled
// departure, or an origin whose zone is unknown, there is no leg: the day is never guessed.
//
//   board row → leg            `boardRowLeg`
//   leg → flight page          `flightLegPath`, `flightLegHref`   /flight/UA564?from=ORD&to=IAH&date=2026-12-10
//   address → leg              `parseLegPin`     (strict: anything malformed is no leg at all)
//   archive row → leg          `archiveRowLeg`, `legMatches`
//   live aircraft ↔ leg        `liveFlightIsLeg` (strict, or lenient on purpose)
//   the leg's day in words     `legDayWords`
// An address without a leg (/flight/UA564) still works: the page then picks the leg by its stated
// rule (flight-page-data.js `pickCurrentLeg`).
//
// DOM-free, no clock (every function that needs "now" takes it), no I/O.

import { localDate, observeFlight } from './flight-history.js';
import { flightLink } from './flight-link.js';
import { flightPagePath } from './flight-page.js';
import { airportTz } from './time-format.js';

const CODE_RE = /^[A-Z]{3}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A leg's day: the date of its scheduled departure at the origin airport, 'YYYY-MM-DD'.
 * `fallback` when the origin's zone or the time is unknown (the page's own UTC wording only:
 * identity never takes a fallback).
 *
 * @param {string} origin  IATA code.
 * @param {number} depSec  scheduled departure, epoch seconds.
 * @param {string} [fallback]
 */
export function legDay(origin, depSec, fallback = '') {
  const tz = airportTz(origin);
  return tz && depSec > 0 ? localDate(tz, depSec) : fallback;
}

/**
 * The leg a schedule board row is, or null when the row cannot be one (no route, no time to date
 * it by, a row the live feed made up when the provider failed). `observeFlight` (the archive's own
 * reading of a board row) decides whether it is a leg at all.
 *
 * @param {any} flight  a board row.
 * @param {{hub: string, dir: 'departures'|'arrivals'}} board  the board it is on.
 * @returns {{from: string, to: string, date: string, dep: number} | null}  `dep` is the row's
 *   scheduled departure in epoch seconds (0 when it has none): /api/flight-times pins a leg by it.
 */
export function boardRowLeg(flight, { hub, dir }) {
  const { row } = observeFlight(flight, { dir, hub, observedAtSec: 0 });
  if (!row) return null;
  const dep = Number(flight?.time?.scheduled?.departure) || 0;
  const date = legDay(row.origin, dep);
  return date ? { from: row.origin, to: row.dest, date, dep } : null;
}

/** The archive's service day for a board row (the day its record is kept under), or ''. */
export function boardRowServiceDate(flight, { hub, dir }) {
  return observeFlight(flight, { dir, hub, observedAtSec: 0 }).row?.service_date || '';
}

/**
 * An archive row (flight_history: times in minutes) as a leg, by the day rule.
 *
 * @param {any} row
 * @returns {{from: string, to: string, date: string, dep: number} | null}
 */
export function archiveRowLeg(row) {
  if (!row) return null;
  const dep = (Number(row.sched_dep) || 0) * 60;
  const date = legDay(row.origin, dep);
  return date ? { from: row.origin, to: row.dest, date, dep } : null;
}

/** Whether two legs are the same leg (route and day). */
export function legIs(leg, pin) {
  return !!leg && !!pin && leg.from === pin.from && leg.to === pin.to && leg.date === pin.date;
}

/** Whether an archive row (flight_history) is this leg. */
export function legMatches(row, pin) {
  return legIs(archiveRowLeg(row), pin);
}

/**
 * Read a leg from an address's query, strictly: all three of `from`, `to` and `date`, each well
 * formed, the date a real calendar date (2026-02-31 is no date), or no leg.
 *
 * @param {URLSearchParams | Record<string, unknown>} params
 * @returns {{from: string, to: string, date: string} | null}
 */
export function parseLegPin(params) {
  const get = (k) => {
    const v = typeof params?.get === 'function' ? params.get(k) : params?.[k];
    const one = Array.isArray(v) ? v[0] : v;
    return typeof one === 'string' ? one.trim().toUpperCase() : '';
  };
  const from = get('from');
  const to = get('to');
  const date = get('date');
  if (!CODE_RE.test(from) || !CODE_RE.test(to) || from === to || !DATE_RE.test(date)) return null;
  const t = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== date) return null;
  return { from, to, date };
}

/** `from=ORD&to=IAH&date=2026-12-10`, or '' with no leg. */
export function legQuery(leg) {
  const pin = leg ? parseLegPin(leg) : null;
  return pin ? new URLSearchParams(pin).toString() : '';
}

/** The flight page for one leg: `/flight/UA564?from=ORD&to=IAH&date=2026-12-10` (no leg: `/flight/UA564`). */
export function flightLegPath(ident, leg) {
  const q = legQuery(leg);
  return `${flightPagePath(ident)}${q ? `?${q}` : ''}`;
}

/**
 * The flight page for a printed number's leg, or null when the number has no page of its own.
 * Decided by the raw number (`flightLink`): a provider letter suffix (UA526H) is another flight
 * than UA526, so it gets no link rather than a link to the wrong flight.
 *
 * @param {unknown} rawIdent  the row's own number, suffix and all.
 * @param {{from: string, to: string, date: string} | null} leg
 */
export function flightLegHref(rawIdent, leg) {
  const link = flightLink(rawIdent);
  return link ? flightLegPath(link.ident, leg) : null;
}

/**
 * The flight page a flight alert opens (api/cron/watch-alerts.ts): the watched leg's page when the
 * watch is pinned to a leg whose day the day rule can tell, else the flight's own page. The day is
 * worked out here from the scheduled departure and the origin (`legDay`), never taken from the
 * watch's stored date, which is a UTC date when the origin's zone was unknown.
 *
 * @param {{flight?: string, legDep?: string, legOrigin?: string, legDest?: string} | null} watch
 * @returns {string | null}  null when the number has no page.
 */
export function watchedLegHref(watch) {
  const depSec = Math.floor(Date.parse(watch?.legDep || '') / 1000);
  const from = String(watch?.legOrigin || '');
  const to = String(watch?.legDest || '');
  const leg = depSec > 0 && from && to ? { from, to, date: legDay(from, depSec) } : null;
  return flightLegHref(watch?.flight, leg);
}

/** A live aircraft is this leg only from an hour before its scheduled departure… */
const LIVE_EARLY_SEC = 3600;
/** …to this long after it (the longest United legs, plus delays). */
const LIVE_LATE_SEC = 20 * 3600;

/** Check the departure even if the schedule has incomplete airport information. */
export function inLiveLegWindow(dep, nowSec) {
  return nowSec >= dep - LIVE_EARLY_SEC && nowSec <= dep + LIVE_LATE_SEC;
}

/**
 * Whether a live-feed aircraft flying this number IS this leg: the same route, while the leg could
 * be in the air. The feed knows a number, not a leg: another leg of the number in the air is not
 * this one. A live flight with no route is not vouched for.
 *
 * @param {{origin?: string, dest?: string} | null} live
 * @param {{from: string, to: string, dep?: number} | null} leg
 * @param {number} nowSec
 */
export function liveFlightIsLeg(live, leg, nowSec, { lenient = false } = {}) {
  if (!live || !leg) return false;
  const up = (v) => String(v || '').toUpperCase();
  const lo = up(live.origin);
  const ld = up(live.dest);
  const from = up(leg.from);
  const to = up(leg.to);
  // Lenient: the route-only rule of a page or card that names no leg — an end the feed or the
  // leg does not know is no contradiction, and there is no time window.
  if (lenient) return !(lo && from && lo !== from) && !(ld && to && ld !== to);
  if (lo !== from || ld !== to) return false;
  const dep = Number(leg.dep) || 0;
  return !dep || inLiveLegWindow(dep, nowSec);
}

/** 'YYYY-MM-DD' → "Thu, Dec 10" (a leg's day is a calendar date, read in UTC). */
export function legDayWords(date) {
  const t = Date.parse(`${date}T12:00:00Z`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
}

