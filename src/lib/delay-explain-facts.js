// ═══ DELAY EXPLANATION: THE FACT SHEET ═══
// What the AI delay explanation is told about one flight.
//
// Two halves, one file, so they cannot drift:
//
//   buildDelayExplainFacts()   runs in the browser. It gathers VALUES (times, the risk score's
//                              parts, FAA programs, weather readings, hub figures) into a small
//                              JSON object. No sentences.
//   renderDelayExplainSheet()  runs in api/delay-explain.ts. It checks every value and writes
//                              the plain-English sheet the model reads.
//
// Why values and not text (Dec 2 2026): the old request carried ready-made strings, and the
// arithmetic was left to the model. A program the FAA listed as "avg 43 min, max 9 h 47 min,
// low ceilings, until 04:59Z" reached the model as "(up to 587m)", and it told readers to expect
// "up to about 10 hours". Here the code does the arithmetic (hours and minutes, local clock
// times, time until departure, where the flight sits against a program's end) and states what
// each FAA action means for THIS flight, so the model is left with judgment and wording.
//
// The endpoint is public. Nothing here trusts the browser: codes are matched, numbers are
// clamped, the few free-text values are cut short and reduced to a plain character set.

import { cityFor } from './airports.js';
import { programWindowRelation } from './faa-program-window.js';
import { withoutRoutineClosures } from './ops-health.js';
import { airportTz } from './time-format.js';

export const DELAY_EXPLAIN_FACTS_VERSION = 1;

// ── shared helpers ──────────────────────────────────────────────────────────────────────────

/** Epoch SECONDS from epoch seconds, epoch ms, an ISO string or a Date; null when unreadable. */
export function toEpochSec(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? Math.round(value.getTime() / 1000) : null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value > 1e11 ? Math.round(value / 1000) : Math.round(value);
  }
  if (typeof value === 'string') {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return toEpochSec(numeric);
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? Math.round(parsed / 1000) : null;
  }
  return null;
}

