import { waitUntil } from '@vercel/functions';
import type { VercelRequest, VercelResponse } from './_types.js';
import { getQuery } from './_query.js';
import { createRateLimiter } from './_rate-limit.js';
import {
  __useMetarSharedStoreForTests,
  openMetarSharedStore,
  readMetarSharedCopies,
  saveMetarSharedCopies,
  type MetarSharedCopy,
  type MetarSharedStore,
} from './_metar-shared.js';
import { METAR_BACKFILL_MAX_AGE_MS, normalizeMetarPayload, parseMetarStationIds } from '../src/lib/metar.js';
import {
  keepsSharedCopy,
  metarRecordKey,
  metarSharedFreshMs,
  metarSharedReadTimeoutMs,
  planMetarAsks,
  sharedCopyCanBackfill,
} from '../src/lib/metar-shared.js';

const isRateLimited = createRateLimiter('metar', 60);

const AWC_BASE = 'https://aviationweather.gov/api/data/metar';
// Per-station timeout. AWC's batch endpoint is gated by its slowest station on a cache miss
// (one cold station can stall the whole response 12-20s), so we fetch each station on its own
// clock instead. Concurrent fan-out means wall-clock is ~max(station), not the sum.
const STATION_TIMEOUT_MS = Math.max(2000, Number(process.env.METAR_STATION_TIMEOUT_MS) || 6500);

// Last-known-good observation per ICAO id, ephemeral per warm instance (same pattern as
// _rate-limit.ts). This is the store the `stale-while-revalidate` header always implied but never
// had: a momentarily-slow station serves its previous observation instead of blanking its hub card.
//
// F040: the store used to never expire and carried no age marker, so a station that stopped
// reporting entirely could backfill the same observation indefinitely with nothing in the payload
// to tell the client it was stale. Each entry now also records when it was captured (cachedAt, ms
// epoch) so a backfill beyond BACKFILL_MAX_AGE_MS is refused (the station is omitted from the
// response instead of silently going stale forever), and any backfill that IS served carries an
// additive `stale: true` + `cachedAt` marker the client can render later — additive fields only, so
// the batched response shape stays backward compatible.
const lastKnownGood = new Map<string, { rec: any; cachedAt: number }>();
// Beyond this age, a backfilled observation is more likely to be actively misleading (a real METAR
// changes at least hourly) than merely "a bit old" — stop backfilling it and let the station be
// omitted (the existing "weather unavailable" client fallback) rather than serve a stale marker
// so old it approaches worthless.
const BACKFILL_MAX_AGE_MS = METAR_BACKFILL_MAX_AGE_MS;
// A hub's shared copy (api/_metar-shared.ts) is kept as long as it may be a fallback, in the seconds
// the cache takes.
const SHARED_COPY_TTL_SECONDS = BACKFILL_MAX_AGE_MS / 1000;

// Ceiling on the last-known-good store. The `ids` param admits up to ~40 distinct valid ICAO
// codes per request, and an entry is only ever evicted when its exact id is re-requested and
// found too old — so a caller enumerating valid codes could otherwise grow the map without limit
// on a warm instance. Cap it (same size-cap guard as flight-times.ts) and re-insert on refresh so
// actively-served hubs are never the eviction target. Operator-overridable; the fixed hub set is
// far under the default.
function lastKnownGoodMax(): number {
  const n = Number(process.env.METAR_LKG_MAX);
  return Number.isFinite(n) && n > 0 ? n : 500;
}

/**
 * Test helper: clear the last-known-good cache so module state doesn't leak across tests, and leave
 * the handler with no shared copy (a test that wants one hands in a fake with
 * __useMetarSharedStoreForTests from api/_metar-shared.ts).
 */
export function __resetMetarCacheForTests(): void {
  lastKnownGood.clear();
  __useMetarSharedStoreForTests(null);
}

// Refresh last-known-good for one station. Re-insert (delete then set) so the key moves to the
// most-recent position, and evict the oldest once the store is at capacity, bounding growth under
// valid-ICAO enumeration.
function rememberLastKnownGood(key: string, rec: any, cachedAt: number): void {
  lastKnownGood.delete(key);
  if (lastKnownGood.size >= lastKnownGoodMax()) {
    const oldest = lastKnownGood.keys().next().value;
    if (oldest !== undefined) lastKnownGood.delete(oldest);
  }
  lastKnownGood.set(key, { rec, cachedAt });
}

function stationKey(rec: any): string {
  return metarRecordKey(rec);
}

// Fetch a single station with its own abort timer. Returns the normalized records (usually one),
// or null on any failure/timeout — never throws, so Promise.allSettled stays clean.
async function fetchOneStation(id: string): Promise<any[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STATION_TIMEOUT_MS);
  try {
    const resp = await fetch(`${AWC_BASE}?ids=${encodeURIComponent(id)}&format=json`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'theblueboard.co weather (jonah.berg.g@gmail.com)' },
    });
    if (!resp.ok) return null;
    return normalizeMetarPayload(await resp.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask the weather service for each id, exactly as a visitor's request always has (all at once, each
 * on its own time limit), and start saving each hub's answer to the shared copy (other airports'
 * answers are not saved). Used by the handler for the airports without a recent copy, and by
 * api/cron/refresh-metar.ts for the hubs.
 *
 * `results[i]` is ids[i]'s normalized records, or null when it did not answer. `answered` lists the
 * ids whose answer holds a record for that id; of those, the hubs are the ones saved. `saved`
 * settles when every save has and never rejects; the handler hands it to waitUntil, the job awaits
 * it.
 */
