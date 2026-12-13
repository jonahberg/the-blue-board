// ═══ SCHEDULE BOARDS: THE DAYS /api/schedule MAY FETCH ═══
// Days -2 through +2 from the hub's today, counted in the hub's own days, with a 70-minute clock
// grace at the outer edges. api/schedule.ts answers any other day inside its ±7-day range from
// stored copies only: no provider, official-API, scrape or live-feed request, and no background
// refresh.
//
// The site itself asks for yesterday, today and tomorrow: the Schedule tab offers exactly these
// three (src/app/views/schedule/ScheduleControls.tsx, and its search jumps only to loaded boards),
// the warm cron warms today and tomorrow plus one final yesterday board
// (api/cron/warm-schedules.ts), /api/irops reads today or, before 06:00 hub-local, yesterday
// (api/irops.ts), the post-deploy smoke check reads today, and scripts/seed-schedules.mjs seeds the
// same three (its own `± 86400` arithmetic can land its "yesterday" on -2 around the spring clock
// change). The page asks by the DEVICE's clock, so a device clock wrong by up to a day asks for what
// the server calls -2 or +2; those days go on exactly as on the live site.
//
// Clock grace: at a hub's midnight the day three ahead becomes two ahead, and the day two back
// becomes three back. A day counts as in range when it is -2..+2 at the server's time, or at that
// time minus or plus SCHEDULE_DAY_CLOCK_GRACE_MS, so a request made just before that moment (or a
// clock a few minutes off) still gets a real board, and so does a shared cache holding its answer.
// The grace is 70 minutes: 60 for the spring clock change (a device a whole day fast reaches the
// 23-hour day's end an hour before the server reaches its start, and a device a whole day slow
// leaves it an hour late) plus 10 for a clock a few minutes off or a request crossing midnight.

import { getStartOfHubDay } from './hubTz.js';

/** Day offsets from the hub's today that may reach the outside sources. */
export const SCHEDULE_FETCH_DAY_OFFSETS = Object.freeze([-2, -1, 0, 1, 2]);

/** How far from a hub's midnight a day at the outer edge of the range still counts. */
export const SCHEDULE_DAY_CLOCK_GRACE_MS = 70 * 60 * 1000;

/**
 * Whole hub-local days from `now`'s day to the board day starting at `dayStartSec` (Unix seconds,
 * a `getStartOfHubDay` value). Rounded, so 23- and 25-hour days still count as one.
 *
 * @param {string} hub
 * @param {number} dayStartSec
 * @param {Date} [now]
 * @returns {number}
 */
export function scheduleDayOffset(hub, dayStartSec, now = new Date()) {
  return Math.round((dayStartSec - getStartOfHubDay(hub, 0, now)) / 86400);
}

/**
 * True when the board day starting at `dayStartSec` may reach the outside sources: -2..+2 from the
 * hub's day at `now`, or at `now` minus or plus SCHEDULE_DAY_CLOCK_GRACE_MS (the clock grace).
 *
 * @param {string} hub
 * @param {number} dayStartSec
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isScheduleFetchDay(hub, dayStartSec, now = new Date()) {
  const nowMs = now.getTime();
  return [nowMs, nowMs - SCHEDULE_DAY_CLOCK_GRACE_MS, nowMs + SCHEDULE_DAY_CLOCK_GRACE_MS].some((atMs) =>
    SCHEDULE_FETCH_DAY_OFFSETS.includes(scheduleDayOffset(hub, dayStartSec, new Date(atMs))));
}
