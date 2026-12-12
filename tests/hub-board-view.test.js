// The page half of the hub pages' departures board (src/lib/hub-board-view.js). Every word must
// be the dashboard's: the rows run through classifySchedStatus → buildScheduleRow and the phone
// board's helpers, and the colour map must stay the phone board's STATUS_PILL.
import { describe, expect, it } from 'vitest';

import { delayColorVar } from '../src/lib/delay-format.js';
import { buildHubBoardPayload } from '../src/lib/hub-board.js';
import { applySightingsToBoard } from '../src/lib/reg-overlay.js';
import { statStripCopy } from '../src/lib/board-stats.js';
import {
  HUB_BOARD_CANCELED_NOTE,
  HUB_BOARD_STATUS_PILL,
  delayToneClass,
  hubBoardRows,
  hubBoardStamp,
  hubBoardTruth,
} from '../src/lib/hub-board-view.js';
import { STATUS_PILL, delayToneClass as dashboardDelayTone } from '../src/app/views/schedule/tone';
import {
  NOW_SEC,
  ORD_DAY_START,
  ORD_TOMORROW_START,
  cst,
  lateEveningBoard,
  makeRow,
  ordBoard,
  tomorrowBoard,
} from './fixtures/hub-board-board.js';

const payloadFor = (board, nowSec = NOW_SEC, extra = {}) =>
  buildHubBoardPayload({
    hub: 'ORD',
    timeZone: 'America/Chicago',
    nowSec,
    today: { data: board, refreshedAt: nowSec * 1000, dayStart: ORD_DAY_START, completeness: 1 },
    ...extra,
  });

// ── A morning at ORD in two-minute steps, through the real pipeline ──
// The stored snapshot (refreshed every 90 minutes, recording departure times only for flights that
// left ten minutes before it was taken), the live feed's sightings over it (applySightingsToBoard,
// as /api/hub-board serves it), then buildHubBoardPayload.
const MORNING_DESTS = ['LGA', 'DEN', 'SFO', 'BOS', 'LAX', 'EWR', 'IAH', 'MCO'];
const MORNING_DELAYS = [0, 5, 12, 25, 40, 3, 0, 18];
const MORNING_STEPS = Array.from({ length: 181 }, (_, k) => cst('06:00') + k * 120);

/**
 * 36 departures from 06:00 to 11:50. The provider marks every fifth departed without a time, has no
 * word on UA333, and confirms UA321 canceled. With `secondLeg`, the provider never updates UA306
 * (only the live feed knows it left) and its number flies on from IAH 40 minutes after landing.
 */
function morningPlan({ secondLeg = false } = {}) {
  return Array.from({ length: 36 }, (_, i) => {
    const sched = cst('06:00') + i * 600;
    const out = sched + MORNING_DELAYS[i % 8] * 60;
    const p = {
      ident: `UA${300 + i}`, sched, out, wheelsUp: out + 12 * 60, landed: out + 100 * 60,
      dest: MORNING_DESTS[i % 8], reg: `N${37000 + i}`,
      untimedByProvider: i % 5 === 4, noWord: i === 33, canceled: i === 21,
    };
    if (secondLeg && i === 6) {
      p.providerSilent = true;
      p.secondLeg = { origin: p.dest, dest: 'BOS', wheelsUp: p.landed + 40 * 60 };
    }
    return p;
  });
}

function morningSnapshot(plan, takenAt) {
  return {
    meta: { generatedAt: takenAt },
    flights: plan.map((p) => {
      const left = p.out <= takenAt - 600; // the provider is ten minutes behind
      const base = { ident: p.ident, sched: p.sched, dest: p.dest, reg: p.reg };
      if (p.canceled) return makeRow({ ...base, text: 'canceled', generic: 'canceled' });
      if (p.noWord) return makeRow({ ...base, text: 'canceleduncertain', generic: 'canceled_uncertain' });
      if (!left || p.providerSilent) return makeRow(base);
      return makeRow({ ...base, real: p.untimedByProvider ? null : p.out, text: 'departed', generic: 'departed' });
    }),
  };
}