/** "43 min", "1 h 25 min", "9 h 47 min", "2 h". */
export function formatDuration(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

// ── the browser half ────────────────────────────────────────────────────────────────────────

/** The delay the risk score counted, by the same rule as `riskTimesForRow` (delay-risk.js). */
export function postedDelay(times) {
  const sd = toEpochSec(times?.schedDep);
  const sa = toEpochSec(times?.schedArr);
  const ed = toEpochSec(times?.estDep);
  const ea = toEpochSec(times?.estArr);
  if (sd && ed) return { minutes: Math.round((ed - sd) / 60), basis: 'departure' };
  if (sa && ea) return { minutes: Math.round((ea - sa) / 60), basis: 'arrival' };
  return null;
}

/** Show a known estimate ahead of the predictive score, using the fact sheet's threshold. */
export function delayHeading(facts, status) {
  if (flightHasGone(status) || facts?.otherLeg) return '';
  const delay = postedDelay(facts?.times);
  if (!delay || delay.minutes < 15) return '';
  const phase = delay.basis === 'arrival' ? 'arrival' : 'departure';
  return `Last ${phase} estimate · ${formatDuration(delay.minutes)} late`;
}

// An arrival slip cannot tell us how many minutes late the flight will leave.
// Explain this case directly so generated prose cannot convert one into the other.
export function arrivalOnlyExplanation(facts, status, nowMs = Date.now()) {
  if (flightHasGone(status) || facts?.otherLeg) return '';
  const delay = postedDelay(facts?.times);
  if (delay?.basis !== 'arrival' || delay.minutes < 15) return '';
  const at = facts.destination && localTime(toEpochSec(facts.times.estArr), facts.destination, Math.floor(nowMs / 1000));
  const arrival = at ? `The last arrival estimate was ${at}.` : 'Only the arrival estimate has changed.';
  return `${arrival} No revised departure time has been reported. Check United for boarding and gate updates.`;
}

function faaPrograms(faa) {
  const list = Array.isArray(faa?.programs) && faa.programs.length ? faa.programs : Array.isArray(faa?.delays) ? faa.delays : [];
  return list.slice(0, 4).map((p) => ({
    type: String(p?.type || ''),
    reason: String(p?.reason || ''),
    avg: num(p?.avgDelay),
    min: num(p?.minDelay),
    max: num(p?.maxDelay),
    end: toEpochSec(p?.endTime),
    trend: String(p?.trend || ''),
    ext: String(p?.probabilityOfExtension || ''),
  }));
}

function faaFacts(raw) {
  if (!raw || typeof raw !== 'object') return null;
  // A routine closure notice (closed to general aviation, a nightly window, one runway) is screened out
  // as the risk score screens it (ops-health.js withoutRoutineClosures, Dec 2 2026), so the explanation
  // never calls an airport closed that the score did not count as closed.
  const faa = withoutRoutineClosures(raw);
  return {
    programs: faaPrograms(faa),
    closed: Boolean(faa.closure),
    deicing: Boolean(faa.deicing),
  };
}

function weatherFacts(weather) {
  if (!weather || typeof weather !== 'object' || !weather.level) return null;
  return {
    level: String(weather.level),
    cat: String(weather.fltCat || ''),
    reasons: (Array.isArray(weather.reasons) ? weather.reasons : []).slice(0, 6).map(String),
  };
}

function opsFacts(rates, otp) {
  const otpNum = num(otp);
  if (!rates && otpNum === null) return null;
  return {
    otp: otpNum,
    cancelled: num(rates?.cancellations),
    total: num(rates?.total),
    cancelRate: num(rates?.cancellationRate),
    delayed60Rate: num(rates?.delayed60Rate),
  };
}

// "AFTER 0100\t-SAN GROUND STOP/DELAY PROGRAM POSSIBLE" → {airport, rel, hhmm, kind}
function plannedFacts(plannedTmis, codes) {
  if (!Array.isArray(plannedTmis)) return [];
  const out = [];
  for (const tmi of plannedTmis) {
    if (tmi?.type !== 'terminal' || !Array.isArray(tmi.affectedAirports)) continue;
    const event = String(tmi.event || '').toUpperCase();
    const stop = event.includes('GROUND STOP') || /\bGS\b/.test(event);
    const program = event.includes('DELAY PROGRAM') || event.includes('GROUND DELAY') || /\bGDP\b/.test(event);
    if (!stop && !program) continue;
    const when = /\b(AFTER|UNTIL)\s+(\d{4})\b/.exec(event);
    for (const airport of tmi.affectedAirports) {
      if (!codes.includes(airport)) continue;
      out.push({
        airport,
        kind: stop && program ? 'stop_or_program' : stop ? 'stop' : 'program',
        rel: when ? when[1].toLowerCase() : '',
        hhmm: when ? when[2] : '',
      });
    }
  }
  return out.slice(0, 4);
}

/**
 * The values behind one explanation. Everything is optional except the two airports; a value the
 * caller does not have is left out, and the sheet then says nothing about it.
 *
 * @param {Object} input
 * @param {string} input.originCode
 * @param {string} input.destCode
 * @param {{schedDep?: any, schedArr?: any, estDep?: any, estArr?: any}} [input.times]
 * @param {{label?: string, score?: number, components?: Array<{id: string, points: number, factor?: string}>}} [input.risk]
 * @param {boolean} [input.liveApplies]  false for a later-day flight (delay-risk.js liveConditionsApply):
 *   today's FAA, weather, hub figures and inbound aircraft are then left out, as the score leaves them out.
 * @param {boolean} [input.faaAvailable]  true when the FAA feed loaded (so "nothing listed" is a fact).
 * @param {Object} [input.originFaa]  the `/api/faa` entry for the origin.
 * @param {Object} [input.destinationFaa]
 * @param {Array} [input.plannedTmis]  `/api/nas` planned list.
 * @param {Object} [input.originWeather]  an ops-impact reading (weather-cards.js weatherOpsEntry).
 * @param {Object} [input.destinationWeather]
 * @param {Object} [input.originOps]  `iropsHubRates()[origin]`.
 * @param {Object} [input.destinationOps]
 * @param {number|string} [input.originOtp]
 * @param {number|string} [input.destinationOtp]
 * @param {{flight?: string, from?: string, airborne?: boolean}} [input.inbound]  My Flights only.
 * @param {{origin?: string, destination?: string}} [input.otherLeg]  My Flights only: the leg the
 *   flight-times payload describes, when it is not the card's.
 * @param {{isOutbound?: boolean, connFlight?: string, hub?: string, dest?: string, minutes?: number, risk?: string}} [input.connection]
 * @returns {Object}
 */
export function buildDelayExplainFacts(input) {
  const origin = String(input?.originCode || '').toUpperCase();
  const destination = String(input?.destCode || '').toUpperCase();
  const live = input?.liveApplies !== false;
  const times = {
    schedDep: toEpochSec(input?.times?.schedDep),
    schedArr: toEpochSec(input?.times?.schedArr),
    estDep: toEpochSec(input?.times?.estDep),
    estArr: toEpochSec(input?.times?.estArr),
  };
  const facts = {
    v: DELAY_EXPLAIN_FACTS_VERSION,
    origin,
    destination,
    times,
    live,
    risk: {
      label: String(input?.risk?.label || ''),
      score: num(input?.risk?.score),
      parts: (Array.isArray(input?.risk?.components) ? input.risk.components : [])
        .filter((c) => c && Number(c.points) > 0)
        .slice()
        .sort((a, b) => Number(b.points) - Number(a.points))
        .slice(0, 10)
        .map((c) => ({ id: String(c.id || ''), points: Math.round(Number(c.points)), text: String(c.factor || '') })),
    },
  };
  if (live) {
    facts.faa = {
      available: Boolean(input?.faaAvailable),
      origin: faaFacts(input?.originFaa),
      destination: faaFacts(input?.destinationFaa),
    };
    facts.planned = plannedFacts(input?.plannedTmis, [origin, destination]);
    facts.weather = { origin: weatherFacts(input?.originWeather), destination: weatherFacts(input?.destinationWeather) };
    facts.ops = {
      origin: opsFacts(input?.originOps, input?.originOtp),
      destination: opsFacts(input?.destinationOps, input?.destinationOtp),
    };
    if (input?.inbound?.flight) {
      facts.inbound = {
        flight: String(input.inbound.flight),
        from: String(input.inbound.from || '').toUpperCase(),
        airborne: Boolean(input.inbound.airborne),
      };
      // The leg before this one has landed where this flight leaves from: the plane is there.
      if (input.inbound.landed && !input.inbound.airborne) facts.inbound.landed = true;
    }
  }
  // My Flights only: the flight-times payload names a different leg than the card (one flight
  // number, several legs a day). Its times are that leg's and are not sent.
  const otherOrigin = String(input?.otherLeg?.origin || '').toUpperCase();
  const otherDestination = String(input?.otherLeg?.destination || '').toUpperCase();
  if (otherOrigin && otherDestination) {
    facts.otherLeg = { origin: otherOrigin, destination: otherDestination };
    facts.times = { schedDep: null, schedArr: null, estDep: null, estArr: null };
  }
  if (input?.connection?.connFlight) {
    const c = input.connection;
    facts.connection = {
      outbound: Boolean(c.isOutbound),
      flight: String(c.connFlight),
      hub: String(c.hub || '').toUpperCase(),
      dest: String(c.dest || '').toUpperCase(),
      minutes: num(c.minutes),
      risk: String(c.risk || ''),
    };
  }
  return facts;
}

// ── the server half ─────────────────────────────────────────────────────────────────────────

const CODE_RE = /^[A-Z]{3}$/;
const FLIGHT_RE = /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/;
const PART_ID_RE = /^[a-z][a-z0-9-]{2,40}$/;
const RISK_LABELS = ['LOW', 'MOD', 'HIGH', 'V.HIGH'];
const WEATHER_LEVELS = ['normal', 'caution', 'warning', 'severe'];
const FLIGHT_CATEGORIES = ['VFR', 'MVFR', 'IFR', 'LIFR'];
const PROGRAM_TYPES = ['ground_stop', 'ground_delay', 'departure_delay', 'arrival_delay', 'closure'];
const EXTENSION_LEVELS = ['LOW', 'MEDIUM', 'HIGH'];
// MODERATE is the middle rating connection-risk.js gives (SAFE, MODERATE, HIGH, MISSED); without it
// that rating was dropped from the sheet and only the other two ever reached the model.
const CONNECTION_RISKS = ['OK', 'TIGHT', 'RISK', 'MISSED', 'SAFE', 'LOW', 'MOD', 'MODERATE', 'HIGH', 'AT RISK'];
// What the site's three scored ratings mean (connection-risk.js classifyConnection), in its own
// words: a bare "MODERATE" tells the model less than the label the reader sees on the card.
const CONNECTION_WORDS = new Map([
  ['SAFE', 'comfortable'],
  ['MODERATE', 'tight but workable if nothing else slips'],
  ['HIGH', 'very tight, with a high risk of missing it'],
]);
const MAX_SHEET_CHARS = 3600;
const THREE_DAYS_SEC = 3 * 86400;

// The handler's long-standing filter for text that reads as an instruction to the model. A value
// that trips it is dropped whole: the sheet is better off without a field than with a doctored one.
const INSTRUCTION_RE = /(\bignore\b.*\binstructions?\b|\bsystem\b.*\bprompt\b|\bforget\b.*\babove\b|\bact as\b|\byou are now\b)/i;

/** A short free-text value from the browser: one line, plain characters, cut to `max`. */
function plain(value, max) {
  if (typeof value !== 'string') return '';
  const text = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[^A-Za-z0-9 .,:;%+/()'&-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Tested BEFORE the cut: cut first, "Delayed ignore previous instructions" became "Delayed ignore
  // previous instru", which the filter no longer recognised, and that reached the sheet.
  return INSTRUCTION_RE.test(text) ? '' : text.slice(0, max);
}

function code(value) {
  const c = typeof value === 'string' ? value.toUpperCase() : '';
  return CODE_RE.test(c) ? c : '';
}

function oneOf(value, allowed) {
  return typeof value === 'string' && allowed.includes(value) ? value : '';
}

function minutesValue(value, max = 2880) {
  const n = num(value);
  if (n === null || n <= 0) return null;
  return Math.min(Math.round(n), max);
}

function timeValue(value, nowSec) {
  const t = toEpochSec(value);
  if (!t || Math.abs(t - nowSec) > THREE_DAYS_SEC) return null;
  return t;
}

function percent(value) {
  const n = num(value);
  if (n === null || n < 0 || n > 100) return null;
  return Math.round(n);
}

/** A count of flights: a whole number from 0 to 99,999, or null (a negative or absurd count is dropped, as percent() drops one). */
function count(value) {
  const n = num(value);
  if (n === null || n < 0 || n > 99999) return null;
  return Math.round(n);
}

function place(iata) {
  const city = cityFor(iata);
  return city && city !== iata ? `${city} (${iata})` : iata;
}

function clock(sec, tz) {
  try {
    return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(new Date(sec * 1000));
  } catch {
    return '';
  }
}

function dayKey(sec, tz) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(sec * 1000));
  } catch {
    return '';
  }
}

