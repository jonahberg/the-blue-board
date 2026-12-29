// ═══ FLIGHT PAGE — IS THIS A FLIGHT NUMBER THE PAGE HAS ANYTHING FOR? ═══
// /flight/UA9999 answers 200 for any well-formed number, and the page's script fills it from
// /api/flight. For a number with no archive row in the page's window, /api/flight answers
// `not-found` with no last flight and no 30-day record, before it reads anything else (a plain
// address; api/flight.ts buildBody), and the page says only "We don't have UA9999 on any United hub
// board right now." A crawler never sees that answer (robots.txt disallows /api/), so
// api/flight-page.ts asks the same question itself and sends that page `noindex`.
//
// One deadline for the number and, only after a clean miss, two parallel checks.
// A known number or failed first read never needs the archive health checks.
//   1. the number's own: the page's first read narrowed to one row — does flight_history hold a
//      row for this number from UTC today minus HISTORY_WINDOW_DAYS + 2 days on (api/flight.ts
//      readHistory)?
//   2. the archive is being written: a row since UTC today minus ARCHIVE_ALIVE_DAYS for any of
//      ARCHIVE_WITNESS_FLIGHTS;
//   3. the archive covers the page's window: a row for any of them near the start of the window
//      (1) reads, UTC today minus 32 to minus 28 days.
// (2) and (3) together say the archive is alive. Without (2), a writer that stopped would slowly
// make every number look unknown; without (3), a table emptied and refilled, or a writer back after
// more than 32 days, would make real numbers that are not archived again yet look unknown.
// The answer is one of
//   'known'   the number has a row: the page is served without starting (2, 3);
//   'unknown' (1) answered cleanly with no row AND (2) and (3) each answered cleanly with a row:
//             `noindex`;
//   'doubt'   anything else (no client, an error, a throw, a timeout, an answer of the wrong shape,
//             or an archive that is not alive): the page is served exactly as before.
// Only clean answers count. An error never makes a page `noindex`.
//
// Remembered per instance. (1) per number, in one bounded memo, so the same number under different
// query strings reads once: 'known' for an hour (it can only go stale toward indexable, which is
// how every flight page is served today), 'unknown' for five minutes (a number that starts flying
// must become indexable soon); doubt never. (2, 3) once for all numbers, as one answer: 'alive' for
// ten minutes; 'not alive' for one minute, which caps the reads a stale archive costs at one pair a
// minute while noticing a recovery within a minute; doubt never, as for (1). Concurrent asks share
// one read. A read that ends at the time limit makes the archive count as not answering for a
// minute (NOT_ANSWERING_MS): no page reads it meanwhile, every page is served as before, and checks
// already waiting are released at once; errors that come back fast do not count.
//
// No I/O here: the reads, the clock, the logger and the limits are passed in (api/flight-page.ts).

import { HISTORY_WINDOW_DAYS, addDays } from './flight-page.js';

/**
 * The longest the check may take, all its reads together. A one-row primary-key read normally
 * answers in tens of milliseconds; this leaves room for a cold instance's first connection and caps
 * what a slow database can add to a page the CDN does not have.
 */
export const FLIGHT_KNOWN_TIMEOUT_MS = 800;
/** How long a 'known' answer is remembered. */
export const KNOWN_MEMO_MS = 60 * 60_000;
/** How long an 'unknown' answer is remembered. */
export const UNKNOWN_MEMO_MS = 5 * 60_000;
/** At most this many numbers are remembered per instance. */
export const FLIGHT_KNOWN_MEMO_MAX = 1000;

/**
 * Long-running daily flight numbers, used only to tell whether the flight archive is still being
 * written and still covers the page's 32-day window: if none of them has a recent row, or none has
 * a row near the start of that window, the archive is treated as stale or incomplete and no flight
 * page is marked `noindex`. The guard needs only ONE of them to have each row. If every one of
 * them were retired, the guard would read "not alive" for good: flight pages would all stay
 * indexable (as they were before this check existed), and the log would say the archive looks
 * stale.
 */
