// @vitest-environment jsdom
/**
 * The "cover a day" status around a payment (Dec 2026), against a stand-in for the real network:
 * a shared (CDN) copy kept under the endpoint's own Cache-Control (`s-maxage`, then
 * `stale-while-revalidate`, read from api/support-status.ts), and the endpoint's own memo
 * (STATUS_MEMO_MS). A payment is stored at a set moment; the server only sees it once its memo
 * and the shared copy have moved past that moment.
 *
 * The page keeps the status for five minutes (`state/support-status.ts`). A visitor who has not
 * tapped a support link gets exactly that. After a tap, for 30 minutes: the tab's return (or the
 * next surface opened) reads the status once under a query the shared copy has never seen; if that
 * shows no change from before the tap, once more 45 s later while a surface shows and the tab is
 * visible; then nothing more. An answer in that window that still shows today open is kept for
 * 60 s, not five minutes. A failed read never replaces a good status.
 *
 * Each timeline lists what About's line says at each look ("open": "No one has covered today
 * yet."; "covered": "Today is covered by …"; "none": no line), and every request, for this code
 * (`now`) and for the code before Dec 2026 (`live`, measured by running these same timelines
 * against it). A donor must never read "open" where the live code would already say "covered".
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/data/api', () => ({ fetchSupportStats: () => Promise.reject(new Error('offline')) }));

import { STATUS_CACHE_CONTROL, STATUS_MEMO_MS } from '../api/support-status';
import { CoverADay } from '../src/app/features/CoverADay';
import { loadSupportStatus, resetSupportStatus } from '../src/app/state/support-status';
import { CENTRAL_TIME_LINE, supportStatusFromRows } from '../src/lib/cover-a-day.js';

const SHARED_MS = Number(/s-maxage=(\d+)/.exec(STATUS_CACHE_CONTROL)![1]) * 1000;
const STALE_MS = Number(/stale-while-revalidate=(\d+)/.exec(STATUS_CACHE_CONTROL)![1]) * 1000;

// Wed Dec 9 2026, noon US Central. Every timeline counts seconds from here.
const START = Date.parse('2026-12-09T18:00:00Z');
const at = (seconds: number) => START + seconds * 1000;

const payment = (id: number, paidMs: number, name: string) => ({
  id,
  amount_cents: 1700,
  currency: 'usd',
  paid_at: new Date(paidMs).toISOString(),
  refunded: false,
  amount_refunded_cents: 0,
  display_name: name,
  hidden: false,
});
// Dec 1 is covered, so About leads with the line about today rather than the empty month.
const DEC_1 = payment(1, Date.parse('2026-12-01T18:00:00Z'), 'Dana R.');

/** The shared copy and the server's memo, with the donor's payment stored at `paidAt` seconds. */
function makeNetwork(paidAt: number | null) {
  const rows = paidAt === null ? [DEC_1] : [DEC_1, payment(2, at(paidAt), 'Lee K.')];
  let memo: { at: number; body: unknown } | null = null;
  const shared = new Map<string, { at: number; body: unknown }>();
  const requests: string[] = [];
  let offline = false;

  // The server: answers from its memo while it is younger than STATUS_MEMO_MS.
  const server = (now: number) => {
    if (!memo || now - memo.at >= STATUS_MEMO_MS) memo = { at: now, body: supportStatusFromRows(rows, now) };
    return memo.body;
  };
  // The shared copy, one per URL: fresh for s-maxage, then served stale for stale-while-revalidate
  // while it is refreshed behind the answer, then gone.
  const edge = (url: string, now: number) => {
    const copy = shared.get(url);
    const age = copy ? now - copy.at : Infinity;
    if (copy && age < SHARED_MS) return copy.body;
    if (copy && age < SHARED_MS + STALE_MS) {
      shared.set(url, { at: now, body: server(now) });
      return copy.body;
    }
    const body = server(now);
    shared.set(url, { at: now, body });
    return body;
  };

  const fetchMock = vi.fn(async (url: string) => {
    const path = String(url);
    if (path.startsWith('/api/support-status')) {
      const seconds = Math.round((Date.now() - START) / 1000);
      requests.push(`${seconds} ${path.includes('?') ? 'fresh' : 'plain'}`);
    }
    if (offline) return { ok: false, status: 503, json: async () => ({ error: 'offline' }) };
    const body = JSON.parse(JSON.stringify(edge(path, Date.now())));
    return { ok: true, status: 200, json: async () => body };
  });

  return {
    fetchMock,
    requests,
    setOffline(value: boolean) {
      offline = value;
    },
    /** Another visitor's request reaches the server (fills its memo). */
    serverHit() {
      server(Date.now());
    },
    /** Another visitor reads the plain URL through the shared copy (and may refresh it). */
    edgeHit() {
      edge('/api/support-status', Date.now());
    },
  };
}