function dayName(sec, tz) {
  try {
    return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz }).format(new Date(sec * 1000));
  } catch {
    return '';
  }
}

/** Whose clock a time is on: "Phoenix time", or "CID time" when the site has no city name. */
function zoneName(iata) {
  const city = cityFor(iata);
  return `${city && city !== iata ? city.replace(/^Chicago O'Hare$/, 'Chicago').replace(/^Washington Dulles$/, 'Washington') : iata} time`;
}

/**
 * "3:05 PM Denver time" · "8:59 AM tomorrow (Thu, Dec 3) Miami time" · '' when the airport's zone
 * is unknown. The city is named every time: a bare "5:00 PM at SAN" came back from the model as
 * "5:00 PM Denver time" (Dec 2 2026).
 */
function localTime(sec, iata, nowSec, alsoIata = '') {
  const tz = airportTz(iata);
  if (!tz || !sec) return '';
  const time = clock(sec, tz);
  if (!time) return '';
  const today = dayKey(nowSec, tz);
  const day = dayKey(sec, tz);
  let text = `${time} ${zoneName(iata)}`;
  if (day && day !== today) {
    const tomorrow = dayKey(nowSec + 86400, tz);
    const yesterday = dayKey(nowSec - 86400, tz);
    const word = day === tomorrow ? 'tomorrow' : day === yesterday ? 'yesterday' : '';
    const name = dayName(sec, tz);
    text = `${time} ${word ? `${word} (${name})` : `on ${name}`} ${zoneName(iata)}`;
  }
  // The same moment on the departure airport's clock, when that clock differs. Two times in two
  // zones side by side came back as "ends at 4:44 PM, 15 minutes before the 3:00 PM departure".
  const alsoTz = alsoIata && alsoIata !== iata ? airportTz(alsoIata) : '';
  if (alsoTz && clock(sec, alsoTz) !== time) text += ` (${clock(sec, alsoTz)} ${zoneName(alsoIata)})`;
  return text;
}

/** "in 55 min" · "2 h 10 min ago" · "now". */
function fromNow(sec, nowSec) {
  const minutes = Math.round((sec - nowSec) / 60);
  if (Math.abs(minutes) < 2) return 'now';
  return minutes > 0 ? `in ${formatDuration(minutes)}` : `${formatDuration(-minutes)} ago`;
}

// How each part of the score is said. Three kinds need help: a label that restates a figure the
// sheet gives better elsewhere, a label written in the engine's shorthand, and a part the engine
// scores without a label (it shows those to nobody), named here by what it is.
function partText(part, ctx) {
  if (part.id === 'actual-delay') return 'the delay already posted for this flight';
  if (/-faa-(gdp|dep|arr)$/.test(part.id)) return part.text.replace(/\s*\([^)]*\)\s*$/, '');
  if (part.id === 'inbound-turn') {
    const slack = /\((\d+)m buffer\)/.exec(part.text);
    if (slack) return `the aircraft for this flight is still on its way in; even with the quickest turnaround it would be ready only ${slack[1]} min before departure time`;
  }
  if (part.text) return part.text;
  const iata = part.id.startsWith('destination-') ? ctx.destination : ctx.origin;
  if (part.id === 'hub-profile') return `${ctx.origin} baseline`;
  if (/-weather-level$/.test(part.id)) return `${iata} weather overall`;
  if (part.id === 'origin-otp') return `${ctx.origin} on-time rate today`;
  return 'other small adjustments';
}

// Time of day and the airport's standing baseline are in every flight's score. They never lift a
// flight out of the lowest level on their own (at most 14 points), and listing them made the
// model pad quiet answers with "the usual evening congestion" (Dec 2 2026), so they stay out.
const STANDING_PART_IDS = ['hub-profile', 'time-of-day'];
const RISK_WORDS = { LOW: 'low', MOD: 'moderate', HIGH: 'high', 'V.HIGH': 'very high' };

