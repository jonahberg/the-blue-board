// @vitest-environment jsdom
/**
 * A day of one watched flight, end to end (Dec 12 2026, My Flights fixes).
 *
 * UA1872 flies MCO→IAH (leg 1, 17:00Z–19:40Z), then IAH→MSP (leg 2, 21:10Z–23:55Z). This renders
 * the real watch store, the real in-tab alerts and the real My Flights view, and answers every
 * /api/flight-times request with the REAL handler (api/flight-times.ts) reading Houston's boards as
 * they would read at that moment. Only `fetch` is stubbed, so the same file can measure any version
 * of the client. The handler's flight-data provider is a stub that knows no flights.
 *
 * The clock runs from 14:00Z to 00:30Z the next day in 15 s steps (the hook's sweep), and the test
 * records what the card shows, which alerts fire, and every request. Every watch follows its flight
 * number: each day must raise the live site's alerts and send its requests (the live values below
 * were measured by running this file against the live code), and the card keeps the route it was
 * saved with, as on the live site. Requests differ only where a number is answered "not found".
 * While the leg shown is not the saved route's, one line under the route says which leg it is
 * (`notes`, Dec 2026); the requests and alerts around it are still the live values.
 *
 * Measuring another version: SIM_OUT=<file> writes each scenario's record there and skips the
 * assertions.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const snapshotMocks = vi.hoisted(() => {
  const mocks = {
    loadScheduleSnapshot: vi.fn(async () => null),
    saveScheduleSnapshot: vi.fn(async () => {}),
    getSupabaseAdmin: vi.fn(async () => null),
    loadBoardsListingFlight: vi.fn(),
  };
  return mocks;
});
vi.mock(process.cwd() + '/api/_schedule-snapshots.ts', () => snapshotMocks);

const ui = vi.hoisted(() => ({
  announce: vi.fn(),
  select: vi.fn(),
  showBmacToast: vi.fn(),
  focusOn: vi.fn(),
  setTab: vi.fn(),
  openAircraft: vi.fn(),
  openDelayExplain: vi.fn(),
}));
vi.mock('../src/app/state/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/ui')>()),
  // Not the My Flights tab: its 1 s countdown would add 54,000 renders to the day.
  useUi: () => ({ ...ui, tab: 'live' }),
}));
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
vi.mock('../src/app/state/feed', () => ({ useFeed: () => ({ flights: [] }) }));
vi.mock('../src/app/state/fleet', () => ({ useFleet: () => ({ fleetByReg: {}, starlink: { tails: new Set() } }) }));
vi.mock('../src/app/state/weather', () => ({
  useWeather: () => ({ weatherOpsByHub: {}, faaIndex: {}, nas: null, faaAsOf: Date.now(), faaStale: false }),
}));
vi.mock('../src/app/state/irops', () => ({ useIrops: () => ({ hubRates: {} }) }));
vi.mock('../src/app/state/schedule', () => ({
  useHubHealth: () => ({ hubs: [], byHub: {} }),
  useSchedule: () => ({ boards: {}, nowSec: () => Math.floor(Date.now() / 1000) }),
}));

import { TooltipProvider } from '@/components/ui/tooltip';
import handler, { __resetFlightTimesCache } from '../api/flight-times.js';
import { resetMirroredQuotaBlock } from '../api/_cost-state.js';
import { WatchProvider } from '../src/app/state/watch';
import { WatchAlertsProvider, useWatchAlerts } from '../src/app/state/watch-alerts';
import type { WatchAlertsValue } from '../src/app/state/watch-alerts';
import MyFlightsView from '../src/app/views/MyFlightsView';
import { clearFlightTimesCache } from '../src/app/views/myflight/useFlightTimes';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { isHost } from './helpers/url-host.js';

const KEY = 'bb_watched_flights';
const STEP_MS = 15000;
const DAY_START = '2026-12-12T14:00:00Z';
const DAY_END = '2026-12-13T00:30:00Z';
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const MEASURE = process.env.SIM_OUT || '';

// ── UA1872's day, as Houston's boards hold it ──
const ROW = JSON.parse(readFileSync(resolve(__dirname, 'fixtures', 'schedule-board-rows.json'), 'utf8')).UA2278_SFO_departures;

type Leg = { from: string; to: string; gate: string; schedDep: string; schedArr: string; realDep: string; realArr: string };
/** Leg 1 is on IAH's arrivals board (Orlando is not a hub); leg 2 on IAH's departures board. */
const LEG1: Leg = { from: 'MCO', to: 'IAH', gate: 'MCO7', schedDep: '2026-12-12T17:00:00Z', schedArr: '2026-12-12T19:40:00Z', realDep: '2026-12-12T17:05:00Z', realArr: '2026-12-12T19:35:00Z' };
const LEG2: Leg = { from: 'IAH', to: 'MSP', gate: 'C30', schedDep: '2026-12-12T21:10:00Z', schedArr: '2026-12-12T23:55:00Z', realDep: '2026-12-12T21:15:00Z', realArr: '2026-12-12T23:50:00Z' };
const LEG1_DEP = sec(LEG1.schedDep);
const LEG2_DEP = sec(LEG2.schedDep);

