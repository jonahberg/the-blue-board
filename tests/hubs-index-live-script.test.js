// @vitest-environment jsdom
// The hubs index's page script (src/scripts/hubs-index-live.ts) against the BUILT markup of /hubs,
// with fetch stubbed. The success path fills each card from that hub's /api/hub-board answer and
// asks nothing else; a hub with no usable reading gives its held height back and stays the plain
// card it was, without touching its neighbours; a failed refresh never blanks a reading already on
// screen, and a reading that has aged past six hours on the page's own clock is taken down.
// Needs dist/ (CI builds first).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hubOrder } from '../src/data/hubs/index.js';
import { ON_TIME_GRACE_MIN } from '../src/lib/hub-health.js';
import { buildHubBoardPayload, emptyHubBoard } from '../src/lib/hub-board.js';
import { NOW_SEC, ORD_DAY_START, ordBoard } from './fixtures/hub-board-board.js';

const DIST = resolve(__dirname, '..', 'dist');
const PAGE = join(DIST, 'hubs.html');
const hasDist = existsSync(PAGE);
const HUBS = hubOrder.map((key) => key.toUpperCase());

function mountPage() {
  const html = readFileSync(PAGE, 'utf8');
  // innerHTML never executes the page's own <script> tags; the test imports the module itself.
  document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>/, '').replace(/<\/html>\s*$/, '');
}

/** The fixture board (its own stamp is 42 minutes before NOW_SEC), answered as `hub`. */
const okPayload = (hub) =>
  buildHubBoardPayload({
    hub,
    timeZone: 'America/Chicago',
    nowSec: NOW_SEC,
    today: { data: ordBoard(), refreshedAt: NOW_SEC * 1000, dayStart: ORD_DAY_START, completeness: 1 },
  });
const jsonResponse = (body, init = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init });
const hubOf = (url) => new URL(String(url), 'https://example.test').searchParams.get('hub');
/** A fetch that answers each hub with `respond(hub)`; a hub `respond` leaves out gets an ok board. */
const fetchFor = (respond = () => undefined) =>
  vi.fn(async (url) => {
    const hub = hubOf(url);
    return (await respond(hub)) ?? jsonResponse(okPayload(hub));
  });

const block = (hub) => document.querySelector(`[data-hub-live="${hub}"]`);
const note = () => document.querySelector('[data-hub-live-note]');
const lineText = (hub, which) => block(hub).querySelector(`[data-hl-${which}]`).textContent;
const settled = () =>
  vi.waitFor(() => {
    for (const hub of HUBS) expect(block(hub).dataset.state, hub).toMatch(/^(live|unavailable)$/);
  });
/** Elements wearing link colour or an underline without being, or sitting in, a link or button. */
const paintedOffLink = (root) =>
  [...root.querySelectorAll('[class]')]
    .filter((el) => {
      const toks = (el.getAttribute('class') || '').split(/\s+/);
      return (toks.includes('text-primary') || toks.includes('underline')) && !el.closest('a, button');
    })
    .map((el) => el.outerHTML.slice(0, 100));
