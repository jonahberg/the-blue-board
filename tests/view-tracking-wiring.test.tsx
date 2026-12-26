// @vitest-environment jsdom
/**
 * Where the dashboard calls the view-tracking module (src/lib/view-tracking.js): the tab the page
 * lands on and every tab opened after it, and the hub the Schedule board shows, with why it shows
 * it. The module's two calls are recorded here; its once-per-page-load rule and its allowed values
 * are pinned in view-tracking.test.js.
 *
 * Runs the real UiProvider, ScheduleProvider, FollowProvider, useDeepLinks and ScheduleView, wired
 * as Dashboard.tsx wires them. Stubbed: the schedule API, the live feed, the fleet, weather, IROPS
 * and watch stores.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useEffect, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 20_000 });

import { TooltipProvider } from '@/components/ui/tooltip';
import { DashLink } from '../src/app/features/DashLink';
import { useDeepLinks } from '../src/app/state/deep-links';
import { FollowProvider } from '../src/app/state/follow-link';
import { ScheduleProvider, useSchedule } from '../src/app/state/schedule';
import type { ScheduleValue } from '../src/app/state/schedule';
import { UiProvider, useUi } from '../src/app/state/ui';
import type { UiValue } from '../src/app/state/ui';
import type { TabId } from '../src/app/tabs';
import ScheduleView from '../src/app/views/ScheduleView';

const sent = vi.hoisted(() => ({ tabs: [] as string[], hubs: [] as [string, string][] }));

vi.mock('../src/lib/view-tracking.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/view-tracking.js')>()),
  trackTabOpen: (tab: string) => {
    sent.tabs.push(tab);
    return true;
  },
  trackHubView: (hub: string, how: string) => {
    sent.hubs.push([hub, how]);
    return true;
  },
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
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchSchedule: () => Promise.resolve({ flights: [], meta: { generatedAt: new Date().toISOString() } }),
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

const seen: { ui: UiValue | null; schedule: ScheduleValue | null } = { ui: null, schedule: null };

/** Dashboard.tsx's deep-link wiring and its keep-mounted-once-visited Schedule view. */
function Shell({ href }: { href: string }) {
  const ui = useUi();
  const schedule = useSchedule();
  seen.ui = ui;
  seen.schedule = schedule;
  const { setCurrent } = schedule;
  const [visited, setVisited] = useState<Set<TabId>>(() => new Set<TabId>([ui.tab]));
  useEffect(() => {
    setVisited((current) => (current.has(ui.tab) ? current : new Set(current).add(ui.tab)));
  }, [ui.tab]);

  useDeepLinks({
    flights: [],
    setTab: ui.setTab,
    select: ui.select,
    openAircraft: ui.openAircraft,
    openFr24: ui.openFr24,
    setWaitlistOpen: ui.setWaitlistOpen,
    setScheduleHub: useCallback((hub: string) => setCurrent({ hub }, 'link'), [setCurrent]),
    announce: ui.announce,
    addWatch: () => true,
  });

  return (
    <>
      <DashLink href={href}>follow</DashLink>
      {visited.has('schedule') ? (
        <div hidden={ui.tab !== 'schedule'}>
          <ScheduleView />
        </div>
      ) : null}
    </>
  );
}

function mountAt(url: string, { href = '/#stats', home = '' }: { href?: string; home?: string } = {}) {
  window.history.replaceState(null, '', url);
  render(
    <UiProvider>
      <ScheduleProvider defaultHub={home || 'ORD'} defaultHubSaved={Boolean(home)}>
        <FollowProvider>
          <TooltipProvider>
            <Shell href={href} />
          </TooltipProvider>
        </FollowProvider>
      </ScheduleProvider>
    </UiProvider>,
  );
}

async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
  }
}

async function openTab(id: TabId) {
  act(() => seen.ui!.setTab(id));
  await settle();
}

