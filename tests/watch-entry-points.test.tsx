// @vitest-environment jsdom
/**
 * Guard (Dec 12 2026): every watch follows its flight number, as the live site's always have.
 *
 * Each way into the watch list (a Schedule-board row, the flight sheet, which the search palette also
 * opens, the flight page's "Watch this flight" link with its departure, a link with the flight alone,
 * and My Flights' quick add) is called here the way that place calls it (the call sites are pinned
 * in their own tests: schedule-arrival-reset, flight-sheet, deep-links, my-flights-view). What is
 * stored is exactly what the live site stores, and the request the always-mounted alerts poller then
 * makes is the live site's: the flight number and nothing else.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ui = vi.hoisted(() => ({ announce: vi.fn(), select: vi.fn(), showBmacToast: vi.fn() }));
vi.mock('../src/app/state/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/ui')>()),
  useUi: () => ui,
}));
vi.mock('../src/app/state/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/feed')>()),
  useFeed: () => ({ flights: [] }),
}));

import { WatchProvider, useWatch } from '../src/app/state/watch';
import type { WatchValue } from '../src/app/state/watch';
import { WatchAlertsProvider } from '../src/app/state/watch-alerts';
import { clearFlightTimesCache } from '../src/app/views/myflight/useFlightTimes';

const KEY = 'bb_watched_flights';
const requests: string[] = [];

function Probe({ into }: { into: { current: WatchValue | null } }) {
  into.current = useWatch();
  return null;
}

beforeEach(() => {
  localStorage.clear();
  clearFlightTimesCache();
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/flight-times')) {
        requests.push(url);
        return new Response(JSON.stringify({ success: false, error: 'No flight data available' }), { status: 404 });
      }
      if (url.startsWith('/api/push-subscribe')) return new Response(JSON.stringify({ configured: false }), { status: 200 });
      return new Response('{}', { status: 503 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearFlightTimesCache();
  localStorage.clear();
});

describe('adding a watch, every way in, stores and asks exactly what the live site does', () => {
  it('the stored fields, and the one request per flight: its number only', async () => {
    const handle: { current: WatchValue | null } = { current: null };
    await act(async () => {
      render(
        <WatchProvider>
          <WatchAlertsProvider>
            <Probe into={handle} />
          </WatchAlertsProvider>
        </WatchProvider>,
      );
    });
    const dep = Math.floor(Date.now() / 1000) + 6 * 3600;
    await act(async () => {
      handle.current!.toggle('UA211', 'DEN→LAX', 'Scheduled'); // a Schedule-board row
      handle.current!.toggle('UA2106', 'ORD→SFO', 'airborne'); // the flight sheet
      handle.current!.add('UA929', 'ORD→LHR', '', dep); // the flight page's link, with its departure
      handle.current!.add('UA1', '', '', 0); // a link with the flight alone
      handle.current!.toggle('UA300', '', ''); // quick add
    });
    await act(async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });

    const stored = JSON.parse(localStorage.getItem(KEY) || '[]') as Array<Record<string, unknown>>;
    const shape = Object.fromEntries(stored.map((entry) => [entry.flight, Object.keys(entry).sort()]));
    expect(shape).toEqual({
      UA211: ['flight', 'route', 'status', 'ts'],
      UA2106: ['flight', 'route', 'status', 'ts'],
      UA929: ['dep', 'flight', 'route', 'status', 'ts'],
      UA1: ['flight', 'route', 'status', 'ts'],
      UA300: ['flight', 'route', 'status', 'ts'],
    });
    expect(stored.find((entry) => entry.flight === 'UA929')).toMatchObject({ route: 'ORD→LHR', status: '', dep });

    expect([...new Set(requests)].sort()).toEqual([
      '/api/flight-times?flight=UA1',
      '/api/flight-times?flight=UA2106',
      '/api/flight-times?flight=UA211',
      '/api/flight-times?flight=UA300',
      '/api/flight-times?flight=UA929',
    ]);
  });
});
