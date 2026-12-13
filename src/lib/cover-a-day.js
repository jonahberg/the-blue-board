// ═══ COVER A DAY ═══
// The Blue Board costs about $500 a month to run, about $17 a day. A donation "covers a day":
//
//   - $17 keeps the site running for one day (DAILY_COST_CENTS).
//   - A payment covers THE DAY IT IS MADE (its US Central date), or, if that day is already
//     covered, the first open day after it. Never a day before it: a later payment never claims
//     a past day, and days before any payment, or gaps between them, simply stay open.
//   - Payments are taken in paid-time order over everything on record (not month by month),
//     with one running pool of leftovers. For each payment, available = pool + its net amount;
//     while that is at least $17, the first open day on or after the payment's date is covered
//     and $17 is taken: from the payment's own money alone while it still has a full $17 of its
//     own (Dec 2026: older leftovers wait, so a named $17 always reads by its name), otherwise
//     oldest money first (the pool before the new payment). What is left becomes the pool. So
//     $17 today covers today; $50 today covers today and tomorrow and pools $16; a later $5
//     finishes the next day with that $16. Whose money pays never changes which days are
//     covered. A day paid for entirely by one payment is that supporter's; a day that used
//     anyone else's pooled money is "N supporters".
//   - Coverage runs forward across month ends: $40 on Nov 30 covers Nov 30 and Dec 1.
//   - The calendar is US Central (`COVER_TIME_ZONE`, America/Chicago, the owner's and United's
//     home zone): a payment's day is its Central date, and "today" is Central's date.
//   - Only US dollars count. Refunds are recomputed from the remaining net amounts (a full refund
//     removes the payment), so coverage can go DOWN and other days can move.
//
// Every sentence a visitor reads about it is built here (and the strip's lead in
// usage-count.js) so that the rule cannot drift between the API, the About section, the menu,
// the strip, the toast, the flight and content pages, /thanks, the welcome email and the button
// labels ("THE WORDS" below).
//
// DOM-free and import-light: api/support-status.ts builds its body with `supportStatusFromRows`,
// and the dashboard reads it back with `parseSupportStatus`.

import { SUPPORT_AMOUNTS, supportAmountUrl, supportUrl } from './support-link.js';
import { personalCountLine } from './usage-count.js';
import { SUPPORTER_FALLBACK_LABEL, supporterIdentityKey, supporterLabel } from './supporter-name.js';

export const COVER_TIME_ZONE = 'America/Chicago';
export const DAILY_COST_CENTS = 1700;
export const DAILY_COST_USD = DAILY_COST_CENTS / 100;
/** The owner's figure for the whole site, per month. Copy only; the unit is the day. */
export const MONTHLY_COST_USD = 500;
export const COUNTED_CURRENCY = 'usd';
/** How far ahead "the next open day" is looked for. Past this the answer is "none soon". */
export const NEXT_OPEN_SEARCH_DAYS = 366;
/** A ceiling on days one payment can cover (ten years), so a bad amount cannot spin the loop. */
const MAX_DAYS_PER_PAYMENT = 3660;

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const fmtCache = new Map();
function zoneFormatter(timeZone) {
  let fmt = fmtCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    });
    fmtCache.set(timeZone, fmt);
  }
  return fmt;
}

function zonedParts(ms, timeZone) {
  const out = {};
  for (const part of zoneFormatter(timeZone).formatToParts(new Date(ms))) out[part.type] = Number(part.value);
  if (out.hour === 24) out.hour = 0;
  return out;
}

/**
 * The calendar date of an instant in a zone.
 * @param {number} ms
 * @param {string} [timeZone]
 * @returns {{year: number, month: number, day: number}} month is 1-12
 */
export function zonedDate(ms, timeZone = COVER_TIME_ZONE) {
  const p = zonedParts(ms, timeZone);
  return { year: p.year, month: p.month, day: p.day };
}

