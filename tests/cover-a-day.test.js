/**
 * "Cover a day" (Nov 2026): $17 covers a day. A payment covers the day it is
 * made (its US Central date) or, if that day is taken, the next open day after it, never a day
 * before it; leftovers pool across payments and carry across month ends. A payment pays for its
 * own days while it has a full $17 of its own; a day it cannot pay alone takes oldest money first.
 * These pin the allocation, the time-zone edges, refunds, and every sentence and button label the
 * strip, the About section and the menu can show.
 */

import { describe, expect, it } from 'vitest';

import {
  COVER_RULE_LINE,
  COVER_TIME_ZONE,
  DAILY_COST_CENTS,
  DAILY_COST_USD,
  CORE_LINE_FLYERS,
  STRIP_COVERED_HORIZON_DAYS,
  SUPPORT_SHEET_ABOUT_LABEL,
  SUPPORT_SHEET_TITLE,
  UNCONFIGURED_STATUS,
  addDays,
  allocateDays,
  calendarCells,
  compareArrival,
  aboutCoverLines,
  aboutLadder,
  amountDaysPhrase,
  amountLabel,
  coverButtonHref,
  coverButtonLabel,
  coverSentence,
  coverTarget,
  coverageRuns,
  coveredByLabel,
  daysInMonth,
  flightPageSupportCopy,
  monthBoundsUtc,
  monthFullyCovered,
  monthLine,
  netCents,
  parseSupportStatus,
  supportStatusFromRows,
  supportLadder,
  sheetDayLabels,
  supportSheetCopy,
  supportStripCopy,
  todayLine,
  zonedDate,
  zonedDateKey,
  zonedMidnightUtcMs,
} from '../src/lib/cover-a-day.js';
import { SUPPORT_AMOUNT_LINKS, supportAmountUrl, supportUrl } from '../src/lib/support-link.js';

let nextId = 1;
/** A stored payment row as sql/023 returns it. */
function pay(dollars, paidAt, extra = {}) {
  return {
    id: nextId++,
    amount_cents: Math.round(dollars * 100),
    currency: 'usd',
    paid_at: paidAt,
    refunded: false,
    amount_refunded_cents: 0,
    display_name: null,
    hidden: false,
    ...extra,
  };
}

/** A Central date at 9:00 CST (15:00Z) — November 2026 is after DST ends. */
const at = (day, month = 11) => `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T15:00:00Z`;
// Nov 10 2026, noon Central.
const NOV10 = Date.parse('2026-11-10T18:00:00Z');

const keys = (allocation) => [...allocation.covered.keys()].sort();
const by = (allocation, key) => allocation.covered.get(key);

describe('the unit', () => {
  it('is $17 a day, in US Central', () => {
    expect(DAILY_COST_CENTS).toBe(1700);
    expect(DAILY_COST_USD).toBe(17);
    expect(COVER_TIME_ZONE).toBe('America/Chicago');
    expect(COVER_RULE_LINE).toBe('Each $17 covers the day it is given, or the next open day after it. Smaller amounts add up toward a day.');
  });
});

