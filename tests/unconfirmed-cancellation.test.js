// AeroDataBox "CanceledUncertain" is the provider saying it has no word on a flight, not a
// cancellation. Built from 8 real rows the board showed as "Likely Canceled" (the fixture says when
// and where they came from): 7 had flown and arrived, and UA5087 was still scheduled. The board must
// not call any of them canceled, count them as cancellations, or guess from the clock that they left.
import { describe, it, expect } from 'vitest';
import fixture from './fixtures/likely-canceled-2026-12-09.json';
import { classifySchedStatus } from '../src/lib/schedule-status.js';
import { displayScheduleStatus } from '../src/lib/status-display.js';
import { cancellationKind } from '../src/lib/cancellation.js';
import { computeScheduleStatCounts, statStripCopy } from '../src/lib/board-stats.js';
import { countIropsFromRows } from '../src/lib/irops-client.js';
import { applySightingsToBoard } from '../src/lib/reg-overlay.js';
import { phaseOfStatusText, isSilentPhase } from '../src/lib/watch-rules.js';
import { buildScheduleRow } from '../src/lib/schedule-row-model.js';
import { flightVerdict } from '../src/lib/flight-verdict.js';
import { hubBoardTotals } from '../src/lib/hub-board.js';
import {
  applyWatchChanges,
  evaluateWatchObservation,
  isSignificantStatusChange,
  observationFromBoardRow,
  observationFromFlightTimes,
  readWatched,
} from '../src/lib/watch-utils.js';
import { computeMetrics } from '../api/irops.js';

// When the comparison with the other source was made.
const SAMPLE_SEC = Date.parse('2026-12-10T05:50:00Z') / 1000;
const rows = fixture.flights;
const num = (fl) => fl.identification.number.default;
const shown = (fl, nowSec = SAMPLE_SEC) => displayScheduleStatus(classifySchedStatus(fl, 'departures', nowSec));
const ua5090 = () => rows.find((r) => num(r) === 'UA5090');
const beforeItsTime = (fl) => fl.time.scheduled.departure - 2 * 3600;

