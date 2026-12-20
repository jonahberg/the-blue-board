// @vitest-environment jsdom
/**
 * The My Flights view as a visitor sees it, with its stores stubbed and /api/flight-times answered
 * by the test (Dec 12 2026).
 *
 * Every card asks by flight number and shows whichever leg is answered, as it always has.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FlightTimes, WatchedFlight } from '../src/app/data/types';

const h = vi.hoisted(() => ({
  watched: [] as unknown[],
  answer: null as unknown,
  weather: {
    weatherOpsByHub: {} as Record<string, unknown>,
    faaIndex: {},
    nas: null,
    faaAsOf: 0 as number | null,
    faaStale: false,
    faaUnknownSince: null as number | null,
  },
  boards: {} as Record<string, unknown>,
}));

const ui = vi.hoisted(() => ({ openDelayExplain: vi.fn(), openAircraft: vi.fn() }));
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
const api = vi.hoisted(() => ({ fetchFlightTimes: vi.fn() }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchFlightTimes: api.fetchFlightTimes,
  fetchAircraftHistory: () => new Promise(() => {}),
  fetchCheckFlight: () => new Promise(() => {}),
  fetchPredictFlight: () => new Promise(() => {}),
}));
const watchSpy = vi.hoisted(() => ({ toggle: vi.fn((..._args: unknown[]) => true), updateRoute: vi.fn() }));
vi.mock('../src/app/state/watch', () => ({
  useWatch: () => ({
    watched: h.watched,
    updateRoute: watchSpy.updateRoute,
    toggle: watchSpy.toggle,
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
    openAircraft: ui.openAircraft,
    openDelayExplain: ui.openDelayExplain,
    announce: () => {},
  }),
}));
vi.mock('../src/app/state/feed', () => ({ useFeed: () => ({ flights: [] }) }));
vi.mock('../src/app/state/fleet', () => ({ useFleet: () => ({ fleetByReg: {}, starlink: { tails: new Set() } }) }));
vi.mock('../src/app/state/weather', () => ({ useWeather: () => h.weather }));
vi.mock('../src/app/state/irops', () => ({ useIrops: () => ({ hubRates: {} }) }));
vi.mock('../src/app/state/schedule', () => ({
  useHubHealth: () => ({ hubs: [], byHub: {} }),
  useSchedule: () => ({ boards: h.boards, nowSec: () => Math.floor(Date.now() / 1000) }),
}));

import { TooltipProvider } from '@/components/ui/tooltip';
import MyFlightsView from '../src/app/views/MyFlightsView';
import { clearFlightTimesCache } from '../src/app/views/myflight/useFlightTimes';

const iso = (minutesFromNow: number) => new Date(Date.now() + minutesFromNow * 60000).toISOString();

function leg(origin: string, destination: string, overrides: Partial<FlightTimes> = {}): FlightTimes {
  return {
    success: true,
    flight: 'UA1872',
    origin: { iata: origin, terminal: 'B', gate: '12' },
    destination: { iata: destination, terminal: 'C', gate: 'C30' },
    departure: { gate: { scheduled: iso(-90), estimated: '', actual: iso(-85) }, takeoff: {} },
    arrival: { gate: { scheduled: iso(70), estimated: iso(65), actual: '' }, landing: {} },
    status: 'en-route',
    cancelled: false,
    diverted: false,
    source: 'schedule-cache',
    ...overrides,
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
  clearFlightTimesCache();
  h.weather = { weatherOpsByHub: {}, faaIndex: {}, nas: null, faaAsOf: Date.now(), faaStale: false, faaUnknownSince: null };
  h.boards = {};
  api.fetchFlightTimes.mockImplementation(async () => {
    if (h.answer instanceof Error) throw h.answer;
    return h.answer;
  });
});

afterEach(() => {
  cleanup();
  clearFlightTimesCache();
  vi.clearAllMocks();
});

async function view(watched: WatchedFlight[], answer: FlightTimes | Error) {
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

// UA1872 flies MCO→IAH, then IAH→MSP. A card asks by flight number, shows whichever leg is answered
// and keeps the route it was saved with, for its header, its risk badge's airports and the AI
// explanation, exactly as the live site does (Dec 12 2026: naming the leg shown instead moved the
// badge onto that leg's airports, and a ground stop at the watched leg's destination read LOW).
describe('My Flights: a card keeps its saved route, as on the live site', () => {
  const card = () => screen.getByRole('heading', { name: 'UA1872' }).closest('[data-slot="card"]') as HTMLElement;
  const routeLine = () => (screen.getByRole('heading', { name: 'UA1872' }).nextElementSibling?.textContent || '');

  it('saved IAH→MSP while the number is answered with MCO→IAH in the air: IAH → MSP over that leg\'s data', async () => {
    await view([{ flight: 'UA1872', route: 'IAH→MSP', status: '', ts: 1 }], leg('MCO', 'IAH'));
    expect(api.fetchFlightTimes).toHaveBeenCalledWith('UA1872', undefined, undefined);
    expect(routeLine()).toMatch(/\(IAH\) → .*\(MSP\)/);
    expect(card().textContent).toContain('EN ROUTE');
    expect(card().textContent).toContain('Gate 12');
  });

  it('the badge and its explanation stay on the saved route, the leg shown marked as another leg', async () => {
    const leg1 = leg('MCO', 'IAH', {
      departure: { gate: { scheduled: iso(45), estimated: '', actual: '' }, takeoff: {} },
      arrival: { gate: { scheduled: iso(205), estimated: '', actual: '' }, landing: {} },
      status: 'scheduled',
    } as Partial<FlightTimes>);
    await view([{ flight: 'UA1872', route: 'IAH→MSP', status: '', ts: 1 }], leg1);
    expect(card().textContent).toMatch(/(V\.HIGH|HIGH|MOD|LOW) RISK/);
    await act(async () => {
      screen.getByRole('button', { name: 'Explain Delay Risk' }).click();
    });
    const context = ui.openDelayExplain.mock.calls[0][0] as { route: string; facts: Record<string, unknown> };
    expect(context.route).toBe('IAH→MSP');
    expect(context.facts).toMatchObject({ origin: 'IAH', destination: 'MSP', otherLeg: { origin: 'MCO', destination: 'IAH' } });
  });

  it('saved "IAH→?" while the number is answered with MCO→IAH, 70 minutes late: the explanation gets no times, marked as another leg, as on the live site', async () => {
    const late = leg('MCO', 'IAH', {
      departure: { gate: { scheduled: iso(30), estimated: iso(100), actual: '' }, takeoff: {} },
      arrival: { gate: { scheduled: iso(190), estimated: iso(260), actual: '' }, landing: {} },
      status: 'delayed',
    } as Partial<FlightTimes>);
    await view([{ flight: 'UA1872', route: 'IAH→?', status: '', ts: 1 }], late);
    await act(async () => {
      screen.getByRole('button', { name: 'Explain Delay Risk' }).click();
    });
    const context = ui.openDelayExplain.mock.calls[0][0] as { route: string; facts: Record<string, unknown> };
    expect(context.route).toBe('IAH→?');
    expect(context.facts).toMatchObject({
      origin: 'IAH',
      destination: '?',
      otherLeg: { origin: 'MCO', destination: 'IAH' },
      times: { schedDep: null, schedArr: null, estDep: null, estArr: null },
    });
  });

  it('a watch saved by number whose first answer is diverted stores and shows that answer\'s route, as the live site does', async () => {
    const diverted = leg('DEN', 'MKE', { diverted: true, status: 'diverted' } as Partial<FlightTimes>);
    await view([{ flight: 'UA1872', route: '', status: '', ts: 1 }], diverted);
    expect(watchSpy.updateRoute).toHaveBeenCalledWith('UA1872', 'DEN→MKE');
    expect(routeLine()).toMatch(/\(DEN\) → .*\(MKE\)/);
  });

  it('a watch saved by number: the route of its first answer', async () => {
    await view([{ flight: 'UA1872', route: '', status: '', ts: 1 }], leg('MCO', 'IAH'));
    expect(api.fetchFlightTimes).toHaveBeenCalledWith('UA1872', undefined, undefined);
    expect(routeLine()).toMatch(/\(MCO\) → .*\(IAH\)/);
  });
});

// With the FAA status stale, or its first fetch failed, the risk model gets no FAA programs at all:
// an ORD→EWR flight under an EWR ground stop scored 4/100 and the card said a plain LOW (Dec 12
// 2026). The score is left as it is (the prediction log grades it); a mark in the badge's control
// says the FAA status could not be read. Never while the first FAA answer is still on its way.
describe('My Flights: the risk badge says when the FAA status could not be read', () => {
  const RISK = /(V\.HIGH|HIGH|MOD|LOW) RISK/;
  const ahead = () =>
    leg('IAH', 'MSP', {
      departure: { gate: { scheduled: iso(160), estimated: '', actual: '' }, takeoff: {} },
      arrival: { gate: { scheduled: iso(325), estimated: '', actual: '' }, landing: {} },
      status: 'scheduled',
    } as Partial<FlightTimes>);
  const card = (flight: string) => screen.getByRole('heading', { name: flight }).closest('[data-slot="card"]') as HTMLElement;
  const UNKNOWN_SINCE = Date.now() - 10 * 60000;

  it('FAA status current: the badge alone', async () => {
    await view([{ flight: 'UA1872', route: 'IAH→MSP', status: '', ts: 1 }], ahead());
    expect(card('UA1872').textContent).toMatch(RISK);
    expect(card('UA1872').textContent).not.toContain('NO FAA DATA');
  });

  it('the first FAA answer still on its way: the badge alone, no mark', async () => {
    h.weather = { ...h.weather, faaAsOf: null, faaStale: false, faaUnknownSince: null };
    await view([{ flight: 'UA1872', route: 'IAH→MSP', status: '', ts: 1 }], ahead());
    expect(card('UA1872').textContent).toMatch(RISK);
    expect(card('UA1872').textContent).not.toContain('NO FAA DATA');
  });

  it('the first FAA fetch failed: the badge carries the mark, inside its own control', async () => {
    h.weather = { ...h.weather, faaAsOf: null, faaStale: false, faaUnknownSince: UNKNOWN_SINCE };
    await view([{ flight: 'UA1872', route: 'IAH→MSP', status: '', ts: 1 }], ahead());
    expect(card('UA1872').textContent).toMatch(RISK);
    expect(card('UA1872').textContent).toContain('NO FAA DATA');
    // Not another chip in the row: a third chip wrapped a phone card's header (89 → 165 px at 390 px).
    const mark = screen.getByText('NO FAA DATA');
    const control = mark.closest('button') as HTMLElement;
    expect(control.textContent).toContain('RISK');
    // A screen reader hears it in plain words, as part of the badge's control.
    expect(screen.getByRole('button', { name: /RISK\s*No FAA data: the site could not read the FAA status/ })).toBe(control);
    expect(mark.getAttribute('aria-hidden')).toBe('true');
  });

  it('the FAA answer has gone stale: the badge carries the mark', async () => {
    h.weather = { ...h.weather, faaStale: true, faaUnknownSince: UNKNOWN_SINCE };
    await view([{ flight: 'UA1872', route: 'IAH→MSP', status: '', ts: 1 }], ahead());
    expect(card('UA1872').textContent).toMatch(RISK);
    expect(card('UA1872').textContent).toContain('NO FAA DATA');
  });

  it('the Schedule board\'s score, reused when the card has no times, carries it too', async () => {
    h.weather = {
      ...h.weather,
      faaAsOf: null,
      faaUnknownSince: UNKNOWN_SINCE,
      weatherOpsByHub: { ORD: { level: 'SEVERE', reasons: ['thunderstorms'], hasThunderstorms: true, gustKt: 41 } },
    };
    const departure = Math.floor(Date.now() / 1000) + 2 * 3600;
    h.boards = {
      'ORD-departures-0': {
        hub: 'ORD',
        dir: 'departures',
        rows: [
          {
            identification: { number: { default: 'UA500' } },
            status: { text: 'Expected', generic: { status: { text: 'scheduled' } } },
            airport: { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: 'EWR' } } },
            time: { scheduled: { departure, arrival: departure + 2 * 3600 }, estimated: {}, real: {} },
          },
        ],
      },
    };
    const { ApiError } = await vi.importActual<typeof import('../src/app/data/api')>('../src/app/data/api');
    await view([{ flight: 'UA500', route: 'ORD→EWR', status: '', ts: 1 }], new ApiError(404, '/api/flight-times → HTTP 404'));
    expect(card('UA500').textContent).toMatch(RISK);
    expect(card('UA500').textContent).toContain('NO FAA DATA');
  });

  it('no score (RISK N/A): no mark beside it', async () => {
    h.weather = { ...h.weather, faaStale: true, faaUnknownSince: UNKNOWN_SINCE };
    const { ApiError } = await vi.importActual<typeof import('../src/app/data/api')>('../src/app/data/api');
    await view([{ flight: 'UA500', route: 'ORD→EWR', status: '', ts: 1 }], new ApiError(404, '/api/flight-times → HTTP 404'));
    expect(card('UA500').textContent).toContain('RISK N/A');
    expect(card('UA500').textContent).not.toContain('NO FAA DATA');
  });
});
describe('My Flights before a flight is tracked', () => {
  it('offers each planning tool once before the inputs and preserves the connection deep link', async () => {
    await view([], leg('MCO', 'IAH'));
    const field = screen.getByRole('textbox', { name: 'Add a flight to track' });
    for (const [name, path] of [
      ['Compare flights', '/routes'], ['Compare layovers', '/routes/compare'], ['Test a delay', '/connections'],
    ]) {
      const link = screen.getByRole('link', { name });
      expect(link.getAttribute('href')).toBe(path);
      expect(link.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getByRole('region', { name: 'Check my connection' }).id).toBe('myflight-check');
    expect(api.fetchFlightTimes).not.toHaveBeenCalled();
  });

  it('validates a flight, opens a tail, and tracks a valid number from the visible button', async () => {
    await view([], leg('MCO', 'IAH'));
    const field = screen.getByRole('textbox', { name: 'Add a flight to track' });
    fireEvent.change(field, { target: { value: 'ORD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Track' }));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'N37502' } });
    fireEvent.click(screen.getByRole('button', { name: 'View tail' }));
    expect(ui.openAircraft).toHaveBeenCalledWith('N37502');
    expect(watchSpy.toggle).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'UA-929' } });
    fireEvent.click(screen.getByRole('button', { name: 'Track' }));
    expect(watchSpy.toggle.mock.calls).toEqual([['UA929', '', '']]);
  });

  it('keeps Enter as a shortcut to track a flight by number', async () => {
    await view([], leg('MCO', 'IAH'));
    const field = screen.getByRole('textbox', { name: 'Add a flight to track' });
    fireEvent.change(field, { target: { value: 'ua 929' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(watchSpy.toggle.mock.calls).toEqual([['UA929', '', '']]);
  });
});
