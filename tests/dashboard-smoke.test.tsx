// @vitest-environment jsdom
/**
 * F152 — the whole island mounts, and every tab renders without tripping its error boundary.
 *
 * Every view is a `React.lazy` chunk (src/app/tabs.ts), so until now no test had ever rendered
 * MyFlights, Live, Schedule, Fleet, Weather, Stats or Sources, nor the real provider tree in
 * Dashboard.tsx — which is exactly where the v1.8.0 black page came from.
 *
 * This renders the REAL <Dashboard/> (every provider, the shell, the overlays) with `fetch`
 * stubbed at the network edge: the live feed answers with FR24-shaped rows, the static
 * `/data/*.json` files are served from `public/data` (the real build inputs), and every other
 * `/api/*` answers 503 — an upstream outage is a state production really reaches, and each
 * view must survive it. Then it walks every tab through the real tab bar.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import Dashboard from '../src/app/Dashboard';
import { TABS } from '../src/app/tabs';

function row(flight: string, reg: string, lat: number, lon: number): unknown[] {
  return ['A1B2C3', lat, lon, 270, 35000, 450, '2341', 'F-KORD1', 'B39M', reg, 1727380000, 'ORD', 'SFO', flight, 0, 0, `UAL${flight.slice(2)}`, 0, 'UAL'];
}
const FEED = {
  full_count: 12000,
  version: 4,
  '3a1b2c': row('UA123', 'N37502', 41.97, -87.9),
  '3a1b2d': row('UA456', 'N27213', 39.8, -104.7),
};

const ctl = vi.hoisted(() => ({ statsThrows: false, overlayScriptMissing: false }));

// The Live view's file, switchable to "still loading" (it waits on `live.gate`), and every hub it
// read from the arrival link (`readLiveHubDeepLink`, passed through unchanged).
const live = vi.hoisted(() => ({ gate: null as Promise<void> | null, hubsRead: [] as (string | null)[] }));
vi.mock('../src/app/views/LiveView', async (importOriginal) => {
  const { use } = await import('react');
  const real = (await importOriginal<typeof import('../src/app/views/LiveView')>()).default;
  return {
    default: function MaybeLoadingLiveView() {
      if (live.gate) use(live.gate);
      return real();
    },
  };
});
vi.mock('../src/app/state/deep-links', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/state/deep-links')>();
  return {
    ...actual,
    readLiveHubDeepLink: (...args: Parameters<typeof actual.readLiveHubDeepLink>) => {
      const hub = actual.readLiveHubDeepLink(...args);
      live.hubsRead.push(hub);
      return hub;
    },
  };
});

// Two independently requested overlays, switchable to fail as a script file
// that did not load does (a new version went out while the page was open).
const OVERLAY_SCRIPT_MISSING = 'Failed to fetch dynamically imported module: https://theblueboard.co/_astro/Overlay.OLDHASH.js';
vi.mock('../src/app/features/WaitlistDialog', async (importOriginal) => {
  const real = (await importOriginal<typeof import('../src/app/features/WaitlistDialog')>()).default;
  return {
    default: function MaybeMissingWaitlistDialog() {
      if (ctl.overlayScriptMissing) throw new TypeError(OVERLAY_SCRIPT_MISSING);
      return real();
    },
  };
});
vi.mock('../src/app/features/Onboarding', async (importOriginal) => {
  const real = (await importOriginal<typeof import('../src/app/features/Onboarding')>()).default;
  return {
    default: function MaybeMissingOnboarding() {
      if (ctl.overlayScriptMissing) throw new TypeError(OVERLAY_SCRIPT_MISSING);
      return real();
    },
  };
});

// A switch, not a replacement: the real StatsView renders unless a test asks it to crash.
vi.mock('../src/app/views/StatsView', async (importOriginal) => {
  const real = (await importOriginal<typeof import('../src/app/views/StatsView')>()).default;
  return {
    default: function MaybeCrashingStatsView() {
      if (ctl.statsThrows) throw new Error('boom: stats view');
      return real();
    },
  };
});

const PUBLIC_DATA = resolve(__dirname, '..', 'public', 'data');
const requested: string[] = [];

function respond(url: string): Response {
  requested.push(url);
  const path = url.replace(/^https?:\/\/[^/]+/, '');
  if (path.startsWith('/api/fr24-feed')) return Response.json(FEED);
  const data = path.match(/^\/data\/(fleet|starlink)\.json/);
  if (data) return new Response(readFileSync(resolve(PUBLIC_DATA, `${data[1]}.json`), 'utf8'), { headers: { 'Content-Type': 'application/json' } });
  if (path.startsWith('/data/news-latest.json')) return Response.json([]);
  return Response.json({ error: 'upstream unavailable' }, { status: 503 });
}

const consoleErrors: string[] = [];

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => respond(String(input instanceof Request ? input.url : input))));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
  if (!window.matchMedia) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    }));
  }
  Element.prototype.scrollIntoView ??= () => {};
  // Returning visitor: no welcome dialog, so the tab bar is reachable.
  localStorage.setItem('bb-onboarded', 'true');
  localStorage.setItem('bb-visited', 'true');
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    consoleErrors.push(args.map(String).join(' '));
  });
});

afterEach(() => {
  cleanup();
  ctl.statsThrows = false;
  ctl.overlayScriptMissing = false;
  live.gate = null;
  sessionStorage.clear();
  consoleErrors.length = 0;
  window.history.replaceState(null, '', '/');
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

/** The label of the tab showing, by the real tab bar's selected trigger. */
function selectedTab(): string {
  const tabList = screen.getAllByRole('tablist')[0];
  const selected = within(tabList)
    .getAllByRole('tab')
    .find((tab) => tab.getAttribute('aria-selected') === 'true');
  return selected?.textContent?.trim() ?? '';
}

