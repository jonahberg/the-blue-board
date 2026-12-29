// /flight/:ident for a flight number the page has nothing for. The page's script fills the page from
// /api/flight, and for a number with no archive row in the page's window it says only "We don't
// have UA9999 on any United hub board right now." The initial HTML must carry the policy even
// before the allowed JSON lookup runs. The handler checks the archive and sends `noindex`.
// What this file proves:
//   - a made-up number: 200, `noindex, follow`, a short cache, everything else the live page;
//   - a known number: byte-identical to the live handler (status, headers, body);
//   - known vs unknown is decided exactly as the PAGE decides it: each case runs the real
//     /api/flight payload through the page's own view on the same stored rows;
//   - any doubt (error, timeout, missing table or settings, wrong shape, a throw) serves the live
//     page and is never remembered; a page for one leg is the live page and reads nothing;
//   - the same number under different query strings reads once; "unknown" expires;
//   - the redirect, the malformed-address 404, the 405 and the rate limit are unchanged;
//   - noindex also needs the archive to be alive (a recent row for one of a fixed list of
//     long-running daily flights): not alive, or any doubt about it, serves the live page; a known
//     number never waits on that answer; all reads share one time limit; "alive" also needs a row
//     for one of them near the start of the page's 32-day window;
//   - none of the reads is retried, and while the database fails each read logs at most a line a
//     minute, naming no visitor;
//   - the only things read are one bounded history read and two single-row reads of our own flight_history table; nothing is
//     fetched.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No network, before anything that could send is imported: fetch throws and is recorded.
const net = vi.hoisted(() => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url?.url || url));
    throw new Error('flight-page tests: no network');
  };
  return { calls, original };
});
afterAll(() => {
  globalThis.fetch = net.original;
});

// The shell: a fake shaped like the built one (Seo.astro's tag order), unless a test asks for the
// real dist/flight.html.
const shellState = vi.hoisted(() => ({ fake: true, html: '' }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal();
  const readFileSync = (path, ...rest) => {
    if (shellState.fake && String(path).includes('flight.html')) return shellState.html;
    return actual.readFileSync(path, ...rest);
  };
  return { ...actual, readFileSync, default: { ...actual, readFileSync } };
});

// Supabase, faked at its one seam: every table and method is recorded; writes throw.
// `witness` rows stand for the long-running daily flights the archive-alive reads ask about; `guard`
// breaks only the recent-row read and `covered` only the window-start read ('error' | 'hang' |
// 'null' | 'object'); `numberDelayMs` slows only a number's own read.
const db = vi.hoisted(() => ({ history: [], witness: [], snapshots: new Map(), calls: [], errors: {}, data: undefined, hang: false, throwOnFrom: false, guard: undefined, covered: undefined, numberDelayMs: 0 }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      if (db.throwOnFrom) throw new Error('client broke');
      const call = { table, methods: [], filters: {} };
      db.calls.push(call);
      const answer = () => {
        const isListed = Array.isArray(call.filters['in:flight_no']);
        const isGuard = isListed && call.filters['<=service_date'] === undefined;
        const mode = isGuard ? db.guard : isListed ? db.covered : undefined;
        if (mode === 'hang') return new Promise(() => {});
        if (mode === 'error') return Promise.resolve({ data: null, error: { code: 'XX000', message: isGuard ? 'guard failed' : 'coverage failed' } });
        if (mode === 'null') return Promise.resolve({ data: null, error: null });
        if (mode === 'object') return Promise.resolve({ data: { rows: [] }, error: null });
        if (db.hang && table === 'flight_history') return new Promise(() => {});
        if (db.errors[table]) return Promise.resolve({ data: null, error: db.errors[table] });
        if (db.data !== undefined && table === 'flight_history') return Promise.resolve({ data: db.data, error: null });
        if (table === 'flight_history') {
          const f = call.filters;
          const rows = [...db.history, ...db.witness].filter((r) =>
            (f.flight_no === undefined || r.flight_no === f.flight_no)
            && (f['in:flight_no'] === undefined || f['in:flight_no'].includes(r.flight_no))
            && (f.registration === undefined || r.registration === f.registration)
            && (f['>=service_date'] === undefined || r.service_date >= f['>=service_date'])
            && (f['<=service_date'] === undefined || r.service_date <= f['<=service_date']));
          const result = { data: rows.slice(0, call.limit ?? rows.length), error: null };
          if (!isListed && db.numberDelayMs) return new Promise((resolve) => setTimeout(() => resolve(result), db.numberDelayMs));
          return Promise.resolve(result);
        }
        if (table === 'schedule_snapshots') {
          const row = db.snapshots.get(call.filters.cache_key);
          return Promise.resolve({ data: row ? [row] : [], error: null });
        }
        return Promise.resolve({ data: [], error: null });
      };
      const builder = {
        select(cols) { call.methods.push('select'); call.cols = cols; return builder; },
        eq(col, val) { call.methods.push('eq'); call.filters[col] = val; return builder; },
        gt(col, val) { call.methods.push('gt'); call.filters[`>${col}`] = val; return builder; },
        gte(col, val) { call.methods.push('gte'); call.filters[`>=${col}`] = val; return builder; },
        lte(col, val) { call.methods.push('lte'); call.filters[`<=${col}`] = val; return builder; },
        retry(enabled) { call.methods.push('retry'); call.retry = enabled; return builder; },
        in(col, vals) { call.methods.push('in'); call.filters[`in:${col}`] = [...vals]; return builder; },
        order() { call.methods.push('order'); return builder; },
        limit(n) { call.methods.push('limit'); call.limit = n; return builder; },
        abortSignal(signal) { call.methods.push('abortSignal'); call.signal = signal; return builder; },
        then(onOk, onErr) { return answer().then(onOk, onErr); },
      };
      for (const write of ['insert', 'upsert', 'update', 'delete', 'rpc']) {
        builder[write] = () => { call.methods.push(write); throw new Error(`flight pages must never ${write}`); };
      }
      return builder;
    },
  }),
}));