/** @param {number} year @param {number} month 1-12 */
export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 'YYYY-MM' */
export function monthKey(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' — sorts as text in date order. */
export function dateKey(year, month, day) {
  return `${monthKey(year, month)}-${String(day).padStart(2, '0')}`;
}

/** @param {string} key 'YYYY-MM-DD' */
export function parseDateKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ''));
  return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : null;
}

/** A calendar date plus n days (calendar arithmetic, no time zone involved). */
export function addDays(key, n) {
  const d = parseDateKey(key);
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day + n));
  return dateKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** The Central date of an instant, as 'YYYY-MM-DD'. */
export function zonedDateKey(ms, timeZone = COVER_TIME_ZONE) {
  const d = zonedDate(ms, timeZone);
  return dateKey(d.year, d.month, d.day);
}

/**
 * The UTC instant of local midnight at the start of a date in a zone. DST-safe: the offset is
 * measured at the guess and corrected, so a month that starts the day DST ends (Central, Nov 1
 * 2026: midnight is 05:00Z, not 06:00Z) lands on the real midnight.
 */
export function zonedMidnightUtcMs(year, month, day, timeZone = COVER_TIME_ZONE) {
  const wallAsUtc = Date.UTC(year, month - 1, day);
  let guess = wallAsUtc;
  for (let i = 0; i < 3; i += 1) {
    const p = zonedParts(guess, timeZone);
    const seen = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const drift = seen - wallAsUtc;
    if (drift === 0) break;
    guess -= drift;
  }
  return guess;
}

/** [startMs, endMs) of a calendar month in a zone. */
export function monthBoundsUtc(year, month, timeZone = COVER_TIME_ZONE) {
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  return {
    startMs: zonedMidnightUtcMs(year, month, 1, timeZone),
    endMs: zonedMidnightUtcMs(next.year, next.month, 1, timeZone),
  };
}

/** The month name, "November". */
export function monthName(month) {
  return MONTHS_LONG[month - 1] ?? '';
}

/** "Nov 16" */
export function shortDate(month, day) {
  return `${MONTHS_SHORT[month - 1] ?? ''} ${day}`;
}

const isInt = (v) => Number.isInteger(v);

/**
 * What a stored payment still contributes, in cents: the amount less anything refunded, and
 * nothing at all once it is fully refunded. Bad numbers contribute nothing.
 * @param {{amount_cents?: unknown, refunded?: unknown, amount_refunded_cents?: unknown}} row
 */
export function netCents(row) {
  if (!row || row.refunded === true) return 0;
  const amount = isInt(row.amount_cents) && row.amount_cents > 0 ? row.amount_cents : 0;
  const refunded = isInt(row.amount_refunded_cents) && row.amount_refunded_cents > 0 ? row.amount_refunded_cents : 0;
  return Math.max(0, amount - refunded);
}

function paidMs(row) {
  const ms = typeof row?.paid_at === 'number' ? row.paid_at : Date.parse(String(row?.paid_at ?? ''));
  return Number.isFinite(ms) ? ms : NaN;
}

/** Arrival order: paid time, then the row id (or session id), so equal times never reorder. */
export function compareArrival(a, b) {
  const d = paidMs(a) - paidMs(b);
  if (d !== 0) return d;
  const ia = a?.id ?? a?.session_id ?? '';
  const ib = b?.id ?? b?.session_id ?? '';
  if (typeof ia === 'number' && typeof ib === 'number') return ia - ib;
  return String(ia) < String(ib) ? -1 : String(ia) > String(ib) ? 1 : 0;
}

/**
 * Lay every payment over the calendar (the rule in the header).
 *
 * @param {Array<object>} rows payments that count (USD, live where it matters), any order
 * @param {{timeZone?: string, dailyCostCents?: number}} [opts]
 * @returns {{covered: Map<string, object[]>, poolCents: number}} `covered` maps each covered
 *   Central date ('YYYY-MM-DD') to the payments whose money paid for it, oldest first.
 */
