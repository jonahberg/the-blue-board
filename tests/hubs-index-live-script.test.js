// @vitest-environment jsdom
// The hubs index's page script (src/scripts/hubs-index-live.ts) against the BUILT markup of /hubs,
// with fetch stubbed. The success path fills each card from that hub's /api/hub-board answer, as
// that answer lands, and asks nothing else; a hub with no usable reading gives its held height
// back and stays the plain card it was, without touching its neighbours; a failed refresh never
// blanks a reading already on screen, and a reading that has aged past six hours, or whose day has
// ended at the hub, on the page's own clock is taken down.
//
// Every case stands alone: the timers are faked, and whatever a case's copy of the page module
// subscribed to on `document` is unsubscribed after it, so call counts are exact in any order.
// Needs dist/ (CI builds first).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hubOrder } from '../src/data/hubs/index.js';
import { HUB_OTP_MIN_OPERATED, ON_TIME_GRACE_MIN } from '../src/lib/hub-health.js';
import { HUB_TZ, getStartOfHubDay } from '../src/lib/hubTz.js';
import { buildHubBoardPayload, emptyHubBoard } from '../src/lib/hub-board.js';
import { NOW_SEC, ORD_DAY_START, busyOrdBoard, ordBoard } from './fixtures/hub-board-board.js';

const DIST = resolve(__dirname, '..', 'dist');
const PAGE = join(DIST, 'hubs.html');
const hasDist = existsSync(PAGE);
const HUBS = hubOrder.map((key) => key.toUpperCase());
const SCRIPTING = '[@media(scripting:enabled)]:block';

function mountPage() {
  const html = readFileSync(PAGE, 'utf8');
  // innerHTML never executes the page's own <script> tags; the test imports the module itself.
  document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>/, '').replace(/<\/html>\s*$/, '');
}

/**
 * A board answered as `hub` and dated as the endpoint dates it: by that hub's own day at `nowSec`
 * (api/hub-board.ts). The default is the busy fixture: 19 scheduled, 6 with a recorded departure
 * (83% on time), 1 canceled, with its own stamp 42 minutes before NOW_SEC.
 */
const okPayload = (hub, nowSec = NOW_SEC, board = busyOrdBoard()) =>
  buildHubBoardPayload({
    hub,
    timeZone: HUB_TZ[hub],
    nowSec,
    today: {
      data: board,
      refreshedAt: nowSec * 1000,
      dayStart: getStartOfHubDay(hub, 0, new Date(nowSec * 1000)),
      completeness: 1,
    },
  });
const jsonResponse = (body, init = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init });
const hubOf = (url) => new URL(String(url), 'https://example.test').searchParams.get('hub');
/** A fetch that answers each hub with `respond(hub, init)`; a hub it leaves out gets an ok board. */
const fetchFor = (respond = () => undefined) =>
  vi.fn(async (url, init) => {
    const hub = hubOf(url);
    return (await respond(hub, init)) ?? jsonResponse(okPayload(hub));
  });
/** A request that never answers, and fails only when the page gives up on it (aborts). */
const hang = (init) =>
  new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

const block = (hub) => document.querySelector(`[data-hub-live="${hub}"]`);
const note = () => document.querySelector('[data-hub-live-note]');
const noteInSight = () => !note().hidden && !note().classList.contains('invisible');
const lineText = (hub, which) => block(hub).querySelector(`[data-hl-${which}]`).textContent;
const settled = () =>
  vi.waitFor(() => {
    for (const hub of HUBS) expect(block(hub).dataset.state, hub).toMatch(/^(live|unavailable)$/);
  });
