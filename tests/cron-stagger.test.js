import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// The flight-watch alerts run every 5 minutes and are the scheduled job that calls the database
// most often. Started on the 5-minute mark, they began in the same minute as the schedule warm-up
// (twice an hour), the brief (six times an hour) and the Starlink sync, so their database calls
// arrived together. They keep their cadence and start two minutes past the mark instead.
//
// The other jobs stay where they are, each for a reason another piece of code depends on:
//   - the schedule warm-up: tests/warm-config.test.js locks it to its slot length;
//   - the brief: api/brief.ts works out the "next check" time it shows from the 10-minute mark;
//   - the Starlink sync: the warm-up refreshes the cached Starlink answer a few minutes after the
//     hour, and must find the new sync already saved.
const ALERTS = '/api/cron/watch-alerts';

/** The minutes of the hour a cron minute field starts on: numbers, lists and steps of "*" only. */
function startMinutes(field) {
  const minutes = new Set();
  for (const part of String(field).split(',')) {
    const step = /^\*\/(\d+)$/.exec(part);
    if (part === '*') {
      for (let m = 0; m < 60; m++) minutes.add(m);
    } else if (step) {
      const every = Number(step[1]);
      if (every < 1 || every > 59) throw new Error(`step not understood: ${part}`);
      for (let m = 0; m < 60; m += every) minutes.add(m);
    } else if (/^\d+$/.test(part) && Number(part) <= 59) {
      minutes.add(Number(part));
    } else {
      throw new Error(`minute field not understood: ${part}`);
    }
  }
  return [...minutes].sort((a, b) => a - b);
}

function crons() {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  return (config.crons || []).map((c) => ({ path: c.path, fields: String(c.schedule).trim().split(/\s+/) }));
}

describe('vercel.json scheduled jobs', () => {
  it('every job is listed once, with five fields and a minute field this test can read', () => {
    const all = crons();
    expect(all.length).toBeGreaterThan(0);
    // Each job is listed once: a second entry for the same path would hide behind the first below.
    expect(new Set(all.map((c) => c.path)).size).toBe(all.length);
    for (const cron of all) {
      expect(cron.fields, cron.path).toHaveLength(5);
      expect(() => startMinutes(cron.fields[0]), cron.path).not.toThrow();
    }
  });

  it('the flight-watch alerts never start in the same minute as another scheduled job', () => {
    const all = crons();
    const alerts = all.find((c) => c.path === ALERTS);
    expect(alerts, `${ALERTS} missing from vercel.json`).toBeTruthy();
    const alertMinutes = new Set(startMinutes(alerts.fields[0]));
    // Every other job is compared by its minute field alone, whatever its hours: a job that runs
    // only some hours still shares the minute on those hours.
    for (const other of all.filter((c) => c.path !== ALERTS)) {
      const shared = startMinutes(other.fields[0]).filter((m) => alertMinutes.has(m));
      expect(shared, `${other.path} also starts at minute ${shared.join(', ')}`).toEqual([]);
    }
  });

  it('the flight-watch alerts still run every 5 minutes, every hour of every day', () => {
    const alerts = crons().find((c) => c.path === ALERTS);
    const [minute, ...rest] = alerts.fields;
    expect(rest).toEqual(['*', '*', '*', '*']);
    const minutes = startMinutes(minute);
    expect(minutes).toHaveLength(12);
    const gaps = minutes.map((m, i) => (minutes[(i + 1) % minutes.length] - m + 60) % 60);
    expect(new Set(gaps)).toEqual(new Set([5]));
  });

  it('the minute reader refuses what it cannot read rather than guessing', () => {
    for (const field of ['2-57/5', '0-59/5', '2/5', '60', '*/0', '*/60', '@hourly', '']) {
      expect(() => startMinutes(field), field).toThrow();
    }
    expect(startMinutes('02,7')).toEqual([2, 7]);
    expect(startMinutes('*/30')).toEqual([0, 30]);
  });
});