/** A board row for `leg` as the board reads at `nowMs`: real times only once they have happened. */
function boardRow(leg: Leg, nowMs: number) {
  const r = structuredClone(ROW);
  const departed = nowMs >= Date.parse(leg.realDep);
  const landed = nowMs >= Date.parse(leg.realArr);
  r.identification = { number: { default: 'UA1872' }, callsign: 'UAL1872' };
  r.airport.origin = { code: { iata: leg.from }, info: { gate: leg.gate, terminal: '' }, name: leg.from };
  r.airport.destination = { code: { iata: leg.to }, info: { gate: '', terminal: '' }, name: leg.to };
  r.aircraft = { model: { code: 'B39M', text: 'Boeing 737 MAX 9' }, registration: '' };
  r.time = {
    real: { departure: departed ? sec(leg.realDep) : null, arrival: landed ? sec(leg.realArr) : null },
    estimated: { departure: null, arrival: null },
    scheduled: { departure: sec(leg.schedDep), arrival: sec(leg.schedArr) },
  };
  const word = landed ? 'landed' : departed ? 'departed' : 'scheduled';
  r.status = { icon: '', live: false, text: word, generic: { type: '', status: { text: word, diverted: false } } };
  return r;
}

const sim = { outages: [] as Array<[number, number]>, asks: [] as Array<{ t: number; q: string }> };

function boardsAt(keys: string[]) {
  const now = Date.now();
  if (sim.outages.some(([a, b]) => now >= a && now < b)) return { boards: new Map(), failed: true };
  const boards = new Map();
  const departures = `agg:IAH:departures:${getStartOfHubDay('IAH', 0)}`;
  const arrivals = `agg:IAH:arrivals:${getStartOfHubDay('IAH', 0)}`;
  for (const key of keys) {
    const flights = key === departures ? [boardRow(LEG2, now)] : key === arrivals ? [boardRow(LEG1, now)] : null;
    if (flights) boards.set(key, { data: { flights, total: flights.length }, refreshedAt: now });
  }
  return { boards, failed: false };
}

function createRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null as unknown,
    setHeader(name: string, value: string) { this.headers[name] = value; },
    status(code: number) { this.statusCode = code; return this; },
    end() { return this; },
    json(payload: unknown) { this.body = payload; return this; },
  };
}