export function allocateDays(rows, { timeZone = COVER_TIME_ZONE, dailyCostCents = DAILY_COST_CENTS } = {}) {
  const ordered = (rows || []).filter((row) => netCents(row) > 0 && Number.isFinite(paidMs(row))).sort(compareArrival);
  const covered = new Map();
  /** Unspent money, oldest first: [{row, cents}]. */
  const pool = [];
  let available = 0;
  for (const row of ordered) {
    const net = netCents(row);
    const own = { row, cents: net };
    pool.push(own);
    available += net;
    let cursor = zonedDateKey(paidMs(row), timeZone);
    let days = 0;
    while (available >= dailyCostCents && days < MAX_DAYS_PER_PAYMENT) {
      while (covered.has(cursor)) cursor = addDays(cursor, 1);
      const paidBy = [];
      if (own.cents >= dailyCostCents) {
        // A full day of this payment's own money: the day is its alone, and older leftovers wait.
        // `own` is still the pool's last chunk here (only a day it cannot pay alone draws on it).
        own.cents -= dailyCostCents;
        if (own.cents === 0) pool.pop();
        paidBy.push(row);
      } else {
        let need = dailyCostCents;
        while (need > 0) {
          const chunk = pool[0];
          const take = Math.min(chunk.cents, need);
          chunk.cents -= take;
          need -= take;
          if (!paidBy.includes(chunk.row)) paidBy.push(chunk.row);
          if (chunk.cents === 0) pool.shift();
        }
      }
      covered.set(cursor, paidBy);
      available -= dailyCostCents;
      cursor = addDays(cursor, 1);
      days += 1;
    }
  }
  return { covered, poolCents: available };
}

/**
 * Who covered a day, worded for the page: one supporter's shown name, "a supporter", or
 * "N supporters" when several people's money paid for it. The same typed name twice is one
 * person; payments with no name each count as one.
 *
 * @param {object[]} rows the payments that paid into the day
 * @param {{namesOn?: boolean}} [opts]
 */
export function coveredByLabel(rows, { namesOn = true } = {}) {
  const groups = new Map();
  let anonymous = 0;
  for (const row of rows || []) {
    const key = supporterIdentityKey(row);
    if (!key) {
      anonymous += 1;
      groups.set(`#${anonymous}`, [row]);
    } else {
      groups.set(key, [...(groups.get(key) || []), row]);
    }
  }
  if (groups.size === 0) return supporterLabel(null);
  if (groups.size > 1) return `${groups.size} supporters`;
  const [only] = groups.values();
  // The same person twice: any hidden row hides the name.
  if (only.some((row) => row.hidden === true)) return supporterLabel(null);
  return supporterLabel(only[0], { namesOn });
}

/**
 * The public body of GET /api/support-status for the Central month containing `nowMs`,
 * computed from the allocation over every payment given (so money carried over from an
 * earlier month shows). Nothing per person beyond the shown label, and no dollar figures
 * except the daily cost.
 *
 * @param {object[]} rows stored payments (supporter_payments)
 * @param {number} nowMs
 * @param {{timeZone?: string, namesOn?: boolean, dailyCostCents?: number}} [opts]
 */
export function supportStatusFromRows(rows, nowMs, { timeZone = COVER_TIME_ZONE, namesOn = true, dailyCostCents = DAILY_COST_CENTS } = {}) {
  const today = zonedDate(nowMs, timeZone);
  const todayKey = dateKey(today.year, today.month, today.day);
  const days = daysInMonth(today.year, today.month);
  const counted = (rows || []).filter((row) => {
    if (String(row?.currency ?? '').toLowerCase() !== COUNTED_CURRENCY) return false;
    const ms = paidMs(row);
    return Number.isFinite(ms) && ms <= nowMs;
  });
  const { covered } = allocateDays(counted, { timeZone, dailyCostCents });

  const labelled = [];
  for (let day = 1; day <= days; day += 1) {
    const paidBy = covered.get(dateKey(today.year, today.month, day));
    if (paidBy) labelled.push({ day, by: coveredByLabel(paidBy, { namesOn }) });
  }
  let nextOpenDate = null;
  for (let i = 0, key = todayKey; i <= NEXT_OPEN_SEARCH_DAYS; i += 1, key = addDays(key, 1)) {
    if (!covered.has(key)) {
      nextOpenDate = key;
      break;
    }
  }
  const todayCovered = covered.has(todayKey);
  return {
    configured: true,
    timeZone,
    month: monthKey(today.year, today.month),
    daysInMonth: days,
    today: today.day,
    daysCovered: labelled.length,
    todayCovered,
    todayBy: todayCovered ? labelled.find((d) => d.day === today.day).by : null,
    nextOpenDate,
    days: labelled,
    dailyCostUsd: dailyCostCents / 100,
  };
}

