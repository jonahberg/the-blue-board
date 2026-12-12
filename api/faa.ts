import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { waitUntil } from '@vercel/functions';
import type { VercelRequest, VercelResponse } from './_types.js';
import { createRateLimiter } from './_rate-limit.js';
import { __resetFaaLastGoodForTests, loadStoredFaaAnswer, storeFaaAnswer } from './_faa-last-good.js';
import { FAA_LAST_GOOD_MAX_AGE_MS, pickFaaLastGood } from '../src/lib/faa-last-good.js';
import { isWholeAirportClosure } from '../src/lib/ops-health.js';
import { programEndMs } from '../src/lib/faa-freshness.js';

const isRateLimited = createRateLimiter('faa', 60);

// --- Types ---

interface FAAProgram {
  type: 'ground_stop' | 'ground_delay' | 'departure_delay' | 'arrival_delay' | 'closure';
  reason: string;
  avgDelay?: number | null;
  minDelay?: number | null;
  maxDelay?: number | null;
  endTime?: string | null;
  trend?: string | null;
  probabilityOfExtension?: string | null;
  advisoryUrl?: string | null;
  center?: string | null;
}

interface FAARunwayConfig {
  arrivalRunways: string;
  departureRunways: string;
  arrivalRate: number;
}

interface FAAAirport {
  airportCode: string;
  programs: FAAProgram[];
  runwayConfig?: FAARunwayConfig | null;
  deicing: boolean;
  notam?: string | null;
  groundStop: boolean;
  groundDelay: boolean;
  departureDelay: boolean;
  arrivalDelay: boolean;
  closure: boolean;
  avgDelay: number | null;
  minDelay: number | null;
  maxDelay: number | null;
  // Legacy compat: flat delays array for existing client code
  delays: { reason: string; type: string; avgDelay?: number | null; minDelay?: number | null; maxDelay?: number | null; trend?: string | null; endTime?: string | null }[];
}

// --- Helpers ---

/** Parse numeric minutes from strings like "31 minutes", "5 hours and 45 minutes", or plain numbers */
export function parseDelayMinutes(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? Math.round(val) : null;
  const s = String(val).trim();
  if (!s) return null;
  // Try plain number first
  const plain = Number(s);
  if (Number.isFinite(plain)) return Math.round(plain);
  // Parse "X hours and Y minutes" or "X minutes"
  let total = 0;
  const hours = s.match(/(\d+)\s*hour/i);
  const mins = s.match(/(\d+)\s*min/i);
  if (hours) total += parseInt(hours[1], 10) * 60;
  if (mins) total += parseInt(mins[1], 10);
  return total > 0 ? total : null;
}

function safeUrl(url: unknown): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  return trimmed.startsWith('https://') ? trimmed : null;
}

function str(val: unknown): string {
  return val != null ? String(val).trim() : '';
}

// --- JSON path: /api/airport-events ---