const sightings = vi.hoisted(() => ({ map: new Map() }));
vi.mock(process.cwd() + '/api/_reg-sightings.ts', () => ({
  awaitRegSightings: vi.fn(async () => sightings.map),
}));

import handler, { MISSING_CACHE_CONTROL, PAGE_CACHE_CONTROL, UNKNOWN_FLIGHT_CACHE_CONTROL, __resetFlightPageForTests } from '../api/flight-page.js';
import { __resetFlightForTests, loadFlightPayload } from '../api/flight.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import {
  ALIVE_MEMO_MS,
  ARCHIVE_WITNESS_FLIGHTS,
  FLIGHT_KNOWN_TIMEOUT_MS,
  KNOWN_MEMO_MS,
  NOT_ALIVE_MEMO_MS,
  NOT_ANSWERING_MS,
  STALE_ARCHIVE_MESSAGE,
  STALE_LOG_EVERY_MS,
  UNKNOWN_MEMO_MS,
} from '../src/lib/flight-known.js';
import { renderFlightShell } from '../src/lib/flight-page-seo.js';
import { flightPageView } from '../src/lib/flight-page-view.js';
import { inlineScripts, sha256 } from '../scripts/lib/csp-hashes.mjs';
import { D, ORD_DAY_START, historyRows, inAirCase } from './fixtures/flight-page-fixtures.js';

const FAKE_SHELL = `<!doctype html><html><head><title>Look up a United flight | The Blue Board</title>
<meta name="description" content="x"><meta name="robots" content="index, follow">
<meta property="og:title" content="x"><meta property="og:description" content="x"><meta property="og:url" content="https://theblueboard.co/flight">
<meta property="og:image" content="https://theblueboard.co/og-image.png"><meta property="og:image:type" content="image/png"><meta property="og:image:alt" content="x">
<meta name="twitter:title" content="x"><meta name="twitter:description" content="x"><meta name="twitter:image" content="x"><meta name="twitter:url" content="x">
<link rel="canonical" href="https://theblueboard.co/flight"></head><body><div data-flight-page data-flight-ident="">
<h1 class="font-mono" data-fp-title>Find a United flight</h1></div></body></html>`;

const ROOT = resolve(__dirname, '..');
const DIST_SHELL = join(ROOT, 'dist', 'flight.html');
const hasDist = existsSync(DIST_SHELL);

/** UA929's departure day at ORD, two hours after it left: the fixtures' "now". */
const NOW_MS = (D + 2 * 3600) * 1000;
const ORD_DEP_KEY = `agg:ORD:departures:${ORD_DAY_START}`;

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    send(payload) { this.body = payload; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
}
let ip = 0;
const call = async (query, overrides = {}) => {
  const res = createRes();
  await handler({ method: 'GET', headers: { 'x-real-ip': `10.0.${Math.floor(ip / 250)}.${ip++ % 250}` }, query, ...overrides }, res);
  return { statusCode: res.statusCode, headers: res.headers, body: res.body };
};
const robots = (html) => (String(html).match(/<meta name="robots" content="([^"]*)"/) || [])[1];
/** This function's reads of one number's archive rows (not the archive-alive reads). */
const archiveReads = () => db.calls.filter((c) => c.table === 'flight_history' && !c.filters['in:flight_no']);
/** The archive-alive recent-row reads. */
const guardReads = () => db.calls.filter((c) => c.table === 'flight_history' && c.filters['in:flight_no'] && c.filters['<=service_date'] === undefined);
/** The archive-alive window-start reads. */
const coveredReads = () => db.calls.filter((c) => c.table === 'flight_history' && c.filters['in:flight_no'] && c.filters['<=service_date'] !== undefined);
/** A row for one of the long-running daily flights, dated `date`. */
const witnessRow = (date) => ({ flight_no: ARCHIVE_WITNESS_FLIGHTS?.[0], service_date: date, origin: 'SFO', dest: 'SIN' });
/** A healthy archive: a listed flight has a row today and one near the start of the 32-day window. */
const aliveRows = () => [witnessRow('2026-11-11'), witnessRow('2026-10-12')];

/** What the live handler (dfacb592) sends for a well-formed number: the shell with its head, an hour of CDN. */
function livePage(ident, leg = null, method = 'GET') {
  const shell = shellState.fake ? shellState.html : readFileSync(DIST_SHELL, 'utf8');
  const rendered = renderFlightShell(shell, ident, leg);
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': PAGE_CACHE_CONTROL },
    body: method === 'HEAD' ? '' : rendered.html,
  };
}

