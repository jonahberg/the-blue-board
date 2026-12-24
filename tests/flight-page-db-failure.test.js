// The flight page against a FAILING database, through the real database client (supabase-js and
// postgrest-js as installed; nothing faked at the client). By default the client waits and retries
// a read that hit a network error, a 503 or a 520 (1 s, then 2 s, then 4 s), so the 800 ms limit
// cut in during that wait and every uncached flight page, real flights included, took 800 ms longer
// while the database was down, with "timed out" in the log instead of the cause. The page's reads
// must fail at once instead: no added time, the live page, the real cause in the log.
//
// No socket can open: before anything is imported, every socket connect (net, and tls and http on
// top of it) and every lookup refuses, and fetch answers only for a fake database origin (and
// records each request).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const net = await vi.hoisted(async () => {
  const attempts = [];
  const restore = [];
  const refuse = (kind) => () => {
    attempts.push(kind);
    throw new Error(`no network in tests: ${kind}`);
  };
  // Every socket, whichever export opened it (named or default, net, tls or http), connects through
  // net.Socket.prototype.connect.
  const { Socket } = (await import('node:net')).default;
  const socketConnect = Socket.prototype.connect;
  Socket.prototype.connect = refuse('net.Socket.connect');
  restore.push(() => { Socket.prototype.connect = socketConnect; });
  for (const name of ['node:net', 'node:tls', 'node:http', 'node:https', 'node:dns']) {
    const mod = await import(name);
    const target = mod.default || mod;
    for (const key of ['connect', 'createConnection', 'request', 'get', 'lookup', 'resolve']) {
      if (typeof target[key] !== 'function') continue;
      const original = target[key];
      restore.push(() => { target[key] = original; });
      target[key] = refuse(`${name}.${key}`);
    }
  }
  const { syncBuiltinESMExports } = await import('node:module');
  syncBuiltinESMExports?.();
  if (globalThis.Bun) {
    const original = globalThis.Bun.connect;
    try {
      globalThis.Bun.connect = refuse('Bun.connect');
      restore.push(() => { globalThis.Bun.connect = original; });
    } catch { /* read-only: fetch below is the only way the client sends */ }
  }

  const DB = 'http://127.0.0.1:9';
  const state = { mode: 'ok', rows: [] };
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url || input);
    if (!url.startsWith(DB)) {
      attempts.push(`fetch ${url}`);
      throw new Error('no network in tests: fetch');
    }
    // A real fetch with an aborted signal rejects at once and sends nothing.
    if (init.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    const u = new URL(url);
    const fno = u.searchParams.get('flight_no') || '';
    const dates = u.searchParams.getAll('service_date');
    const kind = fno.startsWith('eq.') ? 'number' : dates.some((d) => d.startsWith('lte.')) ? 'covered' : 'recent';
    requests.push({ kind, url: decodeURIComponent(u.pathname + u.search) });
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (state.failGuardsOnly && kind === 'number') return json([]);
    if (state.mode === 'reject') throw new TypeError('fetch failed');
    if (state.mode === 'http503') return json({ code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.', details: null, hint: null }, 503);
    if (state.mode === 'http520') return new Response('<html>origin error</html>', { status: 520, headers: { 'content-type': 'text/html' } });
    const wanted = fno.startsWith('in.') ? fno.slice(4, -1).split(',') : [fno.slice(3)];
    const gte = dates.find((d) => d.startsWith('gte.'))?.slice(4) || '';
    const lte = dates.find((d) => d.startsWith('lte.'))?.slice(4) || '9999-12-31';
    const rows = state.rows.filter((r) => wanted.includes(r.flight_no) && r.service_date >= gte && r.service_date <= lte);
    return json(rows.slice(0, Number(u.searchParams.get('limit')) || rows.length).map((r) => ({ service_date: r.service_date })));
  };
  const env = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  process.env.NEXT_PUBLIC_SUPABASE_URL = DB;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  return { attempts, restore, state, requests, originalFetch, env };
});

const shellState = vi.hoisted(() => ({ html: '' }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal();
  const readFileSync = (path, ...rest) => (String(path).includes('flight.html') ? shellState.html : actual.readFileSync(path, ...rest));
  return { ...actual, readFileSync, default: { ...actual, readFileSync } };
});

import handler, { PAGE_CACHE_CONTROL, __resetFlightPageForTests } from '../api/flight-page.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { getSupabaseAdmin } from '../api/_schedule-snapshots.js';
import { renderFlightShell } from '../src/lib/flight-page-seo.js';

const FAKE_SHELL = `<!doctype html><html><head><title>Look up a United flight | The Blue Board</title>
<meta name="description" content="x"><meta name="robots" content="index, follow">
<meta property="og:title" content="x"><meta property="og:description" content="x"><meta property="og:url" content="https://theblueboard.co/flight">
<meta property="og:image" content="https://theblueboard.co/og-image.png"><meta property="og:image:type" content="image/png"><meta property="og:image:alt" content="x">
<meta name="twitter:title" content="x"><meta name="twitter:description" content="x"><meta name="twitter:image" content="x"><meta name="twitter:url" content="x">
<link rel="canonical" href="https://theblueboard.co/flight"></head><body><div data-flight-page data-flight-ident="">
<h1 class="font-mono" data-fp-title>Find a United flight</h1></div></body></html>`;

