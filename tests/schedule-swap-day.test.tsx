// @vitest-environment jsdom
/**
 * Equipment-swap detection compares a board only with an earlier load of the SAME hub-local day.
 *
 * The snapshot key used to carry the day OFFSET (`bb_sched_ORD_departures_0` for "Today"), so a
 * returning visitor's first Today on Saturday was compared with Friday's, and every flight number
 * that flies a different aircraft type on Saturday was reported as a swap, some as downgrades.
 *
 * Runs the real ScheduleProvider (its commitBoard is the caller that picks the key) with the
 * schedule API stubbed and the clock held on each day. Each `visit` is one page load: a fresh
 * provider, so its in-memory board cache is empty, as after a reload.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScheduleProvider, boardKey, useSchedule } from '../src/app/state/schedule';
import type { Board, ScheduleValue } from '../src/app/state/schedule';
import { UiProvider } from '../src/app/state/ui';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { swapStorageKey } from '../src/lib/schedule-load.js';

vi.mock('../src/app/state/watch', () => ({
  useWatch: () => ({ watched: [], isWatched: () => false, toggle: () => {}, add: () => true }),
}));
vi.mock('../src/app/state/watch-alerts', () => ({ useWatchAlerts: () => ({ observe: () => {} }) }));

/** The board the stubbed API returns: flight number → ICAO type. */
const api = vi.hoisted(() => ({ types: {} as Record<string, string> }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchSchedule: () =>
    Promise.resolve({
      flights: Object.entries(api.types).map(([flight, code]) => ({
        identification: { number: { default: flight } },
        aircraft: { model: { code }, registration: '' },
      })),
      meta: {},
    }),
}));

const FRIDAY_3PM = new Date('2026-12-11T21:00:00Z'); // 3 PM at ORD
const SATURDAY_3PM = new Date('2026-12-12T21:00:00Z');
const SATURDAY_5PM = new Date('2026-12-12T23:00:00Z');

/** Friday's types, and Saturday's for the same flight numbers: a different day, not a swap. */
const FRIDAY_TYPES = { UA100: 'B738', UA200: 'B772', UA300: 'A320' };
const SATURDAY_TYPES = { UA100: 'B39M', UA200: 'B789', UA300: 'A320' };

let seen: ScheduleValue | null = null;
function Probe() {
  seen = useSchedule();
  return null;
}

/** One page load at `at`: mount the store, load ORD's departures for `day` (Today by default), return that board. */
async function visit(at: Date, types: Record<string, string>, day = 0): Promise<Board> {
  vi.setSystemTime(at);
  api.types = types;
  render(
    <UiProvider>
      <ScheduleProvider>
        <Probe />
      </ScheduleProvider>
    </UiProvider>,
  );
  await act(async () => {
    await seen!.load('ORD', 'departures', day);
  });
  const board = seen!.boards[boardKey('ORD', 'departures', day)];
  cleanup();
  return board;
}

/** Every swap snapshot key in storage, sorted. */
function snapshotKeys(): string[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith('bb_sched_'))
    .sort();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  localStorage.clear();
  seen = null;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe('equipment swaps compare a board only with the same hub-local day', () => {
  it("a returning visitor's first Today of a new day reports no swaps", async () => {
    expect((await visit(FRIDAY_3PM, FRIDAY_TYPES)).swaps).toEqual([]);
    expect((await visit(SATURDAY_3PM, SATURDAY_TYPES)).swaps).toEqual([]);
  });

  it('a snapshot from before this change (keyed by day offset) is never compared', async () => {
    // What a returning visitor already has on disk from Friday.
    localStorage.setItem('bb_sched_ORD_departures_0', JSON.stringify(FRIDAY_TYPES));
    expect((await visit(SATURDAY_3PM, SATURDAY_TYPES)).swaps).toEqual([]);
  });

  it('a later load of the same day still reports a swap', async () => {
    await visit(SATURDAY_3PM, FRIDAY_TYPES);
    const board = await visit(SATURDAY_5PM, { ...FRIDAY_TYPES, UA100: 'B39M' });
    expect(board.swaps).toEqual([{ flight: 'UA100', oldAc: 'B738', newAc: 'B39M', reg: '' }]);
  });

  it("viewing Tomorrow keeps Today's snapshot: a reload of Today still reports a real swap since it", async () => {
    await visit(SATURDAY_3PM, FRIDAY_TYPES);
    expect((await visit(SATURDAY_3PM, SATURDAY_TYPES, 1)).swaps).toEqual([]);
    const board = await visit(SATURDAY_5PM, { ...FRIDAY_TYPES, UA100: 'B39M' });
    expect(board.swaps).toEqual([{ flight: 'UA100', oldAc: 'B738', newAc: 'B39M', reg: '' }]);
  });

  it('storage stays bounded: writing a snapshot removes the old undated keys and days older than yesterday', async () => {
    const dayKey = (offset: number) => swapStorageKey('ORD', 'departures', getStartOfHubDay('ORD', offset, SATURDAY_3PM));
    localStorage.setItem(dayKey(-3), '{}');
    localStorage.setItem(dayKey(-2), '{}');
    localStorage.setItem(dayKey(-1), '{}');
    localStorage.setItem(dayKey(1), '{}');
    localStorage.setItem('bb_sched_ORD_departures_0', '{}');
    localStorage.setItem('bb_sched_ORD_departures_-1', '{}');
    localStorage.setItem('bb_sched_ORD_departures_1', '{}');
    localStorage.setItem('bb_sched_ORD_arrivals_0', '{}');
    localStorage.setItem('bb_sched_DEN_departures_0', '{}');
    localStorage.setItem('bb_watched_flights', '[]');

    await visit(SATURDAY_3PM, SATURDAY_TYPES);

    // Yesterday, today and tomorrow stay; other hubs and directions are not this write's to touch.
    expect(snapshotKeys()).toEqual(
      ['bb_sched_DEN_departures_0', 'bb_sched_ORD_arrivals_0', dayKey(-1), dayKey(0), dayKey(1)].sort(),
    );
    expect(JSON.parse(localStorage.getItem(dayKey(0)) || '{}')).toEqual(SATURDAY_TYPES);
    expect(localStorage.getItem('bb_watched_flights')).toBe('[]');
  });
});
