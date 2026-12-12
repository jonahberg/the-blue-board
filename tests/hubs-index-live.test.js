// What one hub card on /hubs prints from that hub's /api/hub-board body
// (src/lib/hubs-index-live.js). The card is a short form of the board on the hub's own page. It
// keeps its OWN small copy of that board's rules (the module imports nothing, so no other page's
// script changes), and this file holds the copy equal to the originals: `hubBoardTruth` and
// `hubBoardStamp` (hub-board-view.js), the age ladder (data-age.js) and the hub's day
// (hubTz.js). A card must print nothing at all when it cannot stand behind a figure: no board, a
// board of unknown age, one past the dashboard's "stale" line (6 h), one only part loaded, or one
// for a day that is over at the hub. An old or partial number printed as today's status is the
// failure here.
import { describe, expect, it } from 'vitest';

import { dataAgeSeverity, formatDataAge } from '../src/lib/data-age.js';
import { buildHubBoardPayload, emptyHubBoard } from '../src/lib/hub-board.js';
import { hubBoardStamp, hubBoardTruth } from '../src/lib/hub-board-view.js';
import { HUB_OTP_MIN_OPERATED } from '../src/lib/hub-health.js';
import { hubCardReading } from '../src/lib/hubs-index-live.js';
import { HUB_TZ, getStartOfHubDay } from '../src/lib/hubTz.js';
import { NOW_SEC, ORD_DAY_START, busyOrdBoard, cst, makeRow, ordBoard } from './fixtures/hub-board-board.js';

/** The page passes the dashboard's own minimum (src/pages/hubs/index.astro). */
const RULES = { minDeparted: HUB_OTP_MIN_OPERATED };

/**
 * The busy fixture board: 19 scheduled, 6 with a recorded departure (5 on time: 83%), 1 canceled, and its own stamp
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
/** The second line as the page prints it: the day's schedule, then the board's time. */
const second = (reading) => text([reading.detail, reading.age]);