export async function fetchAndSaveStations(
  ids: string[],
  store: MetarSharedStore | null,
): Promise<{ results: Array<any[] | null>; answered: string[]; saved: Promise<void> }> {
  const settled = await Promise.allSettled(ids.map(fetchOneStation));
  const results = settled.map((r) => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : null));
  const savedAt = Date.now();
  const answers: Array<{ id: string; rec: any }> = [];
  ids.forEach((id, i) => {
    const rec = (results[i] || []).filter((r) => stationKey(r) === id).pop();
    if (rec) answers.push({ id, rec });
  });
  const saved = saveMetarSharedCopies(store, answers, savedAt, SHARED_COPY_TTL_SECONDS);
  return { results, answered: answers.map((a) => a.id), saved };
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

  // Input checks (src/lib/metar.js parseMetarStationIds): four-character ids only, repeated ids
  // asked for once, at most METAR_MAX_STATIONS_PER_REQUEST of them. A repeated `ids` param uses its
  // first value. Refused before any upstream request; no-store: a refusal is never a cacheable
  // answer.
  const rawIds = getQuery(req).ids;
  const stations = parseMetarStationIds((Array.isArray(rawIds) ? rawIds[0] : rawIds) || 'KORD');
  if (!stations) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({ error: 'Invalid airport IDs' });
  }

  // The shared copy (api/_metar-shared.ts) is kept for the nine hubs only. Read every asked hub's
  // copy at once, under one short time limit. A hub whose copy was saved within the freshness window
  // is answered from it, with no request to the weather service. If the read fails or times out, or
  // there is no cache, every airport is asked, exactly as before. A request with no hub never opens
  // the shared store: every airport in it is asked, with this server's last-known-good as the only
  // fallback, exactly as before the shared copy (that is not a failed read).
  const sharedIds = stations.filter(keepsSharedCopy);
  const store = sharedIds.length ? openMetarSharedStore() : null;
  const copies = sharedIds.length
    ? await readMetarSharedCopies(store, sharedIds, metarSharedReadTimeoutMs(process.env))
    : new Map<string, MetarSharedCopy>();
  const { fresh, ask } = planMetarAsks(stations, copies, Date.now(), metarSharedFreshMs(process.env));

  // Fan out: one independent, concurrently-timed fetch per station. A single slow/failed station
  // can no longer stall or 504 the whole batch — the rest still return, and the laggard falls back
  // to its last-known observation (or is omitted) rather than blanking every hub. After a failed
  // shared read nothing is saved either, so that request is exactly as before.
  const saveTo = copies ? store : null;
  const fetched = await fetchAndSaveStations(ask, saveTo);
  // Each fresh hub answer is saved after the response, never in front of it.
  if (saveTo && fetched.answered.some(keepsSharedCopy)) {
    try {
      waitUntil(fetched.saved);
    } catch {
      /* no request context: the save still runs in-process */
    }
  }
  const resultsById = new Map(ask.map((id, i) => [id, fetched.results[i]]));

  // Answers in request order, whether from a recent copy or from the weather service (with no copy
  // this is exactly the order live answered in); fallbacks are appended after them, below.
  const byStation = new Map<string, any>();
  const now = Date.now();
  for (const id of stations) {
    if (fresh.has(id)) {
      const rec = fresh.get(id);
      byStation.set(id, rec);
      // Remember it in last-known-good too, at the copy's own save time, unless this server holds a
      // newer one: after a failed shared read, last-known-good is the only fallback.
      const savedAt = copies!.get(id)!.savedAt;
      const held = lastKnownGood.get(id);
      if (!held || held.cachedAt <= savedAt) rememberLastKnownGood(id, rec, savedAt);
      continue;
    }
    const records = resultsById.get(id);
    if (!Array.isArray(records)) continue;
    for (const rec of records) {
      const key = stationKey(rec);
      if (!key) continue;
      byStation.set(key, rec);
      // Refresh last-known-good with every fresh observation.
      rememberLastKnownGood(key, rec, now);
    }
  }

  // Backfill any requested station that didn't answer this round from last-known-good, as long as
  // that observation isn't older than BACKFILL_MAX_AGE_MS (F040). A backfill is additively marked
  // `stale: true` + `cachedAt` so the client CAN render an age signal; a too-old entry is dropped
  // instead of being backfilled — the station is simply omitted, same as the existing no-data case.
  // A hub's shared copy, if it is at most BACKFILL_MAX_AGE_MS old, is the other candidate: the newer
  // of the two is served (last-known-good on a tie), marked with its own time. Only hubs were read,
  // so any other airport has last-known-good alone, as before the shared copy.
  for (const id of stations) {
    if (byStation.has(id)) continue;
    const copy = copies?.get(id);
    const usableCopy = copy && sharedCopyCanBackfill(copy, now, BACKFILL_MAX_AGE_MS) ? copy : null;
    let entry = lastKnownGood.get(id);
    if (entry && now - entry.cachedAt > BACKFILL_MAX_AGE_MS) {
      lastKnownGood.delete(id);
      entry = undefined;
    }
    if (usableCopy && (!entry || usableCopy.savedAt > entry.cachedAt)) {
      byStation.set(id, { ...usableCopy.rec, stale: true, cachedAt: usableCopy.savedAt });
    } else if (entry) {
      byStation.set(id, { ...entry.rec, stale: true, cachedAt: entry.cachedAt });
    }
  }

  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  res.setHeader('Content-Type', 'application/json');
  // Always 200 with whatever resolved (fresh + stale-backfilled). Worst case — a cold instance
  // where every station is slow — returns [], which the dashboard already degrades to its
  // existing "weather unavailable / retry" state rather than a hard error.
  return res.status(200).json(Array.from(byStation.values()));
}
