// FR24 Official API — Flight Lookup Endpoint
// Usage: /api/fr24-flight?flight=UA838
//
// Endpoints (from official SDK):
//   Live positions: GET /api/live/flight-positions/full?flights={iata}
//   Flight summary: GET /api/flight-summary/light?flights={iata}

import type { VercelRequest, VercelResponse } from './_types.js';
import { getQuery } from './_query.js';
import { storedOnly } from './_lookup-traffic.js';
import { measured, sharePaid } from './_share-paid.js';
import { observeLookup } from './_traffic-policy.js';
import { isOfficialFr24Enabled, isOfficialApiQuotaBlocked, recordOfficialApi402, fr24Datetime, pickFr24SummaryLeg } from './_official-fr24.js';
import { icaoToIata } from '../src/lib/airport-metadata.js';
import { fr24SummaryPausedFields, getFr24SummaryLimitMode, reserveFr24SummaryCall } from './_cost-state.js';
import { isBroadFlightNumberShape, isLookupFlightNumber } from '../src/lib/flight-lookup-checks.js';
import { createCountTally } from '../src/lib/count-tally.js';

const FR24_BASE = 'https://fr24api.flightradar24.com';
const LIVE_PATH = '/api/live/flight-positions/full';
const SUMMARY_PATH = '/api/flight-summary/light';
const API_VERSION = 'v1';
const CACHE_TTL_MS = 60_000;

// Simple in-memory cache
const cache = new Map<string, { data: any; ts: number }>();
function getCached(key: string): any | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) { cache.delete(key); return null; }
  return entry.data;
}
function setCache(key: string, data: any): void {
  // Evict if cache too large
  if (cache.size > 200) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { data, ts: Date.now() });
}

// Rate limiting: 10 req/min per IP, 60 req/min global
const rateLimitByIp = new Map<string, number[]>();
const globalLog: number[] = [];

/** Test seam: the response cache and rate-limit logs are module state that otherwise leaks
 *  between tests (a reused flight number is served from cache; the 11th call is rate-limited). */
export function __resetFr24FlightForTests(): void {
  cache.clear();
  rateLimitByIp.clear();
  globalLog.length = 0;
  countTally = createCountTally('fr24-flight');
}

// Count mode (FR24_SUMMARY_LIMIT_MODE unset): what enforce mode would have done differently, counted
// and logged at most once a minute (src/lib/count-tally.js).
let countTally = createCountTally('fr24-flight');
const MAX_PER_IP = 10;
const MAX_GLOBAL = 60;
let lastCleanup = Date.now();
export function getClientIp(req: VercelRequest): string {
  const realIp = req.headers?.['x-real-ip'];
  if (realIp) return Array.isArray(realIp) ? realIp[0] : realIp;
  const xff = req.headers?.['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : (typeof xff === 'string' ? xff : '');
  return raw.split(',')[0]?.trim() || 'unknown';
}
function isRateLimited(req: VercelRequest): boolean {
  const now = Date.now();
  const ip = getClientIp(req);
  // Global limit
  while (globalLog.length && globalLog[0] < now - 60_000) globalLog.shift();
  if (globalLog.length >= MAX_GLOBAL) return true;
  // Per-IP limit
  if (!rateLimitByIp.has(ip)) rateLimitByIp.set(ip, []);
  const ipLog = rateLimitByIp.get(ip)!;
  while (ipLog.length && ipLog[0] < now - 60_000) ipLog.shift();
  if (ipLog.length >= MAX_PER_IP) return true;
  globalLog.push(now);
  ipLog.push(now);
  // Periodic cleanup: evict stale IPs every 5 minutes
  if (now - lastCleanup > 300_000) {
    lastCleanup = now;
    for (const [k, v] of rateLimitByIp) {
      while (v.length && v[0] < now - 60_000) v.shift();
      if (!v.length) rateLimitByIp.delete(k);
    }
  }
  return false;
}

function corsHeaders(req: VercelRequest): Record<string, string> {
  const origin = req.headers?.origin || '';
  const allowed = origin === 'https://theblueboard.co' || /^http:\/\/localhost(:\d+)?$/.test(origin as string);
  return {
    'Access-Control-Allow-Origin': allowed ? (origin as string) : 'https://theblueboard.co',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

export function normalizeFlightNumber(raw: string): string {
  let q = (raw || '').trim().toUpperCase().replace(/\s+/g, '');
  // "UAL838" → "UA838"
  if (q.startsWith('UAL') && /^\d/.test(q.slice(3))) q = 'UA' + q.slice(3);
  // Bare number "838" → "UA838"
  if (/^\d{1,4}$/.test(q)) q = 'UA' + q;
  return q;
}

// Per-call timeout cap. The handler enforces a shared deadline across both
// calls (live + summary) so worst-case wall time stays bounded.
const FR24_PER_CALL_TIMEOUT_MS = 15_000;

async function fr24Fetch(
  path: string,
  params: Record<string, string>,
  deadlineMs?: number
): Promise<Response> {
  const url = new URL(FR24_BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  // When a deadline is provided, use whichever is sooner: remaining budget or
  // the per-call cap. Without a deadline, fall back to per-call cap.
  const remaining = typeof deadlineMs === 'number' ? Math.max(0, deadlineMs - Date.now()) : FR24_PER_CALL_TIMEOUT_MS;
  const timeoutMs = Math.min(remaining, FR24_PER_CALL_TIMEOUT_MS);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));

  try {
    const resp = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        'Authorization': `Bearer ${process.env.FR24_API_TOKEN}`,
        'Accept': 'application/json',
        'Accept-Version': API_VERSION,
        'User-Agent': 'TheBlueBoardDashboard/1.0 (https://theblueboard.co)',
      },
    });
    return resp;
  } finally {
    clearTimeout(timeout);
  }
}