/** What the page shows when there is no truthful coverage to report. */
export const UNCONFIGURED_STATUS = Object.freeze({ configured: false });

/**
 * Read /api/support-status back, defensively. Anything malformed, or a body for a different
 * Central date than the visitor's clock says it is now (a cached answer straddling midnight),
 * becomes `{configured: false}`: the page then makes no coverage claim at all.
 *
 * @param {unknown} json
 * @param {number} nowMs
 * @returns {{configured: false} | {configured: true, year: number, month: number, daysInMonth: number,
 *   today: number, daysCovered: number, todayCovered: boolean, todayBy: string|null,
 *   nextOpenDate: string|null, days: Array<{day: number, by: string}>, dailyCostUsd: number}}
 */
export function parseSupportStatus(json, nowMs) {
  if (!json || typeof json !== 'object' || json.configured !== true) return UNCONFIGURED_STATUS;
  const match = /^(\d{4})-(\d{2})$/.exec(String(json.month ?? ''));
  if (!match) return UNCONFIGURED_STATUS;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const days = daysInMonth(year, month);
  const { daysCovered, today, todayCovered, todayBy, nextOpenDate } = json;
  if (json.daysInMonth !== days) return UNCONFIGURED_STATUS;
  if (!isInt(today) || today < 1 || today > days) return UNCONFIGURED_STATUS;
  if (!Array.isArray(json.days) || !isInt(daysCovered) || json.days.length !== daysCovered) return UNCONFIGURED_STATUS;
  let previous = 0;
  const labelled = [];
  for (const d of json.days) {
    if (!d || !isInt(d.day) || d.day <= previous || d.day > days || typeof d.by !== 'string' || !d.by) return UNCONFIGURED_STATUS;
    previous = d.day;
    labelled.push({ day: d.day, by: d.by });
  }
  const todayEntry = labelled.find((d) => d.day === today);
  if (todayCovered !== Boolean(todayEntry)) return UNCONFIGURED_STATUS;
  if (todayCovered ? todayBy !== todayEntry.by : todayBy !== null) return UNCONFIGURED_STATUS;
  // The calendar must agree with the next open day: every day from today up to it is covered,
  // and it (when it falls in this month) is not. null means nothing is open within a year, so
  // the rest of this month must be covered.
  const todayKey = dateKey(year, month, today);
  const coveredDays = new Set(labelled.map((d) => d.day));
  let lastCovered = days;
  if (nextOpenDate !== null) {
    const next = typeof nextOpenDate === 'string' ? parseDateKey(nextOpenDate) : null;
    if (!next || nextOpenDate < todayKey) return UNCONFIGURED_STATUS;
    if ((nextOpenDate === todayKey) === todayCovered) return UNCONFIGURED_STATUS;
    const sameMonth = next.year === year && next.month === month;
    if (sameMonth && coveredDays.has(next.day)) return UNCONFIGURED_STATUS;
    if (sameMonth) lastCovered = next.day - 1;
  }
  for (let d = today; d <= lastCovered; d += 1) if (!coveredDays.has(d)) return UNCONFIGURED_STATUS;

  const tz = typeof json.timeZone === 'string' ? json.timeZone : COVER_TIME_ZONE;
  let now;
  try {
    now = zonedDate(nowMs, tz);
  } catch {
    return UNCONFIGURED_STATUS;
  }
  if (now.year !== year || now.month !== month || now.day !== today) return UNCONFIGURED_STATUS;

  return {
    configured: true,
    year,
    month,
    daysInMonth: days,
    today,
    daysCovered,
    todayCovered,
    todayBy: todayCovered ? todayBy : null,
    nextOpenDate,
    days: labelled,
    dailyCostUsd: Number.isFinite(json.dailyCostUsd) && json.dailyCostUsd > 0 ? json.dailyCostUsd : DAILY_COST_USD,
  };
}

