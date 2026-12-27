// @vitest-environment jsdom
/**
 * A Schedule tab left open across the hub's midnight.
 *
 * The store keeps boards under `<hub>-<dir>-<day offset>`, and "Today" (offset 0) names a new day at
 * the hub's midnight. A board held in memory is shown, and counted as today's, only for the hub day it
 * was fetched for (boardIsForDay). The tab replaces an old day's board with one load the next time it
 * renders while it is being looked at, by the same path a reload takes. There is no timer: these tests
 * move the clock a second at a time and re-render after each step, as the live feed's countdown makes
 * the real view do, and count every board request.
 *
 * Runs the real ScheduleView on the real UiProvider and ScheduleProvider, and the real IropsSection and
 * useHubHealth for the readers of the today board. `fetch` is stubbed and counts /api/schedule
 * requests; nothing reaches the network. Only `Date` is faked. The idle warm-up of three hubs (its own
 * once-per-visit path) is held off, so every request counted is the tab's.
 */

import { act, cleanup, render, screen } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Each case re-renders the whole view once per simulated second for several minutes.
vi.setConfig({ testTimeout: 240_000 });

import { TooltipProvider } from '@/components/ui/tooltip';
import { FollowProvider } from '../src/app/state/follow-link';
import { ScheduleProvider, useHubHealth, useSchedule } from '../src/app/state/schedule';
import type { HubHealthEntry, ScheduleValue } from '../src/app/state/schedule';
import { UiProvider, useUi } from '../src/app/state/ui';
import type { UiValue } from '../src/app/state/ui';
import ScheduleView from '../src/app/views/ScheduleView';
import { IropsSection } from '../src/app/views/weather/IropsSection';
import { getHubDayLabel, getHubLocalDate, getStartOfHubDay } from '../src/lib/hubTz.js';
import { MAX_SCHEDULE_RETRIES, swapStorageKey } from '../src/lib/schedule-load.js';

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
// /api/irops has not answered, so the hub chip and the disruption count read the loaded boards alone.
vi.mock('../src/app/state/irops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/irops')>()),
  useIrops: () => ({ data: null, hubRates: {}, error: null, fetchedAt: null, reportClientScore: () => {} }),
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

const SEC = 1000;
const MIN = 60 * SEC;

type Ask = { hub: string; dir: string; timestamp: number };

/**
 * Three flights named by the hub-local date they fly on: UA1201… on the 12th, UA1301… on the 13th.
 * None has left, so every one is drawn.
 */
function scheduledFlights({ hub, timestamp }: Ask) {
  const date = getHubLocalDate(hub, timestamp * 1000).day;
  return [1, 2, 3].map((i) => ({
    identification: { number: { default: `UA${date}0${i}` } },
    status: { text: 'Scheduled' },
    aircraft: { model: { code: 'B738', text: 'B738' } },
    airport: { origin: { code: { iata: hub } }, destination: { code: { iata: 'LAX' } } },
    time: { scheduled: { departure: timestamp + (8 + 4 * i) * 3600, arrival: timestamp + (11 + 4 * i) * 3600 } },
  }));
}

/** 30 departures early in the board's day that have all left, the first 6 an hour late: 80% on time. */
function operatedFlights({ hub, timestamp }: Ask) {
  const date = getHubLocalDate(hub, timestamp * 1000).day;
  return Array.from({ length: 30 }, (_, i) => {
    const dep = timestamp + 60 + i * 60;
    return {
      identification: { number: { default: `UA${date}${100 + i}` } },
      status: { text: 'Departed', generic: { status: { text: 'departed' } } },
      aircraft: { model: { code: 'B738' } },
      airport: { origin: { code: { iata: hub } }, destination: { code: { iata: 'LAX' } } },
      time: {
        scheduled: { departure: dep, arrival: dep + 3 * 3600 },
        real: { departure: dep + (i < 6 ? 3600 : 120) },
      },
    };
  });
}

/** The stubbed schedule API: every board request it was asked, in order. */
const api = {
  asked: [] as Ask[],
  /** Day starts whose board requests fail (HTTP 500). */
  failing: new Set<number>(),
  /** While true, board requests wait for `release()`. */
  hold: false,
  held: [] as Array<() => void>,
  flights: scheduledFlights as (ask: Ask) => unknown[],
};

function respond(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body };
}