describe('rows the provider has no word on (CanceledUncertain)', () => {
  it('are the 8 real rows, every one carrying the provider\'s unconfirmed state and no actual time', () => {
    expect(rows.map(num).sort()).toEqual(['UA4029', 'UA4644', 'UA5026', 'UA5047', 'UA5087', 'UA5090', 'UA5097', 'UA5110']);
    for (const fl of rows) {
      expect(fl.status.generic.type).toBe('canceled_uncertain');
      expect(fl.time.real.departure).toBeNull();
    }
  });

  it('read "No update", neutral, with the board time beside it', () => {
    for (const fl of rows) {
      expect(shown(fl), num(fl)).toEqual({ text: 'No update', cls: 'scheduled', presumed: false, asOf: true });
    }
  });

  it('are never presumed departed from the clock, however late it gets', () => {
    for (const fl of rows) {
      const sixHoursLate = fl.time.scheduled.departure + 6 * 3600;
      expect(shown(fl, sixHoursLate).text, num(fl)).toBe('No update');
    }
  });

  it('are not cancellations', () => {
    for (const fl of rows) expect(cancellationKind(fl), num(fl)).toBeNull();
    const confirmed = { ...rows[0], status: { generic: { status: { text: 'canceled', diverted: false }, type: 'canceled' }, text: 'canceled', icon: 'red' } };
    expect(cancellationKind(confirmed)).toBe('confirmed');
    expect(shown(confirmed).text).toBe('Canceled');
  });

  it('on the stat strip: past their time they are counted as "no update", never canceled or upcoming', () => {
    const counts = computeScheduleStatCounts(rows, { dir: 'departures', nowSec: SAMPLE_SEC });
    expect(counts).toMatchObject({ total: 8, canceled: 0, upcoming: 0, noUpdate: 8 });
    const { onTime, late, untimed, canceled, inAir, upcoming, presumed, noUpdate, uncategorized } = counts;
    expect(onTime + late + untimed + canceled + inAir + upcoming + presumed + noUpdate + uncategorized).toBe(counts.total);
    expect(statStripCopy('departures').noUpdate.label).toBe('no update');
  });

  it('on the stat strip: before their time they are still upcoming', () => {
    const fl = ua5090();
    const counts = computeScheduleStatCounts([fl], { dir: 'departures', nowSec: beforeItsTime(fl) });
    expect(counts).toMatchObject({ upcoming: 1, noUpdate: 0 });
  });

  it('stay out of the disruption counts, in the browser and on the server', () => {
    const client = countIropsFromRows(rows.map((fl) => ({ fl, dir: 'departures', key: 'x' })), {
      classify: (fl, dir) => classifySchedStatus(fl, dir, SAMPLE_SEC),
    });
    expect(client.cancellations).toBe(0);
    expect(client).not.toHaveProperty('cancellationsLikely');
    const server = computeMetrics({ DEN: rows }, SAMPLE_SEC);
    expect(server.cancellations).toBe(0);
    expect(server.hubMetrics.DEN.cancellations).toBe(0);
    expect(server).not.toHaveProperty('cancellationsLikely');
  });

  it('stay out of the hub pages\' totals, which carry no unconfirmed figure', () => {
    const totals = hubBoardTotals(rows, SAMPLE_SEC);
    expect(totals.canceled).toBe(0);
    expect(totals).not.toHaveProperty('likelyCanceled');
  });

  it('on a board row past its time: no delay-risk badge and no "not in our feed yet" tail', () => {
    const fl = ua5090();
    const risk = { level: 'high', score: 80, label: 'HIGH', reasons: [] };
    const row = buildScheduleRow(fl, {
      hub: 'DEN', dir: 'departures', timeZone: 'America/Denver', risk, nowMs: SAMPLE_SEC * 1000,
      status: classifySchedStatus(fl, 'departures', SAMPLE_SEC),
    });
    expect(row.status.text).toBe('No update');
    expect(row.delay).toEqual({ kind: 'none' });
    expect(row.regPending).toBe(false);
    // Before its time the same row is a future flight and may carry the risk badge.
    const early = buildScheduleRow(fl, {
      hub: 'DEN', dir: 'departures', timeZone: 'America/Denver', risk, nowMs: beforeItsTime(fl) * 1000,
      status: classifySchedStatus(fl, 'departures', beforeItsTime(fl)),
    });
    expect(early.delay.kind).toBe('risk');
  });

  it('on the flight page: past its time it says there is no update, with no guess', () => {
    const v = flightVerdict(ua5090(), SAMPLE_SEC, { ident: 'UA5090' });
    expect(v.state).toBe('overdue');
    expect(v.text).toMatch(/^Past its departure time, no update yet\./);
    expect(v.text).not.toMatch(/cancel|Scheduled, no delay reported/i);
    // Neutral, like the board's grey "No update": no warning colour on the page or the share card.
    expect(v.parts.map((p) => p.tone ?? null)).toEqual([null, null]);
    expect(v.status.map((p) => p.tone ?? null)).toEqual([null]);
    expect(flightVerdict(ua5090(), beforeItsTime(ua5090()), { ident: 'UA5090' }).state).toBe('scheduled');
  });

  it('are never scored as held from the clock: not in the delay counts, the worst delays or the untimed count', () => {
    const fl = ua5090();
    const dep = fl.time.scheduled.departure;
    const clock = dep + 65 * 60;
    // Between its scheduled departure and arrival: the window a held flight is scored in.
    expect(fl.time.scheduled.arrival).toBeGreaterThan(clock);
    const departed = { generic: { status: { text: 'departed', diverted: false }, type: '' }, text: 'departed', icon: 'green', live: false };
    const timed = ['UA101', 'UA102', 'UA103'].map((n) => ({
      ...fl,
      identification: { number: { default: n } },
      status: departed,
      time: { ...fl.time, real: { departure: dep + 60, arrival: null } },
    }));
    const without = computeMetrics({ DEN: timed }, clock);
    const withRow = computeMetrics({ DEN: [...timed, fl] }, clock);
    expect(withRow.delayed30).toBe(without.delayed30);
    expect(withRow.delayed60).toBe(without.delayed60);
    expect(withRow.worstDelays.map((d) => d.ident)).not.toContain('UA5090');
    expect(withRow.hubMetrics.DEN.pastDueUntimed).toBe(without.hubMetrics.DEN.pastDueUntimed);
    expect(withRow.score).toBeLessThanOrEqual(without.score);
  });

  it('a watch saved while the board said "Likely Canceled" reads "No update"', () => {
    const saved = [
      { flight: 'UA5090', route: 'DEN→SHR', status: 'Likely Canceled', ts: 1 },
      { flight: 'UA5047', route: 'DEN→SGU', status: 'canceled_uncertain', ts: 1 },
      { flight: 'UA1', route: 'SFO→SIN', status: 'Departed', ts: 1 },
    ];
    const storage = { getItem: () => JSON.stringify(saved) };
    expect(readWatched(storage).map((e) => e.status)).toEqual(['No update', 'No update', 'Departed']);
  });

  it('never reach a watcher as a cancellation, in any status vocabulary', () => {
    for (const word of ['canceled_uncertain', 'canceleduncertain', 'CanceledUncertain', 'Likely Canceled', 'No update']) {
      const phase = phaseOfStatusText(word);
      expect(phase, word).not.toBe('cancelled');
      expect(isSilentPhase(phase) || phase === 'scheduled', word).toBe(true);
    }
    expect(phaseOfStatusText('Canceled')).toBe('cancelled');
  });

  it('still read Departed on evidence: an actual time, or the live feed seeing it fly', () => {
    const fl = ua5090();
    const dep = fl.time.scheduled.departure;
    const timed = { ...fl, time: { ...fl.time, real: { departure: dep + 600, arrival: null } } };
    expect(shown(timed).text).toBe('Departed');

    const airborneMs = (dep + 15 * 60) * 1000;
    const sightings = new Map([['UA5090', { reg: 'N964SW', origin: 'DEN', dest: 'SHR', seenAtMs: airborneMs, airborneAtMs: airborneMs }]]);
    const board = applySightingsToBoard({ dir: 'departures', flights: [fl] }, sightings, SAMPLE_SEC * 1000);
    expect(shown(board.flights[0]).text).toBe('Departed');
    expect(cancellationKind(board.flights[0])).toBeNull();
  });
});

