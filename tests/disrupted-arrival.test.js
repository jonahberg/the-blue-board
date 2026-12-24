import { describe, it, expect } from 'vitest';
import { pickFr24SummaryLeg } from '../api/_official-fr24.js';
import { normalizeSummaryResponse } from '../api/fr24-flight.js';
import { flightPageView } from '../src/lib/flight-page-view.js';
import { flightVerdict } from '../src/lib/flight-verdict.js';
import { pickCurrentLeg } from '../src/lib/flight-page-data.js';
import { classifySchedStatus } from '../src/lib/schedule-status.js';
import { computeScheduleStatCounts } from '../src/lib/board-stats.js';
import { displayScheduleStatus } from '../src/lib/status-display.js';
import { resolveFlightStatus } from '../src/lib/flight-status-resolve.js';
import { applyLegEvidence, resolveLegState } from '../src/lib/watch-leg.js';
import { observationFromBoardRow } from '../src/lib/watch-utils.js';
import { extractSightings, applySightingsToBoard } from '../src/lib/reg-overlay.js';

// Synthetic reproduction of the Dec 21 UA168 report, not a historical feed replay.
const hour = 3600;
const arrival = Date.parse('2026-12-21T10:55Z') / 1000;
const dep = arrival - 12 * hour;
const now = arrival + 4 * hour;
const iso = t => new Date(t * 1000).toISOString();
function ua168(text = 'Expected') {
  return {
    identification: { number: { default: 'UA168' } },
    airport: { origin: { code: { iata: 'TLV' } }, destination: { code: { iata: 'EWR' } } },
    time: { scheduled: { departure: dep, arrival }, estimated: {}, real: {} },
    status: { text, generic: { status: { text: 'scheduled' } } },
    aircraft: { registration: 'N123UA' },
  };
}
const fix = { reg: 'N123UA', origin: 'TLV', dest: 'EWR', seenAtMs: now * 1000, airborneAtMs: now * 1000 };
const overlay = (row, change = {}, at = now) => applySightingsToBoard(
  { dir: 'arrivals', flights: [row] }, new Map([['UA168', { ...fix, ...change }]]), at * 1000,
).flights[0];

