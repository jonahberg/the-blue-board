// src/lib/flight-known.js — whether a flight number is one the flight page has anything for. The
// contract: only a clean, empty archive answer is "unknown"; every other answer (an error, a throw,
// a timeout, no client, a wrong shape) is "doubt" and is never remembered; "known" and "unknown"
// are remembered per number for a bounded while, in a bounded memo, and concurrent asks share one read.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FLIGHT_KNOWN_MEMO_MAX,
  FLIGHT_KNOWN_TIMEOUT_MS,
  KNOWN_MEMO_MS,
  UNKNOWN_MEMO_MS,
  archiveWindowStart,
  classifyArchiveAnswer,
  createFlightKnownCheck,
} from '../src/lib/flight-known.js';
import { HISTORY_WINDOW_DAYS, addDays } from '../src/lib/flight-page.js';

const NOW = Date.parse('2026-11-11T23:45:00Z');

describe('classifyArchiveAnswer', () => {
  it('a clean empty answer is unknown; a row is known', () => {
    expect(classifyArchiveAnswer({ data: [], error: null })).toBe('unknown');
    expect(classifyArchiveAnswer({ data: [{ service_date: '2026-11-10' }], error: null })).toBe('known');
    // Any row at all, whatever its shape: the page would have something to say.
    expect(classifyArchiveAnswer({ data: [null], error: null })).toBe('known');
  });

  it('anything else is doubt: an error (even beside rows), no answer, a wrong shape', () => {
    const doubts = [
      { data: null, error: { code: 'BB_TIMEOUT', message: 'timed out after 800ms' } },
      { data: null, error: { code: '42P01', message: 'relation "public.flight_history" does not exist' } },
      { data: [], error: { message: 'boom' } },
      { data: [{ service_date: '2026-11-10' }], error: { message: 'partial' } },
      { data: null, error: null },
      { data: undefined },
      { data: {}, error: null },
      { data: 'rows', error: null },
      {},
      null,
      undefined,
      'unknown',
      [],
    ];
    for (const answer of doubts) expect(classifyArchiveAnswer(answer), JSON.stringify(answer)).toBe('doubt');
  });
});

describe('archiveWindowStart', () => {
  it('is the first day the page\'s own archive read covers: UTC today minus the window minus two', () => {
    expect(archiveWindowStart(NOW)).toBe('2026-10-10');
    expect(archiveWindowStart(NOW)).toBe(addDays('2026-11-11', -(HISTORY_WINDOW_DAYS + 2)));
    // By the UTC date, as api/flight.ts computes it: 23:59Z and 00:00Z are different days.
    expect(archiveWindowStart(Date.parse('2026-11-11T23:59:59Z'))).toBe('2026-10-10');
    expect(archiveWindowStart(Date.parse('2026-11-12T00:00:00Z'))).toBe('2026-10-11');
  });
});