function parseJsonResponse(data: any[]): FAAAirport[] {
  const results: FAAAirport[] = [];

  for (const airport of data) {
    const code = str(airport.airportId);
    if (!code) continue;

    const programs: FAAProgram[] = [];
    let worstAvg: number | null = null;
    let worstMin: number | null = null;
    let worstMax: number | null = null;

    // Ground Stop
    if (airport.groundStop) {
      const gs = airport.groundStop;
      programs.push({
        type: 'ground_stop',
        reason: str(gs.impactingCondition),
        endTime: str(gs.endTime) || null,
        probabilityOfExtension: str(gs.probabilityOfExtension) || null,
        advisoryUrl: safeUrl(gs.advisoryUrl),
        center: str(gs.center) || null,
      });
    }

    // Ground Delay
    if (airport.groundDelay) {
      const gd = airport.groundDelay;
      const avg = parseDelayMinutes(gd.avgDelay);
      const max = parseDelayMinutes(gd.maxDelay);
      if (avg !== null) worstAvg = Math.max(worstAvg ?? 0, avg);
      if (max !== null) worstMax = Math.max(worstMax ?? 0, max);
      programs.push({
        type: 'ground_delay',
        reason: str(gd.impactingCondition),
        avgDelay: avg,
        maxDelay: max,
        endTime: str(gd.endTime) || null,
        advisoryUrl: safeUrl(gd.advisoryUrl),
        center: str(gd.center) || null,
      });
    }

    // Arrival Delay
    if (airport.arrivalDelay) {
      const ad = airport.arrivalDelay;
      const min = parseDelayMinutes(ad.arrivalDeparture?.min);
      const max = parseDelayMinutes(ad.arrivalDeparture?.max);
      if (min !== null) worstMin = Math.max(worstMin ?? 0, min);
      if (max !== null) worstMax = Math.max(worstMax ?? 0, max);
      programs.push({
        type: 'arrival_delay',
        reason: str(ad.reason),
        minDelay: min,
        maxDelay: max,
        trend: str(ad.arrivalDeparture?.trend) || str(ad.trend) || null,
      });
    }

    // Departure Delay
    if (airport.departureDelay) {
      const dd = airport.departureDelay;
      const min = parseDelayMinutes(dd.arrivalDeparture?.min);
      const max = parseDelayMinutes(dd.arrivalDeparture?.max);
      const avg = parseDelayMinutes(dd.averageDelay);
      if (avg !== null) worstAvg = Math.max(worstAvg ?? 0, avg);
      if (min !== null) worstMin = Math.max(worstMin ?? 0, min);
      if (max !== null) worstMax = Math.max(worstMax ?? 0, max);
      programs.push({
        type: 'departure_delay',
        reason: str(dd.reason),
        avgDelay: avg,
        minDelay: min,
        maxDelay: max,
        trend: str(dd.arrivalDeparture?.trend) || str(dd.trend) || null,
      });
    }

    // Airport Closure
    if (airport.airportClosure) {
      const ac = airport.airportClosure;
      programs.push({
        type: 'closure',
        reason: str(ac.reason || ac.simpleText),
      });
    }

    // Runway Config
    let runwayConfig: FAARunwayConfig | null = null;
    if (airport.airportConfig && airport.airportConfig.arrivalRate > 0) {
      runwayConfig = {
        arrivalRunways: str(airport.airportConfig.arrivalRunwayConfig),
        departureRunways: str(airport.airportConfig.departureRunwayConfig),
        arrivalRate: Number(airport.airportConfig.arrivalRate) || 0,
      };
    }

    // De-icing
    const deicing = airport.deicing != null && airport.deicing !== false;

    // NOTAM (freeForm)
    const notam = airport.freeForm ? str(airport.freeForm.text || airport.freeForm.simpleText) || null : null;

    // Build legacy flat delays array for backward compat
    // Include per-program timing fields that existing UI code reads
    const delays = programs.map(p => ({
      reason: p.reason || p.type,
      type: p.type,
      avgDelay: p.avgDelay ?? null,
      minDelay: p.minDelay ?? null,
      maxDelay: p.maxDelay ?? null,
      trend: p.trend ?? null,
      endTime: p.endTime ?? null,
    }));

    results.push({
      airportCode: code,
      programs,
      runwayConfig,
      deicing,
      notam,
      groundStop: programs.some(p => p.type === 'ground_stop'),
      groundDelay: programs.some(p => p.type === 'ground_delay'),
      departureDelay: programs.some(p => p.type === 'departure_delay'),
      arrivalDelay: programs.some(p => p.type === 'arrival_delay'),
      closure: programs.some(p => p.type === 'closure'),
      avgDelay: worstAvg,
      minDelay: worstMin,
      maxDelay: worstMax,
      delays,
    });
  }

  return results;
}

function validateJsonResponse(data: unknown): data is any[] {
  if (!Array.isArray(data)) return false;
  if (data.length === 0) return true; // Empty is valid (no active events)
  // Spot-check first element has expected shape
  const first = data[0];
  return typeof first === 'object' && first !== null && 'airportId' in first;
}

