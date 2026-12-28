/**
 * Typed fetchers for every endpoint the dashboard calls (inventory §28).
 *
 * One place owns the URL, the query parameters and the response shape, so a param rename
 * is a compile error rather than a silent empty panel. Nothing here retries or caches —
 * the poll cadence, the retry ladder and the visibility pause live in the state providers,
 * because those are per-feed policy, not transport.
 *
 * In `astro dev` / `astro preview` these all resolve through the `/api` proxy configured in
 * `astro.config.mjs` (production origin); on Vercel they are the project's own functions.
 */

import { STORAGE_KEYS, readString } from '../state/storage';
import { lookupHeaders, browserLookupProfile } from '@/lib/lookup-traffic.js';
import { faaAnswerAsOf } from '@/lib/faa-freshness.js';
import { parseFr24Feed, parseStaleHeader } from '@/lib/feed-health.js';
import { isFr24LookupPaused } from '@/lib/fr24-lookup.js';
import { chunkMetarStationIds, normalizeMetarPayload } from '@/lib/metar.js';
import type {
  AirborneHistory,
  ExpressFleetResponse,
  ExpressTail,
  FaaAirport,
  FleetAircraft,
  FleetSummary,
  Flight,
  FlightTimes,
  IropsData,
  MetarRecord,
  NasData,
  PushConfig,
  ScheduleResponse,
  StarlinkAircraft,
  StarlinkData,
} from './types';