function timeoutPage(ident) {
  const page = livePage(ident);
  page.headers['Cache-Control'] = 'public, max-age=0, s-maxage=300';
  return page;
}

/** What the PAGE says for the plain address, from the real /api/flight payload on the same rows. */
async function pageSays(ident) {
  __resetFlightForTests();
  const before = db.calls.length;
  const payload = await loadFlightPayload(ident, NOW_MS, null);
  db.calls.length = before; // the page's own reads are not this function's
  const view = flightPageView(payload, Math.floor(NOW_MS / 1000));
  if (view.status === 'unavailable') return { says: 'unavailable', view };
  // The page's "we have nothing for this number": not-found, no last flight, no 30-day record.
  const unknown = view.status === 'not-found' && !view.route && !view.history;
  if (unknown) expect(view.verdict.text).toBe(`We don't have ${ident} on any United hub board right now.`);
  return { says: unknown ? 'unknown' : 'known', view };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW_MS });
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-key');
  shellState.fake = true;
  shellState.html = FAKE_SHELL;
  db.history = [];
  // The archive is alive unless a test says otherwise: one listed flight has a row today (UTC) and
  // one near the start of the page's 32-day window.
  db.witness = aliveRows();
  db.snapshots.clear();
  db.calls.length = 0;
  db.errors = {};
  db.data = undefined;
  db.hang = false;
  db.throwOnFrom = false;
  db.guard = undefined;
  db.covered = undefined;
  db.numberDelayMs = 0;
  sightings.map = new Map();
  __resetFlightPageForTests();
  __resetFlightForTests();
  __resetRateLimitersForTests();
});
afterEach(() => {
  // Nothing is ever fetched, and only reads of our own table are made.
  expect(net.calls).toEqual([]);
  for (const c of db.calls) {
    expect(c.methods.every((m) => ['select', 'eq', 'gt', 'gte', 'lte', 'in', 'order', 'limit', 'retry', 'abortSignal'].includes(m)), `${c.table}: ${c.methods}`).toBe(true);
  }
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('a made-up flight number', () => {
  it('is the same page, 200, with `noindex, follow` and a short cache; nothing else changes', async () => {
    const res = await call({ ident: 'UA9999' });
    const live = livePage('UA9999');
    expect(res.statusCode).toBe(200);
    expect(res.headers).toEqual({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': UNKNOWN_FLIGHT_CACHE_CONTROL });
    expect(robots(res.body)).toBe('noindex, follow');
    expect(robots(live.body)).toBe('index, follow');
    // Title, canonical, preview tags and body: the live page's, robots value aside.
    expect(res.body.replace('<meta name="robots" content="noindex, follow">', '<meta name="robots" content="index, follow">')).toBe(live.body);
    expect(res.body.match(/<meta name="robots"/g)).toHaveLength(1);
  });

  it('the short cache has no stale window and is far under the known page\'s hour plus a day', () => {
    expect(UNKNOWN_FLIGHT_CACHE_CONTROL).toBe('public, max-age=0, s-maxage=600');
    expect(UNKNOWN_FLIGHT_CACHE_CONTROL).not.toMatch(/stale/);
    expect(PAGE_CACHE_CONTROL).toBe('public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
  });

  it('reads bounded history from the archive for that number, from the page\'s own first day, plus the two archive-alive rows, and nothing else; none of the reads is retried', async () => {
    await call({ ident: 'UA9999' });
    expect(db.calls).toHaveLength(3);
    const [read] = archiveReads();
    expect(read.table).toBe('flight_history');
    expect(read.cols).toBe('service_date,origin,dest,outcome,sched_dep,dep_at,dep_basis');
    expect(read.filters).toEqual({ flight_no: 'UA9999', '>=service_date': '2026-10-10' });
    expect(read.limit).toBe(100);
    expect(read.methods).toEqual(['select', 'eq', 'gte', 'order', 'limit', 'retry', 'abortSignal']);
    const [guard] = guardReads();
    expect(guard.table).toBe('flight_history');
    expect(guard.cols).toBe('service_date');
    expect(guard.filters).toEqual({ 'in:flight_no': [...ARCHIVE_WITNESS_FLIGHTS], '>=service_date': '2026-11-09' });
    expect(guard.limit).toBe(1);
    expect(guard.methods).toEqual(['select', 'in', 'gte', 'limit', 'retry', 'abortSignal']);
    const [covered] = coveredReads();
    expect(covered.table).toBe('flight_history');
    expect(covered.cols).toBe('service_date');
    expect(covered.filters).toEqual({ 'in:flight_no': [...ARCHIVE_WITNESS_FLIGHTS], '>=service_date': '2026-10-10', '<=service_date': '2026-10-14' });
    expect(covered.limit).toBe(1);
    expect(covered.methods).toEqual(['select', 'in', 'gte', 'lte', 'limit', 'retry', 'abortSignal']);
    for (const c of db.calls) expect(c.retry, c.table).toBe(false);
  });

  it('HEAD gets the same headers and no body', async () => {
    const res = await call({ ident: 'UA9999' }, { method: 'HEAD' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe(UNKNOWN_FLIGHT_CACHE_CONTROL);
    expect(res.body).toBe('');
  });
});

describe('a known flight number is byte-identical to the live page', () => {
  it('GET and HEAD: status, headers and body', async () => {
    db.history = historyRows(['2026-11-10', '2026-11-11']);
    expect(await call({ ident: 'UA929' })).toEqual(livePage('UA929'));
    expect(await call({ ident: 'UA929' }, { method: 'HEAD' })).toEqual(livePage('UA929', null, 'HEAD'));
    expect(await call({ ident: 'UA929', utm_source: 'sms' })).toEqual(livePage('UA929'));
  });
});

describe('known or unknown, exactly as the page says it', () => {
  const cases = [
    ['flies today (archive row for today)', () => { db.history = historyRows(['2026-11-10', '2026-11-11']); }, 'UA929', 'known'],
    ['has history but is not flying today', () => { db.history = historyRows(['2026-11-06', '2026-11-07']); }, 'UA929', 'known'],
    ['its newest row is the first day of the page\'s window', () => { db.history = historyRows(['2026-10-10']); }, 'UA929', 'known'],
    ['its only rows are a day outside the page\'s window', () => { db.history = historyRows(['2026-10-08', '2026-10-09']); }, 'UA929', 'unknown'],
    // The page reads no board for a plain address when the archive has nothing (api/flight.ts),
    // so it says "we don't have it" even while the flight sits on a stored board: so does this.
    ['is on a stored board today but has no archive row yet', () => {
      db.snapshots.set(ORD_DEP_KEY, { payload: { flights: [inAirCase().row], meta: { generatedAt: D - 3600 } }, refreshed_at: new Date((D - 3500) * 1000).toISOString() });
    }, 'UA929', 'unknown'],
    ['has rows only under other numbers', () => { db.history = historyRows(['2026-11-10']).map((r) => ({ ...r, flight_no: 'UA930' })); }, 'UA929', 'unknown'],
  ];

  for (const [name, setup, ident, expected] of cases) {
    it(`a flight that ${name}: ${expected}`, async () => {
      setup();
      const { says } = await pageSays(ident);
      expect(says).toBe(expected);
      const res = await call({ ident });
      if (expected === 'known') expect(res).toEqual(livePage(ident));
      else {
        expect(robots(res.body)).toBe('noindex, follow');
        expect(res.headers['Cache-Control']).toBe(UNKNOWN_FLIGHT_CACHE_CONTROL);
      }
    });
  }

  it('a page for one leg is the live page and reads nothing, even for a number with no archive row (the page looks for a named leg on the boards)', async () => {
    db.snapshots.set(ORD_DEP_KEY, { payload: { flights: [inAirCase().row], meta: { generatedAt: D - 3600 } }, refreshed_at: new Date((D - 3500) * 1000).toISOString() });
    const leg = { from: 'ORD', to: 'LHR', date: '2026-11-11' };
    // The page, asked for that leg, finds it on the board.
    __resetFlightForTests();
    const payload = await loadFlightPayload('UA929', NOW_MS, leg);
    expect(payload.status).toBe('ok');
    db.calls.length = 0;
    expect(await call({ ident: 'UA929', ...leg })).toEqual(livePage('UA929', leg));
    // A leg of a made-up number, too: never noindex, never a read.
    const other = { from: 'BOS', to: 'MIA', date: '2026-11-11' };
    expect(await call({ ident: 'UA9999', ...other })).toEqual(livePage('UA9999', other));
    expect(archiveReads()).toEqual([]);
    expect(guardReads()).toEqual([]);
  });

  it('a malformed leg is the plain page, and is judged like it', async () => {
    const res = await call({ ident: 'UA9999', from: 'ORD', to: 'ORD', date: 'soon' });
    expect(robots(res.body)).toBe('noindex, follow');
  });
});

describe('any doubt serves the live page, remembers nothing, and the next request asks again', () => {
  const doubts = [
    ['a database error', () => { db.errors.flight_history = { code: 'XX000', message: 'internal error' }; }],
    ['a missing table', () => { db.errors.flight_history = { code: '42P01', message: 'relation "public.flight_history" does not exist' }; }],
    ['a table PostgREST cannot see', () => { db.errors.flight_history = { code: 'PGRST205', message: "Could not find the table 'public.flight_history' in the schema cache" }; }],
    ['an answer with no rows array (null)', () => { db.data = null; }],
    ['an answer with no rows array (an object)', () => { db.data = { rows: [] }; }],
    ['a client that throws', () => { db.throwOnFrom = true; }],
    ['missing settings', () => { vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', ''); }],
  ];

  for (const [name, setup] of doubts) {
    it(name, async () => {
      setup();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(await call({ ident: 'UA9999' })).toEqual(livePage('UA9999'));
      expect(await call({ ident: 'UA9999', utm_source: 'x' })).toEqual(livePage('UA9999'));
      const askedWhileBroken = archiveReads().length;
      // The database recovers: the very next request asks, and gets the true answer.
      db.errors = {};
      db.data = undefined;
      db.throwOnFrom = false;
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-key');
      const res = await call({ ident: 'UA9999' });
      expect(robots(res.body)).toBe('noindex, follow');
      expect(archiveReads()).toHaveLength(askedWhileBroken + 1);
    });
  }

  it('a database that does not answer in time', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW_MS });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.hang = true;
    const pending = call({ ident: 'UA9999' });
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS);
    expect(await pending).toEqual(timeoutPage('UA9999'));
    // The stuck read was cancelled, not left running.
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS);
    expect(archiveReads()[0].signal.aborted).toBe(true);
    db.hang = false;
    // The archive counts as not answering for a minute (nothing read); then it is asked again.
    vi.setSystemTime(NOW_MS + FLIGHT_KNOWN_TIMEOUT_MS + NOT_ANSWERING_MS);
    const res = await call({ ident: 'UA9999' });
    expect(robots(res.body)).toBe('noindex, follow');
    expect(archiveReads()).toHaveLength(2);
  });
});

describe('the per-flight memory', () => {
  it('the same number under different query strings reads the archive once', async () => {
    const queries = [{}, { utm_source: 'a' }, { utm_source: 'b' }, { fbclid: 'x' }, { from: 'ORD' }, { date: '2026-11-11' }];
    for (const q of queries) expect(robots((await call({ ident: 'UA9999', ...q })).body)).toBe('noindex, follow');
    db.history = historyRows(['2026-11-10']);
    for (const q of queries) expect(await call({ ident: 'UA929', ...q })).toEqual(livePage('UA929'));
    expect(archiveReads().map((c) => c.filters.flight_no)).toEqual(['UA9999', 'UA929']);
  });

  it('"unknown" expires: a number that starts flying is asked again after UNKNOWN_MEMO_MS', async () => {
    expect(robots((await call({ ident: 'UA929' })).body)).toBe('noindex, follow');
    db.history = historyRows(['2026-11-11']); // the archive picks it up
    vi.setSystemTime(NOW_MS + UNKNOWN_MEMO_MS - 1);
    expect(robots((await call({ ident: 'UA929' })).body)).toBe('noindex, follow');
    vi.setSystemTime(NOW_MS + UNKNOWN_MEMO_MS);
    expect(await call({ ident: 'UA929' })).toEqual(livePage('UA929'));
    expect(archiveReads()).toHaveLength(2);
  });

  it('"known" is remembered for KNOWN_MEMO_MS', async () => {
    db.history = historyRows(['2026-11-11']);
    await call({ ident: 'UA929' });
    vi.setSystemTime(NOW_MS + KNOWN_MEMO_MS - 1);
    await call({ ident: 'UA929' });
    expect(archiveReads()).toHaveLength(1);
    vi.setSystemTime(NOW_MS + KNOWN_MEMO_MS);
    await call({ ident: 'UA929' });
    expect(archiveReads()).toHaveLength(2);
  });
});

describe('noindex also needs the archive to be alive', () => {
  it('alive (a listed flight has a row since UTC today minus two days) + an empty number: noindex', async () => {
    const res = await call({ ident: 'UA9999' });
    expect(robots(res.body)).toBe('noindex, follow');
    expect(res.headers['Cache-Control']).toBe(UNKNOWN_FLIGHT_CACHE_CONTROL);
    expect(guardReads()).toHaveLength(1);
    // A row exactly two days back still counts.
    __resetFlightPageForTests();
    db.witness = [witnessRow('2026-11-09'), witnessRow('2026-10-12')];
    expect(robots((await call({ ident: 'UA9998' })).body)).toBe('noindex, follow');
  });

  it('not alive (no listed flight has a row since then) + an empty number: the live page, though the page itself says it has nothing', async () => {
    db.witness = [witnessRow('2026-11-08')]; // three days back: the writer has stopped
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await pageSays('UA9999')).says).toBe('unknown');
    expect(await call({ ident: 'UA9999' })).toEqual(livePage('UA9999'));
    db.witness = [];
    __resetFlightPageForTests();
    expect(await call({ ident: 'UA9999' })).toEqual(livePage('UA9999'));
  });

  for (const mode of ['error', 'null', 'object']) {
    it(`a guard read that ${mode === 'error' ? 'errors' : `answers ${mode} instead of rows`}: the live page, asked again next time`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      db.guard = mode;
      expect(await call({ ident: 'UA9999' })).toEqual(livePage('UA9999'));
      expect(await call({ ident: 'UA9999', utm_source: 'x' })).toEqual(livePage('UA9999'));
      expect(guardReads()).toHaveLength(2);
      db.guard = undefined;
      expect(robots((await call({ ident: 'UA9999' })).body)).toBe('noindex, follow');
      expect(guardReads()).toHaveLength(3);
    });
  }

  it('a guard read that hangs: the live page after the 800 ms limit, not later', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW_MS });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.guard = 'hang';
    let res = null;
    call({ ident: 'UA9999' }).then((r) => { res = r; });
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 1);
    expect(res).toBe(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(res).toEqual(timeoutPage('UA9999'));
  });

  it('both reads share one budget: a slow number read plus a guard that never answers still ends at 800 ms', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW_MS });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.numberDelayMs = 700;
    db.guard = db.covered = 'hang';
    let res = null;
    call({ ident: 'UA9999' }).then((r) => { res = r; });
    await vi.advanceTimersByTimeAsync(0);
    expect(archiveReads()).toHaveLength(1);
    expect(db.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 1);
    expect(guardReads()).toHaveLength(1);
    expect(coveredReads()).toHaveLength(1);
    expect(res).toBe(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(res).toEqual(timeoutPage('UA9999'));
    expect(guardReads()[0].signal.aborted).toBe(true);
    expect(coveredReads()[0].signal.aborted).toBe(true);
  });

  it('a known number is the live page at once, whatever the guard says, and never waits on it', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW_MS });
    db.history = historyRows(['2026-11-11']);
    db.guard = 'hang';
    // No timer is advanced: a wait on the guard would never end.
    expect(await call({ ident: 'UA929' })).toEqual(livePage('UA929'));
    expect(db.calls).toHaveLength(1);
    db.guard = undefined;
    db.witness = [];
    __resetFlightPageForTests();
    expect(await call({ ident: 'UA929' })).toEqual(livePage('UA929'));
  });

  it('"alive" is remembered for ALIVE_MEMO_MS; "not alive" is asked again after NOT_ALIVE_MEMO_MS', async () => {
    expect(robots((await call({ ident: 'UA9001' })).body)).toBe('noindex, follow');
    vi.setSystemTime(NOW_MS + ALIVE_MEMO_MS - 1);
    expect(robots((await call({ ident: 'UA9002' })).body)).toBe('noindex, follow');
    expect(guardReads()).toHaveLength(1);
    vi.setSystemTime(NOW_MS + ALIVE_MEMO_MS);
    db.witness = []; // the archive stops being written
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await call({ ident: 'UA9003' })).toEqual(livePage('UA9003'));
    expect(guardReads()).toHaveLength(2);
    db.witness = aliveRows(); // …and starts again
    vi.setSystemTime(NOW_MS + ALIVE_MEMO_MS + NOT_ALIVE_MEMO_MS - 1);
    expect(await call({ ident: 'UA9004' })).toEqual(livePage('UA9004'));
    expect(guardReads()).toHaveLength(2);
    vi.setSystemTime(NOW_MS + ALIVE_MEMO_MS + NOT_ALIVE_MEMO_MS);
    expect(robots((await call({ ident: 'UA9005' })).body)).toBe('noindex, follow');
    expect(guardReads()).toHaveLength(3);
  });

  it('a stale archive is logged at most once per instance per 10 minutes, naming no flight', async () => {
    db.witness = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const staleLines = () => warn.mock.calls.filter(([m]) => /stale/.test(String(m)));
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(NOW_MS + i * NOT_ALIVE_MEMO_MS);
      expect(await call({ ident: `UA${9001 + i}` })).toEqual(livePage(`UA${9001 + i}`));
    }
    expect(guardReads()).toHaveLength(5);
    expect(staleLines()).toEqual([[STALE_ARCHIVE_MESSAGE]]);
    expect(STALE_ARCHIVE_MESSAGE).not.toMatch(/UA\d/);
    vi.setSystemTime(NOW_MS + STALE_LOG_EVERY_MS);
    await call({ ident: 'UA9100' });
    expect(staleLines()).toHaveLength(2);
  });
});