async function fakeFetch(input: unknown) {
  const url = new URL(String(input), 'http://localhost');
  if (url.pathname !== '/api/schedule') throw new Error(`unexpected request in a test: ${url.pathname}`);
  const ask: Ask = {
    hub: url.searchParams.get('hub') ?? '',
    dir: url.searchParams.get('dir') ?? '',
    timestamp: Number(url.searchParams.get('timestamp')),
  };
  api.asked.push(ask);
  if (api.hold) await new Promise<void>((resolve) => api.held.push(resolve));
  if (api.failing.has(ask.timestamp)) return respond(500, {});
  const flights = api.flights(ask);
  return respond(200, { flights, total: flights.length, meta: { generatedAt: Math.floor(Date.now() / 1000) } });
}

/** Answer the held requests; later ones answer at once. */
function release() {
  api.hold = false;
  for (const resolve of api.held.splice(0)) resolve();
}

/** The visitor's device clock zone. The hub's day never depends on it. */
function deviceIn(timeZone: string) {
  process.env.TZ = timeZone;
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(timeZone);
}

const seen: { schedule: ScheduleValue | null; ui: UiValue | null; hub: HubHealthEntry | null } = {
  schedule: null,
  ui: null,
  hub: null,
};
function Probe({ hub }: { hub: string }) {
  seen.schedule = useSchedule();
  seen.ui = useUi();
  seen.hub = useHubHealth().hubs.find((entry) => entry.hub === hub) ?? null;
  return null;
}

/** The Schedule tab, kept mounted as Dashboard.tsx keeps a visited view. */
function scheduleTab(hub: string) {
  return (
    <UiProvider>
      <ScheduleProvider defaultHub={hub}>
        <FollowProvider>
          <TooltipProvider>
            <Probe hub={hub} />
            <ScheduleView />
          </TooltipProvider>
        </FollowProvider>
      </ScheduleProvider>
    </UiProvider>
  );
}

/** The hub chip's reading and the Weather tab's disruption count, with no Schedule tab open. */
function readers(hub: string) {
  return (
    <UiProvider>
      <ScheduleProvider defaultHub={hub}>
        <TooltipProvider>
          <Probe hub={hub} />
          <IropsSection />
        </TooltipProvider>
      </ScheduleProvider>
    </UiProvider>
  );
}

/** Let stubbed requests answer and React commit what they set (a real macrotask; only Date is fake). */
async function flush() {
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

/** Wait in real time until `done()` holds: a failing load waits out its real 1 s and 2 s backoff. */
async function until(done: () => boolean, ms = 30_000) {
  const end = performance.now() + ms;
  while (!done() && performance.now() < end) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
  }
}

/** What the visitor sees: the flight rows drawn, and whether the tab says it is loading or failed. */
function shown() {
  const text = document.body.textContent ?? '';
  return {
    rows: [...document.querySelectorAll('[data-flight-row]')].map((row) => row.getAttribute('data-flight-row')),
    loading: /Loading \w+ departures for/.test(text),
    error: /Error loading schedule/.test(text),
    text,
  };
}

type Step = { at: number; asked: number } & ReturnType<typeof shown>;

async function mountAt(ui: () => ReactElement, atMs: number): Promise<RenderResult> {
  vi.setSystemTime(atMs);
  const mounted = render(ui());
  await flush();
  await flush();
  return mounted;
}

/** Move the clock one second at a time from `fromMs` to `toMs`, re-rendering after every step. */
async function run(mounted: RenderResult, ui: () => ReactElement, fromMs: number, toMs: number): Promise<Step[]> {
  const steps: Step[] = [];
  for (let at = fromMs; at <= toMs; at += SEC) {
    vi.setSystemTime(at);
    act(() => mounted.rerender(ui()));
    await flush();
    steps.push({ at, asked: api.asked.length, ...shown() });
  }
  return steps;
}

/** The three flights of the board for the hub day starting at `dayStartSec`. */
function rowsOf(hub: string, dayStartSec: number) {
  const date = getHubLocalDate(hub, dayStartSec * 1000).day;
  return [`UA${date}01`, `UA${date}02`, `UA${date}03`];
}

function drawsAny(step: Step, rows: string[]) {
  return step.rows.some((row) => rows.includes(row ?? ''));
}

