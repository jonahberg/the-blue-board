// Aircraft History API — Fetch recent flight segments for a tail number
// Usage: /api/aircraft-history?reg=N12345
//
// Uses FR24 Official API flight-summary endpoint with the `registrations` parameter
// Returns the last 5 flight segments for the aircraft within a 36-hour window

import type { VercelRequest, VercelResponse } from './_types.js';
import { getQuery } from './_query.js';
import { storedOnly } from './_lookup-traffic.js';
import { measured, sharePaid } from './_share-paid.js';
import { observeLookup } from './_traffic-policy.js';
import { createRateLimiter, getClientIp } from './_rate-limit.js';
import { isOfficialFr24Enabled, isOfficialApiQuotaBlocked, recordOfficialApi402, fr24Datetime } from './_official-fr24.js';
import { icaoToIata } from '../src/lib/airport-metadata.js';
import { isBroadRegistrationShape, isUsRegistration } from '../src/lib/flight-lookup-checks.js';
import { fr24SummaryPausedFields, getFr24SummaryLimitMode, reserveFr24SummaryCall } from './_cost-state.js';
import { createCountTally } from '../src/lib/count-tally.js';

const isRateLimited = createRateLimiter('aircraft-history', 15);

// Count mode (FR24_SUMMARY_LIMIT_MODE unset): what enforce mode would have done differently, counted
// and logged at most once a minute (src/lib/count-tally.js).
let countTally = createCountTally('aircraft-history');

/** Test seam: start the count-mode tally afresh. Production never calls it. */
export function __resetAircraftHistoryCountTallyForTests(): void {
  countTally = createCountTally('aircraft-history');
}

const FR24_BASE = 'https://fr24api.flightradar24.com';
const SUMMARY_PATH = '/api/flight-summary/light';
const API_VERSION = 'v1';

// 5-minute cache — historical data doesn't change fast
const cache = new Map<string, { data: any; ts: number }>();
const CACHE_TTL_MS = 5 * 60_000;

function getCached(key: string): any | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) { cache.delete(key); return null; }
  return entry.data;
}

function setCache(key: string, data: any): void {
  if (cache.size > 100) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { data, ts: Date.now() });
}

interface NormalizedSegment {
  flightNumber: string;
  origin: string;
  destination: string;
  status: string;
  departure: { scheduled: string; actual: string };
  arrival: { scheduled: string; actual: string; estimated: string };
  delayMin: number | null;
}

