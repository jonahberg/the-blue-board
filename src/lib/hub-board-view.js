// ═══ HUB PAGE DEPARTURES BOARD — THE PAGE HALF ═══
// What each row of the hub pages' departures board says, from the lean rows /api/hub-board sends
// (src/lib/hub-board.js). Nothing here re-derives a status, a delay or a time: every row goes
// through the dashboard's own pipeline — `classifySchedStatus()` → `buildScheduleRow()` — and the
// phone board's wording helpers, so "Departed*", "No update", "≥ +66m" and "→ 14:55" read the
// same on a hub page as on the Schedule tab. This module only picks the fields the widget paints
// and maps status classes onto the content-page tokens.
//
// No DOM, so it is tested directly (tests/hub-board-view.test.js); src/scripts/hub-board.ts fills a
// `<template>` with what it returns.

import { firstFutureIndex } from './board-now.js';
import { statStripCopy } from './board-stats.js';
import { dataAgeSeverity, formatDataAge } from './data-age.js';
import { delayColorVar } from './delay-format.js';
import { hubLink } from './hub-link.js';
import { departureEffectiveTime, HUB_BOARD_DIR, HUB_BOARD_VISIBLE_ROWS } from './hub-board.js';
import { phoneStatusLabel, phoneTimeChange } from './schedule-phone-row.js';
import { hubTzAbbrev } from './schedule-load.js';
import { delayFigure, runwayDelayMarker } from './schedule-row-display.js';
import { buildScheduleRow, formatSchedTime } from './schedule-row-model.js';
import { classifySchedStatus } from './schedule-status.js';
import { flightLegHref } from './flight-leg.js';

/**
 * `classifySchedStatus().cls` → the status pill's token classes. The same encoding as the
 * dashboard's phone board (`STATUS_PILL` in src/app/views/schedule/tone.ts, which a content page
 * cannot import: it pulls in React shell code). `tests/hub-board-view.test.js` fails if the two
 * drift. The word inside the pill is the signal; the colour never carries it alone.
 */
export const HUB_BOARD_STATUS_PILL = {
  scheduled: 'border-border text-muted-foreground',
  estimated: 'border-bb-info/40 bg-bb-info/10 text-bb-info',
  delayed: 'border-bb-warn/40 bg-bb-warn/15 text-bb-warn',
  departed: 'border-bb-ok/40 bg-bb-ok/10 text-bb-ok',
  enroute: 'border-bb-ok/40 bg-bb-ok/10 text-bb-ok',
  landed: 'border-bb-ok/40 bg-bb-ok/10 text-bb-ok',
  canceled: 'border-destructive/50 bg-destructive/15 text-destructive',
  diverted: 'border-bb-warn/40 bg-bb-warn/15 text-bb-warn',
  unknown: 'border-border text-muted-foreground',
};

/**
 * The words beside the board truth's canceled count. The count is the schedule provider's
 * confirmed cancellations only, as on the dashboard; a flight it has no word on is not in it (its
 * row says "No update"), so "0 canceled" says so where it is printed (Dec 2026). `title` is the
 * Schedule tab's own Canceled tooltip (board-stats.js statStripCopy), so the two cannot drift.
 */
export const HUB_BOARD_CANCELED_NOTE = Object.freeze({
  text: 'confirmed only',
  title: statStripCopy(HUB_BOARD_DIR).canceled.title,
});

/** `delayColorVar()` → text token: the dashboard's `delayToneClass()` (tone.ts), pinned by a test. */
export function delayToneClass(minutes) {
  const colorVar = String(delayColorVar(minutes));
  if (colorVar.includes('red')) return 'text-destructive';
  if (colorVar.includes('yellow')) return 'text-bb-warn';
  return 'text-bb-ok';
}

/** "Tue" for a row from tomorrow's board, in the hub's zone. */
function weekdayChip(seconds, timeZone) {
  try {
    return new Date(seconds * 1000).toLocaleDateString('en-US', { weekday: 'short', timeZone });
  } catch {
    return 'Next day';
  }
}

/**
 * The board's "data as of" line: when the snapshot was BUILT, in hub time with the zone
 * abbreviation, and how old that is. Snapshots are routinely 30 min – 3 h old (the warm cron
 * revisits each board on a ring), so the age is always printed, and `severity` follows the
 * dashboard's own ladder (data-age.js: recent < 1 h ≤ aging < 6 h ≤ stale).
 *
 * @param {any} payload  the /api/hub-board body (`generatedAt`, `timeZone`).
 * @param {number} nowSec
 * @returns {{time: string, zone: string, age: string, severity: 'recent'|'aging'|'stale'}|null}
 */