describe('allocateDays — a payment covers the day it is made', () => {
  it('$17 today covers today', () => {
    const dana = pay(17, at(10), { display_name: 'Dana R.' });
    const a = allocateDays([dana]);
    expect(keys(a)).toEqual(['2026-11-10']);
    expect(by(a, '2026-11-10')).toEqual([dana]);
    expect(a.poolCents).toBe(0);
  });

  it('$50 today covers today and tomorrow, and pools the other $16', () => {
    const lee = pay(50, at(10));
    const a = allocateDays([lee]);
    expect(keys(a)).toEqual(['2026-11-10', '2026-11-11']);
    expect(a.poolCents).toBe(1600);
  });

  it('a later payment finishes a day with the pool: oldest money first, "2 supporters"', () => {
    const lee = pay(50, at(10), { display_name: 'Lee' });
    const sam = pay(5, at(12), { display_name: 'Sam' });
    const a = allocateDays([lee, sam]);
    expect(keys(a)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12']);
    expect(by(a, '2026-11-12')).toEqual([lee, sam]);
    expect(coveredByLabel(by(a, '2026-11-12'))).toBe('2 supporters');
    expect(a.poolCents).toBe(400);
  });

  it('small amounts pool, and the day they complete is the last payment\'s day — never an earlier one', () => {
    const rows = [pay(5, at(2)), pay(5, at(3)), pay(7, at(4))];
    expect(keys(allocateDays(rows.slice(0, 2)))).toEqual([]);
    const a = allocateDays(rows);
    expect(keys(a)).toEqual(['2026-11-04']);
    expect(by(a, '2026-11-04')).toHaveLength(3);
  });

  it('a payment on the 30th carries into the next month', () => {
    const ana = pay(40, at(30), { display_name: 'Ana' });
    const a = allocateDays([ana]);
    expect(keys(a)).toEqual(['2026-11-30', '2026-12-01']);
    expect(a.poolCents).toBe(600);
  });

  it('with today already covered, a new payment takes the next open day', () => {
    const dana = pay(17, '2026-11-10T15:00:00Z', { display_name: 'Dana R.' });
    const kim = pay(17, '2026-11-10T16:00:00Z', { display_name: 'Kim' });
    const a = allocateDays([dana, kim]);
    expect(by(a, '2026-11-10')).toEqual([dana]);
    expect(by(a, '2026-11-11')).toEqual([kim]);
  });

  it('skips covered days and fills the first open one after the payment\'s day', () => {
    const big = pay(17 * 3, at(10)); // 10, 11, 12
    const later = pay(17, at(11)); // 11 and 12 are taken → 13
    expect(keys(allocateDays([big, later]))).toEqual(['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13']);
  });

  it('never claims a past day: days before any payment, and gaps, stay open', () => {
    const a = allocateDays([pay(17, at(2)), pay(17, at(5))]);
    expect(keys(a)).toEqual(['2026-11-02', '2026-11-05']);
  });

  it('takes payments in paid-time order, whatever order the rows come in, with a stable tiebreak', () => {
    const first = pay(17, '2026-11-10T15:00:00Z', { display_name: 'First' });
    const second = pay(17, '2026-11-10T17:00:00Z', { display_name: 'Second' });
    const a = allocateDays([second, first]);
    expect(by(a, '2026-11-10')).toEqual([first]);
    expect(by(a, '2026-11-11')).toEqual([second]);

    const tieA = pay(17, at(20), { id: 7 });
    const tieB = pay(17, at(20), { id: 8 });
    const t = allocateDays([tieB, tieA]);
    expect(by(t, '2026-11-20')[0].id).toBe(7);
    expect(by(t, '2026-11-21')[0].id).toBe(8);
  });

  it('with no payments, covers nothing', () => {
    expect(keys(allocateDays([]))).toEqual([]);
    expect(allocateDays(undefined).poolCents).toBe(0);
  });

  it('counts in integer cents: three $5.67 payments make exactly one day', () => {
    const rows = [1, 2, 3].map((n) => pay(5.67, at(n)));
    expect(keys(allocateDays(rows))).toEqual(['2026-11-03']);
  });
});

describe('refunds are recomputed from what remains', () => {
  it('a fully refunded payment covers nothing, and the others are laid out without it', () => {
    const lee = pay(50, at(10), { display_name: 'Lee', refunded: true, amount_refunded_cents: 5000 });
    const sam = pay(5, at(12), { display_name: 'Sam' });
    expect(netCents(lee)).toBe(0);
    const a = allocateDays([lee, sam]);
    expect(keys(a)).toEqual([]);
    expect(a.poolCents).toBe(500);
  });

  it('a refund on an earlier payment can hand its day to the next payment that day', () => {
    const dana = pay(17, '2026-11-10T15:00:00Z', { refunded: true, amount_refunded_cents: 1700 });
    const kim = pay(17, '2026-11-10T16:00:00Z', { display_name: 'Kim' });
    const a = allocateDays([dana, kim]);
    expect(keys(a)).toEqual(['2026-11-10']);
    expect(by(a, '2026-11-10')).toEqual([kim]);
  });

  it('a partial refund takes its amount back out', () => {
    const row = pay(50, at(10), { amount_refunded_cents: 2000 });
    expect(netCents(row)).toBe(3000);
    const a = allocateDays([row]);
    expect(keys(a)).toEqual(['2026-11-10']);
    expect(a.poolCents).toBe(1300);
  });

  it('treats junk amounts as nothing rather than throwing', () => {
    expect(netCents({ amount_cents: 'lots' })).toBe(0);
    expect(netCents({ amount_cents: -500 })).toBe(0);
    expect(netCents({ amount_cents: 1000, amount_refunded_cents: 5000 })).toBe(0);
    expect(netCents(null)).toBe(0);
  });
});

describe('the Central calendar', () => {
  it('starts November 2026 at 05:00Z: DST ends on Nov 1, so its midnight is still CDT', () => {
    const { startMs, endMs } = monthBoundsUtc(2026, 11);
    expect(new Date(startMs).toISOString()).toBe('2026-11-01T05:00:00.000Z');
    expect(new Date(endMs).toISOString()).toBe('2026-12-01T06:00:00.000Z');
    expect(new Date(zonedMidnightUtcMs(2026, 3, 1)).toISOString()).toBe('2026-03-01T06:00:00.000Z');
    expect(new Date(zonedMidnightUtcMs(2026, 4, 1)).toISOString()).toBe('2026-04-01T05:00:00.000Z');
  });

  it('puts 04:59Z on Nov 1 on Oct 31 and 05:30Z on Nov 1', () => {
    expect(zonedDate(Date.parse('2026-11-01T04:59:00Z'))).toEqual({ year: 2026, month: 10, day: 31 });
    expect(zonedDateKey(Date.parse('2026-11-01T05:30:00Z'))).toBe('2026-11-01');
    expect(keys(allocateDays([pay(17, '2026-11-01T04:59:00Z')]))).toEqual(['2026-10-31']);
    expect(keys(allocateDays([pay(17, '2026-11-01T05:30:00Z')]))).toEqual(['2026-11-01']);
  });

  it('a 23:30 Central New Year\'s Eve payment covers Dec 31, then Jan 1', () => {
    expect(keys(allocateDays([pay(34, '2027-01-01T05:30:00Z')]))).toEqual(['2026-12-31', '2027-01-01']);
  });

  it('does calendar arithmetic across month and year ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(daysInMonth(2026, 11)).toBe(30);
    expect(daysInMonth(2026, 2)).toBe(28);
  });
});

describe('coveredByLabel', () => {
  it('names one supporter when the name passes the check', () => {
    expect(coveredByLabel([pay(17, 'x', { display_name: '  Dana   R. ' })])).toBe('Dana R.');
  });

  it('says "a supporter" for no name, a failing name, a hidden row, or names switched off', () => {
    expect(coveredByLabel([pay(17, 'x')])).toBe('a supporter');
    expect(coveredByLabel([pay(17, 'x', { display_name: 'visit dana.com' })])).toBe('a supporter');
    expect(coveredByLabel([pay(17, 'x', { display_name: 'Dana R.', hidden: true })])).toBe('a supporter');
    expect(coveredByLabel([pay(17, 'x', { display_name: 'Dana R.' })], { namesOn: false })).toBe('a supporter');
  });

  it('says "N supporters" for a pooled day, counting the same typed name once', () => {
    expect(coveredByLabel([pay(5, 'x'), pay(12, 'x')])).toBe('2 supporters');
    expect(coveredByLabel([pay(5, 'x', { display_name: 'Lee' }), pay(12, 'x', { display_name: 'lee ' })])).toBe('Lee');
    expect(coveredByLabel([pay(5, 'x', { display_name: 'Lee' }), pay(12, 'x', { display_name: 'Lee', hidden: true })])).toBe('a supporter');
  });
});

