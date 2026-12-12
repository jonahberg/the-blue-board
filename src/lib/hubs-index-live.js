// ═══ HUBS INDEX — ONE CARD'S LIVE READING ═══
// What a hub card on /hubs prints from that hub's /api/hub-board body: the short form of the
// departures board on the hub's own page, one click away. It re-derives nothing. The figures are
// `hubBoardTruth()` and the age is `hubBoardStamp()` (hub-board-view.js), so a card and the hub
// page it links to can never print different numbers from the same answer.
//
// A card prints NOTHING (null) rather than a doubtful number: no board, an answer not marked
// ok, a board whose age is unknown, or one past the dashboard's "stale" line (data-age.js, 6 h:
// the frozen-board failure mode). The hub page still shows such a board with its age beside it;
// a card has no room for that caveat, so it stays the plain card it was.
//
// No DOM, so it is tested directly (tests/hubs-index-live.test.js); src/scripts/hubs-index-live.ts
// sets `textContent` with what it returns.

import { hubBoardStamp, hubBoardTruth } from './hub-board-view.js';

/**
 * One run of a line: plain words, or a figure the page sets in the mono face (DESIGN.md: counts,
 * percentages and times are mono).
 * @typedef {string|{figure: string}} HubCardRun
 */

/**
 * @typedef {object} HubCardReading
 * @property {HubCardRun[][]} headline  the day so far, as groups that never break inside: the
 *   on-time share (once a departure has a recorded time), then confirmed cancellations.
 * @property {HubCardRun[][]} detail  what the share rests on ("398 of 646 departed"), then how much
 *   of the board is loaded when it is partial.
 * @property {HubCardRun[]} age  "data 25m old" / "data just refreshed": how long ago the schedule
 *   provider last refreshed this board. One more group on the detail line.
 * @property {'recent'|'aging'} tone  `aging` from one hour: the page repeats the age in the warn
 *   tone, as the hub page's own stamp does. The words carry it; the tone only repeats it.
 */

const figure = (value) => ({ figure: String(value) });

/**
 * @param {any} payload  the /api/hub-board body for one hub.
 * @param {number} nowSec
 * @returns {HubCardReading|null}  null when the card should stay as it is.
 */
export function hubCardReading(payload, nowSec) {
  if (payload?.status !== 'ok') return null;
  const truth = hubBoardTruth(payload);
  const stamp = hubBoardStamp(payload, nowSec);
  if (!truth || !stamp || stamp.severity === 'stale') return null;

  /** @type {HubCardRun[][]} */
  const detail = [[figure(truth.departed), ' of ', figure(truth.scheduled), ' departed']];
  if (truth.partialPct !== null) detail.push(['board ', figure(`${truth.partialPct}%`), ' loaded']);
  // Before the first recorded departure there is no share, and the card says nothing in its
  // place: `detail` already reads "0 of 13 departed". (`otp` is null exactly when `departed` is 0.)
  /** @type {HubCardRun[][]} */
  const headline = [];
  if (truth.otp !== null) headline.push([figure(`${truth.otp}%`), ' on time']);
  headline.push([figure(truth.canceled), ' canceled']);
  return {
    headline,
    detail,
    age: stamp.age === 'just now' ? ['data just refreshed'] : ['data ', figure(stamp.age), ' old'],
    tone: stamp.severity,
  };
}