// --- XML fallback path: /api/airport-status-information ---
// The document repeats <Delay_type> blocks, each a <Name> and one list (the real feed, Dec 12 2026):
//   Ground_Delay_List > Ground_Delay: ARPT, Reason, Avg, Max
//   Arrival_Departure_Delay_List > Delay: ARPT, Reason, Arrival_Departure Type="Arrival|Departure" (Min, Max, Trend)
//   Airport_Closure_List > Airport: ARPT, Reason (the NOTAM), Start, Reopen
//   Ground_Stop_List: ARPT, Reason, End_Time. No captured document has held one yet, so the entries of
//   every list are read by content (whatever in the list names an airport), not by element name.
// Until Dec 12 2026 the reader expected `Delay_type.Ground_Delay.Delay`, a layout the FAA does not send,
// and answered `[]` while the XML listed a ground delay program at Newark. It now gives what the JSON
// path gives for the same moment, less what only the JSON source has (runway configuration, de-icing,
// a delay program's end time and advisory, a departure delay's average, a ground stop's end time
// unless it is an absolute time).

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  allowBooleanAttributes: true,
  parseTagValue: true,
  trimValues: true,
});

const XML_LISTS = ['Ground_Delay_List', 'Ground_Stop_List', 'Arrival_Departure_Delay_List', 'Airport_Closure_List'] as const;

/** A NOTAM closing the whole airport, in its plain form: the closure words, then nothing but the
 *  NOTAM's own validity ("!BUF 12/045 BUF AD AP CLSD 2612121500-2612121700", "… AD AP CLSD", "…-PERM").
 *  Anything else after them makes the entry a notice: a class of traffic ("CLSD TO NON SKED TRANSIENT
 *  GA ACFT …", "CLSD HEL", "CLSD FOR ACFT WITH WINGSPAN …"), set hours ("CLSD DLY 0700-1300"), an
 *  exception or a permission note. The JSON source lists the general-aviation ones as a notice
 *  (`freeForm`), never as a closure (Dec 12 2026). A reason the reader cannot place, a runway closure
 *  or an empty one is a notice too.
 *
 *  A choice, made knowingly: a real whole-airport closure that states its purpose ("AD AP CLSD SNOW
 *  REMOVAL …", "AD AP CLSD DUE TO WX …") is also listed as a notice on this backup path, not as a
 *  closure, because the words after "CLSD" cannot tell a purpose from a partial closure and a false
 *  "closed" paints a hub red. Closures normally reach the page from the JSON source; before Dec 2026
 *  this path showed nothing at all. Do not widen this rule without a way to tell the two apart. */
const WHOLE_AIRPORT_CLOSED = /^(?:!\S+\s+\S+\s+\S+\s+)?(?:AD\s+AP|AD|AP)\s+CLSD(?:\s+\d{10}-(?:\d{10}(?:EST)?|PERM))?$/;

/** The notice text as the JSON source gives it: what follows "CLSD", less the NOTAM's validity
 *  ("!EWR 12/069 EWR AD AP CLSD TO … 973-624-1660 2612091452-2612141100" → "TO … 973-624-1660"). */
function closureNotice(notam: string): string {
  const after = notam.match(/\bCLSD\s+(.+)$/)?.[1] ?? notam;
  return after.replace(/\s+\d{10}-(?:\d{10}(?:EST)?|PERM)$/, '').trim() || notam;
}

/** A value element's own text. One carrying attributes parses to an object ({ '#text', '@_…' }), which
 *  read as "[object Object]" (Dec 2026); with no text, or repeated, it is missing, as an absent one is. */
function xmlText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return str(value);
  if (Array.isArray(value)) return '';
  return str((value as any)['#text']);
}

/** The entries of one list, each naming an airport; [] for an empty list; null when any entry names
 *  none. An attribute on the list element (`@_…`) is not an entry. */
function xmlListEntries(list: unknown): any[] | null {
  if (list === '' || list === null || list === undefined) return [];
  if (typeof list !== 'object') return null;
  const entries = Object.entries(list).filter(([key]) => !key.startsWith('@_')).flatMap(([, v]) => toArray(v as any));
  return entries.every((e) => e && typeof e === 'object' && xmlText(e.ARPT)) ? entries : null;
}

/** How many airports (ARPT elements) a parsed document names, wherever they sit. */
function countXmlAirports(node: unknown): number {
  if (Array.isArray(node)) return node.reduce((n: number, v) => n + countXmlAirports(v), 0);
  if (!node || typeof node !== 'object') return 0;
  let n = 0;
  for (const [key, value] of Object.entries(node)) n += key === 'ARPT' ? (Array.isArray(value) ? value.length : 1) : countXmlAirports(value);
  return n;
}

