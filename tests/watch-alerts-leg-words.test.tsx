// @vitest-environment jsdom
/**
 * The route an in-tab alert line names, as on the live site (Dec 2026).
 *
 * UA1872 flies MCO→IAH, then IAH→MSP. The alert line names the observation's own route (the board
 * row's airports, or the /api/flight-times answer's) when it has both; when it has none, the route
 * the watch was saved with. That fallback is kept as the live site has it: it is right for a
 * one-leg flight, and can name the other leg of a two-leg number. Which alerts fire, and when, is
 * pinned by tests/my-flights-day.test.tsx.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WatchedFlight } from '../src/app/data/types';

const ui = vi.hoisted(() => ({ announce: vi.fn(), select: vi.fn(), showBmacToast: vi.fn() }));
vi.mock('../src/app/state/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/ui')>()),
  useUi: () => ui,
}));
vi.mock('../src/app/state/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/feed')>()),
  useFeed: () => ({ flights: [] }),
}));
const api = vi.hoisted(() => ({ fetchFlightTimes: vi.fn() }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchPushConfig: async () => ({ configured: false }),
  postPushSubscribe: async () => ({ success: true }),
  fetchFlightTimes: api.fetchFlightTimes,
}));

import { WatchProvider } from '../src/app/state/watch';
import { WatchAlertsProvider, useWatchAlerts } from '../src/app/state/watch-alerts';
import type { WatchAlertsValue } from '../src/app/state/watch-alerts';
import { clearFlightTimesCache } from '../src/app/views/myflight/useFlightTimes';

const KEY = 'bb_watched_flights';
const LEG1_DEP = Math.floor(Date.now() / 1000) - 3 * 3600;
const iso = (sec: number) => new Date(sec * 1000).toISOString();

/** The number's answer: leg 1, MCO→IAH, landed. */
function leg1Landed() {
  return {
    success: true, flight: 'UA1872', status: 'landed', cancelled: false, diverted: false,
    origin: { iata: 'MCO', gate: 'MCO7', tz: 'America/New_York' }, destination: { iata: 'IAH', tz: 'America/Chicago' },
    departure: { gate: { scheduled: iso(LEG1_DEP), estimated: '', actual: iso(LEG1_DEP + 300) }, takeoff: {} },
    arrival: { gate: { scheduled: iso(LEG1_DEP + 9600), estimated: '', actual: iso(LEG1_DEP + 9300) }, landing: {} },
    registration: 'N12345',
  };
}

function Probe({ into }: { into: { current: WatchAlertsValue | null } }) {
  into.current = useWatchAlerts();
  return null;
}

async function mount(saved: WatchedFlight) {
  localStorage.setItem(KEY, JSON.stringify([saved]));
  const handle: { current: WatchAlertsValue | null } = { current: null };
  await act(async () => {
    render(
      <WatchProvider>
        <WatchAlertsProvider>
          <Probe into={handle} />
        </WatchAlertsProvider>
      </WatchProvider>,
    );
  });
  await act(async () => { await Promise.resolve(); });
  return handle;
}

/** A Schedule-board observation of UA1872's leg 1 departing, with `route` as the row gives it. */
const departed = (route: string) => ({ flight: 'UA1872', phase: 'departed' as const, key: 'departed', text: 'Departed', dep: LEG1_DEP, delayMin: 5, route });

beforeEach(() => {
  localStorage.clear();
  clearFlightTimesCache();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('the route an in-tab alert names, as on the live site', () => {
  it('the polling path: a watch saved IAH→MSP, answered about MCO→IAH landing, says MCO→IAH', async () => {
    api.fetchFlightTimes.mockResolvedValue(leg1Landed());
    const handle = await mount({ flight: 'UA1872', route: 'IAH→MSP', status: 'En Route', ts: Date.now(), dep: LEG1_DEP });
    expect(ui.announce).toHaveBeenCalledTimes(1);
    expect(ui.announce).toHaveBeenCalledWith('🔔 UA1872 MCO→IAH: Landed (was: En Route)');
    expect(handle.current?.alert?.message).toBe('🔔 UA1872 MCO→IAH: Landed (was: En Route)');
  });

  it('a board row about MCO→IAH, for a watch saved IAH→MSP, says MCO→IAH', async () => {
    api.fetchFlightTimes.mockImplementation(() => new Promise(() => {}));
    const handle = await mount({ flight: 'UA1872', route: 'IAH→MSP', status: 'Scheduled', ts: Date.now() });
    await act(async () => {
      handle.current?.observe([departed('MCO→IAH')]);
    });
    expect(ui.announce.mock.calls).toEqual([['🔔 UA1872 MCO→IAH: Departed (was: Scheduled)']]);
  });

  it('an observation that names no airports falls back to the saved route', async () => {
    api.fetchFlightTimes.mockImplementation(() => new Promise(() => {}));
    const handle = await mount({ flight: 'UA1872', route: 'IAH→MSP', status: 'Scheduled', ts: Date.now() });
    await act(async () => {
      handle.current?.observe([departed('')]);
    });
    expect(ui.announce.mock.calls).toEqual([['🔔 UA1872 IAH→MSP: Departed (was: Scheduled)']]);
    expect(handle.current?.alert?.message).toBe('🔔 UA1872 IAH→MSP: Departed (was: Scheduled)');
    expect((JSON.parse(localStorage.getItem(KEY) || '[]') as WatchedFlight[])[0]).toMatchObject({ route: 'IAH→MSP', status: 'Departed', dep: LEG1_DEP });
  });

  it('…including a saved route with an end unknown', async () => {
    api.fetchFlightTimes.mockImplementation(() => new Promise(() => {}));
    const handle = await mount({ flight: 'UA1872', route: 'DEN→?', status: 'Scheduled', ts: Date.now() });
    await act(async () => {
      handle.current?.observe([departed('')]);
    });
    expect(ui.announce.mock.calls).toEqual([['🔔 UA1872 DEN→?: Departed (was: Scheduled)']]);
  });

  it('no airports and no saved route: no route', async () => {
    api.fetchFlightTimes.mockImplementation(() => new Promise(() => {}));
    const handle = await mount({ flight: 'UA1872', route: '', status: 'Scheduled', ts: Date.now() });
    await act(async () => {
      handle.current?.observe([departed('')]);
    });
    expect(ui.announce.mock.calls).toEqual([['🔔 UA1872: Departed (was: Scheduled)']]);
  });
});
