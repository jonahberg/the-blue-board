// @vitest-environment jsdom
/**
 * An old board the page asked for is asked for again, and once more if that answer is still old (F16).
 *
 * Why two re-requests: /api/schedule sends an old board with `s-maxage=60,
 * stale-while-revalidate=600`. The page's re-request 75 s later therefore gets the CDN's old copy
 * again, and it is that request which makes the CDN fetch the fresh one in the background. One
 * more request, shortly after, collects it. Before this the page stopped after the first
 * re-request, so the viewer kept the old board until a reload.
 *
 * The real ScheduleProvider on the real UiProvider, with the schedule API stubbed to hand out a
 * queue of answers for today's Chicago departures, and fake timers. Not covered: the CDN itself.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScheduleProvider, boardKey, useSchedule } from '../src/app/state/schedule';
import type { ScheduleValue } from '../src/app/state/schedule';
import { UiProvider } from '../src/app/state/ui';
import { STALE_FOLLOW_UP_MS, STALE_SECOND_FOLLOW_UP_MS } from '../src/lib/schedule-load.js';

const api = vi.hoisted(() => ({
  /** Answers handed out in order; an Error is a rejected request. */
  answers: [] as unknown[],
  /** When set, every request is rejected with it. */
  failWith: null as Error | null,
  calls: [] as { hub: string; dir: string; timestamp: number }[],
}));

vi.mock('../src/app/state/watch', () => ({
  useWatch: () => ({ watched: [], isWatched: () => false, toggle: () => {}, add: () => true }),
}));
vi.mock('../src/app/state/watch-alerts', () => ({ useWatchAlerts: () => ({ observe: () => {} }) }));
vi.mock('../src/app/state/irops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/irops')>()),
  useIrops: () => ({ data: null, hubRates: {} }),
}));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchSchedule: (params: { hub: string; dir: string; timestamp: number }) => {
    api.calls.push(params);
    // The store also preloads other hubs' boards in the background. Those get an empty fresh
    // board; only the board under test draws on the queue.
    if (params.hub !== 'ORD' || params.dir !== 'departures') {
      return Promise.resolve({ flights: [], meta: { generatedAt: Math.floor(Date.now() / 1000), dataAge: 0 } });
    }
    if (api.failWith) return Promise.reject(api.failWith);
    const next = api.answers.shift();
    if (!next) return Promise.reject(new Error('the test queued no answer for this request'));
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  },
}));

const KEY = boardKey('ORD', 'departures', 0);
const HOUR = 3600;

/** A board built 16 hours ago and flagged stale, as the server sends a stored copy. */
function oldBoard(flight = 'UA100') {
  return {
    flights: [row(flight)],
    cached: true,
    stale: true,
    meta: { generatedAt: Math.floor(Date.now() / 1000) - 16 * HOUR, dataAge: 16 * HOUR },
  };
}

/** A board built seconds ago. */
function freshBoard(flight = 'UA200') {
  return {
    flights: [row(flight)],
    meta: { generatedAt: Math.floor(Date.now() / 1000) - 5, dataAge: 5 },
  };
}

function row(flight: string) {
  const departure = Math.floor(Date.now() / 1000) + 2 * HOUR;
  return {
    identification: { number: { default: flight } },
    status: { text: 'Scheduled' },
    aircraft: { model: { code: 'B738', text: 'B738' } },
    airport: { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: 'MSP' } } },
    time: { scheduled: { departure, arrival: departure + 2 * HOUR } },
  };
}

const seen: { schedule: ScheduleValue | null } = { schedule: null };

function Probe() {
  seen.schedule = useSchedule();
  return null;
}

/** Mount the store and load today's Chicago departures, as opening the Schedule tab does. */
async function openBoard() {
  render(
    <UiProvider>
      <ScheduleProvider defaultHub="ORD">
        <Probe />
      </ScheduleProvider>
    </UiProvider>,
  );
  await act(async () => {
    await seen.schedule!.load('ORD', 'departures', 0);
  });
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const requests = () => api.calls.filter((call) => call.hub === 'ORD' && call.dir === 'departures').length;
const shown = () => seen.schedule!.boards[KEY];
const firstFlight = () =>
  (shown()?.rows[0] as { identification?: { number?: { default?: string } } } | undefined)?.identification?.number?.default;

beforeEach(() => {
  vi.useFakeTimers();
  // Mid-afternoon at Chicago, so the board asked for is the hub's today.
  vi.setSystemTime(new Date('2026-12-11T21:00:00Z'));
  api.answers = [];
  api.failWith = null;
  api.calls = [];
  seen.schedule = null;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('an old board is asked for again, and once more if it is still old (F16)', () => {
  it('old, then old again, then fresh: three requests, and the fresh board ends on screen', async () => {
    api.answers = [oldBoard(), oldBoard(), freshBoard()];
    await openBoard();
    expect(requests()).toBe(1);
    expect(shown().stale).toBe(true);

    await wait(STALE_FOLLOW_UP_MS - 1000);
    expect(requests()).toBe(1);
    await wait(1000);
    expect(requests()).toBe(2);
    expect(shown().stale).toBe(true);

    await wait(STALE_SECOND_FOLLOW_UP_MS - 1000);
    expect(requests()).toBe(2);
    await wait(1000);
    expect(requests()).toBe(3);
    expect(shown().stale).toBe(false);
    expect(firstFlight()).toBe('UA200');

    await wait(30 * 60_000);
    expect(requests()).toBe(3);
  });

  it('old, then fresh: two requests and no third', async () => {
    api.answers = [oldBoard(), freshBoard()];
    await openBoard();
    await wait(STALE_FOLLOW_UP_MS);
    expect(requests()).toBe(2);
    expect(shown().stale).toBe(false);

    await wait(30 * 60_000);
    expect(requests()).toBe(2);
  });

  it('old three times running: stops at three requests', async () => {
    api.answers = [oldBoard(), oldBoard(), oldBoard(), oldBoard(), oldBoard()];
    await openBoard();
    await wait(STALE_FOLLOW_UP_MS);
    await wait(STALE_SECOND_FOLLOW_UP_MS);
    expect(requests()).toBe(3);
    expect(shown().stale).toBe(true);

    await wait(30 * 60_000);
    expect(requests()).toBe(3);
  });

  it('a fresh board is not asked for again', async () => {
    api.answers = [freshBoard()];
    await openBoard();
    await wait(30 * 60_000);
    expect(requests()).toBe(1);
  });

  it('a re-request that fails leaves the old board on screen, with no error in its place', async () => {
    api.answers = [oldBoard('UA100')];
    await openBoard();
    expect(firstFlight()).toBe('UA100');

    api.failWith = new Error('Schedule API 502');
    // The re-request, then its two retries (1 s and 2 s apart).
    await wait(STALE_FOLLOW_UP_MS + 10_000);
    expect(requests()).toBeGreaterThan(1);
    expect(seen.schedule!.errors[KEY]).toBeUndefined();
    expect(firstFlight()).toBe('UA100');
    expect(seen.schedule!.loading[KEY]).toBeUndefined();
  });

  it('a first load that fails still shows its error', async () => {
    api.failWith = new Error('Schedule API 502');
    render(
      <UiProvider>
        <ScheduleProvider defaultHub="ORD">
          <Probe />
        </ScheduleProvider>
      </UiProvider>,
    );
    let done = false;
    await act(async () => {
      void seen.schedule!.load('ORD', 'departures', 0).then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(done).toBe(true);
    expect(seen.schedule!.errors[KEY]).toBe('Schedule API 502');
  });
});