// FR24's documented /live/flight-positions/full row (Sep 2026 audit F110): fr24_id, flight,
// callsign, lat, lon, track, alt, gspeed, vspeed, squawk, timestamp, source, hex, type, reg,
// painted_as, operating_as, orig_iata, orig_icao, dest_iata, dest_icao, eta. It has NO on_ground
// flag and NO departure times — only `eta`. The older names (flight_iata, registration, icao24,
// on_ground, scheduled_departure…) were assumed, never observed, and stay only as fallbacks.
export function normalizeLiveResponse(data: any, flightNumber: string): any | null {
  // FR24 live positions return { data: [ { ... } ] }
  const flights = data?.data || [];
  if (!flights.length) return null;

  const f = flights[0];
  const alt = f.alt ?? f.altitude ?? null;
  const gspeed = f.gspeed ?? f.speed ?? null;
  // No on_ground field in the real payload: an aircraft at 0 ft, or crawling below 500 ft, is on
  // the ground (taxiing out or in). Without this every live row read "en-route".
  const onGround = f.on_ground === true
    || (typeof alt === 'number' && alt <= 0)
    || (typeof gspeed === 'number' && gspeed < 40 && (typeof alt !== 'number' || alt < 500));
  return {
    flightNumber: f.flight || f.flight_iata || f.flight_icao || flightNumber,
    callsign: f.callsign || f.flight_icao || '',
    status: onGround ? 'on-ground' : 'en-route',
    origin: {
      iata: f.orig_iata || f.origin?.iata || '',
      icao: f.orig_icao || f.origin?.icao || '',
      name: f.origin?.name || '',
    },
    destination: {
      iata: f.dest_iata || f.destination?.iata || '',
      icao: f.dest_icao || f.destination?.icao || '',
      name: f.destination?.name || '',
    },
    aircraft: {
      type: f.type || f.aircraft_type || '',
      reg: f.reg || f.registration || '',
      icao24: f.hex || f.icao24 || '',
    },
    departure: {
      scheduled: f.scheduled_departure || f.dep_scheduled || '',
      actual: f.actual_departure || f.dep_actual || '',
    },
    arrival: {
      scheduled: f.scheduled_arrival || f.arr_scheduled || '',
      estimated: f.eta || f.estimated_arrival || f.arr_estimated || '',
      actual: '',
    },
    position: {
      lat: f.lat ?? f.latitude ?? null,
      lon: f.lon ?? f.longitude ?? null,
      alt,
      speed: gspeed,
      heading: f.track ?? f.heading ?? null,
    },
    flightId: f.fr24_id || f.flight_id || '',
    _raw: f, // include raw for debugging
  };
}