describe('UA168 — the original arrival time passed during an interruption', () => {
  it('withholds the landing on the page, card, timeline, board, stats and alerts', () => {
    const row = ua168();
    const view = flightPageView({ status: 'ok', ident: 'UA168', leg: { row } }, now);
    expect(view.state).toBe('arrival-unconfirmed');
    expect(view.verdict.text).toContain('Arrival unconfirmed.');
    expect(view.verdict.status[0].text).toBe('Arrival unconfirmed');
    expect(view.trip.progress).toBeNull();
    expect(JSON.stringify(view.trip.steps)).not.toMatch(/landed|in the air/i);
    const status = classifySchedStatus(row, 'arrivals', now);
    expect(displayScheduleStatus(status).text).toBe('Unconfirmed');
    expect(computeScheduleStatCounts([row], { dir: 'arrivals', nowSec: now })).toMatchObject({ noUpdate: 1, presumed: 0, inAir: 0, upcoming: 0 });
    expect(observationFromBoardRow(row, status)).toBeNull();
  });
  it('uses a matching airborne fix beyond the normal +3h window and keeps that leg over tomorrow', () => {
    const row = overlay(ua168());
    expect(flightVerdict(row, now)).toMatchObject({ state: 'in-air', line: 'Headed for Newark' });
    const tomorrow = ua168();
    tomorrow.time.scheduled = { departure: dep + 24 * hour, arrival: arrival + 24 * hour };
    const delayed = { row, off: -1, schedDep: dep };
    expect(pickCurrentLeg([{ row: tomorrow, off: 0, schedDep: dep + 24 * hour }, delayed], now)).toBe(delayed);
    expect(flightVerdict(row, now + 2 * hour).state).toBe('arrival-unconfirmed');
  });
  it.each([{ origin: 'ORD' }, { dest: 'LHR' }, { reg: 'N999UA' }, { onGround: true, airborneAtMs: null },
    { airborneAtMs: (now + 900) * 1000, seenAtMs: (now + 900) * 1000 }])('rejects a contradictory or unusable fix %j', change => {
    expect(overlay(ua168(), change).live).toBeUndefined();
  });
  it('requires an actual delayed departure to extend the window and stops before the next instance', () => {
    const row = ua168();
    const check = at => overlay(row, { seenAtMs: at * 1000, airborneAtMs: at * 1000 }, at).live;
    expect(check(dep + 21 * hour)).toBeUndefined();
    row.time.real.departure = dep + 10 * hour;
    expect(check(dep + 21 * hour)).toBeDefined();
    expect(check(dep + 24 * hour)).toBeUndefined();
  });
  it('keeps a return at the gate pending until a matching new airborne observation', () => {
    const row = ua168('ReturnedToGate');
    row.time.real.departure = dep;
    expect(flightVerdict(row, now).state).toBe('gate-return');
    expect(flightVerdict(overlay(row), now).state).toBe('in-air');
    const td = { status: 'returned-to-gate', flight: 'UA168', origin: { iata: 'TLV' }, destination: { iata: 'EWR' },
      departure: { gate: { scheduled: iso(dep), actual: iso(dep) } }, arrival: { gate: { scheduled: iso(arrival) } } };
    expect(resolveLegState(td, now * 1000).phase).toBe('scheduled');
    expect(applyLegEvidence(td, { ...fix, airborneAtMs: (now - hour) * 1000 }, now * 1000)).toBe(td);
    expect(applyLegEvidence(td, fix, now * 1000).status).toBe('departed');
  });
  it('never counts a ground position at TLV as an EWR landing', () => {
    const ground = { onGround: true, lat: 32.01, lon: 34.89, dest: 'EWR', origin: 'TLV', reg: fix.reg, flightIATA: 'UA168' };
    expect(extractSightings([ground], now * 1000)[0].dest).toBe('');
    const row = overlay(ua168(), { ...ground, seenAtMs: arrival * 1000, airborneAtMs: (arrival - 600) * 1000 });
    expect(row._source.track.landed).toBeUndefined();
    const td = { departure: { gate: { actual: iso(dep) } }, origin: { iata: 'TLV' }, destination: { iata: 'EWR' } };
    expect(resolveFlightStatus(td, ground)).not.toBe('landed');
    expect(resolveFlightStatus(td, { ...ground, lat: 40.69, lon: -74.17 })).toBe('landed');
  });
  it('does not turn a closed track into a landing or borrow the next day’s departure', () => {
    const closed = { orig_icao: 'LLBG', dest_icao: 'KEWR', first_seen: iso(dep), last_seen: iso(dep + 600), flight_ended: true };
    expect(normalizeSummaryResponse({ data: [closed] }, 'UA168', now * 1000).status).toBe('unknown');
    const retry = { datetime_takeoff: iso(dep + 10 * hour) };
    const next = { datetime_takeoff: iso(dep + 24 * hour) };
    expect(pickFr24SummaryLeg([closed, next, retry], { schedDepMs: dep * 1000, nowMs: now * 1000 }).leg).toBe(retry);
  });
  it('does not refresh a stale or projected airborne position', () => {
    const f = { flightIATA: 'UA168', reg: fix.reg, alt: 11000, spd: 240 };
    expect(extractSightings([{ ...f, positionAt: (now - hour) * 1000 }], now * 1000)).toEqual([]);
    expect(extractSightings([{ ...f, positionEstimated: true }], now * 1000)).toEqual([]);
  });
  it('preserves confirmed arrival, cancellation and diversion', () => {
    const row = ua168();
    row.time.real.arrival = arrival;
    expect(flightVerdict(overlay(row), now).state).toBe('landed');
    expect(flightVerdict(overlay(ua168('Canceled')), now).state).toBe('canceled');
    const diverted = ua168();
    diverted.status.generic.status.diverted = true;
    expect(flightVerdict(overlay(diverted), now).state).toBe('diverted');
  });
});
