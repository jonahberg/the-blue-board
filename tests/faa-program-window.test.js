import { describe, expect, it } from 'vitest';

import { programWindowRelation } from '../src/lib/faa-program-window.js';

// The Phoenix program of Dec 2 2026: listed 13:10Z, starts 19:00Z, ends 04:59Z the next day.
const sec = (iso) => Date.parse(iso) / 1000;
const START = sec('2026-12-02T19:00:00Z');
const END = sec('2026-12-03T04:59:00Z');
const MIN = 60;
const HOUR = 3600;

describe('programWindowRelation', () => {
  it('a moment between the start and the end is inside', () => {
    expect(programWindowRelation({ start: START, end: END, at: sec('2026-12-02T22:00:00Z') })).toEqual({ relation: 'inside', minutesAfterEnd: null });
  });

  it('exactly at the start and exactly at the end are both inside', () => {
    expect(programWindowRelation({ start: START, end: END, at: START }).relation).toBe('inside');
    expect(programWindowRelation({ start: START, end: END, at: END }).relation).toBe('inside');
  });

  it('a moment before a known start is before-start', () => {
    expect(programWindowRelation({ start: START, end: END, at: sec('2026-12-02T17:00:00Z') })).toEqual({ relation: 'before-start', minutesAfterEnd: null });
    expect(programWindowRelation({ start: START, end: END, at: START - 1 }).relation).toBe('before-start');
  });

  it('a moment after a known end is after-end, with the whole minutes since the end', () => {
    expect(programWindowRelation({ start: START, end: END, at: sec('2026-12-03T06:30:00Z') })).toEqual({ relation: 'after-end', minutesAfterEnd: 91 });
    expect(programWindowRelation({ start: START, end: END, at: END + 1 })).toEqual({ relation: 'after-end', minutesAfterEnd: 0 });
  });

  it('rounds the minutes after the end down: 60 min 59 s is 60, and 61 min is 61', () => {
    expect(programWindowRelation({ end: END, at: END + 60 * MIN }).minutesAfterEnd).toBe(60);
    expect(programWindowRelation({ end: END, at: END + 60 * MIN + 59 }).minutesAfterEnd).toBe(60);
    expect(programWindowRelation({ end: END, at: END + 61 * MIN }).minutesAfterEnd).toBe(61);
  });

  it('with no start, only the end decides', () => {
    expect(programWindowRelation({ end: END, at: END - 3 * HOUR }).relation).toBe('inside');
    expect(programWindowRelation({ start: null, end: END, at: END + 2 * HOUR }).relation).toBe('after-end');
  });

  it('a known start still says before-start when the end is unknown', () => {
    expect(programWindowRelation({ start: START, at: START - 30 * MIN }).relation).toBe('before-start');
  });

  it('is unknown with no moment, or with no end once the start has passed', () => {
    expect(programWindowRelation({ start: START, end: END }).relation).toBe('unknown');
    expect(programWindowRelation({ start: START, end: END, at: null }).relation).toBe('unknown');
    expect(programWindowRelation({ start: START, at: START + 30 * MIN })).toEqual({ relation: 'unknown', minutesAfterEnd: null });
    expect(programWindowRelation({ at: START }).relation).toBe('unknown');
    expect(programWindowRelation().relation).toBe('unknown');
  });

  it('reads only epoch seconds: anything else counts as unknown', () => {
    expect(programWindowRelation({ start: START, end: END, at: '2026-12-02T22:00:00Z' }).relation).toBe('unknown');
    expect(programWindowRelation({ start: START, end: END, at: NaN }).relation).toBe('unknown');
    expect(programWindowRelation({ start: START, end: END, at: 0 }).relation).toBe('unknown');
    // An unreadable start is no start; an unreadable end is no end.
    expect(programWindowRelation({ start: 'soon', end: END, at: START - MIN }).relation).toBe('inside');
    expect(programWindowRelation({ start: START, end: 'later', at: START + MIN }).relation).toBe('unknown');
  });
});
