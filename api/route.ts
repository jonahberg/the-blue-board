// GET /api/route?from=ORD&to=LGA — one direction, one bounded archive read, no provider.
// sql/021 stores every timestamp in epoch MINUTES. Only the response's asOf is milliseconds.
// Dates follow the departure airport (UTC if its zone is unknown). service_date itself
// is preserved: a non-hub origin is filed under the destination hub's local ARRIVAL day.
import type { VercelRequest, VercelResponse } from './_types.js';
import { boundedQuery, DB_TIMEOUT_CODE } from './_bounded.js';
import { UNITED_HUB_SET } from './_hubs.js';
import { getQuery } from './_query.js';
import { createRateLimiter } from './_rate-limit.js';
import { getSupabaseAdmin } from './_schedule-snapshots.js';
import { localDate } from '../src/lib/flight-history.js';
import { addDays } from '../src/lib/flight-page.js';
import { airportTz } from '../src/lib/time-format.js';

const COLUMNS = [
  'flight_no', 'service_date', 'origin', 'dest', 'sched_dep', 'sched_arr', 'dep_at', 'arr_at',
  'dep_basis', 'arr_basis', 'outcome', 'status', 'airborne_at', 'aircraft_code', 'last_seen', 'final',
] as const;
const MAX_ROWS = 1000;
const QUERY_MS = 3500;
const RETRY_MS = 1800;
const MAX_PENDING = 4;
const MAX_MEMO = 32;
const limited = createRateLimiter('route', 20);
// The route/date index (sql/026) bounds each scan. Share the read budget
// across cache misses and retries even when a caller varies airport pairs.
const archiveBusy = createRateLimiter('route-reads', 40);

type Result = { code: number; body: object };
const failure = (code: number, error: string): Result => ({ code, body: { error } });
const unavailable = failure(503, 'Route history unavailable');
const incomplete = failure(503, 'Incomplete route history');
const memo = new Map<string, { until: number; result: Result }>();
const pending = new Map<string, Promise<Result>>();
export function __resetRouteForTests() {
  memo.clear();
  pending.clear();
}

function code(value: unknown) {
  return typeof value === 'string' && /^[A-Za-z]{3}$/.test(value) ? value.toUpperCase() : '';
}

const bases = new Set(['gate', 'actual', 'runway', 'estimate']);
const outcomes = new Set(['unknown', 'canceled_unconfirmed', 'canceled', 'operated', 'diverted']);
const minutes = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647;
const paired = (at: unknown, basis: string | null) =>
  at === null ? basis === null : minutes(at) && basis !== null && bases.has(basis);

// Select and project explicitly. The archive also holds registrations and internal flags.
// Reject malformed or misrouted records instead of silently shrinking the sample.
function validRow(row: any, from: string, to: string) {
  return row?.origin === from && row.dest === to &&
    typeof row.flight_no === 'string' && /^[A-Z0-9]{2,8}$/.test(row.flight_no) &&
    typeof row.service_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.service_date) &&
    (row.sched_dep === null || minutes(row.sched_dep)) && (row.sched_arr === null || minutes(row.sched_arr)) &&
    paired(row.dep_at, row.dep_basis) && paired(row.arr_at, row.arr_basis) &&
    (row.airborne_at === null || minutes(row.airborne_at)) &&
    (row.status === null || (typeof row.status === 'string' && row.status.length <= 32)) &&
    outcomes.has(row.outcome) && typeof row.final === 'boolean' && (row.last_seen === 0 || minutes(row.last_seen)) &&
    (row.aircraft_code === null || (typeof row.aircraft_code === 'string' && /^[A-Z0-9]{2,6}$/.test(row.aircraft_code)));
}