describe('noindex also needs the archive to cover the start of the page\'s window', () => {
  it('E6: a writer back after a long gap (one fresh listed row, a real number\'s last row 40 days old): indexable, though the page itself says it has nothing', async () => {
    db.witness = [witnessRow('2026-11-11')];
    db.history = historyRows(['2026-10-02']); // UA929, 40 days back
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await pageSays('UA929')).says).toBe('unknown');
    expect(await call({ ident: 'UA929' })).toEqual(livePage('UA929'));
    expect(coveredReads()).toHaveLength(1);
  });

  it('a table emptied and refilled an hour ago (listed rows only from today on): every number is the live page', async () => {
    db.witness = [witnessRow('2026-11-11'), witnessRow('2026-11-12')];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const ident of ['UA9999', 'UA929']) expect(await call({ ident })).toEqual(livePage(ident));
  });

  it('a healthy archive (listed rows today and near the window\'s start): a made-up number is noindex', async () => {
    expect(robots((await call({ ident: 'UA9999' })).body)).toBe('noindex, follow');
    expect([guardReads().length, coveredReads().length]).toEqual([1, 1]);
  });

  for (const mode of ['error', 'null', 'object']) {
    it(`a coverage read that ${mode === 'error' ? 'errors' : `answers ${mode} instead of rows`}: the live page, asked again next time`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      db.covered = mode;
      expect(await call({ ident: 'UA9999' })).toEqual(livePage('UA9999'));
      expect(await call({ ident: 'UA9999', utm_source: 'x' })).toEqual(livePage('UA9999'));
      expect(coveredReads()).toHaveLength(2);
      db.covered = undefined;
      expect(robots((await call({ ident: 'UA9999' })).body)).toBe('noindex, follow');
    });
  }

  it('a coverage read that hangs: the live page at the 800 ms limit; a known number never waits on it', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW_MS });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.covered = 'hang';
    let res = null;
    call({ ident: 'UA9999' }).then((r) => { res = r; });
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 1);
    expect(res).toBe(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(res).toEqual(timeoutPage('UA9999'));
    db.history = historyRows(['2026-11-11']);
    expect(await call({ ident: 'UA929' })).toEqual(timeoutPage('UA929')); // no timer advanced
  });
});

