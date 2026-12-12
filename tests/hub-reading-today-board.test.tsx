// @vitest-environment jsdom
/**
 * The hub chip's in-browser on-time reading comes from that hub's TODAY departures board alone
 * (`<hub>-departures-0`), and is dated by that board.
 *
 * It used to pool every loaded board of the hub: all days, both directions. Yesterday's 500
 * departures at 40% on time plus today's 120 at 95% read 51% "of operated departures".
 *
 * Runs the real ScheduleProvider and useHubHealth with the real classifier; the schedule API is
 * stubbed and /api/irops has not answered, so the in-browser reading is the only one.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScheduleProvider, useHubHealth, useSchedule } from '../src/app/state/schedule';
import type { BoardDirection, HubHealthEntry, ScheduleValue } from '../src/app/state/schedule';
import { UiProvider } from '../src/app/state/ui';
import { getStartOfHubDay } from '../src/lib/hubTz.js';

vi.mock('../src/app/state/watch', () => ({
  useWatch: () => ({ watched: [], isWatched: () => false, toggle: () => {}, add: () => true }),
}));
vi.mock('../src/app/state/watch-alerts', () => ({ useWatchAlerts: () => ({ observe: () => {} }) }));
vi.mock('../src/app/state/irops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/irops')>()),
  useIrops: () => ({ data: null, hubRates: {} }),
}));

/** Responses by `<dir>:<start of day>`, set per test. */
const api = vi.hoisted(() => ({ boards: {} as Record<string, unknown> }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchSchedule: ({ dir, timestamp }: { dir: string; timestamp: number }) =>
    Promise.resolve(api.boards[`${dir}:${timestamp}`] ?? { flights: [], meta: {} }),
}));

const NOW = new Date('2026-12-12T21:00:00Z'); // 3 PM at ORD
const TODAY = getStartOfHubDay('ORD', 0, NOW) as number;
const YESTERDAY = getStartOfHubDay('ORD', -1, NOW) as number;

/**
 * `n` operated ORD flights scheduled from `dayStart` + 6 h a minute apart, the first `late` of
 * them an hour late (on the board's own leg), the rest 5 minutes late (on time). Provider status,
 * real times, all before 3 PM.
 */
function rows(dir: BoardDirection, dayStart: number, n: number, late: number) {
  return Array.from({ length: n }, (_, i) => {
    const dep = dayStart + 6 * 3600 + i * 60;
    const arr = dep + 3 * 3600;
    const slip = i < late ? 3600 : 300;
    const isArr = dir === 'arrivals';
    return {
      identification: { number: { default: `UA${dir === 'arrivals' ? 5000 : 1000}${i}` } },
      status: isArr
        ? { text: 'Landed', generic: { status: { text: 'landed' } } }
        : { text: 'Departed', generic: { status: { text: 'departed' } } },
      aircraft: { model: { code: 'B738' } },
      airport: isArr
        ? { origin: { code: { iata: 'LAX' } }, destination: { code: { iata: 'ORD' } } }
        : { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: 'LAX' } } },
      time: {
        scheduled: { departure: dep, arrival: arr },
        real: { departure: isArr ? dep : dep + slip, arrival: isArr ? arr + slip : null },
      },
    };
  });
}

function serve(dir: BoardDirection, dayStart: number, flights: unknown[], builtSec: number) {
  api.boards[`${dir}:${dayStart}`] = { flights, total: flights.length, meta: { generatedAt: builtSec } };
}

let schedule: ScheduleValue | null = null;
let ord: HubHealthEntry | null = null;
function Probe() {
  schedule = useSchedule();
  ord = useHubHealth().hubs.find((entry) => entry.hub === 'ORD') ?? null;
  return null;
}

async function loadBoards(boards: Array<[BoardDirection, number]>) {
  render(
    <UiProvider>
      <ScheduleProvider>
        <Probe />
      </ScheduleProvider>
    </UiProvider>,
  );
  for (const [dir, day] of boards) {
    await act(async () => {
      await schedule!.load('ORD', dir, day);
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  api.boards = {};
  schedule = null;
  ord = null;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the hub chip's in-browser reading is today's departures board alone", () => {
  it("yesterday's flights do not dilute today's figure: 95%, not 51%", async () => {
    serve('departures', YESTERDAY, rows('departures', YESTERDAY, 500, 300), YESTERDAY + 86000); // 40% on time
    serve('departures', TODAY, rows('departures', TODAY, 120, 6), TODAY + 14 * 3600); // 95% on time
    await loadBoards([
      ['departures', -1],
      ['departures', 0],
    ]);
    expect(ord).toMatchObject({ otp: 95, source: 'client' });
  });

  it("today's arrivals are not departures, and a later-built arrivals board does not date the reading", async () => {
    const depBuilt = TODAY + 14 * 3600;
    serve('departures', TODAY, rows('departures', TODAY, 120, 6), depBuilt);
    serve('arrivals', TODAY, rows('arrivals', TODAY, 200, 200), depBuilt + 1800); // every arrival late
    await loadBoards([
      ['departures', 0],
      ['arrivals', 0],
    ]);
    expect(ord).toMatchObject({ otp: 95, source: 'client', asOfMs: depBuilt * 1000 });
  });

  it("with no today departures board loaded there is no in-browser reading", async () => {
    serve('departures', YESTERDAY, rows('departures', YESTERDAY, 500, 300), YESTERDAY + 86000);
    serve('arrivals', TODAY, rows('arrivals', TODAY, 200, 0), TODAY + 14 * 3600);
    await loadBoards([
      ['departures', -1],
      ['arrivals', 0],
    ]);
    expect(ord).toMatchObject({ otp: null, source: null, asOfMs: null });
  });
});
