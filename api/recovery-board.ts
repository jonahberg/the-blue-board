// GET /api/recovery-board?to=LGA. Read only the departure boards already persisted by the
// schedule cron. A missing board is a gap in coverage, never a reason to call a provider.
import type { VercelRequest, VercelResponse } from './_types.js';
import { getQuery } from './_query.js';
import { createRateLimiter } from './_rate-limit.js';
import { boundedQuery } from './_bounded.js';
import { getSupabaseAdmin, getSnapshotCompleteness } from './_schedule-snapshots.js';
import { UNITED_HUBS } from './_hubs.js';
import { scheduleSnapshotKey } from '../src/lib/hub-board.js';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { boardAsOfMs } from '../src/lib/schedule-load.js';
import { dataAgeSeverity } from '../src/lib/data-age.js';
import { flightLink } from '../src/lib/flight-link.js';

const hubs = UNITED_HUBS.filter(hub => hub !== 'NRT' && hub !== 'GUM');
const limited = createRateLimiter('recovery-board', 20);
const MAX_BOARD_ROWS = 1200; // Well above ORD's ~700. Never silently truncate conflicting rows.
const MAX_ROUTE_ROWS = 64;
const BATCH_SIZE = 4;
const READ_MS = 2500;
// The recovery ranker drops dataAgeSeverity === 'stale'. Exclude six-hour-old
// writes at the database too, before transferring their entire JSON payloads.
const MAX_AGE_MS = 6 * 60 * 60_000;

function plan(now: Date) {
  return hubs.flatMap(hub => [0, 1].map(day => {
    const dayStartSec = getStartOfHubDay(hub, day, now);
    return { hub, day, dayStartSec, key: scheduleSnapshotKey(hub, dayStartSec) };
  }));
}
type Target = ReturnType<typeof plan>[number];

const text = (value: unknown, max = 64) => typeof value === 'string' ? value.slice(0, max) : '';
const time = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const times = (side: any) => ({ departure: time(side?.departure), arrival: time(side?.arrival) });

// Keep negative evidence (cancellations, actuals and tracking) even for duplicate flights.
// The ranker rejects a leg if ANY copy shows it has left. No provider blobs, registrations,
// aircraft, callsigns, tracking coordinates or arbitrary metadata cross the public boundary.
function publicRow(row: any, hub: string, to: string, flight: string) {
  const info = row.airport.origin.info;
  const status = row.status;
  const generic = status?.generic;
  const source = row._source;
  const track = source?.track;
  return {
    identification: { number: { default: flight } },
    cancelled: !!row.cancelled, diverted: !!row.diverted,
    airport: {
      origin: { code: { iata: hub }, info: { terminal: text(info?.terminal, 12), gate: text(info?.gate, 12) } },
      destination: { code: { iata: to } },
    },
    time: {
      scheduled: times(row.time.scheduled), estimated: times(row.time.estimated), real: times(row.time.real),
    },
    status: {
      text: text(status?.text), live: status?.live === true, icon: text(status?.icon, 12),
      generic: {
        type: text(generic?.type),
        status: { text: text(generic?.status?.text), type: text(generic?.status?.type), diverted: !!generic?.status?.diverted },
      },
    },
    ...(row.live?.seenAt && { live: { seenAt: time(row.live.seenAt) } }),
    _source: {
      ...(source?.seenAirborne && { seenAirborne: true }),
      ...(source?.liveFeedFallback && { liveFeedFallback: true }),
      ...(track?.airborneAt && { track: { airborneAt: time(track.airborneAt), landed: !!track.landed } }),
      ...(source?.scheduleTimeDerivedFromActual && { scheduleTimeDerivedFromActual: {
        departure: !!source.scheduleTimeDerivedFromActual.departure,
        arrival: !!source.scheduleTimeDerivedFromActual.arrival,
      } }),
    },
  };
}

function indexBoard(target: Target, row: any, now: number) {
  const data = row.payload;
  const refreshed = Date.parse(row.refreshed_at);
  const expiresAt = Date.parse(row.expires_at);
  if (!Array.isArray(data?.flights) || data.flights.length > MAX_BOARD_ROWS || data.meta?.providerDeferred ||
      !(refreshed > 0 && refreshed <= now && expiresAt > now)) return null;
  // A later persistence timestamp must not freshen an older provider observation.
  const fetchedAt = Math.min(refreshed, boardAsOfMs(data.meta, refreshed, 0));
  const expires = Math.min(expiresAt, fetchedAt + MAX_AGE_MS);
  if (!(fetchedAt > 0 && expires > now)) return null;
  const partial = !!(data.partial || data.meta?.pagesFailed || getSnapshotCompleteness(data) < 1);
  const routes = new Map<string, ReturnType<typeof publicRow>[]>();
  const end = getStartOfHubDay(target.hub, target.day + 1, new Date(now));
  for (const fl of data.flights) {
    const to = fl?.airport?.destination?.code?.iata;
    const dep = fl?.time?.scheduled?.departure;
    if (fl?.airport?.origin?.code?.iata !== target.hub || typeof to !== 'string' ||
        !/^[A-Z]{3}$/.test(to) || to === target.hub || !Number.isFinite(dep) || dep < target.dayStartSec || dep >= end) continue;
    const flight = flightLink(fl.identification?.number?.default)?.ident;
    if (!flight) continue;
    const rows = routes.get(to) ?? [];
    if (rows.length >= MAX_ROUTE_ROWS) return null;
    rows.push(publicRow(fl, target.hub, to, flight));
    routes.set(to, rows);
  }
  return {
    version: row.refreshed_at, expires, fetchedAt, routes, partial,
    degraded: !!data.degraded || partial, stale: !!data.stale || partial,
  };
}

