import { track } from './track.js';

// At most one timeout per document. The clock runs only while visible, and
// exactly one screen owns each interval, including time spent in a sheet.
const screens = [
  'live', 'myflight', 'schedule', 'fleet', 'starlink', 'weather', 'stats', 'sources',
  'ops_monitor', 'search', 'flight_sheet', 'aircraft', 'lookup', 'brief', 'watch', 'delay', 'dialog',
  'dashboard', 'fleet_guide', 'flight_page', 'route_page', 'connections', 'hub_page', 'news', 'page',
] as const;
export type Screen = typeof screens[number];
const thresholds = [
  [15_000, '15s'], [30_000, '30s'], [60_000, '1m'], [300_000, '5m'], [900_000, '15m'], [3_600_000, '1h'],
] as const;
const RECENT_MS = 30_000;
type Kind = 'visible' | 'active' | 'passive';
type Times = Record<Kind, number>;

function page(path: string): Screen {
  switch (path.split('/')[1]) {
    case '': return 'dashboard';
    case 'fleet': return 'fleet_guide';
    case 'flight': return 'flight_page';
    case 'routes': return 'route_page';
    case 'connections': return 'connections';
    case 'hubs': return 'hub_page';
    case 'news': return 'news';
    default: return 'page';
  }
}

function arrival(doc: Document) {
  try {
    const ref = new URL(doc.referrer);
    if (ref.origin === doc.location.origin) return page(ref.pathname);
  } catch { /* A missing referrer is an ordinary entrance. */ }
  return 'entry';
}

export function skipUsage(win: Window) {
  return (win as Window & { bbSkipAnalytics?: boolean }).bbSkipAnalytics === true ||
    win.navigator.webdriver || /[?&]bb_qa=1(?:&|$)/.test(win.location.search);
}

export function observeScreens(doc: Document, send = track) {
  const totals = new Map<Screen, Times>();
  let screen: Screen | undefined;
  let previous: Screen | 'entry' = arrival(doc);
  let since: number | undefined;
  let activeUntil = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let away = false;

  function accrue(now: number) {
    clearTimeout(timer);
    if (!screen || since === undefined) return;
    const times = totals.get(screen)!;
    const visible = Math.max(0, now - since);
    const active = Math.max(0, Math.min(now, activeUntil) - since);
    const elapsed = { visible, active, passive: visible - active };
    for (const kind of ['visible', 'active', 'passive'] as const) {
      const old = times[kind];
      times[kind] += elapsed[kind];
      for (const [ms, threshold] of thresholds) {
        if (old < ms && times[kind] >= ms) send('screen_time', { screen, kind, threshold });
      }
    }
    since = undefined;
  }

  function update(next = screen, input = false) {
    const now = performance.now();
    accrue(now);
    screen = next;
    if (!screen || away || doc.visibilityState !== 'visible') {
      activeUntil = 0;
      return;
    }
    if (input) activeUntil = now + RECENT_MS;
    if (previous !== screen) send('screen_transition', { from: previous, to: screen });
    previous = screen;
    const times = totals.get(screen) ?? { visible: 0, active: 0, passive: 0 };
    totals.set(screen, times);
    since = now;
    // Active minutes only advance until recent input expires. Passive time
    // starts after that interval, even if a browser delays the callback.
    const recent = Math.max(0, activeUntil - now);
    function remaining(kind: Kind) {
      const milestone = thresholds.find(([ms]) => times[kind] < ms);
      return milestone ? milestone[0] - times[kind] : Infinity;
    }
    const activity = remaining('active');
    const delay = Math.min(remaining('visible'), activity <= recent ? activity : Infinity,
      recent + remaining('passive'));
    if (Number.isFinite(delay)) timer = setTimeout(refresh, Math.ceil(delay));
  }
  function refresh() { update(); }
  function hide() { away = true; update(); }
  function show() { away = false; update(); }
  function interact(event: Event) {
    // Do not inspect any key, coordinates, form values or event target.
    if (event.isTrusted && activeUntil - performance.now() < RECENT_MS - 250) update(screen, true);
  }

  const win = doc.defaultView;
  const inputs = ['keydown', 'pointerdown', 'wheel', 'touchstart'];
  for (const type of inputs) doc.addEventListener(type, interact, { capture: true, passive: true });
  doc.addEventListener('visibilitychange', refresh);
  win?.addEventListener('pagehide', hide);
  win?.addEventListener('pageshow', show);
  return {
    view(next: Screen) {
      if (screens.includes(next) && screen !== next) update(next);
    },
    stop() {
      accrue(performance.now());
      for (const type of inputs) doc.removeEventListener(type, interact, true);
      doc.removeEventListener('visibilitychange', refresh);
      win?.removeEventListener('pagehide', hide);
      win?.removeEventListener('pageshow', show);
    },
  };
}

export function observeContentPage(doc: Document) {
  const screen = page(doc.location.pathname);
  if (screen !== 'dashboard' && doc.defaultView && !skipUsage(doc.defaultView)) observeScreens(doc).view(screen);
}
