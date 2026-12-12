// ═══ HUBS INDEX — ONE CARD'S LIVE READING ═══
// What a hub card on /hubs prints from that hub's /api/hub-board body: the short form of the
// departures board on the hub's own page, one click away. It re-derives nothing. The figures are
// `hubBoardTruth()` and the age is `hubBoardAge()` (hub-board-figures.js), the two functions the
// hub page's board reads, so a card and its hub page never count or age the same answer
// differently. (The two pages ask at different moments, so one can be a refresh ahead of the
// other.)
//
// A card prints FEWER figures than the hub page, never different ones:
//   - no "presumed departed" count. "Departed" is a recorded departure on a board that may be
//     hours old, so the count is tied to the board's time ("… departed · as of 3h ago"), which
//     keeps it true as printed; presumed is never folded into it.
//   - no on-time share until `minDeparted` departures have left. This page sets nine hubs side by
//     side, and one departure is "100% on time". The page passes the dashboard's own minimum
//     (hub-health.js `HUB_OTP_MIN_OPERATED`); with no minimum given, no share is printed.
//
// A card prints NOTHING (null) rather than a figure it cannot stand behind: no board, an answer
// not marked ok, a board whose age is unknown, one past the dashboard's "stale" line (data-age.js,
// 6 h: the frozen-board failure mode), one only part loaded (its share is not comparable with
// another hub's), or one for a day that is over at the hub. The card says "Today", and a page left
// open past the hub's midnight keeps its last board whenever the refresh fails or the new day's
// board is not written yet. The hub page still shows an old or partial board with the caveat
// beside it; a card has two short lines and no room for one, so it stays the plain card it was.
//
// Each line is at most two short groups: the narrowest card is 203 px wide, and a third group or
// a longer phrase wraps to a third line and moves the card as it fills.
//
// This module must stay light: it is the whole of what /hubs loads to word its cards. It imports
// hub-board-figures.js and hubTz.js and nothing from the board-row pipeline
// (tests/hubs-index-live-script.test.js holds the page's script weight to a ceiling).
//
// No DOM, so it is tested directly (tests/hubs-index-live.test.js); src/scripts/hubs-index-live.ts
// sets `textContent` with what it returns.

import { hubBoardAge, hubBoardTruth } from './hub-board-figures.js';
import { getStartOfHubDay } from './hubTz.js';

/**
 * One run of a line: plain words, or a figure the page sets in the mono face (DESIGN.md: counts,
 * percentages and times are mono).
 * @typedef {string|{figure: string}} HubCardRun
 */

/**
 * @typedef {object} HubCardReading
 * @property {HubCardRun[][]} headline  the day so far, as groups that never break inside: the
 *   on-time share (once enough departures have a recorded time), then confirmed cancellations.
 * @property {HubCardRun[]} detail  the first group of the second line: what the share rests on,
 *   "398 of 646 departed".
 * @property {HubCardRun[]} age  the second group of the second line: when the board was built,
 *   "as of 25m ago" / "as of just now". It dates the count beside it.
 * @property {'recent'|'aging'} tone  `aging` from one hour: the page repeats the age in the warn
 *   tone, as the hub page's own stamp does. The words carry it; the tone only repeats it.
 */

const figure = (value) => ({ figure: String(value) });

/**
 * @param {any} payload  the /api/hub-board body for one hub.
 * @param {number} nowSec
 * @param {{minDeparted?: number}} [rules]  `minDeparted`: recorded departures an on-time share
 *   needs. Not a positive number: no share is printed.
 * @returns {HubCardReading|null}  null when the card should stay as it is.
 */
export function hubCardReading(payload, nowSec, rules = {}) {
  if (payload?.status !== 'ok') return null;
  const truth = hubBoardTruth(payload);
  const age = hubBoardAge(payload, nowSec);
  if (!truth || !age || age.severity === 'stale') return null;
  if (payload.partial || truth.partialPct !== null) return null;
  // The board's day, as the endpoint dated it (api/hub-board.ts: `getStartOfHubDay(hub, 0, now)`),
  // must still be the hub's day now. The same function on both sides, so it holds across the
  // 23- and 25-hour days too.
  if (Number(payload.dayStart) !== getStartOfHubDay(payload.hub, 0, new Date(nowSec * 1000))) return null;

  const minDeparted = Number(rules?.minDeparted);
  const enough = Number.isFinite(minDeparted) && minDeparted > 0 && truth.departed >= minDeparted;
  /** @type {HubCardRun[][]} */
  const headline = [];
  // (`otp` is null when nothing has departed or the board carries no share, so "0%" is never
  // printed for an empty morning.)
  if (enough && truth.otp !== null) headline.push([figure(`${truth.otp}%`), ' on time']);
  headline.push([figure(truth.canceled), ' canceled']);
  return {
    headline,
    detail: [figure(truth.departed), ' of ', figure(truth.scheduled), ' departed'],
    age: age.age === 'just now' ? ['as of just now'] : ['as of ', figure(age.age), ' ago'],
    tone: age.severity,
  };
}