// ═══ THE WORDS ═══
// One ask, the same in every placement and every state (Dec 12 2026): one sentence and one button.
//
//   - the sentence, everywhere an ask speaks: ASK_LINE;
//   - a button that goes to the fixed $17 link says DONATE_DAY_LABEL in every state (the strip, the
//     flight page, the landed toast, About's button): one label and one link per placement, never a
//     label or a link that changes when the support status arrives;
//   - a button or link to the any-amount link, and every control that opens the amounts, says
//     DONATE_LABEL; the amounts are their plain sums ("$5" … "$100"), then "Other amount";
//   - nothing an ask says depends on the support status: no day, no date, no "covered", no
//     supporter's name. The days and the names on them are the record: About's calendar and the
//     lines under it (`todayLine`, `monthLine`, COVER_RULE_LINE, NAME_LINE), the Supporters Wall's
//     caption, and /thanks;
//   - "I" wherever a person speaks, never "we"; no promise of a place on the Supporters Wall.
//
// Each of the words is one constant, typed nowhere else, so changing one is a one-line change; their
// own test is tests/support-voice.test.js.

const COST = `$${DAILY_COST_USD}`;

/** The one sentence every ask says. */
export const ASK_LINE = 'No ads, no paywall, just me. Please donate.';
/** The button that goes to the fixed $17 link. */
export const DONATE_DAY_LABEL = `Donate ${COST}`;
/** The button or link to the any-amount link, and every control that opens the amounts. */
export const DONATE_LABEL = 'Donate';
/** The amounts' title: the phone's sheet and the desktop header's panel. */
export const SUPPORT_SHEET_TITLE = 'Donate';
/** About's monthly button, shown only once a monthly link is set (`hasMonthlySupport`). */
export const DONATE_MONTHLY_LABEL = `${DONATE_LABEL} every month`;
/** The amount ladder's last item, the any-amount link. */
export const OTHER_AMOUNT_LABEL = 'Other amount';
/** From the amounts to this month's calendar in About; shown once the status is known. */
export const SUPPORT_SHEET_ABOUT_LABEL = "See this month's days in About";

/**
 * What the site costs, one piece for every line that says it, so the figures cannot drift: About
 * says it short (COST_FACT); /about and /thanks add what the money pays for (COST_BREAKDOWN).
 */
const COST_RUNNING = `It costs about $${MONTHLY_COST_USD} a month to run, about ${COST} a day`;
const COST_FACT = `${COST_RUNNING}.`;
const COST_BREAKDOWN = `${COST_RUNNING}: the live flight and schedule data, the servers, and the AI delay explanations.`;
/** About's opening line: the sentence, then what the site costs. */
export const ABOUT_INTRO_LINE = `${ASK_LINE} ${COST_FACT}`;
/** /about's "How it is paid for": the sentence, then what the site costs and what that pays for. */
export const ABOUT_PAGE_LINE = `${ASK_LINE} ${COST_BREAKDOWN}`;
/** The landed toast: its greeting, then the sentence. */
export const LANDED_TOAST_LINE = `Glad you landed ✈️ ${ASK_LINE}`;

// ── The record: About's calendar and the lines under it, the Supporters Wall, /thanks ──
// They say which days are covered and by whom. They are not asks, and they keep their words.

