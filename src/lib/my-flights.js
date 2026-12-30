// ═══ MY FLIGHTS — CARD MODEL, DOM-FREE ═══
// Everything the My Flights card decides before it decides how to look: which status
// chip, what the countdown says on this tick, which route the card is about, what the
// gate cells read, and what a quick-add box should do with what was typed.
//
// Extracted from src/dashboard/main.js (:5560-5822 buildMyFlightCard, :5823-5856
// updateMyFlightsCountdowns, :5363 MY_FLIGHTS_FAIL_TERMINAL, :6706-6741 quick-add +
// placeholder rotator). The classification of the flight itself stays in
// ./flight-status-resolve.js; this module is what the card does with that answer.

import { GATE_READING_MAX_AGE_MS, gateObservation } from './connection-pairing.js';
import { AIRPORT_COORDS } from './airports.js';
import { haversineNm } from './geo.js';
import { liveFlightIsLeg } from './flight-leg.js';
import { useArrivalDelay, isPlausibleDelta } from './schedule-plausibility.js';
import { isOnGround } from './flight-phase.js';
import { getUnitedTerminal } from './hub-terminals.js';

/**
 * Consecutive /api/flight-times misses after which a card stops saying "LOADING…"
 * and admits it cannot get the status (F008). The poll keeps retrying underneath,
 * so a recovered feed clears the state on its own.
 */
export const MY_FLIGHTS_FAIL_TERMINAL = 2;

/** The quick-add box's rotating hints — 4 s apart, paused while it has focus. */
export const MY_FLIGHTS_PLACEHOLDERS = [
  'Add a flight (e.g. UA 1234)',
  'Try a tail number (N37502)',
];

/**
 * "2h 14m" / "37m" / "0m" — the coarse countdown the card shows.
 * @param {number} ms
 * @returns {string}
 */