describe('supportStatusFromRows (the public body)', () => {
  it('with zero payments: nothing covered, today open and the next open day', () => {
    expect(supportStatusFromRows([], NOV10)).toEqual({
      configured: true,
      timeZone: 'America/Chicago',
      month: '2026-11',
      daysInMonth: 30,
      today: 10,
      daysCovered: 0,
      todayCovered: false,
      todayBy: null,
      nextOpenDate: '2026-11-10',
      days: [],
      dailyCostUsd: 17,
    });
  });

  it('says who covered today and every covered day this month, gaps and all', () => {
    const rows = [pay(17, at(2)), pay(34, at(10), { display_name: 'Dana R.' })];
    const body = supportStatusFromRows(rows, NOV10);
    expect(body).toMatchObject({ daysCovered: 3, todayCovered: true, todayBy: 'Dana R.', nextOpenDate: '2026-11-12' });
    expect(body.days).toEqual([
      { day: 2, by: 'a supporter' },
      { day: 10, by: 'Dana R.' },
      { day: 11, by: 'Dana R.' },
    ]);
  });

  it('shows days carried over from last month\'s money', () => {
    const body = supportStatusFromRows([pay(40, at(31, 10), { display_name: 'Ana' })], NOV10);
    expect(body.days).toEqual([{ day: 1, by: 'Ana' }]);
  });

  it('looks past the month end for the next open day', () => {
    const nov30 = Date.parse('2026-11-30T18:00:00Z');
    const body = supportStatusFromRows([pay(34, at(30))], nov30);
    expect(body).toMatchObject({ today: 30, todayCovered: true, nextOpenDate: '2026-12-02' });
  });

  it('carries no amounts and no dollar totals: only the daily cost', () => {
    const body = supportStatusFromRows([pay(50, at(10), { display_name: 'Dana R.' })], NOV10);
    expect(Object.keys(body).sort()).toEqual(
      ['configured', 'dailyCostUsd', 'days', 'daysCovered', 'daysInMonth', 'month', 'nextOpenDate', 'timeZone', 'today', 'todayBy', 'todayCovered'].sort(),
    );
    expect(JSON.stringify(body)).not.toMatch(/50|1600|amount|cents|pool/);
  });

  it('counts US dollars only, and ignores payments dated after now', () => {
    expect(supportStatusFromRows([pay(17, at(10), { currency: 'eur' })], NOV10).todayCovered).toBe(false);
    expect(supportStatusFromRows([pay(17, '2026-11-10T19:00:00Z')], NOV10).todayCovered).toBe(false);
    expect(supportStatusFromRows([pay(17, at(10), { currency: 'USD' })], NOV10).todayCovered).toBe(true);
  });

  it('applies the names switch to every label', () => {
    expect(supportStatusFromRows([pay(17, at(10), { display_name: 'Dana R.' })], NOV10, { namesOn: false }).todayBy).toBe('a supporter');
  });
});

const body = (rows, now = NOV10) => JSON.parse(JSON.stringify(supportStatusFromRows(rows, now)));
const status = (rows, now = NOV10) => parseSupportStatus(body(rows, now), now);

describe('parseSupportStatus (what the page will believe)', () => {
  it('round-trips a well-formed body for today', () => {
    expect(status([pay(17, at(2)), pay(34, at(10))])).toMatchObject({
      configured: true,
      year: 2026,
      month: 11,
      today: 10,
      daysCovered: 3,
      todayCovered: true,
      todayBy: 'a supporter',
      nextOpenDate: '2026-11-12',
    });
  });

  it('falls back to {configured:false} for anything it cannot vouch for', () => {
    const good = body([pay(17, at(2)), pay(17, at(10))]);
    for (const bad of [
      null,
      'nope',
      { configured: false },
      { ...good, month: 'Nov' },
      { ...good, daysInMonth: 31 },
      { ...good, daysCovered: 5 },
      { ...good, todayCovered: false, todayBy: null },
      { ...good, todayBy: 'Somebody Else' },
      { ...good, days: [...good.days].reverse() },
      { ...good, days: [{ day: 2, by: '' }, good.days[1]] },
      { ...good, nextOpenDate: '2026-11-10' },
      { ...good, nextOpenDate: '2026-11-09' },
      { ...good, nextOpenDate: '2026-11-13' },
      { ...good, nextOpenDate: 'soon' },
      { ...good, nextOpenDate: null },
    ]) {
      expect(parseSupportStatus(bad, NOV10)).toEqual(UNCONFIGURED_STATUS);
    }
  });

  it('drops a cached answer from yesterday (a CDN copy straddling Central midnight)', () => {
    const yesterday = body([], NOV10 - 24 * 3600_000);
    expect(parseSupportStatus(yesterday, NOV10)).toEqual(UNCONFIGURED_STATUS);
  });
});