/** The rule, for under the About section's calendar. */
export const COVER_RULE_LINE = `Each ${COST} covers the day it is given, or the next open day after it. Smaller amounts add up toward a day.`;
/**
 * Said once, under the About section's calendar (Dec 2026): "today" and every day there are US
 * Central dates (`COVER_TIME_ZONE`), so late in the evening in Honolulu the ring is already on
 * tomorrow, and in the morning in Guam it is still on yesterday.
 */
export const CENTRAL_TIME_LINE = 'Days are counted in US Central time.';
/** Today, while nobody has covered it (About's line about today, `todayLine`). */
export const TODAY_OPEN_LINE = 'No one has covered today yet.';
/**
 * Under About's amounts, beside the calendar: a name given at checkout shows on the day it paid for
 * (the display-name field on the Stripe checkout, api/stripe-webhook.ts).
 */
export const NAME_LINE = 'You can add a name at checkout to show on the day you cover.';
/** The Supporters Wall's caption. */
export const WALL_CAPTION_LINE = 'These readers backed The Blue Board before days were counted.';

/** /thanks, where Stripe sends a supporter after paying. */
export const THANKS_COST_LINE = `You just helped keep The Blue Board free, with no ads. ${COST_BREAKDOWN} I'm one person, and this is how it gets paid for.`;
export const THANKS_COUNT_LINE = `I count what comes in as days: every ${COST} covers one day, the day it is given or, if that day is already covered, the next open day after it. Smaller amounts add up with other people's until they make a day.`;
/** Checked against the dashboard (Nov 11 2026): ⓘ sits in the attribution strip from `md`, More is the bottom bar below `lg`. */
export const THANKS_WHERE_LINE = "The dashboard's About section (ⓘ → About on a computer, More → About on a phone) shows this month's days.";

// ── The asks ──

/**
 * The day button's words (the strip, the flight page, the landed toast, About): "Donate $17", on the
 * fixed $17 link, in every state. Only if that link were ever unset would it say "Donate", on the
 * any-amount link (`coverButtonHref`). It never depends on the support status.
 * @param {{links?: Record<number, string|null>}} [opts] test seam for the fixed links
 */
export function coverButtonLabel({ links } = {}) {
  return supportAmountUrl(DAILY_COST_USD, 'day', { links }) ? DONATE_DAY_LABEL : DONATE_LABEL;
}

/**
 * Where the day button goes: the fixed $17 link, labelled with `placement` (the button's
 * `data-support`), in every state; the any-amount link only if the $17 link is unset.
 * @param {string} placement
 * @param {{links?: Record<number, string|null>}} [opts] test seam for the fixed links
 */
export function coverButtonHref(placement, { links } = {}) {
  return supportAmountUrl(DAILY_COST_USD, placement, { links }) ?? supportUrl(placement);
}

/** A ladder button's words: the plain amount, "$5" … "$100". */
export function amountLabel(amount) {
  return `$${amount}`;
}

/**
 * The amount ladder for one surface: one button per amount that has a fixed link, smallest first,
 * each with its own placement label (`fleet-end-17`), then "Other amount" on the any-amount link.
 * null when no amount has a link: the surface then shows its single "Donate" instead.
 *
 * The day's own amount ($17, DAILY_COST_USD) is `primary`: where the ladder is a surface's only
 * row of buttons (the content-page card, the sheet and panel) it is the filled one. `without`
 * leaves amounts out: About drops the $17, which its "Donate $17" button above already is.
 *
 * @param {string} placement the surface's `data-support` label, e.g. "fleet-end" or "about"
 * @param {{other?: string, without?: number[], links?: Record<number, string|null>}} [opts] `other`
 *   is the "Other amount" link's label (default `<placement>-other`); `links` is a test seam
 * @returns {{amounts: Array<{amount: number, text: string, placement: string, href: string, primary: boolean}>,
 *   other: {text: string, placement: string, href: string}}|null}
 */