export function formatCountdown(ms) {
  if (ms <= 0) return '0m';
  if (ms < 60000) return '<1m';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/**
 * The status chip for a resolved flight state.
 *
 * `tone` is a NAME, never a colour: the rendering layer owns the palette, and every
 * tone here is paired with the word beside it so the state never rides on colour alone.
 *
 * @param {string} status  as `resolveFlightStatus()` returns it.
 * @returns {{text: string, tone: string}}
 */
export function myFlightStatusChip(status) {
  switch (status) {
    case 'cancelled': return { text: 'CANCELLED', tone: 'cancelled' };
    case 'diverted': return { text: 'DIVERTED', tone: 'diverted' };
    case 'landed': return { text: 'LANDED', tone: 'landed' };
    case 'en-route': return { text: 'EN ROUTE', tone: 'enroute' };
    case 'departed': return { text: 'DEPARTED', tone: 'departed' };
    case 'delayed': return { text: 'DELAYED', tone: 'delayed' };
    default: return { text: 'SCHEDULED', tone: 'scheduled' };
  }
}

/**
 * The chip shown while there is no usable flight-times payload.
 *
 * @param {number} failures  consecutive misses for this flight.
 * @returns {{text: string, tone: string, terminal: boolean}}
 */
export function myFlightPendingChip(failures) {
  const terminal = (failures || 0) >= MY_FLIGHTS_FAIL_TERMINAL;
  return terminal
    ? { text: 'STATUS UNAVAILABLE', tone: 'unavailable', terminal: true }
    : { text: 'LOADING...', tone: 'unavailable', terminal: false };
}

/**
 * The mark a card's risk badge carries when the FAA status could not be read for its score.
 *
 * With the FAA answer stale, or its first fetch failed, the risk model is given no FAA programs at
 * all, so an ORD→EWR flight under an EWR ground stop scored 4/100 and the badge read a plain LOW
 * (Dec 12 2026). The score itself is left alone (the prediction log grades it); the badge says what
 * it could not see. Only once the status has actually failed to load or gone stale
 * (`faaUnknownSince`, faa-freshness.js), never while the first answer is still on its way.
 *
 * The mark ("NO FAA DATA") rides inside the badge's control, under the badge on a phone, so the
 * card's header is no taller for it; a screen reader hears it in plain words (`srText`). Its hover
 * text is the AI explanation's own sentence for the same state.
 *
 * @param {number|null|undefined} faaUnknownSince  the weather store's: set while the FAA picture is
 *   unknown (a failed first fetch, or a stale answer), null otherwise.
 * @returns {{text: string, srText: string, description: string}|null}
 */
export function myFlightRiskFaaMark(faaUnknownSince) {
  if (!Number.isFinite(faaUnknownSince)) return null;
  return {
    text: 'NO FAA DATA',
    srText: 'No FAA data: the site could not read the FAA status, so this score does not count ground stops or delay programs.',
    description:
      'The site could not read the FAA status feed just now, so nothing is known about ground stops or delay programs, and this score does not count them.',
  };
}

/**
 * What the countdown line reads at `now`.
 *
 * Boarding is not in the feed. Count to the gate departure only. Airborne
 * ones count to arrival. Cancelled and diverted flights get no clock at all — a
 * countdown to a departure that will not happen is worse than silence.
 *
 * @param {{status?: string, depISO?: string, arrISO?: string, now?: number}} input
 * @returns {{text: string, tone: string}} `tone` is '' | 'departed' | 'landed'.
 */
export function myFlightCountdown(input) {
  const { status = '', depISO = '', arrISO = '', now = Date.now() } = input || {};

  if (status === 'cancelled' || status === 'diverted') return { text: '', tone: 'landed' };
  if (status === 'landed') return { text: 'Landed', tone: 'landed' };

  if (status === 'en-route' || status === 'departed') {
    if (!arrISO) return { text: '', tone: 'departed' };
    const diff = new Date(arrISO).getTime() - now;
    if (!Number.isFinite(diff)) return { text: '', tone: 'departed' };
    return { text: diff > 0 ? `${formatCountdown(diff)} to arrival` : 'Arriving', tone: 'departed' };
  }

  if (!depISO) return { text: '', tone: '' };
  const diff = new Date(depISO).getTime() - now;
  if (!Number.isFinite(diff)) return { text: '', tone: '' };

  return { text: diff > 0 ? `${formatCountdown(diff)} to departure` : 'Departure unconfirmed', tone: '' };
}

/**
 * The two gate-time strings the countdown ticks against.
 *
 * Gate times, never runway times: the delay-at-runway incident (v1.7.7) came from
 * measuring the wrong pair. Arrival falls back to the landing triple only because an
 * arrival gate time is frequently absent while the landing estimate is not.
 *
 * @param {Object|null|undefined} td  an /api/flight-times payload.
 * @returns {{depISO: string, arrISO: string}}
 */
export function myFlightTimes(td) {
  return {
    depISO: td?.departure?.gate?.estimated || td?.departure?.gate?.scheduled || '',
    arrISO:
      td?.arrival?.gate?.estimated ||
      td?.arrival?.gate?.scheduled ||
      td?.arrival?.landing?.estimated ||
      td?.arrival?.landing?.scheduled ||
      '',
  };
}

/**
 * Minutes added to the in-air time for the approach, landing roll and taxi to the gate.
 * Straight-line distance ÷ current groundspeed is the airborne part only; the gate time
 * the card counts to is later than that. (delay-risk.js's inbound model uses +15 for a
 * turnaround estimate; a passenger countdown wants the tighter figure.)
 */
export const LIVE_ETA_ALLOWANCE_MIN = 10;

/** An ADB/provider arrival estimate further than this from the live ETA is ignored. */
export const LIVE_ETA_CONTRADICTION_MIN = 30;

/** A real (not projected) position this recent counts as a new reading of the arrival time. */
const LIVE_POSITION_MAX_AGE_MS = 5 * 60000;

/** When the live position behind an arrival estimate was seen, or 0 if it cannot date one. */
function livePositionAt(liveFlight, nowMs) {
  const at = Number(liveFlight?.positionAt);
  if (!(at > 0) || liveFlight.positionEstimated) return 0;
  const age = nowMs - at;
  return age <= LIVE_POSITION_MAX_AGE_MS && age >= -LIVE_POSITION_MAX_AGE_MS ? Math.min(at, nowMs) : 0;
}

/**
 * The gate clocks once the arrival time comes from the live position: the arrival was read when
 * the aircraft was seen, and the departure keeps the board's clock. The boards refresh every few
 * hours, so without this an airborne inbound with a current ETA read as "out of date" (Dec 2026).
 */
function liveGateClocks(td, seenAt) {
  if (!seenAt || td.boardUpdatedAt === undefined) return {};
  return { gateUpdatedAt: { departure: gateObservation(td, 'departure'), arrival: seenAt } };
}

/** Below this groundspeed a "live" position is a taxi or a stale fix, not a flight. */
const LIVE_ETA_MIN_KT = 80;

/**
 * Climb-out guard (QA Oct 28 2026): UA1021 EWR→PTY, a ~5 h flight, read "12h 4m to arrival"
 * just after takeoff, then 8h 29m, 7h 2m, 6h 52m, and only 4h 41m at cruise — remaining
 * distance ÷ a climbing aircraft's groundspeed. And past `LIVE_ETA_CONTRADICTION_MIN` that
 * guess overrode the provider's estimate, in the countdown and the connection checker alike.
 * Far from the destination, an aircraft still below cruise or still climbing has a groundspeed
 * that says nothing about the rest of the flight, so there is no live ETA yet and the
 * provider's estimate stands. Near the destination (descent, approach) the live ETA is the
 * point, so the guard only applies beyond `LIVE_ETA_CLIMB_GUARD_NM`.
 */
export const LIVE_ETA_CLIMB_GUARD_NM = 150;
/** ~FL200, in metres (the live feed's unit — src/lib/feed-health.js). */
const LIVE_ETA_CRUISE_MIN_ALT_M = 6000;
/** ~500 ft/min, in metres per second. */
const LIVE_ETA_CLIMBING_VR_MS = 2.5;

/**
 * The gate-arrival time the live feed implies: remaining great-circle distance to the
 * destination ÷ current groundspeed, plus `LIVE_ETA_ALLOWANCE_MIN`.
 *
 * `Flight.spd` is metres/second (src/lib/feed-health.js converts FR24's knots on parse).
 * Returns null whenever the answer would be a guess: on the ground, at taxi speed, still
 * climbing out far from the destination, or with no coordinates for the destination.
 *
 * @param {Object|null|undefined} liveFlight  a live-feed row.
 * @param {string} destIata
 * @param {number} [nowMs]
 * @returns {{etaISO: string, remainingNm: number, groundspeedKt: number}|null}
 */
export function liveArrivalEstimate(liveFlight, destIata, nowMs = Date.now()) {
  if (!liveFlight || liveFlight.onGround) return null;
  const dest = AIRPORT_COORDS[String(destIata || '').toUpperCase()];
  if (!dest) return null;
  const groundspeedKt = (Number(liveFlight.spd) || 0) * 1.944;
  if (!(groundspeedKt >= LIVE_ETA_MIN_KT)) return null;
  const { lat, lon } = liveFlight;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const remainingNm = haversineNm(lat, lon, dest.lat, dest.lon);
  if (remainingNm > LIVE_ETA_CLIMB_GUARD_NM) {
    // Only telemetry that IS present can show a climb-out: a caller without altitude (a
    // server-side sighting carries none) keeps the plain estimate it always had.
    const alt = liveFlight.alt == null ? NaN : Number(liveFlight.alt);
    const vr = liveFlight.vr == null ? NaN : Number(liveFlight.vr);
    if (Number.isFinite(alt) && alt < LIVE_ETA_CRUISE_MIN_ALT_M) return null;
    if (Number.isFinite(vr) && vr > LIVE_ETA_CLIMBING_VR_MS) return null;
  }
  const minutes = (remainingNm / groundspeedKt) * 60 + LIVE_ETA_ALLOWANCE_MIN;
  return { etaISO: new Date(nowMs + minutes * 60000).toISOString(), remainingNm, groundspeedKt };
}

/**
 * While the flight is airborne, live data wins (owner decision, live audit Sep 28 2026 D1).
 *
 * Returns a NEW payload whose `arrival.gate.estimated` is the live ETA — labelled
 * `arrival.etaSource = 'live'` — when the provider's estimate (or, lacking one, the
 * schedule) is more than `LIVE_ETA_CONTRADICTION_MIN` away from it. Within that margin the
 * provider's gate estimate stands: it knows the gate, we only know the sky. That holds only while
 * its reading is current (`GATE_READING_MAX_AGE_MS`); after that a recent position replaces it. The input is
 * never mutated (it is the flight-times cache entry), and anything that is not an
 * airborne, un-landed leg comes back as the same object.
 *
 * Both the countdown (`myFlightTimes`) and the connection checker
 * (`computeConnectionRisk`) read `arrival.gate.estimated`, so reconciling here fixes both.
 *
 * @template T
 * @param {T} td  an /api/flight-times payload (or null).
 * @param {Object|null|undefined} liveFlight  the feed row `findLiveFlight()` returned.
 * @param {number} [nowMs]
 * @returns {T}
 */
export function reconcileLiveArrival(td, liveFlight, nowMs = Date.now()) {
  /** @type {any} */
  const t = td;
  if (!t || t.success === false || t.cancelled) return td;
  return /** @type {T} */ (reconcileImpl(t, liveFlight, nowMs));
}

/**
 * Is this live-feed row the leg the payload describes? A through flight number flies two legs
 * (UA1872 MCO→IAH→MSP); the feed row for the first must never drive the second's card (phone QA
 * Oct 4 2026: "IAH→MSP, 2h 9m, ETA from live position" while the aircraft cruised MCO→IAH). Codes
 * missing on either side never veto.
 *
 * @param {Object|null|undefined} liveFlight
 * @param {string} origin
 * @param {string} dest
 * @returns {boolean}
 */
export function liveFlightMatchesLeg(liveFlight, origin, dest) {
  return liveFlightIsLeg(liveFlight, { from: origin, to: dest }, 0, { lenient: true });
}

// The same number and route may be airborne today while the saved connection
// is tomorrow's. A dated leg needs both endpoints and a plausible departure.
// As on the schedule board, allow live evidence up to 15 minutes early.
export function liveFlightMatchesTimes(live, td, nowMs) {
  const gate = td.departure?.gate;
  const depMs = Date.parse(gate?.actual || td.departure?.takeoff?.actual || gate?.scheduled || gate?.estimated || '');
  const from = td.origin?.iata;
  const to = td.destination?.iata;
  if (!Number.isFinite(depMs)) return liveFlightMatchesLeg(live, from, to);
  return nowMs >= depMs - 15 * 60000 &&
    liveFlightIsLeg(live, { from, to, dep: depMs / 1000 }, nowMs / 1000);
}

/** On the ground within this distance of an airport = at that airport. */
const AT_AIRPORT_NM = 5;

/**
 * Is a live-feed aircraft on the ground at this airport? (The feed's ground flag or the
 * telemetry's, within 5 nm of the field.)
 *
 * @param {Object|null|undefined} liveFlight
 * @param {string} iata
 * @returns {boolean}
 */
export function onGroundAt(liveFlight, iata) {
  if (!liveFlight || !isOnGround(liveFlight)) return false;
  const apt = AIRPORT_COORDS[String(iata || '').toUpperCase()];
  if (!apt || !Number.isFinite(liveFlight.lat) || !Number.isFinite(liveFlight.lon)) return false;
  return haversineNm(liveFlight.lat, liveFlight.lon, apt.lat, apt.lon) <= AT_AIRPORT_NM;
}

/**
 * The live-feed row for this card's leg, or null — `findLiveFlight()` plus the route and day check.
 *
 * @param {Array<Object>} flights
 * @param {string} flightNumber
 * @param {Object|null|undefined} td
 * @param {number} [nowMs]
 * @returns {Object|null}
 */
export function liveFlightForLeg(flights, flightNumber, td, nowMs = Date.now()) {
  const live = findLiveFlight(flights, flightNumber);
  if (!live || !td || td.success === false) return live;
  return liveFlightMatchesTimes(live, td, nowMs) ? live : null;
}

/**
 * The origin to ask /api/flight-times for when the live aircraft is flying a DIFFERENT leg of this
 * flight number than the payload describes — its own origin — else ''. Only an airborne aircraft
 * counts: one on the ground could be anywhere in its day.
 *
 * @param {Object|null|undefined} td
 * @param {Object|null|undefined} liveFlight  findLiveFlight()'s row (not route-checked).
 * @returns {string}
 */
export function liveLegOrigin(td, liveFlight) {
  if (!td || td.success === false || !liveFlight || isOnGround(liveFlight)) return '';
  const lo = String(liveFlight.origin || '').toUpperCase();
  if (!lo) return '';
  return liveFlightMatchesLeg(liveFlight, td.origin?.iata, td.destination?.iata) ? '' : lo;
}

/** @param {any} td @param {any} liveFlight @param {number} nowMs */
function reconcileImpl(td, liveFlight, nowMs) {
  if (!td || td.success === false || td.cancelled) return td;
  if (td.arrival?.gate?.actual || td.arrival?.landing?.actual) return td;
  // Another leg of the same flight number says nothing about this one.
  if (liveFlight && !liveFlightMatchesTimes(liveFlight, td, nowMs)) return td;
  const dest = td.destination?.iata || liveFlight?.dest || '';
  const seenAt = livePositionAt(liveFlight, nowMs);
  // On the ground at the destination: it has landed, whatever a stale provider estimate says
  // (phone QA Oct 4 2026: "2h 21m to arrival" on UA2059 as it touched down at ORD).
  if (liveFlight && onGroundAt(liveFlight, dest) && (td.departure?.gate?.actual || td.departure?.takeoff?.actual || /depart|route|air/i.test(String(td.status || '')))) {
    const nowISO = new Date(nowMs).toISOString();
    return {
      ...td,
      ...liveGateClocks(td, seenAt),
      status: 'landed',
      arrival: {
        ...td.arrival,
        gate: { scheduled: '', actual: '', ...(td.arrival?.gate || {}), estimated: nowISO },
        etaSource: 'live-ground',
        providerEstimate: td.arrival?.gate?.estimated || '',
      },
    };
  }
  const live = liveArrivalEstimate(liveFlight, dest, nowMs);
  if (!live) return td;
  const current = td.arrival?.gate?.estimated || td.arrival?.gate?.scheduled || '';
  const currentMs = Date.parse(current);
  // An old board estimate is dated by the position instead. The position knows nothing of holding
  // or routing, so when the two roughly agree the later one stands: a trip must not look more
  // comfortable because its data aged.
  const boardReadAt = gateObservation(td, 'arrival');
  const outdated = seenAt > 0 && boardReadAt !== undefined && !(nowMs - boardReadAt <= GATE_READING_MAX_AGE_MS);
  const agrees = Number.isFinite(currentMs) && Math.abs(currentMs - Date.parse(live.etaISO)) <= LIVE_ETA_CONTRADICTION_MIN * 60000;
  if (agrees && !outdated) return td;
  const estimated = agrees && currentMs > Date.parse(live.etaISO) ? current : live.etaISO;
  return {
    ...td,
    ...liveGateClocks(td, seenAt),
    arrival: {
      ...td.arrival,
      gate: { scheduled: '', actual: '', ...(td.arrival?.gate || {}), estimated },
      etaSource: 'live',
      providerEstimate: td.arrival?.gate?.estimated || '',
    },
  };
}

/**
 * Which city pair this card is about.
 *
 * The stored watch entry wins (it is what the visitor watched), and the flight-times
 * payload fills the gaps left by a manual add or a deep link. `needsBackfill` says the
 * stored route should be rewritten now that both ends are known — the caller persists
 * it, because writing storage during a render is how you get an infinite loop.
 *
 * @param {string|null|undefined} watchedRoute  e.g. 'ORD→DEN'.
 * @param {Object|null|undefined} td
 * @returns {{origCode: string, destCode: string, route: string, needsBackfill: boolean}}
 */
export function resolveMyFlightRoute(watchedRoute, td) {
  const parts = String(watchedRoute || '').split(/[→\-]/);
  const origCode = (parts[0] || '').trim() || td?.origin?.iata || '';
  const destCode = (parts[1] || '').trim() || td?.destination?.iata || '';
  const route = origCode && destCode ? `${origCode}→${destCode}` : String(watchedRoute || '');
  const needsBackfill = Boolean(
    origCode && destCode && (!watchedRoute || String(watchedRoute).includes('?')),
  );
  return { origCode, destCode, route, needsBackfill };
}

/**
 * The Origin/Dest gate cells.
 *
 * `getUnitedTerminal()` fills a terminal the provider did not publish, which is most
 * of the time; an em dash is the honest answer when we have neither.
 *
 * @param {Object|null|undefined} td
 * @returns {{origin: string, destination: string}}
 */
export function myFlightGateLabels(td) {
  if (!td || td.success === false) return { origin: '—', destination: '—' };
  const oIata = td.origin?.iata || '';
  const dIata = td.destination?.iata || '';
  const oTerm = td.origin?.terminal || getUnitedTerminal(oIata, oIata, dIata);
  const dTerm = td.destination?.terminal || getUnitedTerminal(dIata, oIata, dIata);
  // 'T2' for a numbered terminal; a lettered one is spelled out — 'TG' read as a typo (F18).
  const term = (t) => (/^\d+$/.test(String(t)) ? `T${t}` : `Terminal ${t}`);
  const label = (t, gate) => {
    if (gate) return t ? `${term(t)} Gate ${gate}` : `Gate ${gate}`;
    return t ? term(t) : '—';
  };
  return {
    origin: label(oTerm, td.origin?.gate),
    destination: label(dTerm, td.destination?.gate),
  };
}

/** '3F/20J/48W/183Y' from the fleet row's seat map, or its config string. */
export function seatConfigString(aircraft) {
  if (!aircraft) return '';
  if (aircraft.seats) {
    return Object.entries(aircraft.seats)
      .map(([cls, count]) => `${count}${cls}`)
      .join('/');
  }
  return aircraft.c || '';
}

const TAIL_RE = /^N\d{1,5}[A-Z]{0,2}$/;

/**
 * What the quick-add box should do with what was typed.
 *
 * Two things the shipped box got wrong, both caught by its own placeholder:
 *  - it normalised everything to `UA<n>`, turning the tail number the rotating hint
 *    advertises ("Try a tail number (N37502)") into the nonsense flight `UAN37502`.
 *    A tail is routed to the aircraft dialog instead, so the hint tells the truth.
 *  - `UAL1234` passed its `startsWith('UA')` guard untouched and went to
 *    /api/flight-times as an ICAO callsign it cannot resolve. The ICAO spelling is
 *    folded to IATA here, the same way `?flight=` and the FR24 lookup already did.
 *
 * @param {string} raw
 * @returns {{kind: 'flight', flight: string}|{kind: 'tail', reg: string}|null}
 */
export function parseQuickAdd(raw) {
  const value = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!value) return null;
  if (TAIL_RE.test(value)) return { kind: 'tail', reg: value };
  const typed = /^UAL\d/.test(value) ? `UA${value.slice(3)}` : value.startsWith('UA') ? value : `UA${value}`;
  // A leading zero is the same flight (0929 is UA929) and a run of zeros is no flight, as the
  // alerts sign-up reads them (api/push-subscribe.ts).
  const flight = typed.replace(/^UA0+(?=\d)/, 'UA');
  if (flight === 'UA0') return null;
  return { kind: 'flight', flight };
}

