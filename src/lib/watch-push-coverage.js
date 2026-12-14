// ═══ WHICH WATCHED FLIGHTS BACKGROUND ALERTS FOLLOW ═══
// The browser keeps up to 20 watched flights (watch-utils.js MAX_WATCHED); the server's background
// alerts follow at most 10. The tab posts its whole list, newest first, on every add and remove
// (src/app/state/watch.tsx), and api/push-subscribe.ts sanitizeWatches keeps, in that order, the
// first 10 numbers it accepts, skipping one it already holds. This mirrors that rule so the watch
// panel can say which flights the server does not follow; tests/watch-push-coverage.test.js posts
// the same lists through the real handler and checks the two agree. It changes nothing posted.

import { FLIGHT_IDENT_RE } from './flight-page.js';

/** api/push-subscribe.ts MAX_WATCHES. */
export const PUSH_MAX_WATCHES = 10;

/**
 * A watched number as api/push-subscribe.ts normalizeFlight stores it, or null when it refuses it:
 * UAL929, UA0929 and 929 are UA929; a callsign or a suffixed number (UA526H) is dropped.
 * @param {unknown} raw
 * @returns {string|null}
 */
function serverFlight(raw) {
  if (typeof raw !== 'string') return null;
  let q = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (q.startsWith('UAL')) q = 'UA' + q.slice(3);
  if (/^\d{1,4}$/.test(q)) q = 'UA' + q;
  q = q.replace(/^UA0+(?=\d)/, 'UA');
  return FLIGHT_IDENT_RE.test(q) ? q : null;
}

/**
 * What the server follows of the tab's list, posted in this order.
 *
 * @param {Array<{flight: string}>|null|undefined} watched  the tab's list, newest first.
 * @returns {{followed: string[], notCovered: string[]}}  `followed`: the numbers the server keeps,
 *   as it stores them; `notCovered`: the tab's entries (as the tab prints them) whose number the
 *   server does not follow, in list order.
 */
export function backgroundAlertCoverage(watched) {
  const followed = [];
  for (const entry of Array.isArray(watched) ? watched : []) {
    if (followed.length >= PUSH_MAX_WATCHES) break;
    const flight = serverFlight(entry?.flight);
    if (flight && !followed.includes(flight)) followed.push(flight);
  }
  const notCovered = (Array.isArray(watched) ? watched : [])
    .filter((entry) => {
      const flight = serverFlight(entry?.flight);
      return !flight || !followed.includes(flight);
    })
    .map((entry) => String(entry?.flight ?? ''));
  return { followed, notCovered };
}

/**
 * The watch panel's sentence when its list is longer than the server follows, naming the flights
 * background alerts do not cover; '' otherwise.
 *
 * @param {Array<{flight: string}>|null|undefined} watched
 * @returns {string}
 */
export function backgroundAlertsLimitText(watched) {
  if (!Array.isArray(watched) || watched.length <= PUSH_MAX_WATCHES) return '';
  const { followed, notCovered } = backgroundAlertCoverage(watched);
  if (notCovered.length === 0) return '';
  const count = `${followed.length} flight${followed.length === 1 ? '' : 's'}`;
  return `Background alerts follow ${count}. Not covered: ${notCovered.join(', ')} (followed while this tab is open).`;
}