export function supportLadder(placement, { other = `${placement}-other`, without = [], links } = {}) {
  const amounts = [];
  for (const amount of SUPPORT_AMOUNTS) {
    if (without.includes(amount)) continue;
    const label = `${placement}-${amount}`;
    const href = supportAmountUrl(amount, label, { links });
    if (href) amounts.push({ amount, text: amountLabel(amount), placement: label, href, primary: amount === DAILY_COST_USD });
  }
  if (!amounts.length) return null;
  return { amounts, other: { text: OTHER_AMOUNT_LABEL, placement: other, href: supportUrl(other) } };
}

/**
 * About's ladder, under its "Donate $17": every amount with a link but the $17, which that button
 * already is; the same in every state, so it never re-flows when the status arrives.
 * @param {{links?: Record<number, string|null>}} [opts] test seam
 */
export function aboutLadder({ links } = {}) {
  return supportLadder('about', { without: [DAILY_COST_USD], links });
}

/**
 * The amounts (titled "Donate"), opened only by the visitor's own tap or click: on a phone the bottom
 * sheet (Nov 22 2026), from the phone header's icon (`mobile-header`) or the More sheet's row
 * (`mobile-more`); from `md` the panel under the desktop header's button (Dec 2 2026,
 * `desktop-header`). The same in every state but one line (Dec 12 2026):
 *   - `core`: the sentence;
 *   - `ladder`: one fixed link per amount, each labelled `<placement>-<amount>`, then "Other amount"
 *     (`<placement>-other`); no link carries the bare placement (opening the sheet is
 *     `support_open`; a link tap is its amount's label);
 *   - `help`: when no amount has a link, one "Donate" on the any-amount link instead;
 *   - `about`: the way to this month's calendar in About, only when the status is known (About shows
 *     no calendar otherwise); the surface holds its row from the first frame.
 *
 * @param {object|null|undefined} status from `parseSupportStatus`
 * @param {string} placement `mobile-header`, `mobile-more` or `desktop-header`
 * @param {{links?: Record<number, string|null>}} [opts] test seam for the fixed links
 */
export function supportSheetCopy(status, placement, { links } = {}) {
  const ladder = supportLadder(placement, { links });
  const other = `${placement}-other`;
  return {
    core: ASK_LINE,
    ladder,
    help: ladder ? null : { text: DONATE_LABEL, placement: other, href: supportUrl(other) },
    about: status?.configured ? SUPPORT_SHEET_ABOUT_LABEL : null,
  };
}

/** End a sentence on a label without doubling an initial's period ("Dana R." not "Dana R.."). */
export function sentenceEnd(label) {
  return /\.$/.test(label) ? label : `${label}.`;
}

/** Every day of the current month is covered. */
export function monthFullyCovered(status) {
  return Boolean(status?.configured) && status.daysCovered >= status.daysInMonth;
}

/**
 * The one line of truth: "Today is covered by Dana R." / "No one has covered today yet.", or null
 * when there is nothing true to say about today.
 */
export function todayLine(status) {
  if (!status?.configured) return null;
  return status.todayCovered ? `Today is covered by ${sentenceEnd(status.todayBy)}` : TODAY_OPEN_LINE;
}

/**
 * The month in one sentence, so an empty month reads as an opening rather than a score:
 * "No one has covered a day in November yet. Be the first." / "1 of 30 days in November is
 * covered." / "7 of 30 days in November are covered." / "Every day in November is covered.
 * Thank you." / null when the status is unknown.
 */
export function monthLine(status) {
  if (!status?.configured) return null;
  const month = monthName(status.month);
  const n = status.daysCovered;
  if (n <= 0) return `No one has covered a day in ${month} yet. Be the first.`;
  if (n >= status.daysInMonth) return `Every day in ${month} is covered. Thank you.`;
  return `${n} of ${status.daysInMonth} days in ${month} ${n === 1 ? 'is' : 'are'} covered.`;
}

/**
 * The About section's two lines under the calendar: `lead` in the bold slot, `follow` under it.
 * Today's line leads and the month follows, except in a month with no day covered yet, when the
 * month line alone leads ("No one has covered today yet." over "No one has covered a day in
 * November yet." said the same thing twice). Both null when the status is unknown.
 * @returns {{lead: string|null, follow: string|null}}
 */