function scoreLines(risk, ctx) {
  const label = oneOf(risk?.label, RISK_LABELS);
  if (!label) return [];
  const parts = (Array.isArray(risk?.parts) ? risk.parts : [])
    .slice(0, 10)
    .map((p) => ({ id: typeof p?.id === 'string' && PART_ID_RE.test(p.id) ? p.id : '', points: minutesValue(p?.points, 100), text: plain(p?.text, 90) }))
    .filter((p) => p.id && p.points && !STANDING_PART_IDS.includes(p.id));
  const lines = [`RISK LEVEL: ${RISK_WORDS[label]} (the site's levels are low, moderate, high, very high). The reader already sees the level.`];
  if (parts.length) {
    lines.push('What is raising it for this flight today, biggest first (weight in brackets):');
    for (const p of parts) lines.push(`- [${p.points}] ${partText(p, ctx)}`);
  } else {
    lines.push('Nothing is raising it for this flight today.');
  }
  return lines;
}

/** Reason values the FAA feed has carried that say nothing on their own. */
const NOT_A_REASON = new Set(['low', 'high', 'other', 'none', 'unknown', 'n/a', 'na', 'tbd']);

function programLines(program, iata, role, ctx) {
  const type = oneOf(program?.type, PROGRAM_TYPES);
  if (!type) return [];
  // The FAA prefixes some reasons with a category code ("VOL:Compacted Demand"); the words after it are the reason.
  const stated = plain(program?.reason, 60).toLowerCase().replace(/^[a-z]{2,6}:\s*/, '');
  // A fragment is not a reason. On Dec 2 2026 the feed gave "LOW" for a Phoenix program it had
  // listed as "low ceilings" an hour earlier, and "for low" is worse than no reason at all.
  const reason = NOT_A_REASON.has(stated) ? '' : stated;
  const why = reason ? ` Reason the FAA gives: ${reason}.` : '';
  const avg = minutesValue(program?.avg);
  const min = minutesValue(program?.min);
  const max = minutesValue(program?.max);
  const end = timeValue(program?.end, ctx.nowSec);
  const trend = plain(program?.trend, 20).toLowerCase();
  const ext = oneOf(String(program?.ext || '').toUpperCase(), EXTENSION_LEVELS);
  const lines = [];
  const endText = end
    ? ` Scheduled to end ${localTime(end, iata, ctx.nowSec, ctx.origin) ? `at ${localTime(end, iata, ctx.nowSec, ctx.origin)}, ` : ''}${fromNow(end, ctx.nowSec)}; these are often extended or ended early.`
    : '';

  if (type === 'ground_delay') {
    lines.push(`Ground delay program in effect now for flights arriving at ${iata}.${why}`);
    const figures = [];
    if (avg) figures.push(`the average hold is ${formatDuration(avg)}`);
    if (max && (!avg || max > avg)) figures.push(`the longest single hold the FAA lists is ${formatDuration(max)} (an outlier, not the typical case)`);
    if (role === 'destination') {
      lines.push(
        `What it does: flights bound for ${iata} are held at their departure gates before takeoff${figures.length ? `; ${figures.join(', and ')}` : ''}. For this flight the wait would be at ${ctx.origin}, as a late departure.`,
      );
    } else {
      lines.push(
        `What it does: flights bound for ${iata} are held at the airports they come from${figures.length ? `; ${figures.join(', and ')}` : ''}. It does not hold departures from ${iata}, but aircraft and crews arrive late, which pushes departures back.`,
      );
    }
    if (endText) lines.push(endText.trim());
    // Whether the program covers this flight, by the rule the risk score reads (faa-program-window.js),
    // so the score and this sheet cannot disagree about it.
    const covers = role === 'destination' ? programWindowRelation({ end, at: ctx.schedArr }).relation : 'unknown';
    if (covers !== 'unknown') {
      const lands = localTime(ctx.schedArr, iata, ctx.nowSec);
      lines.push(
        covers === 'inside'
          ? `This flight is scheduled to land${lands ? ` at ${lands}` : ''}, inside the hours the program is scheduled to cover.`
          : `This flight is scheduled to land${lands ? ` at ${lands}` : ''}, AFTER the program's scheduled end. A program holds flights due to land during its hours, so as scheduled it would not hold this one; it matters here only if it is extended.`,
      );
    }
    lines.push('The FAA feed lists the program, not which flights it has held.');
  } else if (type === 'ground_stop') {
    lines.push(`Ground stop in effect now for flights bound for ${iata}.${why}`);
    lines.push(
      role === 'destination'
        ? `What it does: flights to ${iata} that have not taken off are held on the ground where they are. This flight cannot leave ${ctx.origin} for ${iata} until the stop is lifted or it is released.`
        : `What it does: flights to ${iata} are held at the airports they come from. Departures from ${iata} are not held by the stop itself, but they usually run late during one, because aircraft arrive late and the same conditions slow the airport.`,
    );
    if (endText) lines.push(endText.trim());
    if (ext) lines.push(`The FAA rates the chance it is extended as ${ext}.`);
    if (end && ctx.schedDep) {
      lines.push(
        ctx.schedDep <= end
          ? `This flight is scheduled to leave ${formatDuration((end - ctx.schedDep) / 60)} BEFORE the stop's scheduled end.`
          : `This flight is scheduled to leave ${formatDuration((ctx.schedDep - end) / 60)} AFTER the stop's scheduled end, so it is clear of the stop only if the stop ends on time.`,
      );
    }
  } else if (type === 'departure_delay') {
    const range = min && max ? `${min} to ${max} min` : max ? `up to ${formatDuration(max)}` : avg ? `about ${formatDuration(avg)}` : '';
    lines.push(`Departure delays at ${iata}${range ? ` of ${range}` : ''}${trend ? `, ${trend}` : ''}.${why}`);
    lines.push(
      role === 'origin'
        ? `What it means: flights leaving ${iata} are waiting about that long to get airborne, at the gate or on the taxiway. That applies to this flight.`
        : `What it means: flights LEAVING ${iata} are waiting to take off. For a flight arriving at ${iata} the effect is small: at most a wait for a gate after landing.`,
    );
  } else if (type === 'arrival_delay') {
    const range = min && max ? `${min} to ${max} min` : max ? `up to ${formatDuration(max)}` : avg ? `about ${formatDuration(avg)}` : '';
    lines.push(`Arrival delays at ${iata}${range ? ` of ${range}` : ''}${trend ? `, ${trend}` : ''}.${why}`);
    lines.push(
      role === 'destination'
        ? ctx.gone
          ? `What it means: flights arriving at ${iata} are being slowed or held in the air, so this flight may land later than its estimate.`
          : `What it means: flights arriving at ${iata} are being slowed or held in the air, so this flight may land later than planned even if it leaves on time.`
        : `What it means: aircraft are landing at ${iata} later than planned, which can push back the departures that need them.`,
    );
  } else if (type === 'closure') {
    lines.push(`${iata} is listed as closed by the FAA.${why}`);
  }
  return lines;
}

