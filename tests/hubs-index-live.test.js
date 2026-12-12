// What one hub card on /hubs prints from that hub's /api/hub-board body
// (src/lib/hubs-index-live.js). The card is a short form of the board on the hub's own page, so
// its figures must be that board's (`hubBoardTruth`, `hubBoardAge`), and a card must print nothing
// at all when it cannot stand behind a figure: no board, a board of unknown age, one past the
// dashboard's "stale" line (data-age.js, 6 h), one only part loaded, or one for a day that is over
// at the hub. An old or partial number printed as today's status is the failure here.
import { describe, expect, it } from 'vitest';

import { buildHubBoardPayload, emptyHubBoard } from '../src/lib/hub-board.js';
import { hubBoardAge, hubBoardTruth } from '../src/lib/hub-board-figures.js';
import { hubBoardStamp, hubBoardTruth as viewTruth } from '../src/lib/hub-board-view.js';
import { HUB_OTP_MIN_OPERATED } from '../src/lib/hub-health.js';
import { hubCardReading } from '../src/lib/hubs-index-live.js';
import { NOW_SEC, ORD_DAY_START, busyOrdBoard, cst, makeRow, ordBoard } from './fixtures/hub-board-board.js';

/** The page passes the dashboard's own minimum (src/pages/hubs/index.astro). */
const RULES = { minDeparted: HUB_OTP_MIN_OPERATED };

/**
 * The busy fixture board: 19 scheduled, 6 departed (5 on time: 83%), 1 canceled, and its own stamp
 * 42 minutes before NOW_SEC.
 */
const payloadFor = (board = busyOrdBoard(), { nowSec = NOW_SEC, completeness = 1 } = {}) =>
  buildHubBoardPayload({
    hub: 'ORD',
    timeZone: 'America/Chicago',
    nowSec,
    today: { data: board, refreshedAt: nowSec * 1000, dayStart: ORD_DAY_START, completeness },
  });
const read = (payload, nowSec = NOW_SEC, rules = RULES) => hubCardReading(payload, nowSec, rules);

/** A line as a reader sees it: groups joined by " · ", each run a word or a figure. */
const text = (groups) =>
  groups.map((group) => group.map((run) => (typeof run === 'string' ? run : run.figure)).join('')).join(' · ');
const line = (group) => text([group]);
/** The second line as the page prints it: the count, then the board's time. */
const second = (reading) => text([reading.detail, reading.age]);

