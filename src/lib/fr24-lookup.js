// ═══ FR24 FLIGHT LOOKUP — QUERY + PRESENTATION MODEL ═══
// What a typed flight number becomes, what colour and word a returned status gets, and
// whether the answer needs the leg-date disclaimer.
//
// Extracted from src/dashboard/main.js (:7418-7426 lookupFR24Flight normalisation,
// :7463-7465 status colours, :7492-7504 the F048 leg disclaimer, :7540-7543 fmtTime).

/**
 * Status → colour. DATA, not theme: these are the shipped palette values, and the
 * rendering layer always prints the status WORD beside the swatch, so the colour is
 * never the only carrier of the state.
 */
export const FR24_STATUS_COLORS = {
  'en-route': '#22c55e',
  'on-ground': '#f59e0b',
  landed: '#3b82f6',
  scheduled: '#6b7280',
  unknown: '#6b7280',
};

/** @param {string|null|undefined} status */
export function fr24StatusColor(status) {
  return FR24_STATUS_COLORS[status] || FR24_STATUS_COLORS.unknown;
}

/** 'en-route' → 'EN ROUTE'. */
export function fr24StatusLabel(status) {
  return String(status || 'unknown').replace(/-/g, ' ').toUpperCase();
}

/**
 * What the visitor typed → what the endpoint is asked for.
 *
 * Bare digits are United by assumption (this is a United dashboard), and `UAL123` is
 * the ICAO spelling of the same flight the IATA-keyed endpoint calls `UA123`.
 *
 * @param {string} query
 * @returns {string}
 */
export function normalizeFr24Query(query) {
  let q = String(query || '').trim().toUpperCase().replace(/\s+/g, '');
  if (/^\d{1,4}$/.test(q)) q = `UA${q}`;
  if (q.startsWith('UAL') && /\d/.test(q[3])) q = `UA${q.slice(3)}`;
  return q;
}

/**
 * F048 — whether this answer is about a leg the visitor may not have meant.
 *
 * A flight number flies several legs a day and the live/summary tier returns whichever
 * is active or most recent. Without this label the modal is silently authoritative
 * about somebody else's departure.
 *
 * @param {string|null|undefined} source
 * @param {{liveLeg?: boolean, legDate?: string}|null|undefined} meta
 * @param {(date: Date) => string} [formatDate]  injectable for tests.
 * @returns {{show: boolean, legDateLabel: string, text: string}}
 */
export function fr24LegDisclaimer(source, meta, formatDate) {
  const show = Boolean(meta?.liveLeg) || String(source || '').indexOf('live') !== -1;
  let legDateLabel = '';
  if (show && meta?.legDate) {
    try {
      const date = new Date(meta.legDate);
      if (!Number.isNaN(date.getTime())) {
        legDateLabel = formatDate
          ? formatDate(date)
          : date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      }
    } catch {
      legDateLabel = '';
    }
  }
  return {
    show,
    legDateLabel,
    text: 'Flight numbers fly multiple legs daily — this is the leg currently active or most recent, not necessarily your date or route.',
  };
}

/**
 * A departure/arrival time as the modal prints it.
 *
 * Seconds-since-epoch and ISO strings both arrive here depending on the upstream tier;
 * anything unparseable is shown verbatim rather than replaced with a dash, because the
 * raw value is more use to someone debugging than "—".
 *
 * @param {string|number|null|undefined} value
 * @returns {string}
 */
export function formatFr24Time(value) {
  if (!value) return '—';
  try {
    const date = new Date(typeof value === 'number' ? value * 1000 : value);
    return Number.isNaN(date.getTime())
      ? String(value)
      : date.toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          timeZoneName: 'short',
        });
  } catch {
    return String(value);
  }
}

/**
 * The footer attribution, including the cache marker.
 * @param {boolean|undefined} cached
 */
export function fr24Attribution(cached) {
  return `Powered by Flightradar24 Official API${cached ? ' • cached' : ''}`;
}

/**
 * The inline (non-blocking) message when a lookup cannot answer.
 *
 * A failed lookup is not worth a modal (audit Jul 3 2026) — it is a dead end for what
 * was meant to be a quick search. The sentence names the query so repeated failures
 * read as separate events rather than one stuck banner.
 *
 * @param {string} query  already normalised.
 * @param {string|null|undefined} error  the server's own message, when it sent one.
 * @returns {string}
 */
export function fr24FailureMessage(query, error) {
  return `${error || `No data found for ${query}`} — the flight may not be active right now. Check the Schedule tab for gate status.`;
}

/**
 * The `reason` /api/fr24-flight (and /api/aircraft-history) give with their 503 when live lookups
 * are paused until the daily count resets (FR24_SUMMARY_LIMIT_MODE=ceiling); `resetsAt` (ISO) says
 * when.
 */
export const FR24_LOOKUPS_PAUSED = 'daily-ceiling';

/**
 * Whether a lookup answer says live lookups are paused, with a reset time that can be read.
 * @param {unknown} answer  the body /api/fr24-flight sent.
 * @returns {boolean}
 */
export function isFr24LookupPaused(answer) {
  const a = /** @type {{reason?: unknown, resetsAt?: unknown} | null} */ (answer && typeof answer === 'object' ? answer : null);
  return Boolean(a && a.reason === FR24_LOOKUPS_PAUSED && typeof a.resetsAt === 'string' && Number.isFinite(Date.parse(a.resetsAt)));
}

/**
 * The inline message when live lookups are paused: when they start again, on the visitor's own
 * clock ("4:00 PM", the clock style of the site's other times), with "tomorrow" when that falls on
 * the next calendar day in the visitor's zone, and that the schedule still answers. Null for any
 * other answer, which keeps its usual message, and for a reset already past or more than one
 * calendar day ahead, which would name a wrong day.
 *
 * @param {unknown} answer  the body /api/fr24-flight sent.
 * @param {{nowMs?: number, timeZone?: string}} [options]  now, and the zone (for tests; the
 *   visitor's own when omitted).
 * @returns {string|null}
 */
export function fr24PausedMessage(answer, { nowMs = Date.now(), timeZone } = {}) {
  if (!isFr24LookupPaused(answer)) return null;
  const resetMs = Date.parse(/** @type {{resetsAt: string}} */ (answer).resetsAt);
  if (!(resetMs > nowMs)) return null;
  try {
    const zone = timeZone ? { timeZone } : {};
    const dayOf = (ms) =>
      new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...zone }).format(new Date(ms));
    const today = dayOf(nowMs);
    const resetDay = dayOf(resetMs);
    // The calendar day after today's local date, by the calendar rather than by adding 24 hours.
    const [y, m, d] = today.split('-').map(Number);
    const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    if (resetDay !== today && resetDay !== tomorrow) return null;
    const clock = new Date(resetMs)
      .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...zone })
      // Newer ICU puts a narrow no-break space before AM/PM.
      .replace(/[\u202f\u00a0]/g, ' ');
    return `Live flight lookups are paused until ${clock}${resetDay === tomorrow ? ' tomorrow' : ''}. Schedule times still work.`;
  } catch {
    return null;
  }
}

/**
 * Whether the lookup can actually answer.
 *
 * While this is false, nothing may OFFER the lookup: the search palette hides its row and
 * the `?flight=` deep link says so out loud instead of silently doing nothing. A control
 * that opens a dialog rendering `null` is worse than no control — it reads as a bug to the
 * one person most likely to try it, someone whose flight is not in the air yet.
 */
export const FR24_LOOKUP_AVAILABLE = true;
