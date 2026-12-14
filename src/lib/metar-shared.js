// Decisions about the shared weather copy that need no cache and no network.
//
// `/api/metar` keeps one saved copy of each airport's latest observation in a cache every server
// instance shares (api/_metar-shared.ts): `{ rec, savedAt }`, keyed by the four-character id. A
// request is answered from a copy saved at most the freshness window ago; only the other airports
// are asked of the weather service. A copy up to 6 hours old is also the first fallback for an
// airport that was asked and did not answer.

/** A copy saved at most this long ago answers a request without asking the weather service. */
export const METAR_SHARED_FRESH_MS_DEFAULT = 6 * 60 * 1000;

/** The longest freshness window the setting may ask for; a larger value is this. */
export const METAR_SHARED_FRESH_MS_MAX = 30 * 60 * 1000;

/** One time limit on reading every asked airport's copy, together. */
export const METAR_SHARED_READ_TIMEOUT_MS_DEFAULT = 300;

function envNumber(env, name) {
  const raw = env?.[name];
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * The freshness window (`METAR_SHARED_FRESH_MS`, milliseconds), at most METAR_SHARED_FRESH_MS_MAX
 * (a copy answered from carries no stale marker, so it must stay recent). 0 turns answering from
 * the copy off; copies are still saved and still used as a fallback. Anything unusable is the
 * default.
 *
 * @param {Record<string, string|undefined>|undefined} env
 * @returns {number}
 */
export function metarSharedFreshMs(env) {
  const n = envNumber(env, 'METAR_SHARED_FRESH_MS');
  return n !== null && n >= 0 ? Math.min(n, METAR_SHARED_FRESH_MS_MAX) : METAR_SHARED_FRESH_MS_DEFAULT;
}

/**
 * The time limit on the whole shared read (`METAR_SHARED_READ_TIMEOUT_MS`, milliseconds, above 0).
 * Anything unusable is the default.
 *
 * @param {Record<string, string|undefined>|undefined} env
 * @returns {number}
 */
export function metarSharedReadTimeoutMs(env) {
  const n = envNumber(env, 'METAR_SHARED_READ_TIMEOUT_MS');
  return n !== null && n > 0 ? n : METAR_SHARED_READ_TIMEOUT_MS_DEFAULT;
}

/** The upper-cased id `/api/metar` files a record under (empty when it has none). */
export function metarRecordKey(rec) {
  return String(rec?.icaoId || rec?.stationId || rec?.id || '').toUpperCase();
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The stored value for `id` if it is one this code could have written, else null. The cache can
 * hold values this code did not write, so the value must be `{ rec, savedAt }` with a record
 * object whose own id is `id`, a positive finite `savedAt`, and no stale marker on the record
 * (only fresh answers are ever saved).
 *
 * @param {unknown} value  what the cache returned for `id`.
 * @param {string} id      the four-character id that was asked for.
 * @returns {{ rec: object, savedAt: number } | null}
 */
export function usableSharedCopy(value, id) {
  if (!isPlainObject(value)) return null;
  const { rec, savedAt } = /** @type {{ rec?: unknown, savedAt?: unknown }} */ (value);
  if (!isPlainObject(rec)) return null;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt) || savedAt <= 0) return null;
  if (metarRecordKey(rec) !== id) return null;
  if ('stale' in rec || 'cachedAt' in rec) return null;
  return { rec, savedAt };
}

// Age of a copy, or null when there is none or it is dated after now (a copy from a server whose
// clock runs ahead is trusted neither as fresh nor as a fallback; the airport is asked instead).
function copyAgeMs(copy, nowMs) {
  if (!copy) return null;
  const age = nowMs - copy.savedAt;
  return age >= 0 ? age : null;
}

/** True when the copy was saved at most `freshMs` ago. */
export function sharedCopyIsFresh(copy, nowMs, freshMs) {
  const age = copyAgeMs(copy, nowMs);
  return age !== null && freshMs > 0 && age <= freshMs;
}

/** True when the copy may stand in for an airport that did not answer: saved at most `maxAgeMs` ago. */
export function sharedCopyCanBackfill(copy, nowMs, maxAgeMs) {
  const age = copyAgeMs(copy, nowMs);
  return age !== null && age <= maxAgeMs;
}

/**
 * Split a request's airports into those answered from a fresh copy and those still to be asked.
 *
 * @param {string[]} stations  the request's airports, in request order.
 * @param {Map<string, { rec: object, savedAt: number }> | null} copies  usable copies by id; null when the read failed.
 * @param {number} nowMs
 * @param {number} freshMs
 * @returns {{ fresh: Map<string, object>, ask: string[] }}  both in request order.
 */
export function planMetarAsks(stations, copies, nowMs, freshMs) {
  const fresh = new Map();
  const ask = [];
  for (const id of stations) {
    const copy = copies?.get(id);
    if (sharedCopyIsFresh(copy, nowMs, freshMs)) fresh.set(id, copy.rec);
    else ask.push(id);
  }
  return { fresh, ask };
}