/**
 * The live-feed row for a watched flight number, if it is airborne right now.
 *
 * Matches `flightIATA` first and the ICAO callsign second — the feed publishes one or
 * the other depending on the aircraft, and a watch entry only ever holds the IATA form.
 *
 * @param {Array<Object>} flights
 * @param {string} flightNumber
 * @returns {Object|null}
 */
export function findLiveFlight(flights, flightNumber) {
  if (!flightNumber) return null;
  const digits = flightNumber.replace(/\D/g, '');
  const callsign = `UAL${digits}`;
  return (
    (flights || []).find((f) => f.flightIATA === flightNumber || f.callsign === callsign) || null
  );
}

/**
 * "Where's My Plane?" — the same airframe, inbound to where we are leaving from.
 *
 * Only meaningful while OUR flight is still on the ground: once we are airborne the
 * question has answered itself, and the tail cannot be two places at once.
 *
 * @param {Array<Object>} flights  the live feed.
 * @param {string} reg  our registration, dashes already stripped.
 * @param {string} flightNumber  our flight, so the search never returns us.
 * @param {string} origCode  our departure airport.
 * @param {boolean} ownFlightAirborne
 * @returns {Object|null}
 */
export function findInboundAircraft(flights, reg, flightNumber, origCode, ownFlightAirborne) {
  if (!reg || ownFlightAirborne) return null;
  return (
    (flights || []).find(
      (f) =>
        f.reg &&
        f.reg.replace('-', '') === reg &&
        f.flightIATA !== flightNumber &&
        f.dest === origCode &&
        !f.onGround && !f.positionEstimated && (!f.positionAt || livePositionAt(f, Date.now())),
    ) || null
  );
}