/** Pick a hub from the board's own hub control, as a mouse does. */
async function chooseHub(label: RegExp) {
  await act(async () => {
    fireEvent.pointerDown(screen.getByRole('combobox', { name: 'Schedule hub' }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  });
  const item = await screen.findByRole('option', { name: label });
  await act(async () => {
    fireEvent.click(item);
  });
  await settle();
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
  sent.tabs.length = 0;
  sent.hubs.length = 0;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  seen.ui = null;
  seen.schedule = null;
});

describe('tab_open: the tab the page lands on', () => {
  it('counts Live on a plain load', async () => {
    mountAt('/');
    await settle();
    expect(sent.tabs).toEqual(['live']);
  });

  it('counts the tab a #hash names', async () => {
    mountAt('/#starlink');
    await settle();
    expect(sent.tabs).toEqual(['starlink']);
  });

  it('counts only the tab that ?tab= opens', async () => {
    mountAt('/?tab=schedule');
    await settle();
    expect(sent.tabs).toEqual(['schedule']);
  });

  it('counts the tab an alias resolves to (?tab=irops is Weather)', async () => {
    mountAt('/?tab=irops');
    await settle();
    expect(sent.tabs).toEqual(['weather']);
  });
});

describe('tab_open: tabs opened after landing', () => {
  it('asks for each tab as it is opened', async () => {
    mountAt('/');
    await settle();
    await openTab('fleet');
    await openTab('stats');
    await openTab('live');
    expect(sent.tabs).toEqual(['live', 'fleet', 'stats', 'live']);
  });

  it('asks for the tab a followed link opens', async () => {
    mountAt('/#live', { href: '/#stats' });
    await settle();
    fireEvent.click(screen.getByRole('link', { name: 'follow' }));
    await settle();
    expect(sent.tabs).toEqual(['live', 'stats']);
  });
});

describe('hub_view: the hub the Schedule board shows, and why', () => {
  it('a hub picked from the board control is chosen', async () => {
    mountAt('/?tab=schedule');
    await settle();
    await chooseHub(/^DEN/);
    expect(sent.hubs).toEqual([
      ['ORD', 'default'],
      ['DEN', 'chosen'],
    ]);
  });

  it('the fallback board (ORD, no home hub saved) is default', async () => {
    mountAt('/?tab=schedule');
    await settle();
    expect(seen.schedule!.current.hub).toBe('ORD');
    expect(seen.schedule!.hubHow).toBe('default');
    expect(sent.hubs).toEqual([['ORD', 'default']]);
  });

  it('the default board counts once the Schedule tab shows it, not before', async () => {
    mountAt('/');
    await settle();
    expect(seen.schedule!.hubHow).toBe('default');
    expect(sent.hubs).toEqual([]);
    await openTab('schedule');
    expect(sent.hubs).toEqual([['ORD', 'default']]);
  });

  it('the visitor’s saved home hub is saved, once the Schedule tab shows it', async () => {
    mountAt('/', { home: 'IAH' });
    await settle();
    expect(seen.schedule!.hubHow).toBe('saved');
    expect(sent.hubs).toEqual([]);
    await openTab('schedule');
    expect(sent.hubs).toEqual([['IAH', 'saved']]);
  });

  it('loads and counts only the linked Schedule hub on arrival', async () => {
    mountAt('/?tab=schedule&hub=sfo', { home: 'IAH' });
    await settle();
    expect(sent.hubs).toEqual([['SFO', 'link']]);
    expect(Object.values(seen.schedule!.boards).map((board) => board.hub)).toEqual(['SFO']);
  });

  it('an unknown linked hub opens All Hubs without loading a saved board', async () => {
    mountAt('/?tab=schedule&hub=XYZ', { home: 'IAH' });
    await settle();
    expect(seen.schedule!.current.hub).toBe('');
    expect(sent.hubs).toEqual([]);
    expect(seen.schedule!.boards).toEqual({});
  });

  it('a hub in the address with another tab showing waits for the Schedule tab', async () => {
    mountAt('/?hub=DEN');
    await settle();
    expect(seen.ui!.tab).toBe('live');
    expect(sent.hubs).toEqual([]);
    await openTab('schedule');
    expect(sent.hubs).toEqual([['DEN', 'link']]);
  });

  it('a followed hub link is link', async () => {
    mountAt('/#live', { href: '/?tab=schedule&hub=EWR' });
    await settle();
    fireEvent.click(screen.getByRole('link', { name: 'follow' }));
    await settle();
    expect(seen.ui!.tab).toBe('schedule');
    expect(sent.hubs).toEqual([['EWR', 'link']]);
  });

  it('a followed link to the hub the default board shows reports link (the module keeps the first, default)', async () => {
    mountAt('/?tab=schedule', { href: '/?tab=schedule&hub=ORD' });
    await settle();
    expect(sent.hubs).toEqual([['ORD', 'default']]);
    fireEvent.click(screen.getByRole('link', { name: 'follow' }));
    await settle();
    expect(sent.hubs).toEqual([
      ['ORD', 'default'],
      ['ORD', 'link'],
    ]);
  });

  it('a board set without saying why (a search result, a hub set with no how) sends nothing', async () => {
    mountAt('/?tab=schedule');
    await settle();
    act(() => seen.schedule!.setCurrent({ hub: 'LAX' }));
    await settle();
    act(() => seen.schedule!.goto({ hub: 'NRT', dir: 'departures', day: 0, flight: 'UA7' }));
    await settle();
    expect(seen.schedule!.current.hub).toBe('NRT');
    expect(seen.schedule!.hubHow).toBeNull();
    expect(sent.hubs).toEqual([['ORD', 'default']]);
  });

  it('a direction or day change leaves the hub’s reason alone', async () => {
    mountAt('/?tab=schedule');
    await settle();
    await chooseHub(/^GUM/);
    act(() => seen.schedule!.setCurrent({ dir: 'arrivals' }));
    await settle();
    expect(seen.schedule!.hubHow).toBe('chosen');
  });

  it('All Hubs sends nothing', async () => {
    mountAt('/?tab=schedule');
    await settle();
    await chooseHub(/^All Hubs/);
    expect(seen.schedule!.current.hub).toBe('');
    expect(sent.hubs).toEqual([['ORD', 'default']]);
  });
});
