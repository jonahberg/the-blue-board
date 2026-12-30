// A flight page can poll a stored snapshot forever without ever asking for a
// newer board. Let an active reader make the same bounded request as Schedule.
// No request from the preview renderer, automatic page loads or flight APIs.
import { getStartOfHubDay, HUB_TZ } from './hubTz.js';
import { lookupHeaders } from './lookup-traffic.js';

export type ViewedLeg = {
  from: string; to: string; dep: number; arr: number; observed: number; state: string;
};
const HOUR = 3_600_000;
const INTERVAL = 5 * 60_000;
const asked = new Map<string, number>();

export function oldBoard(leg: ViewedLeg, now: number) {
  if (!['scheduled', 'delayed', 'boarding', 'overdue'].includes(leg.state) ||
      !(leg.observed > 0 && now - leg.observed > HOUR) ||
      !(leg.dep >= now - 2 * HOUR && leg.dep <= now + 3 * HOUR)) return null;
  const outbound = Object.hasOwn(HUB_TZ, leg.from);
  const hub = outbound ? leg.from : leg.to;
  const at = outbound ? leg.dep : leg.arr;
  if (!Object.hasOwn(HUB_TZ, hub) || !Number.isFinite(at) ||
      getStartOfHubDay(hub, 0, new Date(at)) !== getStartOfHubDay(hub, 0, new Date(now))) return null;
  return { hub, dir: outbound ? 'departures' : 'arrivals', timestamp: Math.floor(now / INTERVAL) * INTERVAL / 1000 };
}

export function requestViewedBoard(legs: ViewedLeg[], interacted = false) {
  if (document.hidden || navigator.webdriver || !(interacted || navigator.userActivation?.hasBeenActive)) return;
  const now = Date.now();
  for (const leg of legs) {
    const board = oldBoard(leg, now);
    if (!board) continue;
    const key = board.hub + board.dir;
    if (now - (asked.get(key) ?? 0) < INTERVAL) continue;
    asked.set(key, now);
    const params = new URLSearchParams({
      ...board, timestamp: String(board.timestamp), officialFallback: '0', scraperFallback: '0',
    });
    // The response can still be the old copy. Leave reconciliation to the
    // normal flight poll. Never replace its data with an airport-wide reply.
    void fetch('/api/schedule?' + params, {
      headers: { ...lookupHeaders(navigator), 'X-Board-Context': 'active' },
      signal: AbortSignal.timeout(30_000),
    }).then(res => res.body?.cancel()).catch(() => {});
    break;
  }
}

// A first interaction may happen before or after the initial flight response.
export function onFlightInteraction(check: () => void) {
  const events = ['click', 'keydown', 'wheel', 'touchstart'];
  const stop = () => events.forEach(name => document.removeEventListener(name, action));
  function action(event: Event) {
    if (!event.isTrusted || document.hidden) return;
    stop();
    check();
  }
  events.forEach(name => document.addEventListener(name, action, { passive: true }));
  return stop;
}