/**
 * Hold the Live view's file back ("still loading"). The returned function lets it arrive, waits
 * for the Live view to read the arrival link's hub, and lets its mount effects (the centring that
 * can switch the tab) run.
 */
function holdLiveFile(): () => Promise<void> {
  let open: () => void = () => {};
  live.gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  live.hubsRead.length = 0;
  return async () => {
    await act(async () => {
      live.gate = null;
      open();
    });
    await liveViewMounted();
  };
}

/** Wait for the Live view to mount (it reads the arrival link's hub once, then centres on it). */
async function liveViewMounted() {
  await vi.waitFor(() => expect(live.hubsRead.length).toBeGreaterThan(0), { timeout: 4000 });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

/** Click a tab in the real tab bar and wait for its lazy view to leave the Suspense skeleton. */
async function openTab(label: string) {
  const tabList = screen.getAllByRole('tablist')[0];
  const trigger = within(tabList).getByRole('tab', { name: new RegExp(label.replace(/[·]/g, '.'), 'i') });
  await act(async () => {
    fireEvent.mouseDown(trigger);
    fireEvent.click(trigger);
  });
  const panel = await vi.waitFor(
    () => {
      const el = document.querySelector('[role="tabpanel"][data-state="active"]');
      if (!el || !el.textContent?.trim()) throw new Error(`${label} not rendered yet`);
      return el as HTMLElement;
    },
    { timeout: 4000 },
  );
  return { trigger, panel };
}

describe('<Dashboard/> smoke', () => {
  it('mounts the real provider tree, then renders every tab without an error boundary firing', async () => {
    await act(async () => {
      render(<Dashboard />);
    });

    expect(screen.queryByText(/The dashboard hit an error/)).toBeNull();
    expect(requested.some((u) => u.includes('/api/fr24-feed'))).toBe(true);

    for (const tab of TABS) {
      const { trigger, panel } = await openTab(tab.label);
      expect(trigger.getAttribute('aria-selected'), tab.id).toBe('true');
      // A followed link finds the panel it opens by its mark (state/follow-link.tsx), to move focus
      // there: one per tab, the tab panel itself, active while its tab shows.
      const marked = document.querySelectorAll(`[data-tab-panel="${tab.id}"]`);
      expect(marked, tab.id).toHaveLength(1);
      expect(marked[0].getAttribute('role'), tab.id).toBe('tabpanel');
      expect(marked[0].getAttribute('data-state'), tab.id).toBe('active');
      expect(panel.textContent, `${tab.id} fell into its error boundary`).not.toMatch(/hit an error/);
    }

    expect(screen.queryByText(/hit an error/)).toBeNull();
    expect(consoleErrors.filter((e) => e.includes('[ErrorBoundary]'))).toEqual([]);
  }, 20000);

  it('opens search from the first shortcut and transfers focus to the chosen flight on demand', async () => {
    render(<Dashboard />);
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'k' });
    const input = await screen.findByRole('combobox', {}, { timeout: 4000 });
    fireEvent.change(input, { target: { value: 'UA123' } });
    await screen.findByRole('option', { name: /UA123.*ORD/ });
    fireEvent.keyDown(input, { key: 'Enter' });
    const title = await screen.findByRole('heading', { name: 'UA123' }, { timeout: 4000 });
    expect(document.activeElement).toBe(title);
    expect(screen.queryByRole('combobox')).toBeNull();
  }, 12000);

  it('a crashing view takes down only its own tab, not the dashboard', async () => {
    ctl.statsThrows = true;
    await act(async () => {
      render(<Dashboard />);
    });
    const { panel } = await openTab('Stats');
    expect(panel.textContent).toMatch(/This tab hit an error/);
    expect(screen.queryByText(/The dashboard hit an error/)).toBeNull();

    // The rest of the island still works: another tab renders normally.
    const sources = await openTab('Sources');
    expect(sources.panel.textContent).not.toMatch(/hit an error/);
  }, 20000);

  it('/?hub=ORD: a tab picked before the Live view’s file has loaded uses the link up; the visitor stays there', async () => {
    window.history.replaceState(null, '', '/?hub=ORD');
    const release = holdLiveFile();
    await act(async () => {
      render(<Dashboard />);
    });

    // The Live view is still waiting on its file; the visitor picks Schedule, which takes the
    // link extras out of the address.
    await openTab('Schedule');
    expect(address()).toBe('/#schedule');
    expect(live.hubsRead).toEqual([]);

    // The Live view's file arrives. The link was used up by the visitor's tab change, so the Live
    // view reads no hub: no filter, no centring, and no switch back to Live.
    await release();
    expect(live.hubsRead).toEqual([null]);
    expect(selectedTab()).toMatch(/Schedule/);
    expect(address()).toBe('/#schedule');
  }, 20000);

  it('an overlay whose script file failed to load takes nothing down: the dashboard stays up', async () => {
    // The one reload for a failed script load was already tried this session (src/lib/chunk-reload.js),
    // so the requested panel should offer a manual reload and a way back.
    sessionStorage.setItem('bb_chunk_reload', '1');
    // One overlay requested on arrival and one by click. Unopened dialogs should not load.
    window.history.replaceState(null, '', '/?waitlist=1');
    ctl.overlayScriptMissing = true;
    await act(async () => {
      render(<Dashboard />);
    });
    await vi.waitFor(() => expect(consoleErrors.some((e) => e.includes('[ErrorBoundary]'))).toBe(true));

    expect(consoleErrors.filter((e) => e.includes('[ErrorBoundary] The overlays crashed'))).toHaveLength(1);
    const dismissFailure = () => {
      const panel = screen.getByRole('dialog', { name: /load this panel/ });
      expect(within(panel).getByRole('button', { name: 'Reload page' })).toBeTruthy();
      fireEvent.click(within(panel).getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByRole('dialog', { name: /load this panel/ })).toBeNull();
    };
    dismissFailure();
    fireEvent.click(screen.getByRole('button', { name: 'What is this dashboard?' }));
    // The other overlay can still load independently and reach its own boundary.
    await vi.waitFor(() =>
      expect(consoleErrors.filter((e) => e.includes('[ErrorBoundary] The overlays crashed'))).toHaveLength(2),
    );
    expect(screen.queryByText(/The dashboard hit an error/)).toBeNull();
    expect(consoleErrors.some((e) => e.includes('[ErrorBoundary] The dashboard crashed'))).toBe(false);
    dismissFailure();
    // The tabs still work.
    const sources = await openTab('Sources');
    expect(sources.panel.textContent).not.toMatch(/hit an error/);
  }, 20000);
});

