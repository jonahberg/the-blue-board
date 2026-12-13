// ═══ THE OWED REQUEST TO DELETE A VISITOR'S ALERT RECORD ═══
// Removing the last watched flight, or Clear all, asks the server to delete this browser's alert
// record (POST /api/push-subscribe {action: 'unsubscribe'}), and the browser ends its own push
// subscription at once. If the request does not get through, src/app/state/watch.tsx keeps the
// record's address (STORAGE_KEYS.pushDeleteOwed, as `owedDelete` writes it) and sends the request
// again each time the site is opened or the tab comes back into view, never on a timer. The retries
// end, and the stored address is removed, when the server settles it (`deleteSettled`), when the
// visitor watches a flight again, or 30 days after the first request (`owedDeleteOver`).
//
// Why 30 days: nothing else removes the record of flights that have finished, so the browser keeps
// asking for a month of the visitor's own visits (one small request each, nothing in between), and
// on its first visit after that drops the stored address rather than keep it in the browser for good.
// A first request stamped more than a day ahead of the clock (the clock was wrong when it was written)
// counts as over too, so a bad clock cannot keep it far past the month.
//
// DOM-free, no I/O; the clock is passed in.

/** How long after the first request the browser keeps trying. */
export const OWED_DELETE_MAX_MS = 30 * 24 * 3600e3;
/** How far ahead of the clock a first request may be stamped before it counts as a wrong clock. */
const CLOCK_AHEAD_SLACK_MS = 24 * 3600e3;

/**
 * What is stored while a delete is owed: the record's address and when the first request went.
 *
 * @param {string} endpoint
 * @param {number} nowMs
 * @returns {string}
 */
export function owedDelete(endpoint, nowMs) {
  return JSON.stringify({ endpoint, since: nowMs });
}

/**
 * The stored owed delete, or null for anything that cannot be read (the caller then drops it).
 *
 * @param {string | null} raw
 * @returns {{endpoint: string, since: number} | null}
 */
export function readOwedDelete(raw) {
  let value;
  try {
    value = JSON.parse(String(raw ?? ''));
  } catch {
    return null;
  }
  const endpoint = value?.endpoint;
  const since = value?.since;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || typeof since !== 'number' || !Number.isFinite(since)) {
    return null;
  }
  return { endpoint, since };
}

/**
 * Have the retries run their course (30 days since the first request)? A first request stamped more
 * than a day ahead of now was stamped by a wrong clock: over as well. A clock that steps back a
 * little does not cancel the delete.
 *
 * @param {{since: number}} owed
 * @param {number} nowMs
 */
export function owedDeleteOver(owed, nowMs) {
  return owed.since - nowMs > CLOCK_AHEAD_SLACK_MS || nowMs - owed.since >= OWED_DELETE_MAX_MS;
}

/**
 * Does the server's answer settle the delete? Yes when it confirms it (`success: true`), and when it
 * says alerts are not configured (`configured: false`: nothing it could delete now). An error
 * answer (a limit, a server error) arrives as a body, not as a failure (src/app/data/api.ts
 * postJson), and does not settle it.
 *
 * @param {unknown} answer
 * @returns {boolean}
 */
export function deleteSettled(answer) {
  const a = /** @type {any} */ (answer);
  return a?.success === true || a?.configured === false;
}