/** The sightings cache at `nowSec`: one record per flight number, its latest leg's. */
function morningSightings(plan, nowSec) {
  const map = new Map();
  for (const p of plan) {
    if (p.canceled || nowSec < p.wheelsUp) continue;
    if (p.secondLeg && nowSec >= p.secondLeg.wheelsUp) {
      map.set(p.ident, { reg: p.reg, origin: p.secondLeg.origin, dest: p.secondLeg.dest, airborneAtMs: nowSec * 1000, seenAtMs: nowSec * 1000 });
      continue;
    }
    const inAir = nowSec < p.landed;
    map.set(p.ident, {
      reg: p.reg, origin: 'ORD', dest: p.dest,
      airborneAtMs: (inAir ? nowSec : p.landed - 60) * 1000,
      seenAtMs: (inAir ? nowSec : p.landed + 300) * 1000,
    });
  }
  return map;
}

/** /api/hub-board's answer at `nowSec`; `overlay: false` is a cold instance whose sightings read ran out of time. */
function morningAnswer(plan, nowSec, { overlay = true, dayStart = ORD_DAY_START } = {}) {
  const takenAt = cst('05:30') + Math.floor((nowSec - cst('05:30')) / 5400) * 5400;
  const snapshot = morningSnapshot(plan, takenAt);
  const board = overlay
    ? applySightingsToBoard(snapshot, morningSightings(plan, nowSec), nowSec * 1000, { dir: 'departures' })
    : snapshot;
  return buildHubBoardPayload({
    hub: 'ORD', timeZone: 'America/Chicago', nowSec,
    today: { data: board, refreshedAt: takenAt * 1000, dayStart, completeness: 1 },
  });
}

describe('the colour encoding is the dashboard phone board’s', () => {
  it('HUB_BOARD_STATUS_PILL is STATUS_PILL from tone.ts, key for key', () => {
    expect(HUB_BOARD_STATUS_PILL).toEqual(STATUS_PILL);
  });

  it('delayToneClass agrees with the dashboard’s delayToneClass(delayColorVar())', () => {
    for (const m of [-12, 0, 5, 15, 16, 45, 60, 61, 208]) {
      expect(delayToneClass(m)).toBe(dashboardDelayTone(delayColorVar(m)));
    }
  });

  it('uses only declared tokens and nothing under the 11px content floor', () => {
    const classes = Object.values(HUB_BOARD_STATUS_PILL).join(' ');
    expect(classes).not.toMatch(/text-\[(8|9|10)px\]/);
    expect(classes).not.toMatch(/\b(amber|emerald|red|green|yellow|violet|sky|blue)-\d{2,3}\b/);
  });
});