/**
 * The delay-risk model's `inboundFlight` input: the aircraft this flight is waiting for,
 * with where it is and the conditions where it came from (audit F134 — the React port
 * stopped passing it, so the "inbound turnaround" signal never scored).
 *
 * Only while there is a schedule to measure the turn against and our own flight is not
 * already airborne — once it is, the "inbound" in the feed is a later leg.
 *
 * @param {{flights?: Array<Object>, reg?: string, flightNumber: string, origCode: string,
 *   ownFlightAirborne?: boolean, hasTimes?: boolean,
 *   weatherOpsByHub?: Record<string, {level?: unknown}>,
 *   faaIndex?: Record<string, {groundStop?: unknown, groundDelay?: unknown}>}} input
 * @returns {Object|null}
 */
export function buildInboundRiskContext(input) {
  const { flights, reg, flightNumber, origCode, ownFlightAirborne, hasTimes, weatherOpsByHub, faaIndex } =
    input || {};
  if (!hasTimes) return null;
  const inbound = findInboundAircraft(flights, reg, flightNumber, origCode, Boolean(ownFlightAirborne));
  if (!inbound) return null;
  const weather = weatherOpsByHub?.[inbound.origin];
  const faa = faaIndex?.[inbound.origin];
  return {
    origin: inbound.origin,
    lat: inbound.lat,
    lon: inbound.lon,
    spd: inbound.spd,
    alt: inbound.alt,
    vr: inbound.vr,
    acType: inbound.acType,
    originWeatherLevel: weather?.level || '',
    originFaaGroundStop: Boolean(faa?.groundStop),
    originFaaGroundDelay: Boolean(faa?.groundDelay),
  };
}