describe('the sentences and the button', () => {
  it('todayLine: covered by a name, by a pool, nobody yet, or nothing to say', () => {
    expect(todayLine(status([pay(17, at(10), { display_name: 'Dana R.' })]))).toBe('Today is covered by Dana R.');
    expect(todayLine(status([pay(17, at(10), { display_name: 'Lee' })]))).toBe('Today is covered by Lee.');
    expect(todayLine(status([pay(10, at(9)), pay(7, at(10))]))).toBe('Today is covered by 2 supporters.');
    expect(todayLine(status([pay(5, at(10)), pay(5, at(10)), pay(7, at(10))]))).toBe('Today is covered by 3 supporters.');
    expect(todayLine(status([]))).toBe('No one has covered today yet.');
    expect(todayLine(UNCONFIGURED_STATUS)).toBeNull();
  });

  it('monthLine: an empty month is an opening, not a score; one day is singular; a full month says thank you', () => {
    expect(monthLine(status([]))).toBe('No one has covered a day in November yet. Be the first.');
    expect(monthLine(status([pay(17, at(2))]))).toBe('1 of 30 days in November is covered.');
    expect(monthLine(status([pay(17, at(2)), pay(34, at(10))]))).toBe('3 of 30 days in November are covered.');
    expect(monthLine(status([pay(17 * 30, at(1))]))).toBe('Every day in November is covered. Thank you.');
    expect(monthLine(status([], Date.parse('2026-10-15T18:00:00Z')))).toBe('No one has covered a day in October yet. Be the first.');
    expect(monthLine(status([pay(17, at(3, 12))], Date.parse('2026-12-05T18:00:00Z')))).toBe('1 of 31 days in December is covered.');
    expect(monthLine(UNCONFIGURED_STATUS)).toBeNull();
  });

  it('the button names the day $17 would cover right now, or says "Help cover a day"', () => {
    expect(coverButtonLabel(UNCONFIGURED_STATUS)).toBe('Help cover a day');
    expect(coverButtonLabel(null)).toBe('Help cover a day');
    expect(coverButtonLabel(status([]))).toBe('Cover today · $17');
    expect(coverButtonLabel(status([pay(17, at(10))]))).toBe('Cover tomorrow · $17');
    expect(coverButtonLabel(status([pay(34, at(10))]))).toBe('Cover Nov 12 · $17');
    expect(coverButtonLabel(status([pay(17 * 5, at(10))]))).toBe('Cover Nov 15 · $17');
    // Into next month and next year.
    expect(coverButtonLabel(status([pay(17 * 25, at(10))]))).toBe('Cover Dec 5 · $17');
    expect(coverButtonLabel(status([pay(17 * 3, at(30, 12))], Date.parse('2026-12-30T18:00:00Z')))).toBe('Cover Jan 2 · $17');
    // Nothing open within the search window: the old fallback, in the new words.
    expect(coverButtonLabel(status([pay(17 * 400, at(10))]))).toBe('Help cover a day');
  });

  it('the button goes to the $17 link when it names a day, otherwise to the any-amount link', () => {
    const day = new URL(coverButtonHref(status([]), 'about'));
    expect(day.origin + day.pathname).toBe(SUPPORT_AMOUNT_LINKS[17]);
    expect(day.searchParams.get('utm_content')).toBe('about');
    expect(day.searchParams.get('client_reference_id')).toBe('about');
    expect(coverButtonHref(status([]), 'about')).toBe(supportAmountUrl(17, 'about'));
    expect(coverButtonHref(status([pay(17 * 5, at(10))]), 'deep-use-prompt')).toBe(supportAmountUrl(17, 'deep-use-prompt'));
    expect(coverButtonHref(UNCONFIGURED_STATUS, 'about')).toBe(supportUrl('about'));
    expect(coverButtonHref(null, 'landed-toast')).toBe(supportUrl('landed-toast'));
    expect(coverButtonHref(status([pay(17 * 400, at(10))]), 'about')).toBe(supportUrl('about'));
    // No $17 link: a day button falls back to the any-amount link.
    expect(coverButtonHref(status([]), 'about', { links: { ...SUPPORT_AMOUNT_LINKS, 17: null } })).toBe(supportUrl('about'));
  });

  it('coverTarget and the menu sentence agree with the button', () => {
    expect(coverTarget(UNCONFIGURED_STATUS)).toBeNull();
    expect(coverTarget(status([]))).toEqual({ kind: 'today', date: '2026-11-10' });
    expect(coverSentence(status([]))).toBe('$17 covers today.');
    expect(coverSentence(status([pay(17, at(10))]))).toBe('$17 covers tomorrow.');
    expect(coverSentence(status([pay(17 * 6, at(10))]))).toBe('$17 covers the next open day, Nov 16.');
    expect(coverSentence(UNCONFIGURED_STATUS)).toBeNull();
  });

  it('strip, not configured: the core line and "Help cover a day", no coverage claim', () => {
    expect(supportStripCopy(UNCONFIGURED_STATUS)).toEqual({
      lead: null,
      text: 'The Blue Board is free because flyers cover it, one day at a time. $17 covers a full day.',
      short: 'Free because flyers cover it, a day at a time.',
      button: 'Help cover a day',
    });
  });

  it('strip, today not covered (even with earlier days covered): "Cover today"', () => {
    expect(supportStripCopy(status([pay(17, at(2))]))).toEqual({
      lead: null,
      text: 'The Blue Board is free because flyers cover it, one day at a time. No one has covered today yet.',
      short: 'No one has covered today yet.',
      button: 'Cover today · $17',
    });
  });

  it('strip, today covered and tomorrow open: a thank-you, then tomorrow', () => {
    expect(supportStripCopy(status([pay(17, at(10), { display_name: 'Dana R.' })]))).toEqual({
      lead: null,
      text: 'Today is covered, thanks to Dana R. Tomorrow is still open.',
      short: 'Today is covered. Tomorrow is still open.',
      button: 'Cover tomorrow · $17',
    });
  });

  it('strip, a pooled today: thanks the number of supporters', () => {
    const copy = supportStripCopy(status([pay(5, at(10)), pay(5, at(10)), pay(7, at(10))]));
    expect(copy.text).toBe('Today is covered, thanks to 3 supporters. Tomorrow is still open.');
  });

  it('strip, covered past tomorrow: never says "tomorrow", names the next open day', () => {
    expect(supportStripCopy(status([pay(17 * 5, at(10), { display_name: 'Dana R.' })]))).toEqual({
      lead: null,
      text: 'Today is covered, thanks to Dana R. The next open day is Nov 15.',
      short: 'Covered through Nov 14.',
      button: 'Cover Nov 15 · $17',
    });
    expect(supportStripCopy(status([pay(17 * 6, at(10))])).text).toBe('Today is covered, thanks to a supporter. The next open day is Nov 16.');
  });

  it(`strip stays down while today and the next ${STRIP_COVERED_HORIZON_DAYS} days are covered`, () => {
    expect(STRIP_COVERED_HORIZON_DAYS).toBe(14);
    // Today + 14 more days covered → the next open day is 15 days out → no strip.
    expect(supportStripCopy(status([pay(17 * 15, at(10))]))).toBeNull();
    // Today + 13 covered → the next open day is the 14th day out → still asks.
    expect(supportStripCopy(status([pay(17 * 14, at(10))])).text).toContain('The next open day is Nov 24.');
    // Nothing open within a year: no strip.
    expect(supportStripCopy(status([pay(17 * 400, at(10))]))).toBeNull();
  });

  it('crosses the month end in its words', () => {
    const nov30 = Date.parse('2026-11-30T18:00:00Z');
    expect(supportStripCopy(status([pay(34, at(30))], nov30), {}).short).toBe('Covered through Dec 1.');
    expect(supportStripCopy(status([pay(34, at(30))], nov30), {}).button).toBe('Cover Dec 2 · $17');
    expect(supportStripCopy(status([pay(17, at(30))], nov30), {}).button).toBe('Cover tomorrow · $17');
  });

  it('leads with the personal count only from five flights up', () => {
    const open = status([]);
    expect(supportStripCopy(open, { flightsThisMonth: 4 }).lead).toBeNull();
    expect(supportStripCopy(open, { flightsThisMonth: 23 }).lead).toBe("You've looked up 23 flights here this month.");
    expect(supportStripCopy(UNCONFIGURED_STATUS, { flightsThisMonth: 5 }).lead).toBe("You've looked up 5 flights here this month.");
  });

  it('flight page: words for every state', () => {
    const plain = { text: 'This page is free because flyers cover The Blue Board, one day at a time.', link: 'Help cover a day' };
    expect(flightPageSupportCopy(UNCONFIGURED_STATUS)).toEqual(plain);
    expect(flightPageSupportCopy(parseSupportStatus(null, NOV10))).toEqual(plain);
    expect(flightPageSupportCopy(null)).toEqual(plain);
    const open = { text: "No one has covered today yet. $17 pays for the day's flight data and servers.", link: 'Cover today · $17' };
    expect(flightPageSupportCopy(status([]))).toEqual(open);
    expect(flightPageSupportCopy(status([pay(17, at(2))]))).toEqual(open);
    expect(flightPageSupportCopy(status([pay(17, at(10), { display_name: 'Dana R.' })]))).toEqual({
      text: 'Today is covered, thanks to Dana R.',
      link: 'Cover tomorrow · $17',
    });
    expect(flightPageSupportCopy(status([pay(17 * 5, at(10), { display_name: 'Dana R.' })]))).toEqual({
      text: 'Today is covered, thanks to Dana R.',
      link: 'Cover Nov 15 · $17',
    });
    expect(flightPageSupportCopy(status([pay(17 * 400, at(10))]))).toEqual({
      text: 'Today is covered, thanks to a supporter.',
      link: 'Help cover a day',
    });
  });

  it('About: the month line alone takes the bold slot while no day this month is covered', () => {
    expect(aboutCoverLines(UNCONFIGURED_STATUS)).toEqual({ lead: null, follow: null });
    expect(aboutCoverLines(status([]))).toEqual({ lead: 'No one has covered a day in November yet. Be the first.', follow: null });
    expect(aboutCoverLines(status([pay(17, at(2))]))).toEqual({ lead: 'No one has covered today yet.', follow: '1 of 30 days in November is covered.' });
    expect(aboutCoverLines(status([pay(17, at(10), { display_name: 'Dana R.' })]))).toEqual({ lead: 'Today is covered by Dana R.', follow: '1 of 30 days in November is covered.' });
    expect(aboutCoverLines(status([pay(17 * 30, at(1))]))).toEqual({ lead: 'Today is covered by a supporter.', follow: 'Every day in November is covered. Thank you.' });
  });

  it('monthFullyCovered only when every day of the month is', () => {
    expect(monthFullyCovered(status([pay(17 * 30, at(1))], NOV10))).toBe(true);
    expect(monthFullyCovered(status([pay(17 * 29, at(2))], NOV10))).toBe(false);
  });
});

