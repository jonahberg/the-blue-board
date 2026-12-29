// src/lib/flight-known.js — whether a flight number is one the flight page has anything for. The
// contract: a number is "unknown" only when its own archive read is clean and empty AND the archive
// is alive (a recent row for one of a fixed list of long-running daily flights); every other answer
// (an error, a throw, a timeout, no client, a wrong shape) is "doubt" and is never remembered;
// "known" and "unknown" are remembered per number for a bounded while, in a bounded memo, concurrent
// asks share one read, and the reads share one time limit. "Alive" also needs a row near the start
// of the page's window, and while the database fails each read logs at most a line a minute.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ALIVE_MEMO_MS,
  ARCHIVE_ALIVE_DAYS,
  ARCHIVE_WITNESS_FLIGHTS,
  ERROR_LOG_EVERY_MS,
  FLIGHT_KNOWN_MEMO_MAX,
  LOG_MESSAGE_MAX,
  NOT_ANSWERING_MS,
  logMessage,
  archiveCoveredRange,
  createLogLimiter,
  FLIGHT_KNOWN_TIMEOUT_MS,
  KNOWN_MEMO_MS,
  NOT_ALIVE_MEMO_MS,
  STALE_ARCHIVE_MESSAGE,
  STALE_LOG_EVERY_MS,
  UNKNOWN_MEMO_MS,
  archiveAliveSince,
  archiveWindowStart,
  classifyAliveAnswer,
  classifyArchiveAnswer,
  createFlightKnownCheck,
} from '../src/lib/flight-known.js';
import { FLIGHT_IDENT_RE, HISTORY_WINDOW_DAYS, addDays, parseFlightIdent } from '../src/lib/flight-page.js';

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