export function normalizeSummaryResponse(data: any, flightNumber: string, nowMs: number = Date.now()): any | null {
  const flights = data?.data || [];
  if (!flights.length) return null;

  // The live /api/flight-summary/light response is FLAT — flight / callsign / orig_icao /
  // dest_icao / dest_icao_actual / datetime_takeoff / datetime_landed / reg / type / flight_ended /
  // first_seen / last_seen / fr24_id — not the nested { origin: { iata }, departure: { scheduled } }
  // shape this function originally assumed. Nested keys stay as fallbacks.
  //
  // F0 (Sep 2026): it lists only legs that have OPERATED, so flights[0] was routinely yesterday's
  // completed leg of a flight that has not departed today. Pick the live / just-ended leg; failing
  // that, hand back the most recent one flagged `previousLeg` so the client labels it as history.
  const picked = pickFr24SummaryLeg(flights, { nowMs, allowPrevious: true });
  if (!picked) return null;
  const f = picked.leg;
  const landed = !!(f.datetime_landed || f.arrival?.actual);
  const airborne = !landed && !!(f.datetime_takeoff || f.departure?.actual);
  const status = f.status || (landed ? 'landed' : f.flight_ended ? 'unknown' : airborne ? 'en-route' : 'scheduled');
  const origIcao = f.orig_icao || f.origin?.icao || '';
  const destIcao = f.dest_icao_actual || f.dest_icao || f.destination?.icao || '';
  return {
    flightNumber: f.flight_iata || f.flight_number?.iata || f.flight || flightNumber,
    callsign: f.callsign || f.flight_number?.icao || '',
    status,
    origin: {
      iata: f.orig_iata || f.origin?.iata || f.airport?.origin?.code?.iata || icaoToIata(origIcao),
      icao: origIcao,
      name: f.origin?.name || '',
    },
    destination: {
      iata: f.dest_iata || f.destination?.iata || f.airport?.destination?.code?.iata || icaoToIata(destIcao),
      icao: destIcao,
      name: f.destination?.name || '',
    },
    aircraft: {
      type: f.aircraft?.type || f.aircraft_type || f.type || '',
      reg: f.aircraft?.registration || f.registration || f.reg || '',
    },
    departure: {
      scheduled: f.departure?.scheduled || f.scheduled_departure || f.datetime_scheduled_departure || '',
      actual: f.departure?.actual || f.actual_departure || f.datetime_takeoff || '',
    },
    arrival: {
      scheduled: f.arrival?.scheduled || f.scheduled_arrival || f.datetime_scheduled_arrival || '',
      estimated: f.arrival?.estimated || f.estimated_arrival || '',
      // A landing time is an ACTUAL; it used to be reported as the arrival estimate (F110).
      actual: f.arrival?.actual || f.datetime_landed || '',
    },
    position: null,
    flightId: f.flight_id || f.fr24_id || '',
    previousLeg: !picked.current,
    _raw: f,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const cors = corsHeaders(req);
  for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  if (!process.env.FR24_API_TOKEN) {
    console.error('FR24_API_TOKEN not configured');
    return res.status(500).json({ success: false, error: 'FR24 API not configured' });
  }

  if (!isOfficialFr24Enabled()) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ success: false, error: 'Flight lookup temporarily unavailable' });
  }

  // The input check: United and the United Express partner codes the site's own pages send
  // (src/lib/flight-lookup-checks.js). With the limits enforced (FR24_SUMMARY_LIMIT_MODE=enforce)
  // it runs here, before any outside call (the quota read below included) and before the rate limit.
  // In count mode (the default) the value is not read until after the quota read, as before, and the
  // function answers by the check it applied before, counting only the numbers enforce mode would refuse.
  if (getFr24SummaryLimitMode() === 'enforce') {
    const rawFlight = getQuery(req).flight as string;
    if (!rawFlight) return res.status(400).json({ success: false, error: 'Missing flight parameter' });
    if (!isLookupFlightNumber(normalizeFlightNumber(rawFlight))) {
      return res.status(400).json({ success: false, error: 'Invalid flight number format' });
    }
  }

  // F038: honour the shared cross-instance 402 quota block — this endpoint used to gate solely on
  // the kill switch and kept hitting the paid official API even after another lambda (or
  // schedule.ts) recorded a credit-exhaustion 402. This is the endpoint's only official-API tier,
  // so a block means the same "temporarily unavailable" response as the kill switch.
  if (await isOfficialApiQuotaBlocked()) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ success: false, error: 'Flight lookup temporarily unavailable' });
  }

  // The earlier check, which decides in count mode (in enforce mode the value has already passed the
  // partner check above). It also lets through the two partner shapes it used to refuse, G7 and C5
  // with four digits, which the partner check accepts.
  const rawFlight = getQuery(req).flight as string;
  if (!rawFlight) return res.status(400).json({ success: false, error: 'Missing flight parameter' });
  const flight = normalizeFlightNumber(rawFlight);
  const partnerCheck = isLookupFlightNumber(flight);
  if (!partnerCheck && !isBroadFlightNumberShape(flight)) {
    return res.status(400).json({ success: false, error: 'Invalid flight number format' });
  }
  if (!partnerCheck) countTally.add('refused a flight number');

  // Check cache
  const cacheKey = `fr24:${flight}`;
  const cached = getCached(cacheKey);
  if (cached) observeLookup(req, 'fr24-flight', null, flight, true);
  if (cached) {
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
    return res.status(200).json({ ...cached, cached: true });
  }

  // Rate limit
  if (storedOnly(req, res, 'fr24-flight', flight)) {
    return res.status(429).json({ success: false, error: 'Live lookup deferred', reason: 'STORED_ONLY' });
  }

  if (isRateLimited(req)) {
    return res.status(429).json({ success: false, error: 'Rate limited — max 10 requests/minute' });
  }

  const reply = await sharePaid('fr24-flight', cacheKey, () => loadPaid(flight, cacheKey, getClientIp(req)));
  if (reply.status === 503) res.setHeader('Cache-Control', 'no-store');
  if (reply.status === 200 && reply.body.success) res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
  return res.status(reply.status).json(reply.body);
}