export const ARCHIVE_WITNESS_FLIGHTS = Object.freeze([
  'UA1', 'UA2', 'UA3', 'UA4', 'UA5', 'UA6', 'UA7', 'UA12', 'UA15', 'UA16',
  'UA17', 'UA18', 'UA19', 'UA20', 'UA21', 'UA22', 'UA23', 'UA26', 'UA27', 'UA28',
  'UA29', 'UA30', 'UA31', 'UA32', 'UA33', 'UA34', 'UA35', 'UA36', 'UA37', 'UA38',
  'UA39', 'UA40', 'UA41', 'UA42', 'UA43', 'UA46', 'UA47', 'UA50', 'UA51', 'UA52',
]);
/** "Recent" for the archive-alive read: on or after UTC today minus this many days. */
export const ARCHIVE_ALIVE_DAYS = 2;
/**
 * "Near the start of the page's window" for the coverage read: UTC today minus this many days
 * through UTC today minus ARCHIVE_COVERED_TO_DAYS (the window itself starts at the first).
 */
export const ARCHIVE_COVERED_FROM_DAYS = HISTORY_WINDOW_DAYS + 2;
export const ARCHIVE_COVERED_TO_DAYS = 28;
/** How long an 'alive' answer is remembered. */
export const ALIVE_MEMO_MS = 10 * 60_000;
/** How long a 'not alive' answer is remembered (never more than a minute). */
export const NOT_ALIVE_MEMO_MS = 60_000;
/** The stale-archive line is logged at most this often per instance. */
export const STALE_LOG_EVERY_MS = 10 * 60_000;
export const STALE_ARCHIVE_MESSAGE =
  'flight-page: the flight archive looks stale or incomplete (no recent row, or no row near the start of the 32-day window, for any of its long-running daily flights); flight pages are being served indexable';
/** While the database fails, each read's error line is written at most this often per instance. */
export const ERROR_LOG_EVERY_MS = 60_000;
/** A database error message in a log line is cut to this many characters. */
export const LOG_MESSAGE_MAX = 200;
/**
 * After a read ends at the time limit, the archive is treated as not answering for this long: no
 * flight page reads it, every page is served as before (as on the live site), and the first request
 * after it tries again. So a database that never answers costs one page per instance per minute
 * the time limit, not every page.
 */
export const NOT_ANSWERING_MS = 60_000;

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
 * The first service day that counts as recent for the archive-alive read.
 *
 * @param {number} nowMs
 * @returns {string} 'YYYY-MM-DD'
 */
export function archiveAliveSince(nowMs) {
  return addDays(new Date(nowMs).toISOString().slice(0, 10), -ARCHIVE_ALIVE_DAYS);
}

/**
 * The service days the coverage read looks in: the start of the page's own window.
 *
 * @param {number} nowMs
 * @returns {{ from: string, to: string }} 'YYYY-MM-DD', both inclusive
 */
export function archiveCoveredRange(nowMs) {
  const utcToday = new Date(nowMs).toISOString().slice(0, 10);
  return { from: addDays(utcToday, -ARCHIVE_COVERED_FROM_DAYS), to: addDays(utcToday, -ARCHIVE_COVERED_TO_DAYS) };
}

/**
 * A database error message as one short log line: whitespace collapsed, cut to LOG_MESSAGE_MAX
 * characters (a gateway can answer with a whole HTML page).
 *
 * @param {unknown} text
 * @returns {string}
 */
export function logMessage(text) {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length <= LOG_MESSAGE_MAX ? line : `${line.slice(0, LOG_MESSAGE_MAX - 1)}…`;
}

/**
 * A log that writes the first line, then at most one line per `everyMs`; the next line it writes
 * says how many it dropped in between. One per read, so a failing database logs a line a minute
 * per read instead of one per request.
 *
 * @param {{ log: (line: string) => void, everyMs?: number, now?: () => number }} options
 * @returns {{ write: (line: string) => void, reset: () => void }}
 */
