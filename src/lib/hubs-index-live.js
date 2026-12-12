// ═══ HUBS INDEX — ONE CARD'S LIVE READING ═══
// What a hub card on /hubs prints from that hub's /api/hub-board body: a short form of the
// departures board on the hub's own page, one click away.
//
// THIS MODULE IMPORTS NOTHING, on purpose. A module that two pages share becomes a script file
// of its own, and every page that already loaded it then loads one more file, one step deeper:
// sharing data-age.js and hubTz.js with this page put two more files and one more round of
// loading on the dashboard. So the card keeps its own small copy of three rules, and
// tests/hubs-index-live.test.js holds each copy equal to the original:
//   - the day's totals          hub-board-view.js `hubBoardTruth`
//   - the board's age and tone  data-age.js `formatDataAge` / `dataAgeSeverity` (through
//                               hub-board-view.js `hubBoardStamp`)
//   - the hub's day             hubTz.js `getStartOfHubDay`, which the endpoint dates a board by
// Change a rule there and that test fails until the copy here follows.
// (tests/hubs-index-live-script.test.js checks that the built card script imports no other file.)
//
// A card prints FEWER figures than the hub page, never different ones:
//   - no count of departures. The board's count is of RECORDED departure times, and some boards
//     never carry one (Guam's: "0 of 12 departed" at 11 in the morning with six flights past
//     their time). The hub page prints the count with its "presumed" caveat; a card has no room
//     for a caveat, so it prints the size of the day's schedule, which is true all day.
//   - no on-time share until `minDeparted` departures have a recorded time. This page sets nine
//     hubs side by side, and one departure is "100% on time". The page passes the dashboard's own
//     minimum (hub-health.js `HUB_OTP_MIN_OPERATED`); with no minimum given, no share is printed.
//
// A card prints NOTHING (null) rather than a figure it cannot stand behind: no board, an answer
// not marked ok, a board whose age is unknown, one past the dashboard's "stale" line (6 h: the
// frozen-board failure mode), one only part loaded (its share is not comparable with another
// hub's), or one for a day that is over at the hub. The card says "Today", and a page left open
// past the hub's midnight keeps its last board whenever the refresh fails or the new day's board
// is not written yet. The hub page still shows an old or partial board with the caveat beside it;
// a card has two short lines and no room for one, so it stays the plain card it was.
//
// Each line is at most two short groups: the narrowest card has 203 px for text, and a third group or
// a longer phrase wraps to a third line and moves the card as it fills.
//
// No DOM, so it is tested directly; src/scripts/hubs-index-live.ts sets `textContent` with what
// it returns.

/**
 * One run of a line: plain words, or a figure the page sets in the mono face (DESIGN.md: counts,
 * percentages and times are mono).
 * @typedef {string|{figure: string}} HubCardRun
 */

/**
 * @typedef {object} HubCardReading
 * @property {HubCardRun[][]} headline  the day so far, as groups that never break inside: the
 *   on-time share (once enough departures have a recorded time), then confirmed cancellations.
 * @property {HubCardRun[]} detail  the first group of the second line: the size of the day's
 *   schedule, "646 scheduled".
 * @property {HubCardRun[]} age  the second group of the second line: when the board was built,
 *   "as of 25m ago" / "as of just now".
 * @property {'recent'|'aging'} tone  `aging` from one hour: the page repeats the age in the warn
 *   tone, as the hub page's own stamp does. The words carry it; the tone only repeats it.
 */

const figure = (value) => ({ figure: String(value) });

/**
 * The board's age in the site's words and its tone, or null from the "stale" line on.
 * A copy of data-age.js (`formatDataAge`, `dataAgeSeverity`) up to six hours.
 * @param {number} ageSec
 * @returns {{words: string|null, tone: 'recent'|'aging'}|null}  `words` null means "just now".
 */
function boardAge(ageSec) {
  const s = Math.max(0, Number(ageSec) || 0);
  if (s >= 21600) return null;
  const words = s < 90 ? null : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
  return { words, tone: s < 3600 ? 'recent' : 'aging' };
}

/** One formatter per time zone: the calendar date at the hub. */
const hubDateFormats = new Map();
function hubDate(sec, timeZone) {
  let format = hubDateFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    hubDateFormats.set(timeZone, format);
  }
  return format.format(new Date(sec * 1000));
}

/**
 * True while the board's day is still the day at the hub. `dayStart` is the hub's midnight that
 * began the board's day (api/hub-board.ts dates it with `getStartOfHubDay`), so the day is over
 * when the hub's calendar date has moved on. Read from the answer's own time zone; an answer
 * without one is not printed (the formatter would fall back to the reader's own zone).
 */
function isStillHubDay(dayStart, nowSec, timeZone) {
  if (typeof timeZone !== 'string' || !timeZone) return false;
  try {
    // A missing `dayStart` is 1970 or an invalid date: never today.
    return hubDate(nowSec, timeZone) === hubDate(dayStart, timeZone);
  } catch {
    return false; // not a time zone this browser knows, or not a date
  }
}

/**
 * @param {any} payload  the /api/hub-board body for one hub.
 * @param {number} nowSec
 * @param {{minDeparted?: number}} [rules]  `minDeparted`: recorded departures an on-time share
 *   needs. Not a positive number: no share is printed.
 * @returns {HubCardReading|null}  null when the card should stay as it is.
 */
export function hubCardReading(payload, nowSec, rules = {}) {
  if (payload?.status !== 'ok' || payload.partial) return null;

  // The day's totals, as `hubBoardTruth` reads them.
  const totals = payload.totals;
  const scheduled = Number(totals?.scheduled);
  if (!totals || !Number.isFinite(scheduled) || scheduled <= 0) return null;
  const departed = Number(totals.departed) || 0;
  const otp = totals.otp !== null && Number.isFinite(Number(totals.otp)) ? Number(totals.otp) : null;
  const canceled = Number(totals.canceled) || 0;

  // The board's age, as `hubBoardStamp` reads it. (A stamp of 0 or less is a board from 1970 or
  // before: far past the stale line.)
  const builtAt = Number(payload.generatedAt);
  if (!Number.isFinite(builtAt)) return null;
  const age = boardAge(nowSec - builtAt);
  if (!age) return null;

  if (!isStillHubDay(Number(payload.dayStart), nowSec, payload.timeZone)) return null;

  const minDeparted = Number(rules?.minDeparted);
  const enough = Number.isFinite(minDeparted) && minDeparted > 0 && departed >= minDeparted;
  /** @type {HubCardRun[][]} */
  const headline = [];
  // (`enough` needs at least one recorded departure, so "0%" is never printed for an empty
  // morning; `otp` is null when the board carries no share.)
  if (enough && otp !== null) headline.push([figure(`${otp}%`), ' on time']);
  headline.push([figure(canceled), ' canceled']);
  return {
    headline,
    detail: [figure(scheduled), ' scheduled'],
    age: age.words === null ? ['as of just now'] : ['as of ', figure(age.words), ' ago'],
    tone: age.tone,
  };
}
