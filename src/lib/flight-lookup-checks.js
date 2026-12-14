// ═══ INPUT CHECKS AND LIMIT SETTINGS FOR THE FLIGHT-DATA LOOKUPS ═══
// What /api/fr24-flight accepts as a flight number and /api/aircraft-history as a registration,
// and how the limits on the paid flight-summary calls are read from the environment (the counters
// themselves are in api/_cost-state.ts). Each input check matches what the site's own pages send.
// With the limits enforced (FR24_SUMMARY_LIMIT_MODE=enforce) the function answers 400 for anything
// else before any outside call; in count mode (the default) and in ceiling mode it answers by the
// earlier checks below and only counts what the stricter check would refuse.
//
// Pure: no network, no data imports, so api/ can import it. Tested in
// tests/flight-lookup-checks.test.js.

import { UNITED_EXPRESS_CARRIERS, UNITED_OPERATOR_CALLSIGNS, UNITED_OPERATORS } from './express-operators.js';
import { EXPRESS_OPERATING_PREFIXES } from './flight-link.js';

/**
 * The airline prefixes /api/fr24-flight accepts: United (UA, and UAL; the function turns UAL and a
 * bare number into UA before checking) and every United Express partner code in the repo's own
 * lists. The site's pages put any of these in a lookup: a schedule-board row's ident (OO4737,
 * G7929), a live-feed flight number (G73375) or callsign (SKW5123), each through a `?flight=` link.
 * Built from the lists, so a partner added to any of them is accepted here too.
 */
export const LOOKUP_FLIGHT_PREFIXES = Object.freeze(
  [
    ...new Set([
      'UA',
      'UAL',
      ...EXPRESS_OPERATING_PREFIXES,
      ...Object.keys(UNITED_OPERATORS),
      ...UNITED_EXPRESS_CARRIERS,
      ...UNITED_OPERATOR_CALLSIGNS,
    ]),
  ].sort((a, b) => b.length - a.length || a.localeCompare(b)),
);

// Prefix, then 1-4 digits, then at most one letter (a provider suffix, as in UA526H). A partner
// code that ends in a digit (G7, C5) is part of the prefix, so G73375 is G7 + 3375.
const LOOKUP_FLIGHT_RE = new RegExp(
  `^(?:${LOOKUP_FLIGHT_PREFIXES.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\d{1,4}[A-Z]?$`,
);

/**
 * A flight number /api/fr24-flight looks up.
 *
 * @param {unknown} flight  as the function normalises it: upper case, no spaces, UAL and a bare
 *   number already turned into UA.
 * @returns {boolean}
 */
export function isLookupFlightNumber(flight) {
  return typeof flight === 'string' && LOOKUP_FLIGHT_RE.test(flight);
}

/**
 * The flight-number check /api/fr24-flight applied before the airline check: 1-3 letters, 1-4 digits,
 * at most one letter. In count mode (FR24_SUMMARY_LIMIT_MODE unset) the function still answers by it,
 * so no answer changes until the limits are enforced.
 *
 * @param {unknown} flight  as the function normalises it.
 * @returns {boolean}
 */
export function isBroadFlightNumberShape(flight) {
  return typeof flight === 'string' && /^[A-Z]{1,3}\d{1,4}[A-Z]?$/.test(flight);
}

/**
 * The registration check /api/aircraft-history applied before the US-registration check: 4-8
 * letters and digits. In count mode the function still answers by it.
 *
 * @param {unknown} reg  already upper-cased with hyphens removed.
 * @returns {boolean}
 */
export function isBroadRegistrationShape(reg) {
  return typeof reg === 'string' && /^[A-Z0-9]{4,8}$/.test(reg);
}

/**
 * A US registration as the dashboard sends it to /api/aircraft-history: N, then 1-5 digits, then
 * up to two letters (never I or O), six characters at most. The tails it sends come from the live
 * feed and the hub boards; every United and United Express aircraft in public/data/fleet.json and
 * public/data/starlink.json has this shape.
 *
 * @param {unknown} reg  already upper-cased with hyphens removed.
 * @returns {boolean}
 */
export function isUsRegistration(reg) {
  return typeof reg === 'string' && reg.length <= 6 && /^N\d{1,5}[A-HJ-NP-Z]{0,2}$/.test(reg);
}

/**
 * Whether the limits on the paid flight-summary calls refuse anything (FR24_SUMMARY_LIMIT_MODE).
 * The exact word "enforce" (surrounding spaces allowed) turns them all on; the exact word "ceiling"
 * turns on the daily ceiling alone. Anything else, a blank, an unknown word or either word in
 * another case included, means "count": the calls are counted and logged, and nothing is refused.
 *
 * @param {unknown} raw
 * @returns {'count' | 'ceiling' | 'enforce'}
 */
export function parseLimitMode(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return value === 'enforce' || value === 'ceiling' ? value : 'count';
}

/**
 * When a count kept per UTC day starts again: the start of the UTC day after `day`, as an ISO
 * string, or '' when `day` is not a YYYY-MM-DD date.
 *
 * @param {unknown} day  e.g. '2026-12-12'.
 * @returns {string}  e.g. '2026-12-13T00:00:00.000Z'.
 */
export function nextUtcDayStart(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
  const start = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(start) ? new Date(start + 86_400_000).toISOString() : '';
}

/**
 * A daily call ceiling from an environment value. Unset or blank gives the default; an explicit 0
 * is honoured (a ceiling of 0, which refuses every call once the limits are enforced); anything
 * that is not a number at or above zero falls
 * back to the default (the house rule of getOfficialFr24DailyCap in api/_cost-state.ts and
 * readUsdCap in api/_feature-spend.ts). Blank is checked first because Number('') is 0, which
 * would otherwise read as "off".
 *
 * @param {unknown} raw  e.g. process.env.FR24_SUMMARY_DAILY_CALL_CAP.
 * @param {number} fallback
 * @returns {number}
 */
export function parseDailyCallCap(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