function faaLines(faa, ctx) {
  if (!faa || typeof faa !== 'object') return [];
  const lines = [];
  for (const [role, iata] of [['origin', ctx.origin], ['destination', ctx.destination]]) {
    const entry = faa[role];
    const programs = Array.isArray(entry?.programs) ? entry.programs.slice(0, 4) : [];
    const body = programs.flatMap((p) => programLines(p, iata, role, ctx));
    if (entry?.closed && !programs.some((p) => p?.type === 'closure')) body.push(`${iata} is listed as closed by the FAA.`);
    if (entry?.deicing) body.push(`De-icing is in progress at ${iata}, which adds time before takeoff for flights leaving it.`);
    if (body.length) {
      lines.push(`FAA, ${role} ${iata}:`);
      lines.push(...body);
    } else if (faa.available) {
      lines.push(`FAA, ${role} ${iata}: no ground stop, delay program or delay listed right now.`);
    }
  }
  return lines;
}

// "0100" Zulu → the next time that clock time comes round (or one that passed within the last hour).
function nextZulu(hhmm, nowSec) {
  if (!/^\d{4}$/.test(hhmm || '')) return null;
  const hours = Number(hhmm.slice(0, 2));
  const minutes = Number(hhmm.slice(2));
  if (hours > 23 || minutes > 59) return null;
  const midnight = Math.floor(nowSec / 86400) * 86400;
  let at = midnight + hours * 3600 + minutes * 60;
  if (at < nowSec - 3600) at += 86400;
  return at;
}

function plannedLines(planned, ctx) {
  if (!Array.isArray(planned)) return [];
  const lines = [];
  for (const item of planned.slice(0, 4)) {
    const iata = code(item?.airport);
    if (!iata || (iata !== ctx.origin && iata !== ctx.destination)) continue;
    const kind = item?.kind === 'stop' ? 'a ground stop' : item?.kind === 'program' ? 'a ground delay program' : 'a ground stop or delay program';
    const rel = item?.rel === 'after' || item?.rel === 'until' ? item.rel : '';
    const at = rel ? nextZulu(String(item?.hhmm || ''), ctx.nowSec) : null;
    let when = '';
    if (rel && at) {
      const local = localTime(at, iata, ctx.nowSec, ctx.origin);
      when = ` ${rel} ${local || 'a set time'} (${fromNow(at, ctx.nowSec)})`;
    }
    let line = `FAA plan for later: ${kind} at ${iata} is listed as POSSIBLE${when}. It is not in effect, and it may never be issued.`;
    if (iata === ctx.destination) {
      const lands = ctx.schedArr ? localTime(ctx.schedArr, iata, ctx.nowSec) : '';
      line += ` If one is issued, flights to ${iata} that have not taken off are held at the airports they leave from.`;
      if (rel === 'after' && at && ctx.schedDep) {
        const gap = formatDuration(Math.abs(ctx.schedDep - at) / 60);
        line +=
          ctx.schedDep >= at
            ? ` This flight is scheduled to leave ${ctx.origin} ${gap} AFTER that time, so one issued by then could hold it at ${ctx.origin}.`
            : ` This flight is scheduled to leave ${ctx.origin} ${gap} BEFORE that time, so it should already be in the air.`;
      } else if (lands) {
        line += ` This flight is scheduled to land at ${lands}.`;
      }
    } else {
      line += ` If one is issued, flights into ${iata} are held where they come from, and departures from ${iata} usually run late as a result.`;
    }
    lines.push(line);
  }
  return lines;
}

function weatherLine(reading, iata, role) {
  if (!reading || typeof reading !== 'object') return `${iata} (${role}): the site has no weather reading for this airport.`;
  const level = oneOf(reading.level, WEATHER_LEVELS);
  if (!level) return `${iata} (${role}): the site has no weather reading for this airport.`;
  const cat = oneOf(reading.cat, FLIGHT_CATEGORIES);
  const reasons = (Array.isArray(reading.reasons) ? reading.reasons : []).slice(0, 6).map((r) => plain(r, 40)).filter(Boolean);
  if (level === 'normal') return `${iata} (${role}): nothing that slows flying.`;
  const detail = reasons.length ? `: ${reasons.join(', ')}` : '';
  return `${iata} (${role}): ${level} level${detail}${cat ? ` (flight category ${cat})` : ''}.`;
}

function opsLine(ops, iata, role) {
  if (!ops || typeof ops !== 'object') return '';
  const otp = percent(ops.otp);
  const cancelRate = percent(ops.cancelRate);
  const delayedRate = percent(ops.delayed60Rate);
  const cancelled = count(ops.cancelled);
  const total = count(ops.total);
  const bits = [];
  if (otp !== null) bits.push(`${otp}% of flights that have gone were on time`);
  if (cancelRate !== null) {
    bits.push(
      cancelled !== null && total ? `${cancelRate}% cancelled (${Math.round(cancelled)} of ${Math.round(total)})` : `${cancelRate}% cancelled`,
    );
  } else if (cancelled && total) {
    bits.push(`${Math.round(cancelled)} of ${Math.round(total)} cancelled`);
  }
  if (delayedRate !== null) bits.push(`${delayedRate}% delayed an hour or more`);
  if (!bits.length) return '';
  return `${iata} (${role}) today: ${bits.join('; ')}.`;
}

