// ═══ FLIGHT PAGE — IS THIS A FLIGHT NUMBER THE PAGE HAS ANYTHING FOR? ═══
// /flight/UA9999 answers 200 for any well-formed number, and the page's script fills it from
// /api/flight. For a number with no archive row in the page's window, /api/flight answers
// `not-found` with no last flight and no 30-day record, before it reads anything else (a plain
// address; api/flight.ts buildBody), and the page says only "We don't have UA9999 on any United hub
// board right now." A crawler never sees that answer (robots.txt disallows /api/), so
// api/flight-page.ts asks the same question itself and sends that page `noindex`.
//
// The question is the page's own first read narrowed to one row: does flight_history hold a row
// for this number from UTC today minus HISTORY_WINDOW_DAYS + 2 days on (api/flight.ts
// readHistory)? The answer is one of
//   'known'   at least one row: the page is served exactly as before;
//   'unknown' the read succeeded and found none: the page goes `noindex`;
//   'doubt'   anything else (no client, an error, a throw, a timeout, an answer of the wrong
//             shape): the page is served exactly as before, and nothing is remembered.
// Only a clean, empty answer is 'unknown'. An error never is.
//
// Remembered per number, per instance, in one bounded memo, so the same number asked under
// different query strings reads once: 'known' for an hour (it can only go stale toward indexable,
// which is how every flight page is served today), 'unknown' for five minutes (a number that starts
// flying must become indexable soon). Concurrent asks for one number share one read.
//
// No I/O here: the read, the clock and the limits are passed in (api/flight-page.ts).

import { HISTORY_WINDOW_DAYS, addDays } from './flight-page.js';

/**
 * The longest the check may take. A one-row primary-key read normally answers in tens of
 * milliseconds; this leaves room for a cold instance's first connection and caps what a slow
 * database can add to a page the CDN does not have.
 */
export const FLIGHT_KNOWN_TIMEOUT_MS = 800;
/** How long a 'known' answer is remembered. */
export const KNOWN_MEMO_MS = 60 * 60_000;
/** How long an 'unknown' answer is remembered. */
export const UNKNOWN_MEMO_MS = 5 * 60_000;
/** At most this many numbers are remembered per instance. */
export const FLIGHT_KNOWN_MEMO_MAX = 1000;

/**
 * The first service day the page's own archive read covers (api/flight.ts readHistory).
 *
 * @param {number} nowMs
 * @returns {string} 'YYYY-MM-DD'
 */
export function archiveWindowStart(nowMs) {
  return addDays(new Date(nowMs).toISOString().slice(0, 10), -(HISTORY_WINDOW_DAYS + 2));
}

/**
 * One archive answer, as supabase-js gives it, in the three words above.
 *
 * @param {unknown} answer  `{ data, error }`, or anything else.
 * @returns {'known' | 'unknown' | 'doubt'}
 */
export function classifyArchiveAnswer(answer) {
  if (!answer || typeof answer !== 'object') return 'doubt';
  const { data, error } = /** @type {{ data?: unknown, error?: unknown }} */ (answer);
  if (error || !Array.isArray(data)) return 'doubt';
  return data.length > 0 ? 'known' : 'unknown';
}

/**
 * @typedef {'known' | 'unknown' | 'doubt'} FlightKnown
 * @typedef {(ident: string, nowMs: number) => unknown} ArchiveRead  resolves to `{ data, error }`
 *   (or null when there is no client); may throw or reject.
 */

/**
 * The check, with its memo.
 *
 * @param {{ read: ArchiveRead, now?: () => number, timeoutMs?: number, knownMs?: number,
 *   unknownMs?: number, max?: number }} options
 * @returns {{ check: (ident: string) => Promise<FlightKnown>, size: () => number, reset: () => void }}
 */
export function createFlightKnownCheck({
  read,
  now = () => Date.now(),
  timeoutMs = FLIGHT_KNOWN_TIMEOUT_MS,
  knownMs = KNOWN_MEMO_MS,
  unknownMs = UNKNOWN_MEMO_MS,
  max = FLIGHT_KNOWN_MEMO_MAX,
}) {
  /** @type {Map<string, { verdict: FlightKnown, until: number }>} */
  const memo = new Map();
  /** @type {Map<string, Promise<FlightKnown>>} */
  const inFlight = new Map();

  /** @param {string} ident @returns {Promise<FlightKnown>} */
  async function ask(ident) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    /** @type {FlightKnown} */
    let verdict;
    try {
      // A late answer loses the race and is dropped: a timeout is doubt, never remembered.
      verdict = classifyArchiveAnswer(await Promise.race([Promise.resolve().then(() => read(ident, now())), late]));
    } catch {
      verdict = 'doubt';
    } finally {
      clearTimeout(timer);
    }
    if (verdict !== 'doubt') {
      memo.delete(ident);
      if (memo.size >= max) memo.delete(/** @type {string} */ (memo.keys().next().value));
      memo.set(ident, { verdict, until: now() + (verdict === 'known' ? knownMs : unknownMs) });
    }
    return verdict;
  }

  return {
    check(ident) {
      const key = String(ident);
      const hit = memo.get(key);
      if (hit && now() < hit.until) return Promise.resolve(hit.verdict);
      const pending = inFlight.get(key);
      if (pending) return pending;
      const asked = ask(key).finally(() => inFlight.delete(key));
      inFlight.set(key, asked);
      return asked;
    },
    size: () => memo.size,
    reset() {
      memo.clear();
      inFlight.clear();
    },
  };
}