describe('error lines while the database fails', () => {
  it('logs each failed guard separately after a clean miss, and retries on recovery', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.guard = db.covered = 'error';
    for (const ident of ['UA9999', 'UA9998']) expect(await call({ ident })).toEqual(livePage(ident));
    expect(errors).toHaveBeenCalledTimes(2);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('archive-alive check failed'));
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('archive-coverage check failed'));
    db.guard = db.covered = undefined;
    expect(robots((await call({ ident: 'UA9999' })).body)).toBe('noindex, follow');
  });

  it('the first line per read, then at most one per read per minute with a count of the dropped ones; none names the visitor', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.errors.flight_history = { code: 'XX000', message: 'internal error' };
    const visit = (ident, at) => {
      vi.setSystemTime(at);
      const res = createRes();
      return handler({ method: 'GET', headers: { 'x-real-ip': '203.0.113.77', 'x-forwarded-for': '203.0.113.77' }, query: { ident, utm_source: 'visitor-tracking-tag' } }, res).then(() => res);
    };
    for (let i = 0; i < 5; i++) expect((await visit(`UA${9001 + i}`, NOW_MS + i * 10_000)).statusCode).toBe(200);
    const lines = () => errors.mock.calls.map((args) => args.join(' '));
    expect(lines()).toHaveLength(1);
    expect(lines().filter((l) => /archive check failed for UA9001 /.test(l))).toHaveLength(1);
    await visit('UA9100', NOW_MS + 60_000);
    expect(lines()).toHaveLength(2);
    expect(lines().slice(1).every((l) => /\(4 more like it not logged\)$/.test(l))).toBe(true);
    for (const line of lines()) {
      expect(line).toMatch(/internal error/);
      expect(line).not.toMatch(/203\.0\.113\.77|visitor-tracking-tag|utm_source/);
    }
  });
});