describe('hubBoardRows', () => {
  it('words each row exactly as the Schedule board does', () => {
    const rows = hubBoardRows(payloadFor(ordBoard()), NOW_SEC);
    expect(rows).toHaveLength(8);
    const [first, second, third] = rows;

    // UA104 pushed back 17 minutes ago, 3 minutes late: a fact, in the dashboard's format.
    expect(first).toMatchObject({ time: '14:40', ident: 'UA104', dest: 'BOS', destName: 'Boston', gate: 'T1 · C18' });
    expect(first.status).toMatchObject({ label: 'Departed', cls: 'departed', live: false });
    expect(first.status.pillClass).toBe(STATUS_PILL.departed);
    expect(first.delay).toMatchObject({ value: '+3m', glyph: '', toneClass: 'text-bb-ok' });
    expect(first.under).toBeNull(); // a delta inside ±5 min gets no "→ HH:MM" line

    expect(second).toMatchObject({ ident: 'UA105', time: '15:10', delay: null });
    expect(second.status).toMatchObject({ label: 'Expected', cls: 'scheduled' });

    // UA106: estimated 45 min late — "Expected" in the delayed tone, the new time under the old.
    expect(third.status).toMatchObject({ label: 'Expected', cls: 'delayed' });
    expect(third.delay).toMatchObject({ value: '+45m', toneClass: 'text-bb-warn' });
    expect(third.under).toEqual({ kind: 'change', text: '→16:05', early: false });
    expect(third.underSr).toBe('now ');
  });

  it('drops rows the client clock has moved past (the CDN copy may be minutes old)', () => {
    const payload = payloadFor(ordBoard());
    const later = hubBoardRows(payload, NOW_SEC + 40 * 60);
    expect(later.map((r) => r.ident)).not.toContain('UA104');
    expect(later[0].ident).toBe('UA105');
    expect(hubBoardRows(payload, NOW_SEC + 24 * 3600)).toEqual([]);
  });

  it('labels the provider’s unconfirmed state “No update”, never Canceled', () => {
    const board = ordBoard();
    board.flights.push(
      makeRow({ ident: 'UA5999', sched: cst('15:05'), text: 'canceleduncertain', generic: 'canceled_uncertain', dest: 'CMH' }),
      makeRow({ ident: 'UA777', sched: cst('15:06'), text: 'canceled', generic: 'canceled', dest: 'CLE' }),
    );
    const rows = hubBoardRows(payloadFor(board), NOW_SEC);
    const likely = rows.find((r) => r.ident === 'UA5999');
    const confirmed = rows.find((r) => r.ident === 'UA777');
    // Neutral grey, the same pill as a scheduled flight: never the warning or cancellation colour.
    expect(likely.status).toMatchObject({ label: 'No update', cls: 'scheduled', pillClass: HUB_BOARD_STATUS_PILL.scheduled });
    expect(likely.status.pillClass).not.toMatch(/warn|destructive/);
    expect(likely.delay).toBeNull();
    expect(confirmed.status).toMatchObject({ label: 'Canceled', cls: 'canceled' });
  });

  it('badges a departure the live feed confirmed as LIVE', () => {
    const row = makeRow({ ident: 'UA150', sched: cst('14:50'), dest: 'MSY', destName: 'New Orleans' });
    row.live = { seenAt: (NOW_SEC - 5 * 60) * 1000 }; // the sightings overlay's stamp (reg-overlay.js)
    const [view] = hubBoardRows(payloadFor({ flights: [row], total: 1, meta: {} }), NOW_SEC);
    expect(view.status).toMatchObject({ label: 'Departed', cls: 'departed', live: true });
  });

  it('strips a provider letter suffix and keeps the hub-local 24-hour time', () => {
    const board = { flights: [makeRow({ ident: 'UA526H', sched: cst('15:30'), dest: 'DSM' })], total: 1, meta: {} };
    const [row] = hubBoardRows(payloadFor(board), NOW_SEC);
    expect(row).toMatchObject({ ident: 'UA526', time: '15:30' });
  });

  it('says which day a row from tomorrow’s board is, instead of a bare early-morning time', () => {
    const now = cst('22:30');
    const payload = payloadFor(lateEveningBoard(), now, {
      tomorrow: { data: tomorrowBoard(), refreshedAt: now * 1000, dayStart: ORD_TOMORROW_START },
    });
    const rows = hubBoardRows(payload, now);
    expect(rows[0].under).toBeNull();
    expect(rows[2]).toMatchObject({ ident: 'UA300', time: '05:00', under: { kind: 'day', text: 'Wed', early: false } });
  });

  it('shows the airport name when no code is recoverable, without repeating it underneath', () => {
    const row = makeRow({ ident: 'UA9', sched: cst('15:30') });
    row.airport.destination = { code: { iata: '' }, name: 'Traverse City Cherry Capital Airport' };
    const [view] = hubBoardRows(payloadFor({ flights: [row], total: 1, meta: {} }), NOW_SEC);
    expect(view.dest).toBe('Traverse City Cherry Capital');
    expect(view.destName).toBe('');
    expect(view.destHref).toBeNull();
  });

  // Links everywhere (Nov 12 2026): a content page sends a hub code to its hub page. Only the nine
  // hubs have one; the board's own hub would be a self-link, and a name is not a code.
  it('links the far end to its hub page only when it is another of the nine hubs', () => {
    const board = {
      flights: [
        makeRow({ ident: 'UA1', sched: cst('15:00'), dest: 'DEN', destName: 'Denver' }),
        makeRow({ ident: 'UA2', sched: cst('15:01'), dest: 'gum', destName: 'Guam' }),
        makeRow({ ident: 'UA3', sched: cst('15:02'), dest: 'LGA', destName: 'New York' }),
        makeRow({ ident: 'UA4', sched: cst('15:03'), dest: 'ORD', destName: 'Chicago' }),
        makeRow({ ident: 'UA5', sched: cst('15:04'), dest: 'NRT', destName: 'Tokyo' }),
      ],
      total: 5,
      meta: {},
    };
    const rows = hubBoardRows(payloadFor(board), NOW_SEC);
    expect(rows.map((r) => [r.ident, r.destHref])).toEqual([
      ['UA1', '/hubs/den'],
      ['UA2', '/hubs/gum'],
      ['UA3', null],
      ['UA4', null],
      ['UA5', '/hubs/nrt'],
    ]);
  });
});

