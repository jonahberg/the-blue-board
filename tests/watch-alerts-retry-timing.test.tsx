// @vitest-environment jsdom
/**
 * A "not found" never makes an alert for a flight that exists later than on the live site (Dec 12
 * 2026 review).
 *
 * UA3333 flies MCO→AUS (no board lists it), then AUS→IAH. The visitor watched AUS→IAH from its
 * flight page. By number, the server answers about the first leg while something tracks it, then
 * "not found", and the card's wait after "not found" grows. At 18:10 the second leg takes off: the
 * live feed shows the aircraft airborne out of Austin, so the card asks for the leg departing Austin
 * (the live-leg retry, `from=AUS`) and its answer raises "Departed". That retry, and the alert, must
 * come on the live site's timing whatever wait the number-only "not found" has built.
 *
 * The expected times are the live code's: this file passes against the live hook unchanged.
 */

import { act, cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FlightTimes } from '../src/app/data/types';

const ui = vi.hoisted(() => ({ announce: vi.fn(), select: vi.fn(), showBmacToast: vi.fn() }));
vi.mock('../src/app/state/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/ui')>()),
  useUi: () => ui,
}));
const feed = vi.hoisted(() => ({ flights: [] as unknown[] }));
vi.mock('../src/app/state/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/feed')>()),
  useFeed: () => ({ flights: feed.flights }),
}));
const api = vi.hoisted(() => ({ fetchFlightTimes: vi.fn() }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchPushConfig: async () => ({ configured: false }),
  postPushSubscribe: async () => ({ success: true }),
  fetchFlightTimes: api.fetchFlightTimes,
}));

import { ApiError } from '../src/app/data/api';
import { WatchProvider } from '../src/app/state/watch';
import { WatchAlertsProvider } from '../src/app/state/watch-alerts';
import { clearFlightTimesCache } from '../src/app/views/myflight/useFlightTimes';

const KEY = 'bb_watched_flights';
const at = (hhmm: string) => Date.parse(`2026-12-12T${hhmm}:00Z`);
const iso = (ms: number) => new Date(ms).toISOString();
const LEG1 = { from: 'MCO', to: 'AUS', dep: at('15:00'), arr: at('17:30') };
const LEG2 = { from: 'AUS', to: 'IAH', dep: at('18:10'), arr: at('19:20') };

function payload(leg: typeof LEG1, nowMs: number): FlightTimes {
  const departed = nowMs >= leg.dep;
  const landed = nowMs >= leg.arr;
  return {
    success: true,
    flight: 'UA3333',
    status: landed ? 'landed' : departed ? 'departed' : 'scheduled',
    cancelled: false,
    diverted: false,
    origin: { iata: leg.from, gate: '', tz: 'America/Chicago' },
    destination: { iata: leg.to, tz: 'America/Chicago' },
    departure: { gate: { scheduled: iso(leg.dep), estimated: '', actual: departed ? iso(leg.dep) : '' }, takeoff: {} },
    arrival: { gate: { scheduled: iso(leg.arr), estimated: '', actual: landed ? iso(leg.arr) : '' }, landing: {} },
  } as FlightTimes;
}

/** The aircraft as the live feed sees it: airborne on leg 1, on the ground at Austin, then on leg 2. */
function liveFeedAt(nowMs: number) {
  const row = (leg: typeof LEG1, onGround: boolean) => ({
    flightIATA: 'UA3333', callsign: 'UAL3333', origin: leg.from, dest: leg.to, onGround,
    alt: onGround ? 0 : 9000, spd: onGround ? 5 : 220, lat: 30.19, lon: -97.67, reg: 'N33333',
  });
  if (nowMs >= LEG1.dep && nowMs < LEG1.arr) return [row(LEG1, false)];
  if (nowMs >= LEG2.dep && nowMs < LEG2.arr) return [row(LEG2, false)];
  return [];
}

let bump: () => void = () => {};
function Shell() {
  const [, setTick] = useState(0);
  bump = () => setTick((n) => n + 1);
  return (
    <WatchProvider>
      <WatchAlertsProvider>{null}</WatchAlertsProvider>
    </WatchProvider>
  );
}

