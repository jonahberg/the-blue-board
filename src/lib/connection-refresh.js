// A connection check needs a current arrival reading and a current departure reading at one hub.
// These rules name the boards behind a reading that is too old to score, and combine a leg with a
// newer reading of the same boards. The requests live in src/app/views/myflight/refresh-connection.ts.
import { staleConnectionGates } from './connection-pairing.js';
import { getStartOfHubDay, HUB_TZ } from './hubTz.js';
import { phaseOfStatusText } from './watch-rules.js';

const SAME_LEG_MS = 2 * 3600_000;
const DAY_MS = 86_400_000;
const ASK_WINDOW_MS = 5 * 60_000;

/**
 * The boards a connection's out-of-date gates come from. Only hubs have boards, and nobody is
 * waiting on a leg more than a day away.
 */
export function staleGateBoards(conn, nowMs) {
  if (!Object.hasOwn(HUB_TZ, conn?.hub)) return [];
  return staleConnectionGates(conn, nowMs).flatMap((end) => {
    const td = end === 'arrival' ? conn.inbound.td : conn.outbound.td;
    const atMs = Date.parse(td[end]?.gate?.scheduled ?? '');
    if (!(Math.abs(atMs - nowMs) <= DAY_MS)) return [];
    // Ask with the current time (to five minutes) when it falls on that board's day: the network
    // cache keys on it, and an hour-old copy there would answer without the server ever seeing the
    // request. People asking together still share one.
    const day = getStartOfHubDay(conn.hub, 0, new Date(atMs));
    const today = getStartOfHubDay(conn.hub, 0, new Date(nowMs)) === day;
    return [{ end, hub: conn.hub, dir: end === 'arrival' ? 'arrivals' : 'departures', day,
      timestamp: today ? Math.floor(nowMs / ASK_WINDOW_MS) * ASK_WINDOW_MS / 1000 : Math.floor(atMs / 1000) }];
  });
}

// No usable gate reading at all is different from a stale board. Only try
// the stored schedule when the original response pins this departure.
export function needsGateRepair(td, end) {
  const gate = td?.[end]?.gate;
  return Boolean(td?.success && !td.cancelled && !td.diverted && td.flight &&
    td.origin?.iata && td.destination?.iata &&
    Number.isFinite(Date.parse(td.departure?.gate?.scheduled)) &&
    !Number.isFinite(Date.parse(gate?.actual || gate?.estimated || gate?.scheduled)));
}

function sameLeg(a, b) {
  const dep = (td) => Date.parse(td.departure?.gate?.scheduled ?? '');
  return Boolean(a?.origin?.iata) && a.origin.iata === b?.origin?.iata && a.flight === b.flight &&
    (a.destination?.iata === b.destination?.iata || Boolean(a.diverted || b.diverted)) &&
    Math.abs(dep(a) - dep(b)) <= SAME_LEG_MS;
}

/**
 * Whether answer `a` was built from later boards than `b`. A stored board is only ever replaced by
 * a newer one, so the read times, newest first, put two answers in order. The gate clocks cannot:
 * they go BACK when a new board reports a delay or cancellation the other hub has not heard of.
 */
function newerReading(a, b) {
  const [ra, rb] = [a, b].map((td) => td.boardsReadAt ?? (Number.isFinite(td.boardUpdatedAt) ? [td.boardUpdatedAt] : []));
  for (let i = 0; i < Math.min(ra.length, rb.length); i += 1) {
    if (ra[i] !== rb[i]) return ra[i] > rb[i];
  }
  // A fresh answer can restore a missing gate time from a second board
  // without advancing the first board's clock. Never replace bad news.
  return !b.cancelled && !b.diverted && ra.length > rb.length &&
    ra.every(Number.isFinite) && rb.every(Number.isFinite) &&
    needsGateRepair(b, 'arrival') && !needsGateRepair(a, 'arrival');
}

/**
 * `td`, or the other answer's gate times when those were read later for the same leg. Answers come
 * through caches, so a later answer can carry an older board. What only a flight tracker knows
 * (takeoff, landing, a diversion) is kept from either.
 */
export function withNewestBoard(td, other) {
  if (!td?.success || !other?.success || !sameLeg(td, other) || !newerReading(other, td)) return td;
  const phase = phaseOfStatusText(td.status);
  const flown = phase === 'landed' || phase === 'diverted' ||
    (phase === 'departed' && phaseOfStatusText(other.status) !== 'landed');
  const actual = (end, event) => ({
    ...other[end], [event]: { ...other[end]?.[event], actual: other[end]?.[event]?.actual || td[end]?.[event]?.actual || '' },
  });
  return {
    ...other,
    departure: actual('departure', 'takeoff'),
    arrival: actual('arrival', 'landing'),
    destination: td.diverted ? td.destination : other.destination,
    diverted: Boolean(td.diverted || other.diverted),
    status: flown && !other.cancelled ? td.status : other.status,
    // The aircraft that flew is known. Before that, the newer board may have swapped it.
    registration: (flown && td.registration) || other.registration || td.registration,
    aircraft: other.aircraft || td.aircraft,
  };
}