export function aboutCoverLines(status) {
  if (!status?.configured) return { lead: null, follow: null };
  if (status.daysCovered <= 0) return { lead: monthLine(status), follow: null };
  return { lead: todayLine(status), follow: monthLine(status) };
}

/**
 * The About section's month calendar: leading blanks for the weekday of the 1st (Sunday
 * first), then one cell per day.
 */
export function calendarCells(status) {
  if (!status?.configured) return null;
  const leadingBlanks = new Date(Date.UTC(status.year, status.month - 1, 1)).getUTCDay();
  const byDay = new Map(status.days.map((d) => [d.day, d.by]));
  const cells = [];
  for (let day = 1; day <= status.daysInMonth; day += 1) {
    const by = byDay.get(day) ?? null;
    const covered = by !== null;
    cells.push({
      day,
      covered,
      today: day === status.today,
      by,
      // The words a screen reader (and a hovering mouse) gets for the cell.
      label: `${monthName(status.month)} ${day}${day === status.today ? ', today' : ''}: ${covered ? `covered by ${by}` : 'open'}`,
    });
  }
  return { leadingBlanks, cells };
}

/**
 * "Who covered which day", with consecutive days under the same shown NAME folded together:
 * [{from: 10, to: 11, by: 'Dana R.', text: 'Nov 10–11'}, …]. "a supporter" and "N supporters" are
 * never folded: two anonymous days may be two different people.
 */
export function coverageRuns(status) {
  if (!status?.configured) return [];
  const runs = [];
  for (const { day, by } of status.days) {
    const last = runs[runs.length - 1];
    const foldable = by !== SUPPORTER_FALLBACK_LABEL && !/^\d+ supporters$/.test(by);
    if (foldable && last && last.by === by && last.to === day - 1) last.to = day;
    else runs.push({ from: day, to: day, by });
  }
  return runs.map((run) => ({
    ...run,
    text: run.from === run.to ? shortDate(status.month, run.from) : `${shortDate(status.month, run.from)}–${run.to}`,
  }));
}


/**
 * The deep-use strip's words and button: the same in every state, and never withheld because days
 * are covered (Dec 12 2026; until then it stayed down while today and the next 14 days were covered,
 * and when no day was open within a year). `text` is the sentence, on a wide screen and a phone
 * alike. `lead` is the visitor's own count of flights looked up this month, only when it is true and
 * at least PERSONAL_COUNT_MIN (src/lib/usage-count.js), or null: a wide screen shows it before the
 * sentence, a phone alone beside the button. `button` is the day button's words ("Donate $17").
 *
 * @param {{flightsThisMonth?: number}} [opts]
 * @returns {{lead: string|null, text: string, button: string}}
 */
export function supportStripCopy({ flightsThisMonth = 0 } = {}) {
  return { lead: personalCountLine(flightsThisMonth), text: ASK_LINE, button: coverButtonLabel() };
}

/**
 * The flight page's support line: the sentence, then its link, "Donate $17" to the fixed $17 link.
 * The same in every state, so the page's own markup is the whole line and nothing changes after load.
 * @returns {{text: string, link: string}}
 */
export function flightPageSupportCopy() {
  return { text: ASK_LINE, link: coverButtonLabel() };
}

/**
 * The content pages' card after the content (SupportNote card): its heading, the page's one sentence
 * on how its facts are checked where it has one, then the sentence. Without an amount ladder its one
 * button says `button` ("Donate"); with one, the ladder takes the button's place.
 *
 * @param {{checkedAgainst?: string}} [opts] `checkedAgainst` is the page's one sentence on how its
 *   facts are checked
 */
export function supportCardCopy({ checkedAgainst = '' } = {}) {
  const checked = typeof checkedAgainst === 'string' ? checkedAgainst.trim() : '';
  return {
    heading: 'Did this page help?',
    intro: [checked, ASK_LINE].filter(Boolean).join(' '),
    button: DONATE_LABEL,
  };
}
