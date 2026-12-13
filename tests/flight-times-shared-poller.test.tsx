// @vitest-environment jsdom
/**
 * Two components poll /api/flight-times through `useFlightTimes()`: the watch-alerts provider (always
 * mounted) and My Flights (a lazy tab). The cache, the failure counters and the in-flight set are
 * module state, so the two share one poller: every mounted instance must get every answer, whoever
 * started the request. Dec 2 2026: three watched flights sat on "LOADING..." through eight good
 * answers, because only the instance that started a request was told when it landed.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FlightTimes } from '../src/app/data/types';

const api = vi.hoisted(() => ({ fetchFlightTimes: vi.fn() }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchFlightTimes: api.fetchFlightTimes,
}));

import { ApiError } from '../src/app/data/api';
import {
  __peekFlightTimesForTests,
  clearFlightTimesCache,
  useFlightTimes,
} from '../src/app/views/myflight/useFlightTimes';
import type { FlightTimesMap } from '../src/app/views/myflight/useFlightTimes';
import { flightTimesCacheTtl, flightTimesNotFoundWaitMs } from '../src/lib/watch-utils.js';

const NOW = Date.parse('2026-12-02T18:00:00Z');
const SWEEP_MS = 15000;
const X = 'UA100';
const Y = 'UA200';

/** A flight three hours from departure (the 60 s rung of the ladder); `gate` tells answers apart. */
function answer(flight: string, gate: string): FlightTimes {
  const dep = new Date(NOW + 3 * 3600_000).toISOString();
  const arr = new Date(NOW + 5 * 3600_000).toISOString();
  return {
    success: true,
    status: 'scheduled',
    cancelled: false,
    diverted: false,
    registration: `N${flight.slice(2)}UA`,
    origin: { iata: 'ORD', gate, tz: 'America/Chicago' },
    destination: { iata: 'SFO', tz: 'America/Los_Angeles' },
    departure: { gate: { scheduled: dep, estimated: '', actual: '' }, takeoff: {} },
    arrival: { gate: { scheduled: arr, estimated: '', actual: '' }, landing: {} },
  };
}

// ── Every request stays open until the test answers it ──
type Pending = { flight: string; resolve: (data: FlightTimes) => void; reject: (error: unknown) => void };
const pending: Pending[] = [];

function take(flight: string): Pending {
  const index = pending.findIndex((p) => p.flight === flight);
  if (index < 0) throw new Error(`no request open for ${flight}`);
  return pending.splice(index, 1)[0];
}

async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

async function settle(flight: string, data: FlightTimes) {
  await act(async () => {
    take(flight).resolve(data);
    await flush();
  });
}

async function fail(flight: string, error: unknown) {
  await act(async () => {
    take(flight).reject(error);
    await flush();
  });
}

// ── One hook instance, as either caller holds it ──
type Seen = { times: FlightTimesMap; refresh: () => void; renders: number };

function Probe({ flights, into }: { flights: string[]; into: Seen }) {
  const { times, refresh } = useFlightTimes(flights);
  into.times = times;
  into.refresh = refresh;
  into.renders += 1;
  return null;
}

function seen(): Seen {
  return { times: {}, refresh: () => {}, renders: 0 };
}

async function mount(flights: string[], into: Seen) {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<Probe flights={flights} into={into} />);
    await flush();
  });
  return view;
}

const callsFor = (flight: string) => api.fetchFlightTimes.mock.calls.filter(([f]) => f === flight).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
  clearFlightTimesCache();
  api.fetchFlightTimes.mockImplementation(
    (flight: string) =>
      new Promise<FlightTimes>((resolve, reject) => {
        pending.push({ flight, resolve, reject });
      }),
  );
});

afterEach(async () => {
  cleanup();
  // A request a test left open would land in the next test's cache: answer it, then say so.
  const leftOpen = pending.length;
  for (const p of pending.splice(0)) p.resolve(answer(p.flight, 'LEFT-OPEN'));
  await flush();
  const peek = __peekFlightTimesForTests();
  clearFlightTimesCache();
  vi.useRealTimers();
  vi.clearAllMocks();
  expect(leftOpen).toBe(0);
  expect(peek).toEqual({ subscribers: 0, inFlight: 0 });
});