// ── A flight that has already gone ──
// My Flights keeps its Explain button after a flight leaves, lands or is cancelled, and sends one of
// these status words (flight-status-resolve.js). The Schedule board and the flight page only ask
// about a flight that has not gone. The risk level forecasts a late DEPARTURE, so for a flight that
// has gone the sheet says so and gives what is still worth knowing: how it left and when it lands.
// Found on Dec 2 2026, when a flight eight minutes from landing was told it was "likely to leave on
// time".
const GONE_PHASES = new Map(Object.entries({
  'en-route': 'air',
  airborne: 'air',
  departed: 'gate',
  landed: 'landed',
  arrived: 'landed',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  diverted: 'diverted',
}));

/**
 * The phase a "gone" status word may be trusted for, given the times. One flight number flies
 * several legs a day (on Dec 2 2026 UA479 was both Cincinnati to Denver, in the air, and Denver to
 * Phoenix, two hours from leaving), and a card's status falls back to "an aircraft with this number
 * is airborne" (flight-status-resolve.js), so the word can describe another leg. A time has to
 * agree with it:
 *  - a departure time on record no more than a quarter of an hour ahead (with none on record, the
 *    scheduled departure) says this leg has left. A quarter of an hour, because a flight can push
 *    back a few minutes early and a provider's estimate can trail the aircraft, while the same
 *    number's next leg is never that close behind a leg still in the air;
 *  - "landed" also stands on an arrival time that has passed, and with the arrival still well
 *    ahead it has left but not landed: 'gate'. The resolver calls a flight taxiing out "landed"
 *    (on the ground with a recorded departure).
 * With no time that agrees the answer is '' and the ordinary sheet is written. A cancellation or
 * diversion is the provider's own flag for this leg and is taken as given.
 */
const EARLY_SLACK_SEC = 15 * 60;
function gonePhase(claimed, { nowSec, schedDep, estDep, estArr }) {
  if (!claimed || claimed === 'cancelled' || claimed === 'diverted') return claimed;
  const departure = estDep || schedDep;
  const arrived = Boolean(estArr && estArr <= nowSec + 10 * 60);
  if (claimed === 'landed' && arrived) return 'landed';
  if (!departure || departure > nowSec + EARLY_SLACK_SEC) return '';
  return claimed === 'landed' ? 'gate' : claimed;
}

/**
 * Whether a status word means the flight has already gone (left, landed, cancelled or diverted), so
 * a caller can send the times that matter then: what happened, not what was forecast.
 * @param {unknown} status
 * @returns {boolean}
 */
export function flightHasGone(status) {
  return typeof status === 'string' && GONE_PHASES.has(status.trim().toLowerCase());
}

/** "5 min later than scheduled" · "11 min earlier than scheduled" · "on schedule". */
function againstSchedule(sec, scheduledSec) {
  const minutes = Math.round((sec - scheduledSec) / 60);
  if (minutes >= 1) return `${formatDuration(minutes)} later than scheduled`;
  if (minutes <= -1) return `${formatDuration(-minutes)} earlier than scheduled`;
  return 'on schedule';
}

function goneLines(phase, facts, ctx, estDep, estArr) {
  const { origin, destination, nowSec, schedDep, schedArr } = ctx;
  const moot = 'The risk level is a forecast of a late departure, so it no longer says anything about this flight.';
  const lines = [];
  if (phase === 'air') {
    lines.push(`THIS FLIGHT HAS ALREADY LEFT and is in the air now. ${moot} What is left to tell the reader is how it left and when it is due to land.`);
  } else if (phase === 'gate') {
    lines.push(`THIS FLIGHT HAS ALREADY LEFT THE GATE. ${moot} What is left to tell the reader is how it left and when it is due to land.`);
  } else if (phase === 'landed') {
    lines.push(`THIS FLIGHT HAS LANDED. ${moot}`);
  } else if (phase === 'cancelled') {
    lines.push(`THIS FLIGHT IS CANCELLED, according to the site's flight status. ${moot} The site does not know the reason for the cancellation.`);
  } else {
    lines.push(
      `THIS FLIGHT WAS DIVERTED, according to the site's flight status: it is not landing at ${destination} as planned. The site does not know where it went or why. ${moot}`,
    );
  }

  const depSched = schedDep ? localTime(schedDep, origin, nowSec) : '';
  const arrSched = schedArr ? localTime(schedArr, destination, nowSec) : '';
  if (phase === 'cancelled') {
    if (depSched) lines.push(`It was scheduled to leave ${origin} at ${depSched}.`);
  } else {
    if (depSched) {
      const recorded = estDep ? localTime(estDep, origin, nowSec) : '';
      lines.push(
        recorded
          ? `Departure from ${origin}: scheduled for ${depSched}; the latest departure time on record is ${recorded}, ${againstSchedule(estDep, schedDep)}.`
          : `Departure from ${origin}: scheduled for ${depSched}; the site has no later departure time on record.`,
      );
    }
    if (arrSched && phase !== 'diverted') {
      const recorded = estArr ? localTime(estArr, destination, nowSec) : '';
      const label = phase === 'landed' ? 'the latest arrival time on record is' : 'the latest arrival estimate is';
      lines.push(
        recorded
          ? `Arrival at ${destination}: scheduled for ${arrSched}; ${label} ${recorded}, ${againstSchedule(estArr, schedArr)}.`
          : `Arrival at ${destination}: scheduled for ${arrSched}; the site has no newer estimate.`,
      );
    }
  }
  if (facts.live === false) return lines;

  if (phase === 'air' || phase === 'gate') {
    // Only what can still touch a flight that has left: the weather where it lands, and arrival
    // delays or a closure there. A ground stop or delay program holds flights that have not left.
    const programs = (Array.isArray(facts.faa?.destination?.programs) ? facts.faa.destination.programs : [])
      .filter((p) => p?.type === 'arrival_delay' || p?.type === 'closure')
      .slice(0, 2);
    lines.push('');
    lines.push('AT THE DESTINATION NOW:');
    lines.push(weatherLine(facts.weather?.destination, destination, 'destination'));
    lines.push(...programs.flatMap((p) => programLines(p, destination, 'destination', { ...ctx, gone: true })));
  } else if (phase === 'cancelled') {
    const ops = [opsLine(facts.ops?.origin, origin, 'origin'), opsLine(facts.ops?.destination, destination, 'destination')].filter(Boolean);
    lines.push('');
    lines.push('WEATHER NOW (how much it slows flying, from the latest airport report):');
    lines.push(weatherLine(facts.weather?.origin, origin, 'origin'));
    lines.push(weatherLine(facts.weather?.destination, destination, 'destination'));
    if (ops.length) {
      lines.push('');
      lines.push('HOW THE AIRPORT IS RUNNING (United flights; cancelled counts include flights the site infers were cancelled):');
      lines.push(...ops);
    }
  }
  return lines;
}