export function hubBoardStamp(payload, nowSec) {
  const at = Number(payload?.generatedAt);
  if (!Number.isFinite(at) || at <= 0) return null;
  const ageSec = Math.max(0, nowSec - at);
  return {
    time: formatSchedTime(at, payload.timeZone),
    zone: hubTzAbbrev(payload.timeZone, new Date(at * 1000)),
    age: formatDataAge(ageSec),
    severity: dataAgeSeverity(ageSec),
  };
}

/**
 * The day's board truth as display parts, or null when there is no board.
 *
 * `canceled` is confirmed cancellations only. Before the first departure there is no on-time
 * share, and it is not printed as 0%.
 *
 * `departed` starts from the dashboard's "operated": a RECORDED departure time. A snapshot is often
 * hours old, so many flights that have left since carry no time yet; the classifier calls those
 * "presumed departed" (the scheduled time passed an hour ago without a live update), and the
 * dashboard prints them as their own count. So does this: `presumed` rides beside `departed`.
 *
 * A flight the live feed saw leave has no recorded time either, but its row says "Departed" (LIVE),
 * and on /hubs/gum one sat under "0 departed" (Dec 2026). So the server's whole-board count of
 * those (`totals.untimed`, the Schedule tab's "Departed · not timed") is added: one figure from one
 * source, which only grows as the day goes on. The on-time share stays the recorded departures'.
 * An answer without `untimed` (a copy cached before it existed) reads as it always did.
 *
 * @param {any} payload  the /api/hub-board body.
 * @returns {{scheduled:number, departed:number, presumed:number, otp:number|null, canceled:number,
 *   partialPct:number|null}|null}
 */
export function hubBoardTruth(payload) {
  const t = payload?.totals;
  if (!t || !Number.isFinite(Number(t.scheduled)) || Number(t.scheduled) <= 0) return null;
  const recorded = Number(t.departed) || 0;
  const otp = recorded > 0 && Number.isFinite(Number(t.otp)) && t.otp !== null ? Number(t.otp) : null;
  const untimed = Number(t.untimed) > 0 ? Number(t.untimed) : 0;
  const completeness = Number(payload?.completeness);
  const partialPct =
    payload?.partial && Number.isFinite(completeness) && completeness < 1 ? Math.round(completeness * 100) : null;
  return {
    scheduled: Number(t.scheduled),
    departed: recorded + untimed,
    presumed: Number(t.presumed) || 0,
    otp,
    canceled: Number(t.canceled) || 0,
    partialPct,
  };
}

/**
 * @typedef {{hub: string, dayStart: number, departed: number}} HeldDeparted
 *   The departed figure a page has printed for one hub's board day.
 */

/**
 * The board truth as the page prints it: the newest answer's, except that the departed figure never
 * goes below the highest this page has already printed for the same hub and board day (Dec 2026).
 *
 * The flights that have left a hub on a day cannot go down, but one answer can carry fewer untimed
 * departures than the one before it: a cold instance served it without the live feed's sightings, or
 * a flight number's sighting moved on to its second leg and its first leg fell back to "presumed".
 * The day is the answer's own (`hub`, `dayStart`: the hub-local midnight of its board), never the
 * device's clock; a new day, another hub, or an answer that does not say which, starts again from the
 * answer. Only `departed` is held: everything else is the newest answer's. Pure: the page script
 * keeps `held` between calls and passes it back.
 *
 * @param {HeldDeparted|null} held  what the previous call returned as `held`, or null.
 * @param {any} payload  the /api/hub-board body.
 * @returns {{truth: ReturnType<typeof hubBoardTruth>, held: HeldDeparted|null}}
 */
export function heldHubBoardTruth(held, payload) {
  const truth = hubBoardTruth(payload);
  if (!truth) return { truth, held };
  const hub = String(payload?.hub || '');
  const dayStart = Number(payload?.dayStart);
  if (!hub || !Number.isFinite(dayStart) || dayStart <= 0) return { truth, held: null };
  const sameBoardDay = !!held && held.hub === hub && held.dayStart === dayStart;
  const departed = sameBoardDay ? Math.max(held.departed, truth.departed) : truth.departed;
  return { truth: { ...truth, departed }, held: { hub, dayStart, departed } };
}