/** The network: /api/flight-times through the real handler; the provider knows no flight; the rest is down. */
async function network(input: RequestInfo | URL): Promise<Response> {
  const url = String(input);
  if (isHost(url, 'fr24api.flightradar24.com')) {
    return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  const path = url.replace(/^https?:\/\/[^/]+/, '');
  if (path.startsWith('/api/flight-times')) {
    sim.asks.push({ t: Date.now(), q: path.slice('/api/flight-times?'.length) });
    const res = createRes();
    await handler({ method: 'GET', url: path, headers: { origin: 'http://localhost:3000', 'x-real-ip': '10.9.0.1' } } as never, res as never);
    return new Response(JSON.stringify(res.body), { status: res.statusCode, headers: { 'Content-Type': 'application/json' } });
  }
  if (path.startsWith('/api/push-subscribe')) return new Response(JSON.stringify({ configured: false }), { status: 200 });
  return new Response(JSON.stringify({ error: 'not part of this test' }), { status: 503 });
}

// ── What the card shows ──
const CHIPS = ['NOT FOUND', 'STATUS UNAVAILABLE', 'LOADING...', 'CANCELLED', 'DIVERTED', 'LANDED', 'EN ROUTE', 'DEPARTED', 'DELAYED', 'SCHEDULED'];

type Shown = { header: string; chip: string; data: 'leg1' | 'leg2' | 'none'; notFoundLine: boolean };
function cardNow(flight: string): Shown {
  const h2 = screen.getByRole('heading', { name: flight });
  const card = h2.closest('[data-slot="card"]') as HTMLElement;
  const text = card.textContent || '';
  const routeLine = h2.nextElementSibling?.textContent || '';
  const codes = routeLine.match(/[A-Z?]{3}|\?/g) || [];
  const header = routeLine ? codes.filter((c) => c === '?' || /^[A-Z]{3}$/.test(c)).join('→') : '';
  return {
    header,
    chip: CHIPS.find((c) => text.includes(c)) || '',
    data: text.includes('MCO7') ? 'leg1' : text.includes('C30') ? 'leg2' : 'none',
    notFoundLine: /not found/i.test(text) && /today/i.test(text),
  };
}

type Run = {
  timeline: Array<{ t: string } & Shown>;
  alerts: Array<{ t: string; message: string }>;
  toasts: string[];
  asks: number;
  askKinds: Record<string, number>;
  asksByHour: Record<string, number>;
  askTimes: string[];
  stored: unknown;
  /** The card's other-leg line each time it changes, "(no line)" when it has none. */
  notes: string[];
};

const clock = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/** The line a card shows when its status is another leg's, or '' (MyFlightsView: myFlightOtherLegNote). */
function noteNow(flight: string): string {
  const card = screen.getByRole('heading', { name: flight }).closest('[data-slot="card"]') as HTMLElement;
  const line = Array.from(card.querySelectorAll('p')).find((p) => /^Status shown is for /.test(p.textContent || ''));
  return line?.textContent || '';
}

/** The ask without the flight number, so the record reads "from=IAH&dep=…" or "(number)". */
function askKind(query: string) {
  const params = new URLSearchParams(query);
  params.delete('flight');
  const dep = params.get('dep');
  if (dep) params.set('dep', dep === String(LEG1_DEP) ? 'leg1' : dep === String(LEG2_DEP) ? 'leg2' : dep);
  return params.toString() || '(number)';
}

function Probe({ into }: { into: { current: WatchAlertsValue | null } }) {
  into.current = useWatchAlerts();
  return null;
}

async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

/**
 * One day with one watched entry. `events` run at their time: a board row the Schedule tab would
 * hand the alerts, or the tab being hidden and shown.
 */
async function runDay(entry: Record<string, unknown>, opts: { events?: Array<{ at: string; run: (ctx: { observe: WatchAlertsValue | null }) => void }>; end?: string } = {}): Promise<Run> {
  localStorage.setItem(KEY, JSON.stringify([entry]));
  const handle: { current: WatchAlertsValue | null } = { current: null };
  await act(async () => {
    render(
      <WatchProvider>
        <WatchAlertsProvider>
          <Probe into={handle} />
          <TooltipProvider>
            <MyFlightsView />
          </TooltipProvider>
        </WatchAlertsProvider>
      </WatchProvider>,
    );
    await flush();
  });
  await act(async () => { await flush(); });

  const run: Run = { timeline: [], alerts: [], toasts: [], asks: 0, askKinds: {}, asksByHour: {}, askTimes: [], stored: null, notes: [] };
  let lastNote: string | null = null;
  const end = Date.parse(opts.end || DAY_END);
  const pending = [...(opts.events || [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let seenAlerts = 0;
  let seenToasts = 0;
  while (Date.now() < end) {
    while (pending.length && Date.parse(pending[0].at) <= Date.now()) {
      const ev = pending.shift()!;
      await act(async () => {
        ev.run({ observe: handle.current });
        await flush();
      });
    }
    const shown = cardNow(String(entry.flight));
    const last = run.timeline[run.timeline.length - 1];
    if (!last || last.header !== shown.header || last.chip !== shown.chip || last.data !== shown.data || last.notFoundLine !== shown.notFoundLine) {
      run.timeline.push({ t: clock(Date.now()), ...shown });
    }
    const note = noteNow(String(entry.flight));
    if (note !== lastNote) run.notes.push(`${clock(Date.now())} ${note || '(no line)'}`);
    lastNote = note;
    for (const call of ui.announce.mock.calls.slice(seenAlerts)) run.alerts.push({ t: clock(Date.now()), message: String(call[0]) });
    seenAlerts = ui.announce.mock.calls.length;
    for (const call of ui.showBmacToast.mock.calls.slice(seenToasts)) run.toasts.push(String(call[0]));
    seenToasts = ui.showBmacToast.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(STEP_MS);
      await flush();
    });
  }
  run.asks = sim.asks.length;
  for (const { t, q } of sim.asks) {
    run.askKinds[askKind(q)] = (run.askKinds[askKind(q)] || 0) + 1;
    const hour = `${clock(t).slice(0, 2)}h`;
    run.asksByHour[hour] = (run.asksByHour[hour] || 0) + 1;
    run.askTimes.push(`${new Date(t).toISOString().slice(11, 19)} ${askKind(q)}`);
  }
  run.stored = JSON.parse(localStorage.getItem(KEY) || '[]');
  return run;
}

const results: Record<string, Run> = {};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.parse(DAY_START) });
  localStorage.clear();
  clearFlightTimesCache();
  __resetFlightTimesCache();
  resetMirroredQuotaBlock();
  sim.outages = [];
  sim.asks = [];
  snapshotMocks.loadBoardsListingFlight.mockImplementation(async (keys: string[]) => boardsAt(keys));
  process.env.FR24_API_TOKEN = 'sim-token';
  vi.stubGlobal('fetch', vi.fn(network));
  vi.clearAllMocks();
  snapshotMocks.loadBoardsListingFlight.mockImplementation(async (keys: string[]) => boardsAt(keys));
  vi.stubGlobal('fetch', vi.fn(network));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete process.env.FR24_API_TOKEN;
  vi.useRealTimers();
  clearFlightTimesCache();
  localStorage.clear();
});