/** null when the body is not an FAA status document the reader can read in full: malformed or cut
 *  off, an HTML block page, a root with no report time, or any airport it names in a place or a form
 *  this reader does not know. That is a failed fetch, never "no delays anywhere". A report with no
 *  Delay_type block is a real quiet moment: []. */
function parseXmlFallback(body: string): FAAAirport[] | null {
  // A byte-order mark or whitespace before the XML declaration says nothing (the validator rejects a
  // declaration that is not first).
  const xml = body.replace(/^\uFEFF/, '').trimStart();
  // A cut-off body still parses into part of a document; only a whole one is read.
  if (XMLValidator.validate(xml) !== true) {
    console.warn('FAA XML fallback returned a malformed or incomplete document');
    return null;
  }
  let parsed: any;
  try {
    parsed = xmlParser.parse(xml);
  } catch (parseErr: any) {
    console.warn('FAA XML parse error:', parseErr.message);
    return null;
  }
  const root = parsed?.AIRPORT_STATUS_INFORMATION;
  if (!root || typeof root !== 'object' || !xmlText(root.Update_Time)) {
    console.warn('FAA XML fallback returned a document that is not an airport status report');
    return null;
  }

  // Collect all programs (and the notices that are not programs) by airport, then build FAAAirport objects
  const byAirport = new Map<string, { programs: FAAProgram[]; notam: string | null }>();

  function ensure(code: string): { programs: FAAProgram[]; notam: string | null } {
    if (!byAirport.has(code)) byAirport.set(code, { programs: [], notam: null });
    return byAirport.get(code)!;
  }

  let read = 0;
  for (const block of toArray(root.Delay_type)) {
    if (!block || typeof block !== 'object') return null;
    for (const list of XML_LISTS) {
      if (!(list in block)) continue;
      const entries = xmlListEntries((block as any)[list]);
      if (!entries) {
        console.warn(`FAA XML fallback: ${list} has an entry with no airport`);
        return null;
      }
      for (const entry of entries) {
        read++;
        const at = ensure(xmlText(entry.ARPT));
        const reason = xmlText(entry.Reason);
        if (list === 'Ground_Delay_List') {
          at.programs.push({ type: 'ground_delay', reason, avgDelay: parseDelayMinutes(xmlText(entry.Avg)), maxDelay: parseDelayMinutes(xmlText(entry.Max)) });
        } else if (list === 'Ground_Stop_List') {
          // Only an absolute time, as the JSON path's: a bare clock ("1500", "3:00 pm PST") has no date,
          // and one reader (delay-explain-facts.js toEpochSec) would take "1500" for a moment in 1970.
          const end = xmlText(entry.End_Time) || xmlText(entry.EndTime);
          at.programs.push({ type: 'ground_stop', reason, endTime: programEndMs(end) !== null ? end : null });
        } else if (list === 'Arrival_Departure_Delay_List') {
          const legs = toArray(entry.Arrival_Departure);
          if (legs.length === 0) return null;
          for (const leg of legs) {
            const kind = str((leg as any)?.['@_Type']).toLowerCase();
            if (kind !== 'arrival' && kind !== 'departure') {
              console.warn(`FAA XML fallback: a delay at ${xmlText(entry.ARPT)} is neither arrival nor departure`);
              return null;
            }
            at.programs.push({
              type: kind === 'departure' ? 'departure_delay' : 'arrival_delay',
              reason,
              minDelay: parseDelayMinutes(xmlText((leg as any).Min)),
              maxDelay: parseDelayMinutes(xmlText((leg as any).Max)),
              trend: xmlText((leg as any).Trend) || null,
            });
          }
        } else if (WHOLE_AIRPORT_CLOSED.test(reason) && isWholeAirportClosure(reason)) {
          // Judged on the whole NOTAM, before it is cut.
          at.programs.push({ type: 'closure', reason: reason.split(' ').slice(0, 8).join(' ') });
        } else {
          // Anything but the plain form (WHOLE_AIRPORT_CLOSED): a notice, as the JSON source gives the
          // general-aviation ones (the last one wins).
          const notice = closureNotice(reason);
          if (notice) at.notam = notice;
        }
      }
    }
  }
  // An airport named anywhere this reader did not read (an unknown list, a renamed block) means the
  // layout has changed: not understood, so not "nothing there".
  if (read !== countXmlAirports(root)) {
    console.warn('FAA XML fallback names airports in a layout this reader does not know');
    return null;
  }

  // Build FAAAirport objects from grouped programs
  const results: FAAAirport[] = [];
  for (const [code, { programs, notam }] of byAirport) {
    let worstAvg: number | null = null;
    let worstMin: number | null = null;
    let worstMax: number | null = null;
    for (const p of programs) {
      if (p.avgDelay != null) worstAvg = Math.max(worstAvg ?? 0, p.avgDelay);
      if (p.minDelay != null) worstMin = Math.max(worstMin ?? 0, p.minDelay);
      if (p.maxDelay != null) worstMax = Math.max(worstMax ?? 0, p.maxDelay);
    }

    results.push({
      airportCode: code,
      programs,
      runwayConfig: null, // Not available in XML
      deicing: false,     // Not available in XML
      notam,
      groundStop: programs.some(p => p.type === 'ground_stop'),
      groundDelay: programs.some(p => p.type === 'ground_delay'),
      departureDelay: programs.some(p => p.type === 'departure_delay'),
      arrivalDelay: programs.some(p => p.type === 'arrival_delay'),
      closure: programs.some(p => p.type === 'closure'),
      avgDelay: worstAvg,
      minDelay: worstMin,
      maxDelay: worstMax,
      delays: programs.map(p => ({
        reason: p.reason || p.type, type: p.type,
        avgDelay: p.avgDelay ?? null, minDelay: p.minDelay ?? null,
        maxDelay: p.maxDelay ?? null, trend: p.trend ?? null, endTime: p.endTime ?? null,
      })),
    });
  }

  return results;
}

