import { currentConnectionDeparture } from '@/lib/connection-watch.js';
import { HUB_ORDER } from '@/lib/hub-health.js';
import { FLIGHT_IDENT_RE } from '@/lib/flight-page.js';
import type { PushConnection, PushLeg } from '../data/api';
import type { WatchedFlight } from '../data/types';

type Watch = WatchedFlight & { connectionDep?: number };

/** Never send arbitrary fields from browser storage, or attach consent to tomorrow’s flight. */
export function checkedTrip(raw: string | null, list: Watch[]): PushConnection | null {
  if (!raw || raw === 'off') return null;
  try {
    const pair = JSON.parse(raw);
    const leg = ({ flight, route, dep }: PushLeg) => {
      if (!FLIGHT_IDENT_RE.test(flight) || !/^[A-Z]{3}→[A-Z]{3}$/.test(route) ||
          !Number.isSafeInteger(dep) || !currentConnectionDeparture(dep)) return null;
      return list.some((watch) => watch.flight === flight && watch.route === route && watch.connectionDep === dep)
        ? { flight, route, dep } : null;
    };
    const inbound = leg(pair.inbound);
    const outbound = leg(pair.outbound);
    if (!inbound || !outbound || inbound.flight === outbound.flight || inbound.dep >= outbound.dep ||
        !HUB_ORDER.includes(inbound.route.slice(-3)) || inbound.route.slice(-3) !== outbound.route.slice(0, 3)) return null;
    return { inbound, outbound };
  } catch {
    return null;
  }
}

/** Pair first so both fit within the server's ten-flight limit. No other watch sends dates or routes. */
export function tripWatches(list: WatchedFlight[], pair: PushConnection | null) {
  const first = pair ? [pair.inbound.flight, pair.outbound.flight] : [];
  return [...first, ...list.map((w) => w.flight).filter((flight) => !first.includes(flight))]
    .map((flight) => ({ flight }));
}