describe('createFlightKnownCheck', () => {
  let clock;
  const now = () => clock;
  const empty = () => Promise.resolve({ data: [], error: null });
  const oneRow = () => Promise.resolve({ data: [{ service_date: '2026-11-10' }], error: null });

  beforeEach(() => {
    clock = NOW;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the reader with the number and the time, and says what it found', async () => {
    const read = vi.fn(empty);
    const check = createFlightKnownCheck({ read, now });
    expect(await check.check('UA9999')).toBe('unknown');
    expect(read).toHaveBeenCalledWith('UA9999', NOW);
    const known = createFlightKnownCheck({ read: oneRow, now });
    expect(await known.check('UA929')).toBe('known');
  });

  it('remembers "unknown" for UNKNOWN_MEMO_MS, then asks again', async () => {
    const read = vi.fn(empty);
    const check = createFlightKnownCheck({ read, now });
    expect(await check.check('UA9999')).toBe('unknown');
    clock += UNKNOWN_MEMO_MS - 1;
    expect(await check.check('UA9999')).toBe('unknown');
    expect(read).toHaveBeenCalledTimes(1);
    clock += 1;
    read.mockImplementation(oneRow); // the number started flying
    expect(await check.check('UA9999')).toBe('known');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('remembers "known" for KNOWN_MEMO_MS, then asks again', async () => {
    const read = vi.fn(oneRow);
    const check = createFlightKnownCheck({ read, now });
    expect(await check.check('UA929')).toBe('known');
    clock += KNOWN_MEMO_MS - 1;
    expect(await check.check('UA929')).toBe('known');
    expect(read).toHaveBeenCalledTimes(1);
    clock += 1;
    expect(await check.check('UA929')).toBe('known');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('the limits are what the report says: unknown is short, known is long, the memo is bounded', () => {
    expect(UNKNOWN_MEMO_MS).toBe(5 * 60_000);
    expect(KNOWN_MEMO_MS).toBe(60 * 60_000);
    expect(FLIGHT_KNOWN_TIMEOUT_MS).toBe(800);
    expect(FLIGHT_KNOWN_MEMO_MAX).toBe(1000);
  });

  it('never remembers doubt: an error, a throw, a rejected read, no client, a wrong shape — the next ask reads again', async () => {
    const answers = [
      () => Promise.resolve({ data: null, error: { message: 'boom' } }),
      () => { throw new Error('client threw'); },
      () => Promise.reject(new Error('rejected')),
      () => Promise.resolve(null),
      () => Promise.resolve({ data: { rows: [] }, error: null }),
    ];
    for (const answer of answers) {
      const read = vi.fn(answer);
      const check = createFlightKnownCheck({ read, now });
      expect(await check.check('UA9999')).toBe('doubt');
      expect(await check.check('UA9999')).toBe('doubt');
      expect(read).toHaveBeenCalledTimes(2);
      // …and a clean answer afterwards is taken at its word.
      read.mockImplementation(empty);
      expect(await check.check('UA9999')).toBe('unknown');
      expect(read).toHaveBeenCalledTimes(3);
    }
  });

  it('a read past the time limit is doubt, and its late answer is not remembered', async () => {
    vi.useFakeTimers();
    let finish;
    const answer = new Promise((resolve) => { finish = resolve; });
    const read = vi.fn(() => answer);
    const check = createFlightKnownCheck({ read, now, timeoutMs: FLIGHT_KNOWN_TIMEOUT_MS });
    const pending = check.check('UA9999');
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 1);
    let settled = false;
    pending.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBe('doubt');
    finish({ data: [], error: null }); // the slow read comes back clean, too late
    await vi.advanceTimersByTimeAsync(0);
    read.mockImplementation(oneRow);
    expect(await check.check('UA9999')).toBe('known');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('a read inside the time limit leaves no timer behind', async () => {
    vi.useFakeTimers();
    const check = createFlightKnownCheck({ read: empty, now });
    expect(await check.check('UA9999')).toBe('unknown');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('concurrent asks for one number share one read', async () => {
    let finish;
    const answer = new Promise((resolve) => { finish = resolve; });
    const read = vi.fn(() => answer);
    const check = createFlightKnownCheck({ read, now });
    const asks = [check.check('UA9999'), check.check('UA9999'), check.check('UA9999')];
    finish({ data: [], error: null });
    expect(await Promise.all(asks)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('is bounded: past `max` numbers the oldest is forgotten and read again', async () => {
    const read = vi.fn(empty);
    const check = createFlightKnownCheck({ read, now, max: 3 });
    for (const ident of ['UA1', 'UA2', 'UA3']) await check.check(ident);
    expect(check.size()).toBe(3);
    await check.check('UA4');
    expect(check.size()).toBe(3);
    expect(read).toHaveBeenCalledTimes(4);
    await check.check('UA2'); // still remembered
    expect(read).toHaveBeenCalledTimes(4);
    await check.check('UA1'); // forgotten: read again
    expect(read).toHaveBeenCalledTimes(5);
    expect(check.size()).toBe(3);
  });

  it('reset() forgets everything', async () => {
    const read = vi.fn(empty);
    const check = createFlightKnownCheck({ read, now });
    await check.check('UA9999');
    check.reset();
    expect(check.size()).toBe(0);
    await check.check('UA9999');
    expect(read).toHaveBeenCalledTimes(2);
  });
});
