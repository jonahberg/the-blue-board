// A fake watch_subscriptions table and a fake /api/flight-times for tests that run the real
// api/push-subscribe.ts and api/cron/watch-alerts.ts handlers end to end. Load
// ./no-network.js first (from vi.hoisted), and mock '../api/_supabase.js' so getSupabase returns
// `db.client`.

import { vi } from 'vitest';

import { isHost } from './url-host.js';

const copy = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/**
 * The table, keyed by endpoint, with the query shapes the two handlers use:
 *   push-subscribe  select('watches').eq('endpoint', e).maybeSingle(), upsert(row), delete().eq('endpoint', e)
 *   cron            select(...).order().range(), update(patch).eq('id', id), delete().eq('id', id)[.lt(col, v)]
 * Values go in and come out as JSON, as jsonb would hand them back.
 */
export function fakeTable() {
  const rows = new Map();
  let nextId = 1;
  const ops = [];
  const matches = (row, conds) => conds.every(([op, col, val]) => {
    if (col === 'watches->0->>revision') return (row.watches[0]?.revision ?? null) === val;
    return op === 'eq' ? row[col] === val : String(row[col]) < String(val);
  });
  const where = (run) => {
    const conds = [];
    const builder = {
      eq(col, val) { conds.push(['eq', col, val]); return builder; },
      is(col, val) { conds.push(['is', col, val]); return builder; },
      select() { return builder; },
      lt(col, val) { conds.push(['lt', col, val]); return builder; },
      then(resolve, reject) { return Promise.resolve().then(() => run(conds)).then(resolve, reject); },
    };
    return builder;
  };
  const table = {
    select: () => ({
      eq: (col, val) => ({
        maybeSingle: async () => {
          const row = [...rows.values()].find((r) => r[col] === val);
          return { data: row ? { id: row.id, watches: copy(row.watches) } : null, error: null };
        },
      }),
      order: () => ({ range: async (from, to) => ({ data: copy([...rows.values()]).slice(from, to + 1), error: null }) }),
    }),
    upsert: (row, options) => where(() => {
      const prev = rows.get(row.endpoint);
      if (prev && options?.ignoreDuplicates) return { data: [], error: null };
      rows.set(row.endpoint, { id: prev?.id ?? `row${nextId++}`, created_at: prev?.created_at ?? row.last_seen_at, ...copy(row) });
      ops.push({ op: 'upsert', endpoint: row.endpoint });
      return { data: [{ id: rows.get(row.endpoint).id }], error: null };
    }),
    update: (patch) => where((conds) => {
      const changed = [...rows.values()].filter(row => matches(row, conds));
      for (const row of changed) Object.assign(row, copy(patch));
      ops.push({ op: 'update', conds });
      return { data: changed.map(row => ({ id: row.id })), error: null };
    }),
    delete: (options) => where((conds) => {
      let count = 0;
      for (const [key, row] of [...rows.entries()]) {
        if (!matches(row, conds)) continue;
        rows.delete(key);
        count += 1;
      }
      ops.push({ op: 'delete', conds });
      return { error: null, count: options?.count ? count : null };
    }),
  };
  return { client: { from: vi.fn(() => table) }, rows, ops };
}

/** A feed body with one aircraft that is not a watched flight, so a run reads the feed exactly once. */
export const UNWATCHED_FLIGHT_FEED = {
  full_count: 1,
  version: 4,
  zz1: ['ABCDEF', 41.9, -88.5, 270, 23000, 420, '1234', '', 'B739', 'N99999', 0, 'DEN', 'SFO', 'UA9999', 0, 0, 'UAL9999'],
};

/**
 * Stub `fetch`: the live feed answers `feed`, /api/flight-times answers `answer(params)` (null → 404).
 * Anything else is refused. Returns the counters a test reads.
 */
export function serveFlightTimes(answer, feed = UNWATCHED_FLIGHT_FEED) {
  const seen = { lookups: [], feedReads: 0, other: [] };
  globalThis.fetch = vi.fn(async (url) => {
    const text = String(url);
    if (isHost(text, 'data-cloud.flightradar24.com')) {
      seen.feedReads += 1;
      return { ok: true, json: async () => copy(feed) };
    }
    const parsed = new URL(text);
    if (parsed.pathname !== '/api/flight-times') {
      seen.other.push(text);
      throw new Error(`unexpected request in test: ${parsed.host}${parsed.pathname}`);
    }
    seen.lookups.push(parsed.searchParams);
    const body = answer(parsed.searchParams);
    return body ? { ok: true, json: async () => copy(body) } : { ok: false, status: 404, json: async () => ({ success: false }) };
  });
  return seen;
}

export function makeRes() {
  const res = {
    _status: 0,
    _json: null,
    status(c) { res._status = c; return res; },
    json(d) { res._json = d; return res; },
    end() { return res; },
    setHeader() { return res; },
  };
  return res;
}

// Keys as a browser's PushSubscription.toJSON() gives them (as in tests/push-subscribe.test.js).
export const BROWSER_SUB = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/chosen-leg-test',
  keys: {
    p256dh: 'BMWcF7k1arE71wezaMtqjheBnFOxQ_YiCDyt9CqZRUFH16079LpZceZAugI4hCnUg3obKMyDKR3GshIlBecZL44',
    auth: 'GprpD0yhqVknedteClnKOA',
  },
};

let ip = 1;
/** A POST /api/push-subscribe request for `watches`, from its own address (the rate limit is per address). */
export function subscribeRequest(watches, subscription = BROWSER_SUB) {
  ip += 1;
  return {
    method: 'POST',
    headers: { origin: 'https://theblueboard.co', 'x-real-ip': `10.9.${Math.floor(ip / 250)}.${ip % 250}` },
    query: {},
    body: { subscription, watches },
  };
}

export const cronRequest = () => ({ method: 'GET', headers: { authorization: 'Bearer secret' }, query: {} });