describe('the amount ladder', () => {
  it('words each amount from the daily cost', () => {
    expect(amountLabel(5)).toBe('$5');
    expect(amountLabel(10)).toBe('$10');
    expect(amountLabel(DAILY_COST_USD)).toBe('$17 · one day');
    expect(amountLabel(DAILY_COST_USD * 2)).toBe('$34 · two days');
    expect(amountLabel(100)).toBe('$100 · nearly six days');
    expect(amountLabel(50)).toBe('$50 · nearly three days');
    // Nowhere near a whole number of days: just the price.
    expect(amountLabel(40)).toBe('$40');
    expect(amountDaysPhrase(16)).toBe('');
  });

  it('lists every amount that has a link, smallest first, each with its own label, then "Other amount"', () => {
    const ladder = supportLadder('fleet-end', { other: 'fleet-end' });
    expect(ladder.amounts.map((a) => [a.text, a.placement])).toEqual([
      ['$5', 'fleet-end-5'],
      ['$10', 'fleet-end-10'],
      ['$17 · one day', 'fleet-end-17'],
      ['$100 · nearly six days', 'fleet-end-100'],
    ]);
    for (const step of ladder.amounts) {
      expect(step.href).toBe(supportAmountUrl(step.amount, step.placement));
      const url = new URL(step.href);
      expect(url.origin + url.pathname).toBe(SUPPORT_AMOUNT_LINKS[step.amount]);
      expect(url.searchParams.get('utm_content')).toBe(step.placement);
      expect(url.searchParams.get('client_reference_id')).toBe(step.placement);
    }
    expect(ladder.other).toEqual({ text: 'Other amount', placement: 'fleet-end', href: supportUrl('fleet-end') });
    expect(supportLadder('about').other.placement).toBe('about-other');
  });

  it('marks the day amount primary, and leaves out what it is told to', () => {
    const ladder = supportLadder('fleet-end', { other: 'fleet-end' });
    expect(ladder.amounts.filter((a) => a.primary).map((a) => a.amount)).toEqual([DAILY_COST_USD]);
    expect(supportLadder('about', { without: [17] }).amounts.map((a) => a.text)).toEqual(['$5', '$10', '$100 · nearly six days']);
  });

  it('About: drops the $17 under a button that names a day at $17, keeps all four under "Help cover a day"', () => {
    const texts = (s) => aboutLadder(s).amounts.map((a) => a.text);
    expect(texts(UNCONFIGURED_STATUS)).toEqual(['$5', '$10', '$17 · one day', '$100 · nearly six days']);
    expect(texts(status([pay(17 * 400, at(10))]))).toEqual(['$5', '$10', '$17 · one day', '$100 · nearly six days']);
    for (const s of [status([]), status([pay(17, at(10))]), status([pay(17 * 5, at(10))])]) {
      expect(texts(s)).toEqual(['$5', '$10', '$100 · nearly six days']);
    }
    expect(aboutLadder(status([])).other.placement).toBe('about-other');
    expect(aboutLadder(status([]), { links: { 5: null, 10: null, 17: 'https://buy.stripe.com/x', 100: null } })).toBeNull();
  });

  it('leaves out an amount with no link, and is null when none has one', () => {
    const some = supportLadder('about', { links: { 5: null, 10: null, 17: 'https://buy.stripe.com/test17', 100: '' } });
    expect(some.amounts.map((a) => a.text)).toEqual(['$17 · one day']);
    expect(supportLadder('about', { links: { 5: null, 10: null, 17: null, 100: null } })).toBeNull();
    expect(supportLadder('about', { links: {} })).toBeNull();
  });
});