// --- Cached hub-disruption lookup (internal server consumers) ---
// api/schedule.ts (board meta.hubDisruptionMinutes) and api/cron/warm-schedules.ts (IROPS-aware
// warm priority) need "does hub X currently have an active FAA program, and how bad is it?"
// WITHOUT adding an upstream FAA call per board request. This reuses the same nasstatus JSON
// endpoint the handler above fetches, behind a small in-memory TTL cache with in-flight dedupe.

// 10-minute TTL (positive AND negative): fresh enough for grace/warm decisions (FAA programs run
// for hours), cheap enough that a board-serving lambda fetches FAA at most once per 10 minutes.
// Deliberately generous so serve paths are effectively fetch-free after the first lookup.
const FAA_DISRUPTION_CACHE_TTL_MS = 10 * 60 * 1000;
const FAA_DISRUPTION_NEGATIVE_TTL_MS = 10 * 60 * 1000;
const FAA_DISRUPTION_FETCH_TIMEOUT_MS = 5000;

let disruptionCache: { byAirport: Map<string, number>; expires: number } | null = null;
let disruptionInFlight: Promise<Map<string, number>> | null = null;

/** Test-only: clear the disruption cache so tests control the fetch outcome. */
export function __resetFaaDisruptionCacheForTests(): void {
  disruptionCache = null;
  disruptionInFlight = null;
}

/**
 * Disruption magnitude for one FAA airport record, in minutes. 0 = no active program.
 * Pure — exported for tests.
 * - "Active" means a real traffic-management PROGRAM: ground stop, ground delay (GDP) or
 *   closure. Routine departure/arrival delay advisories ("departure delays 31-45 min") are
 *   normal-ops noise and deliberately do NOT count — they used to trigger IROPS warm priority
 *   and the extended inference grace, contradicting the documented GDP/GS/closure contract.
 * - Uses the worst published delay figure (avg preferred, then min) of the active programs.
 * - A ground stop or closure with no published figure still means nothing is moving: floor 60.
 * - Any other active program with no published figure gets a nominal 15 so it still reads as
 *   "disrupted" (warm priority) without wildly inflating the departed-inference grace.
 */
export function computeHubDisruptionMinutes(airport: FAAAirport | null | undefined): number {
  if (!airport) return 0;
  const active = airport.groundStop || airport.groundDelay || airport.closure;
  if (!active) return 0;
  const worst = Math.max(airport.avgDelay ?? 0, airport.minDelay ?? 0);
  if (worst > 0) return worst;
  if (airport.groundStop || airport.closure) return 60;
  return 15;
}