const NOW_MS = Date.parse('2026-11-11T23:45:00Z');
/** A real flight (UA929 today), and a listed long-running flight today and near the window's start. */
const HEALTHY_ROWS = [
  { flight_no: 'UA929', service_date: '2026-11-11' },
  { flight_no: 'UA1', service_date: '2026-11-11' },
  { flight_no: 'UA1', service_date: '2026-10-12' },
];

let ip = 0;
async function visit(ident) {
  const res = {
    statusCode: 200, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    send(payload) { this.body = payload; return this; },
    end() { return this; },
  };
  const started = performance.now();
  await handler({ method: 'GET', headers: { 'x-real-ip': `10.9.0.${ip++ % 250}` }, query: { ident } }, res);
  return { ms: performance.now() - started, statusCode: res.statusCode, headers: res.headers, body: res.body };
}
const livePage = (ident) => ({
  statusCode: 200,
  headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': PAGE_CACHE_CONTROL },
  body: renderFlightShell(FAKE_SHELL, ident).html,
});
const robots = (html) => (String(html).match(/<meta name="robots" content="([^"]*)"/) || [])[1];

beforeAll(async () => {
  // The client is built once per instance; build it here so no test times its first load.
  expect(await getSupabaseAdmin()).toBeTruthy();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW_MS });
  shellState.html = FAKE_SHELL;
  net.state.mode = 'ok';
  net.state.failGuardsOnly = false;
  net.state.rows = [...HEALTHY_ROWS];
  net.requests.length = 0;
  __resetFlightPageForTests();
  __resetRateLimitersForTests();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
afterAll(() => {
  expect(net.attempts).toEqual([]);
  for (const undo of net.restore) undo();
  globalThis.fetch = net.originalFetch;
  if (net.env.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = net.env.url;
  if (net.env.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = net.env.key;
});

describe('no socket can open in this file', () => {
  it('sockets refuse, and fetch answers only for the fake database', async () => {
    // Probed on a Unix socket path that does not exist, so a broken block would still reach no
    // network: it would fail to find the file instead of throwing "no network".
    const missing = '/nonexistent-dir-for-flight-page-tests/s.sock';
    const { connect, createConnection } = await import('node:net');
    const tls = (await import('node:tls')).default;
    const http = (await import('node:http')).default;
    expect(() => connect({ path: missing })).toThrow(/no network/);
    expect(() => createConnection({ path: missing })).toThrow(/no network/);
    expect(() => tls.connect({ path: missing })).toThrow(/no network/);
    expect(() => http.request({ socketPath: missing, path: '/' })).toThrow(/no network/);
    await expect(globalThis.fetch('https://example.com/')).rejects.toThrow(/no network/);
    net.attempts.length = 0; // these were this test's own, on purpose
  });
});

describe('a healthy database, through the real client', () => {
  it('a real flight is the live page, a made-up number is noindex, each read is sent once', async () => {
    const known = await visit('UA929');
    expect({ ...known, ms: undefined }).toEqual({ ...livePage('UA929'), ms: undefined });
    expect(net.requests.map((r) => r.kind)).toEqual(['number']);
    const madeUp = await visit('UA9999');
    expect(robots(madeUp.body)).toBe('noindex, follow');
    const kinds = net.requests.map((r) => r.kind).sort();
    expect(kinds).toEqual(['covered', 'number', 'number', 'recent']);
    const covered = net.requests.find((r) => r.kind === 'covered').url;
    expect(covered).toContain('flight_no=in.(UA1,UA2,');
    expect(covered).toContain('service_date=gte.2026-10-10');
    expect(covered).toContain('service_date=lte.2026-10-14');
    expect(covered).toContain('limit=1');
  });
});

describe('a failing database, through the real client', () => {
  const failures = [
    ['a network error', 'reject', /TypeError: fetch failed/],
    ['a 503', 'http503', /Could not query the database for the schema cache/],
    ['a 520', 'http520', /origin error|520/],
  ];

  for (const [name, mode, cause] of failures) {
    it.each([
      ['number', false, { number: 2 }],
      ['guards after a clean miss', true, { number: 2, recent: 2, covered: 2 }],
    ])(`${name} on %s: immediate live pages, no retries, real cause logged`, async (_, failGuardsOnly, expected) => {
      net.state.failGuardsOnly = failGuardsOnly;
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      net.state.mode = mode;
      for (const ident of ['UA929', 'UA9999']) {
        const page = await visit(ident);
        expect({ ...page, ms: undefined }, ident).toEqual({ ...livePage(ident), ms: undefined });
        // The live site adds nothing here; the 800 ms limit must never be what ends the wait.
        expect(page.ms, ident).toBeLessThan(400);
      }
      const counts = {};
      for (const r of net.requests) counts[r.kind] = (counts[r.kind] || 0) + 1;
      expect(counts).toEqual(expected);
      const lines = errors.mock.calls.map((args) => args.join(' '));
      expect(lines).toHaveLength(failGuardsOnly ? 2 : 1);
      for (const line of lines) {
        expect(line).toMatch(cause);
        expect(line).not.toMatch(/timed out/);
      }
    });
  }
});
