// One explicitly selected connection per endpoint. Never infer intent from adjacent watches.
import { randomUUID } from 'node:crypto';
import { currentConnectionDeparture, matchesConnectionPin, PIN_TOLERANCE_SEC } from '../src/lib/connection-watch.js';
import { computeConnectionRisk, gateObservation, MAX_CONNECTION_MINUTES } from '../src/lib/connection-pairing.js';
import { HUB_ORDER } from '../src/lib/hub-health.js';
import { resolveLegState } from '../src/lib/watch-leg.js';
import { carryWatchState, watchQueryKey, type WatchEntry } from './_watch-diff.js';
import type { getSupabase } from './_supabase.js';

type Pin = { flight: string; dep: number; route: string };
type Pair = { inbound: Pin; outbound: Pin };

// Return false for an invalid request, null for no consent. Never accept a client-provided
// baseline, alert marker, or revision. Validate membership after the subscription cap.
export function selectedPair(raw: unknown, watches: WatchEntry[]): Pair | null | false {
  if (raw === undefined || (Array.isArray(raw) && !raw.length)) return null;
  if (!Array.isArray(raw) || raw.length !== 1) return false;
  const pin = (leg: any): Pin | null => {
    if (!leg || typeof leg.flight !== 'string' || typeof leg.route !== 'string' ||
        !/^[A-Z]{3}→[A-Z]{3}$/.test(leg.route) || !Number.isSafeInteger(leg.dep) ||
        !currentConnectionDeparture(leg.dep) ||
        !watches.some(w => w.flight === leg.flight && !w.date)) return null;
    return { flight: leg.flight, route: leg.route, dep: leg.dep };
  };
  const inbound = pin(raw[0]?.inbound);
  const outbound = pin(raw[0]?.outbound);
  if (!inbound || !outbound || inbound.flight === outbound.flight || inbound.dep >= outbound.dep ||
      inbound.route.slice(4) !== outbound.route.slice(0, 3) || !HUB_ORDER.includes(inbound.route.slice(4))) return false;
  return { inbound, outbound };
}

export function subscriptionWatches(list: WatchEntry[], prior: WatchEntry[], pair: Pair | null) {
  const carried = carryWatchState(list, prior);
  let samePair = true;
  const next: WatchEntry[] = carried.map((watch, i) => {
    const { connection, pin, revision, ...base } = watch;
    const leg = !watch.date && [pair?.inbound, pair?.outbound].find(p => p?.flight === watch.flight);
    if (!leg) return base;
    if (pin?.dep !== leg.dep || pin.route !== leg.route) samePair = false;
    // The stored leg follows a retime or a diversion, as matchesConnectionPin does. Resetting it
    // here would repeat an alert already sent, or lose a cancellation.
    const sameLeg = Math.abs(Date.parse(base.legDep || '') / 1000 - leg.dep) <= PIN_TOLERANCE_SEC &&
      base.legOrigin === leg.route.slice(0, 3);
    return { ...(sameLeg ? base : list[i]), pin: { dep: leg.dep, route: leg.route } };
  });
  if (pair) {
    const index = next.findIndex(w => w.pin && w.flight === pair.inbound.flight);
    const old = carried[index].connection;
    next[index].connection = samePair && old?.outbound === pair.outbound.flight
      ? old : { outbound: pair.outbound.flight };
  }
  if (!prior.length) next[0].revision = randomUUID();
  return next;
}

// The opaque revision on the first watch keeps JSONB (including routes) out of filter URLs.
// Guard legacy rows too: a cron that loaded one before opt-in mustn't overwrite the new pair.
export async function writeWatches(db: ReturnType<typeof getSupabase>, id: string, revision: string | undefined,
  patch: { watches: WatchEntry[]; failed_count?: number } | null) {
  const table = db.from('watch_subscriptions');
  const nextRevision = randomUUID();
  const watches = patch?.watches.map((w, i) => i === 0 ? { ...w, revision: nextRevision } : w);
  const query = (patch ? table.update({ ...patch, watches }) : table.delete()).eq('id', id);
  const key = 'watches->0->>revision';
  const { data, error } = await (revision ? query.eq(key, revision) : query.is(key, null)).select('id');
  return { data, error, nextRevision };
}

const MIN = 60_000;
const MAX_AGE = 15 * MIN;

/** Exact, recent gate observations only. The cron's two normal lookups are the only inputs. */
export function connectionCheck(watches: WatchEntry[], resolved: Map<string, any>, now: number) {
  const first = watches.find(w => w?.connection);
  if (!first?.pin || !first.connection || first.connection.claimed) return;
  const second = watches.find(w => w?.pin && w.flight === first.connection!.outbound);
  if (!second?.pin || first.retired || second.retired || first.terminalAt || second.terminalAt ||
      second.phase === 'departed') return;
  const a = resolved.get(watchQueryKey(first));
  const b = resolved.get(watchQueryKey(second));
  const arrivalAt = gateObservation(a, 'arrival');
  const departureAt = gateObservation(b, 'departure');
  for (const [w, td, asOf] of [[first, a, arrivalAt], [second, b, departureAt]] as const) {
    // This warning scores the saved gap, so it holds when the schedule itself has moved.
    if (td?.flight !== w.flight || Date.parse(td.departure?.gate?.scheduled) !== w.pin!.dep * 1000 || !matchesConnectionPin(td, w.flight, w.pin!.dep, w.pin!.route) ||
        !Number.isFinite(asOf) || asOf > now || now - asOf > MAX_AGE ||
        td.cancelled || td.diverted || td.arrival?.gate?.actual || td.arrival?.landing?.actual) return;
    const phase = resolveLegState(td, now)?.phase;
    if (phase !== 'scheduled' && !(w === first && phase === 'departed')) return;
  }
  const scheduled = Date.parse(a.arrival?.gate?.scheduled);
  const outbound = second.pin.dep * 1000;
  const arr = Date.parse(a.arrival?.gate?.estimated || a.arrival?.gate?.scheduled);
  const dep = Date.parse(b.departure?.gate?.estimated || b.departure?.gate?.scheduled);
  if (!(scheduled > first.pin.dep * 1000 && scheduled < outbound && outbound - scheduled < MAX_CONNECTION_MINUTES * MIN &&
      arr > now && dep > now + 5 * MIN && dep < now + 12 * 60 * MIN) ||
      b.departure?.gate?.actual || b.departure?.takeoff?.actual) return;
  const hub = a.destination.iata;
  const risk = computeConnectionRisk({
    hub, inbound: { w: first, td: a }, outbound: { w: second, td: b },
  }, now) as { connectionMin: number | null; risk: string };
  const gap = risk.connectionMin;
  if (gap === null) return;
  // Use the verified itinerary. Waiting for two consecutive fresh pairs can
  // miss the only usable update before boarding at a lightly queried hub.
  const baseline = Math.round((outbound - scheduled) / MIN);
  const alert = gap <= baseline - 10 && !!a.arrival?.gate?.estimated &&
    (risk.risk === 'HIGH' || risk.risk === 'MISSED');
  return {
    first, alert,
    expires: Math.min(dep, arr, Math.min(arrivalAt, departureAt) + MAX_AGE),
    message: {
      title: hub + ' connection at risk',
      body: first.flight + ' → ' + second.flight + ': ' + (gap > 0 ? gap + ' min between flights.' : 'No gap left in current times.') + ' Check United and review options.',
      tag: 'connection-' + first.pin.dep, url: '/#myflight',
    },
  };
}