/**
 * The arrival link's hub (`?hub=`, the hub pages' "Live <HUB> Map") belongs to the Live view only
 * while the visitor stays where they arrived. The first tab change they make, by the tab bar or by a
 * followed link, uses the link up, exactly as it takes it out of the address: a Live view that
 * first mounts after that reads no hub, so it neither filters nor centres, and above all never
 * switches the visitor back to Live.
 */
describe('the arrival link’s hub and the Live view', () => {
  beforeEach(() => {
    live.hubsRead.length = 0;
  });

  it('/?hub=ORD, Live still loading: Weather, then the EWR board by its link; the Live view’s file arriving moves nothing', async () => {
    window.history.replaceState(null, '', '/?hub=ORD');
    const release = holdLiveFile();
    await act(async () => {
      render(<Dashboard />);
    });

    await openTab('Delays · Weather · Hubs');
    // The hub strip's EWR board link, followed in place from the Weather tab.
    const ewr = document.querySelector<HTMLAnchorElement>('a[href="/?tab=schedule&hub=EWR"]')!;
    expect(ewr.closest('[data-tab-panel]')).toBeNull();
    await act(async () => {
      fireEvent.click(ewr);
    });
    expect(selectedTab()).toMatch(/Schedule/);
    expect(address()).toBe('/#schedule');

    await release();
    expect(live.hubsRead).toEqual([null]);
    expect(selectedTab()).toMatch(/Schedule/);
    expect(address()).toBe('/#schedule');
  }, 20000);

  it('an old saved /?hub=ORD#schedule: Starlink, a Fleet link, then Live shows the unfiltered map', async () => {
    window.history.replaceState(null, '', '/?hub=ORD#schedule');
    await act(async () => {
      render(<Dashboard />);
    });
    expect(selectedTab()).toMatch(/Schedule/);

    const starlink = await openTab('Starlink');
    const typeLink = await vi.waitFor(
      () => {
        const link = starlink.panel.querySelector<HTMLAnchorElement>('a[href^="/?tab=fleet&type="]');
        if (!link) throw new Error('no Fleet link in the Starlink tab yet');
        return link;
      },
      { timeout: 4000 },
    );
    await act(async () => {
      fireEvent.click(typeLink);
    });
    expect(selectedTab()).toMatch(/Fleet/);

    await openTab('Live');
    await liveViewMounted();
    expect(live.hubsRead).toEqual([null]);
    expect(selectedTab()).toMatch(/Live/);
    expect(address()).toBe('/#live');
  }, 20000);

  // Arriving and staying: the Live view filters and centres on the hub, the visitor is on Live,
  // the address keeps the link, and a tap on the tab already showing changes nothing.
  it.each([
    ['/?hub=ORD', 'ORD', '/?hub=ORD#live'],
    ['/?hub=ORD&utm_source=hubpage', 'ORD', '/?hub=ORD&utm_source=hubpage#live'],
    ['/?tab=live&hub=EWR', 'EWR', '/?tab=live&hub=EWR#live'],
  ])('arriving on %s and staying: the Live view reads %s and the address keeps the link', async (url, hub, after) => {
    window.history.replaceState(null, '', url);
    await act(async () => {
      render(<Dashboard />);
    });
    await liveViewMounted();
    expect(live.hubsRead).toEqual([hub]);
    expect(selectedTab()).toMatch(/Live/);
    expect(address()).toBe(after);

    await openTab('Live');
    expect(selectedTab()).toMatch(/Live/);
    expect(address()).toBe(after);
  }, 20000);
});