const comeBack = () => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW_SEC * 1000 });
  vi.resetModules();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.skipIf(!hasDist)('the built /hubs page', () => {
  it('holds a live block on each of the nine cards, above the card’s button, empty until the script runs', () => {
    mountPage();
    expect([...document.querySelectorAll('[data-hub-live]')].map((el) => el.dataset.hubLive)).toEqual(HUBS);
    for (const hub of HUBS) {
      const el = block(hub);
      const card = el.closest('li');
      expect(card.querySelector(`a[href="/hubs/${hub.toLowerCase()}"]`), hub).not.toBeNull();
      expect(el.textContent.trim(), hub).toBe('');
      expect(el.hidden, hub).toBe(false);
      // In the card, before its button: the button stays the last thing in every card.
      const button = card.querySelector(`a[href="/hubs/${hub.toLowerCase()}"]`);
      expect(el.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING, hub).toBeTruthy();
      expect(card.lastElementChild, hub).toBe(button);
    }
  });

  it('keeps the note that explains the figures out of sight until there is a figure to explain', () => {
    mountPage();
    expect(note().hidden).toBe(true);
    expect(note().textContent.replace(/\s+/g, ' ').trim()).toBe(
      `Today's United departures at each hub, by the hub's own clock, from the same board as its hub page. On time means a departure left within ${ON_TIME_GRACE_MIN} minutes of schedule.`,
    );
  });

  it('loads the script: a module the page references asks /api/hub-board for the cards', () => {
    const html = readFileSync(PAGE, 'utf8');
    const sources = [...html.matchAll(/<script[^>]*\ssrc="(\/_astro\/[^"]+\.js)"/g)].map((m) => m[1]);
    expect(sources.length).toBeGreaterThan(0);
    // The page's own module, or a chunk it imports: read every script the page can reach.
    const seen = new Set();
    const queue = [...sources];
    let found = false;
    while (queue.length) {
      const src = queue.pop();
      if (seen.has(src)) continue;
      seen.add(src);
      const file = join(DIST, src);
      if (!existsSync(file)) continue;
      const code = readFileSync(file, 'utf8');
      if (code.includes('data-hub-live') && code.includes('/api/hub-board?hub=')) found = true;
      for (const m of code.matchAll(/["'](?:\.\/|\/_astro\/)([\w.-]+\.js)["']/g)) queue.push(`/_astro/${m[1]}`);
    }
    expect(found, `scripts reachable from /hubs: ${[...seen].join(', ')}`).toBe(true);
    expect(readdirSync(join(DIST, '_astro')).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasDist)('src/scripts/hubs-index-live.ts on /hubs', () => {
  it('asks /api/hub-board once for each hub, in card order, and nothing else', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual(HUBS.map((hub) => `/api/hub-board?hub=${hub}`));
  });

  // Runs second on purpose: page modules from earlier cases stay subscribed to this document's
  // visibility event, and the only one alive here loaded at the same clock, so the count is exact.
  it('coming back within five minutes re-cuts the ages without asking again', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    vi.setSystemTime((NOW_SEC + 4 * 60) * 1000);
    comeBack();
    await vi.waitFor(() => expect(lineText('GUM', 'detail')).toBe('3 of 16 departed · data 46m old'));
    expect(fetchMock).toHaveBeenCalledTimes(HUBS.length);
  });

  it('prints each hub’s day in the hub page’s own figures, and says how old the data is', async () => {
    mountPage();
    vi.stubGlobal('fetch', fetchFor());
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    for (const hub of HUBS) {
      expect(block(hub).dataset.state, hub).toBe('live');
      expect(block(hub).hidden, hub).toBe(false);
      expect(lineText(hub, 'headline'), hub).toBe('Today: 67% on time · 1 canceled');
      expect(lineText(hub, 'detail'), hub).toBe('3 of 16 departed · data 42m old');
    }
    // Counts, percentages and the age are figures: mono, with digits that line up (DESIGN.md).
    const figures = [...block('ORD').querySelectorAll('.font-mono')];
    expect(figures.map((el) => el.textContent)).toEqual(['67%', '1', '3', '16', '42m']);
    for (const el of figures) expect(el.className).toContain('tabular-nums');
    // Under an hour old: the age is said in the muted tone, with no warning colour.
    expect(block('ORD').querySelector('[data-hl-age]').className).not.toContain('text-bb-warn');
    expect(note().hidden).toBe(false);
  });

  it('adds no link, no live region and nothing that looks like a link to a card', async () => {
    mountPage();
    const linksBefore = [...document.querySelectorAll('main a')].map((a) => a.getAttribute('href'));
    vi.stubGlobal('fetch', fetchFor());
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    expect([...document.querySelectorAll('main a')].map((a) => a.getAttribute('href'))).toEqual(linksBefore);
    expect(document.querySelector('main [aria-live]')).toBeNull();
    for (const hub of HUBS) expect(paintedOffLink(block(hub)), hub).toEqual([]);
  });

  it('a board an hour old or more repeats its age in the warn tone; the words still say it', async () => {
    mountPage();
    vi.setSystemTime((NOW_SEC + 2 * 3600) * 1000);
    vi.stubGlobal('fetch', fetchFor());
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    expect(lineText('DEN', 'detail')).toBe('3 of 16 departed · data 3h old');
    expect(block('DEN').querySelector('[data-hl-age]').className).toContain('text-bb-warn');
  });

  it('a hub with no usable reading gives its height back and stays a plain card; its neighbours still print', async () => {
    mountPage();
    const sixHoursOld = { ...okPayload('SFO'), generatedAt: NOW_SEC - 6 * 3600 };
    vi.stubGlobal(
      'fetch',
      fetchFor((hub) => {
        if (hub === 'DEN') throw new TypeError('offline');
        if (hub === 'IAH') return new Response('{}', { status: 503 });
        if (hub === 'EWR') return jsonResponse(emptyHubBoard('EWR', 'America/New_York', NOW_SEC));
        if (hub === 'SFO') return jsonResponse(sixHoursOld);
        if (hub === 'IAD') return jsonResponse(okPayload('ORD')); // another hub's answer
        if (hub === 'LAX') return new Response('not json', { status: 200 });
        return undefined;
      }),
    );
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    for (const hub of ['DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX']) {
      expect(block(hub).dataset.state, hub).toBe('unavailable');
      expect(block(hub).hidden, hub).toBe(true);
      expect(block(hub).textContent.trim(), hub).toBe('');
    }
    for (const hub of ['ORD', 'NRT', 'GUM']) {
      expect(block(hub).dataset.state, hub).toBe('live');
      expect(lineText(hub, 'headline'), hub).toBe('Today: 67% on time · 1 canceled');
    }
    expect(note().hidden).toBe(false);
  });

  it('with no reading for any hub the page is the plain page: no figures and no note about them', async () => {
    mountPage();
    vi.stubGlobal('fetch', fetchFor(() => new Response('{}', { status: 503 })));
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    for (const hub of HUBS) expect(block(hub).hidden, hub).toBe(true);
    expect(note().hidden).toBe(true);
  });

  it('a failed refresh keeps the readings on screen, with their age re-cut to the page’s own clock', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();
    expect(lineText('ORD', 'detail')).toBe('3 of 16 departed · data 42m old');

    fetchMock.mockImplementation(async () => {
      throw new TypeError('offline');
    });
    vi.setSystemTime((NOW_SEC + 40 * 60) * 1000);
    comeBack();
    // (Earlier cases' modules also listen on this document, so count "asked again at least once".)
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(HUBS.length));
    await vi.waitFor(() => expect(lineText('ORD', 'detail')).toBe('3 of 16 departed · data 82m old'));
    expect(block('ORD').dataset.state).toBe('live');
    expect(lineText('ORD', 'headline')).toBe('Today: 67% on time · 1 canceled');
    expect(block('ORD').querySelector('[data-hl-age]').className).toContain('text-bb-warn');
  });

  it('a reading that passes six hours old while the page is open is taken down', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    fetchMock.mockImplementation(async () => {
      throw new TypeError('offline');
    });
    vi.setSystemTime((NOW_SEC + 6 * 3600) * 1000);
    comeBack();
    await vi.waitFor(() => expect(block('ORD').dataset.state).toBe('unavailable'));
    expect(block('ORD').hidden).toBe(true);
    expect(block('ORD').textContent.trim()).toBe('');
    await vi.waitFor(() => expect(note().hidden).toBe(true));
  });
});