async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: at('15:00') });
  localStorage.clear();
  clearFlightTimesCache();
  vi.clearAllMocks();
  // By number: the first leg while it is tracked, then "not found" from 17:00 (nothing lists it).
  api.fetchFlightTimes.mockImplementation(async (_flight: string, _signal?: AbortSignal, from?: string) => {
    const now = Date.now();
    if (from === 'AUS') return payload(LEG2, now);
    if (from) throw new ApiError(404, '/api/flight-times → HTTP 404');
    if (now < at('17:00')) return payload(LEG1, now);
    throw new ApiError(404, '/api/flight-times → HTTP 404');
  });
});

afterEach(() => {
  cleanup();
  clearFlightTimesCache();
  vi.useRealTimers();
  localStorage.clear();
});

describe('the live-leg retry and its alert run on the live site\'s timing', () => {
  it('a "not found" by number does not hold the retry for the leg in the air, nor its Departed alert', async () => {
    // Watched from the second leg's flight page: its route and departure.
    localStorage.setItem(KEY, JSON.stringify([{ flight: 'UA3333', route: 'AUS→IAH', status: 'Scheduled', ts: at('14:00'), dep: LEG2.dep / 1000 }]));
    feed.flights = liveFeedAt(Date.now());
    await act(async () => {
      render(<Shell />);
      await flush();
    });
    const announced: string[] = [];
    const retries: string[] = [];
    while (Date.now() < at('18:20')) {
      await act(async () => {
        vi.advanceTimersByTime(15000);
        feed.flights = liveFeedAt(Date.now());
        bump();
        await flush();
      });
      const clock = new Date(Date.now()).toISOString().slice(11, 19);
      for (const call of ui.announce.mock.calls.splice(0)) announced.push(`${clock} ${String(call[0])}`);
      for (const call of api.fetchFlightTimes.mock.calls.splice(0)) if (call[2] === 'AUS') retries.push(clock);
    }
    // The first sweep after the second leg takes off asks for it, and the alert follows at once.
    expect(retries[0]).toBe('18:10:15');
    expect(announced).toEqual(['18:10:15 🔔 UA3333 AUS→IAH: Departed (was: Scheduled)']);
  });
});

describe('a "not found" answer to the live-leg retry neither counts nor holds the number', () => {
  it('the number-only refreshes keep the live site\'s times while the retry keeps getting "not found"', async () => {
    // By number: an earlier leg, landed (re-asked every five minutes). The live feed shows the aircraft
    // airborne on a leg out of Denver that nothing lists, so the retry asks `from=DEN` and gets 404.
    const landed = { from: 'MCO', to: 'AUS', dep: at('12:00'), arr: at('14:00') };
    api.fetchFlightTimes.mockImplementation(async (_flight: string, _signal?: AbortSignal, from?: string) => {
      if (from) throw new ApiError(404, '/api/flight-times → HTTP 404');
      return payload(landed, Date.now());
    });
    const airborne = [{ flightIATA: 'UA3333', callsign: 'UAL3333', origin: 'DEN', dest: 'SLC', onGround: false, alt: 9000, spd: 220, lat: 40, lon: -108, reg: 'N33333' }];
    localStorage.setItem(KEY, JSON.stringify([{ flight: 'UA3333', route: 'MCO→AUS', status: 'Landed', ts: at('14:00') }]));
    feed.flights = airborne;
    await act(async () => {
      render(<Shell />);
      await flush();
    });
    const asks: string[] = [];
    const record = () => {
      const clock = new Date(Date.now()).toISOString().slice(11, 19);
      for (const call of api.fetchFlightTimes.mock.calls.splice(0)) asks.push(`${clock} ${call[2] ? `from=${call[2]}` : 'number'}`);
    };
    record();
    while (Date.now() < at('15:30')) {
      await act(async () => {
        vi.advanceTimersByTime(15000);
        bump();
        await flush();
      });
      record();
    }
    expect(asks).toEqual(LIVE_ASKS);
  });
});

/** The live code's requests for this half hour (this file, run against the live hook). */
const LIVE_ASKS: string[] = [
  '15:00:00 number',
  '15:00:15 from=DEN',
  '15:05:15 from=DEN',
  '15:05:30 number',
  '15:10:15 from=DEN',
  '15:10:45 number',
  '15:15:15 from=DEN',
  '15:16:00 number',
  '15:20:15 from=DEN',
  '15:21:15 number',
  '15:25:15 from=DEN',
  '15:26:30 number',
];

