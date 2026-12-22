// A connection check needs a current arrival reading and a current departure reading at one hub.
// These rules name the boards behind a reading that is too old to score, and combine a leg with a
// newer reading of the same boards. The requests live in src/app/views/myflight/refresh-connection.ts.
import { gateObservation, staleConnectionGates } from './connection-pairing.js';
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

function sameLeg(a, b) {
  const dep = (td) => Date.parse(td.departure?.gate?.scheduled ?? '');
  return Boolean(a?.origin?.iata) && a.origin.iata === b?.origin?.iata && a.flight === b.flight &&
    (a.destination?.iata === b.destination?.iata || Boolean(a.diverted || b.diverted)) &&
    Math.abs(dep(a) - dep(b)) <= SAME_LEG_MS;
}

/**
 * Whether `a` holds a later board reading than `b`. A hub-to-hub leg has a clock per gate, and one
 * goes BACK when a new board reports a delay the other hub's old board has not heard of. So the
 * latest clock decides, and the earlier one only breaks a tie.
 */
function newerReading(a, b) {
  const clocks = (td) => ['arrival', 'departure'].map((end) => gateObservation(td, end) || 0).sort((x, y) => y - x);
  const [a1, a2] = clocks(a);
  const [b1, b2] = clocks(b);
  return a1 > b1 || (a1 === b1 && a2 > b2);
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
