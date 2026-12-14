// Which watched flights background alerts follow (Dec 2026).
//
// The browser keeps up to 20 watched flights (MAX_WATCHED); the server follows at most 10
// (api/push-subscribe.ts MAX_WATCHES). The tab posts its whole list, newest first, on every add and
// remove; the server keeps, in that order, the first 10 numbers it accepts (normalizeFlight: UAL929
// and UA0929 are UA929, and a number that cannot exist such as UA526H or a callsign is dropped),
// skipping a number it already holds. src/lib/watch-push-coverage.js mirrors that, so the watch
// panel can name the flights the server does not follow; the second half of this file posts the
// same lists through the real handler and checks the two agree. Nothing here changes what is posted.

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const network = await vi.hoisted(async () => import('./helpers/no-network.js'));

vi.mock('../api/_supabase.js', () => ({ getSupabase: vi.fn() }));
vi.mock('../api/_web-push.js', () => ({
  isPushConfigured: vi.fn(() => true),
  ensureVapidConfigured: vi.fn(() => true),
  getVapidPublicKey: vi.fn(() => 'BPublicKey'),
  sendPush: vi.fn(),
}));

import subscribe from '../api/push-subscribe.js';
import { getSupabase } from '../api/_supabase.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { MAX_WATCHED } from '../src/lib/watch-utils.js';
import { PUSH_MAX_WATCHES, backgroundAlertCoverage, backgroundAlertsLimitText } from '../src/lib/watch-push-coverage.js';
import { BROWSER_SUB, fakeTable, makeRes, subscribeRequest } from './helpers/alerts-harness.js';

/** A watch list as the tab stores it, newest first: UA101 is the newest. */
const list = (n) => Array.from({ length: n }, (_, i) => ({ flight: `UA${101 + i}`, route: '', status: '', ts: 1 }));
const flights = (entries) => entries.map((e) => e.flight);

describe('backgroundAlertCoverage: what the server follows of the tab\'s list', () => {
  it('the limits: 20 in the browser, 10 on the server', () => {
    expect(MAX_WATCHED).toBe(20);
    expect(PUSH_MAX_WATCHES).toBe(10);
  });

  it('10 flights: all followed', () => {
    const c = backgroundAlertCoverage(list(10));
    expect(c.followed).toEqual(flights(list(10)));
    expect(c.notCovered).toEqual([]);
  });

  it('11 flights: the oldest is not followed', () => {
    const c = backgroundAlertCoverage(list(11));
    expect(c.followed).toEqual(flights(list(10)));
    expect(c.notCovered).toEqual(['UA111']);
  });

  it('20 flights: the ten oldest are not followed', () => {
    const c = backgroundAlertCoverage(list(20));
    expect(c.followed).toEqual(flights(list(10)));
    expect(c.notCovered).toEqual(flights(list(20).slice(10)));
  });

  it('a number the server refuses takes no slot and is not followed; one it already holds is', () => {
    const mixed = [
      { flight: 'UA526H' },
      ...list(4),
      { flight: 'UA0102' }, // UA102 again
      { flight: 'SKW5415' },
      ...list(12).slice(4),
    ];
    const c = backgroundAlertCoverage(mixed);
    expect(c.followed).toEqual(flights(list(10)));
    expect(c.notCovered).toEqual(['UA526H', 'SKW5415', 'UA111', 'UA112']);
  });
});

describe('backgroundAlertsLimitText: one sentence, only when the list is longer than the server\'s limit', () => {
  it('10 flights: nothing to say', () => {
    expect(backgroundAlertsLimitText(list(10))).toBe('');
    expect(backgroundAlertsLimitText([])).toBe('');
    expect(backgroundAlertsLimitText(null)).toBe('');
  });

  it('11 flights: names the one not covered', () => {
    expect(backgroundAlertsLimitText(list(11))).toBe('Background alerts follow 10 flights. Not covered: UA111 (followed while this tab is open).');
  });

  it('20 flights: names exactly the ten not covered, oldest last', () => {
    expect(backgroundAlertsLimitText(list(20))).toBe(
      'Background alerts follow 10 flights. Not covered: UA111, UA112, UA113, UA114, UA115, UA116, UA117, UA118, UA119, UA120 (followed while this tab is open).',
    );
  });

  it('11 entries that are 10 flights (one listed twice): every one is followed, nothing to say', () => {
    expect(backgroundAlertsLimitText([...list(10), { flight: 'UA0105' }])).toBe('');
  });

  it('the count is the server\'s: refused numbers are named and not counted', () => {
    const refused = [{ flight: 'UA526H' }, { flight: 'SKW5415' }, ...list(9)];
    expect(backgroundAlertsLimitText(refused)).toBe('Background alerts follow 9 flights. Not covered: UA526H, SKW5415 (followed while this tab is open).');
  });
});

// ── The same lists through the real POST /api/push-subscribe ──

let db;
beforeEach(() => {
  __resetRateLimitersForTests();
  db = fakeTable();
  getSupabase.mockReturnValue(db.client);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test.supabase.co';
});
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  expect(network.refusedAttempts).toEqual([]);
});
afterAll(() => network.restoreNetwork());

/** Post the tab's list exactly as watch.tsx does ({flight} per entry, in order); the flights stored. */
async function stored(entries) {
  const res = makeRes();
  await subscribe(subscribeRequest(entries.map((e) => ({ flight: e.flight }))), res);
  expect(res._status).toBe(200);
  return (db.rows.get(BROWSER_SUB.endpoint)?.watches ?? []).map((w) => w.flight);
}

describe('the server follows exactly what backgroundAlertCoverage says', () => {
  const cases = {
    '10 flights': list(10),
    '11 flights': list(11),
    '20 flights': list(20),
    'refused and repeated numbers': [{ flight: 'UA526H' }, ...list(4), { flight: 'UA0102' }, { flight: 'UAL103' }, { flight: 'SKW5415' }, { flight: '929' }, ...list(12).slice(4)],
  };
  for (const [name, entries] of Object.entries(cases)) {
    it(name, async () => {
      expect(await stored(entries)).toEqual(backgroundAlertCoverage(entries).followed);
    });
  }
});
