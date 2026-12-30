// @vitest-environment jsdom
/**
 * A My Flights card says which leg its status is about (Dec 2026).
 *
 * UA1872 flies MCO→IAH, then IAH→MSP. A card keeps the route it was saved with in its header and
 * shows whichever leg the number is answered with, as the live site does. When that answer is
 * another leg (delay-explain-inputs.js myFlightOtherLeg, the risk score's own test), one plain line
 * under the header's route says so, before the status in reading order:
 * "Status shown is for UA1872's MCO → IAH leg." Words only: the request, the header, the risk badge
 * and the explanation are what they were, compared below with the line switched off.
 */

import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FlightTimes, WatchedFlight } from '../src/app/data/types';

const h = vi.hoisted(() => ({
  watched: [] as unknown[],
  answer: null as unknown,
  noteOff: false,
  models: [] as Record<string, unknown>[],
}));

const ui = vi.hoisted(() => ({ openDelayExplain: vi.fn() }));
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
const api = vi.hoisted(() => ({ fetchFlightTimes: vi.fn() }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchFlightTimes: api.fetchFlightTimes,
  fetchAircraftHistory: () => new Promise(() => {}),
  fetchCheckFlight: () => new Promise(() => {}),
  fetchPredictFlight: () => new Promise(() => {}),
}));
vi.mock('../src/app/state/watch', () => ({
  useWatch: () => ({
    watched: h.watched,
    updateRoute: () => {},
    toggle: () => true,
    isWatched: (flight: string) => (h.watched as WatchedFlight[]).some((entry) => entry.flight === flight),
    clearAll: () => {},
  }),
}));
vi.mock('../src/app/state/ui', () => ({
  useUi: () => ({
    tab: 'myflight',
    select: () => {},
    focusOn: () => {},
    setTab: () => {},
    openAircraft: () => {},
    openDelayExplain: ui.openDelayExplain,
    announce: () => {},
  }),
}));
vi.mock('../src/app/state/feed', () => ({ useFeed: () => ({ flights: [] }) }));
vi.mock('../src/app/state/fleet', () => ({ useFleet: () => ({ fleetByReg: {}, starlink: { tails: new Set() } }) }));
vi.mock('../src/app/state/weather', () => ({
  useWeather: () => ({ weatherOpsByHub: {}, faaIndex: {}, nas: null, faaAsOf: Date.now(), faaStale: false, faaUnknownSince: null }),
}));
vi.mock('../src/app/state/irops', () => ({ useIrops: () => ({ hubRates: {} }) }));
vi.mock('../src/app/state/schedule', () => ({
  useHubHealth: () => ({ hubs: [], byHub: {} }),
  useSchedule: () => ({ boards: {}, nowSec: () => Math.floor(Date.now() / 1000) }),
}));
// The line switched off on demand, so a card can be compared with and without it.
vi.mock('../src/lib/my-flight-leg-note.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/my-flight-leg-note.js')>();
  return {
    ...actual,
    myFlightOtherLegNote: (...args: Parameters<typeof actual.myFlightOtherLegNote>) => (h.noteOff ? '' : actual.myFlightOtherLegNote(...args)),
  };
});
// Every model the view hands its cards, then the real card.
vi.mock('../src/app/views/myflight/FlightCard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/views/myflight/FlightCard')>();
  return {
    ...actual,
    FlightCard: (props: Parameters<typeof actual.FlightCard>[0]) => {
      h.models.push(props.model as unknown as Record<string, unknown>);
      return createElement(actual.FlightCard, props);
    },
  };
});

import { TooltipProvider } from '@/components/ui/tooltip';
import MyFlightsView from '../src/app/views/MyFlightsView';
import { clearFlightTimesCache } from '../src/app/views/myflight/useFlightTimes';

const NOW = Date.parse('2026-12-12T15:00:00.000Z');
const iso = (minutesFromNow: number) => new Date(NOW + minutesFromNow * 60000).toISOString();

/** The number's answer for one leg, 25 minutes late and still on the ground (so the card scores it and shows a badge). */
function leg(origin: string, destination: string): FlightTimes {
  return {
    success: true,
    flight: 'UA1872',
    origin: { iata: origin, terminal: 'B', gate: '12' },
    destination: { iata: destination, terminal: 'C', gate: 'C30' },
    departure: { gate: { scheduled: iso(45), estimated: iso(70), actual: '' }, takeoff: {} },
    arrival: { gate: { scheduled: iso(205), estimated: iso(230), actual: '' }, landing: {} },
    status: 'scheduled',
    cancelled: false,
    diverted: false,
    source: 'schedule-cache',
  } as FlightTimes;
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  clearFlightTimesCache();
  h.noteOff = false;
  h.models = [];
  api.fetchFlightTimes.mockImplementation(async () => h.answer);
});

afterEach(() => {
  cleanup();
  clearFlightTimesCache();
  vi.clearAllMocks();
  vi.useRealTimers();
});

