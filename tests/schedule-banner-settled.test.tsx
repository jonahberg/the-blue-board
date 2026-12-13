// @vitest-environment jsdom
/**
 * The Schedule board's staleness banner is an alert region (`role="alert"`): a screen reader
 * re-reads it whenever its text changes, and in production the view re-renders every second (the
 * live feed's countdown rides in its context). So the banner's words and tone are settled once,
 * when the board is shown, and stay byte-identical while that board stays on screen. The quiet
 * "data as of" label is not an alert and may follow the clock.
 *
 * Runs the real ScheduleView on the real UiProvider and ScheduleProvider; the schedule API is
 * stubbed and only the clock (`Date`) is faked, moved a minute at a time with a re-render after
 * each step.
 */

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 20_000 });

import { TooltipProvider } from '@/components/ui/tooltip';
import { FollowProvider } from '../src/app/state/follow-link';
import { ScheduleProvider } from '../src/app/state/schedule';
import { UiProvider } from '../src/app/state/ui';
import ScheduleView from '../src/app/views/ScheduleView';

vi.mock('../src/lib/view-tracking.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/view-tracking.js')>()),
  trackTabOpen: () => true,
  trackHubView: () => true,
}));
vi.mock('../src/app/state/watch', () => ({
  useWatch: () => ({ watched: [], isWatched: () => false, toggle: () => {}, add: () => true }),
}));
vi.mock('../src/app/state/watch-alerts', () => ({ useWatchAlerts: () => ({ observe: () => {} }) }));
vi.mock('../src/app/state/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/feed')>()),
  useFeed: () => ({ flights: [], lastGoodTs: null, lookupReg: () => null }),
}));
vi.mock('../src/app/state/fleet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/fleet')>()),
  useFleet: () => FLEET,
}));
vi.mock('../src/app/state/weather', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/weather')>()),
  useWeather: () => ({ faaIndex: {}, weatherOpsByHub: {}, nas: null }),
}));
vi.mock('../src/app/state/irops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/irops')>()),
  useIrops: () => ({ data: null, hubRates: {} }),
}));

/** The board the stubbed API serves. */
const api = vi.hoisted(() => ({ response: {} as Record<string, unknown> }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchSchedule: () => Promise.resolve(api.response),
}));

const FLEET = vi.hoisted(() => ({
  fleetDb: [],
  fleetByReg: {},
  starlink: { tails: new Set<string>(), flightsByTail: {}, stats: null, aircraft: [], lastUpdated: null, syncedAt: null, degraded: false },
  fleetSummary: null,
  special: new Map(),
  loading: false,
  loadFailed: false,
  retry: () => {},
  expressDb: [],
  expressByReg: {},
  expressStatus: 'ready',
}));

const NOW_MS = Date.parse('2026-12-12T21:00:00Z'); // 3 PM at ORD, after its 06:00 rollover
const MIN = 60_000;

function tree() {
  return (
    <UiProvider>
      <ScheduleProvider>
        <FollowProvider>
          <TooltipProvider>
            <ScheduleView />
          </TooltipProvider>
        </FollowProvider>
      </ScheduleProvider>
    </UiProvider>
  );
}

async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
  }
}

/** What a screen reader and a sighted reader get from the banner: its words and its tone classes. */
function banner(): string | null {
  const alerts = screen.queryAllByRole('alert');
  return alerts.length ? alerts.map((el) => `${el.className} | ${el.textContent}`).join(' || ') : null;
}

/**
 * Serve a board built `ageMin` minutes before now, show it, then move the clock a minute at a time
 * for `minutes` minutes, re-rendering after each step. Returns the banner at every step.
 */
async function watchBoard(board: Record<string, unknown>, ageMin: number, minutes = 30) {
  api.response = {
    flights: [],
    ...board,
    meta: { generatedAt: Math.floor((NOW_MS - ageMin * MIN) / 1000), dataAge: 60 },
  };
  const view = render(tree());
  await settle();
  const seen = [banner()];
  const chip = [screen.queryByTestId('sched-age-chip')?.textContent ?? null];
  for (let m = 1; m <= minutes; m += 1) {
    vi.setSystemTime(NOW_MS + m * MIN);
    act(() => view.rerender(tree()));
    seen.push(banner());
    chip.push(screen.queryByTestId('sched-age-chip')?.textContent ?? null);
  }
  return { seen, chip };
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
  Element.prototype.scrollTo ??= vi.fn() as unknown as typeof Element.prototype.scrollTo;
  window.HTMLElement.prototype.hasPointerCapture ??= () => false;
  window.HTMLElement.prototype.releasePointerCapture ??= () => {};
  window.matchMedia = ((query: string) => ({
    matches: /min-width:\s*768px/.test(query),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW_MS);
  window.history.replaceState(null, '', '/?tab=schedule');
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the staleness banner is settled once per board and never changes on a clock', () => {
  it('a degraded board 70 minutes old keeps the identical banner for 30 minutes on screen', async () => {
    const { seen } = await watchBoard({ degraded: true }, 70);
    expect(seen[0]).toContain('(70m old)');
    expect(new Set(seen).size).toBe(1);
  });

  it('a degraded board that crosses 6 hours on screen keeps its tone (no flip to the stale tone)', async () => {
    const { seen } = await watchBoard({ degraded: true }, 5 * 60 + 50);
    expect(seen[0]).toContain('⏳');
    expect(new Set(seen).size).toBe(1);
  });

  it('a clean board never turns into a banner while it stays on screen', async () => {
    const { seen } = await watchBoard({}, 70);
    expect(seen.every((b) => b === null)).toBe(true);
  });

  it('the quiet "data as of" label still follows the clock: it appears once the board passes 10 minutes', async () => {
    const { seen, chip } = await watchBoard({}, 8, 4);
    expect(seen.every((b) => b === null)).toBe(true);
    expect(chip[0]).toBeNull();
    expect(chip[4]).toMatch(/^Data as of 2:52\s?PM CST$/);
  });
});