export function createLogLimiter({ log, everyMs = ERROR_LOG_EVERY_MS, now = () => Date.now() }) {
  let writtenAt = -Infinity;
  let dropped = 0;
  return {
    write(line) {
      const t = now();
      if (t - writtenAt < everyMs) {
        dropped += 1;
        return;
      }
      writtenAt = t;
      log(dropped ? `${line} (${dropped} more like it not logged)` : line);
      dropped = 0;
    },
    reset() {
      writtenAt = -Infinity;
      dropped = 0;
    },
  };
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
 * The archive-alive answer: a row is 'alive', a clean empty answer 'not-alive', anything else doubt.
 *
 * @param {unknown} answer
 * @returns {'alive' | 'not-alive' | 'doubt'}
 */
export function classifyAliveAnswer(answer) {
  const verdict = classifyArchiveAnswer(answer);
  return verdict === 'known' ? 'alive' : verdict === 'unknown' ? 'not-alive' : 'doubt';
}

/**
 * @typedef {'known' | 'unknown' | 'doubt'} FlightKnown
 * @typedef {'alive' | 'not-alive' | 'doubt'} ArchiveAlive
 * @typedef {(ident: string, nowMs: number, deadlineMs: number) => unknown} ArchiveRead  resolves to `{ data, error }`
 *   (or null when there is no client); may throw or reject.
 * @typedef {(nowMs: number, deadlineMs: number) => unknown} ArchiveAliveRead  the same, for the archive-alive reads.
 */

/**
 * The archive is alive only when both of its reads say so; one clean "no row" says it is not;
 * anything else is doubt.
 *
 * @param {ArchiveAlive} recent
 * @param {ArchiveAlive} covered
 * @returns {ArchiveAlive}
 */
export function combineAlive(recent, covered) {
  if (recent === 'not-alive' || covered === 'not-alive') return 'not-alive';
  return recent === 'alive' && covered === 'alive' ? 'alive' : 'doubt';
}

const LATE = Symbol('late');

/** A promise and the function that resolves it. */
function deferred() {
  /** @type {(value: unknown) => void} */
  let resolve = () => {};
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * The check, with its memos.
 *
 * @param {{ read: ArchiveRead, readAlive?: ArchiveAliveRead, readCovered?: ArchiveAliveRead,
 *   now?: () => number, timeoutMs?: number,
 *   knownMs?: number, unknownMs?: number, max?: number, aliveMs?: number, notAliveMs?: number,
 *   staleLogEveryMs?: number, warn?: (message: string) => void, notAnsweringMs?: number,
 *   timedOut?: (answer: unknown) => boolean }} options  `timedOut` says whether an answer is the
 *   reader's own "ran out of time" (api/_bounded.ts boundedQuery), which counts as no answer.
 * @returns {{ check: (ident: string) => Promise<FlightKnown>, rows: (ident: string) => any[], coolingDown: () => boolean, size: () => number, reset: () => void }}
 */
export function createFlightKnownCheck({
  read,
  readAlive,
  readCovered,
  now = () => Date.now(),
  timeoutMs = FLIGHT_KNOWN_TIMEOUT_MS,
  knownMs = KNOWN_MEMO_MS,
  unknownMs = UNKNOWN_MEMO_MS,
  max = FLIGHT_KNOWN_MEMO_MAX,
  aliveMs = ALIVE_MEMO_MS,
  notAliveMs = NOT_ALIVE_MEMO_MS,
  staleLogEveryMs = STALE_LOG_EVERY_MS,
  warn = () => {},
  notAnsweringMs = NOT_ANSWERING_MS,
  timedOut = () => false,
}) {
  /** @type {Map<string, { verdict: FlightKnown, until: number, rows?: any[] }>} */
  const memo = new Map();
  /** @type {Map<string, Promise<FlightKnown>>} */
  const inFlight = new Map();
  /** @type {{ verdict: ArchiveAlive, until: number } | null} */
  let alive = null;
  /** @type {Promise<ArchiveAlive> | null} */
  let aliveInFlight = null;
  let staleLoggedAt = -Infinity;
  /** Until when the archive counts as not answering (a read ended at the time limit). */
  let notAnsweringUntil = -Infinity;
  /** Resolves when the archive starts counting as not answering, releasing every waiting check. */
  let wake = deferred();
  let waiters = 0;

  function startNotAnswering() {
    if (now() < notAnsweringUntil) return;
    notAnsweringUntil = now() + notAnsweringMs;
    const woken = wake;
    wake = deferred();
    woken.resolve(LATE);
  }

  /**
   * `promise`, or LATE as soon as the archive starts counting as not answering: a request that came
   * in during another's wait is released with it instead of waiting out its own.
   *
   * @template T
   * @param {Promise<T>} promise
   * @returns {Promise<T | typeof LATE>}
   */
  function untilWoken(promise) {
    waiters += 1;
    const current = wake;
    return Promise.race([promise, /** @type {Promise<typeof LATE>} */ (current.promise)]).finally(() => {
      waiters -= 1;
      // Nobody waits any more: a fresh one, so finished checks leave nothing behind on the old one.
      if (waiters === 0 && wake === current) wake = deferred();
    });
  }

  /**
   * One read using only the time left on the original page deadline. A late answer loses the race and is
   * dropped: a timeout is doubt, never remembered.
   *
   * @template T
   * @param {() => unknown} run
   * @param {(answer: unknown) => T} classify
   * @param {number} deadline
   * @param {boolean} [ownsRead] Only a timeout of the underlying read triggers the cooldown.
   * @returns {Promise<T | 'doubt'>}
   */
  async function bounded(run, classify, deadline, ownsRead = true) {
    const remaining = deadline - now();
    if (remaining <= 0) return 'doubt';
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve(LATE), remaining);
    });
    try {
      const answer = await Promise.race([Promise.resolve().then(run), late]);
      if (answer === LATE || isTimedOut(answer)) {
        if (ownsRead) startNotAnswering();
        return 'doubt';
      }
      return classify(answer);
    } catch {
      return 'doubt';
    } finally {
      clearTimeout(timer);
    }
  }

  /** @param {unknown} answer */
  function isTimedOut(answer) {
    try {
      return Boolean(timedOut(answer));
    } catch {
      return false;
    }
  }

  /** @param {string} ident @param {number} at @param {number} deadline @returns {Promise<FlightKnown>} */
  function askNumber(ident, at, deadline) {
    const pending = inFlight.get(ident);
    if (pending) return pending;
    let rows;
    const asked = bounded(() => read(ident, at, deadline), answer => {
      const verdict = classifyArchiveAnswer(answer);
      if (verdict === 'known') rows = answer.data;
      return verdict;
    }, deadline)
      .then((verdict) => {
        if (verdict !== 'doubt') {
          memo.delete(ident);
          if (memo.size >= max) memo.delete(/** @type {string} */ (memo.keys().next().value));
          memo.set(ident, { verdict, rows, until: now() + (verdict === 'known' ? knownMs : unknownMs) });
        }
        return verdict;
      })
      .finally(() => {
        if (inFlight.get(ident) === asked) inFlight.delete(ident);
      });
    inFlight.set(ident, asked);
    return asked;
  }

  /** @param {number} at @param {number} deadline @returns {Promise<ArchiveAlive>} */
  function askAlive(at, deadline) {
    if (alive && now() < alive.until) return Promise.resolve(alive.verdict);
    // Another number may have missed sooner even though its request began
    // later. Bound this caller's wait without shortening the shared read.
    if (aliveInFlight) {
      const shared = aliveInFlight;
      return bounded(() => shared, (answer) => /** @type {ArchiveAlive} */ (answer), deadline, false);
    }
    if (typeof readAlive !== 'function' || typeof readCovered !== 'function') return Promise.resolve('doubt');
    const asked = Promise.all([
      bounded(() => readAlive(at, deadline), classifyAliveAnswer, deadline),
      bounded(() => readCovered(at, deadline), classifyAliveAnswer, deadline),
    ])
      .then(([recent, covered]) => {
        const verdict = combineAlive(recent, covered);
        if (verdict === 'alive') alive = { verdict, until: now() + aliveMs };
        else if (verdict === 'not-alive') {
          alive = { verdict, until: now() + notAliveMs };
          if (now() - staleLoggedAt >= staleLogEveryMs) {
            staleLoggedAt = now();
            warn(STALE_ARCHIVE_MESSAGE);
          }
        } else alive = null;
        return verdict;
      })
      .finally(() => {
        if (aliveInFlight === asked) aliveInFlight = null;
      });
    aliveInFlight = asked;
    return asked;
  }

  return {
    async check(ident) {
      const key = String(ident);
      const hit = memo.get(key);
      const remembered = hit && now() < hit.until ? hit.verdict : null;
      // An unrelated timeout should not strip an already verified route record.
      // Still suppress negative answers and all new reads until recovery.
      if (remembered === 'known') return 'known';
      if (now() < notAnsweringUntil) return 'doubt';
      const at = now();
      const deadline = at + timeoutMs;
      const own = remembered || (await untilWoken(askNumber(key, at, deadline)));
      if (own === LATE || now() < notAnsweringUntil) return 'doubt';
      if (own !== 'unknown') return own;
      if (now() >= deadline) return 'doubt';
      return (await untilWoken(askAlive(at, deadline))) === 'alive' ? 'unknown' : 'doubt';
    },
    rows(ident) {
      const entry = memo.get(ident);
      return entry && entry.until > now() ? entry.rows ?? [] : [];
    },
    coolingDown: () => now() < notAnsweringUntil,
    size: () => memo.size,
    reset() {
      memo.clear();
      inFlight.clear();
      alive = null;
      aliveInFlight = null;
      staleLoggedAt = -Infinity;
      notAnsweringUntil = -Infinity;
      wake = deferred();
    },
  };
}