describe('hubBoardStamp', () => {
  it('stamps the board’s build time in hub time with the zone, and its age', () => {
    expect(hubBoardStamp(payloadFor(ordBoard()), NOW_SEC)).toEqual({
      time: '14:18',
      zone: 'CST',
      age: '42m',
      severity: 'recent',
    });
  });

  it('follows the dashboard’s age ladder and names the Pacific zones', () => {
    const old = { generatedAt: NOW_SEC - 3 * 3600, timeZone: 'Asia/Tokyo' };
    expect(hubBoardStamp(old, NOW_SEC)).toMatchObject({ zone: 'JST', age: '3h', severity: 'aging' });
    expect(hubBoardStamp({ generatedAt: NOW_SEC - 7 * 3600, timeZone: 'Pacific/Guam' }, NOW_SEC)).toMatchObject({
      zone: 'ChST',
      severity: 'stale',
    });
    expect(hubBoardStamp({ generatedAt: null, timeZone: 'America/Chicago' }, NOW_SEC)).toBeNull();
  });
});

describe('hubBoardTruth', () => {
  it('reports departures, on-time share and confirmed cancellations', () => {
    expect(hubBoardTruth(payloadFor(ordBoard()))).toEqual({
      scheduled: 16,
      departed: 3,
      presumed: 0,
      otp: 67,
      canceled: 1,
      partialPct: null,
    });
  });

  it('carries presumed departures beside recorded ones', () => {
    const board = ordBoard();
    board.flights.push(makeRow({ ident: 'UA60', sched: cst('12:30') }), makeRow({ ident: 'UA61', sched: cst('13:15') }));
    expect(hubBoardTruth(payloadFor(board))).toMatchObject({ departed: 3, presumed: 2 });
  });

  it('prints no on-time share before the first departure, and flags a partial board', () => {
    const early = { flights: [makeRow({ ident: 'UA1', sched: cst('16:00') })], total: 1, partial: true, meta: {} };
    const payload = buildHubBoardPayload({
      hub: 'ORD',
      timeZone: 'America/Chicago',
      nowSec: NOW_SEC,
      today: { data: early, refreshedAt: 0, dayStart: ORD_DAY_START, completeness: 0.62 },
    });
    expect(hubBoardTruth(payload)).toMatchObject({ departed: 0, otp: null, partialPct: 62 });
  });

  // Seen on /hubs/gum (Dec 2026): "0 departed" above a row marked "Departed LIVE". The totals count
  // recorded departure times, and a flight the live feed saw leave has none yet, so it was left out.
  const seenLeaving = (ident, sched) => {
    const row = makeRow({ ident, sched });
    row.live = { seenAt: (NOW_SEC - 120) * 1000 };
    return row;
  };

  it('counts a flight the live feed saw leave, which has no recorded time yet', () => {
    const board = { flights: [seenLeaving('UA200', cst('14:55')), makeRow({ ident: 'UA201', sched: cst('16:00') })], meta: {} };
    const payload = payloadFor(board);
    const rows = hubBoardRows(payload, NOW_SEC);
    expect(rows[0]).toMatchObject({ ident: 'UA200', status: { cls: 'departed', live: true } });
    expect(payload.totals).toMatchObject({ departed: 0, untimed: 1 }); // recorded times, and the rest
    expect(hubBoardTruth(payload)).toMatchObject({ departed: 1, otp: null });
  });

  it('adds the whole board\'s untimed departures to the recorded ones; the on-time share is the recorded ones\'', () => {
    const board = ordBoard();
    board.flights.push(seenLeaving('UA200', cst('14:55')));
    const payload = payloadFor(board);
    expect(payload.totals).toMatchObject({ departed: 3, untimed: 1, otp: 67 });
    expect(hubBoardTruth(payload)).toMatchObject({ departed: 4, otp: 67 });
  });

  it('an answer without the untimed count (an older cached copy) reads as the live site does', () => {
    const board = ordBoard();
    board.flights.push(seenLeaving('UA200', cst('14:55')));
    const payload = payloadFor(board);
    delete payload.totals.untimed;
    expect(hubBoardTruth(payload)).toEqual({ scheduled: 17, departed: 3, presumed: 0, otp: 67, canceled: 1, partialPct: null });
  });

  // A morning at ORD in two-minute steps, through the real pipeline: the stored snapshot (refreshed
  // every 90 minutes, recording departure times only for flights that left before it was taken), the
  // live feed's sightings over it (applySightingsToBoard, as /api/hub-board serves it), then
  // buildHubBoardPayload. An earlier version added only the untimed rows on screen, so the figure
  // fell each time one scrolled off before the next snapshot recorded its time.
  it('through a morning, never goes down and never says fewer than the rows shown as departed', () => {
    const plan = morningPlan();
    let previous = -1;
    let stepsWithUntimed = 0;
    let stepsTheLiveSiteContradicts = 0;
    for (const nowSec of MORNING_STEPS) {
      const payload = morningAnswer(plan, nowSec);
      const truth = hubBoardTruth(payload);
      const shownDeparted = hubBoardRows(payload, nowSec)
        .filter((r) => ['departed', 'enroute', 'landed'].includes(r.status.cls) && !r.status.label.endsWith('*')).length;
      const at = `at ${new Date(nowSec * 1000).toISOString().slice(11, 16)}Z`;
      expect(truth.departed, at).toBeGreaterThanOrEqual(previous);
      expect(truth.departed, at).toBeGreaterThanOrEqual(shownDeparted);
      // The on-time share is exactly what the live site prints: the recorded departures'.
      expect(truth.otp, at).toBe(payload.totals.departed > 0 ? payload.totals.otp : null);
      previous = truth.departed;
      if (payload.totals.untimed > 0) stepsWithUntimed++;
      if (shownDeparted > payload.totals.departed) stepsTheLiveSiteContradicts++;
    }
    // The run exercises the case: untimed departures on most steps, and steps where the live site's
    // recorded-only figure sat under rows showing more departures than it.
    expect(stepsWithUntimed).toBeGreaterThan(100);
    expect(stepsTheLiveSiteContradicts).toBeGreaterThan(0);
  });

  // Dec 2026: "0 canceled" counts only what the schedule provider has confirmed, as the dashboard's
  // Canceled card does; the page says so where it prints the count, in the dashboard's words.
  it('notes beside the canceled count that it is confirmed cancellations only, in the Schedule tab\'s words', () => {
    expect(HUB_BOARD_CANCELED_NOTE.text).toBe('confirmed only');
    expect(HUB_BOARD_CANCELED_NOTE.title).toBe(statStripCopy('departures').canceled.title);
    expect(HUB_BOARD_CANCELED_NOTE.title).toMatch(/confirmed canceled/);
  });

  it('is null for the empty state', () => {
    expect(hubBoardTruth({ status: 'empty', totals: null })).toBeNull();
    expect(hubBoardRows({ status: 'empty', flights: [] }, NOW_SEC)).toEqual([]);
  });
});