// A late arrival estimate can coexist with a departure still at its scheduled time.
export function watchTiming(td, now) {
  const dep = td?.departure?.gate || {};
  const arr = td?.arrival?.gate || {};
  const sd = Date.parse(dep.scheduled) / 1000;
  const ed = Date.parse(dep.estimated) / 1000;
  const sa = Date.parse(arr.scheduled) / 1000;
  const ea = Date.parse(arr.estimated) / 1000;
  const arrivalOnly = useArrivalDelay(sd, ed, sa, ea);
  const observed = gateObservation(td, 'departure');
  const stale = observed !== undefined && (!(observed > 0) || observed > now ||
    now - observed >= (sd > now / 1000 + 10800 ? 60 : 15) * 60000);
  let message = '';
  if (arrivalOnly) message = `Last arrival estimate was ${Math.round((ea - sa) / 60)} min late. No revised departure time yet.`;
  else if (ed >= sd + 900 && isPlausibleDelta(ed, sd, { estimate: true })) {
    message = `Last departure estimate was ${Math.round((ed - sd) / 60)} min late.`;
  }
  if (stale) {
    const age = observed > 0 && observed <= now ? formatCountdown(now - observed) : '';
    message += age ? ` Schedule updated ${age} ago. Check United for current times.` : ' Check United for current times.';
  }
  return { arrivalOnly, stale, message: message.trim() };
}
