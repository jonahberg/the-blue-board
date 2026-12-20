// @vitest-environment jsdom
/**
 * A schedule load that outlives its provider changes nothing.
 *
 * The provider unmounts when the dashboard's outer error boundary trips (its "Try again" mounts a
 * fresh one) and at the end of every test that renders the dashboard. A load still running then, a
 * retry waiting out its backoff or a slow board, used to carry on: more requests, then React state,
 * the equipment-swap snapshot, the watch-alert rule and a stale-board follow-up, all for a provider
 * that no longer exists. In the dashboard smoke test that late state update sometimes landed after
 * the test's document was gone, and vitest failed the run with "window is not defined".
 *
 * Runs the real ScheduleProvider with `fetch` stubbed at the network edge and the timers faked.
 */

import { act, cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScheduleProvider, boardKey, useSchedule } from '../src/app/state/schedule';
import type { ScheduleValue } from '../src/app/state/schedule';
import { UiProvider } from '../src/app/state/ui';
import { STALE_FOLLOW_UP_MS } from '../src/lib/schedule-load.js';

const observe = vi.hoisted(() => vi.fn());
vi.mock('../src/app/state/watch', () => ({
  useWatch: () => ({ watched: [{ flight: 'UA100' }], isWatched: () => true, toggle: () => {}, add: () => true }),
}));
vi.mock('../src/app/state/watch-alerts', () => ({ useWatchAlerts: () => ({ observe }) }));

/** A today board the server served stale: one watched flight, and a follow-up would be due. */
const STALE_BOARD = {
  flights: [
    {
      identification: { number: { default: 'UA100' } },
      aircraft: { model: { code: 'B738' }, registration: 'N12345' },
    },
  ],
  meta: {},
  stale: true,
};

const requests: string[] = [];
let answer: () => Promise<Response>;
const scheduleRequests = () => requests.filter((url) => url.startsWith('/api/schedule')).length;
const outage = async () => Response.json({ error: 'upstream unavailable' }, { status: 503 });

let seen: ScheduleValue | null = null;
function Probe() {
  seen = useSchedule();
  return null;
}

function mount() {
  render(
    <UiProvider>
      <ScheduleProvider>
        <Probe />
      </ScheduleProvider>
    </UiProvider>,
  );
}

/** Mount the store and start one load of ORD's departures for today; returns that load. */
function mountAndLoad(): Promise<void> {
  mount();
  let loaded!: Promise<void>;
  act(() => {
    loaded = seen!.load('ORD', 'departures', 0);
  });
  return loaded;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  requests.length = 0;
  observe.mockClear();
  localStorage.clear();
  sessionStorage.clear();
  seen = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input instanceof Request ? input.url : input));
      return answer();
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('a schedule load that outlives its provider', () => {
  it('stops retrying when the provider unmounts: one request, not three', async () => {
    answer = outage;
    const loaded = mountAndLoad();
    await vi.advanceTimersByTimeAsync(0);
    expect(scheduleRequests()).toBe(1);

    cleanup();
    await vi.advanceTimersByTimeAsync(10_000);
    await loaded;
    expect(scheduleRequests()).toBe(1);
  });

  it('a board that lands after unmount writes no swap snapshot, raises no watch alert and asks for no follow-up', async () => {
    let release!: () => void;
    answer = () => new Promise((resolve) => (release = () => resolve(Response.json(STALE_BOARD))));
    const loaded = mountAndLoad();

    cleanup();
    release();
    await vi.advanceTimersByTimeAsync(0);
    await loaded;
    expect(Object.keys(localStorage).filter((key) => key.startsWith('bb_sched_'))).toEqual([]);
    expect(observe).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(STALE_FOLLOW_UP_MS + 1000);
    expect(scheduleRequests()).toBe(1);
  });

  it('the idle warm-up stops at the hub it was on: no request for the hubs after it', async () => {
    let release!: () => void;
    answer = () => new Promise((resolve) => (release = () => resolve(Response.json(STALE_BOARD))));
    mount();
    act(() => seen!.preload());
    expect(scheduleRequests()).toBe(1);

    cleanup();
    answer = outage;
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(scheduleRequests()).toBe(1);
  });

  it('sets no React state once the page is gone, as when vitest tears a test file down', async () => {
    answer = outage;
    const loaded = mountAndLoad();
    await vi.advanceTimersByTimeAsync(0);

    cleanup();
    // What vitest's jsdom teardown does at the end of a file. React reads `window` on every state
    // update, so a late one throws "window is not defined" and the load rejects, unhandled.
    const windowGlobal = Object.getOwnPropertyDescriptor(globalThis, 'window')!;
    delete (globalThis as { window?: unknown }).window;
    try {
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(loaded).resolves.toBeUndefined();
    } finally {
      Object.defineProperty(globalThis, 'window', windowGlobal);
    }
  });
});