describe("a hub page row's flight number opens that row's leg", () => {
  it('links the leg (from, to, departure day); a provider letter-suffix number prints plain with no link', () => {
    const board = { flights: [
      makeRow({ ident: 'UA104', sched: cst('14:40'), dest: 'BOS', destName: 'Boston' }),
      makeRow({ ident: 'UA526H', sched: cst('14:50'), dest: 'DEN', destName: 'Denver' }),
    ] };
    const rows = hubBoardRows(payloadFor(board), NOW_SEC);
    const day = new Date(cst('14:40') * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
    expect(rows.find((r) => r.ident === 'UA104').flightHref).toBe(`/flight/UA104?from=ORD&to=BOS&date=${day}`);
    const suffixed = rows.find((r) => r.ident === 'UA526');
    expect(suffixed.flightHref).toBeNull();
  });
});

// Two rare cases where an answer says fewer departed than the one before it. The page prints each
// answer's own figure, so the line can dip by those flights for one refresh, or until the provider
// records their times. No hold is applied: holding the highest printed figure produced lines no
// answer says (more departed than scheduled, a flight both departed and presumed, a flight kept as
// departed after the provider moved it back to delayed). See src/scripts/hub-board.ts renderTruth.
describe('the departed figure is each answer\'s own, even where it dips', () => {
  const expectEachAnswerAsIs = (answers) => {
    for (const payload of answers) {
      const truth = hubBoardTruth(payload);
      expect(truth.departed).toBe(payload.totals.departed + payload.totals.untimed);
      expect(truth.otp).toBe(payload.totals.departed > 0 ? payload.totals.otp : null);
    }
  };
  const dips = (answers) =>
    answers.filter((p, k) => k > 0 && hubBoardTruth(p).departed < hubBoardTruth(answers[k - 1]).departed).length;

  it('an answer built without the live feed\'s sightings (a cold instance) prints its own, lower figure', () => {
    const plan = morningPlan();
    const coldAt = cst('09:00');
    const answers = MORNING_STEPS.map((nowSec) => morningAnswer(plan, nowSec, { overlay: nowSec !== coldAt }));
    expectEachAnswerAsIs(answers);
    const k = MORNING_STEPS.indexOf(coldAt);
    expect(hubBoardTruth(answers[k]).departed).toBeLessThan(hubBoardTruth(answers[k - 1]).departed);
    expect(dips(answers)).toBe(1); // that one answer; the next is back above it
    expect(hubBoardTruth(answers[k + 1]).departed).toBeGreaterThanOrEqual(hubBoardTruth(answers[k - 1]).departed);
  });

  it('a flight number whose sighting moves on to its second leg leaves the figure, one lower', () => {
    const plan = morningPlan({ secondLeg: true });
    const answers = MORNING_STEPS.map((nowSec) => morningAnswer(plan, nowSec));
    expectEachAnswerAsIs(answers);
    // UA306's sighting moves to IAH-BOS and its ORD row falls back to presumed: one dip.
    expect(dips(answers)).toBeGreaterThan(0);
  });
});