/**
 * @typedef {object} HubBoardViewRow
 * @property {string} key
 * @property {string} time  hub-local "HH:MM".
 * @property {{kind: 'change'|'day', text: string, early: boolean}|null} under  the line under it.
 * @property {string} underSr  screen-reader words before a changed time ("estimated " / "now ").
 * @property {string} ident  as printed (provider letter suffix stripped).
 * @property {string|null} flightHref  the row's own leg's flight page, or null when its number has none.
 * @property {string} dest   the far end: an IATA code, or the airport's name when there is none.
 * @property {string} destName  the airport's short name, '' when `dest` already is the name.
 * @property {string|null} destHref  the far end's hub page (`/hubs/den`) when it is one of the nine
 *   hubs and not this board's own hub; null for any other airport (no page) and for a name.
 * @property {string} gate   "T1 · C18" / "T1" / "Gate C18", '' when unknown.
 * @property {{label: string, note: string, cls: string, pillClass: string, live: boolean, asOf: boolean}} status
 * @property {{glyph: string, sr: string, value: string, title: string, toneClass: string, runwayNote: string}|null} delay
 */

/**
 * The rows the page paints, at most `limit`, starting where the dashboard's NOW divider would sit
 * by THIS clock (the CDN copy can be minutes old, so the server sends spares).
 *
 * @param {any} payload  the /api/hub-board body.
 * @param {number} nowSec
 * @param {number} [limit]
 * @returns {HubBoardViewRow[]}
 */
export function hubBoardRows(payload, nowSec, limit = HUB_BOARD_VISIBLE_ROWS) {
  const flights = Array.isArray(payload?.flights) ? payload.flights : [];
  if (!flights.length) return [];
  const start = firstFutureIndex(flights.map(departureEffectiveTime), nowSec);
  if (start < 0) return [];
  const hub = String(payload.hub || '');
  const timeZone = payload.timeZone;

  return flights.slice(start, start + limit).map((flight, index) => {
    const status = classifySchedStatus(flight, HUB_BOARD_DIR, nowSec);
    const row = buildScheduleRow(flight, {
      hub,
      dir: HUB_BOARD_DIR,
      dayStartSec: Number(payload.dayStart) || 0,
      timeZone,
      index,
      reg: flight?.aircraft?.registration || '',
      status,
    });
    const label = phoneStatusLabel(row.status);
    const change = phoneTimeChange(row.actualLine);
    const sched = Number(flight?.time?.scheduled?.departure) || 0;
    // routeLine is "ORD → LGA"; the far end is a code, or the airport's name when the provider
    // sent no code (routeCell), in which case routeSub is empty rather than a repeat of the name.
    const dest = row.routeLine.split(' → ').pop() || '—';
    // Links everywhere (Nov 12 2026): on a content page a hub code goes to its hub page
    // (`hubLink(code, 'site')`); every other airport, and the board's own hub, stay text.
    const destLink = dest.trim().toUpperCase() === hub.trim().toUpperCase() ? null : hubLink(dest, 'site');

    // The one line under the scheduled time: a row from tomorrow's board says which day first (its
    // "06:10" is not today's), else the changed time, else a carried-over date.
    let under = null;
    if (flight?.nextDay) under = { kind: 'day', text: weekdayChip(sched, timeZone), early: false };
    else if (change) under = { kind: 'change', text: `→${change.stamp}`, early: change.early };
    else if (row.dateChip) under = { kind: 'day', text: row.dateChip, early: false };

    let delay = null;
    if (row.delay.kind === 'delta') {
      const figure = delayFigure(row.delay);
      const marker = runwayDelayMarker(row.delay, HUB_BOARD_DIR, row.actualFromRunway);
      delay = {
        glyph: figure.glyph,
        sr: figure.sr,
        value: figure.value,
        title: row.delay.title,
        toneClass: delayToneClass(row.delay.minutes),
        runwayNote: marker ? marker.note : '',
      };
    }

    return {
      key: row.key,
      time: row.timeText,
      under,
      // The changed time is an estimate until the flight has gone (the phone board's sr wording).
      underSr: under?.kind === 'change' ? (row.status.key === 'scheduled' ? 'estimated ' : 'now ') : '',
      ident: row.identDisplay,
      // The row's own leg (row.leg), decided by its own number: a provider letter-suffix flight has
      // no page, so no link (flightLegHref), never a link to the other flight of that number.
      flightHref: flightLegHref(row.ident, row.leg),
      dest,
      destName: row.routeSub || '',
      destHref: destLink ? destLink.href : null,
      gate: row.gate === '—' ? '' : row.gate,
      status: {
        label: label.label,
        note: label.note,
        cls: row.status.cls,
        pillClass: HUB_BOARD_STATUS_PILL[row.status.cls] ?? HUB_BOARD_STATUS_PILL.unknown,
        live: row.status.live === true,
        asOf: row.status.asOf === true,
      },
      delay,
    };
  });
}