describe('hubCardReading', () => {
  it('prints the on-time share and the cancellations, then the count the share rests on with the board’s time', () => {
    const reading = read(payloadFor());
    expect(text(reading.headline)).toBe('83% on time · 1 canceled');
    expect(second(reading)).toBe('6 of 19 departed · as of 42m ago');
    expect(reading.tone).toBe('recent');
  });

  it('keeps each figure apart from its words, so the page can set the figures in the mono face', () => {
    const reading = read(payloadFor());
    expect(reading.headline).toEqual([
      [{ figure: '83%' }, ' on time'],
      [{ figure: '1' }, ' canceled'],
    ]);
    expect(reading.detail).toEqual([{ figure: '6' }, ' of ', { figure: '19' }, ' departed']);
    expect(reading.age).toEqual(['as of ', { figure: '42m' }, ' ago']);
  });

  it('carries the same numbers as the board on the hub’s own page', () => {
    const payload = payloadFor();
    const truth = hubBoardTruth(payload);
    const reading = read(payload);
    expect(text(reading.headline)).toBe(`${truth.otp}% on time · ${truth.canceled} canceled`);
    expect(line(reading.detail)).toBe(`${truth.departed} of ${truth.scheduled} departed`);
    expect(line(reading.age)).toBe(`as of ${hubBoardAge(payload, NOW_SEC).age} ago`);
    // The hub page reads the same two functions: one copy of the count and one of the age.
    expect(viewTruth).toBe(hubBoardTruth);
    expect(hubBoardStamp(payload, NOW_SEC)).toMatchObject(hubBoardAge(payload, NOW_SEC));
  });

  // "Departed" is a RECORDED departure on a board that may be hours old; flights that have left
  // since are the hub page's "presumed" count, which a card has no room for. So the count is tied
  // to the board's time, which makes it true as printed, and presumed is never added to it.
  it('ties the count to the board’s time and never folds presumed departures into it', () => {
    const board = busyOrdBoard();
    // Two more flights whose time passed over an hour ago with no word: presumed, not departed.
    board.flights.push(makeRow({ ident: 'UA130', sched: cst('12:10') }), makeRow({ ident: 'UA131', sched: cst('12:20') }));
    const payload = payloadFor(board);
    const truth = hubBoardTruth(payload);
    expect(truth.presumed).toBeGreaterThan(0);
    const reading = read(payload);
    expect(second(reading)).toBe(`${truth.departed} of ${truth.scheduled} departed · as of 42m ago`);
    expect(line(reading.detail)).not.toContain(String(truth.departed + truth.presumed));
  });

  // This page sets nine hubs side by side. One departure is "100% on time", which would rank
  // Narita and Guam first every morning; the dashboard's hub chip waits for five, and so does a card.
  it('prints no share until the dashboard’s minimum number of departures have left', () => {
    expect(HUB_OTP_MIN_OPERATED).toBe(5);
    const three = read(payloadFor(ordBoard())); // 3 departed, 67% on the hub's own page
    expect(hubBoardTruth(payloadFor(ordBoard())).otp).toBe(67);
    expect(three.headline).toEqual([[{ figure: '1' }, ' canceled']]);
    expect(second(three)).toBe('3 of 16 departed · as of 42m ago');

    const four = { ...busyOrdBoard() };
    four.flights = four.flights.filter((fl) => !['UA121', 'UA122'].includes(fl.identification.number.default));
    expect(hubBoardTruth(payloadFor(four)).departed).toBe(4);
    expect(text(read(payloadFor(four)).headline)).toBe('1 canceled');

    const five = { ...busyOrdBoard() };
    five.flights = five.flights.filter((fl) => fl.identification.number.default !== 'UA122');
    expect(hubBoardTruth(payloadFor(five)).departed).toBe(5);
    expect(text(read(payloadFor(five)).headline)).toBe('80% on time · 1 canceled');
  });

  it('prints no share when the page does not say what the minimum is: never a share by default', () => {
    for (const rules of [undefined, {}, { minDeparted: undefined }, { minDeparted: 0 }, { minDeparted: NaN }, { minDeparted: '' }]) {
      const reading = hubCardReading(payloadFor(), NOW_SEC, rules);
      expect(text(reading.headline), JSON.stringify(rules)).toBe('1 canceled');
      expect(second(reading)).toBe('6 of 19 departed · as of 42m ago');
    }
  });

  it('prints no share when the board carries none, however many departures have left', () => {
    const payload = payloadFor();
    const reading = read({ ...payload, totals: { ...payload.totals, otp: null } });
    expect(text(reading.headline)).toBe('1 canceled');
    expect(text(reading.headline)).not.toMatch(/%|null|NaN/);
  });

  // Before the first recorded departure there is no share to print. The card says nothing about
  // it rather than "0%" or a filler phrase: the next line already reads "0 of 1 departed".
  it('prints no on-time share before the first recorded departure, and never 0%', () => {
    const board = { ...ordBoard(), flights: [makeRow({ ident: 'UA1', sched: cst('15:30') })] };
    const reading = read(payloadFor(board));
    expect(reading.headline).toEqual([[{ figure: '0' }, ' canceled']]);
    expect(text(reading.headline)).not.toMatch(/%|on time|share/);
    expect(line(reading.detail)).toBe('0 of 1 departed');
  });

  // A share and a count from a board that is only part loaded cannot be set beside another hub's.
  // The hub page prints such a board with its caveat; a card has two short lines and no room.
  it('prints nothing for a board that is only part loaded', () => {
    const board = { ...busyOrdBoard(), partial: true };
    expect(read(payloadFor(board, { completeness: 0.8 }))).toBeNull();
    // Marked partial without a usable completeness figure: still partial.
    expect(read({ ...payloadFor(), partial: true, completeness: null })).toBeNull();
    expect(read({ ...payloadFor(), partial: true, completeness: 1 })).toBeNull();
  });

  it('a board built in the last minute and a half reads "as of just now"', () => {
    const payload = payloadFor();
    const reading = read(payload, payload.generatedAt + 60);
    expect(reading.age).toEqual(['as of just now']);
    expect(reading.tone).toBe('recent');
  });

  it('a board an hour to six hours old still prints, with the aging tone', () => {
    const payload = payloadFor();
    const reading = read(payload, payload.generatedAt + 2 * 3600 + 5 * 60);
    expect(line(reading.age)).toBe('as of 2h ago');
    expect(reading.tone).toBe('aging');
    expect(text(reading.headline)).toBe('83% on time · 1 canceled');
  });

  // Each line is one row of an 11 to 12 px card as narrow as 203 px. Two groups at most, and
  // short ones: a third group, or a longer phrase, wraps to a third line and moves the card.
  it('keeps both lines short enough for the narrowest card, at the largest figures a hub can show', () => {
    const big = { ...payloadFor(), totals: { ...payloadFor().totals, scheduled: 999, departed: 999, otp: 100, canceled: 99 } };
    const agesSec = [30, 60 * 59, 3600 * 5 + 60 * 40];
    for (const ageSec of agesSec) {
      const reading = read(big, big.generatedAt + ageSec);
      expect(`Today: ${text(reading.headline)}`.length, `headline at ${ageSec}s`).toBeLessThanOrEqual(34);
      expect(second(reading).length, `second line at ${ageSec}s: ${second(reading)}`).toBeLessThanOrEqual(36);
    }
    expect(second(read(big, big.generatedAt + 30))).toBe('999 of 999 departed · as of just now');
  });

  it('prints nothing for a board six hours old or older', () => {
    const payload = payloadFor();
    expect(read(payload, payload.generatedAt + 6 * 3600)).toBeNull();
    expect(read(payload, payload.generatedAt + 6 * 3600 - 1)).not.toBeNull();
  });

  it('prints nothing when the board’s age is unknown', () => {
    expect(read({ ...payloadFor(), generatedAt: null })).toBeNull();
  });

  it('prints nothing for an empty answer, a missing answer, or a board with no flights counted', () => {
    expect(read(emptyHubBoard('ORD', 'America/Chicago', NOW_SEC))).toBeNull();
    expect(read(null)).toBeNull();
    expect(read(undefined)).toBeNull();
    expect(read({ status: 'ok', totals: null, generatedAt: NOW_SEC })).toBeNull();
    expect(read({ ...payloadFor(), totals: { ...payloadFor().totals, scheduled: 0 } })).toBeNull();
  });

  it('prints nothing once the board’s day is over at the hub: yesterday’s figures are not "Today"', () => {
    // A page left open past the hub's midnight keeps its last board when the refresh fails or the
    // new day's board is not written yet. Ten minutes old, so only the day is in question.
    const midnight = ORD_DAY_START + 24 * 3600;
    const payload = { ...payloadFor(), generatedAt: midnight - 600 };
    expect(read(payload, midnight - 1)).not.toBeNull();
    expect(read(payload, midnight)).toBeNull();
    expect(read(payload, midnight + 3600)).toBeNull();
  });

  it('reads the day by the hub’s own clock: Tokyo’s day is not Chicago’s', () => {
    // NOW_SEC is 06:00 on Nov 11 in Tokyo; that day began at 15:00Z on Nov 10.
    const tokyoDayStart = Date.parse('2026-11-10T15:00:00Z') / 1000;
    const tokyo = { ...payloadFor(), hub: 'NRT', timeZone: 'Asia/Tokyo', dayStart: tokyoDayStart };
    expect(read(tokyo)).not.toBeNull();
    expect(read({ ...tokyo, dayStart: ORD_DAY_START })).toBeNull();
    expect(read({ ...tokyo, dayStart: tokyoDayStart - 24 * 3600 })).toBeNull();
  });

  it('prints nothing when the answer does not say which day its board is for', () => {
    expect(read({ ...payloadFor(), dayStart: null })).toBeNull();
    expect(read({ ...payloadFor(), dayStart: undefined })).toBeNull();
  });

  it('prints nothing for an answer that is not marked ok, whatever else it carries', () => {
    expect(read({ ...payloadFor(), status: 'empty' })).toBeNull();
    expect(read({ ...payloadFor(), status: undefined })).toBeNull();
  });
});
