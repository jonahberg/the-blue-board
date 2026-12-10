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
//   dashboard ?flight= address `writeLegParams`, `readLegParams` (the leg plus its departure)
//   live aircraft ↔ leg        `liveFlightIsLeg` (strict, or lenient on purpose)
//   the leg's day in words     `legDayWords`, `legDayLabel`
//   a times answer ↔ leg       `timesAreLeg`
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

/** A departure in a dashboard address is trusted only this close to now. */
const DEP_WINDOW_SEC = 4 * 86400;

/**
 * Put a leg into the dashboard's `?flight=` address (`from`, `to`, `date` and its departure `dep`),
 * or take it out with no leg.
 *
 * @param {URLSearchParams} params
 * @param {{from: string, to: string, date: string, dep?: number} | null} leg
 */
export function writeLegParams(params, leg) {
  for (const k of ['from', 'to', 'date', 'dep']) params.delete(k);
  const pin = leg ? parseLegPin(leg) : null;
  if (!pin) return;
  for (const [k, v] of Object.entries(pin)) params.set(k, v);
  if (Number(leg?.dep) > 0) params.set('dep', String(Math.floor(Number(leg.dep))));
}

/**
 * Whether a leg is still held to its day: yesterday's, today's or tomorrow's at its origin. A leg
 * whose day is over (or too far ahead) is no leg: a watch or a link then answers for the number,
 * the flight in progress or the next to leave, as it always has.
 *
 * @param {{from: string, date: string} | null} leg
 * @param {number} nowSec
 */
export function legIsCurrent(leg, nowSec) {
  const today = leg?.from ? legDay(leg.from, nowSec) : '';
  if (!today || !leg?.date) return false;
  return Math.abs(Date.parse(`${leg.date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) <= 86400e3;
}

/**
 * The leg in a dashboard address, or null — also null for a leg whose day is over
 * (`legIsCurrent`). A departure more than four days from now is dropped (0), never trusted.
 *
 * @param {URLSearchParams} params
 * @param {number} nowSec
 * @returns {{from: string, to: string, date: string, dep: number} | null}
 */
export function readLegParams(params, nowSec) {
  const pin = parseLegPin(params);
  if (!pin || !legIsCurrent(pin, nowSec)) return null;
  const text = String(params.get('dep') || '').trim();
  const dep = /^\d{9,11}$/.test(text) ? Number(text) : 0;
  return { ...pin, dep: dep && Math.abs(dep - nowSec) <= DEP_WINDOW_SEC ? dep : 0 };
}

/** A live aircraft is this leg only from an hour before its scheduled departure… */
const LIVE_EARLY_SEC = 3600;
/** …to this long after it (the longest United legs, plus delays). */
const LIVE_LATE_SEC = 20 * 3600;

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
  return !dep || (nowSec >= dep - LIVE_EARLY_SEC && nowSec <= dep + LIVE_LATE_SEC);
}

/** 'YYYY-MM-DD' → "Thu, Dec 10" (a leg's day is a calendar date, read in UTC). */
export function legDayWords(date) {
  const t = Date.parse(`${date}T12:00:00Z`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
}

/**
 * The leg's day in words when it is not today at its origin ("Wed, Dec 9"), else ''. A panel that
 * shows yesterday's leg must not read as today's.
 *
 * @param {{from: string, date: string} | null} leg
 * @param {number} nowSec
 */
export function legDayLabel(leg, nowSec) {
  if (!leg?.date || !leg.from) return '';
  const today = legDay(leg.from, nowSec);
  return today && leg.date !== today ? legDayWords(leg.date) : '';
}

/**
 * Whether an /api/flight-times answer is this leg, by what cannot change in flight: its origin and
 * its day by the day rule (the number is the one asked for). Never the destination: a diversion
 * changes it, and a diverted leg is still this leg. A leg pinned by its departure (`dep`) is
 * trusted to the endpoint's own pin when the answer carries no day. Without a leg any answer stands.
 *
 * @param {any} times
 * @param {{from: string, to: string, date: string, dep?: number} | null} leg
 */
export function timesAreLeg(times, leg) {
  if (!leg) return true;
  if (!times) return false;
  if (String(times.origin?.iata || '').toUpperCase() !== leg.from) return false;
  const iso = times.departure?.gate?.scheduled || times.departure?.takeoff?.scheduled || '';
  const day = legDay(leg.from, Date.parse(iso) / 1000);
  return day ? day === leg.date : Number(leg.dep) > 0;
}
