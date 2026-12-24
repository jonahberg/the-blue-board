// @vitest-environment jsdom
// src/scripts/flight-page.ts with a leg in its address (src/lib/flight-leg.js), on the built shell:
// it asks /api/flight for that leg, lists the number's other legs as links, shares the leg, and
// matches the live aircraft strictly to the leg; with no leg in the address it keeps the plain
// page's lenient live match.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { inAirCase, payloadFor } from './fixtures/flight-page-fixtures.js';
import { NOW_SEC, ORD_IAH_DEC10_BOARD_ROW } from './fixtures/ua564-2026-12-09.js';

const SHELL = join(resolve(__dirname, '..'), 'dist', 'flight.html');
const hasDist = existsSync(SHELL);

function mountShell(ident: string, address: string) {
  const html = readFileSync(SHELL, 'utf8');
  document.body.outerHTML = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>') + 7);
  document.querySelector<HTMLElement>('[data-flight-page]')!.dataset.flightIdent = ident;
  window.history.replaceState(null, '', address);
}

const root = () => document.querySelector<HTMLElement>('[data-flight-page]')!;
const LEGS = [
  { from: 'ORD', to: 'IAH', date: '2026-12-09', dep: 1796816700, selected: false },
  { from: 'IAH', to: 'YYC', date: '2026-12-09', dep: 1796830380, selected: false },
  { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100, selected: true },
  { from: 'IAH', to: 'YYC', date: '2026-12-10', dep: 1796916780, selected: false },
];
const ua564Payload = () => ({
  v: 1, ident: 'UA564', status: 'ok', servedAt: NOW_SEC,
  leg: { row: structuredClone(ORD_IAH_DEC10_BOARD_ROW), source: 'board', dir: 'departures', hub: 'ORD', serviceDate: '2026-12-10', boardAt: NOW_SEC - 600 },
  aircraft: null, history: { origin: 'ORD', dest: 'IAH', today: '2026-12-09', rows: [] }, tail: null, lastSeen: null,
  legs: LEGS, asked: { from: 'ORD', to: 'IAH', date: '2026-12-10' },
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe.skipIf(!hasDist)('the flight page for one leg', () => {
  it('asks for the leg, lists the other legs as links, and shares the leg', async () => {
    mountShell('UA564', '/flight/UA564?from=ORD&to=IAH&date=2026-12-10');
    vi.useFakeTimers({ toFake: ['Date'], now: NOW_SEC * 1000 });
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      if (String(url).startsWith('/api/flight?')) return Response.json(ua564Payload());
      return new Response('{}', { status: 404 });
    }));
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    vi.resetModules();
    await import('../src/scripts/flight-page.ts');
    await vi.waitFor(() => expect(root().dataset.state).toBe('live'));

    expect(urls[0]).toBe('/api/flight?ident=UA564&from=ORD&to=IAH&date=2026-12-10');
    const nav = root().querySelector<HTMLElement>('[data-fp-legs]')!;
    expect(nav.hidden).toBe(false);
    expect(nav.querySelector('[data-fp-legs-label]')!.textContent).toBe('Other flights numbered UA564');
    expect([...nav.querySelectorAll('a')].map((a) => `${a.textContent} ${a.getAttribute('href')}`)).toEqual([
      "Chicago O'Hare to Houston · Wed, Dec 9 /flight/UA564?from=ORD&to=IAH&date=2026-12-09",
      'Houston to Calgary · Wed, Dec 9 /flight/UA564?from=IAH&to=YYC&date=2026-12-09',
      'Houston to Calgary · Thu, Dec 10 /flight/UA564?from=IAH&to=YYC&date=2026-12-10',
    ]);

    root().querySelector<HTMLButtonElement>('[data-fp-share]')!.click();
    await vi.waitFor(() => expect(copied).toHaveLength(1));
    expect(copied[0]).toBe(`${window.location.origin}/flight/UA564?from=ORD&to=IAH&date=2026-12-10`);
  });

  // A feed row with no route: the plain page has always shown it; a page for one leg does not.
  it('rechecks an overdue arrival against the map feed and restores live progress', async () => {
    mountShell('UA929', '/flight/UA929');
    const { row } = inAirCase();
    const nowSec = row.time.scheduled.arrival + 4 * 3600;
    vi.useFakeTimers({ toFake: ['Date'], now: nowSec * 1000 });
    const feedRow = ['A00000', 50.1, -40.2, 70, 37000, 480, '', 'T-X', 'B763', 'N686UA', nowSec, 'ORD', 'LHR', 'UA929', 0, 0, 'UAL929', 0, 'UAL'];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/flight?')) return Response.json(payloadFor(row));
      if (String(url).startsWith('/api/fr24-feed')) return Response.json({ full_count: 1, version: 4, a: feedRow });
      return new Response('{}', { status: 404 });
    }));
    vi.resetModules();
    await import('../src/scripts/flight-page.ts');
    await vi.waitFor(() => expect(root().querySelector('[data-fp-trip] [aria-label*="live position"]')).toBeTruthy());
    expect(root().textContent).toContain('In the air');
    expect(root().textContent).not.toContain('Probably landed');
  });

  for (const [label, address, expectLive] of [
    ['a plain page keeps a live aircraft with no route in the feed', '/flight/UA929', true],
    ['a page for one leg does not vouch for an aircraft with no route', '/flight/UA929?from=ORD&to=LHR&date=2026-11-10', false],
  ] as const) {
    it(label, async () => {
      mountShell('UA929', address);
      const { row, nowSec } = inAirCase();
      vi.useFakeTimers({ toFake: ['Date'], now: nowSec * 1000 });
      const feedRow = ['A00000', 50.1, -40.2, 70, 37000, 480, '', 'T-X', 'B763', 'N686UA', nowSec, '', '', 'UA929', 0, 0, 'UAL929', 0, 'UAL'];
      let feedReads = 0;
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (String(url).startsWith('/api/flight?')) return Response.json(payloadFor(row));
        if (String(url).startsWith('/api/fr24-feed')) { feedReads++; return Response.json({ full_count: 1, version: 4, a: feedRow }); }
        return new Response('{}', { status: 404 });
      }));
      vi.resetModules();
      await import('../src/scripts/flight-page.ts');
      await vi.waitFor(() => expect(root().dataset.state).toBe('live'));
      await vi.waitFor(() => expect(feedReads).toBeGreaterThanOrEqual(1));
      await new Promise((r) => setTimeout(r, 0));
      const track = root().querySelector('[data-fp-trip] [aria-label^="About"]');
      expect(track?.getAttribute('aria-label')).toMatch(expectLive ? /live position/ : /estimated from the clock/);
    });
  }
});