type Line = 'open' | 'covered' | 'none';
type Step = [number, 'open' | 'close' | 'look' | 'peek' | 'tap' | 'back' | 'hide' | 'offline' | 'online' | 'server' | 'edge'];
type Column = { looks: Line[]; requests: string[] };
type Timeline = { paidAt: number | null; steps: Step[]; now: Column; live: Column };

let hidden = false;
let about: ReturnType<typeof render> | null = null;

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function setHidden(value: boolean) {
  hidden = value;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

function line(): Line {
  if (screen.queryByText('No one has covered today yet.')) return 'open';
  if (screen.queryByText(/^Today is covered by /)) return 'covered';
  return 'none';
}

async function openAbout() {
  about = render(<CoverADay active />);
  await flush();
}

function closeAbout() {
  about?.unmount();
  about = null;
}

/** Move the clock to `seconds`, a second at a time, letting any timer that fires finish its work. */
async function advanceTo(seconds: number) {
  while (Date.now() < at(seconds)) {
    const pending = vi.getTimerCount();
    act(() => {
      vi.advanceTimersByTime(Math.min(1000, at(seconds) - Date.now()));
    });
    if (pending > 0) await flush();
  }
}

async function run(timeline: Timeline) {
  const net = makeNetwork(timeline.paidAt);
  vi.stubGlobal('fetch', net.fetchMock);
  const looks: Line[] = [];
  for (const [t, action] of timeline.steps) {
    await advanceTo(t);
    switch (action) {
      case 'open':
        await openAbout();
        break;
      case 'close':
        closeAbout();
        break;
      case 'look':
        looks.push(line());
        break;
      case 'peek':
        await openAbout();
        looks.push(line());
        closeAbout();
        break;
      case 'tap':
        // The day button opens the payment page in a new tab, which takes the screen.
        fireEvent.click(document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!);
        setHidden(true);
        break;
      case 'back':
        setHidden(false);
        await flush();
        break;
      case 'hide':
        setHidden(true);
        break;
      case 'offline':
        net.setOffline(true);
        break;
      case 'online':
        net.setOffline(false);
        break;
      case 'server':
        net.serverHit();
        break;
      case 'edge':
        net.edgeHit();
        break;
    }
  }
  return { looks, requests: net.requests };
}

// jsdom does not navigate; keep links from trying.
const noNavigation = (event: Event) => event.preventDefault();

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
});

afterAll(() => {
  delete (document as { visibilityState?: string }).visibilityState;
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  sessionStorage.clear();
  resetSupportStatus();
  hidden = false;
  document.addEventListener('click', noNavigation);
});

afterEach(() => {
  closeAbout();
  cleanup();
  document.removeEventListener('click', noNavigation);
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSupportStatus();
  sessionStorage.clear();
});

// The column these assertions check. The `live` column was measured by running the same timelines
// against the code before Dec 2026.
const COLUMN: 'now' | 'live' = 'now';