async function view(watched: WatchedFlight[], answer: FlightTimes) {
  h.watched = watched;
  h.answer = answer;
  await act(async () => {
    render(
      <TooltipProvider>
        <MyFlightsView />
      </TooltipProvider>,
    );
  });
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

const card = () => screen.getByRole('heading', { name: 'UA1872' }).closest('[data-slot="card"]') as HTMLElement;
const note = () => Array.from(card().querySelectorAll('p')).find((p) => /^Status shown is for /.test(p.textContent || '')) ?? null;
const saved = (route: string): WatchedFlight[] => [{ flight: 'UA1872', route, status: '', ts: 1 }];

describe('My Flights: a card says when its status is another leg\'s', () => {
  it('saved IAH→MSP, answered with MCO→IAH: one line names UA1872\'s MCO → IAH leg', async () => {
    await view(saved('IAH→MSP'), leg('MCO', 'IAH'));
    expect(note()?.textContent).toBe("Status shown is for UA1872's MCO → IAH leg.");
    // Visible without hover: plain text, not a tooltip or a title, not hidden from anyone.
    expect(note()?.getAttribute('title')).toBeNull();
    expect(note()?.closest('[aria-hidden="true"], .sr-only, [hidden]')).toBeNull();
  });

  it('read before the status, the times and the gates it is about, under the header\'s route', async () => {
    await view(saved('IAH→MSP'), leg('MCO', 'IAH'));
    const line = note()!;
    const route = screen.getByRole('heading', { name: 'UA1872' }).nextElementSibling as HTMLElement;
    expect(route.textContent).toMatch(/\(IAH\) → .*\(MSP\)/);
    expect(route.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const after of [screen.getByText('DELAYED'), screen.getByText('Origin Gate'), screen.getByText('DELAY FACTORS')]) {
      expect(line.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('its own full-width row of the header, drawn last, so the status block stays where it was', async () => {
    // A line inside the route's column widened it and pushed the countdown, chip and badge onto a
    // second row on phones (89 → 181 px). As the header's last row it moves nothing: measured with
    // the built CSS at 320–1280 px (DESIGN.md 2026-12-13).
    await view(saved('IAH→MSP'), leg('MCO', 'IAH'));
    const line = note()!;
    const header = card().firstElementChild as HTMLElement;
    const [routeColumn, ...rest] = Array.from(header.children);
    expect(line.parentElement).toBe(header);
    expect(routeColumn.querySelector('h2')?.textContent).toBe('UA1872');
    // DOM order, which a screen reader follows: route column, the line, the status block.
    expect(rest[0]).toBe(line);
    expect(rest[1].textContent).toContain('DELAYED');
    expect(rest).toHaveLength(2);
    expect(line.className.split(/\s+/)).toEqual(expect.arrayContaining(['order-last', 'basis-full']));
  });

  it('no line when the answer is the card\'s own leg', async () => {
    await view(saved('IAH→MSP'), leg('IAH', 'MSP'));
    expect(card().textContent).toContain('DELAYED');
    expect(note()).toBeNull();
    expect(card().textContent).not.toMatch(/Status shown is for/);
  });

  it('no line when an end of the card\'s route is unknown ("IAH → ?"), whichever leg answers', async () => {
    await view(saved('IAH→?'), leg('MCO', 'IAH'));
    expect(card().textContent).toContain('DELAYED');
    expect(note()).toBeNull();
    cleanup();
    clearFlightTimesCache();
    await view(saved('IAH→?'), leg('IAH', 'MSP'));
    expect(card().textContent).toContain('DELAYED');
    expect(note()).toBeNull();
  });

  it('no line when the answer names no destination', async () => {
    await view(saved('IAH→MSP'), leg('MCO', ''));
    expect(card().textContent).toContain('DELAYED');
    expect(note()).toBeNull();
  });
});

describe('words only: the card is the same with and without the line', () => {
  /** One render: the card's markup, every model the view built, and what "Explain Delay Risk" hands the dialog. */
  async function capture(watched: WatchedFlight[], answer: FlightTimes, noteOff: boolean) {
    cleanup();
    clearFlightTimesCache();
    h.models = [];
    h.noteOff = noteOff;
    ui.openDelayExplain.mockClear();
    await view(watched, answer);
    const html = card().outerHTML;
    const header = (screen.getByRole('heading', { name: 'UA1872' }).nextElementSibling as HTMLElement).outerHTML;
    const badge = screen.getByText('DELAY FACTORS').outerHTML;
    await act(async () => {
      screen.getByRole('button', { name: 'Explain Delay Risk' }).click();
    });
    const explain = ui.openDelayExplain.mock.calls.map((call) => call[0]);
    const models = h.models.map((model) => {
      const { otherLegNote: _, ...rest } = model;
      return JSON.parse(JSON.stringify(rest));
    });
    return { html, header, badge, explain, models, line: note()?.outerHTML ?? '' };
  }

  for (const [name, route, answer] of [
    ['another leg', 'IAH→MSP', leg('MCO', 'IAH')],
    ['the same leg', 'IAH→MSP', leg('IAH', 'MSP')],
    ['"IAH → ?"', 'IAH→?', leg('MCO', 'IAH')],
  ] as const) {
    it(`${name}: header, risk badge, explanation and every other model field identical`, async () => {
      const on = await capture(saved(route), answer, false);
      const off = await capture(saved(route), answer, true);
      expect(on.models.length).toBeGreaterThan(0);
      expect(on.models).toEqual(off.models);
      expect(on.header).toBe(off.header);
      expect(on.badge).toBe(off.badge);
      expect(on.explain).toEqual(off.explain);
      expect(on.explain).toHaveLength(1);
      // The line is the only difference in the card's markup.
      expect(on.html.replace(on.line, '')).toBe(off.html);
      expect(off.line).toBe('');
      expect(on.line !== '').toBe(name === 'another leg');
    });
  }
});