async function fetchDisruptionMap(): Promise<Map<string, number>> {
  const byAirport = new Map<string, number>();
  try {
    // The timer covers the BODY READ as well as the headers, as getFaaUpstream's does. It used to
    // be cleared as soon as fetch() resolved, so an upstream that sent its headers and then stalled
    // left `upstream.json()` unbounded — and this runs inside waitUntil on /api/schedule, so a
    // stalled body held the invocation open until the platform killed it at maxDuration (the likely
    // cause of the Nov 7 2026 function timeout). Aborting the controller errors the body stream.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FAA_DISRUPTION_FETCH_TIMEOUT_MS);
    let json: unknown;
    try {
      const upstream = await fetch('https://nasstatus.faa.gov/api/airport-events', { signal: controller.signal });
      if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
      json = await upstream.json();
    } finally {
      // finally: a rejected fetch or body read must not leave the abort timer holding the controller.
      clearTimeout(timeout);
    }
    if (!validateJsonResponse(json)) throw new Error('schema validation failed');
    for (const airport of parseJsonResponse(json)) {
      const minutes = computeHubDisruptionMinutes(airport);
      if (minutes > 0) byAirport.set(airport.airportCode.toUpperCase(), minutes);
    }
    disruptionCache = { byAirport, expires: Date.now() + FAA_DISRUPTION_CACHE_TTL_MS };
  } catch (e: any) {
    console.warn('FAA disruption lookup failed (treating all hubs as undisrupted):', e?.message || e);
    // Negative-cache the empty map briefly so a dead FAA endpoint doesn't add a fetch per board.
    disruptionCache = { byAirport, expires: Date.now() + FAA_DISRUPTION_NEGATIVE_TTL_MS };
  }
  return byAirport;
}

/** Cached map of airportCode -> disruption minutes for every airport with an active program. */
export async function getDisruptedAirportsMap(): Promise<Map<string, number>> {
  if (disruptionCache && Date.now() < disruptionCache.expires) return disruptionCache.byAirport;
  if (disruptionInFlight) return disruptionInFlight;
  disruptionInFlight = fetchDisruptionMap().finally(() => { disruptionInFlight = null; });
  return disruptionInFlight;
}

/**
 * Synchronous, never-fetching peek at the cached disruption magnitude for one hub, in minutes.
 * Returns the last-known cached value — even one past its TTL (a slightly stale magnitude beats
 * a false 0 mid-GDP) — or 0 when nothing has been fetched yet. Serve paths use this instead of
 * awaiting getHubDisruptionMinutes so a cache-hit board response never blocks up to 5s on a cold
 * FAA fetch; pair with kickDisruptionRefresh() to warm a cold/expired cache in the background.
 */
export function peekHubDisruptionMinutes(hub: string): number {
  if (!disruptionCache) return 0;
  return disruptionCache.byAirport.get(String(hub || '').toUpperCase()) || 0;
}

/**
 * Start (or join) a background refresh of the disruption map when the cache is cold or expired.
 * Returns the in-flight promise — hand it to waitUntil so the lambda stays alive long enough —
 * or null when the cache is fresh and nothing needs doing. Never rejects: fetchDisruptionMap
 * catches internally and negative-caches failures.
 */
export function kickDisruptionRefresh(): Promise<Map<string, number>> | null {
  if (disruptionCache && Date.now() < disruptionCache.expires) return null;
  if (!disruptionInFlight) {
    disruptionInFlight = fetchDisruptionMap().finally(() => { disruptionInFlight = null; });
  }
  return disruptionInFlight;
}

/** Current FAA disruption magnitude for one hub, in minutes (0 = none / lookup unavailable). */
export async function getHubDisruptionMinutes(hub: string): Promise<number> {
  try {
    const map = await getDisruptedAirportsMap();
    return map.get(String(hub || '').toUpperCase()) || 0;
  } catch {
    return 0;
  }
}

// --- Handler ---

// Track consecutive JSON failures for exponential backoff
let jsonFailCount = 0;
let lastJsonFailTime = 0;

const FAA_UPSTREAM_TIMEOUT_MS = 8000;