const TIMELINES: Record<string, Timeline> = {
  'About open at 0 s, "Cover today" tapped at 20 s, paid at 90 s, back at 100 s': {
    paidAt: 90,
    steps: [[0, 'open'], [0, 'look'], [20, 'tap'], [100, 'back'], [100, 'look'], [105, 'close'], [150, 'peek'], [250, 'peek'], [310, 'peek'], [399, 'peek']],
    now: { looks: ['open', 'covered', 'covered', 'covered', 'covered', 'covered'], requests: ['0 plain', '100 fresh', '310 plain'] },
    live: { looks: ['open', 'open', 'open', 'open', 'covered', 'covered'], requests: ['0 plain', '310 plain'] },
  },
  'a wallet payer: tapped at 20 s, paid at 45 s, back at 55 s': {
    paidAt: 45,
    steps: [[0, 'open'], [0, 'look'], [20, 'tap'], [55, 'back'], [55, 'look'], [60, 'close'], [120, 'peek'], [310, 'peek']],
    now: { looks: ['open', 'covered', 'covered', 'covered'], requests: ['0 plain', '55 fresh', '310 plain'] },
    live: { looks: ['open', 'open', 'open', 'covered'], requests: ['0 plain', '310 plain'] },
  },
  'a wallet payer whose first read meets the server memo from before the payment (About left open)': {
    paidAt: 45,
    steps: [[0, 'open'], [0, 'look'], [20, 'tap'], [40, 'server'], [55, 'back'], [55, 'look'], [99, 'look'], [100, 'look'], [130, 'close'], [310, 'peek']],
    now: { looks: ['open', 'open', 'open', 'covered', 'covered'], requests: ['0 plain', '55 fresh', '100 fresh', '310 plain'] },
    live: { looks: ['open', 'open', 'open', 'open', 'covered'], requests: ['0 plain', '310 plain'] },
  },
  'the same, with About closed before the second read: the next look after 60 s asks again': {
    paidAt: 45,
    steps: [[0, 'open'], [0, 'look'], [20, 'tap'], [40, 'server'], [55, 'back'], [55, 'look'], [60, 'close'], [110, 'peek'], [120, 'peek'], [310, 'peek']],
    now: { looks: ['open', 'open', 'open', 'covered', 'covered'], requests: ['0 plain', '55 fresh', '120 plain', '310 plain'] },
    live: { looks: ['open', 'open', 'open', 'open', 'covered'], requests: ['0 plain', '310 plain'] },
  },
  'a slow payer: tapped at 20 s, paid at 150 s, back at 160 s': {
    paidAt: 150,
    steps: [[0, 'open'], [0, 'look'], [20, 'tap'], [160, 'back'], [160, 'look'], [165, 'close'], [200, 'peek'], [310, 'peek'], [500, 'peek']],
    now: { looks: ['open', 'covered', 'covered', 'covered', 'covered'], requests: ['0 plain', '160 fresh', '310 plain'] },
    live: { looks: ['open', 'open', 'open', 'covered', 'covered'], requests: ['0 plain', '310 plain'] },
  },
  'a visitor who never taps, and leaves and comes back ten times': {
    paidAt: null,
    steps: [
      [0, 'open'], [0, 'look'], [10, 'close'],
      [30, 'hide'], [40, 'back'], [50, 'hide'], [60, 'back'], [70, 'hide'], [80, 'back'], [90, 'hide'], [100, 'back'], [110, 'hide'], [120, 'back'],
      [130, 'open'], [130, 'look'],
      [140, 'hide'], [150, 'back'], [160, 'hide'], [170, 'back'], [180, 'hide'], [190, 'back'], [200, 'hide'], [210, 'back'], [220, 'hide'], [230, 'back'],
      [240, 'look'], [250, 'close'], [310, 'peek'], [400, 'peek'],
    ],
    now: { looks: ['open', 'open', 'open', 'open', 'open'], requests: ['0 plain', '310 plain'] },
    live: { looks: ['open', 'open', 'open', 'open', 'open'], requests: ['0 plain', '310 plain'] },
  },
  'offline when the five minutes are up: the calendar and the line stay': {
    paidAt: null,
    steps: [[0, 'open'], [0, 'look'], [10, 'close'], [200, 'offline'], [310, 'peek'], [320, 'online'], [330, 'peek'], [400, 'peek']],
    now: { looks: ['open', 'open', 'open', 'open'], requests: ['0 plain', '310 plain', '330 plain'] },
    live: { looks: ['open', 'none', 'none', 'none'], requests: ['0 plain', '310 plain'] },
  },
  'other visitors move the shared copy: a look where the live code reads again reads too': {
    // Both reads after the tap come before the payment (280 s). At 290 s a look takes the shared
    // copy, served stale from before the payment; at 310 s the live code reads again and gets the
    // copy another visitor refreshed at 295 s, so this code must read there as well.
    paidAt: 280,
    steps: [
      [0, 'open'], [0, 'look'], [20, 'tap'], [30, 'back'], [30, 'look'], [75, 'look'], [100, 'hide'],
      [230, 'edge'], [285, 'back'], [286, 'close'], [290, 'peek'], [295, 'edge'], [310, 'peek'], [400, 'peek'],
    ],
    now: { looks: ['open', 'open', 'open', 'open', 'covered', 'covered'], requests: ['0 plain', '30 fresh', '75 fresh', '290 plain', '310 plain'] },
    live: { looks: ['open', 'open', 'open', 'open', 'covered', 'covered'], requests: ['0 plain', '310 plain'] },
  },
};

describe('timelines against a network with a shared copy and a server memo', () => {
  for (const [name, timeline] of Object.entries(TIMELINES)) {
    it(name, async () => {
      const seen = await run(timeline);
      expect(seen.looks).toEqual(timeline[COLUMN].looks);
      expect(seen.requests).toEqual(timeline[COLUMN].requests);
      // Never "No one has covered today yet." where the live code would already show the cover.
      timeline.now.looks.forEach((look, i) => {
        if (look === 'open') expect(timeline.live.looks[i], `look ${i}`).not.toBe('covered');
      });
    });
  }
});

