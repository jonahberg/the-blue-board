// The owed request to delete a visitor's alert record (src/lib/push-delete.js): what the browser
// keeps while the server has not confirmed it, and when the retries end.
import { describe, expect, it } from 'vitest';

import { OWED_DELETE_MAX_MS, deleteSettled, owedDelete, owedDeleteOver, readOwedDelete } from '../src/lib/push-delete.js';

const DAY = 24 * 3600e3;
const NOW = Date.parse('2026-12-12T20:00:00.000Z');
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';

describe('the owed delete', () => {
  it('keeps the record\'s address and when the first request went, and reads them back', () => {
    expect(readOwedDelete(owedDelete(ENDPOINT, NOW))).toEqual({ endpoint: ENDPOINT, since: NOW });
  });

  it('anything unreadable is no owed delete', () => {
    for (const raw of [null, '', 'x', '{}', JSON.stringify({ endpoint: 'http://a.example', since: NOW }), JSON.stringify({ endpoint: ENDPOINT }), JSON.stringify({ endpoint: ENDPOINT, since: 'x' })]) {
      expect(readOwedDelete(raw), String(raw)).toBeNull();
    }
  });

  it('the retries end 30 days after the first request', () => {
    expect(OWED_DELETE_MAX_MS).toBe(30 * DAY);
    const owed = { endpoint: ENDPOINT, since: NOW };
    expect(owedDeleteOver(owed, NOW + 30 * DAY - 1)).toBe(false);
    expect(owedDeleteOver(owed, NOW + 30 * DAY)).toBe(true);
  });

  it('a first request stamped more than a day ahead of the clock (the clock was wrong) counts as over', () => {
    expect(owedDeleteOver({ endpoint: ENDPOINT, since: NOW + 365 * DAY }, NOW)).toBe(true);
    expect(owedDeleteOver({ endpoint: ENDPOINT, since: NOW + DAY + 1 }, NOW)).toBe(true);
    // A clock that steps back a little does not cancel the delete.
    expect(owedDeleteOver({ endpoint: ENDPOINT, since: NOW + 60e3 }, NOW)).toBe(false);
  });

  it('the server settles it by confirming the delete, or by saying alerts are not configured', () => {
    expect(deleteSettled({ configured: true, success: true })).toBe(true);
    expect(deleteSettled({ configured: false })).toBe(true);
    // An error answer arrives as a body (src/app/data/api.ts postJson), not as a failure.
    expect(deleteSettled({ error: 'Something went wrong' })).toBe(false);
    expect(deleteSettled({ error: 'Too many requests — try again later' })).toBe(false);
    expect(deleteSettled(null)).toBe(false);
  });
});