// A watch follows a flight through the provider's no-word state the way it followed "Likely
// Canceled" before v1.37.4: the state is never news, the provider's word coming back replaces it
// quietly, and a departure or a confirmed cancellation from it alerts once. Only the word differs.
describe('a watch on a flight the provider has no word on', () => {
  const fl = ua5090();
  const dep = fl.time.scheduled.departure;
  const now = beforeItsTime(fl); // the flight is still ahead
  const nowMs = now * 1000;
  const saved = (status) => [{ flight: 'UA5090', route: 'DEN→SHR', status, ts: nowMs - 60_000, dep }];
  const withStatus = (generic, text, time = fl.time) => ({
    ...fl,
    time,
    status: { generic: { status: { text: generic, diverted: false }, type: generic }, text, icon: '', live: false },
  });
  const expected = withStatus('scheduled', 'expected');
  const canceled = withStatus('canceled', 'canceled');
  /** The board path: a row, classified, as the Schedule tab hands it to the watch. */
  const boardSays = (row, nowSec = now) => observationFromBoardRow(row, classifySchedStatus(row, 'departures', nowSec));
  /** The My Flights path: the flight as /api/flight-times answers for it. */
  const flightTimes = (status, atMs = nowMs) => observationFromFlightTimes({
    success: true, flight: 'UA5090', status, cancelled: status === 'canceled', diverted: false,
    origin: { iata: 'DEN', gate: '', tz: 'America/Denver' }, destination: { iata: 'SHR', tz: 'America/Denver' },
    departure: { gate: { scheduled: new Date(dep * 1000).toISOString(), estimated: '', actual: '' }, takeoff: {} },
    arrival: { gate: { scheduled: new Date(fl.time.scheduled.arrival * 1000).toISOString(), estimated: '', actual: '' }, landing: {} },
    registration: '',
  }, null, atMs);
  /** Each observation through the in-tab rule, as the watch provider applies it: what it said, what it stored. */
  function follow(list, observations, atMs = nowMs) {
    const steps = [];
    for (const obs of observations) {
      const r = evaluateWatchObservation(list[0], obs, atMs);
      if (r.change) list = applyWatchChanges(list, [r.change], atMs);
      steps.push([r.notify, list[0].status]);
    }
    return steps;
  }

  it('made from a "No update" row, it reads "Expected" once the board says so, without an alert', () => {
    const word = shown(fl, now).text; // what the row's watch button saves
    expect(word).toBe('No update');
    expect(follow(saved(word), [boardSays(expected)])).toEqual([[null, 'Expected']]);
  });

  it('on the My Flights path: Expected, then no word, then Scheduled, ends on "Scheduled"', () => {
    expect(follow(saved('Expected'), [flightTimes('canceled_uncertain'), flightTimes('scheduled')]))
      .toEqual([[null, 'No update'], [null, 'Scheduled']]);
  });

  it('saved as "Likely Canceled" by an older build, it reads "No update", then "Expected" when the word comes back', () => {
    const list = readWatched({ getItem: () => JSON.stringify(saved('Likely Canceled')) });
    expect(list[0].status).toBe('No update');
    expect(follow(list, [boardSays(expected)])).toEqual([[null, 'Expected']]);
  });

  it('never alerts on entering the state, on leaving it for the provider\'s word, or on an old "Likely Canceled" read as "No update"', () => {
    // Scheduled → no word, on both paths.
    expect(follow(saved('Expected'), [boardSays(fl)]).map(([n]) => n)).toEqual([null]);
    expect(follow(saved('Expected'), [flightTimes('canceled_uncertain')]).map(([n]) => n)).toEqual([null]);
    // No word → scheduled, on both paths.
    expect(follow(saved('No update'), [boardSays(expected)]).map(([n]) => n)).toEqual([null]);
    expect(follow(saved('No update'), [flightTimes('scheduled')]).map(([n]) => n)).toEqual([null]);
    // An old "Likely Canceled", first read, while the provider still has no word.
    const old = readWatched({ getItem: () => JSON.stringify(saved('Likely Canceled')) });
    expect(follow(old, [boardSays(fl), flightTimes('canceled_uncertain')]).map(([n]) => n)).toEqual([null, null]);
    expect(isSignificantStatusChange('Likely Canceled', 'No update')).toBe(false);
  });

  it('a departure from it alerts once: an actual time on the row, or the live feed seeing it fly', () => {
    const atSec = dep + 15 * 60;
    const timed = { ...fl, time: { ...fl.time, real: { departure: dep + 600, arrival: null } } };
    expect(follow(saved('No update'), [boardSays(timed, atSec), boardSays(timed, atSec)], atSec * 1000))
      .toEqual([['status', 'Departed'], [null, 'Departed']]);

    const airborneMs = atSec * 1000;
    const sightings = new Map([['UA5090', { reg: 'N964SW', origin: 'DEN', dest: 'SHR', seenAtMs: airborneMs, airborneAtMs: airborneMs }]]);
    const seen = applySightingsToBoard({ dir: 'departures', flights: [fl] }, sightings, SAMPLE_SEC * 1000).flights[0];
    expect(follow(saved('No update'), [boardSays(seen, SAMPLE_SEC), boardSays(seen, SAMPLE_SEC)], SAMPLE_SEC * 1000))
      .toEqual([['status', 'Departed'], [null, 'Departed']]);
  });

  it('a confirmed cancellation from it alerts once, on the board and on the My Flights path', () => {
    expect(follow(saved('No update'), [boardSays(canceled), boardSays(canceled)]))
      .toEqual([['status', 'Canceled'], [null, 'Canceled']]);
    expect(follow(saved('No update'), [flightTimes('canceled'), flightTimes('canceled')]))
      .toEqual([['status', 'Canceled'], [null, 'Canceled']]);
  });

  it('the board\'s no-word row is the no-word state to a watch, as the "Likely Canceled" row was', () => {
    expect(boardSays(fl)).toMatchObject({ flight: 'UA5090', phase: 'likely_canceled', text: 'No update', dep });
    expect(follow(saved('Expected'), [boardSays(fl)])).toEqual([[null, 'No update']]);
    // A row that only says "Unknown" is still pipeline noise, not the provider's no-word state.
    expect(boardSays(withStatus('', 'unknown'))).toBeNull();
  });
});