describe('what counts as a tap', () => {
  async function tapThenReturn(tap: () => void) {
    const net = makeNetwork(null);
    vi.stubGlobal('fetch', net.fetchMock);
    await openAbout();
    await advanceTo(20);
    tap();
    setHidden(true);
    await advanceTo(100);
    setHidden(false);
    await flush();
    return net.requests;
  }

  const supportLink = () => document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!;

  it('a click on any other link is not', async () => {
    const other = document.createElement('a');
    other.href = 'https://example.com/elsewhere';
    document.body.appendChild(other);
    expect(await tapThenReturn(() => fireEvent.click(other))).toEqual(['0 plain']);
  });

  it('a middle-click on a support link is', async () => {
    const requests = await tapThenReturn(() => fireEvent(supportLink(), new MouseEvent('auxclick', { bubbles: true, button: 1 })));
    expect(requests).toEqual(['0 plain', '100 fresh']);
  });

  it('a right-click on a support link is not', async () => {
    const requests = await tapThenReturn(() => fireEvent(supportLink(), new MouseEvent('auxclick', { bubbles: true, button: 2 })));
    expect(requests).toEqual(['0 plain']);
  });
});

describe('after a tap', () => {
  it('reads with a query the shared copy has never seen, and the endpoint ignores it', async () => {
    const net = makeNetwork(null);
    vi.stubGlobal('fetch', net.fetchMock);
    await openAbout();
    await advanceTo(20);
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!);
    setHidden(true);
    await advanceTo(100);
    setHidden(false);
    await flush();
    await advanceTo(145);
    const urls = net.fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls[0]).toBe('/api/support-status');
    // Two different queries, so the second cannot be the first one's shared copy.
    expect(urls.slice(1)).toHaveLength(2);
    expect(new Set(urls.slice(1)).size).toBe(2);
    for (const url of urls.slice(1)) expect(url).toMatch(/^\/api\/support-status\?/);
  });

  it('makes at most two extra requests, with no timer that repeats', async () => {
    const net = makeNetwork(null);
    vi.stubGlobal('fetch', net.fetchMock);
    await openAbout();
    await advanceTo(20);
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!);
    setHidden(true);
    await advanceTo(100);
    setHidden(false);
    await flush();
    // About stays open and the tab visible for the rest of the half hour, with more returns.
    for (const t of [300, 600, 900, 1200, 1500]) {
      await advanceTo(t);
      setHidden(true);
      setHidden(false);
      await flush();
    }
    await advanceTo(1900);
    expect(net.requests).toEqual(['0 plain', '100 fresh', '145 fresh']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reads nothing while the tab is hidden: no second read if the tab is hidden at 45 s', async () => {
    const net = makeNetwork(null);
    vi.stubGlobal('fetch', net.fetchMock);
    await openAbout();
    await advanceTo(20);
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!);
    setHidden(true);
    await advanceTo(100);
    setHidden(false);
    await flush();
    await advanceTo(120);
    setHidden(true);
    await advanceTo(200);
    setHidden(false);
    await flush();
    expect(net.requests).toEqual(['0 plain', '100 fresh']);
  });

  it('with nothing showing on the way back, the next surface opened reads afresh', async () => {
    const net = makeNetwork(90);
    vi.stubGlobal('fetch', net.fetchMock);
    await openAbout();
    await advanceTo(20);
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!);
    closeAbout();
    setHidden(true);
    await advanceTo(100);
    setHidden(false);
    await flush();
    expect(net.requests).toEqual(['0 plain']);
    await advanceTo(130);
    await openAbout();
    expect(line()).toBe('covered');
    expect(net.requests).toEqual(['0 plain', '130 fresh']);
  });

  it('keeps an answer that still shows today open for 60 s inside the half hour, five minutes after it', async () => {
    const net = makeNetwork(null);
    vi.stubGlobal('fetch', net.fetchMock);
    await openAbout();
    await advanceTo(3);
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!);
    closeAbout();
    for (const t of [30, 80, 91, 1810, 2000]) {
      await advanceTo(t);
      await openAbout();
      closeAbout();
    }
    expect(net.requests).toEqual(['0 plain', '30 fresh', '91 plain', '1810 plain']);
  });

  it('makes no extra read once the half hour is over', async () => {
    const net = makeNetwork(null);
    vi.stubGlobal('fetch', net.fetchMock);
    await openAbout();
    await advanceTo(20);
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!);
    setHidden(true);
    await advanceTo(20 + 30 * 60 + 1);
    setHidden(false);
    await flush();
    expect(net.requests).toEqual(['0 plain']);
    // The next look reads as the live site does: the shared URL, after the five minutes.
    closeAbout();
    await advanceTo(1830);
    await openAbout();
    expect(net.requests).toEqual(['0 plain', '1830 plain']);
  });

  it('survives a trip to the payment page in the same tab: the tap is kept for the session', async () => {
    const net = makeNetwork(90);
    vi.stubGlobal('fetch', net.fetchMock);
    await openAbout();
    await advanceTo(20);
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!);
    closeAbout();
    // The page unloads and loads again at 100 s: a fresh module, the same session.
    await advanceTo(100);
    vi.resetModules();
    const reloaded = await import('../src/app/state/support-status');
    const status = await reloaded.loadSupportStatus();
    expect(status.configured && status.todayCovered).toBe(true);
    expect(net.requests).toEqual(['0 plain', '100 fresh']);
    // A second load in the same session does not start another round.
    vi.resetModules();
    const again = await import('../src/app/state/support-status');
    await again.loadSupportStatus();
    expect(net.requests).toEqual(['0 plain', '100 fresh', '100 plain']);
    again.resetSupportStatus();
    reloaded.resetSupportStatus();
  });
});