const asked = (fetchMock) => fetchMock.mock.calls.map((call) => String(call[0]));
const everyHubOnce = HUBS.map((hub) => `/api/hub-board?hub=${hub}`);
/** Elements wearing link colour or an underline without being, or sitting in, a link or button. */
const paintedOffLink = (root) =>
  [...root.querySelectorAll('[class]')]
    .filter((el) => {
      const toks = (el.getAttribute('class') || '').split(/\s+/);
      return (toks.includes('text-primary') || toks.includes('underline')) && !el.closest('a, button');
    })
    .map((el) => el.outerHTML.slice(0, 100));
const setHidden = (hidden) => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  document.dispatchEvent(new Event('visibilitychange'));
};
const comeBack = () => setHidden(false);
const goAway = () => setHidden(true);
/** Let the page's own clock and timers run: `ms` of ticks, then whatever those ticks started. */
const pass = async (ms) => {
  await vi.advanceTimersByTimeAsync(ms);
};
/** Real turns of the event loop (not faked), for an answer's body to be read. The clock stands still. */
const turns = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
};
/** Run the page's clock to exactly `ms` after the page opened, then let what that started finish. */
const until = async (ms) => {
  await pass(NOW_SEC * 1000 + ms - Date.now());
  await turns();
};

/** Undo what a case's page module subscribed to, so the next case's module is the only one alive. */
let undo = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], now: NOW_SEC * 1000 });
  vi.resetModules();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  const subscribe = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
    undo.push(() => document.removeEventListener(type, listener, options));
    subscribe(type, listener, options);
  });
});
afterEach(() => {
  for (const off of undo) off();
  undo = [];
  vi.clearAllTimers();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.skipIf(!hasDist)('the built /hubs page', () => {
  it('holds a block on each of the nine cards, above the card’s button, empty until the script runs', () => {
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

  // Two lines of height are held so the figures arriving move nothing, but only where a script can
  // fill them: with scripting off the block is not rendered, so the page has no empty band.
  it('holds two lines of height on each card, and only while scripting is enabled', () => {
    mountPage();
    for (const hub of HUBS) {
      const classes = [...block(hub).classList];
      expect(classes, hub).toContain('min-h-10');
      expect(classes, hub).toContain('hidden');
      expect(classes, hub).toContain(SCRIPTING);
      // Two lines of `leading-5` (20 px) are the 40 px of `min-h-10`. A taller line, or larger
      // text that wraps in the narrowest card's 203 px, outgrows the held height and moves the card.
      expect(classes, hub).toContain('leading-5');
      expect(classes, hub).toContain('text-xs');
      // The gap above the button: a figure line must not sit on it.
      expect(classes, hub).toContain('mb-3');
      expect(classes.filter((c) => /^(leading-|text-(xs|sm|base|lg|\[)|min-h-)/.test(c)).sort(), hub).toEqual(['leading-5', 'min-h-10', 'text-xs']);
      expect([...block(hub).querySelector('[data-hl-headline]').classList], hub).toEqual([]);
      expect([...block(hub).querySelector('[data-hl-detail]').classList], hub).toEqual(['text-[11px]']);
    }
    const css = readdirSync(join(DIST, '_astro'))
      .filter((name) => name.endsWith('.css'))
      .map((name) => readFileSync(join(DIST, '_astro', name), 'utf8'))
      .join('\n');
    // The gate exists in the built styles, and the plain classes it overrides do too.
    expect(css).toMatch(/@media \(scripting:enabled\)\{[^}]*\\\[\\@media\\\(scripting\\:enabled\\\)\\\]\\:block\{display:block\}/);
    expect(css).toMatch(/\.min-h-10\{min-height:calc\(var\(--spacing\) \* 10\)\}/);
    expect(css).toMatch(/\.leading-5\{[^}]*line-height:calc\(var\(--spacing\) \* 5\)\}/);
    expect(css).toMatch(/\.hidden\{display:none\}/);
  });

  it('holds the space of the note that explains the figures, out of sight until there is a figure', () => {
    mountPage();
    const classes = [...note().classList];
    expect(classes).toContain('invisible');
    expect(classes).toContain('hidden');
    expect(classes).toContain(SCRIPTING);
    expect(note().hidden).toBe(false);
    expect(note().textContent.replace(/\s+/g, ' ').trim()).toBe(
      `Today's United departures at each hub, by the hub's own clock, from the same board as its hub page. On time means a departure left within ${ON_TIME_GRACE_MIN} minutes of schedule; a hub shows a share once ${HUB_OTP_MIN_OPERATED} of its departures have a recorded time.`,
    );
  });

  it('hands the script the dashboard’s own minimum for an on-time share', () => {
    mountPage();
    const holder = document.querySelector('[data-hub-live-min]');
    expect(holder).not.toBeNull();
    expect(holder.dataset.hubLiveMin).toBe(String(HUB_OTP_MIN_OPERATED));
    for (const hub of HUBS) expect(holder.contains(block(hub)), hub).toBe(true);
  });

  // The cards need two small modules. The hub page's row pipeline (hub-board-view.js and what it
  // imports) is about 130 KB; importing anything from it here would put all of it on this page.
  it('loads the script, and only a few kilobytes of it', () => {
    const html = readFileSync(PAGE, 'utf8');
    const sources = [...html.matchAll(/<script[^>]*\ssrc="(\/_astro\/[^"]+\.js)"/g)].map((m) => m[1]);
    expect(sources.length).toBeGreaterThan(0);
    // The page's own modules and every chunk they import: all the script the page can reach.
    const seen = new Map();
    const queue = [...sources];
    let found = false;
    let cardChunk = '';
    while (queue.length) {
      const src = queue.pop();
      if (seen.has(src)) continue;
      const file = join(DIST, src);
      if (!existsSync(file)) continue;
      const code = readFileSync(file, 'utf8');
      seen.set(src, Buffer.byteLength(code));
      if (code.includes('data-hub-live') && code.includes('/api/hub-board?hub=')) {
        found = true;
        cardChunk = code;
      }
      for (const m of code.matchAll(/(?:from|import)\s*["']\.\/([\w.-]+\.js)["']/g)) queue.push(`/_astro/${m[1]}`);
    }
    expect(found, `scripts reachable from /hubs: ${[...seen.keys()].join(', ')}`).toBe(true);
    const bytes = [...seen.values()].reduce((sum, n) => sum + n, 0);
    // About 11 KB when this was written, most of it the layout's own; the pipeline alone is ten times that.
    expect(bytes, `${bytes} bytes across ${[...seen.keys()].join(', ')}`).toBeLessThan(20_000);
    // The cards' script is one file that imports no other. A module it shared with another page
    // would become a file of its own, and that page (the dashboard, when it was data-age.js)
    // would load one more file, one step deeper. Keep the cards' rules in their own module.
    expect(cardChunk).not.toMatch(/(?:\bfrom|\bimport)\s*["'`]/);
    expect(cardChunk).not.toMatch(/\bimport\s*\(/);
    expect(Buffer.byteLength(cardChunk)).toBeLessThan(6_000);
  });
});

describe.skipIf(!hasDist)('src/scripts/hubs-index-live.ts on /hubs', () => {
  it('asks /api/hub-board once for each hub, in card order, and nothing else', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    expect(asked(fetchMock)).toEqual(everyHubOnce);
  });

  // The site answers with `Vary: Accept` (vercel.json), so the CDN keeps one copy per Accept
  // value. A card shares its hub page's cached answer only while it asks with the same header.
  it('asks with the hub page’s own Accept header, so the two share one cached answer', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    for (const [, init] of fetchMock.mock.calls) expect(init.headers).toEqual({ Accept: 'application/json' });
    const hubPage = readFileSync(resolve(__dirname, '..', 'src', 'scripts', 'hub-board.ts'), 'utf8');
    expect(hubPage).toContain("headers: { Accept: 'application/json' }");
    const vercel = JSON.parse(readFileSync(resolve(__dirname, '..', 'vercel.json'), 'utf8'));
    const vary = vercel.headers.flatMap((rule) => rule.headers).find((header) => header.key === 'Vary');
    expect(vary.value).toMatch(/\bAccept\b/);
  });

  it('prints each hub’s day in the hub page’s own figures, and the time they are true as of', async () => {
    mountPage();
    vi.stubGlobal('fetch', fetchFor());
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    for (const hub of HUBS) {
      expect(block(hub).dataset.state, hub).toBe('live');
      expect(block(hub).hidden, hub).toBe(false);
      expect(lineText(hub, 'headline'), hub).toBe('Today: 83% on time · 1 canceled');
      expect(lineText(hub, 'detail'), hub).toBe('19 scheduled · as of 42m ago');
    }
    // Each line is two groups that never break inside, with a separator between them: a line
    // wraps only between groups, and at these lengths it does not wrap at all.
    for (const which of ['headline', 'detail']) {
      const parts = [...block('ORD').querySelector(`[data-hl-${which}]`).children];
      expect(parts.map((el) => (el.textContent === ' · ' ? 'separator' : 'group')), which).toEqual(['group', 'separator', 'group']);
      for (const el of parts.filter((part) => part.textContent !== ' · ')) {
        expect([...el.classList], `${which}: ${el.textContent}`).toContain('whitespace-nowrap');
      }
    }
    // Counts, percentages and the age are figures: mono, with digits that line up (DESIGN.md).
    const figures = [...block('ORD').querySelectorAll('.font-mono')];
    expect(figures.map((el) => el.textContent)).toEqual(['83%', '1', '19', '42m']);
    for (const el of figures) expect(el.className).toContain('tabular-nums');
    // Under an hour old: the age is said in the muted tone, with no warning colour.
    expect(block('ORD').querySelector('[data-hl-age]').className).not.toContain('text-bb-warn');
    expect(noteInSight()).toBe(true);
  });

  // Nine hubs side by side: one departure is "100% on time". A card waits for the dashboard's
  // minimum, which the page hands the script; without it the script prints no share at all.
  it('prints an on-time share only for a hub with enough departures, by the minimum the page gives it', async () => {
    mountPage();
    // ordBoard: 3 departed (67% on the hub's own page), 16 scheduled, 1 canceled.
    vi.stubGlobal(
      'fetch',
      fetchFor((hub) => (hub === 'NRT' || hub === 'GUM' ? jsonResponse(okPayload(hub, NOW_SEC, ordBoard())) : undefined)),
    );
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    for (const hub of ['NRT', 'GUM']) {
      expect(lineText(hub, 'headline'), hub).toBe('Today: 1 canceled');
      expect(lineText(hub, 'detail'), hub).toBe('16 scheduled · as of 42m ago');
    }
    expect(lineText('ORD', 'headline')).toBe('Today: 83% on time · 1 canceled');
  });

  it('prints no share on any card when the page does not carry the minimum', async () => {
    mountPage();
    document.querySelector('[data-hub-live-min]').removeAttribute('data-hub-live-min');
    vi.stubGlobal('fetch', fetchFor());
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    for (const hub of HUBS) {
      expect(lineText(hub, 'headline'), hub).toBe('Today: 1 canceled');
      expect(lineText(hub, 'detail'), hub).toBe('19 scheduled · as of 42m ago');
    }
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

    expect(lineText('DEN', 'detail')).toBe('19 scheduled · as of 3h ago');
    expect(block('DEN').querySelector('[data-hl-age]').className).toContain('text-bb-warn');
  });

  it('a hub with no usable reading gives its height back and stays a plain card; its neighbours still print', async () => {
    mountPage();
    const sixHoursOld = { ...okPayload('SFO'), generatedAt: NOW_SEC - 6 * 3600 };
    const partLoaded = { ...okPayload('NRT'), partial: true, completeness: 0.8 };
    vi.stubGlobal(
      'fetch',
      fetchFor((hub) => {
        if (hub === 'DEN') throw new TypeError('offline');
        if (hub === 'IAH') return new Response('{}', { status: 503 });
        if (hub === 'EWR') return jsonResponse(emptyHubBoard('EWR', 'America/New_York', NOW_SEC));
        if (hub === 'SFO') return jsonResponse(sixHoursOld);
        if (hub === 'IAD') return jsonResponse(okPayload('ORD')); // another hub's answer
        if (hub === 'LAX') return new Response('not json', { status: 200 });
        if (hub === 'NRT') return jsonResponse(partLoaded);
        return undefined;
      }),
    );
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    for (const hub of ['DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX', 'NRT']) {
      expect(block(hub).dataset.state, hub).toBe('unavailable');
      expect(block(hub).hidden, hub).toBe(true);
      expect(block(hub).textContent.trim(), hub).toBe('');
    }
    for (const hub of ['ORD', 'GUM']) {
      expect(block(hub).dataset.state, hub).toBe('live');
      expect(lineText(hub, 'headline'), hub).toBe('Today: 83% on time · 1 canceled');
    }
    expect(noteInSight()).toBe(true);
  });

  it('fills each card as its own answer lands: one slow hub holds no other card, and keeps its two lines meanwhile', async () => {
    mountPage();
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      fetchFor((hub) => (hub === 'DEN' ? held.then(() => undefined) : undefined)),
    );
    await import('../src/scripts/hubs-index-live.ts');

    const others = HUBS.filter((hub) => hub !== 'DEN');
    await vi.waitFor(() => {
      for (const hub of others) expect(block(hub).dataset.state, hub).toBe('live');
    });
    expect(lineText('ORD', 'headline')).toBe('Today: 83% on time · 1 canceled');
    expect(noteInSight()).toBe(true);
    // Not answered yet: nothing printed, and the height it holds is not taken away and given back.
    expect(block('DEN').dataset.state).toBeUndefined();
    expect(block('DEN').hidden).toBe(false);
    expect(block('DEN').textContent.trim()).toBe('');

    release();
    await vi.waitFor(() => expect(block('DEN').dataset.state).toBe('live'));
    expect(lineText('DEN', 'detail')).toBe('19 scheduled · as of 42m ago');
  });

  it('gives up on a hub that has not answered in eight seconds, and leaves that card plain', async () => {
    mountPage();
    vi.stubGlobal(
      'fetch',
      fetchFor((hub, init) => (hub === 'DEN' ? hang(init) : undefined)),
    );
    await import('../src/scripts/hubs-index-live.ts');
    await vi.waitFor(() => expect(block('GUM').dataset.state).toBe('live'));

    // To the tenth of a second: still waiting just before eight seconds, given up just after.
    await until(7_950);
    expect(block('DEN').dataset.state).toBeUndefined();
    expect(block('DEN').hidden).toBe(false);

    await until(8_050);
    expect(block('DEN').dataset.state).toBe('unavailable');
    expect(block('DEN').hidden).toBe(true);
    expect(block('ORD').dataset.state).toBe('live');
  });

  it('keeps the note’s space while hubs are still answering, and takes it away only when all have and none has a figure', async () => {
    mountPage();
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    const none = () => new Response('{}', { status: 503 });
    vi.stubGlobal(
      'fetch',
      fetchFor((hub) => (hub === 'DEN' ? none() : held.then(none))),
    );
    await import('../src/scripts/hubs-index-live.ts');
    await vi.waitFor(() => expect(block('DEN').dataset.state).toBe('unavailable'));

    // One hub has answered with nothing; eight have not answered. Their cards and the note still
    // hold their space, with nothing in sight: a figure may yet arrive.
    for (const hub of HUBS.filter((h) => h !== 'DEN')) expect(block(hub).hidden, hub).toBe(false);
    expect(note().hidden).toBe(false);
    expect(note().classList.contains('invisible')).toBe(true);

    release();
    await settled();
    for (const hub of HUBS) expect(block(hub).hidden, hub).toBe(true);
    expect(note().hidden).toBe(true);
  });

  it('brings the note back into sight when a later refresh brings the first figure', async () => {
    mountPage();
    const fetchMock = fetchFor(() => new Response('{}', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();
    expect(note().hidden).toBe(true);

    fetchMock.mockImplementation(async (url) => jsonResponse(okPayload(hubOf(url))));
    await pass(6 * 60_000);
    await vi.waitFor(() => expect(block('ORD').dataset.state).toBe('live'));
    expect(noteInSight()).toBe(true);
  });

  it('a failed refresh keeps the readings on screen, with their age re-cut to the page’s own clock', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();
    expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 42m ago');

    fetchMock.mockImplementation(async () => {
      throw new TypeError('offline');
    });
    vi.setSystemTime((NOW_SEC + 40 * 60) * 1000);
    comeBack();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2 * HUBS.length));
    await vi.waitFor(() => expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 82m ago'));
    expect(block('ORD').dataset.state).toBe('live');
    expect(lineText('ORD', 'headline')).toBe('Today: 83% on time · 1 canceled');
    expect(block('ORD').querySelector('[data-hl-age]').className).toContain('text-bb-warn');
    expect(noteInSight()).toBe(true);
  });

  it('an empty answer to a refresh keeps the readings on screen too, as the hub page keeps its board', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();
    expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 42m ago');

    // Forty minutes on, still the same day at every hub, the store has no board to give.
    const later = NOW_SEC + 40 * 60;
    fetchMock.mockImplementation(async (url) => jsonResponse(emptyHubBoard(hubOf(url), HUB_TZ[hubOf(url)], later)));
    vi.setSystemTime(later * 1000);
    comeBack();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2 * HUBS.length));
    await turns();
    for (const hub of HUBS) {
      expect(block(hub).dataset.state, hub).toBe('live');
      expect(lineText(hub, 'headline'), hub).toBe('Today: 83% on time · 1 canceled');
      expect(lineText(hub, 'detail'), hub).toBe('19 scheduled · as of 82m ago');
    }
    expect(noteInSight()).toBe(true);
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

  it('takes a reading down when the hub’s day ends and the refresh brings no new board: yesterday is not "Today"', async () => {
    // Ten minutes before midnight in Chicago (ORD and IAH); every board is five minutes old.
    const chicagoMidnight = ORD_DAY_START + 24 * 3600;
    const before = chicagoMidnight - 600;
    vi.setSystemTime(before * 1000);
    const boardAt = (hub) => ({ ...okPayload(hub, before), generatedAt: before - 300 });
    mountPage();
    const fetchMock = fetchFor((hub) => jsonResponse(boardAt(hub)));
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();
    for (const hub of HUBS) expect(block(hub).dataset.state, hub).toBe('live');

    // Five past midnight in Chicago. The new day's board is not written yet for ORD and IAH (the
    // endpoint answers empty); every other hub is still in the same day and answers as before.
    const after = chicagoMidnight + 300;
    vi.setSystemTime(after * 1000);
    fetchMock.mockImplementation(async (url) => {
      const hub = hubOf(url);
      return hub === 'ORD' || hub === 'IAH'
        ? jsonResponse(emptyHubBoard(hub, HUB_TZ[hub], after))
        : jsonResponse(boardAt(hub));
    });
    comeBack();
    await vi.waitFor(() => {
      for (const hub of ['ORD', 'IAH']) expect(block(hub).dataset.state, hub).toBe('unavailable');
    });
    for (const hub of ['ORD', 'IAH']) {
      expect(block(hub).hidden, hub).toBe(true);
      expect(block(hub).textContent.trim(), hub).toBe('');
    }
    // Denver's midnight is an hour later: its board is still today's.
    expect(block('DEN').dataset.state).toBe('live');
    expect(lineText('DEN', 'detail')).toBe('19 scheduled · as of 20m ago');
    expect(noteInSight()).toBe(true);
  });
});

// The page's own timing, on faked timers: nothing here calls the page back by hand.
describe.skipIf(!hasDist)('src/scripts/hubs-index-live.ts: when it asks again', () => {
  it('while the page is in view it re-cuts the ages each minute and asks again after five, by itself', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();
    expect(asked(fetchMock)).toEqual(everyHubOnce);

    // Four minutes on: no request, but the ages have moved with the clock.
    await pass(4 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(HUBS.length);
    expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 46m ago');

    // Past five minutes: every hub is asked once more, in card order.
    await pass(2 * 60_000);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2 * HUBS.length));
    expect(asked(fetchMock).slice(HUBS.length)).toEqual(everyHubOnce);

    // And not again until five more have passed.
    await pass(3 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2 * HUBS.length);
  });

  // Real answers take time. The page must still ask again five minutes after it last asked, not
  // slip to the tick after (six minutes) because the answers landed a moment into the first one.
  it.each([50, 2_000, 7_900])('asks again every five minutes when the answers take %i ms to arrive', async (latency) => {
    mountPage();
    const startedAt = [];
    const fetchMock = fetchFor(async () => {
      startedAt.push(Date.now() - NOW_SEC * 1000);
      await new Promise((resolve) => setTimeout(resolve, latency));
      return undefined;
    });
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');

    await until(latency);
    expect(block('ORD').dataset.state).toBe('live');
    await until(299_999);
    expect(fetchMock).toHaveBeenCalledTimes(HUBS.length);
    await until(300_000 + latency);
    expect(fetchMock).toHaveBeenCalledTimes(2 * HUBS.length);
    await until(599_999);
    expect(fetchMock).toHaveBeenCalledTimes(2 * HUBS.length);
    await until(600_000 + latency);
    expect(fetchMock).toHaveBeenCalledTimes(3 * HUBS.length);
    expect([...new Set(startedAt)]).toEqual([0, 300_000, 600_000]);
  });

  it('a tab shown again while the first answers are still on their way does not ask twice', async () => {
    mountPage();
    const fetchMock = fetchFor((hub, init) => hang(init));
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await until(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(HUBS.length);

    goAway();
    comeBack();
    await until(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(HUBS.length);
  });

  it('re-counts the ages one minute on, without asking', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();
    expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 42m ago');

    await pass(59_000);
    expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 42m ago');
    await pass(2_000);
    expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 43m ago');
    await pass(60_000);
    expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 44m ago');
    expect(fetchMock).toHaveBeenCalledTimes(HUBS.length);
  });

  it('asks nothing while the tab is hidden, and catches up when it comes back', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    goAway();
    await pass(30 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(HUBS.length);
    expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 42m ago');

    comeBack();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2 * HUBS.length));
    await vi.waitFor(() => expect(lineText('ORD', 'detail')).toBe('19 scheduled · as of 72m ago'));
  });

  it('coming back within five minutes re-cuts the ages without asking again', async () => {
    mountPage();
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    goAway();
    vi.setSystemTime((NOW_SEC + 4 * 60) * 1000);
    comeBack();
    await vi.waitFor(() => expect(lineText('GUM', 'detail')).toBe('19 scheduled · as of 46m ago'));
    expect(fetchMock).toHaveBeenCalledTimes(HUBS.length);
  });

  it('a page opened in a hidden tab asks once and starts no clock until it is shown', async () => {
    mountPage();
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    const fetchMock = fetchFor();
    vi.stubGlobal('fetch', fetchMock);
    await import('../src/scripts/hubs-index-live.ts');
    await settled();

    await pass(30 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(HUBS.length);
  });
});