async function readRoute(from: string, to: string, zone: string, today: string, asOf: number): Promise<Result> {
  const db = await getSupabaseAdmin();
  if (!db) return unavailable;
  const start = addDays(today, -28);
  const end = addDays(today, -1);
  const tomorrow = addDays(today, 1);
  // Keep the indexed date range narrow. For arrivals allow a date-line crossing
  // plus an overnight flight, then trim by actual origin-local calendar dates.
  const padding = UNITED_HUB_SET.has(from) ? 0 : 2;
  const read = (ms: number) => boundedQuery<any>(
    db.from('flight_history')
      .select(COLUMNS.join(','), { count: 'exact' })
      .eq('origin', from).eq('dest', to)
      .gte('service_date', addDays(start, -padding))
      .lte('service_date', addDays(tomorrow, padding))
      .limit(MAX_ROWS).retry(false),
    ms,
  );
  let result = await read(QUERY_MS);
  // One retry for a stalled connection or transient upstream failure. Coalesce
  // callers on the existing promise. Never retry incomplete results or 429s.
  const transient = result.error && (result.error.code === DB_TIMEOUT_CODE ||
    result.error.code === '57014' || [0, 502, 503, 504].includes(result.status));
  if (transient && Date.now() - asOf < 5000 && !archiveBusy({})) {
    await new Promise(resolve => setTimeout(resolve, 180));
    result = await read(RETRY_MS);
  }
  const { data, count, error } = result;
  if (error || !Array.isArray(data)) return unavailable;
  // PostgREST's own response cap can be lower than our limit.
  if (count !== data.length || data.length > MAX_ROWS) return incomplete;
  const rows = [];
  for (const row of data) {
    if (!validRow(row, from, to)) return incomplete;
    // Some observations have no published departure. Retain the archive day for
    // historical counting only; never invent a scheduled time for a flight link.
    const local_date = row.sched_dep === null ? row.service_date : localDate(zone, row.sched_dep * 60);
    if (local_date < start || local_date > tomorrow) continue;
    const fields = Object.fromEntries(COLUMNS.map(key => [key, row[key]]));
    rows.push({ ...fields, local_date });
  }
  if (!rows.length) return failure(404, 'No route history available');
  return { code: 200, body: { from, to, start, end, today, asOf, rows } };
}

async function lookup(from: string, to: string, zone: string, today: string, now: number) {
  const key = from + ':' + to + ':' + today;
  const cached = memo.get(key);
  if (cached && cached.until > now) return cached.result;
  const inflight = pending.get(key);
  if (inflight) return inflight;
  if (pending.size >= MAX_PENDING || archiveBusy({})) return failure(429, 'Rate limited');
  const task = readRoute(from, to, zone, today, now).catch(() => unavailable).then(result => {
    memo.delete(key);
    if (memo.size >= MAX_MEMO) memo.delete(memo.keys().next().value!);
    const ttl = result.code === 200 ? 300_000 : result.code === 404 ? 60_000 : 1_000;
    memo.set(key, { result, until: now + ttl });
    return result;
  }).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const origin = req.headers?.origin;
  if (origin && origin !== 'https://theblueboard.co' && !/^http:\/\/localhost(:\d+)?$/.test(String(origin))) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (limited(req)) return res.status(429).json({ error: 'Rate limited' });
  const query = getQuery(req);
  const from = code(query.from);
  const to = code(query.to);
  if (!from || !to || from === to || !(UNITED_HUB_SET.has(from) || UNITED_HUB_SET.has(to))) {
    return res.status(400).json({ error: 'Choose two different airports including a United hub' });
  }
  const now = Date.now();
  const zone = airportTz(from) || 'UTC';
  const today = localDate(zone, now / 1000);
  const result = await lookup(from, to, zone, today, now);
  // Neither an instance hit nor an edge hit should keep yesterday's window after midnight.
  if (localDate(zone, Date.now() / 1000 + 180) === today) {
    if (result.code === 200) res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=60');
    if (result.code === 404) res.setHeader('Cache-Control', 'public, s-maxage=60');
  }
  return res.status(result.code).json(result.body);
}