describe('useFlightTimes: one poller shared by every mounted instance', () => {
  it('1. a second instance that mounts while the first one’s request is in flight gets the answer too', async () => {
    const a = seen();
    const b = seen();
    await mount([X], a);
    await mount([X], b);
    expect(callsFor(X)).toBe(1);

    const v1 = answer(X, 'B12');
    await settle(X, v1);

    expect(a.times[X]).toEqual({ data: v1, failures: 0 });
    expect(b.times[X]).toEqual({ data: v1, failures: 0 });
    expect(callsFor(X)).toBe(1);
  });

  it('2. after the TTL runs out, a refetch started by one instance’s sweep updates the other as well', async () => {
    const a = seen();
    const b = seen();
    const v1 = answer(X, 'B12');
    await mount([X], a);
    await settle(X, v1);
    await mount([X], b);
    expect(b.times[X].data).toBe(v1);
    expect(callsFor(X)).toBe(1);

    // To the first sweep at or past the TTL. A's timer was registered first, so A's sweep starts it.
    const ttl = flightTimesCacheTtl(v1, X, NOW);
    await act(async () => {
      vi.advanceTimersByTime(Math.ceil(ttl / SWEEP_MS) * SWEEP_MS);
      await flush();
    });
    expect(callsFor(X)).toBe(2);

    const v2 = answer(X, 'C3');
    await settle(X, v2);
    expect(a.times[X]).toEqual({ data: v2, failures: 0 });
    expect(b.times[X]).toEqual({ data: v2, failures: 0 });
  });

  it('3. a failed request started by one instance raises the failure count both of them report', async () => {
    const a = seen();
    const b = seen();
    await mount([X], a);
    await mount([X], b);

    await fail(X, new ApiError(503, '/api/flight-times → HTTP 503'));
    expect(a.times[X]).toEqual({ data: null, failures: 1 });
    expect(b.times[X]).toEqual({ data: null, failures: 1 });

    // The next sweep asks again (one request, not one per instance) and that one fails too.
    await act(async () => {
      vi.advanceTimersByTime(SWEEP_MS);
      await flush();
    });
    expect(callsFor(X)).toBe(2);
    await fail(X, new Error('network down'));
    expect(a.times[X]).toEqual({ data: null, failures: 2 });
    expect(b.times[X]).toEqual({ data: null, failures: 2 });
  });

  it('4. an instance whose list changes while its request is in flight still gets that answer', async () => {
    const a = seen();
    const view = await mount([X], a);
    await act(async () => {
      view.rerender(<Probe flights={[X, Y]} into={a} />);
      await flush();
    });
    expect(callsFor(X)).toBe(1);
    expect(callsFor(Y)).toBe(1);

    const vx = answer(X, 'B12');
    await settle(X, vx);
    expect(a.times[X]).toEqual({ data: vx, failures: 0 });
    expect(a.times[Y]).toEqual({ data: null, failures: 0 });

    const vy = answer(Y, 'F7');
    await settle(Y, vy);
    expect(a.times[X].data).toBe(vx);
    expect(a.times[Y].data).toBe(vy);
    expect(callsFor(X)).toBe(1);
  });

  it('5. refresh() on one instance does not blank the other: it keeps each answer until the new one lands', async () => {
    const a = seen();
    const b = seen();
    const x1 = answer(X, 'B12');
    const y1 = answer(Y, 'F7');
    await mount([X, Y], a);
    await settle(X, x1);
    await settle(Y, y1);
    await mount([X, Y], b);
    expect(b.times[X].data).toBe(x1);
    expect(b.times[Y].data).toBe(y1);

    await act(async () => {
      a.refresh();
      await flush();
    });
    // The instance that asked starts over, as before; the other keeps what it shows.
    expect(callsFor(X)).toBe(2);
    expect(callsFor(Y)).toBe(2);
    expect(a.times[X].data).toBeNull();
    expect(b.times[X].data).toBe(x1);
    expect(b.times[Y].data).toBe(y1);

    // X's new answer lands first: B takes it, and still shows Y's old answer, not a blank.
    const x2 = answer(X, 'C3');
    await settle(X, x2);
    expect(a.times[X].data).toBe(x2);
    expect(b.times[X].data).toBe(x2);
    expect(b.times[Y]).toEqual({ data: y1, failures: 0 });

    const y2 = answer(Y, 'F9');
    await settle(Y, y2);
    expect(a.times[Y].data).toBe(y2);
    expect(b.times[Y].data).toBe(y2);
  });

  it('5b. after refresh(), a re-ask that fails keeps the other instance’s last answer and counts the failure', async () => {
    const a = seen();
    const b = seen();
    const x1 = answer(X, 'B12');
    await mount([X], a);
    await settle(X, x1);
    await mount([X], b);

    await act(async () => {
      a.refresh();
      await flush();
    });
    await fail(X, new ApiError(502, '/api/flight-times → HTTP 502'));
    expect(a.times[X]).toEqual({ data: null, failures: 1 });
    expect(b.times[X]).toEqual({ data: x1, failures: 1 });
  });

  it('6. an unmounted instance is never updated and leaves nothing subscribed', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = seen();
    const b = seen();
    await mount([X], a);
    const viewB = await mount([X], b);
    const whileBoth = __peekFlightTimesForTests().subscribers;

    viewB.unmount();
    const rendersAtUnmount = b.renders;
    const afterUnmount = __peekFlightTimesForTests().subscribers;

    const v1 = answer(X, 'B12');
    await settle(X, v1);
    expect(a.times[X].data).toBe(v1);
    expect(b.renders).toBe(rendersAtUnmount);
    expect(b.times[X]?.data ?? null).toBeNull();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    // Each mounted instance holds one subscription, and unmounting gives it back (afterEach: zero).
    expect(whileBoth).toBe(2);
    expect(afterUnmount).toBe(1);
  });
});

