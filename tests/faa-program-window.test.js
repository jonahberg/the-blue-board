import { describe, expect, it } from 'vitest';

import { programWindowRelation } from '../src/lib/faa-program-window.js';

// The Phoenix program of Dec 2 2026 was scheduled to end at 04:59Z the next day.
const sec = (iso) => Date.parse(iso) / 1000;
const END = sec('2026-12-03T04:59:00Z');
const MIN = 60;
const HOUR = 3600;

describe('programWindowRelation', () => {
  it('a moment before the end is inside, whenever the program was listed to start', () => {
    expect(programWindowRelation({ end: END, at: sec('2026-12-02T17:00:00Z') })).toEqual({ relation: 'inside', minutesAfterEnd: null });
    expect(programWindowRelation({ end: END, at: sec('2026-12-02T22:00:00Z') })).toEqual({ relation: 'inside', minutesAfterEnd: null });
  });

  it('exactly at the end is inside', () => {
    expect(programWindowRelation({ end: END, at: END }).relation).toBe('inside');
  });

  it('a moment after the end is after-end, with the whole minutes since the end', () => {
    expect(programWindowRelation({ end: END, at: sec('2026-12-03T06:30:00Z') })).toEqual({ relation: 'after-end', minutesAfterEnd: 91 });
    expect(programWindowRelation({ end: END, at: END + 1 })).toEqual({ relation: 'after-end', minutesAfterEnd: 0 });
    expect(programWindowRelation({ end: END, at: END + 2 * HOUR }).relation).toBe('after-end');
  });

  it('rounds the minutes after the end down: 60 min 59 s is 60, and 61 min is 61', () => {
    expect(programWindowRelation({ end: END, at: END + 60 * MIN }).minutesAfterEnd).toBe(60);
    expect(programWindowRelation({ end: END, at: END + 60 * MIN + 59 }).minutesAfterEnd).toBe(60);
    expect(programWindowRelation({ end: END, at: END + 61 * MIN }).minutesAfterEnd).toBe(61);
  });

  it('is unknown with no moment or no end', () => {
    expect(programWindowRelation({ end: END }).relation).toBe('unknown');
    expect(programWindowRelation({ end: END, at: null }).relation).toBe('unknown');
    expect(programWindowRelation({ at: END - HOUR })).toEqual({ relation: 'unknown', minutesAfterEnd: null });
    expect(programWindowRelation().relation).toBe('unknown');
  });

  it('reads only epoch seconds: anything else counts as unknown', () => {
    expect(programWindowRelation({ end: END, at: '2026-12-02T22:00:00Z' }).relation).toBe('unknown');
    expect(programWindowRelation({ end: END, at: NaN }).relation).toBe('unknown');
    expect(programWindowRelation({ end: END, at: 0 }).relation).toBe('unknown');
    expect(programWindowRelation({ end: 'later', at: END - HOUR }).relation).toBe('unknown');
  });

  it('takes no start: a start passed in is ignored', () => {
    expect(programWindowRelation({ start: END - 2 * HOUR, end: END, at: END - 5 * HOUR }).relation).toBe('inside');
  });
});
