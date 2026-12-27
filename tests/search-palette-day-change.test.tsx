// @vitest-environment jsdom
/**
 * The search palette's "On a loaded board" results after the hub's midnight.
 *
 * The schedule store keeps boards under a relative day (0 = Today), and a board fetched before the
 * hub's midnight stays under its old key until the Schedule tab next loads that day. A result found
 * on such a board is about the day the board was fetched for, so it jumps to that day as the
 * dashboard names it now (Saturday's board, kept under Today, is Sunday's Yesterday), never to the
 * day its key now means. A board for none of the three days the dashboard offers is not offered.
 * Opening the palette and typing ask the network for nothing.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FeedValue } from '../src/app/state/feed';
import type { Board, ScheduleValue } from '../src/app/state/schedule';
import type { UiValue } from '../src/app/state/ui';
import { SearchPalette } from '../src/app/features/SearchPalette';
import { getStartOfHubDay } from '../src/lib/hubTz.js';

const ctl = vi.hoisted(() => ({
  boards: {} as Record<string, unknown>,
  goto: vi.fn(),
  preload: vi.fn(),
}));

vi.mock('../src/app/state/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/ui')>()),
  useUi: () =>
    ({
      searchOpen: true,
      setSearchOpen: () => {},
      select: () => {},
      openFr24: () => {},
      openDelayExplain: () => {},
      openAircraft: () => {},
      setTab: () => {},
      focusOn: () => {},
    }) as unknown as UiValue,
}));

vi.mock('../src/app/state/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/feed')>()),
  useFeed: () => ({ flights: [] }) as unknown as FeedValue,
}));

vi.mock('../src/app/state/schedule', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/schedule')>()),
  useSchedule: () => ({ boards: ctl.boards, goto: ctl.goto, preload: ctl.preload }) as unknown as ScheduleValue,
}));

// ORD's Saturday Dec 12 2026 ends at 06:00Z on the 13th.
const SATURDAY_3PM = Date.parse('2026-12-12T21:00:00Z');
const SUNDAY_0010 = Date.parse('2026-12-13T06:10:00Z');
const at = (ms: number, offset: number) => getStartOfHubDay('ORD', offset, new Date(ms)) as number;
const FRIDAY = at(SATURDAY_3PM, -1);
const SATURDAY = at(SATURDAY_3PM, 0);
const SUNDAY = at(SATURDAY_3PM, 1);

/** An ORD departures board, kept under `day` (the offset it was asked for), of the day starting `dayStartSec`. */
function board(day: number, dayStartSec: number, reg: string): Board {
  return {
    hub: 'ORD',
    dir: 'departures',
    day,
    dayStartSec,
    rows: [
      {
        identification: { number: { default: 'UA1202' } },
        airport: { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: 'LAX' } } },
        aircraft: { model: { code: 'B738' }, registration: reg },
        time: { scheduled: { departure: dayStartSec + 12 * 3600 } },
      },
    ],
    meta: null,
    serverNowMs: null,
    fetchedAt: SATURDAY_3PM,
    degraded: false,
    stale: false,
    partial: false,
    error: null,
    fromCache: false,
    swaps: [],
  };
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))));
  ctl.boards = {};
  ctl.goto.mockReset();
  ctl.preload.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function search(value: string) {
  render(<SearchPalette />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value } });
  await act(async () => {
    vi.advanceTimersByTime(200);
  });
  return screen.queryAllByRole('option').filter((option) => option.textContent?.includes('📅'));
}

describe('"On a loaded board" results jump to the day the board was fetched for', () => {
  it("before the hub's midnight, Today's board is Today's", async () => {
    vi.setSystemTime(SATURDAY_3PM);
    ctl.boards = { 'ORD-departures-0': board(0, SATURDAY, 'N11111') };
    const results = await search('UA1202');
    expect(results).toHaveLength(1);
    fireEvent.click(results[0]);
    expect(ctl.goto).toHaveBeenCalledWith({ hub: 'ORD', dir: 'departures', day: 0, flight: 'UA1202', dep: SATURDAY + 12 * 3600 });
  });

  it("after it, Saturday's board still kept under Today is Yesterday's, and opening and typing ask for nothing", async () => {
    vi.setSystemTime(SUNDAY_0010);
    ctl.boards = { 'ORD-departures-0': board(0, SATURDAY, 'N11111') };
    const results = await search('UA1202');
    expect(results).toHaveLength(1);
    fireEvent.click(results[0]);
    expect(ctl.goto).toHaveBeenCalledWith({ hub: 'ORD', dir: 'departures', day: -1, flight: 'UA1202', dep: SATURDAY + 12 * 3600 });
    expect(ctl.preload).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("after it, Sunday's board kept under Tomorrow is Today's", async () => {
    vi.setSystemTime(SUNDAY_0010);
    ctl.boards = { 'ORD-departures-1': board(1, SUNDAY, 'N33333') };
    const results = await search('UA1202');
    fireEvent.click(results[0]);
    expect(ctl.goto).toHaveBeenCalledWith({ hub: 'ORD', dir: 'departures', day: 0, flight: 'UA1202', dep: SUNDAY + 12 * 3600 });
  });

  it("after it, Friday's board kept under Yesterday is for no day the dashboard offers: not offered, Saturday's is", async () => {
    vi.setSystemTime(SUNDAY_0010);
    ctl.boards = {
      'ORD-departures--1': board(-1, FRIDAY, 'N00000'),
      'ORD-departures-0': board(0, SATURDAY, 'N11111'),
    };
    const results = await search('UA1202');
    expect(results.map((option) => option.textContent)).toEqual([expect.stringContaining('N11111')]);
    fireEvent.click(results[0]);
    expect(ctl.goto).toHaveBeenCalledWith({ hub: 'ORD', dir: 'departures', day: -1, flight: 'UA1202', dep: SATURDAY + 12 * 3600 });
    expect(ctl.preload).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('opens a loaded arrival at its destination even when the origin has no hub board', async () => {
  vi.setSystemTime(SATURDAY_3PM);
  const arrival = board(0, SATURDAY, 'N11111');
  arrival.dir = 'arrivals';
  arrival.rows[0].airport = { origin: { code: { iata: 'ALB' } }, destination: { code: { iata: 'ORD' } } };
  ctl.boards = { 'ORD-arrivals-0': arrival };
  const [result] = await search('UA1202');
  expect(result.textContent).toContain('Arrival · Today');
  fireEvent.click(result);
  expect(ctl.goto).toHaveBeenCalledWith({ hub: 'ORD', dir: 'arrivals', day: 0, flight: 'UA1202', dep: SATURDAY + 12 * 3600 });
  expect(ctl.preload).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('lists a shared hub-to-hub leg once and prefers its current departure board', async () => {
  vi.setSystemTime(SATURDAY_3PM);
  const departure = board(0, SATURDAY, 'N11111');
  const arrival = { ...departure, hub:'LAX', dir:'arrivals', dayStartSec: getStartOfHubDay('LAX', 0) };
  ctl.boards = { 'LAX-arrivals-0': arrival, 'ORD-departures-0': departure };
  const results = await search('UA1202');
  expect(results).toHaveLength(1);
  fireEvent.click(results[0]);
  expect(ctl.goto).toHaveBeenCalledWith({ hub: 'ORD', dir: 'departures', day: 0, flight: 'UA1202', dep: SATURDAY + 12 * 3600 });
});