describe('classifyAliveAnswer', () => {
  it('a row is alive, a clean empty answer is not alive, anything else is doubt', () => {
    expect(classifyAliveAnswer({ data: [{ service_date: '2026-11-10' }], error: null })).toBe('alive');
    expect(classifyAliveAnswer({ data: [], error: null })).toBe('not-alive');
    for (const answer of [null, undefined, {}, { data: null, error: null }, { data: {}, error: null }, { data: [], error: { message: 'x' } }]) {
      expect(classifyAliveAnswer(answer), JSON.stringify(answer)).toBe('doubt');
    }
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

describe('the archive-alive guard\'s list and day', () => {
  it('is 40 long-running flight numbers, each in the form the page accepts, none twice, frozen', () => {
    expect(ARCHIVE_WITNESS_FLIGHTS).toHaveLength(40);
    expect(new Set(ARCHIVE_WITNESS_FLIGHTS).size).toBe(40);
    for (const ident of ARCHIVE_WITNESS_FLIGHTS) {
      expect(ident, ident).toMatch(FLIGHT_IDENT_RE);
      expect(parseFlightIdent(ident), ident).toEqual(expect.objectContaining({ ident, canonical: true }));
    }
    expect(Object.isFrozen(ARCHIVE_WITNESS_FLIGHTS)).toBe(true);
  });

  it('a recent row means on or after UTC today minus two days', () => {
    expect(ARCHIVE_ALIVE_DAYS).toBe(2);
    expect(archiveAliveSince(NOW)).toBe('2026-11-09');
    expect(archiveAliveSince(Date.parse('2026-11-12T00:00:00Z'))).toBe('2026-11-10');
  });
});

describe('createFlightKnownCheck', () => {
  let clock;
  const now = () => clock;
  const empty = () => Promise.resolve({ data: [], error: null });
  const oneRow = () => Promise.resolve({ data: [{ service_date: '2026-11-10' }], error: null });
  /** The archive-alive read, answering "alive". */
  const alive = () => Promise.resolve({ data: [{ service_date: '2026-11-11' }], error: null });
  const deferred = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
  };

  beforeEach(() => {
    clock = NOW;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the reader with the number and the time, and says what it found', async () => {
    const read = vi.fn(empty);
    const readAlive = vi.fn(alive);
    const check = createFlightKnownCheck({ read, readAlive, readCovered: alive, now });
    expect(await check.check('UA9999')).toBe('unknown');
    expect(read).toHaveBeenCalledWith('UA9999', NOW, NOW + FLIGHT_KNOWN_TIMEOUT_MS);
    expect(readAlive).toHaveBeenCalledWith(NOW, NOW + FLIGHT_KNOWN_TIMEOUT_MS);
    const known = createFlightKnownCheck({ read: oneRow, readAlive: alive, readCovered: alive, now });
    expect(await known.check('UA929')).toBe('known');
  });

  it('remembers "unknown" for UNKNOWN_MEMO_MS, then asks again', async () => {
    const read = vi.fn(empty);
    const check = createFlightKnownCheck({ read, readAlive: alive, readCovered: alive, now });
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
    const check = createFlightKnownCheck({ read, readAlive: alive, readCovered: alive, now });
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
    expect(ALIVE_MEMO_MS).toBe(10 * 60_000);
    expect(NOT_ALIVE_MEMO_MS).toBe(60_000);
    expect(STALE_LOG_EVERY_MS).toBe(10 * 60_000);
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
      const check = createFlightKnownCheck({ read, readAlive: alive, readCovered: alive, now });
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
    const slow = deferred();
    const read = vi.fn(() => slow.promise);
    const check = createFlightKnownCheck({ read, readAlive: alive, readCovered: alive, now, timeoutMs: FLIGHT_KNOWN_TIMEOUT_MS });
    const pending = check.check('UA9999');
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 1);
    let settled = false;
    pending.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBe('doubt');
    slow.resolve({ data: [], error: null }); // the slow read comes back clean, too late
    await vi.advanceTimersByTimeAsync(0);
    read.mockImplementation(oneRow);
    // Within the next minute nothing is read (the archive counts as not answering); after it, the
    // number is read again: the late answer was not remembered.
    expect(await check.check('UA9999')).toBe('doubt');
    expect(read).toHaveBeenCalledTimes(1);
    clock += NOT_ANSWERING_MS;
    expect(await check.check('UA9999')).toBe('known');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('a read inside the time limit leaves no timer behind', async () => {
    vi.useFakeTimers();
    const check = createFlightKnownCheck({ read: empty, readAlive: alive, readCovered: alive, now });
    expect(await check.check('UA9999')).toBe('unknown');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('concurrent asks for one number share one read', async () => {
    const answer = deferred();
    const read = vi.fn(() => answer.promise);
    const check = createFlightKnownCheck({ read, readAlive: alive, readCovered: alive, now });
    const asks = [check.check('UA9999'), check.check('UA9999'), check.check('UA9999')];
    answer.resolve({ data: [], error: null });
    expect(await Promise.all(asks)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('is bounded: past `max` numbers the oldest is forgotten and read again', async () => {
    const read = vi.fn(empty);
    const check = createFlightKnownCheck({ read, readAlive: alive, readCovered: alive, now, max: 3 });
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
    const readAlive = vi.fn(alive);
    const check = createFlightKnownCheck({ read, readAlive, readCovered: alive, now });
    await check.check('UA9999');
    check.reset();
    expect(check.size()).toBe(0);
    await check.check('UA9999');
    expect(read).toHaveBeenCalledTimes(2);
    expect(readAlive).toHaveBeenCalledTimes(2);
  });

  describe('the archive must be alive for "unknown"', () => {
    it('an empty number with the archive alive is unknown; with it not alive, doubt', async () => {
      expect(await createFlightKnownCheck({ read: empty, readAlive: alive, readCovered: alive, now }).check('UA9999')).toBe('unknown');
      expect(await createFlightKnownCheck({ read: empty, readAlive: empty, readCovered: alive, now }).check('UA9999')).toBe('doubt');
    });

    it('a guard that errors, throws, rejects, has no client, answers the wrong shape or is missing is doubt', async () => {
      const guards = [
        () => Promise.resolve({ data: null, error: { message: 'boom' } }),
        () => { throw new Error('client threw'); },
        () => Promise.reject(new Error('rejected')),
        () => Promise.resolve(null),
        () => Promise.resolve({ data: { rows: [] }, error: null }),
        undefined,
      ];
      for (const readAlive of guards) {
        expect(await createFlightKnownCheck({ read: empty, readAlive, readCovered: alive, now }).check('UA9999'), String(readAlive)).toBe('doubt');
      }
    });

    it('a known number skips both guards on a cold and warm lookup', async () => {
      const readAlive = vi.fn(alive);
      const readCovered = vi.fn(alive);
      const check = createFlightKnownCheck({ read: oneRow, readAlive, readCovered, now });
      expect(await check.check('UA929')).toBe('known');
      expect(await check.check('UA929')).toBe('known');
      expect(readAlive).not.toHaveBeenCalled();
      expect(readCovered).not.toHaveBeenCalled();
    });

    it('a slow guard cannot add a second timeout after a slow number', async () => {
      vi.useFakeTimers();
      const readAlive = vi.fn(() => new Promise(() => {})); // never answers
      const read = vi.fn(() => new Promise((resolve) => setTimeout(() => resolve({ data: [], error: null }), 700)));
      const check = createFlightKnownCheck({ read, readAlive, readCovered: alive });
      let verdict = null;
      check.check('UA9999').then((v) => { verdict = v; });
      await vi.advanceTimersByTimeAsync(0);
      expect(read).toHaveBeenCalledTimes(1);
      expect(readAlive).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 1);
      expect(readAlive).toHaveBeenCalledTimes(1);
      expect(verdict).toBe(null);
      await vi.advanceTimersByTimeAsync(1);
      expect(verdict).toBe('doubt');
    });

    it('a slow miss can join a later request without extending its own deadline or cancelling the other verdict', async () => {
      vi.useFakeTimers();
      const delayed = (fn, ms) => new Promise((resolve) => setTimeout(() => resolve(fn()), ms));
      const read = (ident) => ident === 'UA9001' ? delayed(empty, 700) : empty();
      const readAlive = vi.fn(() => delayed(alive, 500));
      const check = createFlightKnownCheck({ read, readAlive, readCovered: alive });
      const first = check.check('UA9001');
      await vi.advanceTimersByTimeAsync(400);
      const second = check.check('UA9002');
      await vi.advanceTimersByTimeAsync(400);
      expect(await first).toBe('doubt');
      await vi.advanceTimersByTimeAsync(100);
      expect(await second).toBe('unknown');
      expect(readAlive).toHaveBeenCalledTimes(1);
    });

    it('"alive" is remembered for ALIVE_MEMO_MS across numbers, then asked again', async () => {
      const readAlive = vi.fn(alive);
      const check = createFlightKnownCheck({ read: empty, readAlive, readCovered: alive, now });
      expect(await check.check('UA9001')).toBe('unknown');
      clock += ALIVE_MEMO_MS - 1;
      expect(await check.check('UA9002')).toBe('unknown');
      expect(readAlive).toHaveBeenCalledTimes(1);
      clock += 1;
      expect(await check.check('UA9003')).toBe('unknown');
      expect(readAlive).toHaveBeenCalledTimes(2);
    });

    it('"not alive" is remembered for NOT_ALIVE_MEMO_MS only; doubt not at all', async () => {
      const readAlive = vi.fn(empty);
      const check = createFlightKnownCheck({ read: empty, readAlive, readCovered: alive, now });
      expect(await check.check('UA9001')).toBe('doubt');
      clock += NOT_ALIVE_MEMO_MS - 1;
      expect(await check.check('UA9002')).toBe('doubt');
      expect(readAlive).toHaveBeenCalledTimes(1);
      clock += 1;
      readAlive.mockImplementation(alive); // the archive is written again
      expect(await check.check('UA9003')).toBe('unknown');
      expect(readAlive).toHaveBeenCalledTimes(2);

      const failing = vi.fn(() => Promise.resolve({ data: null, error: { message: 'boom' } }));
      const other = createFlightKnownCheck({ read: empty, readAlive: failing, readCovered: alive, now });
      expect(await other.check('UA9001')).toBe('doubt');
      expect(await other.check('UA9002')).toBe('doubt');
      expect(failing).toHaveBeenCalledTimes(2);
    });

    it('says the archive looks stale at most once per STALE_LOG_EVERY_MS, naming no flight', async () => {
      const warn = vi.fn();
      const check = createFlightKnownCheck({ read: empty, readAlive: empty, readCovered: alive, now, warn });
      for (let i = 0; i < 5; i++) {
        await check.check(`UA${9000 + i}`);
        clock += NOT_ALIVE_MEMO_MS; // each check asks the guard again
      }
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(STALE_ARCHIVE_MESSAGE);
      expect(STALE_ARCHIVE_MESSAGE).toMatch(/stale/);
      expect(STALE_ARCHIVE_MESSAGE).toMatch(/indexable/);
      expect(STALE_ARCHIVE_MESSAGE).not.toMatch(/UA\d/);
      clock = NOW + STALE_LOG_EVERY_MS;
      await check.check('UA9100');
      expect(warn).toHaveBeenCalledTimes(2);
      // An error is not "stale": it says nothing here (the reader logs its own failure).
      const quiet = vi.fn();
      const erroring = createFlightKnownCheck({ read: empty, readAlive: () => Promise.resolve({ data: null, error: { message: "x" } }), readCovered: alive, now, warn: quiet });
      await erroring.check('UA9001');
      expect(quiet).not.toHaveBeenCalled();
    });
  });

  describe('the archive must also cover the start of the page\'s window', () => {
    it('the range is UTC today minus 32 to minus 28 days, the start of the number\'s own window', () => {
      expect(archiveCoveredRange(NOW)).toEqual({ from: '2026-10-10', to: '2026-10-14' });
      expect(archiveCoveredRange(NOW).from).toBe(archiveWindowStart(NOW));
    });

    it('a recent row without a row near the window\'s start (a refilled table, a writer back after a long gap) is not alive', async () => {
      const readCovered = vi.fn(empty);
      const warn = vi.fn();
      const check = createFlightKnownCheck({ read: empty, readAlive: alive, readCovered, now, warn });
      expect(await check.check('UA929')).toBe('doubt');
      expect(readCovered).toHaveBeenCalledWith(NOW, NOW + FLIGHT_KNOWN_TIMEOUT_MS);
      expect(warn).toHaveBeenCalledWith(STALE_ARCHIVE_MESSAGE);
      // …and with both, alive.
      expect(await createFlightKnownCheck({ read: empty, readAlive: alive, readCovered: alive, now }).check('UA929')).toBe('unknown');
    });

    it('a coverage read that errors, throws, has no client, answers the wrong shape or is missing is doubt', async () => {
      const covers = [
        () => Promise.resolve({ data: null, error: { message: 'boom' } }),
        () => { throw new Error('client threw'); },
        () => Promise.resolve(null),
        () => Promise.resolve({ data: { rows: [] }, error: null }),
        undefined,
      ];
      for (const readCovered of covers) {
        expect(await createFlightKnownCheck({ read: empty, readAlive: alive, readCovered, now }).check('UA9999'), String(readCovered)).toBe('doubt');
      }
    });

    it('both guards start together after an empty number and share its deadline', async () => {
      vi.useFakeTimers();
      const never = () => new Promise(() => {});
      const readAlive = vi.fn(alive);
      const readCovered = vi.fn(never);
      const read = vi.fn(() => new Promise((resolve) => setTimeout(() => resolve({ data: [], error: null }), 700)));
      const check = createFlightKnownCheck({ read, readAlive, readCovered });
      let verdict = null;
      check.check('UA9999').then((v) => { verdict = v; });
      await vi.advanceTimersByTimeAsync(0);
      expect([read.mock.calls.length, readAlive.mock.calls.length, readCovered.mock.calls.length]).toEqual([1, 0, 0]);
      await vi.advanceTimersByTimeAsync(700);
      expect([readAlive.mock.calls.length, readCovered.mock.calls.length]).toEqual([1, 1]);
      await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 701);
      expect(verdict).toBe(null);
      await vi.advanceTimersByTimeAsync(1);
      expect(verdict).toBe('doubt');
      const known = createFlightKnownCheck({ read: oneRow, readAlive: never, readCovered: never, now });
      expect(await known.check('UA929')).toBe('known'); // no timer advanced
    });

    it('is remembered exactly as the recent read: alive (both) 10 minutes, not alive 1 minute, doubt never', async () => {
      const readAlive = vi.fn(alive);
      const readCovered = vi.fn(alive);
      const check = createFlightKnownCheck({ read: empty, readAlive, readCovered, now });
      await check.check('UA9001');
      clock += ALIVE_MEMO_MS - 1;
      await check.check('UA9002');
      expect([readAlive.mock.calls.length, readCovered.mock.calls.length]).toEqual([1, 1]);
      clock += 1;
      readCovered.mockImplementation(empty); // the table is emptied and refilled
      expect(await check.check('UA9003')).toBe('doubt');
      clock += NOT_ALIVE_MEMO_MS - 1;
      expect(await check.check('UA9004')).toBe('doubt');
      expect([readAlive.mock.calls.length, readCovered.mock.calls.length]).toEqual([2, 2]);
      clock += 1;
      readCovered.mockImplementation(() => Promise.resolve({ data: null, error: { message: 'boom' } }));
      expect(await check.check('UA9005')).toBe('doubt');
      expect(await check.check('UA9006')).toBe('doubt');
      expect([readAlive.mock.calls.length, readCovered.mock.calls.length]).toEqual([4, 4]);
      readCovered.mockImplementation(alive);
      expect(await check.check('UA9007')).toBe('unknown');
    });
  });
});

describe('createLogLimiter (one line per read per minute while the database fails)', () => {
  it('writes the first line, drops the rest for ERROR_LOG_EVERY_MS, then writes one saying how many it dropped', () => {
    expect(ERROR_LOG_EVERY_MS).toBe(60_000);
    let clock = NOW;
    const lines = [];
    const limiter = createLogLimiter({ now: () => clock, log: (line) => lines.push(line) });
    limiter.write('first');
    for (let i = 0; i < 4; i++) {
      clock += 10_000;
      limiter.write(`dropped ${i}`);
    }
    expect(lines).toEqual(['first']);
    clock = NOW + ERROR_LOG_EVERY_MS;
    limiter.write('again');
    expect(lines).toEqual(['first', 'again (4 more like it not logged)']);
    clock += ERROR_LOG_EVERY_MS;
    limiter.write('later');
    expect(lines).toEqual(['first', 'again (4 more like it not logged)', 'later']);
    limiter.reset();
    limiter.write('after reset');
    expect(lines.at(-1)).toBe('after reset');
  });
});

describe('a database that does not answer (one wait per instance per minute, not one per page)', () => {
  const NOW2 = NOW;
  let clock;
  const now = () => clock;
  const never = () => new Promise(() => {});
  const empty = () => Promise.resolve({ data: [], error: null });
  const row = () => Promise.resolve({ data: [{ service_date: '2026-11-10' }], error: null });
  const boom = () => Promise.resolve({ data: null, error: { message: 'boom' } });
  const timedOutAnswer = () => Promise.resolve({ data: null, error: { code: 'BB_TIMEOUT', message: 'timed out after 800ms' } });
  const timedOut = (answer) => answer?.error?.code === 'BB_TIMEOUT';

  beforeEach(() => {
    clock = NOW2;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A check whose reads all hang until `hang.on` is false. */
  function hanging() {
    const hang = { on: true };
    const calls = { read: 0, alive: 0, covered: 0 };
    const reader = (key, answer) => () => { calls[key] += 1; return hang.on ? never() : answer(); };
    const check = createFlightKnownCheck({
      read: reader('read', empty), readAlive: reader('alive', row), readCovered: reader('covered', row), now, timedOut,
    });
    return { check, hang, calls };
  }

  it('the first check waits for the limit; for NOT_ANSWERING_MS after, checks make no read and answer at once; then one tries again', async () => {
    expect(NOT_ANSWERING_MS).toBe(60_000);
    const { check, hang, calls } = hanging();
    let first = null;
    check.check('UA9999').then((v) => { first = v; });
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 1);
    expect(first).toBe(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(first).toBe('doubt');
    expect(calls).toEqual({ read: 1, alive: 0, covered: 0 });
    clock += FLIGHT_KNOWN_TIMEOUT_MS;
    // Within the minute: no read at all, an answer without any timer advancing.
    for (const ident of ['UA9999', 'UA929', 'UA9998']) expect(await check.check(ident)).toBe('doubt');
    clock += NOT_ANSWERING_MS - FLIGHT_KNOWN_TIMEOUT_MS - 1;
    expect(await check.check('UA9997')).toBe('doubt');
    expect(calls).toEqual({ read: 1, alive: 0, covered: 0 });
    // A minute after it started: the next check tries again (and the database has recovered).
    clock += 1;
    hang.on = false;
    expect(await check.check('UA9999')).toBe('unknown');
    expect(calls).toEqual({ read: 2, alive: 1, covered: 1 });
  });

  it('a read cut off by its own time limit (a BB_TIMEOUT answer) starts the minute too; a fast error does not', async () => {
    const read = vi.fn(timedOutAnswer);
    const check = createFlightKnownCheck({ read, readAlive: row, readCovered: row, now, timedOut });
    expect(await check.check('UA9999')).toBe('doubt');
    expect(await check.check('UA9998')).toBe('doubt');
    expect(read).toHaveBeenCalledTimes(1);
    // A fast error is just a fast doubt: the next check reads again.
    const erroring = vi.fn(boom);
    const fast = createFlightKnownCheck({ read: erroring, readAlive: row, readCovered: row, now, timedOut });
    expect(await fast.check('UA9999')).toBe('doubt');
    expect(await fast.check('UA9999')).toBe('doubt');
    expect(erroring).toHaveBeenCalledTimes(2);
  });

  it('known numbers leave no background guard that can trip the cooldown', async () => {
    const readAlive = vi.fn(never);
    const read = vi.fn(row);
    const check = createFlightKnownCheck({ read, readAlive, readCovered: row, now, timedOut });
    expect(await check.check('UA929')).toBe('known'); // at once
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS);
    expect(await check.check('UA930')).toBe('known');
    expect(read).toHaveBeenCalledTimes(2);
    expect(readAlive).not.toHaveBeenCalled();
  });

  it('retains evidence for a known flight during an unrelated timeout without reading again', async () => {
    const read = vi.fn().mockImplementationOnce(row).mockImplementation(timedOutAnswer);
    const check = createFlightKnownCheck({ read, readAlive: row, readCovered: row, now, timedOut });
    expect(await check.check('UA929')).toBe('known');
    expect(await check.check('UA930')).toBe('doubt');
    expect(check.coolingDown()).toBe(true);
    expect(await check.check('UA929')).toBe('known');
    expect(check.rows('UA929')).toEqual([{ service_date: '2026-11-10' }]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('remembered answers do not make a page noindex while the archive is not answering', async () => {
    const hang = { on: false };
    const read = vi.fn((ident) => (hang.on && ident === 'UA2' ? never() : empty()));
    const check = createFlightKnownCheck({ read, readAlive: row, readCovered: row, now, timedOut });
    expect(await check.check('UA1')).toBe('unknown'); // remembered: unknown, and the archive alive
    hang.on = true;
    const pending = check.check('UA2');
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS);
    expect(await pending).toBe('doubt');
    expect(await check.check('UA1')).toBe('doubt'); // would be noindex from memory: not now
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('concurrent first requests share the one wait: one that came in later is released when the minute starts', async () => {
    const { check, calls } = hanging();
    const done = {};
    check.check('UA9001').then((v) => { done.a = v; });
    await vi.advanceTimersByTimeAsync(400);
    clock += 400;
    check.check('UA9002').then((v) => { done.b = v; });
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 400);
    expect(done).toEqual({ a: 'doubt', b: 'doubt' }); // both by 800 ms, not 1,200
    expect(calls).toEqual({ read: 2, alive: 0, covered: 0 });
  });

  it('reset() forgets it', async () => {
    const { check, hang, calls } = hanging();
    const pending = check.check('UA9999');
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS);
    await pending;
    check.reset();
    hang.on = false;
    expect(await check.check('UA9999')).toBe('unknown');
    expect(calls.read).toBe(2);
  });
});

describe('logMessage (what a database error looks like in a log line)', () => {
  it('collapses whitespace and cuts to LOG_MESSAGE_MAX characters', () => {
    expect(LOG_MESSAGE_MAX).toBe(200);
    expect(logMessage('  TypeError:\n  fetch\tfailed  ')).toBe('TypeError: fetch failed');
    const page = `<html>\n<head>\n<title>520: origin error</title>\n</head>\n<body>${'<p>x</p>\n'.repeat(200)}</body>\n</html>`;
    const line = logMessage(page);
    expect(line.length).toBeLessThanOrEqual(LOG_MESSAGE_MAX);
    expect(line).not.toMatch(/\s{2}|\n/);
    expect(line.startsWith('<html> <head> <title>520: origin error</title>')).toBe(true);
    expect(line.endsWith('…')).toBe(true);
    expect(logMessage(undefined)).toBe('');
    expect(logMessage({ toString: () => 'odd' })).toBe('odd');
  });
});