export function normalizeSegments(data: any): NormalizedSegment[] {
  const flights = data?.data || [];
  if (!flights.length) return [];

  return flights.map((f: any) => {
    // The live FR24 /api/flight-summary/light response is FLAT (orig_icao / dest_icao /
    // datetime_takeoff / datetime_scheduled_departure) — the same endpoint schedule.ts
    // (normalizeSummaryFlight) and flight-times.ts parse. Read those flat fields too or every
    // real segment is silently dropped by the origin/destination filter below.
    const depSched = f.departure?.scheduled || f.scheduled_departure || f.datetime_scheduled_departure || '';
    const depActual = f.departure?.actual || f.actual_departure || f.datetime_takeoff || '';
    const arrSched = f.arrival?.scheduled || f.scheduled_arrival || f.datetime_scheduled_arrival || '';
    const arrActual = f.arrival?.actual || f.actual_arrival || f.datetime_landed || '';
    const arrEst = f.arrival?.estimated || f.estimated_arrival || f.datetime_estimated_arrival || '';

    // Compute departure delay in minutes
    let delayMin: number | null = null;
    if (depSched && depActual) {
      const schedMs = new Date(depSched).getTime();
      const actualMs = new Date(depActual).getTime();
      if (!isNaN(schedMs) && !isNaN(actualMs)) {
        delayMin = Math.round((actualMs - schedMs) / 60000);
      }
    }

    // Determine status. FR24's flight-summary/light body has NO status field, so every segment
    // used to read 'unknown' in My Flights' Aircraft Journey (live audit Sep 28 2026, D8): derive
    // it from what the body does carry — a landing time or a take-off. Closing a track alone proves neither.
    let status = f.status
      || (f.datetime_landed || arrActual ? 'landed'
        : f.flight_ended === true ? 'unknown'
        : depActual ? 'en-route'
          : 'unknown');
    if (typeof status === 'string') status = status.toLowerCase();

    return {
      flightNumber: f.flight_iata || f.flight_number?.iata || f.flight || f.callsign || '',
      origin: f.origin?.iata || f.airport?.origin?.code?.iata || f.orig_iata || icaoToIata(f.orig_icao || f.origin?.icao || ''),
      destination: f.destination?.iata || f.airport?.destination?.code?.iata || f.dest_iata || icaoToIata(f.dest_icao_actual || f.dest_icao || f.destination?.icao || ''),
      status,
      departure: { scheduled: depSched, actual: depActual },
      arrival: { scheduled: arrSched, actual: arrActual, estimated: arrEst },
      delayMin,
    };
  })
  .filter((s: NormalizedSegment) => s.origin && s.destination) // Drop segments with missing airports
  .sort((a: NormalizedSegment, b: NormalizedSegment) => {
    // Sort by departure time descending (most recent first)
    const tA = new Date(a.departure.actual || a.departure.scheduled || 0).getTime();
    const tB = new Date(b.departure.actual || b.departure.scheduled || 0).getTime();
    return tB - tA;
  })
  .slice(0, 5); // Return up to 5 segments
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const origin = req.headers?.origin || '';
  const allowed = origin === 'https://theblueboard.co' || /^http:\/\/localhost(:\d+)?$/.test(origin as string);
  res.setHeader('Access-Control-Allow-Origin', allowed ? origin : 'https://theblueboard.co');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  if (!process.env.FR24_API_TOKEN) {
    return res.status(500).json({ success: false, error: 'FR24 API not configured' });
  }

  if (!isOfficialFr24Enabled()) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ success: false, error: 'Aircraft history temporarily unavailable' });
  }

  // The input check: the dashboard only ever asks about a US registration
  // (src/lib/flight-lookup-checks.js). With the limits enforced (FR24_SUMMARY_LIMIT_MODE=enforce) it
  // runs here, before any outside call (the quota read below included). In count mode (the default)
  // the value is not read until after the quota read, as before, and the function answers by the
  // check it applied before, counting only the registrations enforce mode would refuse.
  const readReg = () => ((getQuery(req).reg as string) || '').trim().toUpperCase().replace(/-/g, '');
  const enforce = getFr24SummaryLimitMode() === 'enforce';
  if (enforce) {
    const early = readReg();
    if (!early || !isUsRegistration(early)) {
      return res.status(400).json({ success: false, error: 'Invalid registration format' });
    }
  }

  // F038: honour the shared cross-instance 402 quota block — this endpoint used to gate solely on
  // the kill switch and kept hitting the paid official API even after another lambda recorded a
  // credit-exhaustion 402. This is the endpoint's only official-API tier.
  if (await isOfficialApiQuotaBlocked()) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ success: false, error: 'Aircraft history temporarily unavailable' });
  }

  // Count mode: the earlier check alone decides, exactly as before (it also refuses the shortest US
  // registrations, which the US check accepts).
  const reg = readReg();
  if (!enforce) {
    if (!reg || !isBroadRegistrationShape(reg)) {
      return res.status(400).json({ success: false, error: 'Invalid registration format' });
    }
    if (!isUsRegistration(reg)) countTally.add('refused a registration');
  }

  // Check cache
  const cacheKey = `history:${reg}`;
  const cached = getCached(cacheKey);
  if (cached) observeLookup(req, 'aircraft-history', null, reg, true);
  if (cached) {
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    return res.status(200).json({ ...cached, cached: true });
  }

  if (storedOnly(req, res, 'aircraft-history', reg)) {
    return res.status(429).json({ success: false, error: 'Live lookup deferred', reason: 'STORED_ONLY' });
  }

  if (isRateLimited(req)) {
    return res.status(429).json({ success: false, error: 'Rate limited — try again shortly' });
  }

  const reply = await sharePaid('aircraft-history', cacheKey, () => loadPaid(reg, cacheKey, getClientIp(req)));
  if (reply.status === 503) res.setHeader('Cache-Control', 'no-store');
  if (reply.status === 200 && reply.body.success) res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  return res.status(reply.status).json(reply.body);
}