describe('supportSheetCopy — the phone\'s "Cover a day" sheet (Nov 22 2026)', () => {
  const rows = (copy) => copy.ladder.amounts.map((a) => [a.text, a.placement, a.href, a.primary]);

  it('takes the About heading as its title and an About link only in the lib', () => {
    expect(SUPPORT_SHEET_TITLE).toBe('Cover a day');
    expect(SUPPORT_SHEET_ABOUT_LABEL).toBe("See this month's days in About");
  });

  it('status unknown: the core line, nothing claimed, the full ladder labelled by amount, no About link', () => {
    const copy = supportSheetCopy(UNCONFIGURED_STATUS, 'mobile-header');
    expect(copy.core).toBe(CORE_LINE_FLYERS);
    expect(copy.today).toBeNull();
    expect(copy.about).toBeNull();
    expect(copy.help).toBeNull();
    expect(rows(copy)).toEqual([
      ['$5', 'mobile-header-5', supportAmountUrl(5, 'mobile-header-5'), false],
      ['$10', 'mobile-header-10', supportAmountUrl(10, 'mobile-header-10'), false],
      ['$17 · one day', 'mobile-header-17', supportAmountUrl(17, 'mobile-header-17'), true],
      ['$100 · nearly six days', 'mobile-header-100', supportAmountUrl(100, 'mobile-header-100'), false],
    ]);
    expect(copy.ladder.other).toEqual({ text: 'Other amount', placement: 'mobile-header-other', href: supportUrl('mobile-header-other') });
    // Nothing for "loading": a null status reads as unknown.
    expect(supportSheetCopy(null, 'mobile-header')).toEqual(copy);
  });

  it('today open: the line of truth, and the $17 names today on the same fixed $17 link', () => {
    const copy = supportSheetCopy(status([pay(17, at(2))]), 'mobile-header');
    expect(copy.today).toBe('No one has covered today yet.');
    expect(copy.about).toBe(SUPPORT_SHEET_ABOUT_LABEL);
    expect(rows(copy)).toEqual([
      ['$5', 'mobile-header-5', supportAmountUrl(5, 'mobile-header-5'), false],
      ['$10', 'mobile-header-10', supportAmountUrl(10, 'mobile-header-10'), false],
      ['Cover today · $17', 'mobile-header-17', supportAmountUrl(17, 'mobile-header-17'), true],
      ['$100 · nearly six days', 'mobile-header-100', supportAmountUrl(100, 'mobile-header-100'), false],
    ]);
  });

  it('today covered: the thank-you and the next day $17 covers; and still shown when the strip would stay down', () => {
    const tomorrow = supportSheetCopy(status([pay(17, at(10), { display_name: 'Dana R.' })]), 'mobile-header');
    expect(tomorrow.today).toBe('Today is covered by Dana R.');
    expect(tomorrow.ladder.amounts.find((a) => a.amount === 17).text).toBe('Cover tomorrow · $17');
    // Today and the next 14 days covered: the strip says nothing, the sheet still offers every amount.
    const far = status([pay(17 * (STRIP_COVERED_HORIZON_DAYS + 1), at(10))]);
    expect(supportStripCopy(far)).toBeNull();
    const copy = supportSheetCopy(far, 'mobile-header');
    expect(copy.today).toBe('Today is covered by a supporter.');
    expect(copy.ladder.amounts.map((a) => a.text)).toEqual(['$5', '$10', 'Cover Nov 25 · $17', '$100 · nearly six days']);
  });

  it('never two $17 links, never the bare placement, and every label Stripe keeps', () => {
    for (const s of [UNCONFIGURED_STATUS, status([]), status([pay(17, at(10))]), status([pay(17 * 400, at(10))])]) {
      for (const placement of ['mobile-header', 'mobile-more']) {
        const copy = supportSheetCopy(s, placement);
        const labels = [...copy.ladder.amounts.map((a) => a.placement), copy.ladder.other.placement];
        expect(labels).not.toContain(placement);
        expect(new Set(labels).size).toBe(labels.length);
        expect(copy.ladder.amounts.filter((a) => a.href === supportAmountUrl(17, `${placement}-17`))).toHaveLength(1);
        for (const label of labels) expect(label).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
      }
    }
  });

  it('the More row\'s sheet is labelled mobile-more', () => {
    const copy = supportSheetCopy(status([]), 'mobile-more');
    expect([...copy.ladder.amounts.map((a) => a.placement), copy.ladder.other.placement]).toEqual([
      'mobile-more-5',
      'mobile-more-10',
      'mobile-more-17',
      'mobile-more-100',
      'mobile-more-other',
    ]);
  });

  it('with no fixed link at all: one "Help cover a day" on the any-amount link, labelled <placement>-other', () => {
    const links = { 5: null, 10: null, 17: null, 100: null };
    const copy = supportSheetCopy(status([]), 'mobile-header', { links });
    expect(copy.ladder).toBeNull();
    expect(copy.help).toEqual({ text: 'Help cover a day', placement: 'mobile-header-other', href: supportUrl('mobile-header-other') });
  });

  it('without the $17 link, no amount is relabelled with a day', () => {
    const links = { ...SUPPORT_AMOUNT_LINKS, 17: null };
    const copy = supportSheetCopy(status([]), 'mobile-header', { links });
    expect(copy.ladder.amounts.map((a) => a.text)).toEqual(['$5', '$10', '$100 · nearly six days']);
  });
});

// Dec 12 2026: the $17 in the "Cover a day" amounts is drawn as wide as its widest label from the
// first frame, so the status arriving (and relabelling it) widens nothing and moves nothing.
describe('the "Cover a day" $17 holds the width of every label it can carry', () => {
  it('sheetDayLabels: the plain $17 label and the day button\'s words for today and tomorrow, from the functions that make them', () => {
    expect(sheetDayLabels()).toEqual([amountLabel(DAILY_COST_USD), coverButtonLabel(status([])), coverButtonLabel(status([pay(17, at(10))]))]);
    expect(sheetDayLabels()).toEqual(['$17 · one day', 'Cover today · $17', 'Cover tomorrow · $17']);
  });

  it('no date label is longer than "Cover tomorrow · $17", the longest it holds', () => {
    // Characters stand in for width here; in the site's font (Geist, 14 px, medium) the widest of the
    // 372 month-and-day labels, "Cover May 20 · $17", measured 122.9 px against tomorrow's 137.0 px.
    const longest = sheetDayLabels()[2];
    let dates = 0;
    for (let k = 2; k <= 366; k += 1) {
      const label = coverButtonLabel(status([pay(17 * k, at(10))]));
      expect(label).toMatch(/^Cover [A-Z][a-z]{2} \d{1,2} · \$17$/);
      expect(label.length).toBeLessThan(longest.length);
      dates += 1;
    }
    expect(dates).toBe(365);
  });

  it('the $17 step carries those labels in every state, whatever it shows; no other step carries any', () => {
    const states = [UNCONFIGURED_STATUS, null, status([]), status([pay(17, at(10))]), status([pay(17 * 5, at(10))]), status([pay(17 * 400, at(10))])];
    for (const s of states) {
      for (const placement of ['mobile-header', 'mobile-more', 'desktop-header']) {
        const { amounts } = supportSheetCopy(s, placement).ladder;
        expect(amounts.find((a) => a.amount === DAILY_COST_USD).reserve).toEqual(sheetDayLabels());
        expect(amounts.filter((a) => a.amount !== DAILY_COST_USD).map((a) => a.reserve)).toEqual([undefined, undefined, undefined]);
      }
    }
  });
});

