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
 * The last request is there only to collect the fresh board. Its answer goes on screen only when
 * it is that; a partial, empty or still-old answer is dropped, and the page (board, errors and its
 * own cache of answers) stays as the request before left it.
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

/** A complete board built `hours` ago and flagged stale, as the server sends a stored copy. */
function oldBoard(flight = 'UA100', hours = 16) {
  return {
    flights: [row(flight)],
    cached: true,
    stale: true,
    meta: { generatedAt: Math.floor(Date.now() / 1000) - hours * HOUR, dataAge: hours * HOUR },
  };
}

/** A complete board built seconds ago. */
function freshBoard(flight = 'UA200') {
  return {
    flights: [row(flight)],
    meta: { generatedAt: Math.floor(Date.now() / 1000) - 5, dataAge: 5 },
  };
}

/** A board that lost some of its pages: current, but only part of the day. */
function partialBoard(flight = 'UA300') {
  return {
    flights: [row(flight)],
    partial: true,
    stale: true,
    total: 1,
    meta: { generatedAt: Math.floor(Date.now() / 1000) - 5, dataAge: 5, partialReason: 'pages_failed' },
  };
}

/** The provider's first page failed and nothing came back. */
function emptyAnswer() {
  return {
    flights: [],
    partial: true,
    stale: true,
    total: 0,
    meta: { generatedAt: Math.floor(Date.now() / 1000) - 5, dataAge: 5, partialReason: 'first_page_failed' },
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

function mount() {
  render(
    <UiProvider>
      <ScheduleProvider defaultHub="ORD">
        <Probe />
      </ScheduleProvider>
    </UiProvider>,
  );
}

/** Load today's Chicago departures, as opening the Schedule tab does. */
async function loadBoard() {
  await act(async () => {
    await seen.schedule!.load('ORD', 'departures', 0);
  });
}

async function openBoard() {
  mount();
  await loadBoard();
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Both re-requests, with room for the first one's retries. */
async function waitOutBothReasks() {
  await wait(STALE_FOLLOW_UP_MS + 5000);
  await wait(STALE_SECOND_FOLLOW_UP_MS + 5000);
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
    mount();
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

describe('the last request only ever swaps in the fresh, complete board (F16)', () => {
  it('a partial third answer is dropped: the complete board stays, and it is asked for once, not retried', async () => {
    api.answers = [oldBoard('UA100'), oldBoard('UA100'), partialBoard('UA300'), partialBoard('UA300'), partialBoard('UA300')];
    await openBoard();
    await waitOutBothReasks();
    await wait(60_000);

    expect(requests()).toBe(3);
    expect(firstFlight()).toBe('UA100');
    expect(shown().partial).toBe(false);
    expect(seen.schedule!.errors[KEY]).toBeUndefined();
    expect(seen.schedule!.loading[KEY]).toBeUndefined();
  });

  it('an empty third answer is dropped: the rows stay', async () => {
    api.answers = [oldBoard('UA100'), oldBoard('UA100'), emptyAnswer()];
    await openBoard();
    await waitOutBothReasks();

    expect(requests()).toBe(3);
    expect(shown().rows).toHaveLength(1);
    expect(firstFlight()).toBe('UA100');
  });

  it('a third answer that is complete but older than the board on screen is dropped', async () => {
    api.answers = [oldBoard('UA100', 16), oldBoard('UA100', 16), oldBoard('UA050', 20)];
    await openBoard();
    await waitOutBothReasks();

    expect(requests()).toBe(3);
    expect(firstFlight()).toBe('UA100');
  });

  it("after a dropped third answer the page's own cache still holds the second answer", async () => {
    api.answers = [oldBoard('UA100'), oldBoard('UA150'), oldBoard('UA050', 20)];
    await openBoard();
    await waitOutBothReasks();
    expect(requests()).toBe(3);
    expect(firstFlight()).toBe('UA150');

    // Asking the store for the board again is answered from its cache, with no request.
    await loadBoard();
    expect(requests()).toBe(3);
    expect(firstFlight()).toBe('UA150');
  });

  it('a third request that fails is one attempt, changes nothing, and leaves the cache as it was', async () => {
    api.answers = [oldBoard('UA100'), oldBoard('UA150')];
    await openBoard();
    await wait(STALE_FOLLOW_UP_MS + 5000);
    expect(requests()).toBe(2);

    api.failWith = new Error('Schedule API 502');
    await wait(STALE_SECOND_FOLLOW_UP_MS + 20_000);
    expect(requests()).toBe(3);
    expect(seen.schedule!.errors[KEY]).toBeUndefined();
    expect(firstFlight()).toBe('UA150');

    api.failWith = null;
    await loadBoard();
    expect(requests()).toBe(3);
    expect(firstFlight()).toBe('UA150');
  });

  it('the second answer is put on screen as it always was, even when it is partial', async () => {
    api.answers = [oldBoard('UA100'), partialBoard('UA300'), partialBoard('UA300'), partialBoard('UA300')];
    await openBoard();
    // The re-request and its two retries of a partial answer (1 s and 2 s apart).
    await wait(STALE_FOLLOW_UP_MS + 5000);

    expect(requests()).toBe(4);
    expect(firstFlight()).toBe('UA300');
    expect(shown().partial).toBe(true);
  });
});