/** Longer than the search box's placeholder fade (300 ms), which runs on the real clock. */
const REAL_TIMER_DRAIN_MS = 400;

afterAll(async () => {
  if (MEASURE) writeFileSync(MEASURE, JSON.stringify(results, null, 2));
  // The day runs on a fake clock that covers Date and setInterval only. Each time
  // it passes the search box's four-second placeholder rotation, the box starts a
  // real 300 ms fade timeout. Let the last of those finish while the page still
  // exists; one that fires after the test environment is gone fails the whole run
  // with "window is not defined", though every test passed.
  await new Promise((resolve) => setTimeout(resolve, REAL_TIMER_DRAIN_MS));
});

/** Each scenario: record it, and assert only when not measuring another version. */
function scenario(name: string, body: () => Promise<Run>, check: (run: Run) => void) {
  it(name, async () => {
    const run = await body();
    results[name] = run;
    if (!MEASURE) check(run);
  }, 300_000);
}

const ts = Date.parse(DAY_START) - 3600_000;

const NAMES = {
  byNumber: 'added by flight number (quick add)',
  boardRow: 'IAH→MSP saved from a Schedule-board row',
  pinnedLeg1: 'IAH→MSP saved by the live code with leg 1\'s departure',
  link: 'IAH→MSP from the flight page\'s link, with leg 2\'s departure',
  unknownEnd: 'a route saved from a live row with no destination ("IAH→?")',
  outage: 'a three-minute outage of the boards (18:00–18:03Z)',
  notFound: 'a number no board lists and nothing tracks (UA9999)',
};

type Live = { data: string[]; alerts: string[]; toasts: number; asks: Record<string, number> };
/**
 * The live site's day for each scenario, measured by running this file against the live code
 * (main at v1.37.24) with SIM_OUT set. Every watch showed leg 1 until leg 2 left the gate, then
 * leg 2, whatever route it had saved.
 */