async function loadPaid(flight: string, cacheKey: string, client: string) {
  let credits = 0;
  // The limits on flight-summary calls (api/_cost-state.ts): the shared daily ceiling and the
  // per-address limit. With them enforced (FR24_SUMMARY_LIMIT_MODE=enforce), when either is reached
  // the whole lookup (live call included) answers like the kill switch, which the lookup dialog
  // already shows as a failed lookup. In ceiling mode only the daily ceiling does so, and the answer
  // also says why and when the count resets, so the dialog can say lookups are paused until then (a
  // ceiling of 0 never resets and names neither). In count mode (the default) the call is only
  // counted. The place is held until the summary call is made, and given back if it is not.
  const refusal: { refusedBy?: 'ceiling' | 'address'; resetsAt?: string } = {};
  const booking = await reserveFr24SummaryCall(client, refusal);
  if (!booking) {
    return { status: 503, body: { success: false, error: 'Flight lookup temporarily unavailable', ...fr24SummaryPausedFields(refusal) }, credits };
  }

  try {
    // Shared deadline for this handler. Both fr24Fetch calls (live + summary)
    // share the same budget, so a slow first call shortens the second rather
    // than doubling the user-facing wait.
    const handlerDeadline = Date.now() + 18_000;

    // 1. Try live positions first
    let flightData: any = null;
    let source = 'live';

    const liveResp = await fr24Fetch(LIVE_PATH, { flights: flight }, handlerDeadline);
    if (liveResp.ok) {
      const liveData = await liveResp.json();
      credits += measured('live-position', liveResp.status, liveData);
      console.log(`FR24 live response for ${flight}: status=${liveResp.status}, entries=${liveData?.data?.length || 0}`);
      flightData = normalizeLiveResponse(liveData, flight);
    } else {
      measured('live-position', liveResp.status);
      const body = await liveResp.text().catch(() => '');
      console.error(`FR24 live error for ${flight}: status=${liveResp.status} ${body.slice(0, 200)}`);
      if (liveResp.status === 402) recordOfficialApi402(body || 'fr24-flight live 402');
    }

    // 2. Also try flight summary for departure times. live-full carries only `eta`, never a
    // departure time, so for a real live row this top-up always runs.
    const liveHasTimes = flightData && (flightData.departure?.scheduled || flightData.departure?.actual || flightData.arrival?.scheduled);
    if (!flightData || !liveHasTimes) {
      const now = new Date();
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000); // 24h ago
      const to = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24h ahead
      const summaryResp = await fr24Fetch(
        SUMMARY_PATH,
        {
          flights: flight,
          flight_datetime_from: fr24Datetime(from),
          flight_datetime_to: fr24Datetime(to),
        },
        handlerDeadline
      );
      booking.settle(summaryResp.status); // counted once FR24 answers; a 5xx gives the place back
      if (summaryResp.ok) {
        const summaryData = await summaryResp.json();
        credits += measured('fr24-flight', summaryResp.status, summaryData);
        console.log(`FR24 summary response for ${flight}: status=${summaryResp.status}, entries=${summaryData?.data?.length || 0}`);
        const summaryFlight = normalizeSummaryResponse(summaryData, flight);
        if (flightData && summaryFlight && !summaryFlight.previousLeg) {
          // Merge: keep live position data, fill in times from summary — but only from a CURRENT
          // summary leg; an earlier day's takeoff is not this flight's departure.
          source = 'live+summary';
          if (!flightData.departure.scheduled && summaryFlight.departure.scheduled) flightData.departure.scheduled = summaryFlight.departure.scheduled;
          if (!flightData.departure.actual && summaryFlight.departure.actual) flightData.departure.actual = summaryFlight.departure.actual;
          if (!flightData.arrival.scheduled && summaryFlight.arrival.scheduled) flightData.arrival.scheduled = summaryFlight.arrival.scheduled;
          if (!flightData.arrival.estimated && summaryFlight.arrival.estimated) flightData.arrival.estimated = summaryFlight.arrival.estimated;
        } else if (!flightData && summaryFlight) {
          // A previousLeg answer stays: the client labels it "last operated <date>" (F0).
          source = 'summary';
          flightData = summaryFlight;
        }
      } else {
        measured('fr24-flight', summaryResp.status);
        const body = await summaryResp.text().catch(() => '');
        console.error(`FR24 summary error for ${flight}: status=${summaryResp.status} ${body.slice(0, 200)}`);
        if (summaryResp.status === 402) recordOfficialApi402(body || 'fr24-flight summary 402');
      }
    }

    booking.release(); // no effect once counted: only a summary call not made is given back

    if (!flightData) {
      return { status: 404, body: { success: false, error: `No data found for ${flight}` }, credits };
    }

    // Remove raw debug data from client response
    const { _raw, ...cleanFlight } = flightData;

    // F048: the live tier returns whichever leg of this flight number is CURRENTLY
    // squawking (any date/route), and the summary tier takes flights[0] from a ±24h
    // window — neither guarantees the leg the user meant. Surface a label the client
    // can disclaim with, plus the leg's own date, so the modal isn't silently
    // authoritative. Label only — no ranking change.
    const liveLeg = source === 'live' || source === 'live+summary';
    const previousLeg = Boolean(cleanFlight.previousLeg);
    delete cleanFlight.previousLeg;
    const legDate = cleanFlight.departure?.scheduled || cleanFlight.departure?.actual
      || cleanFlight.arrival?.scheduled || cleanFlight.arrival?.estimated || '';

    const result = {
      success: true,
      flight: cleanFlight,
      source: `fr24-official-${source}`,
      liveLeg,
      legDate,
      // No leg of this flight number is flying or has just landed: this is the most recent one
      // that operated (often yesterday's), shown as history rather than as the flight (F0).
      previousLeg,
      cached: false,
    };

    setCache(cacheKey, result);
    return { status: 200, body: result, credits };
  } catch (e: any) {
    measured('fr24-flight', 0);
    booking.release();
    console.error('FR24 flight lookup error:', e);
    if (e.name === 'AbortError') return { status: 504, body: { success: false, error: 'FR24 API timeout' }, credits };
    return { status: 502, body: { success: false, error: 'FR24 API unavailable' }, credits };
  }
}
