/**
 * The hub cards on /hubs (src/pages/hubs/index.astro): each card's reading for the day.
 *
 * Bundled by Astro into `_astro/` from the page's relative `<script src>`, so the CSP keeps
 * `script-src 'self'` with no inline script. For each card it reads `/api/hub-board?hub=…`, the
 * request the hub's own page makes: a read of the stored schedule snapshot, CDN-cached for two
 * minutes, which cannot spend metered provider units (api/hub-board.ts). It never calls
 * `/api/schedule` or `/api/irops`, so a card and the hub page it links to print the same figures
 * from the same answer.
 *
 * Every word comes from src/lib/hubs-index-live.js; this file only sets text (never innerHTML).
 * It adds no link and no live region: the card stays one link, and nine cards filling in is not
 * an announcement.
 *
 * Failure is quiet by design, one card at a time: a hub with no usable reading hides its block,
 * which gives back the two lines of height the page held for it, and stays the plain card it was.
 * A failed refresh keeps the readings on screen with their age re-cut to this clock, and a reading
 * that passes six hours old while the page is open is taken down.
 */

import { hubCardReading } from '../lib/hubs-index-live.js';

type Payload = { status?: string; hub?: string } & Record<string, unknown>;
type Run = string | { figure: string };

/** Boards are rewritten every 30 minutes to 3 hours; asking again every five minutes is plenty. */
const REFRESH_MS = 300_000;
/** The ages are re-cut each minute from what is already in memory, with no request. */
const TICK_MS = 60_000;
const FETCH_TIMEOUT_MS = 8_000;

const blocks = [...document.querySelectorAll<HTMLElement>('[data-hub-live]')];
const note = document.querySelector<HTMLElement>('[data-hub-live-note]');

if (blocks.length) {
  const hubs = blocks.map((block) => block.dataset.hubLive || '').filter(Boolean);
  const payloads = new Map<string, Payload>();
  let lastLoad = 0;
  let loading = false;

  const el = (tag: string, className: string, text?: string) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  /** A group never breaks inside; a line wraps only between groups. */
  const group = (runs: Run[], figureClass: string, lead: Node[] = []) => {
    const span = el('span', 'whitespace-nowrap');
    span.append(...lead);
    for (const run of runs) {
      span.append(typeof run === 'string' ? document.createTextNode(run) : el('span', figureClass, run.figure));
    }
    return span;
  };
  const separator = () => el('span', 'text-muted-foreground/60', ' · ');
  const FIGURE = 'font-mono text-foreground tabular-nums';

  /** Paint one card from what is in memory. True when it shows a reading. */
  const paint = (block: HTMLElement, nowSec: number): boolean => {
    const headline = block.querySelector<HTMLElement>('[data-hl-headline]');
    const detail = block.querySelector<HTMLElement>('[data-hl-detail]');
    const reading = hubCardReading(payloads.get(block.dataset.hubLive || ''), nowSec);
    if (!reading || !headline || !detail) {
      headline?.replaceChildren();
      detail?.replaceChildren();
      block.hidden = true;
      block.dataset.state = 'unavailable';
      return false;
    }

    const head: Node[] = [];
    reading.headline.forEach((runs, i) => {
      if (i > 0) head.push(separator());
      head.push(group(runs, FIGURE, i === 0 ? [el('span', 'text-foreground', 'Today'), document.createTextNode(': ')] : []));
    });
    headline.replaceChildren(...head);

    const rest: Node[] = [];
    for (const runs of reading.detail) rest.push(group(runs, FIGURE), separator());
    // The words say the age; the warn tone only repeats it for a board an hour old or more, as
    // the stamp on the hub's own page does. Its figure takes the line's tone, not the figures'.
    const age = group(reading.age, 'font-mono tabular-nums');
    age.dataset.hlAge = '';
    if (reading.tone !== 'recent') age.classList.add('text-bb-warn');
    rest.push(age);
    detail.replaceChildren(...rest);

    block.hidden = false;
    block.dataset.state = 'live';
    return true;
  };

  const render = () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const live = blocks.map((block) => paint(block, nowSec)).some(Boolean);
    // The note explains the figures, so it shows only while there is a figure to explain.
    if (note) note.hidden = !live;
  };

  const loadHub = async (hub: string): Promise<void> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(`/api/hub-board?hub=${encodeURIComponent(hub)}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`hub-board ${response.status}`);
      const next = (await response.json()) as Payload;
      // Only this hub's own board counts, and only a board: an empty answer to a refresh never
      // blanks a reading already on screen.
      if (next?.hub === hub && next.status === 'ok') payloads.set(hub, next);
    } catch {
      // Keep whatever is in memory; a first-load failure leaves the plain card.
    } finally {
      clearTimeout(timer);
    }
  };

  const load = async () => {
    if (loading) return;
    loading = true;
    try {
      await Promise.all(hubs.map(loadHub));
      lastLoad = Date.now();
    } finally {
      loading = false;
    }
    render();
  };

  /** Ask again when the copy is five minutes old; otherwise only re-cut the ages. */
  const tick = () => {
    if (Date.now() - lastLoad >= REFRESH_MS) void load();
    else render();
  };

  // Tick only while the tab is visible; a returning tab catches up at once.
  let timerId: ReturnType<typeof setInterval> | null = null;
  const start = () => {
    if (timerId === null) timerId = setInterval(tick, TICK_MS);
  };
  const stop = () => {
    if (timerId !== null) clearInterval(timerId);
    timerId = null;
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stop();
      return;
    }
    tick();
    start();
  });

  void load();
  if (!document.hidden) start();
}

export {};