describe('a database that does not answer: one wait per instance per minute, not one per page', () => {
  it('the first uncached page takes the limit; for a minute after, pages make no read and are the live page at once; then one tries again; a recovered database is read normally', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW_MS });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.hang = true;
    let first = null;
    call({ ident: 'UA9999' }).then((r) => { first = r; });
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 1);
    expect(first).toBe(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(first).toEqual(timeoutPage('UA9999'));
    const started = NOW_MS + FLIGHT_KNOWN_TIMEOUT_MS;
    const readsSoFar = db.calls.length;
    expect(readsSoFar).toBe(1);
    // Within the minute, no timer advanced: a made-up number, a known number and a leg address are
    // each the live page at once, and nothing is read.
    db.history = historyRows(['2026-11-11']);
    const leg = { from: 'ORD', to: 'LHR', date: '2026-11-11' };
    expect(await call({ ident: 'UA9998' })).toEqual(timeoutPage('UA9998'));
    expect(await call({ ident: 'UA929' })).toEqual(timeoutPage('UA929'));
    expect(await call({ ident: 'UA9999', ...leg })).toEqual(livePage('UA9999', leg));
    vi.setSystemTime(started + NOT_ANSWERING_MS - 1);
    expect(await call({ ident: 'UA9997' })).toEqual(timeoutPage('UA9997'));
    expect(db.calls.length).toBe(readsSoFar);
    // A minute after it started, one request tries again (still hanging: it waits the limit once).
    vi.setSystemTime(started + NOT_ANSWERING_MS);
    let retry = null;
    call({ ident: 'UA9996' }).then((r) => { retry = r; });
    await vi.advanceTimersByTimeAsync(0);
    expect(db.calls.length).toBe(readsSoFar + 1);
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS);
    expect(retry).toEqual(timeoutPage('UA9996'));
    // The database recovers: after the next minute it is read normally again.
    db.hang = false;
    vi.setSystemTime(started + 2 * NOT_ANSWERING_MS + 2 * FLIGHT_KNOWN_TIMEOUT_MS);
    expect(robots((await call({ ident: 'UA9995' })).body)).toBe('noindex, follow');
    expect(await call({ ident: 'UA929' })).toEqual(livePage('UA929'));
  });

  it('concurrent first requests share the one wait: one that came in later is released at the same moment', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW_MS });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.hang = true;
    const done = {};
    call({ ident: 'UA9001' }).then((r) => { done.a = r; });
    await vi.advanceTimersByTimeAsync(400);
    call({ ident: 'UA9002' }).then((r) => { done.b = r; });
    await vi.advanceTimersByTimeAsync(FLIGHT_KNOWN_TIMEOUT_MS - 400);
    expect(done).toEqual({ a: timeoutPage('UA9001'), b: timeoutPage('UA9002') });
    expect([archiveReads().length, guardReads().length, coveredReads().length]).toEqual([2, 0, 0]);
  });

  it('a fast failure does not start the minute: the next page reads again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.errors.flight_history = { code: 'XX000', message: 'internal error' };
    await call({ ident: 'UA9999' });
    await call({ ident: 'UA9998' });
    expect(archiveReads()).toHaveLength(2);
  });
});