async function pickDay(day: number) {
  act(() => seen.schedule!.setCurrent({ day }));
  await flush();
  await flush();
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
  // The idle warm-up never fires here: its requests are not the tab's.
  (window as unknown as { requestIdleCallback: () => number }).requestIdleCallback = () => 0;
});

const DEVICE_TZ = process.env.TZ;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  api.asked = [];
  api.failing = new Set();
  api.hold = false;
  api.held = [];
  api.flights = scheduledFlights;
  seen.schedule = null;
  seen.ui = null;
  seen.hub = null;
  // The tab is named by the hash on first paint (UiProvider), so the Schedule tab is the one shown.
  window.history.replaceState(null, '', '/#schedule');
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  release();
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (DEVICE_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = DEVICE_TZ;
});

// Saturday Dec 12 2026 ends at 06:00Z at ORD (Chicago) and at 15:00Z at NRT (Tokyo). 15:00Z is 9 AM in
// Chicago, so a visitor there sees NRT's day change mid-morning of their own.
const ORD_CHANGE = Date.parse('2026-12-13T06:00:00Z');
const NRT_CHANGE = Date.parse('2026-12-12T15:00:00Z');

describe("a Schedule tab open across the hub's day change", () => {
  it.each([
    { hub: 'ORD', device: 'America/Chicago', change: ORD_CHANGE },
    { hub: 'ORD', device: 'Asia/Tokyo', change: ORD_CHANGE },
    { hub: 'NRT', device: 'America/Chicago', change: NRT_CHANGE },
  ])(
    '$hub seen from $device: one request at first, exactly one more after the change, none after; the old day is never drawn under the new date',
    async ({ hub, device, change }) => {
      deviceIn(device);
      const oldStart = getStartOfHubDay(hub, 0, new Date(change - 1)) as number;
      const newStart = getStartOfHubDay(hub, 0, new Date(change)) as number;
      const ui = () => scheduleTab(hub);

      const mounted = await mountAt(ui, change - 5 * MIN);
      const steps = await run(mounted, ui, change - 5 * MIN + SEC, change + 5 * MIN);

      const before = steps.filter((step) => step.at < change);
      const after = steps.filter((step) => step.at >= change);
      expect(before).toHaveLength(299);
      expect(before.every((step) => step.asked === 1 && drawsAny(step, rowsOf(hub, oldStart)))).toBe(true);
      // Not one second after the change draws the old day's flights.
      expect(after.filter((step) => drawsAny(step, rowsOf(hub, oldStart))).map((step) => step.at - change)).toEqual([]);
      expect(after.at(-1)!.rows).toEqual(rowsOf(hub, newStart));
      expect(after.at(-1)!.text).toContain(getHubDayLabel(hub, 0, new Date(change)) as string);
      expect(api.asked).toEqual([
        { hub, dir: 'departures', timestamp: oldStart },
        { hub, dir: 'departures', timestamp: newStart },
      ]);
    },
  );

  it("a device's own midnight changes nothing: ORD seen from Tokyo across Tokyo's midnight makes one request", async () => {
    deviceIn('Asia/Tokyo');
    const ui = () => scheduleTab('ORD');
    const mounted = await mountAt(ui, NRT_CHANGE - 5 * MIN);
    const steps = await run(mounted, ui, NRT_CHANGE - 5 * MIN + SEC, NRT_CHANGE + 5 * MIN);
    const today = getStartOfHubDay('ORD', 0, new Date(NRT_CHANGE)) as number;
    expect(steps.every((step) => step.asked === 1)).toBe(true);
    expect(steps.every((step) => step.rows.join() === rowsOf('ORD', today).join())).toBe(true);
    expect(api.asked).toHaveLength(1);
  });

  it("while the new day loads the tab shows its loading state; Yesterday then shows the old board without a request", async () => {
    deviceIn('America/Chicago');
    const oldStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE - 1)) as number;
    const newStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE)) as number;
    const ui = () => scheduleTab('ORD');
    const mounted = await mountAt(ui, ORD_CHANGE - 30 * SEC);
    expect(shown().rows).toEqual(rowsOf('ORD', oldStart));

    // The new day's board is slow to answer.
    api.hold = true;
    const waiting = await run(mounted, ui, ORD_CHANGE, ORD_CHANGE + 20 * SEC);
    expect(waiting.every((step) => step.loading && step.rows.length === 0 && step.asked === 2)).toBe(true);
    expect(waiting[0].text).toContain('Loading ORD departures for Sun, Dec 13');

    release();
    await flush();
    const after = await run(mounted, ui, ORD_CHANGE + 21 * SEC, ORD_CHANGE + 3 * MIN);
    expect(after.every((step) => step.asked === 2 && step.rows.join() === rowsOf('ORD', newStart).join())).toBe(true);

    // Yesterday is the board fetched before the change, from memory: no request.
    await pickDay(-1);
    expect(shown().rows).toEqual(rowsOf('ORD', oldStart));
    expect(shown().text).toContain('Sat, Dec 12');
    const yesterday = await run(mounted, ui, ORD_CHANGE + 3 * MIN + SEC, ORD_CHANGE + 4 * MIN);
    expect(yesterday.every((step) => step.asked === 2 && step.rows.join() === rowsOf('ORD', oldStart).join())).toBe(true);
    expect(api.asked.map((ask) => ask.timestamp)).toEqual([oldStart, newStart]);
  });

  it('a board asked for just before the change and landing just after is kept as the day it was asked for, never drawn as Today', async () => {
    deviceIn('America/Chicago');
    const oldStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE - 1)) as number;
    const newStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE)) as number;
    const ui = () => scheduleTab('ORD');

    api.hold = true;
    const mounted = await mountAt(ui, ORD_CHANGE - 2 * SEC);
    const pending = await run(mounted, ui, ORD_CHANGE - SEC, ORD_CHANGE + 5 * SEC);
    expect(pending.every((step) => step.asked === 1 && step.loading && step.rows.length === 0)).toBe(true);

    // Saturday's board lands on Sunday: it is not drawn, and Sunday's is asked for once.
    release();
    await flush();
    await flush();
    const after = await run(mounted, ui, ORD_CHANGE + 6 * SEC, ORD_CHANGE + 3 * MIN);
    expect(after.filter((step) => drawsAny(step, rowsOf('ORD', oldStart))).map((step) => step.at - ORD_CHANGE)).toEqual([]);
    expect(after.every((step) => step.asked === 2 && step.rows.join() === rowsOf('ORD', newStart).join())).toBe(true);
    expect(api.asked.map((ask) => ask.timestamp)).toEqual([oldStart, newStart]);

    // It was kept as Saturday's: Yesterday shows it with no request.
    await pickDay(-1);
    expect(shown().rows).toEqual(rowsOf('ORD', oldStart));
    expect(api.asked).toHaveLength(2);
  });

  it("the new day's load failing shows the error state for that day, never the old board, and asks nothing more", async () => {
    deviceIn('America/Chicago');
    const oldStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE - 1)) as number;
    const newStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE)) as number;
    api.failing.add(newStart);
    const ui = () => scheduleTab('ORD');

    const mounted = await mountAt(ui, ORD_CHANGE - MIN);
    const crossing = await run(mounted, ui, ORD_CHANGE - MIN + SEC, ORD_CHANGE + MIN);
    // The same three attempts a reload makes (the retry ladder waits out real 1 s and 2 s).
    await until(() => shown().error);
    const after = await run(mounted, ui, ORD_CHANGE + MIN + SEC, ORD_CHANGE + 4 * MIN);

    expect(
      crossing.filter((step) => step.at >= ORD_CHANGE && drawsAny(step, rowsOf('ORD', oldStart))).map((step) => step.at - ORD_CHANGE),
    ).toEqual([]);
    expect(after.every((step) => step.error && step.rows.length === 0)).toBe(true);
    expect(api.asked.map((ask) => ask.timestamp)).toEqual([
      oldStart,
      ...Array.from({ length: MAX_SCHEDULE_RETRIES }, () => newStart),
    ]);
  });

  it('a Schedule tab kept mounted behind another tab asks nothing at the change, and asks once when it is shown again', async () => {
    deviceIn('America/Chicago');
    const newStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE)) as number;
    const ui = () => scheduleTab('ORD');
    const mounted = await mountAt(ui, ORD_CHANGE - 2 * MIN);
    act(() => seen.ui!.setTab('live'));
    await flush();

    const hidden = await run(mounted, ui, ORD_CHANGE - MIN, ORD_CHANGE + 3 * MIN);
    expect(hidden.every((step) => step.asked === 1)).toBe(true);

    act(() => seen.ui!.setTab('schedule'));
    await flush();
    await flush();
    const back = await run(mounted, ui, ORD_CHANGE + 3 * MIN + SEC, ORD_CHANGE + 5 * MIN);
    expect(back.every((step) => step.asked === 2 && step.rows.join() === rowsOf('ORD', newStart).join())).toBe(true);
    expect(api.asked.at(-1)).toEqual({ hub: 'ORD', dir: 'departures', timestamp: newStart });
  });

  it('a hidden page asks nothing at the change, shows no old day, and asks once when it is shown again', async () => {
    deviceIn('America/Chicago');
    const oldStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE - 1)) as number;
    const newStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE)) as number;
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    const setHidden = async (value: boolean) => {
      hidden = value;
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await flush();
      await flush();
    };
    try {
      const ui = () => scheduleTab('ORD');
      const mounted = await mountAt(ui, ORD_CHANGE - 2 * MIN);
      await setHidden(true);

      // The live feed's one-second tick keeps re-rendering a hidden page.
      const away = await run(mounted, ui, ORD_CHANGE - MIN, ORD_CHANGE + 3 * MIN);
      expect(away.every((step) => step.asked === 1)).toBe(true);
      expect(away.filter((step) => drawsAny(step, rowsOf('ORD', oldStart))).every((step) => step.at < ORD_CHANGE)).toBe(true);

      await setHidden(false);
      expect(api.asked.map((ask) => ask.timestamp)).toEqual([oldStart, newStart]);
      const back = await run(mounted, ui, ORD_CHANGE + 3 * MIN + SEC, ORD_CHANGE + 4 * MIN);
      expect(back.every((step) => step.asked === 2 && step.rows.join() === rowsOf('ORD', newStart).join())).toBe(true);
    } finally {
      delete (document as unknown as { hidden?: boolean }).hidden;
    }
  });

  it("the new day's rows are dated against the new day: a flight from the evening before carries its date", async () => {
    deviceIn('America/Chicago');
    // Each board also lists a flight scheduled at 23:30 the evening before its day (UA1200 on
    // Saturday's board, UA1300 on Sunday's), as a provider's board does for a late straggler.
    api.flights = (ask) => {
      const date = getHubLocalDate(ask.hub, ask.timestamp * 1000).day;
      const straggler = {
        identification: { number: { default: `UA${date}00` } },
        status: { text: 'Scheduled' },
        aircraft: { model: { code: 'B738', text: 'B738' } },
        airport: { origin: { code: { iata: ask.hub } }, destination: { code: { iata: 'LAX' } } },
        time: { scheduled: { departure: ask.timestamp - 1800, arrival: ask.timestamp + 3 * 3600 } },
      };
      return [straggler, ...scheduledFlights(ask)];
    };
    const ui = () => scheduleTab('ORD');
    const mounted = await mountAt(ui, ORD_CHANGE - MIN);
    const row = (ident: string) => document.querySelector(`[data-flight-row="${ident}"]`)?.textContent ?? '';
    expect(row('UA1200')).toContain('Dec 11');

    await run(mounted, ui, ORD_CHANGE - MIN + SEC, ORD_CHANGE + MIN);
    expect(row('UA1300')).toContain('23:30');
    expect(row('UA1300')).toContain('Dec 12');
  });

  it('a search jump on a newly loaded board takes priority over scrolling to NOW', async () => {
    deviceIn('America/Chicago');
    const at = ORD_CHANGE - 10 * 60 * MIN;
    await mountAt(() => scheduleTab('ORD'), at);
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const scroll = vi.spyOn(Element.prototype, 'scrollTo');
    scroll.mockClear();
    try {
      const start = getStartOfHubDay('DEN', 0, new Date(at)) as number;
      const flight = rowsOf('DEN', start)[2];
      act(() => seen.schedule!.goto({ hub: 'DEN', dir: 'departures', day: 0, flight, dep: start + 20 * 3600 }));
      await flush();
      await flush();
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      expect(document.querySelector('[data-highlight="on"]')?.getAttribute('data-flight-row')).toBe(flight);
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      scroll.mockRestore();
    }
  });

  it('search jumps after the change land on the board they name, from memory', async () => {
    deviceIn('America/Chicago');
    const oldStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE - 1)) as number;
    const newStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE)) as number;
    const ui = () => scheduleTab('ORD');
    const mounted = await mountAt(ui, ORD_CHANGE - 2 * MIN);
    await run(mounted, ui, ORD_CHANGE - MIN, ORD_CHANGE + MIN);
    expect(shown().rows).toEqual(rowsOf('ORD', newStart));

    act(() => seen.schedule!.goto({ hub: 'ORD', dir: 'departures', day: -1, flight: 'UA1202' }));
    await run(mounted, ui, ORD_CHANGE + MIN + SEC, ORD_CHANGE + MIN + 5 * SEC);
    expect(seen.schedule!.current).toEqual({ hub: 'ORD', dir: 'departures', day: -1 });
    expect(shown().rows).toEqual(rowsOf('ORD', oldStart));
    expect(seen.schedule!.pendingGoto).toBeNull();

    act(() => seen.schedule!.goto({ hub: 'ORD', dir: 'departures', day: 0, flight: 'UA1302' }));
    await run(mounted, ui, ORD_CHANGE + MIN + 6 * SEC, ORD_CHANGE + MIN + 10 * SEC);
    expect(seen.schedule!.current).toEqual({ hub: 'ORD', dir: 'departures', day: 0 });
    expect(shown().rows).toEqual(rowsOf('ORD', newStart));
    expect(seen.schedule!.pendingGoto).toBeNull();
    expect(api.asked.map((ask) => ask.timestamp)).toEqual([oldStart, newStart]);
  });

  it("Tomorrow, loaded before the change, is Today after it with no request, and without the old Today's swap badges", async () => {
    deviceIn('America/Chicago');
    const oldStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE - 1)) as number;
    const newStart = getStartOfHubDay('ORD', 0, new Date(ORD_CHANGE)) as number;
    // An earlier load of Saturday saw UA1201 on another type, so Saturday's board shows one swap.
    window.localStorage.setItem(swapStorageKey('ORD', 'departures', oldStart), JSON.stringify({ UA1201: 'B39M' }));
    const ui = () => scheduleTab('ORD');
    const mounted = await mountAt(ui, ORD_CHANGE - 5 * MIN);
    expect(shown().text).toContain('1 equipment swap detected');

    await pickDay(1);
    expect(shown().rows).toEqual(rowsOf('ORD', newStart));
    await pickDay(0);
    expect(shown().rows).toEqual(rowsOf('ORD', oldStart));
    expect(api.asked.map((ask) => ask.timestamp)).toEqual([oldStart, newStart]);

    const steps = await run(mounted, ui, ORD_CHANGE - 4 * MIN, ORD_CHANGE + 3 * MIN);
    const after = steps.filter((step) => step.at >= ORD_CHANGE);
    expect(steps.filter((step) => step.at < ORD_CHANGE).every((step) => /1 equipment swap detected/.test(step.text))).toBe(true);
    expect(after.at(-1)!.rows).toEqual(rowsOf('ORD', newStart));
    expect(after.filter((step) => /equipment swap/.test(step.text)).map((step) => step.at - ORD_CHANGE)).toEqual([]);
    expect(api.asked.map((ask) => ask.timestamp)).toEqual([oldStart, newStart]);
  });
});

