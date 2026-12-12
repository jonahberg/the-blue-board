// What one hub card on /hubs prints from that hub's /api/hub-board body
// (src/lib/hubs-index-live.js). The card is a short form of the board on the hub's own page, so
// its figures must be that board's (`hubBoardTruth`), and a card must print nothing at all when
// there is no board, when the board's age is unknown, or when the board is past the dashboard's
// "stale" line (data-age.js, 6 h): an old number printed as today's status is the failure here.
import { describe, expect, it } from 'vitest';

import { buildHubBoardPayload, emptyHubBoard } from '../src/lib/hub-board.js';
import { hubBoardStamp, hubBoardTruth } from '../src/lib/hub-board-view.js';
import { hubCardReading } from '../src/lib/hubs-index-live.js';
import { NOW_SEC, ORD_DAY_START, cst, makeRow, ordBoard } from './fixtures/hub-board-board.js';

/** The fixture board carries its own stamp, 42 minutes before NOW_SEC. */
const payloadFor = (board = ordBoard(), { nowSec = NOW_SEC, completeness = 1 } = {}) =>
  buildHubBoardPayload({
    hub: 'ORD',
    timeZone: 'America/Chicago',
    nowSec,
    today: { data: board, refreshedAt: nowSec * 1000, dayStart: ORD_DAY_START, completeness },
  });

/** A line as a reader sees it: groups joined by " · ", each run a word or a figure. */
const text = (groups) =>
  groups.map((group) => group.map((run) => (typeof run === 'string' ? run : run.figure)).join('')).join(' · ');
const line = (group) => text([group]);

describe('hubCardReading', () => {
  it('prints the on-time share, the cancellations, how many departures that rests on, and the age', () => {
    const reading = hubCardReading(payloadFor(), NOW_SEC);
    expect(text(reading.headline)).toBe('67% on time · 1 canceled');
    expect(text(reading.detail)).toBe('3 of 16 departed');
    expect(line(reading.age)).toBe('data 42m old');
    expect(reading.tone).toBe('recent');
  });

  it('keeps each figure apart from its words, so the page can set the figures in the mono face', () => {
    const reading = hubCardReading(payloadFor(), NOW_SEC);
    expect(reading.headline).toEqual([
      [{ figure: '67%' }, ' on time'],
      [{ figure: '1' }, ' canceled'],
    ]);
    expect(reading.detail).toEqual([[{ figure: '3' }, ' of ', { figure: '16' }, ' departed']]);
    expect(reading.age).toEqual(['data ', { figure: '42m' }, ' old']);
  });

  it('carries the same numbers as the board on the hub’s own page', () => {
    const payload = payloadFor();
    const truth = hubBoardTruth(payload);
    const reading = hubCardReading(payload, NOW_SEC);
    expect(text(reading.headline)).toBe(`${truth.otp}% on time · ${truth.canceled} canceled`);
    expect(text(reading.detail)).toBe(`${truth.departed} of ${truth.scheduled} departed`);
    expect(line(reading.age)).toBe(`data ${hubBoardStamp(payload, NOW_SEC).age} old`);
  });

  // Before the first recorded departure there is no share to print. The card says nothing about
  // it rather than "0%" or a filler phrase: the next line already reads "0 of 1 departed", and a
  // longer first line wrapped to a third at tablet width, moving the card as it filled.
  it('prints no on-time share before the first recorded departure, and never 0%', () => {
    const board = { ...ordBoard(), flights: [makeRow({ ident: 'UA1', sched: cst('15:30') })] };
    const reading = hubCardReading(payloadFor(board), NOW_SEC);
    expect(reading.headline).toEqual([[{ figure: '0' }, ' canceled']]);
    expect(text(reading.headline)).not.toMatch(/%|on time|share/);
    expect(text(reading.detail)).toBe('0 of 1 departed');
  });

  it('says so when the board is only part loaded', () => {
    const board = { ...ordBoard(), partial: true };
    const reading = hubCardReading(payloadFor(board, { completeness: 0.8 }), NOW_SEC);
    expect(text(reading.detail)).toBe('3 of 16 departed · board 80% loaded');
  });

  it('a board read in the last minute and a half is "just refreshed"', () => {
    const payload = payloadFor();
    const reading = hubCardReading(payload, payload.generatedAt + 60);
    expect(reading.age).toEqual(['data just refreshed']);
    expect(reading.tone).toBe('recent');
  });

  it('a board an hour to six hours old still prints, with the aging tone', () => {
    const payload = payloadFor();
    const reading = hubCardReading(payload, payload.generatedAt + 2 * 3600 + 5 * 60);
    expect(line(reading.age)).toBe('data 2h old');
    expect(reading.tone).toBe('aging');
    expect(text(reading.headline)).toMatch(/on time · 1 canceled$/);
  });

  it('prints nothing for a board six hours old or older', () => {
    const payload = payloadFor();
    expect(hubCardReading(payload, payload.generatedAt + 6 * 3600)).toBeNull();
    expect(hubCardReading(payload, payload.generatedAt + 6 * 3600 - 1)).not.toBeNull();
  });

  it('prints nothing when the board’s age is unknown', () => {
    expect(hubCardReading({ ...payloadFor(), generatedAt: null }, NOW_SEC)).toBeNull();
  });

  it('prints nothing for an empty answer, a missing answer, or a board with no flights counted', () => {
    expect(hubCardReading(emptyHubBoard('ORD', 'America/Chicago', NOW_SEC), NOW_SEC)).toBeNull();
    expect(hubCardReading(null, NOW_SEC)).toBeNull();
    expect(hubCardReading(undefined, NOW_SEC)).toBeNull();
    expect(hubCardReading({ status: 'ok', totals: null, generatedAt: NOW_SEC }, NOW_SEC)).toBeNull();
    expect(
      hubCardReading({ ...payloadFor(), totals: { ...payloadFor().totals, scheduled: 0 } }, NOW_SEC),
    ).toBeNull();
  });

  it('prints nothing for an answer that is not marked ok, whatever else it carries', () => {
    expect(hubCardReading({ ...payloadFor(), status: 'empty' }, NOW_SEC)).toBeNull();
    expect(hubCardReading({ ...payloadFor(), status: undefined }, NOW_SEC)).toBeNull();
  });
});