describe('a failed read', () => {
  it('keeps the good status from an earlier read, and the next look asks again', async () => {
    const net = makeNetwork(null);
    vi.stubGlobal('fetch', net.fetchMock);
    expect((await loadSupportStatus()).configured).toBe(true);
    await advanceTo(310);
    net.setOffline(true);
    const kept = await loadSupportStatus();
    expect(kept.configured).toBe(true);
    await openAbout();
    expect(screen.getByRole('list', { name: 'December 2026, day by day' })).toBeTruthy();
    expect(line()).toBe('open');
    closeAbout();
    net.setOffline(false);
    await loadSupportStatus();
    expect(net.requests).toEqual(['0 plain', '310 plain', '310 plain', '310 plain']);
  });

  it('does not keep a status from an earlier US Central date', async () => {
    const net = makeNetwork(null);
    vi.stubGlobal('fetch', net.fetchMock);
    expect((await loadSupportStatus()).configured).toBe(true);
    // Past Central midnight (6 AM UTC on Dec 10), and offline.
    vi.setSystemTime(Date.parse('2026-12-10T06:30:00Z'));
    net.setOffline(true);
    expect((await loadSupportStatus()).configured).toBe(false);
  });
});

describe('the calendar is US Central', () => {
  const deviceZone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'Pacific/Honolulu';
  });
  afterAll(() => {
    if (deviceZone === undefined) delete process.env.TZ;
    else process.env.TZ = deviceZone;
  });

  it('rings the status\'s own day, not the visitor\'s, and says once that days are US Central time', async () => {
    // Sat Dec 12, 8:30 PM in Honolulu = Sun Dec 13, 12:30 AM US Central. Dec 12 was covered.
    const now = Date.parse('2026-12-13T06:30:00Z');
    vi.setSystemTime(now);
    expect(new Date(now).getDate()).toBe(12);
    const body = supportStatusFromRows([payment(1, Date.parse('2026-12-12T21:00:00Z'), 'Dana R.')], now);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body })));
    await openAbout();

    const cal = screen.getByRole('list', { name: 'December 2026, day by day' });
    const ringed = within(cal).getAllByRole('listitem').filter((cell) => cell.className.includes('ring-2'));
    expect(ringed).toHaveLength(1);
    expect(ringed[0].textContent).toContain('December 13, today: open');
    expect(line()).toBe('open');

    const notes = screen.getAllByText('Days are counted in US Central time.');
    expect(notes).toHaveLength(1);
    // Read by a screen reader too (the legend above it is hidden from one).
    expect(notes[0].closest('[aria-hidden="true"]')).toBeNull();
  });

  it('takes the sentence from src/lib/cover-a-day.js, like every other word of that section', () => {
    expect(CENTRAL_TIME_LINE).toBe('Days are counted in US Central time.');
    const source = readFileSync(join(process.cwd(), 'src/app/features/CoverADay.tsx'), 'utf8');
    expect(source).not.toContain('Days are counted');
    expect(source).toMatch(/\bCENTRAL_TIME_LINE\b[\s\S]*from '@\/lib\/cover-a-day\.js'/);
  });

  it('says nothing about time zones when there is no calendar to show', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ configured: false }) })));
    await openAbout();
    expect(screen.queryByText(/US Central/)).toBeNull();
  });
});