// Dec 12 2026: a "not found" writes no cache entry, and the sweep asks whenever there is none, so a
// number the server does not know went back to it every 15 s for as long as a tab was open. Only a
// definite "not found" waits; a failed load (an error, a 503, no answer) is asked again exactly as
// before, on the next sweep.
describe('useFlightTimes: a "not found" waits; a failed load does not', () => {
  const notFound = () => new ApiError(404, '/api/flight-times → HTTP 404');
  const sweeps = async (n: number) => {
    await act(async () => {
      vi.advanceTimersByTime(n * SWEEP_MS);
      await flush();
    });
  };
  /** The sweeps until the next request opens, after a miss. */
  async function sweepsToNextAsk(limit = 40) {
    const before = callsFor(X);
    for (let i = 1; i <= limit; i += 1) {
      await sweeps(1);
      if (callsFor(X) > before) return i;
    }
    return -1;
  }

  it('7. the first "not found" is asked again on the next sweep, then a minute, then longer; an answer ends it', async () => {
    const a = seen();
    await mount([X], a);
    await fail(X, notFound());
    expect(await sweepsToNextAsk()).toBe(1);
    await fail(X, notFound());
    // Two misses within a sweep of each other: the card's STATUS UNAVAILABLE comes as quickly as before.
    expect(a.times[X]).toEqual({ data: null, failures: 2 });
    const minuteSweeps = Math.ceil(flightTimesNotFoundWaitMs(2, X) / SWEEP_MS);
    expect(await sweepsToNextAsk()).toBe(minuteSweeps);
    await fail(X, notFound());
    expect(await sweepsToNextAsk()).toBe(Math.ceil(flightTimesNotFoundWaitMs(3, X) / SWEEP_MS));
    const v1 = answer(X, 'B12');
    await settle(X, v1);
    expect(a.times[X]).toEqual({ data: v1, failures: 0 });
  });

  it('8. a failed load is asked again on the next sweep, every time, with or without an older answer', async () => {
    const a = seen();
    await mount([X], a);
    for (const error of [new ApiError(503, '/api/flight-times → HTTP 503'), new Error('network down'), new ApiError(500, 'x')]) {
      await fail(X, error);
      expect(await sweepsToNextAsk()).toBe(1);
    }
    const v1 = answer(X, 'B12');
    await settle(X, v1);
    // Past its TTL, a refresh that fails is asked again on the next sweep too.
    await sweeps(Math.ceil(flightTimesCacheTtl(v1, X, Date.now()) / SWEEP_MS));
    expect(callsFor(X)).toBe(5);
    await fail(X, new ApiError(503, '/api/flight-times → HTTP 503'));
    expect(await sweepsToNextAsk()).toBe(1);
    await settle(X, answer(X, 'C3'));
  });

  it('9. removing a card clears its wait: added again, it asks at once and starts with no misses', async () => {
    const a = seen();
    const view = await mount([X], a);
    await fail(X, notFound());
    await sweeps(1);
    await fail(X, notFound());
    expect(a.times[X].failures).toBe(2);
    // Removed while waiting a minute…
    await act(async () => {
      view.rerender(<Probe flights={[]} into={a} />);
      await flush();
    });
    // …and added again: asked at once, and no longer counted as failing.
    await act(async () => {
      view.rerender(<Probe flights={[X]} into={a} />);
      await flush();
    });
    expect(callsFor(X)).toBe(3);
    expect(a.times[X]).toEqual({ data: null, failures: 0 });
    await settle(X, answer(X, 'B12'));
  });
});