// The last answer this process got from FAA, served when both FAA sources fail. On Nov 7 2026
// (05:59–06:04 UTC) nasstatus.faa.gov answered HTTP 403 on both endpoints for about four minutes
// and this handler returned the site's only 502s that week; the last successful /api/faa answer
// in the logs was 23 minutes earlier. A recent real answer, marked stale, beats an error the
// dashboard can only meet by holding what it already has. Thirty minutes covers a gap like Nov 7's:
// FAA programs run for hours, and past this age the honest answer is the error
// (FAA_LAST_GOOD_MAX_AGE_MS, src/lib/faa-last-good.js). The body stays the bare array the client
// reads (an array has nowhere to carry a flag), so staleness travels in the X-BB-FAA-Stale header,
// the age in seconds, as X-BB-Feed-Stale does for /api/fr24-feed.
//
// Kept in memory AND in the database (api/_faa-last-good.ts). Memory alone helped only a warm
// server that had answered before, and with the edge caching /api/faa for five minutes most servers
// that meet an FAA outage are new: on Nov 14 2026 (19:00–19:22 UTC) 25 requests found nothing.
let lastGoodFaa: { airports: FAAAirport[]; at: number } | null = null;

/**
 * How long this server does not ask the FAA again after both sources failed with no recent good answer
 * to serve (Dec 2026). That state used to answer a 200 the edge kept for 60 seconds; its truthful error
 * is not kept at the edge, so this is the limit instead: one pair of FAA requests and one logged error
 * per window. Only the FAA requests are skipped: the last-good lookup (memory, then the stored copy)
 * runs on every request, so an answer another server stores, or a stored read that failed once, is
 * served stale as soon as it can be; with none, the held failure is answered again. A success clears it.
 */
export const FAA_FAILURE_HOLD_MS = 30 * 1000;
let heldFailure: { status: 502 | 504; at: number } | null = null;

/** The error answer for a failure: a 504 for a timeout, else a 502. */
function failureAnswer(res: VercelResponse, status: 502 | 504) {
  if (status === 504) return res.status(504).json({ error: 'Upstream timeout' });
  return res.status(502).json({ error: 'Upstream service unavailable' });
}

/**
 * Test helper: clear the JSON-failure backoff and the last good answer. Without it, a test that
 * makes the JSON source fail leaves the next test skipping JSON for XML it never mocked — the suite
 * passed only in file order. Production never calls this.
 */
export function __resetFaaHandlerForTests(): void {
  jsonFailCount = 0;
  lastJsonFailTime = 0;
  lastGoodFaa = null;
  heldFailure = null;
  __resetFaaLastGoodForTests();
}