describe('calendarCells and coverageRuns', () => {
  it('lays November 2026 out from Sunday the 1st, marking covered days (with gaps) and today', () => {
    const cal = calendarCells(status([pay(17, at(2)), pay(34, at(10), { display_name: 'Dana R.' })]));
    expect(cal.leadingBlanks).toBe(0);
    expect(cal.cells).toHaveLength(30);
    expect(cal.cells[0]).toMatchObject({ day: 1, covered: false, label: 'November 1: open' });
    expect(cal.cells[1]).toMatchObject({ day: 2, covered: true, by: 'a supporter' });
    expect(cal.cells[9]).toMatchObject({ day: 10, covered: true, today: true, label: 'November 10, today: covered by Dana R.' });
    expect(cal.cells[11]).toMatchObject({ day: 12, covered: false });
    expect(calendarCells(UNCONFIGURED_STATUS)).toBeNull();
  });

  it('offsets a month that starts mid-week', () => {
    expect(calendarCells(status([], Date.parse('2026-10-15T18:00:00Z'))).leadingBlanks).toBe(4); // Thu Oct 1 2026
  });

  it('folds consecutive days under one shown name, never across a gap, anonymous or pooled days', () => {
    const rows = [pay(17, at(2), { display_name: 'Dana R.' }), pay(34, at(4), { display_name: 'Dana R.' }), pay(17, at(8)), pay(17, at(9))];
    expect(coverageRuns(status(rows)).map((r) => [r.text, r.by])).toEqual([
      ['Nov 2', 'Dana R.'],
      ['Nov 4–5', 'Dana R.'],
      ['Nov 8', 'a supporter'],
      ['Nov 9', 'a supporter'],
    ]);
  });
});

describe("a payment's own money pays for its own day first (Dec 2026)", () => {
  // Until Dec 2026 every day was paid oldest money first, so once a gift that is not a multiple of
  // $17 left money over, the next named $17 was paid partly with it and read "2 supporters".
  const NOV12 = Date.parse('2026-11-12T18:00:00Z');
  const entries = (allocation) => keys(allocation).map((key) => [key, by(allocation, key)]);

  it('a named $17 after an unnamed $10 reads by its own name, and the $10 waits in the pool', () => {
    const ten = pay(10, at(1));
    const dana = pay(17, at(12), { display_name: 'Dana R.' });
    const a = allocateDays([ten, dana]);
    expect(entries(a)).toEqual([['2026-11-12', [dana]]]);
    expect(a.poolCents).toBe(1000);
    const s = status([ten, dana], NOV12);
    expect(s.days).toEqual([{ day: 12, by: 'Dana R.' }]);
    expect(todayLine(s)).toBe('Today is covered by Dana R.');
    expect(coverButtonLabel(s)).toBe('Cover tomorrow · $17');
  });

  it('two named $17 gifts the same day after a leftover each read by their own name: today, then the next open day', () => {
    const ten = pay(10, at(1));
    const dana = pay(17, '2026-11-12T15:00:00Z', { display_name: 'Dana R.' });
    const kim = pay(17, '2026-11-12T16:00:00Z', { display_name: 'Kim' });
    const a = allocateDays([ten, dana, kim]);
    expect(entries(a)).toEqual([
      ['2026-11-12', [dana]],
      ['2026-11-13', [kim]],
    ]);
    expect(status([ten, dana, kim], NOV12).days).toEqual([
      { day: 12, by: 'Dana R.' },
      { day: 13, by: 'Kim' },
    ]);
  });

  it('leftovers still add up: two $10 gifts make a day for "2 supporters", oldest money first', () => {
    const first = pay(10, at(1));
    const second = pay(10, at(3));
    const a = allocateDays([first, second]);
    expect(entries(a)).toEqual([['2026-11-03', [first, second]]]);
    expect(coveredByLabel(by(a, '2026-11-03'))).toBe('2 supporters');
    expect(a.poolCents).toBe(300);
  });

  it('a day that needs leftovers lists only the people whose money paid for it', () => {
    const first = pay(10, at(1));
    const dana = pay(17, at(2), { display_name: 'Dana R.' });
    const last = pay(10, at(3));
    const a = allocateDays([first, dana, last]);
    expect(entries(a)).toEqual([
      ['2026-11-02', [dana]],
      ['2026-11-03', [first, last]],
    ]);
    expect(a.poolCents).toBe(300);
  });

  it('a $51 gift after a leftover covers three days in a row under its name', () => {
    const ten = pay(10, at(1));
    const ana = pay(51, at(5), { display_name: 'Ana' });
    const a = allocateDays([ten, ana]);
    expect(entries(a)).toEqual([
      ['2026-11-05', [ana]],
      ['2026-11-06', [ana]],
      ['2026-11-07', [ana]],
    ]);
    expect(a.poolCents).toBe(1000);
    expect(coverageRuns(status([ten, ana])).map((r) => [r.text, r.by])).toEqual([['Nov 5–7', 'Ana']]);
  });

  it('a $30 gift after a leftover: its own day, then a day it shares with the leftover', () => {
    const ten = pay(10, at(1));
    const lee = pay(30, at(5), { display_name: 'Lee' });
    const a = allocateDays([ten, lee]);
    expect(entries(a)).toEqual([
      ['2026-11-05', [lee]],
      ['2026-11-06', [ten, lee]],
    ]);
    expect(a.poolCents).toBe(600);
  });

  it('a history of exact $17 multiples is laid out as before: same days, same names', () => {
    const dana = pay(17, at(2), { display_name: 'Dana R.' });
    const kim = pay(34, '2026-11-02T18:00:00Z', { display_name: 'Kim' });
    const lee = pay(17, at(3), { display_name: 'Lee' });
    const a = allocateDays([lee, kim, dana]);
    expect(entries(a)).toEqual([
      ['2026-11-02', [dana]],
      ['2026-11-03', [kim]],
      ['2026-11-04', [kim]],
      ['2026-11-05', [lee]],
    ]);
    expect(a.poolCents).toBe(0);
    expect(status([dana, kim, lee]).days.map((d) => d.by)).toEqual(['Dana R.', 'Kim', 'Kim', 'Lee']);
  });

  it('a partly refunded gift counts what remains: its leftover waits, then still helps cover a day', () => {
    const part = pay(30, at(1), { amount_refunded_cents: 2000 });
    const dana = pay(17, at(5), { display_name: 'Dana R.' });
    const seven = pay(7, at(6));
    const a = allocateDays([part, dana, seven]);
    expect(entries(a)).toEqual([
      ['2026-11-05', [dana]],
      ['2026-11-06', [part, seven]],
    ]);
    expect(status([part, dana, seven]).days).toEqual([
      { day: 5, by: 'Dana R.' },
      { day: 6, by: '2 supporters' },
    ]);
  });

  it('a fully refunded gift leaves nothing over', () => {
    const gone = pay(10, at(1), { refunded: true, amount_refunded_cents: 1000 });
    const kim = pay(17, at(5), { display_name: 'Kim' });
    const a = allocateDays([gone, kim]);
    expect(entries(a)).toEqual([['2026-11-05', [kim]]]);
    expect(a.poolCents).toBe(0);
  });

  it('a hidden name after a leftover reads "a supporter", and a hidden leftover does not touch the next name', () => {
    expect(status([pay(10, at(1)), pay(17, at(5), { display_name: 'Lee', hidden: true })]).days).toEqual([{ day: 5, by: 'a supporter' }]);
    expect(status([pay(10, at(1), { display_name: 'Lee', hidden: true }), pay(17, at(5), { display_name: 'Dana R.' })]).days).toEqual([
      { day: 5, by: 'Dana R.' },
    ]);
  });

  it('money in other currencies still counts for nothing', () => {
    const rows = [pay(10, at(1), { currency: 'eur' }), pay(17, at(5), { display_name: 'Dana R.' }), pay(7, at(6))];
    expect(status(rows).days).toEqual([{ day: 5, by: 'Dana R.' }]);
  });
});