const LIVE: Record<string, Live> = {
  [NAMES.byNumber]: {
    data: ["14:00 SCHEDULED leg1", "17:06 DEPARTED leg1", "19:36 LANDED leg1", "21:10 SCHEDULED leg2", "21:16 DEPARTED leg2", "23:50 LANDED leg2"],
    alerts: ["17:06 🔔 UA1872 MCO→IAH: Departed (was: Scheduled)", "19:36 🔔 UA1872 MCO→IAH: Landed (was: Departed)", "21:16 🔔 UA1872 IAH→MSP: Departed (was: Scheduled)", "23:50 🔔 UA1872 IAH→MSP: Landed (was: Departed)"],
    toasts: 2,
    asks: {"(number)": 504},
  },
  [NAMES.boardRow]: {
    data: ["14:00 SCHEDULED leg1", "17:06 DEPARTED leg1", "19:36 LANDED leg1", "21:10 SCHEDULED leg2", "21:16 DEPARTED leg2", "23:50 LANDED leg2"],
    alerts: ["17:06 🔔 UA1872 MCO→IAH: Departed (was: Scheduled)", "19:36 🔔 UA1872 MCO→IAH: Landed (was: Departed)", "21:16 🔔 UA1872 IAH→MSP: Departed (was: Scheduled)", "23:50 🔔 UA1872 IAH→MSP: Landed (was: Departed)"],
    toasts: 2,
    asks: {"(number)": 504},
  },
  [NAMES.pinnedLeg1]: {
    data: ["14:00 SCHEDULED leg1", "17:06 DEPARTED leg1", "19:36 LANDED leg1", "21:10 SCHEDULED leg2", "21:16 DEPARTED leg2", "23:50 LANDED leg2"],
    alerts: ["17:06 🔔 UA1872 MCO→IAH: Departed (was: Scheduled)", "19:36 🔔 UA1872 MCO→IAH: Landed (was: Departed)", "21:16 🔔 UA1872 IAH→MSP: Departed (was: Scheduled)", "23:50 🔔 UA1872 IAH→MSP: Landed (was: Departed)"],
    toasts: 2,
    asks: {"(number)": 504},
  },
  [NAMES.link]: {
    data: ["14:00 SCHEDULED leg1", "17:06 DEPARTED leg1", "19:36 LANDED leg1", "21:10 SCHEDULED leg2", "21:16 DEPARTED leg2", "23:50 LANDED leg2"],
    alerts: ["21:16 🔔 UA1872 IAH→MSP: Departed (was: Scheduled)", "23:50 🔔 UA1872 IAH→MSP: Landed (was: Departed)"],
    toasts: 1,
    asks: {"(number)": 504},
  },
  [NAMES.unknownEnd]: {
    data: ["14:00 SCHEDULED leg1", "17:06 DEPARTED leg1", "19:36 LANDED leg1", "21:10 SCHEDULED leg2", "21:16 DEPARTED leg2", "23:50 LANDED leg2"],
    alerts: ["19:36 🔔 UA1872 MCO→IAH: Landed (was: airborne)", "21:16 🔔 UA1872 IAH→MSP: Departed (was: Scheduled)", "23:50 🔔 UA1872 IAH→MSP: Landed (was: Departed)"],
    toasts: 2,
    asks: {"(number)": 504},
  },
  [NAMES.outage]: {
    data: ["14:00 SCHEDULED leg1", "17:06 DEPARTED leg1"],
    alerts: ["17:06 🔔 UA1872 MCO→IAH: Departed (was: Scheduled)"],
    toasts: 0,
    asks: {"(number)": 292},
  },
};

const dataSeq = (run: Run) => run.timeline.map((e) => `${e.t} ${e.chip} ${e.data}`);
const alertSeq = (run: Run) => run.alerts.map((a) => `${a.t} ${a.message}`);

/**
 * What a visitor sees and hears is the live site's, and so are the requests. The card's route is the
 * one it was saved with (the live site's), whichever leg it shows: `route(e)` says which that is.
 */
function asLive(name: string, run: Run, route: (e: Run['timeline'][number]) => string) {
  const live = LIVE[name];
  expect(dataSeq(run)).toEqual(live.data);
  expect(alertSeq(run)).toEqual(live.alerts);
  expect(run.toasts).toHaveLength(live.toasts);
  expect(run.askKinds).toEqual(live.asks);
  for (const e of run.timeline) expect(`${e.t} ${e.header}`).toBe(`${e.t} ${route(e)}`);
}


/** The card's line while it shows leg 1 or leg 2 under another route. */
const LINE_LEG1 = "Status shown is for UA1872's MCO → IAH leg.";
const LINE_LEG2 = "Status shown is for UA1872's IAH → MSP leg.";

