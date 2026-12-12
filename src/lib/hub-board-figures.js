// ═══ HUB BOARD — THE DAY'S FIGURES AND THE BOARD'S AGE ═══
// The two things a /api/hub-board body says about a hub's whole day, apart from its rows: the
// totals (`hubBoardTruth`) and how old the board is (`hubBoardAge`). They are read in two places:
// the departures board on each hub's own page (src/lib/hub-board-view.js re-exports
// `hubBoardTruth` and builds its "data as of" stamp on `hubBoardAge`) and the hub cards on /hubs
// (src/lib/hubs-index-live.js). One copy, so the two pages count and age the same answer the same way.
//
// This module imports data-age.js and nothing else, on purpose. hub-board-view.js carries the
// dashboard's whole row pipeline (statuses, delays, links), which a hub page needs for its rows;
// a page that prints only the day's figures should not load it.
//
// No DOM. Tested through both readers: tests/hub-board-view.test.js and
// tests/hubs-index-live.test.js.

import { dataAgeSeverity, formatDataAge } from './data-age.js';

/**
 * How old the board is: when the snapshot was BUILT, against `nowSec`. Snapshots are routinely
 * 30 min – 3 h old (the warm cron revisits each board on a ring), so the age is always printed,
 * and `severity` follows the dashboard's own ladder (data-age.js: recent < 1 h ≤ aging < 6 h ≤
 * stale).
 *
 * @param {any} payload  the /api/hub-board body (`generatedAt`).
 * @param {number} nowSec
 * @returns {{age: string, severity: 'recent'|'aging'|'stale'}|null}  null when the body does not
 *   say when its board was built.
 */
export function hubBoardAge(payload, nowSec) {
  const at = Number(payload?.generatedAt);
  if (!Number.isFinite(at) || at <= 0) return null;
  const ageSec = Math.max(0, nowSec - at);
  return { age: formatDataAge(ageSec), severity: dataAgeSeverity(ageSec) };
}

/**
 * The day's board truth as display parts, or null when there is no board.
 *
 * `canceled` is confirmed cancellations only. Before the first departure there is no on-time
 * share, and it is not printed as 0%.
 *
 * `departed` is the dashboard's "operated": a RECORDED departure time. A snapshot is often hours
 * old, so many flights that have left since carry no time yet; the classifier calls those
 * "presumed departed" (the scheduled time passed an hour ago without a live update), and the
 * dashboard prints them as their own count. So does this: `presumed` rides beside `departed`.
 *
 * @param {any} payload  the /api/hub-board body.
 * @returns {{scheduled:number, departed:number, presumed:number, otp:number|null, canceled:number,
 *   partialPct:number|null}|null}
 */
export function hubBoardTruth(payload) {
  const t = payload?.totals;
  if (!t || !Number.isFinite(Number(t.scheduled)) || Number(t.scheduled) <= 0) return null;
  const departed = Number(t.departed) || 0;
  const otp = departed > 0 && Number.isFinite(Number(t.otp)) && t.otp !== null ? Number(t.otp) : null;
  const completeness = Number(payload?.completeness);
  const partialPct =
    payload?.partial && Number.isFinite(completeness) && completeness < 1 ? Math.round(completeness * 100) : null;
  return {
    scheduled: Number(t.scheduled),
    departed,
    presumed: Number(t.presumed) || 0,
    otp,
    canceled: Number(t.canceled) || 0,
    partialPct,
  };
}