async function loadPaid(reg: string, cacheKey: string, client: string) {
  let credits = 0;
  // The limits on flight-summary calls (api/_cost-state.ts): the shared daily ceiling and the
  // per-address limit (the same address as the rate limit above). With them enforced
  // (FR24_SUMMARY_LIMIT_MODE=enforce), when either is reached this answers like the kill switch;
  // My Flights already shows that as "history unavailable". In ceiling mode only the daily ceiling
  // does so, and the answer also says why and when the count resets. In count mode (the default)
  // the call is only counted.
  const refusal: { refusedBy?: 'ceiling' | 'address'; resetsAt?: string } = {};
  const booking = await reserveFr24SummaryCall(client, refusal);
  if (!booking) {
    return { status: 503, body: { success: false, error: 'Aircraft history temporarily unavailable', ...fr24SummaryPausedFields(refusal) }, credits };
  }

  try {
    const now = new Date();
    const from = new Date(now.getTime() - 36 * 60 * 60 * 1000); // 36h ago
    const to = new Date(now.getTime() + 6 * 60 * 60 * 1000); // 6h ahead

    const url = new URL(FR24_BASE + SUMMARY_PATH);
    url.searchParams.set('registrations', reg); // FR24 filter name is `registrations` (was `regs` → 400 "None of the required fields were provided")
    url.searchParams.set('flight_datetime_from', fr24Datetime(from));
    url.searchParams.set('flight_datetime_to', fr24Datetime(to));

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const resp = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        'Authorization': `Bearer ${process.env.FR24_API_TOKEN}`,
        'Accept': 'application/json',
        'Accept-Version': API_VERSION,
        'User-Agent': 'TheBlueBoardDashboard/1.0 (https://theblueboard.co)',
      },
    });
    clearTimeout(timeout);
    booking.settle(resp.status); // counted once FR24 answers; a 5xx gives the place back

    if (!resp.ok) {
      measured('aircraft-history', resp.status);
      const text = await resp.text().catch(() => '');
      console.error(`FR24 aircraft history error for ${reg}: status=${resp.status} ${text.slice(0, 200)}`);
      if (resp.status === 402) recordOfficialApi402(text || 'aircraft-history 402');
      // Echo the upstream status so the failure is diagnosable from the response
      // alone (e.g. 402/403 = credit-blocked vs 5xx = outage). The frontend only
      // reads `success`, so this extra field is inert for consumers.
      //
      // A BILLING/auth/rate decline (402 credit-blocked, 403 forbidden, 429 throttled) is not a
      // gateway fault — answering 5xx for it violates HTTP semantics, is the only 5xx class this
      // service emits in prod, and would trip any 5xx uptime canary. Map those to 200 + success:false
      // (the frontend degrades identically); reserve 502 for a genuine upstream 5xx / outage.
      const billingDeclined = resp.status === 402 || resp.status === 403 || resp.status === 429;
      return { status: billingDeclined ? 200 : 502,
        body: { success: false, error: 'FR24 API error', upstreamStatus: resp.status }, credits };
    }

    const data = await resp.json();
    credits = measured('aircraft-history', resp.status, data);
    const segments = normalizeSegments(data);

    const result = { success: true, reg, segments };
    setCache(cacheKey, result);
    return { status: 200, body: result, credits };
  } catch (e: any) {
    measured('aircraft-history', 0);
    booking.release(); // no answer (network error, timeout): not counted; no effect once counted
    console.error('Aircraft history error:', e);
    if (e.name === 'AbortError') return { status: 504, body: { success: false, error: 'FR24 API timeout' }, credits };
    return { status: 502, body: { success: false, error: 'FR24 API unavailable' }, credits };
  }
}