describe('a day of UA1872 (MCO→IAH, then IAH→MSP) on My Flights', () => {
  scenario(NAMES.byNumber, () => runDay({ flight: 'UA1872', route: '', status: '', ts }), (run) => {
    asLive(NAMES.byNumber, run, () => 'MCO→IAH');
    // Headed MCO→IAH all day: leg 2's status, from when it is answered, is named as leg 2's.
    expect(run.notes).toEqual(['14:00 (no line)', `21:10 ${LINE_LEG2}`]);
    // The route it learned from its first answer is stored, as on the live site.
    expect(run.stored).toEqual([expect.objectContaining({ route: 'MCO→IAH' })]);
  });

  scenario(NAMES.boardRow, () => runDay({ flight: 'UA1872', route: 'IAH→MSP', status: 'Scheduled', ts }), (run) => {
    asLive(NAMES.boardRow, run, () => 'IAH→MSP');
    // Headed IAH→MSP: leg 1's status is named as leg 1's until leg 2 is answered.
    expect(run.notes).toEqual([`14:00 ${LINE_LEG1}`, '21:10 (no line)']);
  });

  scenario(NAMES.pinnedLeg1, () => runDay({ flight: 'UA1872', route: 'IAH→MSP', status: 'Scheduled', ts, dep: LEG1_DEP }), (run) => {
    asLive(NAMES.pinnedLeg1, run, () => 'IAH→MSP');
    expect(run.notes).toEqual([`14:00 ${LINE_LEG1}`, '21:10 (no line)']);
  });

  scenario(NAMES.link, () => runDay({ flight: 'UA1872', route: 'IAH→MSP', status: '', ts, dep: LEG2_DEP }), (run) => {
    asLive(NAMES.link, run, () => 'IAH→MSP');
    expect(run.notes).toEqual([`14:00 ${LINE_LEG1}`, '21:10 (no line)']);
  });

  scenario(NAMES.unknownEnd, () => runDay({ flight: 'UA1872', route: 'IAH→?', status: 'airborne', ts }), (run) => {
    // "IAH → ?" all day, as on the live site, and the stored route is left as it was saved.
    asLive(NAMES.unknownEnd, run, () => 'IAH→?');
    // An end it does not know: no line, whichever leg it shows.
    expect(run.notes).toEqual(['14:00 (no line)']);
    expect(run.stored).toEqual([expect.objectContaining({ route: 'IAH→?' })]);
  });

  scenario(NAMES.outage, () => {
    sim.outages = [[Date.parse('2026-12-12T18:00:00Z'), Date.parse('2026-12-12T18:03:00Z')]];
    return runDay({ flight: 'UA1872', route: 'IAH→MSP', status: 'Scheduled', ts }, { end: '2026-12-12T19:00:00Z' });
  }, (run) => {
    asLive(NAMES.outage, run, () => 'IAH→MSP');
    expect(run.notes).toEqual([`14:00 ${LINE_LEG1}`]);
    // A failed load is asked again on the live site's timing: every 15 s while the boards are down.
    expect(run.askTimes.filter((a) => a.slice(0, 8) >= '17:58:00' && a.slice(0, 8) <= '18:06:00')).toEqual(LIVE_OUTAGE_ASK_TIMES);
  });

  scenario(NAMES.notFound, () => runDay({ flight: 'UA9999', route: '', status: '', ts }), (run) => {
    // The card says so as soon as on the live site, and keeps saying it.
    expect(run.timeline.map((e) => `${e.t} ${e.chip}`)).toEqual(['14:00 LOADING...', '14:00 STATUS UNAVAILABLE']);
    expect(run.alerts).toEqual([]);
    expect(run.notes).toEqual(['14:00 (no line)']);
    // The second "not found" in a row waits a minute, then 2, 4 and every 5 minutes (it was every
    // refresh, 15 s, until Dec 2026).
    expect(run.asksByHour).toEqual(NOT_FOUND_BY_HOUR);
  });
});

/** The live site's requests from 17:58 to 18:06 through the outage. */
const LIVE_OUTAGE_ASK_TIMES: string[] = ["17:58:00 (number)", "17:59:00 (number)", "18:00:00 (number)", "18:00:15 (number)", "18:00:30 (number)", "18:00:45 (number)", "18:01:00 (number)", "18:01:15 (number)", "18:01:30 (number)", "18:01:45 (number)", "18:02:00 (number)", "18:02:15 (number)", "18:02:30 (number)", "18:02:45 (number)", "18:03:00 (number)", "18:04:00 (number)", "18:05:00 (number)", "18:06:00 (number)"];
/** How often the card asks about a number nobody lists, by hour (14h is the first, from 14:00). */
const NOT_FOUND_BY_HOUR: Record<string, number> = {"14h": 14, "15h": 12, "16h": 11, "17h": 12, "18h": 11, "19h": 12, "20h": 11, "21h": 11, "22h": 12, "23h": 11, "00h": 6};