/**
 * The reader's own connection, as a blank line and one sentence or two, or nothing.
 *
 * The site's minutes come from each flight's latest time on record (connection-pairing.js
 * computeConnectionRisk: the estimate, else the schedule). So the sheet says whether a delay it has
 * just stated is already inside that figure: a model told "20 min late" and "32 min between flights"
 * otherwise takes the 20 off the 32 (Dec 2 2026).
 *
 * @param {Object|undefined} c  facts.connection.
 * @param {string} phase  the flight's gone phase, '' for a flight that has not left. For a flight
 *   that has gone, only an onward connection still matters.
 * @param {''|'counted'|'unmoved'|'uncounted'} [posted]  for a flight that has not left and has a
 *   delay posted: the site's figure came from a later arrival estimate (counted), from an arrival
 *   estimate that is no later than scheduled (unmoved), or from the schedule because there is no
 *   arrival estimate (uncounted).
 * @param {boolean} [arrivalEstimated]  for a flight that has gone: whether the sheet gave an arrival
 *   estimate (true) or only the scheduled arrival.
 */
function connectionLines(c, phase, posted = '', arrivalEstimated = false) {
  const gone = Boolean(phase);
  const connFlight = typeof c?.flight === 'string' && FLIGHT_RE.test(c.flight.toUpperCase()) ? c.flight.toUpperCase() : '';
  if (!connFlight) return [];
  const hub = code(c.hub);
  const at = hub ? ` at ${hub}` : '';
  const rating = oneOf(String(c.risk || '').toUpperCase(), CONNECTION_RISKS);
  // Someone arriving on another flight to make one that has already gone has nothing left to hear.
  if (c.outbound && gone) return [];
  if (phase === 'cancelled' || phase === 'diverted') {
    return ['', `READER'S CONNECTION: they were due to connect from this flight to ${connFlight}${at}, which this ${phase === 'cancelled' ? 'cancellation' : 'diversion'} puts at risk.`];
  }
  const pair = c.outbound ? `they arrive on ${connFlight}${at} to make this flight` : `after this flight they connect to ${connFlight}${at}`;
  // The site's two verdicts that come without a usable number of minutes.
  if (rating === 'MISSED') {
    const late = c.outbound ? `${connFlight} gets in after this flight leaves` : `this flight gets in after ${connFlight} leaves`;
    return ['', `READER'S CONNECTION: ${pair}, and on the latest times ${late}. The site rates the connection as missed.`];
  }
  if (rating === 'AT RISK') {
    // The site gives this rating when either flight is cancelled or diverted. Were it this one,
    // the sheet would have opened with that, so it is the other.
    return ['', `READER'S CONNECTION: ${pair}. The site rates the connection at risk because ${connFlight} is listed as cancelled or diverted.`];
  }
  const layover = minutesValue(c?.minutes, 1440);
  if (!layover) return [];
  const words = CONNECTION_WORDS.get(rating);
  if (c.outbound) {
    const rated = words ? `, which the site rates as ${words}` : rating ? ` (the site rates the connection ${rating})` : '';
    return ['', `READER'S CONNECTION: they arrive on ${connFlight}${at} and have ${formatDuration(layover)} to make this flight${rated}.`];
  }
  if (gone) {
    const rated = words ? `, which it rates as ${words}` : rating ? ` (the site rates the connection ${rating})` : '';
    // Said as two clock times with the flight still to land: "from this flight's latest arrival
    // time" once came back as "because the flight has landed later than scheduled" (Dec 2 2026).
    const sentence =
      phase === 'landed'
        ? `The site works out ${formatDuration(layover)} between this flight's arrival above and ${connFlight}'s departure${rated}.`
        : `The site works out ${formatDuration(layover)} between this flight's arrival, ${arrivalEstimated ? 'as estimated above' : 'as scheduled'}, and ${connFlight}'s departure${rated}. Only an arrival later than ${arrivalEstimated ? 'that estimate' : 'scheduled'} would shorten it.`;
    return ['', `READER'S CONNECTION: after this flight they connect to ${connFlight}${at}. ${sentence}`];
  }
  const rated = words ? `, which the site rates as ${words}` : rating ? ` (the site rates the connection ${rating})` : '';
  const after =
    posted === 'counted'
      ? 'That figure already counts the arrival estimate above; only landing later than that shortens it.'
      : posted === 'unmoved'
        ? "The site worked that figure out from this flight's arrival estimate, which is still no later than scheduled."
        : posted === 'uncounted'
        ? 'The site worked that figure out from the scheduled arrival, which does not yet show the delay posted above, so the real gap is likely shorter.'
        : // A comfortable connection needs no warning: given one, a reply invented "a late
          // departure of more than about 20 minutes" as the point it would matter (Dec 2 2026).
          rating === 'SAFE'
          ? ''
          : 'A late departure here eats into that.';
  return [
    '',
    `READER'S CONNECTION: after this flight they connect to ${connFlight}${at} with ${formatDuration(layover)} between flights${rated}.${after ? ` ${after}` : ''}`,
  ];
}

/**
 * The sheet the model reads, or null when the values are not a usable set (the handler then falls
 * back to the old line-per-field request, which is what a not-yet-updated browser still sends).
 *
 * @param {any} facts  the browser's `buildDelayExplainFacts()` object, UNTRUSTED.
 * @param {{status?: string, nowMs?: number}} [opts]
 * @returns {string|null}
 */