describe("the readers of today's board ignore an old day's board after the change", () => {
  it("the hub chip's in-browser reading and the in-browser disruption count drop it, with no request", async () => {
    deviceIn('America/Chicago');
    api.flights = operatedFlights;
    const ui = () => readers('ORD');
    const mounted = await mountAt(ui, ORD_CHANGE - 10 * MIN);
    await act(async () => {
      await seen.schedule!.load('ORD', 'departures', 0);
    });
    const totalFlights = () => screen.queryByText('Total Flights')?.previousElementSibling?.textContent ?? null;
    expect(seen.hub).toMatchObject({ otp: 80, source: 'client' });
    expect(totalFlights()).toBe('30');

    const steps = await run(mounted, ui, ORD_CHANGE - MIN, ORD_CHANGE + 2 * MIN);
    expect(seen.hub).toMatchObject({ otp: null, source: null });
    expect(totalFlights()).toBeNull();
    expect(screen.getByText('Loading schedule data…')).toBeTruthy();
    expect(steps.filter((step) => step.at < ORD_CHANGE).every((step) => /Total Flights/.test(step.text))).toBe(true);
    expect(steps.filter((step) => step.at >= ORD_CHANGE).some((step) => /Total Flights/.test(step.text))).toBe(false);
    expect(api.asked).toHaveLength(1);
  });
});