type Index = Map<string, NonNullable<ReturnType<typeof indexBoard>>>;
type Memo = { targets: Target[]; until: number; index: Index };
let memo: Memo | undefined;
let pending: Promise<Memo> | undefined;
export function __resetRecoveryBoardForTests() {
  memo = pending = undefined;
}

// Snapshot payloads are large. Keep one stripped index per hub-day across ALL destinations,
// never an entry per query. On refresh read timestamps first, then only changed payloads.
// The fixed 14-key plan means at most four simultaneous reads, each with an abort deadline.
async function refresh(targets: Target[], now: number): Promise<Memo> {
  const index: Index = new Map();
  const db = await getSupabaseAdmin().catch(() => null);
  async function read(group: Target[], payload: boolean) {
    if (!db || !group.length) return [];
    try {
      const { data, error } = await boundedQuery<any>(db.from('schedule_snapshots')
        .select(payload ? 'cache_key,refreshed_at,expires_at,payload' : 'cache_key,refreshed_at,expires_at')
        .in('cache_key', group.map(t => t.key))
        .gt('expires_at', new Date(now).toISOString())
        .gt('refreshed_at', new Date(now - MAX_AGE_MS).toISOString()), READ_MS);
      return error || !Array.isArray(data) ? [] : data;
    } catch {
      return [];
    }
  }

  const changes: Target[] = [];
  if (memo?.index.size) {
    const versions = await read(targets, false);
    for (const target of targets) {
      const version = versions.find(v => v?.cache_key === target.key);
      if (!version) continue;
      const cached = memo.index.get(target.key);
      if (cached && cached.version === version.refreshed_at && cached.expires > now) index.set(target.key, cached);
      else changes.push(target);
    }
  } else changes.push(...targets);

  const batches: Target[][] = [];
  for (let i = 0; i < changes.length; i += BATCH_SIZE) batches.push(changes.slice(i, i + BATCH_SIZE));
  await Promise.all(batches.map(async group => {
    const rows = await read(group, true);
    for (const target of group) {
      const row = rows.find(r => r?.cache_key === target.key);
      const board = row && indexBoard(target, row, now);
      if (board) index.set(target.key, board);
    }
  }));
  // Reuse the timezone calculations until the first hub changes its local date.
  const until = Math.min(
    now + (index.size === targets.length ? 300_000 : 60_000),
    ...targets.filter(t => t.day === 1).map(t => t.dayStartSec * 1000),
    ...Array.from(index.values(), b => b.expires),
  );
  return { index, targets, until };
}

async function readBoards(now: number) {
  if (memo && memo.until > now) return memo;
  pending ??= refresh(plan(new Date(now)), now).then(value => memo = value).finally(() => { pending = undefined; });
  const result = await pending;
  // A request right at midnight may join an older read. Keep only exact absolute day
  // matches so a gap is reported instead of giving yesterday's rows today's label.
  return result.until > now ? result : { ...result, targets: plan(new Date(now)) };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const origin = req.headers?.origin;
  if (origin && origin !== 'https://theblueboard.co' && !/^http:\/\/localhost(:\d+)?$/.test(String(origin))) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (limited(req)) return res.status(429).json({ error: 'Rate limited' });
  const raw = getQuery(req).to;
  if (typeof raw !== 'string' || !/^[a-zA-Z]{3}$/.test(raw)) return res.status(400).json({ error: 'Invalid destination' });
  const to = raw.toUpperCase();
  const { targets, index } = await readBoards(Date.now());
  const now = Date.now();
  let validUntil = Infinity;
  const boards = targets.flatMap(({ key, ...target }) => {
    const value = index.get(key);
    if (!value || value.expires <= now) return [];
    validUntil = Math.min(validUntil, value.expires);
    const { fetchedAt, partial, degraded } = value;
    const stale = value.stale || dataAgeSeverity((now - fetchedAt) / 1000) !== 'recent';
    return [{
      ...target, dir: 'departures', fetchedAt, partial, stale, degraded,
      meta: { generatedAt: fetchedAt / 1000 }, serverNowMs: now,
      rows: value.routes.get(to) ?? [], error: null, fromCache: true, swaps: [],
    }];
  });
  const partial = boards.length < targets.length || boards.some(b => b.partial || b.degraded);
  // Don't let the CDN advertise full coverage after one of its sources ages out.
  const seconds = Math.floor((validUntil - now) / 1000);
  const ttl = Math.min(partial ? 60 : 120, seconds);
  if (ttl > 0) res.setHeader('Cache-Control', 'public, s-maxage=' + ttl +
    (!partial && seconds >= 180 ? ', stale-while-revalidate=60' : ''));
  return res.status(200).json({ boards, partial });
}