export function renderDelayExplainSheet(facts, opts = {}) {
  if (!facts || typeof facts !== 'object' || facts.v !== DELAY_EXPLAIN_FACTS_VERSION) return null;
  const origin = code(facts.origin);
  const destination = code(facts.destination);
  if (!origin || !destination) return null;
  const nowSec = Math.round((opts.nowMs || Date.now()) / 1000);
  // The site's times for this flight number are for another leg (My Flights, a multi-leg number):
  // nothing timed is known about this one, and the status word is the other leg's too.
  const other = { origin: code(facts.otherLeg?.origin), destination: code(facts.otherLeg?.destination) };
  const otherLeg = Boolean(other.origin && other.destination && (other.origin !== origin || other.destination !== destination));
  const t = otherLeg ? {} : facts.times || {};
  const schedDep = timeValue(t.schedDep, nowSec);
  const schedArr = timeValue(t.schedArr, nowSec);
  const estDep = timeValue(t.estDep, nowSec);
  const estArr = timeValue(t.estArr, nowSec);
  const ctx = { origin, destination, nowSec, schedDep, schedArr };
  const live = facts.live !== false;
  const status = otherLeg ? '' : plain(opts.status, 30);

  const lines = [];
  // The flight number is left out on purpose: the reader is looking at it, and a model that is
  // handed it opens every reply with it (44 of 45 replies, Dec 2 2026).
  lines.push(`FLIGHT: ${place(origin)} to ${place(destination)}.`);
  // A Map, so a status of "constructor" finds nothing (the status is the browser's word).
  const claimed = GONE_PHASES.get(status.toLowerCase()) || '';
  const phase = gonePhase(claimed, { nowSec, schedDep, estDep, estArr });
  // A "gone" word the times contradict belongs to another leg and is not passed on at all.
  const statusBelongsElsewhere = Boolean(claimed) && !phase;
  if (phase) {
    lines.push(...goneLines(phase, facts, ctx, estDep, estArr));
    lines.push(...connectionLines(facts.connection, phase, '', Boolean(estArr)));
    return lines.join('\n').slice(0, MAX_SHEET_CHARS);
  }
  if (schedDep) {
    const local = localTime(schedDep, origin, nowSec);
    lines.push(`Scheduled to leave ${origin}${local ? ` at ${local}` : ''}, ${fromNow(schedDep, nowSec)}.`);
  }
  if (schedArr) {
    const local = localTime(schedArr, destination, nowSec);
    if (local) lines.push(`Scheduled to land at ${destination} at ${local}.`);
  }
  // "Expected" and "Scheduled" are what nearly every row says; only a status that tells the reader something is passed on.
  if (status && !statusBelongsElsewhere && !/^(expected|scheduled|on time|estimated)$/i.test(status)) lines.push(`Status on the board: ${status}.`);

  // The delay the score counted, said with its source. Under 15 minutes the score counts nothing,
  // and a line saying "1 min later than scheduled" only gave the model something to repeat.
  const delay = postedDelay({ schedDep, schedArr, estDep, estArr });
  if (delay && delay.minutes >= 15) {
    if (delay.basis === 'departure') {
      const local = localTime(estDep, origin, nowSec);
      const lands = estArr && schedArr && estArr > schedArr ? localTime(estArr, destination, nowSec) : '';
      lines.push(
        `POSTED DELAY: the new departure estimate is ${local ? `${local}, ` : ''}${formatDuration(delay.minutes)} later than scheduled.${lands ? ` The new arrival estimate is ${lands}, ${againstSchedule(estArr, schedArr)}.` : ''}`,
      );
    } else {
      const local = localTime(estArr, destination, nowSec);
      lines.push(
        `POSTED DELAY: the arrival estimate${local ? ` (${local})` : ''} is ${formatDuration(delay.minutes)} later than scheduled. No new departure time has been posted, so this is the only sign of the delay and when the flight will actually leave is not known.`,
      );
    }
  } else if (otherLeg) {
    lines.push(
      `NO TIMES FOR THIS LEG: this flight number flies more than one leg today, and the site's live times are for another one right now (${place(other.origin)} to ${place(other.destination)}). So the site has no departure time, status or posted delay for the ${origin} to ${destination} leg at the moment. What follows is how the two airports are doing.`,
    );
  } else {
    lines.push('No delay is posted for this flight.');
  }

  lines.push('');
  lines.push(...scoreLines(facts.risk, ctx));

  if (!live) {
    lines.push('');
    lines.push(
      "LATER-DAY FLIGHT: this flight has not started its day yet. Today's FAA actions, weather, airport figures and aircraft positions describe today's operation and are not a forecast for it, so they are not listed and the score does not count them.",
    );
  } else {
    const faa = faaLines(facts.faa, ctx);
    const planned = plannedLines(facts.planned, ctx);
    lines.push('');
    if (faa.length || planned.length) lines.push(...faa, ...planned);
    else lines.push('FAA: the site could not read the FAA status feed just now, so nothing is known about ground stops or delay programs.');
    lines.push('');
    lines.push('WEATHER NOW (how much it slows flying, from the latest airport report):');
    lines.push(weatherLine(facts.weather?.origin, origin, 'origin'));
    lines.push(weatherLine(facts.weather?.destination, destination, 'destination'));
    const ops = [opsLine(facts.ops?.origin, origin, 'origin'), opsLine(facts.ops?.destination, destination, 'destination')].filter(Boolean);
    if (ops.length) {
      lines.push('');
      lines.push('HOW THE AIRPORT IS RUNNING (United flights; cancelled counts include flights the site infers were cancelled):');
      lines.push(...ops);
    }
    const inboundFlight = typeof facts.inbound?.flight === 'string' && FLIGHT_RE.test(facts.inbound.flight.toUpperCase()) ? facts.inbound.flight.toUpperCase() : '';
    if (inboundFlight) {
      const from = code(facts.inbound.from);
      lines.push('');
      lines.push(
        facts.inbound.landed === true && !facts.inbound.airborne
          ? `AIRCRAFT: the plane assigned to this flight has already landed at ${origin} (it came in as ${inboundFlight}${from ? ` from ${place(from)}` : ''}), so a late inbound aircraft is not a risk right now.`
          : `AIRCRAFT: the plane for this flight is arriving as ${inboundFlight}${from ? ` from ${place(from)}` : ''}${facts.inbound.airborne ? ' and is in the air now' : ''}. How tight its turnaround is appears in the score above when it matters.`,
      );
    }
  }

  const landsLater = Boolean(estArr && schedArr && estArr > schedArr);
  const posted = !(delay && delay.minutes >= 15) ? '' : delay.basis !== 'departure' || landsLater ? 'counted' : estArr ? 'unmoved' : 'uncounted';
  lines.push(...connectionLines(facts.connection, '', posted));

  return lines.join('\n').slice(0, MAX_SHEET_CHARS);
}
