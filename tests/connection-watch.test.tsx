// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WatchProvider } from '../src/app/state/watch';
import { WatchAlertsProvider } from '../src/app/state/watch-alerts';
import MyFlightsView from '../src/app/views/MyFlightsView';
import { clearFlightTimesCache } from '../src/app/views/myflight/useFlightTimes';
import { planConnectionWatch } from '../src/lib/connection-watch.js';
import { manualConnectionOutcome } from '../src/lib/connection-pairing.js';

const ui = vi.hoisted(() => ({ tab: 'myflight', announce: vi.fn() }));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ui }));
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
vi.mock('../src/app/state/feed', () => ({ useFeed: () => ({ flights: [] }) }));
vi.mock('../src/app/state/fleet', () => ({ useFleet: () => ({ fleetByReg: {}, starlink: { tails: new Set() } }) }));
vi.mock('../src/app/state/weather', () => ({
  useWeather: () => ({ weatherOpsByHub: {}, faaIndex: {}, nas: null, faaAsOf: Date.now(), faaStale: false }),
}));
vi.mock('../src/app/state/irops', () => ({ useIrops: () => ({ hubRates: {} }) }));
vi.mock('../src/app/state/schedule', () => ({
  useHubHealth: () => ({ hubs: [], byHub: {} }),
  useSchedule: vi.fn(() => ({ boards: {}, nowSec: () => Math.floor(Date.now() / 1000) })),
}));

const key = 'bb_watched_flights';
const now = Date.parse('2026-09-28T13:00:00Z');
const iso = (mins: number) => new Date(now + mins * 60000).toISOString();
const leg = (flight: string, from: string, to: string, dep: number, arr: number) => ({
  flight, success: true, status: 'scheduled',
  origin: { iata: from }, destination: { iata: to },
  departure: { gate: { scheduled: iso(dep) }, takeoff: {} },
  arrival: { gate: { scheduled: iso(arr) }, landing: {} },
});
const first = leg('UA1215', 'ALB', 'ORD', 55, 209);
const second = leg('UA786', 'ORD', 'LGA', 270, 380);
const earlier = leg('UA786', 'ICT', 'ORD', 80, 192);
const connection = (a = first, b = second) => manualConnectionOutcome(a, b, a.flight, b.flight).conn;
const dep = (mins: number) => now / 1000 + mins * 60;
const api = vi.fn(async (path: string) => {
  const url = new URL(path, 'https://example.org');
  if (url.pathname.includes('push')) return Response.json({ configured: false });
  const flight = url.searchParams.get('flight');
  return Response.json(flight === 'UA1215' ? first : url.searchParams.get('from') === 'ORD' ? second : earlier);
});

const analytics = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubGlobal('fetch', api);
  vi.stubGlobal('va', analytics.mockClear());
  api.mockClear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  clearFlightTimesCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => {
    render(<TooltipProvider><WatchProvider><WatchAlertsProvider>
      <MyFlightsView />
    </WatchAlertsProvider></WatchProvider></TooltipProvider>);
  });
}
const check = async () => {
  fireEvent.change(screen.getByLabelText('Inbound flight number'), { target: { value: '1215' } });
  fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: 'UA786' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check' })); });
};
const paths = () => api.mock.calls.map(([path]) => path).filter((p) => p.includes('flight-times'));