describe('hubCardReading', () => {
  it('prints the on-time share and the cancellations, then the size of the day’s schedule with the board’s time', () => {
    const reading = read(payloadFor());
    expect(text(reading.headline)).toBe('83% on time · 1 canceled');
    expect(second(reading)).toBe('19 scheduled · as of 42m ago');
    expect(reading.tone).toBe('recent');
  });

  it('keeps each figure apart from its words, so the page can set the figures in the mono face', () => {
    const reading = read(payloadFor());
    expect(reading.headline).toEqual([
      [{ figure: '83%' }, ' on time'],
      [{ figure: '1' }, ' canceled'],
    ]);
    expect(reading.detail).toEqual([{ figure: '19' }, ' scheduled']);
    expect(reading.age).toEqual(['as of ', { figure: '42m' }, ' ago']);
  });

  // The card has its own copy of the hub page's rules. These hold the copy to the originals.
  describe('its own copy, held equal to the hub page’s', () => {
    it('prints the hub page’s own share, cancellations and schedule size, board after board', () => {
      const boards = [busyOrdBoard(), ordBoard()];
      const extra = busyOrdBoard();
      extra.flights.push(makeRow({ ident: 'UA130', sched: cst('12:10') }), makeRow({ ident: 'UA131', sched: cst('12:20') }));
      boards.push(extra);
      for (const board of boards) {
        const payload = payloadFor(board);
        const truth = hubBoardTruth(payload);
        const reading = read(payload, NOW_SEC, { minDeparted: 1 });
        expect(text(reading.headline)).toBe(`${truth.otp}% on time · ${truth.canceled} canceled`);
        expect(line(reading.detail)).toBe(`${truth.scheduled} scheduled`);
      }
      // A share that is not a number is no share, on both pages; a number sent as text is one.
      for (const [otp, printed] of [['x', null], [undefined, null], ['83', 83], [0, 0]]) {
        const payload = { ...payloadFor(), totals: { ...payloadFor().totals, otp } };
        expect(hubBoardTruth(payload).otp, String(otp)).toBe(printed);
        expect(text(read(payload).headline), String(otp)).toBe(printed === null ? '1 canceled' : `${printed}% on time · 1 canceled`);
      }
      // And it prints exactly when the hub page has totals to print.
      const noTotals = [
        { ...payloadFor(), totals: null },
        { ...payloadFor(), totals: { ...payloadFor().totals, scheduled: 0 } },
        { ...payloadFor(), totals: { ...payloadFor().totals, scheduled: 'x' } },
      ];
      for (const payload of noTotals) {
        expect(hubBoardTruth(payload)).toBeNull();
        expect(read(payload)).toBeNull();
      }
    });

    // The three cases above are the ones the hub page refuses today. This grid holds the two
    // pages together whatever it refuses tomorrow: for every mix of totals a board could carry
    // (and some it could not), a card prints exactly when the hub page has totals to print, and
    // then the hub page's own share, cancellations and schedule size.
    it('prints exactly when the hub page has totals, over a grid of totals', () => {
      const counts = [undefined, null, 0, 1, 5, 12, '7', 'x', -3, Number.NaN];
      const shares = [null, undefined, 0, 83, '90', 'x'];
      const base = payloadFor();
      let printed = 0;
      let blank = 0;
      for (const scheduled of counts) {
        for (const departed of counts) {
          for (const canceled of counts) {
            for (const otp of shares) {
              const payload = { ...base, totals: { ...base.totals, scheduled, departed, canceled, otp } };
              const label = JSON.stringify({ scheduled: String(scheduled), departed: String(departed), canceled: String(canceled), otp: String(otp) });
              const truth = hubBoardTruth(payload);
              const reading = read(payload, NOW_SEC, { minDeparted: 1 });
              expect(reading === null, label).toBe(truth === null);
              if (!truth) {
                blank += 1;
                continue;
              }
              printed += 1;
              const share = truth.otp === null ? '' : `${truth.otp}% on time · `;
              expect(text(reading.headline), label).toBe(`${share}${truth.canceled} canceled`);
              expect(line(reading.detail), label).toBe(`${truth.scheduled} scheduled`);
            }
          }
        }
      }
      expect(printed + blank).toBe(counts.length ** 3 * shares.length);
      expect(printed).toBeGreaterThan(1000);
      expect(blank).toBeGreaterThan(1000);
    });

    it('says the board’s age in the site’s own words, second by second up to the six-hour line', () => {
      const payload = payloadFor();
      const at = payload.generatedAt;
      const edges = [0, 1, 89, 90, 91, 3599, 3600, 3601, 5399, 5400, 5401, 19799, 19800, 21599];
      // Every second from 0 to 21,599, then the edges once more by name.
      const everySecond = Array.from({ length: 21600 }, (_, i) => i);
      expect(everySecond.at(-1)).toBe(21599);
      for (const ageSec of [...everySecond, ...edges]) {
        const reading = read(payload, at + ageSec);
        const words = formatDataAge(ageSec);
        expect(line(reading.age), `${ageSec}s`).toBe(words === 'just now' ? 'as of just now' : `as of ${words} ago`);
        expect(reading.tone, `${ageSec}s`).toBe(dataAgeSeverity(ageSec));
        // The hub page's stamp says the same of the same board at the same moment.
        expect(hubBoardStamp(payload, at + ageSec)).toMatchObject({ age: words, severity: reading.tone });
      }
      // From the dashboard's "stale" line on, a card prints nothing.
      for (const ageSec of [21600, 21601, 30000, 90000]) {
        expect(dataAgeSeverity(ageSec)).toBe('stale');
        expect(read(payload, at + ageSec), `${ageSec}s`).toBeNull();
      }
      // A board stamped in the future (a clock a little off) is "just now", as on the hub page.
      expect(line(read(payload, at - 120).age)).toBe('as of just now');
      expect(hubBoardStamp(payload, at - 120).age).toBe('just now');
    });

    // The endpoint dates a board with getStartOfHubDay (api/hub-board.ts); the card reads the day
    // from the answer's own time zone. Every ten minutes across both clock changes of 2026, for
    // all nine hubs, a board from three hours earlier and one dated three hours later: the card
    // prints exactly when that board's day is still the hub's day.
    it('ends a board’s day at the hub’s own midnight, across both clock changes, for all nine hubs', () => {
      const windows = [
        [Date.parse('2026-03-06T00:00:00Z') / 1000, Date.parse('2026-03-11T00:00:00Z') / 1000],
        [Date.parse('2026-10-30T00:00:00Z') / 1000, Date.parse('2026-11-04T00:00:00Z') / 1000],
      ];
      const base = payloadFor();
      let compared = 0;
      let printed = 0;
      for (const hub of Object.keys(HUB_TZ)) {
        for (const [from, to] of windows) {
          for (let t = from; t < to; t += 600) {
            const today = getStartOfHubDay(hub, 0, new Date(t * 1000));
            for (const other of [t - 3 * 3600, t + 3 * 3600]) {
              const dayStart = getStartOfHubDay(hub, 0, new Date(other * 1000));
              const reading = read({ ...base, hub, timeZone: HUB_TZ[hub], dayStart, generatedAt: t - 600 }, t);
              expect(reading !== null, `${hub} at ${new Date(t * 1000).toISOString()}, board day ${dayStart}`).toBe(dayStart === today);
              compared += 1;
              if (reading) printed += 1;
            }
          }
        }
      }
      expect(Object.keys(HUB_TZ)).toHaveLength(9);
      expect(compared).toBe(9 * 2 * 720 * 2);
      // Both answers occur: most instants are more than three hours from a midnight.
      expect(printed).toBeGreaterThan(compared / 2);
      expect(printed).toBeLessThan(compared);
    });
  });

  // A card prints no "departed" count. The board's count is of RECORDED departure times, and some
  // boards never carry one: Guam's read "0 of 12 departed" at 11 in the morning with six flights
  // past their time. The hub page prints that count with its "presumed" caveat; a card has no room
  // for the caveat, so it prints the size of the schedule, which is true all day.
  it('prints no count of departures: a board with no recorded times would read "0 departed" all day', () => {
    const guam = {
      ...payloadFor(),
      hub: 'GUM',
      timeZone: 'Pacific/Guam',
      dayStart: getStartOfHubDay('GUM', 0, new Date(NOW_SEC * 1000)),
      totals: { scheduled: 12, departed: 0, onTime: 0, late: 0, otp: null, canceled: 0, upcoming: 6, presumed: 0 },
    };
    const reading = read(guam);
    expect(text(reading.headline)).toBe('0 canceled');
    expect(second(reading)).toBe('12 scheduled · as of 42m ago');
    expect(JSON.stringify(reading)).not.toMatch(/depart|presum|of 12/i);
  });

  it('reads the same whatever the board presumes has left, and never adds that to a figure', () => {
    const payload = payloadFor();
    const plain = read({ ...payload, totals: { ...payload.totals, presumed: 0 } });
    for (const presumed of [1, 7, 500, undefined, null]) {
      expect(read({ ...payload, totals: { ...payload.totals, presumed } }), String(presumed)).toEqual(plain);
    }
    expect(text(plain.headline)).toBe('83% on time · 1 canceled');
    expect(second(plain)).toBe('19 scheduled · as of 42m ago');
  });

  // This page sets nine hubs side by side. One departure is "100% on time", which would rank
  // Narita and Guam first every morning; the dashboard's hub chip waits for five, and so does a card.
  it('prints no share until the dashboard’s minimum number of departures have a recorded time', () => {
    expect(HUB_OTP_MIN_OPERATED).toBe(5);
    const three = read(payloadFor(ordBoard())); // 3 departed, 67% on the hub's own page
    expect(hubBoardTruth(payloadFor(ordBoard())).otp).toBe(67);
    expect(three.headline).toEqual([[{ figure: '1' }, ' canceled']]);
    expect(second(three)).toBe('16 scheduled · as of 42m ago');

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
      expect(second(reading)).toBe('19 scheduled · as of 42m ago');
    }
  });

  it('prints no share when the board carries none, however many departures have left', () => {
    const payload = payloadFor();
    const reading = read({ ...payload, totals: { ...payload.totals, otp: null } });
    expect(text(reading.headline)).toBe('1 canceled');
    expect(text(reading.headline)).not.toMatch(/%|null|NaN/);
  });

  // Before the first recorded departure there is no share to print. The card says nothing about
  // it rather than "0%" or a filler phrase.
  it('prints no on-time share before the first recorded departure, and never 0%', () => {
    const board = { ...ordBoard(), flights: [makeRow({ ident: 'UA1', sched: cst('15:30') })] };
    const reading = read(payloadFor(board));
    expect(reading.headline).toEqual([[{ figure: '0' }, ' canceled']]);
    expect(text(reading.headline)).not.toMatch(/%|on time|share/);
    expect(line(reading.detail)).toBe('1 scheduled');
  });

  // A share and a schedule size from a board that is only part loaded cannot be set beside another hub's.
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
    expect(second(read(big, big.generatedAt + 30))).toBe('999 scheduled · as of just now');
    expect(`Today: ${text(read(big, big.generatedAt + 30).headline)}`).toBe('Today: 100% on time · 99 canceled');
  });

  it('prints nothing for a board six hours old or older', () => {
    const payload = payloadFor();
    expect(read(payload, payload.generatedAt + 6 * 3600)).toBeNull();
    expect(read(payload, payload.generatedAt + 6 * 3600 - 1)).not.toBeNull();
  });

  it('prints nothing when the board’s age is unknown, exactly when the hub page has no stamp', () => {
    const { generatedAt: _dropped, ...unstamped } = payloadFor();
    for (const payload of [unstamped, ...[null, undefined, 0, -5, 'x', NaN].map((generatedAt) => ({ ...payloadFor(), generatedAt }))]) {
      expect(hubBoardStamp(payload, NOW_SEC), String(payload.generatedAt)).toBeNull();
      expect(read(payload), String(payload.generatedAt)).toBeNull();
    }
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

  it('prints nothing when the answer does not say which day its board is for, or by which clock', () => {
    expect(read({ ...payloadFor(), dayStart: null })).toBeNull();
    expect(read({ ...payloadFor(), dayStart: undefined })).toBeNull();
    expect(read({ ...payloadFor(), dayStart: 0 })).toBeNull();
    expect(read({ ...payloadFor(), timeZone: undefined })).toBeNull();
    // One second into the board's day is the same calendar date on any clock, the reader's own
    // included: without the hub's time zone the card still prints nothing.
    for (const timeZone of [undefined, null, 5]) {
      expect(read({ ...payloadFor(), timeZone, generatedAt: ORD_DAY_START - 600 }, ORD_DAY_START + 1), String(timeZone)).toBeNull();
    }
    expect(read({ ...payloadFor(), generatedAt: ORD_DAY_START - 600 }, ORD_DAY_START + 1)).not.toBeNull();
    expect(read({ ...payloadFor(), dayStart: NaN })).toBeNull();
    expect(read({ ...payloadFor(), dayStart: 'x' })).toBeNull();
    expect(read({ ...payloadFor(), timeZone: '' })).toBeNull();
    expect(read({ ...payloadFor(), timeZone: 'Not/AZone' })).toBeNull();
    // A board dated tomorrow is not today's either.
    expect(read({ ...payloadFor(), dayStart: ORD_DAY_START + 24 * 3600 })).toBeNull();
  });

  it('prints nothing for an answer that is not marked ok, whatever else it carries', () => {
    expect(read({ ...payloadFor(), status: 'empty' })).toBeNull();
    expect(read({ ...payloadFor(), status: undefined })).toBeNull();
  });
});