/** GET one nasstatus endpoint. The timeout covers the body read as well as the headers. */
async function getFaaUpstream<T>(url: string, read: (r: Response) => Promise<T>): Promise<{ ok: boolean; status: number; body?: T }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FAA_UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(url, { signal: controller.signal });
    if (!upstream.ok) return { ok: false, status: upstream.status };
    return { ok: true, status: upstream.status, body: await read(upstream) };
  } finally {
    clearTimeout(timeout);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const origin = req.headers?.origin || '';
  if (origin && origin !== 'https://theblueboard.co' && !/^http:\/\/localhost(:\d+)?$/.test(origin)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  if (isRateLimited(req)) {
    return res.status(429).json({ error: 'Rate limited — try again shortly' });
  }

  // Within FAA_FAILURE_HOLD_MS of a failure with nothing to serve the FAA is not asked; the last-good
  // lookup below still runs.
  const held = heldFailure && Date.now() - heldFailure.at < FAA_FAILURE_HOLD_MS ? heldFailure : null;

  let airports: FAAAirport[] | null = null;
  // Set when neither source produced a usable answer. A 200 that cannot be believed (an empty body,
  // or an XML document the reader cannot read) is one too: answering it as `[]` told every page
  // "no FAA programs" during a Newark ground delay program (Dec 12 2026).
  let failure: { status: 502 | 504; detail: string } | null = held
    ? { status: held.status, detail: 'FAA not asked again within the hold after a failure' }
    : null;

  try {
    // Try JSON primary with exponential backoff
    const now = Date.now();
    const backoffMs = jsonFailCount > 0
      ? Math.min(1000 * Math.pow(2, jsonFailCount - 1), 8000)
      : 0;
    const skipJson = jsonFailCount > 0 && (now - lastJsonFailTime) < backoffMs;

    if (!held && !skipJson) {
      try {
        const upstream = await getFaaUpstream('https://nasstatus.faa.gov/api/airport-events', (r) => r.json());
        if (upstream.ok) {
          const json = upstream.body;
          if (validateJsonResponse(json)) {
            airports = parseJsonResponse(json);
            jsonFailCount = 0; // Reset on success
          } else {
            console.warn('FAA JSON schema validation failed, falling back to XML');
            jsonFailCount++;
            lastJsonFailTime = now;
          }
        } else {
          console.warn(`FAA JSON primary returned ${upstream.status}, falling back to XML`);
          jsonFailCount++;
          lastJsonFailTime = now;
        }
      } catch (jsonErr: any) {
        console.warn('FAA JSON primary failed:', jsonErr.message || jsonErr);
        jsonFailCount++;
        lastJsonFailTime = now;
      }
    }

    // XML fallback
    if (!held && !airports) {
      console.warn(`FAA using XML fallback (JSON fail count: ${jsonFailCount})`);
      const upstream = await getFaaUpstream('https://nasstatus.faa.gov/api/airport-status-information', (r) => r.text());
      if (!upstream.ok) {
        failure = { status: 502, detail: `XML fallback returned ${upstream.status}` };
      } else if (!upstream.body || !upstream.body.trim()) {
        failure = { status: 502, detail: 'XML fallback returned an empty body' };
      } else {
        airports = parseXmlFallback(upstream.body);
        if (!airports) failure = { status: 502, detail: 'XML fallback returned an unreadable document' };
      }
    }
  } catch (e: any) {
    failure = { status: e?.name === 'AbortError' ? 504 : 502, detail: e?.message || String(e) };
  }

  if (airports) {
    const at = Date.now();
    lastGoodFaa = { airports, at };
    heldFailure = null;
    // After the answer, never in front of it; at most once a minute per server.
    const stored = storeFaaAnswer(airports, at);
    if (stored) waitUntil(stored);
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    res.setHeader('Content-Type', 'application/json');
    return res.status(200).json(airports);
  }

  const detail = failure?.detail || 'no answer';
  // This server's own last good answer first; only when it has none young enough, the stored one.
  let lastGood = pickFaaLastGood([lastGoodFaa], Date.now());
  let from = 'this server';
  if (!lastGood) {
    lastGood = pickFaaLastGood([await loadStoredFaaAnswer()], Date.now());
    if (lastGood) {
      from = 'stored copy';
      // Keep it, so the rest of the outage on this server does not read it again.
      lastGoodFaa = { airports: lastGood.airports as FAAAirport[], at: lastGood.at };
    }
  }
  if (lastGood) {
    const ageMs = lastGood.ageMs;
    const ageSec = Math.round(ageMs / 1000);
    // warn, not error: the caller got a real (flagged) answer.
    console.warn(`FAA upstream unavailable (${detail}); served last-known-good (${ageSec}s old, ${from})`);
    // Short CDN life so the next request tries FAA again, and never past the age limit.
    const shareable = Math.max(0, Math.min(60, Math.floor((FAA_LAST_GOOD_MAX_AGE_MS - ageMs) / 1000)));
    res.setHeader('Cache-Control', shareable > 0 ? `s-maxage=${shareable}` : 'no-store');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-BB-FAA-Stale', String(ageSec));
    return res.status(200).json(lastGood.airports);
  }

  // Inside the hold: the same failure, already logged for this window.
  if (held) return failureAnswer(res, held.status);
  // Past here the request genuinely fails: these are the entries the error feed should count.
  // Logged once per FAA_FAILURE_HOLD_MS: the requests answered from the hold are the same failure.
  console.error(`FAA upstream unavailable (${detail}); no last-known-good answer to serve`);
  const status = failure?.status === 504 ? 504 : 502;
  heldFailure = { status, at: Date.now() };
  return failureAnswer(res, status);
}

/** Normalize a value to an array (handles undefined, single object, or array) */
export function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}