describe('saving a checked connection', () => {
  it('uses the checked leg immediately, follows it after reload and shares each request with alerts', async () => {
    await mount();
    await check();
    expect(paths()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Watch both flights' }));
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject([
      { flight: 'UA1215', route: 'ALB→ORD', dep: dep(55) },
      { flight: 'UA786', route: 'ORD→LGA', dep: dep(270) },
    ]);
    expect(paths()).toHaveLength(3);
    expect(screen.getByRole('group', { name: 'Watching UA1215 to UA786 at ORD' })).toBe(document.activeElement);
    expect(screen.queryByRole('button', { name: 'Watch both flights' })).toBeNull();
    cleanup();
    clearFlightTimesCache();
    api.mockClear();
    await mount();
    expect(paths()).toEqual([
      `/api/flight-times?flight=UA1215&from=ALB&dep=${dep(55)}`,
      `/api/flight-times?flight=UA786&from=ORD&dep=${dep(270)}`,
    ]);
    expect(screen.getByRole('group', { name: 'Watching UA1215 to UA786 at ORD' })).toBeTruthy();
    // Start, check and save count once each, including across the automatic reload.
    expect(analytics.mock.calls).toEqual([
      ['event', { name: 'feature_used', data: { feature: 'connection', action: 'start', surface: 'my_flights' } }],
      ['event', { name: 'feature_used', data: { feature: 'connection', action: 'check', surface: 'my_flights' } }],
      ['event', { name: 'feature_used', data: { feature: 'connection', action: 'watch_pair', surface: 'my_flights' } }],
    ]);
  });

  it('does not silently follow a different day or an earlier leg on reload', async () => {
    localStorage.setItem(key, JSON.stringify(planConnectionWatch(connection(), []).next));
    const tomorrow = leg('UA1215', 'ALB', 'ORD', 55 + 1440, 209 + 1440);
    api.mockImplementation(async (path: string) => Response.json(
      path.includes('push') ? { configured: false } : path.includes('UA1215') ? tomorrow : earlier,
    ));
    try {
      await mount();
      expect(paths()).toHaveLength(2);
      expect(screen.queryByRole('group', { name: /Watching UA1215/ })).toBeNull();
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject([
        { route: 'ALB→ORD', dep: dep(55), status: '' },
        { route: 'ORD→LGA', dep: dep(270), status: '' },
      ]);
    } finally {
      api.mockReset();
    }
  });

  it('rechecks storage on click and never overwrites a conflicting leg saved in another tab', async () => {
    await mount();
    await check();
    const saved = JSON.stringify([{ flight: 'UA786', route: 'ICT→ORD', ts: 123 }]);
    localStorage.setItem(key, saved);
    fireEvent.click(screen.getByRole('button', { name: 'Watch both flights' }));
    expect(screen.getByText(/different UA786 leg/)).toBeTruthy();
    expect(localStorage.getItem(key)).toBe(saved);
    expect(analytics.mock.calls.map(([, event]) => event.data.action)).toEqual(['start', 'check']);
  });

  it('never offers to save a superseded or edited check', async () => {
    await mount();
    let answer!: (response: Response) => void;
    api.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    await check();
    const field = screen.getByLabelText('Inbound flight number');
    fireEvent.change(field, { target: { value: '900' } });
    await act(async () => { answer(Response.json(first)); });
    expect(screen.queryByRole('button', { name: 'Watch both flights' })).toBeNull();
    await check();
    expect(screen.getByRole('button', { name: 'Watch both flights' })).toBeTruthy();
    fireEvent.change(field, { target: { value: '901' } });
    expect(screen.queryByRole('button', { name: 'Watch both flights' })).toBeNull();
  });

  it('adds only missing flights, retaining status, delay baseline and position; a repeat is a no-op', () => {
    const existing = { flight: 'UA786', route: 'ORD→LGA', dep: dep(270), status: 'Scheduled', delayBucket: 1, ts: 234 };
    const unrelated = { flight: 'UA1', route: '', status: '', ts: 123 };
    const result = planConnectionWatch(connection(), [unrelated, existing]);
    expect(result.label).toBe('Watch UA1215');
    expect(result.next).toMatchObject([{ flight: 'UA1215' }, unrelated, existing]);
    expect(planConnectionWatch(connection(), result.next).next).toBeUndefined();
    expect(planConnectionWatch(connection(), [{ ...existing, dep: dep(270 + 1440) }]).next).toBeUndefined();
  });

  it('does not admit ambiguous legs, unsupported pairs or evict an existing watch at capacity', () => {
    expect(planConnectionWatch(connection(first, { ...second, flight: 'UA1215' }), []).next).toBeUndefined();
    expect(planConnectionWatch(connection(first, leg('UA786', 'ORD', 'LGA', 800, 910)), []).next).toBeUndefined();
    expect(planConnectionWatch(connection(leg('UA1215', 'ALB', 'CLE', 10, 95), leg('UA786', 'CLE', 'LGA', 160, 300)), []).next).toBeUndefined();
    expect(planConnectionWatch(connection(), Array.from({ length: 19 }, (_, i) => ({ flight: `UA${i + 1}` }))).next).toBeUndefined();
  });
});

it('puts a shrinking connection first, shares the board and copies only dated alternatives', async () => {
  const { useSchedule } = await import('../src/app/state/schedule');
  const loadRecovery = vi.fn(async () => {});
  const board = {
    dayStartSec: Date.parse('2026-09-28T05:00:00Z') / 1000,
    hub: 'ORD', dir: 'departures', fetchedAt: now,
    rows: [299, 340].map((start, i) => ({
      identification: { number: { default: i ? 'UA990' : 'UA991' } },
      status: { text: i ? 'Cancelled' : 'Scheduled', generic: { status: { text: i ? 'canceled' : 'scheduled' } } },
      airport: { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: 'LGA' } } },
      time: { scheduled: { departure: dep(start), arrival: dep(start + 120) } },
    })),
  };
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
  vi.mocked(useSchedule).mockReturnValue({ boards: { today: board }, loadRecovery, nowSec: () => now / 1000 } as any);
  try {
    await mount();
    await check();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Watch both flights' })); });
    const group = screen.getByRole('group', { name: /Watching UA1215/ });
    expect(group.textContent).toContain('61m');
    expect(loadRecovery).toHaveBeenCalledWith('ORD', 0);
    const link = group.querySelector('[data-flight-link="UA991"]');
    expect(link?.getAttribute('href')).toBe('/flight/UA991?from=ORD&to=LGA&date=2026-09-28');
    expect(group.textContent).toContain('39m later');
    const va = vi.fn();
    vi.stubGlobal('va', va);
    fireEvent(link!, new MouseEvent('auxclick', { button: 1, bubbles: true }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy message for United' })); });
    expect(va.mock.calls).toEqual(['nonstop_flight', 'copy_message'].map(action =>
      ['event', { name: 'feature_used', data: { feature: 'recovery', action, surface: 'my_flights' } }]));
    expect(writeText.mock.calls[0][0]).toContain('UA991');
    expect(writeText.mock.calls[0][0]).not.toContain('UA990');
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(loadRecovery).toHaveBeenCalledTimes(1);
  } finally {
    vi.mocked(useSchedule).mockReset();
  }
});

it('checks only the requested destination on demand, retries, and copies both legs of a feasible route', async () => {
  const { useSchedule } = await import('../src/app/state/schedule');
  const row = (id: string, from: string, to: string, start: number, end: number) => ({
    identification: { number: { default: id } },
    status: { text: 'scheduled', generic: { status: { text: 'scheduled' } } },
    airport: { origin: { code: { iata: from } }, destination: { code: { iata: to } } },
    time: { scheduled: { departure: dep(start), arrival: dep(end) } },
  });
  const board = {
    hub: 'ORD', dir: 'departures', fetchedAt: now, dayStartSec: dep(-480),
    rows: [row('UA991', 'ORD', 'LGA', 599, 719), row('UA411', 'ORD', 'IAD', 310, 420)],
  };
  const onward = {
    ...board, hub: 'IAD', dayStartSec: dep(-540),
    rows: [row('UA412', 'IAD', 'LGA', 535, 609), row('UA413', 'IAD', 'LGA', 430, 510)],
  };
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
  vi.mocked(useSchedule).mockReturnValue({ boards: { today: board }, loadRecovery: vi.fn(async () => {}), nowSec: () => now / 1000 } as any);
  try {
    await mount();
    await check();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Watch both flights' })); });
    const lookups = () => api.mock.calls.map(([path]) => path).filter(p => p.includes('recovery-board'));
    expect(lookups()).toEqual([]);
    api.mockResolvedValueOnce(new Response('{}', { status: 503 }));
    const open = screen.getByRole('button', { name: 'Compare one-stop routes' });
    await act(async () => { fireEvent.click(open); });
    expect(lookups()).toEqual(['/api/recovery-board?to=LGA']);
    api.mockResolvedValueOnce(Response.json({ boards: [onward], partial: true }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry one-stop search' })); });
    expect(screen.getByText('1h 50m earlier vs UA991')).toBeTruthy();
    expect(screen.getByText(/Some hub schedules are incomplete/)).toBeTruthy();
    expect(document.querySelector('[data-flight-link="UA412"]')?.getAttribute('href')).toBe('/flight/UA412?from=IAD&to=LGA&date=2026-09-28');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy route via IAD for United' })); });
    expect(writeText.mock.calls[0][0]).toMatch(/UA411 .*ORD to IAD, 2026-09-28.*UA412 .*IAD to LGA, 2026-09-28/);
    expect(writeText.mock.calls[0][0]).not.toMatch(/UA413|UA991/);
    await act(async () => { fireEvent.click(open); });
    expect(screen.queryByText('Via IAD')).toBeNull();
    expect(lookups()).toHaveLength(2);
  } finally {
    vi.mocked(useSchedule).mockReset();
  }
});