// Read once before a deep link can add a new watch. A returning watch list
// may poll before the first click. Send only the same hint as a click, never
// flight details. Ordinary browser profiles need no storage read.
const returningWatch = !!browserLookupProfile(globalThis.navigator)
  && /^\s*\[\s*\{/.test(readString(STORAGE_KEYS.watchedFlights) ?? '');
const liveHeaders = () => {
  const headers = lookupHeaders(globalThis.navigator, returningWatch);
  // Independent of the original policy. No new storage, beacon or user ID.
  try {
    const browser = globalThis.navigator;
    if (returningWatch || browser?.userActivation?.hasBeenActive) headers['X-Board-Context'] = 'active';
    else if (browser?.webdriver) headers['X-Board-Context'] = 'automation';
  } catch { /* Optional only. */ }
  return headers;
};

/** A non-2xx response, carrying the status so callers can tell 404 from 500. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { headers: { Accept: 'application/json' }, ...init });
  if (!res.ok) throw new ApiError(res.status, `${path} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  // POST endpoints answer with a JSON error body on 4xx (waitlist duplicate, delay-explain
  // budget) — parse first and let the caller decide, only throwing when there is no body.
  let data: T | null = null;
  try {
    data = (await res.json()) as T;
  } catch {
    data = null;
  }
  if (data === null) throw new ApiError(res.status, `${path} → HTTP ${res.status}`);
  return data;
}

/**
 * The live feed. A 200 carrying zero aircraft is never legitimate — United always has
 * hundreds airborne — so it is reported as a failure the same way a 5xx is, and the caller
 * keeps its last-good flights (inventory §18, `applyFeedResult`).
 *
 * `staleMs` comes from `X-BB-Feed-Stale` (seconds) plus the CDN's `Age` (seconds), and
 * backdates the caller's last-good timestamp so the LIVE/STALE chip and the Fleet tab's
 * "Updated" stamp stay honest about what they are showing: a stale-serve that the edge then
 * cached is older by both (F102).
 */
export async function fetchFr24Feed(
  signal?: AbortSignal,
): Promise<{ flights: Flight[]; staleMs: number }> {
  const res = await fetch('/api/fr24-feed?airline=UAL', {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) throw new ApiError(res.status, `/api/fr24-feed → HTTP ${res.status}`);
  const staleMs =
    parseStaleHeader(res.headers.get('X-BB-Feed-Stale')) + parseStaleHeader(res.headers.get('Age'));
  const flights = parseFr24Feed(await res.json()) as Flight[];
  if (flights.length === 0) throw new ApiError(res.status, 'Feed returned no aircraft');
  return { flights, staleMs };
}

/**
 * The Live tab's 24-hour airborne graph. Never a 5xx by contract: an unavailable history is a 200
 * with `samples: []` and a `note`, so a throw here means the request itself failed.
 */
export function fetchAirborneHistory(hours = 24): Promise<AirborneHistory> {
  return getJson<AirborneHistory>(`/api/airborne-history?hours=${encodeURIComponent(String(hours))}`);
}

/** `from` pins the leg departing that airport (a multi-leg flight number, D2). */
export function fetchFlightTimes(flight: string, signal?: AbortSignal, from?: string, dep?: number, boardsOnly = false): Promise<FlightTimes> {
  const hint = from ? `&from=${encodeURIComponent(from)}` : '';
  const pin = dep ? `&dep=${encodeURIComponent(String(dep))}` : '';
  const policy = boardsOnly ? '&officialFallback=0' : '';
  return getJson<FlightTimes>(`/api/flight-times?flight=${encodeURIComponent(flight)}${hint}${pin}${policy}`, {
    signal,
    ...(boardsOnly ? {} : { headers: liveHeaders() }),
  });
}

/** The stored boards' gate times for one leg, past the caches. Never reaches a paid source. */
export function fetchStoredGates(flight: string, from: string, dep: number, signal: AbortSignal): Promise<FlightTimes> {
  const query = new URLSearchParams({ flight, from, dep: String(dep), officialFallback: '0', fresh: '1' });
  return getJson<FlightTimes>('/api/flight-times?' + query, { signal });
}

/**
 * Ask for an old board so the server fetches a new one from the schedule provider. The answer is
 * the old copy, so drop it. officialFallback=0 keeps the paid FR24 service out of it.
 */
export async function requestBoardRefresh(
  { hub, dir, timestamp }: { hub: string; dir: string; timestamp: number }, signal: AbortSignal,
): Promise<void> {
  const query = new URLSearchParams({ hub, dir, timestamp: String(timestamp), officialFallback: '0' });
  const res = await fetch('/api/schedule?' + query, { signal });
  await res.body?.cancel();
  if (!res.ok) throw new ApiError(res.status, 'Board refresh → HTTP ' + res.status);
}

export type PredictionResponse = {
  probability?: number;
  n_observations?: number;
  confidence?: string;
  error?: string;
};

export function fetchPredictFlight(flightNumber: string): Promise<PredictionResponse> {
  return getJson<PredictionResponse>(
    `/api/predict-flight?flight_number=${encodeURIComponent(flightNumber)}`,
  );
}

/** `date` is `YYYY-MM-DD`; `confidence: 'predicted'` marks a forecast rather than a reading. */
export function fetchCheckFlight(flightNumber: string, date: string): Promise<PredictionResponse> {
  return getJson<PredictionResponse>(
    `/api/check-flight?flight_number=${encodeURIComponent(flightNumber)}&date=${encodeURIComponent(date)}`,
  );
}

/**
 * `/api/starlink-data?fields=roster` — everything but `flightsByTail`, which is ~95% of the
 * payload and only the Starlink tab reads. That tab asks for `fields=flights` itself (F58).
 */
export function fetchStarlinkRoster(): Promise<
  Omit<StarlinkData, 'flightsByTail'> & { flightsByTail?: StarlinkData['flightsByTail'] }
> {
  return getJson('/api/starlink-data?fields=roster');
}

/**
 * The per-tail schedules. Every server since v1.12 also sends `lastUpdated` and `syncedAt` with
 * them, and from v1.28.0 `servedFrom`: the sync and the tier THESE schedules came from, which can
 * differ from the boot-time roster's.
 */
export function fetchStarlinkFlights(): Promise<
  Pick<StarlinkData, 'flightsByTail'> & Partial<Pick<StarlinkData, 'lastUpdated' | 'syncedAt' | 'servedFrom'>>
> {
  return getJson('/api/starlink-data?fields=flights');
}

/**
 * The United Express fleet discovered from United's own flying. Never a 5xx by contract: an
 * unreadable table is a 200 with `tails: []` and a `note`, so a throw here means the request
 * itself failed. Either way the caller has no Express data, and nothing else depends on it.
 */
export async function fetchExpressFleet(): Promise<ExpressTail[]> {
  const data = await getJson<ExpressFleetResponse>('/api/express-fleet');
  return Array.isArray(data?.tails) ? data.tails : [];
}

export function fetchFleetSummary(): Promise<FleetSummary> {
  return getJson<FleetSummary>('/api/fleet-summary');
}

export type StarlinkMismatches = {
  disputed: {
    tail: string;
    aircraft?: string;
    operator?: string;
    verifiedAs?: string;
    verifiedAt?: string;
    dateFound?: string;
  }[];
  summary?: Record<string, unknown>;
};

export function fetchStarlinkMismatches(): Promise<StarlinkMismatches> {
  return getJson<StarlinkMismatches>('/api/starlink-mismatches');
}

/** `ids` is a comma-separated ICAO station list; the endpoint normalises the AWC payload. */
export function fetchMetar(ids: string[]): Promise<MetarRecord[]> {
  return getJson<MetarRecord[]>(`/api/metar?ids=${encodeURIComponent(ids.join(','))}`);
}

/**
 * Fetch one group of stations, in as few requests as the query length allows.
 *
 * `chunkMetarStationIds()` caps each `ids=` at 180 characters, and the ids it emits are
 * `[A-Z0-9]` only, so the commas go on the wire raw exactly as the shipped dashboard sent
 * them (inventory §28 — the `/api/metar?ids=` contract is byte-for-byte).
 *
 * `allSettled`, not `all`: a failed chunk must not cost the rest of the group. The provider
 * requests hubs and route airports separately so the two groups can render independently.
 */
export async function fetchMetarBatch(stations: string[], signal?: AbortSignal): Promise<MetarRecord[]> {
  const chunks = chunkMetarStationIds(stations) as string[];
  if (!chunks.length) return [];
  const settled = await Promise.allSettled(
    chunks.map(async (ids) => {
      const res = await fetch(`/api/metar?ids=${ids}`, { signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new ApiError(res.status, `/api/metar → HTTP ${res.status}`);
      return normalizeMetarPayload(await res.json()) as MetarRecord[];
    }),
  );
  return settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
}

/**
 * FAA airport programs, with the moment they describe. `/api/faa` answers a failed FAA refresh
 * with its last good answer and `X-BB-FAA-Stale` (seconds); the edge adds `Age` (seconds). The
 * caller decides from `asOfMs` and the clock whether the programs are still current
 * (src/lib/faa-freshness.js).
 */
export async function fetchFaa(signal?: AbortSignal): Promise<{ airports: FaaAirport[]; asOfMs: number }> {
  const res = await fetch('/api/faa', { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new ApiError(res.status, `/api/faa → HTTP ${res.status}`);
  const airports = (await res.json()) as FaaAirport[];
  const asOfMs = faaAnswerAsOf(Date.now(), res.headers.get('X-BB-FAA-Stale'), res.headers.get('Age')) as number;
  return { airports: Array.isArray(airports) ? airports : [], asOfMs };
}

export function fetchNas(signal?: AbortSignal): Promise<NasData> {
  return getJson<NasData>('/api/nas', { signal });
}

// Only the destination leaves the device for this lookup. Pairing and ranking stay local.
export async function fetchOnwardBoards(destination: string, signal: AbortSignal) {
  const result = await getJson<{ boards: import('../state/schedule').Board[]; partial: boolean }>(
    '/api/recovery-board?to=' + encodeURIComponent(destination), { signal },
  );
  if (!Array.isArray(result?.boards) || !result.boards.length) throw new Error('No current boards');
  return result;
}

/**
 * A departure/arrival board. The `Date` and `Age` response headers give the board's server
 * clock, which the Schedule tab needs to classify "operated" without trusting the browser's
 * clock — so they are read here and returned as `serverNowMs`.
 */
export async function fetchSchedule(
  params: { hub: string; dir: string; timestamp: number },
  signal?: AbortSignal,
): Promise<ScheduleResponse> {
  const query = new URLSearchParams({
    hub: params.hub,
    dir: params.dir,
    timestamp: String(params.timestamp),
  });
  const res = await fetch(`/api/schedule?${query}`, {
    headers: liveHeaders(),
    signal,
  });
  if (!res.ok) throw new ApiError(res.status, `/api/schedule → HTTP ${res.status}`);
  const dateHeader = Date.parse(res.headers.get('Date') ?? '');
  const age = Number(res.headers.get('Age'));
  const data = (await res.json()) as ScheduleResponse;
  return {
    ...data,
    serverNowMs: Number.isFinite(dateHeader)
      ? dateHeader + (Number.isFinite(age) ? age * 1000 : 0)
      : undefined,
  };
}

export function fetchIrops(): Promise<IropsData> {
  return getJson<IropsData>('/api/irops');
}

/** One fact the brief cites, as `GET /api/brief` serves it (src/lib/brief-facts.js publicFact). */
export type BriefFact = {
  id: string;
  kind: string;
  hub?: string;
  statement: string;
  values: string[];
  /** Radio facts only: the sanitized observation title. Text, never markup. */
  quote?: string;
  at: string | null;
  link: { tab: string; hub?: string; section?: string } | null;
};

export type BriefItem = { text: string; fact_ids: string[] };

/** `GET /api/brief` (api/brief.ts). Never a 5xx: "no brief" is `brief: null` with a `note`. */
export type BriefResponse = {
  brief: {
    headline: string;
    tone: 'calm' | 'watch' | 'disrupted';
    items: BriefItem[];
    traveler_note: BriefItem | null;
    source: 'model' | 'template';
  } | null;
  facts: BriefFact[];
  factCount: number;
  generatedAt: string | null;
  checkedAt: string | null;
  nextUpdateAt: string | null;
  stale: boolean;
  verified: { itemsIn: number; itemsKept: number } | null;
  note?: string;
};

export function fetchBrief(signal?: AbortSignal): Promise<BriefResponse> {
  return getJson<BriefResponse>('/api/brief', { signal });
}

export type AircraftHistory = {
  success: boolean;
  /**
   * `delayMin` is `number | null` rather than optional on purpose: `journeyDelayClass()`
   * tests `=== null` exactly, and an ABSENT field falls through to "major". Typing it as
   * always-present keeps that quirk visible at every call site instead of letting an
   * optional field quietly render an unknown delay as a bad one.
   */
  segments?: {
    flightNumber: string;
    origin: string;
    destination: string;
    delayMin: number | null;
    status: string;
  }[];
};

export function fetchAircraftHistory(reg: string): Promise<AircraftHistory> {
  return getJson<AircraftHistory>(`/api/aircraft-history?reg=${encodeURIComponent(reg)}`, { headers: liveHeaders() });
}

/** Never throws: a missing VAPID key must degrade to "push not offered", not an error state. */
export async function fetchPushConfig(): Promise<PushConfig> {
  try {
    return await getJson<PushConfig>('/api/push-subscribe');
  } catch {
    return { configured: false };
  }
}

export type PushLeg = { flight: string; route: string; dep: number };
export type PushConnection = { inbound: PushLeg; outbound: PushLeg };

export type PushSubscribeBody =
  | { action: 'unsubscribe'; subscription: { endpoint: string } }
  | {
      subscription: { endpoint: string; keys: Record<string, string> };
      watches: { flight: string }[];
      connections?: PushConnection[];
    };

export function postPushSubscribe(body: PushSubscribeBody): Promise<{ success?: boolean; connections?: number; error?: string }> {
  return postJson<{ success?: boolean }>('/api/push-subscribe', body);
}

export function postDelayExplain(
  body: Record<string, unknown>,
): Promise<{ explanation?: string; error?: string }> {
  return postJson<{ explanation?: string; error?: string }>('/api/delay-explain', body);
}

export function postWaitlist(body: {
  email: string;
  source: string;
  featureRequest?: string;
}): Promise<{ success?: boolean; error?: string }> {
  return postJson<{ success?: boolean; error?: string }>('/api/waitlist', body);
}

export type Fr24FlightLookup = {
  success: boolean;
  flight?: Record<string, unknown>;
  source?: string;
  cached?: boolean;
  error?: string;
  /**
   * F048's leg metadata. The live endpoint puts `liveLeg`/`legDate` at the TOP LEVEL and
   * the shipped modal read them off the whole response object, so both spellings are
   * declared and callers read `response.meta ?? response`. Reading only `meta` silently
   * dropped the leg-date label on every live answer.
   */
  meta?: { liveLeg?: boolean; legDate?: string };
  liveLeg?: boolean;
  legDate?: string;
  /** No leg is flying or just landed: `flight` is the most recent leg that operated (often
   *  yesterday's), to be shown as history, not as the flight (audit F0). */
  previousLeg?: boolean;
  /** With a 503 when live lookups are paused until the daily reset (`FR24_LOOKUPS_PAUSED`), and
   *  when that is (ISO). */
  reason?: string;
  resetsAt?: string;
};

/**
 * Like `getJson`, except that a 503 saying live lookups are paused until the daily reset is handed
 * back as the answer, so the dialog can say so. Every other failure throws as before.
 */
export async function fetchFr24Flight(flight: string): Promise<Fr24FlightLookup> {
  const path = `/api/fr24-flight?flight=${encodeURIComponent(flight)}`;
  const res = await fetch(path, { headers: liveHeaders() });
  if (res.ok) return (await res.json()) as Fr24FlightLookup;
  if (res.status === 503) {
    const body: unknown = await res.json().catch(() => null);
    if (isFr24LookupPaused(body)) return body as Fr24FlightLookup;
  }
  throw new ApiError(res.status, `${path} → HTTP ${res.status}`);
}

export type SupportStats = {
  boards?: { used: number; budget: number };
  liveFeed?: { configured: boolean; usedPct?: number };
};

export function fetchSupportStats(): Promise<SupportStats> {
  return getJson<SupportStats>('/api/support-stats');
}

/** Static assets, not functions — same fetch discipline so callers have one import. */

export function fetchFleetDb(): Promise<FleetAircraft[]> {
  return getJson<FleetAircraft[]>('/data/fleet.json');
}

/** Fallback roster used when `/api/starlink-data` fails (degraded tier). */
export function fetchStarlinkFallback(): Promise<StarlinkAircraft[]> {
  return getJson<StarlinkAircraft[]>('/data/starlink.json');
}

export function fetchNewsLatest(): Promise<{ title: string; slug: string }[]> {
  return getJson<{ title: string; slug: string }[]>('/data/news-latest.json');
}
