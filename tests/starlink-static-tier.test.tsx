/**
 * Which roster answers are the older saved file (`starlinkRosterIsSavedCopy`), and the note the
 * tab shows for one. The note is a label only; the sequences that prove it switches nothing off
 * (requests, board, map toggle, hero shortcut) are in tests/starlink-saved-roster-sequences.test.tsx.
 */

import { describe, expect, it } from 'vitest';

import { STARLINK_SAVED_ROSTER_NOTE, starlinkRosterIsSavedCopy } from '../src/lib/starlink-roster.js';

describe('starlinkRosterIsSavedCopy', () => {
  it("only the endpoint's 'static' answer, the committed file, is the saved copy", () => {
    expect(starlinkRosterIsSavedCopy('static')).toBe(true);
    for (const tier of ['cron', 'memory', 'supabase', 'upstream', 'memory-stale', 'supabase-stale', '', null, undefined]) {
      expect(starlinkRosterIsSavedCopy(tier)).toBe(false);
    }
  });
});

describe('STARLINK_SAVED_ROSTER_NOTE', () => {
  it('says the roster is an older saved copy that may be out of date, and gives no date', () => {
    expect(STARLINK_SAVED_ROSTER_NOTE).toBe('Showing an older saved copy of the Starlink roster, which may be out of date.');
    expect(STARLINK_SAVED_ROSTER_NOTE).not.toMatch(/\d/);
  });
});