describe('a long or multi-line database error in the log', () => {
  it('is one line, its message cut to 200 characters', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.errors.flight_history = { code: 'XX000', message: `<html>\n<body>\n${'<p>origin error</p>\n'.repeat(100)}</body>\n</html>` };
    await call({ ident: 'UA9999' });
    const lines = errors.mock.calls.map((args) => args.join(' '));
    expect(lines).toHaveLength(1);
    for (const line of lines) {
      expect(line).not.toMatch(/\n/);
      const message = line.match(/ \((.*)\); served indexable$/)[1];
      expect(message.length).toBeLessThanOrEqual(200);
      expect(message.startsWith('<html> <body> <p>origin error</p> <p>origin error</p>')).toBe(true);
    }
  });
});

describe('what does not change', () => {
  it('non-canonical spellings still 308 to the canonical address, reading nothing', async () => {
    for (const ident of ['ua929', 'UAL929', 'UA 929', 'UA0929']) {
      const res = await call({ ident, utm_source: 'sms' });
      expect(res).toEqual({ statusCode: 308, headers: { 'Cache-Control': PAGE_CACHE_CONTROL, Location: '/flight/UA929?utm_source=sms' }, body: null });
    }
    expect(db.calls).toEqual([]);
  });

  it('a malformed address is still the noindex 404 lookup page, reading nothing', async () => {
    const res = await call({ ident: 'hello' });
    expect(res.statusCode).toBe(404);
    expect(res.headers).toEqual({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': MISSING_CACHE_CONTROL });
    expect(robots(res.body)).toBe('noindex, follow');
    expect(db.calls).toEqual([]);
  });

  it('a shell that stopped matching is still served generic, reading nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    shellState.html = FAKE_SHELL.replace('<link rel="canonical"', '<link data-x rel="canonical"');
    const res = await call({ ident: 'UA9999' });
    expect(res).toEqual({ statusCode: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=300' }, body: shellState.html });
    expect(db.calls).toEqual([]);
  });

  it('only GET and HEAD, reading nothing for anything else', async () => {
    expect((await call({ ident: 'UA9999' }, { method: 'POST' })).statusCode).toBe(405);
    expect(db.calls).toEqual([]);
  });

  it('the per-address rate limit is unchanged: the 61st request in a minute is a no-store 429 and reads nothing', async () => {
    const req = (res) => handler({ method: 'GET', headers: { 'x-real-ip': '192.0.2.1' }, query: { ident: 'UA9999' } }, res);
    for (let i = 0; i < 60; i++) {
      const res = createRes();
      await req(res);
      expect(res.statusCode).toBe(200);
    }
    const reads = archiveReads().length;
    const res = createRes();
    await req(res);
    expect(res.statusCode).toBe(429);
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(archiveReads()).toHaveLength(reads);
  });

  it('api/flight-page.ts never writes or fetches anything new in its own source', () => {
    const src = readFileSync(join(ROOT, 'api', 'flight-page.ts'), 'utf8').replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/upsert|\.insert\(|\.update\(|\.delete\(|\.rpc\(|forceRefresh|waitUntil/);
    // The one fetch is the shell's own tier 2 (the deployed /flight page), as before.
    expect(src.match(/\bfetch\(/g)).toHaveLength(1);
    expect(src).toMatch(/fetch\(`\$\{SITE_URL\}\/flight`/);
  });
});

describe.skipIf(!hasDist)('on the built shell', () => {
  it('an unknown number differs from the live page only in its robots value, and adds no script', async () => {
    shellState.fake = false;
    const res = await call({ ident: 'UA9999' });
    const live = livePage('UA9999');
    expect(robots(res.body)).toBe('noindex, follow');
    expect(res.body.match(/<meta name="robots"/g)).toHaveLength(1);
    expect(res.body.replace('<meta name="robots" content="noindex, follow">', '<meta name="robots" content="index, follow">')).toBe(live.body);
    expect(inlineScripts(res.body).map(sha256)).toEqual(inlineScripts(live.body).map(sha256));
  });

  it('renders measured history through the real GET handler before JavaScript', async () => {
    shellState.fake = false;
    vi.setSystemTime(new Date('2026-11-12T12:00:00Z'));
    db.history = historyRows(['2026-11-09', '2026-11-10', '2026-11-11']);
    const {body, statusCode} = await call({ ident:'UA929' });
    expect(statusCode).toBe(200);
    expect(robots(body)).toBe('index, follow');
    expect(body).toContain('<link rel="canonical" href="https://theblueboard.co/flight/UA929"');
    expect(body).toMatch(/<title>United UA929 Flight Status .+Chicago.+London/);
    expect(body).toContain('data-fp-archive data-route="ORD-LHR"');
    expect(body).toContain('On time 3 of 3 days');
    expect(body).toContain('2026-11-11 · 4 min after schedule');
    expect(body).not.toContain('id="flight-directory"');
    expect(archiveReads()).toHaveLength(1);
  });

  it('a known number with too little history keeps the generic flight page', async () => {
    shellState.fake = false;
    db.history = historyRows(['2026-11-11']);
    expect(await call({ ident: 'UA929' })).toEqual(livePage('UA929'));
  });
});