describe('a provider whose effects run setup, cleanup, setup', () => {
  // StrictMode does that on mount, as a remount would. The store must count itself mounted again
  // after the second setup, or every load it starts stops before its first request.
  it('still loads a board under StrictMode', async () => {
    answer = async () => Response.json({ ...STALE_BOARD, stale: false });
    render(
      <StrictMode>
        <UiProvider>
          <ScheduleProvider>
            <Probe />
          </ScheduleProvider>
        </UiProvider>
      </StrictMode>,
    );
    await act(async () => {
      await seen!.load('ORD', 'departures', 0);
    });
    expect(scheduleRequests()).toBe(1);
    expect(seen!.boards[boardKey('ORD', 'departures', 0)]?.rows).toHaveLength(1);
  });
});

describe('background connection checks', () => {
  const now = Date.parse('2026-12-20T17:00Z');
  const key = boardKey('DEN', 'departures', 0);
  beforeEach(() => {
    vi.setSystemTime(now);
    answer = async () => Response.json({ flights: STALE_BOARD.flights });
    mount();
  });

  it('shares requests, stays silent and expires five minutes after the fetch, even after a cached revisit', async () => {
    const { loadRecovery, current } = seen!;
    await act(async () => {
      await Promise.all([loadRecovery('DEN', 0), loadRecovery('DEN', 0)]);
    });
    expect(seen!.loadRecovery).toBe(loadRecovery);
    expect(seen!.current).toBe(current);
    expect(seen!.autoScroll).toBeNull();
    expect(seen!.boards[key]?.rows).toHaveLength(1);
    expect(observe).not.toHaveBeenCalled();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('bb_sched_'))).toEqual([]);

    vi.setSystemTime(now + 299_999);
    await act(() => seen!.load('DEN', 'departures', 0));
    await act(() => loadRecovery('DEN', 0));
    expect(scheduleRequests()).toBe(1);
    vi.setSystemTime(now + 300_000);
    await act(async () => {
      await Promise.all([loadRecovery('DEN', 0), seen!.load('DEN', 'departures', 0)]);
    });
    expect(scheduleRequests()).toBe(2);
    expect(seen!.boards[key].fetchedAt).toBe(now + 300_000);
  });

  it('checks the new hub day after midnight even when the last fetch was seconds ago', async () => {
    vi.setSystemTime(new Date('2026-12-21T06:59:59Z'));
    await act(() => seen!.loadRecovery('DEN', 0));
    const yesterday = seen!.boards[key].dayStartSec;
    vi.setSystemTime(new Date('2026-12-21T07:00:00Z'));
    await act(() => seen!.loadRecovery('DEN', 0));
    expect(seen!.boards[key].dayStartSec).toBe(yesterday + 86400);
    expect(scheduleRequests()).toBe(2);
  });

  it('rejects unavailable boards without losing prior rows or surfacing foreground errors', async () => {
    const tomorrow = boardKey('DEN', 'departures', 1);
    await act(() => seen!.loadRecovery('DEN', 1));
    const good = seen!.boards[tomorrow];
    vi.setSystemTime(now + 300_000);
    answer = async () => Response.json({ flights: [], partial: true, meta: { providerDeferred: true } });
    await expect(seen!.loadRecovery('DEN', 1)).rejects.toThrow('Departure board unavailable');
    answer = outage;
    await expect(seen!.loadRecovery('DEN', 1)).rejects.toThrow('Schedule API 503');
    expect(seen!.boards[tomorrow]).toBe(good);
    expect(seen!.errors).toEqual({});
    expect(scheduleRequests()).toBe(3);
  });
});