describe('whose money pays a day never changes which days are covered (generated histories)', () => {
  /** A small seeded generator (mulberry32), so every run sees the same histories. */
  function seeded(seed) {
    let t = seed >>> 0;
    return () => {
      t = (t + 0x6d2b79f5) >>> 0;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * The days the rule covers, from the amounts alone: the calendar half of allocateDays (a running
   * total, and the first open day on or after each payment's date), with the payment whose arrival
   * covered each day. Whose money pays a day is no part of it.
   */
  function referenceDays(rows) {
    const covered = new Map();
    let available = 0;
    for (const row of rows.filter((r) => netCents(r) > 0).sort(compareArrival)) {
      available += netCents(row);
      let cursor = zonedDateKey(Date.parse(row.paid_at));
      while (available >= DAILY_COST_CENTS) {
        while (covered.has(cursor)) cursor = addDays(cursor, 1);
        covered.set(cursor, row);
        available -= DAILY_COST_CENTS;
        cursor = addDays(cursor, 1);
      }
    }
    return { covered, poolCents: available };
  }

  const MIXED_DOLLARS = [3, 5, 5.67, 10, 12.34, 17, 20, 25, 30, 34, 50, 51, 85, 100];
  const NAMES = ['Dana R.', 'Kim', 'Lee', 'Ana', null];
  const two = (n) => String(n).padStart(2, '0');

  function history(random, multiplesOnly) {
    const pick = (list) => list[Math.floor(random() * list.length)];
    const rows = [];
    const count = 1 + Math.floor(random() * 12);
    for (let i = 0; i < count; i += 1) {
      const dollars = multiplesOnly ? 17 * (1 + Math.floor(random() * 4)) : pick(MIXED_DOLLARS);
      // 12:00Z-21:59Z is the same Central date in November.
      const paidAt = `2026-11-${two(1 + Math.floor(random() * 20))}T${two(12 + Math.floor(random() * 10))}:${two(Math.floor(random() * 60))}:00Z`;
      const extra = { display_name: pick(NAMES), hidden: random() < 0.1 };
      const roll = random();
      if (roll < 0.1) Object.assign(extra, { refunded: true, amount_refunded_cents: Math.round(dollars * 100) });
      else if (roll < 0.2 && !multiplesOnly) extra.amount_refunded_cents = Math.floor(random() * dollars * 100);
      rows.push(pay(dollars, paidAt, extra));
    }
    return rows;
  }

  const random = seeded(20261212);
  const histories = Array.from({ length: 48 }, (_, i) => ({ i, multiplesOnly: i % 3 === 0, rows: history(random, i % 3 === 0) }));

  it('covers the same days, the same number of them and leaves the same pool as the amounts alone allow', () => {
    for (const { i, rows } of histories) {
      const a = allocateDays(rows);
      const ref = referenceDays(rows);
      const total = rows.reduce((sum, row) => sum + netCents(row), 0);
      expect(keys(a), `history ${i}`).toEqual([...ref.covered.keys()].sort());
      expect(a.covered.size, `history ${i}`).toBe(Math.floor(total / DAILY_COST_CENTS));
      expect(a.poolCents, `history ${i}`).toBe(ref.poolCents);
    }
  });

  it('gives every payment a day of its own for each full $17 it holds', () => {
    for (const { i, rows } of histories) {
      const days = [...allocateDays(rows).covered.values()];
      for (const row of rows) {
        const alone = days.filter((paidBy) => paidBy.length === 1 && paidBy[0] === row).length;
        expect(alone, `history ${i}, payment ${row.id}`).toBe(Math.floor(netCents(row) / DAILY_COST_CENTS));
      }
    }
  });

  it('with only exact multiples of $17, every day is paid by the payment that covered it, as before', () => {
    for (const { i, rows, multiplesOnly } of histories) {
      if (!multiplesOnly) continue;
      const a = allocateDays(rows);
      for (const [day, row] of referenceDays(rows).covered) expect(a.covered.get(day), `history ${i}, ${day}`).toEqual([row]);
    }
  });
});
