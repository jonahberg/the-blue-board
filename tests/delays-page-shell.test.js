// /delays — the static shell Astro builds (dist/delays-shell.html), served by api/delays-page.ts with
// the latest brief and the indexable head substituted in. What this file proves:
//   - the served page is the built shell with the /delays head and the brief, cached by state;
//   - every state (fresh calm, watch, disrupted, stale, missing) passes the build's own CSP hash
//     check on the SERVED bytes, axe's structural rules, and the SERP length limits;
//   - one bounded database read per CDN miss: a 30 s memo and a timeout; a query string is ignored
//     and never costs a read of its own; a failed or slow read renders as "cannot confirm", never a 5xx;
//   - a missing shell degrades to the live map, never an error;
//   - vercel.json routes /delays to the function after the filesystem, /delays/ to /delays, gives
//     it the site CSP and NOT /api/'s noindex header, and nothing static shadows it;
//   - the shell itself is noindex and in no sitemap; /delays is in the sitemap and the route surface.
// The dist checks need `bun run build` first; like tests/flight-page-shell.test.js they skip locally
// without dist/ and fail in CI.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import axe from 'axe-core';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTransformedRoutes } from '@vercel/routing-utils';

import { inlineScripts, sha256 } from '../scripts/lib/csp-hashes.mjs';
import { fakeSupabase } from './fixtures/fake-supabase.js';
import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { buildTemplateBrief } from '../src/lib/brief-template.js';
import { CALM_LINE, DELAYS_META, UNCONFIRMED_HEADLINE } from '../src/lib/delays-page.js';
import { DESCRIPTION_MAX, SHARE_TITLE_MAX, TITLE_MAX } from '../src/lib/page-seo.js';
import { isKnownRoutePath } from '../src/lib/site-routes.js';
import { resolveAgentResponse } from '../src/lib/agent-negotiation.js';
import { GET as getSitemap } from '../src/pages/sitemap.xml.ts';

const supabaseMocks = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn(async () => null) }));
vi.mock('../api/_schedule-snapshots.js', () => supabaseMocks);

const fsState = vi.hoisted(() => ({ hideShell: false }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal();
  const readFileSync = (path, ...rest) => {
    if (fsState.hideShell && String(path).includes('delays-shell.html')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return actual.readFileSync(path, ...rest);
  };
  return { ...actual, readFileSync, default: { ...actual, readFileSync } };
});

import handler, {
  PAGE_CACHE_CONTROL,
  UNCONFIRMED_CACHE_CONTROL,
  __resetDelaysPageForTests,
  __setBriefReadTimeoutForTests,
} from '../api/delays-page.js';
import { __resetBriefStoreForTests } from '../api/_brief-store.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';

const ROOT = resolve(__dirname, '..');
const SHELL = join(ROOT, 'dist', 'delays-shell.html');
const hasDist = existsSync(SHELL);
if (!hasDist && process.env.CI) throw new Error('dist/ is missing in CI — run `bun run build` before `bun run test`');
if (!hasDist) console.warn('[delays-page-shell] dist/ not built — skipping the built-shell checks. Run `bun run build` first.');

const vercelJson = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
const csp = vercelJson.headers.find((h) => h.source === '/(.*)').headers.find((h) => h.key === 'Content-Security-Policy').value;
const scriptSrc = csp.match(/script-src\s+([^;]+)/)[1];

function fixtureRow(name, { checked = 5 } = {}) {
  const fx = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'brief', `${name}.json`), 'utf8'));
  const nowMs = Date.parse(fx.nowIso);
  const facts = buildBriefFacts(fx.sources, { nowMs }).facts;
  const t = buildTemplateBrief(facts);
  return {
    nowMs,
    row: {
      id: 9, generated_at: new Date(nowMs - 20 * 60_000).toISOString(), checked_at: new Date(nowMs - checked * 60_000).toISOString(),
      source: 'model', template_reason: null, tone: t.tone, headline: t.headline, items: t.items, traveler_note: t.traveler_note,
      headline_fact_ids: t.headline_fact_ids ?? [], facts, facts_hash: 'b'.repeat(64), verifier: { itemsIn: t.items.length },
    },
  };
}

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
const call = async (overrides = {}) => {
  const res = createRes();
  await handler({ method: 'GET', headers: {}, url: '/api/delays-page', ...overrides }, res);
  return res;
};
const tag = (html, re) => (html.match(re) || [])[1];

/** Serve the page with this table behind the read, at this moment. */
function withBriefs(rows, nowMs, options = {}) {
  vi.setSystemTime(nowMs);
  const db = fakeSupabase({ tables: { ops_briefs: rows }, ...options });
  supabaseMocks.getSupabaseAdmin.mockResolvedValue(db.client);
  return db;
}
const reads = (db) => db.calls.filter((c) => c.table === 'ops_briefs').length;

async function axeViolations(html) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://theblueboard.co/delays' });
  try {
    dom.window.eval(axe.source);
    const result = await dom.window.axe.run(dom.window.document, { rules: { 'color-contrast': { enabled: false } }, resultTypes: ['violations'] });
    return result.violations.map((v) => `${v.id} [${v.impact}] ×${v.nodes.length}: ${v.nodes[0]?.target?.join(' ')}`);
  } finally {
    dom.window.close();
  }
}

let fetchSpy;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  fsState.hideShell = false;
  __resetDelaysPageForTests();
  __resetBriefStoreForTests();
  __resetRateLimitersForTests();
  supabaseMocks.getSupabaseAdmin.mockReset();
  supabaseMocks.getSupabaseAdmin.mockResolvedValue(null);
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    throw new Error('unexpected fetch');
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.skipIf(!hasDist)('GET /delays on the built shell', () => {
  const shell = hasDist ? readFileSync(SHELL, 'utf8') : '';

  it('the shell is a template: noindex, with neutral placeholder text and every slot once', () => {
    expect(tag(shell, /<meta name="robots" content="([^"]*)"/)).toBe('noindex, nofollow');
    expect(shell.match(/data-dp-live/g)).toHaveLength(1);
    expect(tag(shell, /data-dp-live>([^<]*)<\/div>/)).toBe('The latest United operations brief appears here.');
    expect(shell).not.toContain(CALM_LINE);
    expect(shell).not.toMatch(/Disrupted|ground stop is/);
    expect(tag(shell, /<h1[^>]*>([^<]*)<\/h1>/)).toBe('United Airlines delays today');
  });

  const states = [
    ['calm', () => fixtureRow('calm-afternoon'), PAGE_CACHE_CONTROL],
    ['watch', () => fixtureRow('watch-two-hub-gdp'), PAGE_CACHE_CONTROL],
    ['disrupted', () => fixtureRow('hub-ground-stop'), PAGE_CACHE_CONTROL],
    ['stale', () => fixtureRow('calm-afternoon', { checked: 45 }), UNCONFIRMED_CACHE_CONTROL],
  ];

  for (const [state, make, cache] of states) {
    it(`${state}: serves the shell with the brief, cached for its state, without fetching anything`, async () => {
      const { row, nowMs } = make();
      withBriefs([row], nowMs);
      const res = await call();
      expect(res.statusCode).toBe(200);
      expect(res.headers['Content-Type']).toBe('text/html; charset=utf-8');
      expect(res.headers['Cache-Control']).toBe(cache);
      const html = res.body;
      expect(tag(html, /data-dp-state="([^"]*)"/)).toBe(state);
      expect(tag(html, /<title>([^<]*)<\/title>/)).toBe(DELAYS_META.title);
      expect(tag(html, /<meta name="robots" content="([^"]*)"/)).toBe('index, follow');
      expect(tag(html, /<link rel="canonical" href="([^"]*)"/)).toBe('https://theblueboard.co/delays');
      expect(html.includes(CALM_LINE)).toBe(state === 'calm');
      if (state === 'stale') expect(html).toContain(UNCONFIRMED_HEADLINE.replace(/'/g, '&#39;'));
      else expect(html).toContain(`>${row.headline}</h2>`);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it(`${state}: passes the CSP — the served page's inline scripts are exactly the shell's, all hashed`, async () => {
      const { row, nowMs } = make();
      withBriefs([row], nowMs);
      const html = (await call()).body;
      const served = inlineScripts(html);
      expect(served.map(sha256)).toEqual(inlineScripts(shell).map(sha256));
      for (const body of served) expect(scriptSrc).toContain(sha256(body));
      for (const [, src] of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) expect(src.startsWith('/')).toBe(true);
      expect(html.match(/<script\b/g)).toHaveLength(shell.match(/<script\b/g).length);
    });

    it(`${state}: has no axe violations and keeps SERP-sized head copy`, async () => {
      const { row, nowMs } = make();
      withBriefs([row], nowMs);
      const html = (await call()).body;
      expect(await axeViolations(html)).toEqual([]);
      expect(tag(html, /<title>([^<]*)<\/title>/).length).toBeLessThanOrEqual(TITLE_MAX);
      expect(tag(html, /<meta name="description" content="([^"]*)"/).length).toBeLessThanOrEqual(DESCRIPTION_MAX);
      expect(tag(html, /<meta property="og:title" content="([^"]*)"/).length).toBeLessThanOrEqual(SHARE_TITLE_MAX);
    }, 30_000);
  }

  it('missing: no brief yet is "cannot confirm", briefly cached, and passes axe', async () => {
    const db = withBriefs([], Date.parse('2026-11-10T21:40:00Z'));
    const res = await call();
    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe(UNCONFIRMED_CACHE_CONTROL);
    expect(tag(res.body, /data-dp-state="([^"]*)"/)).toBe('none');
    expect(res.body).toContain(UNCONFIRMED_HEADLINE.replace(/'/g, '&#39;'));
    // The page's words, that is: the head preloads a font file named "…-wght-normal…".
    expect(tag(res.body, /<main[^>]*>([\s\S]*)<\/main>/)).not.toMatch(/normal/i);
    expect(reads(db)).toBe(1);
    expect(await axeViolations(res.body)).toEqual([]);
  }, 30_000);

  it('unconfigured Supabase, a missing table or a failing read: "cannot confirm", never a 5xx', async () => {
    vi.setSystemTime(Date.parse('2026-11-10T21:40:00Z'));
    let res = await call();
    expect(res.statusCode).toBe(200);
    expect(tag(res.body, /data-dp-state="([^"]*)"/)).toBe('none');
    expect(res.headers['Cache-Control']).toBe(UNCONFIRMED_CACHE_CONTROL);
    __resetDelaysPageForTests();
    withBriefs([], Date.parse('2026-11-10T21:40:00Z'), { failures: { 'ops_briefs.select': { code: '42P01', message: 'relation "ops_briefs" does not exist' } } });
    res = await call();
    expect(res.statusCode).toBe(200);
    expect(tag(res.body, /data-dp-state="([^"]*)"/)).toBe('none');
  });

  it('a read that hangs is cut off by the timeout and renders as "cannot confirm"', async () => {
    vi.setSystemTime(Date.parse('2026-11-10T21:40:00Z'));
    __setBriefReadTimeoutForTests(20);
    supabaseMocks.getSupabaseAdmin.mockResolvedValue({ from: () => ({ select: () => ({ order: () => ({ limit: () => new Promise(() => {}) }) }) }) });
    const res = await call();
    expect(res.statusCode).toBe(200);
    expect(tag(res.body, /data-dp-state="([^"]*)"/)).toBe('none');
    expect(res.headers['Cache-Control']).toBe(UNCONFIRMED_CACHE_CONTROL);
  });

  it('one read per 30 s: the memo serves the row, and a failed read falls back to the last row, judged as any other', async () => {
    const { row, nowMs } = fixtureRow('hub-ground-stop');
    const db = withBriefs([row], nowMs);
    await call();
    await call();
    expect(reads(db)).toBe(1);
    // 31 s later the memo has expired: a failed read keeps the last row (still fresh) on the page,
    // with the short cache, rather than dropping to "cannot confirm" on a blip.
    const failing = withBriefs([], nowMs + 31_000, { failures: { 'ops_briefs.select': { code: 'XX000', message: 'boom' } } });
    const res = await call();
    expect(reads(failing)).toBe(1);
    expect(tag(res.body, /data-dp-state="([^"]*)"/)).toBe('disrupted');
    expect(res.headers['Cache-Control']).toBe(UNCONFIRMED_CACHE_CONTROL);
    // …and a failed read 30 minutes on is the same row, now stale.
    withBriefs([], nowMs + 31 * 60_000, { failures: { 'ops_briefs.select': { code: 'XX000', message: 'boom' } } });
    expect(tag((await call()).body, /data-dp-state="([^"]*)"/)).toBe('stale');
  });

  it('a query string is ignored: the same page, never a redirect, and many of them share one read', async () => {
    const { row, nowMs } = fixtureRow('calm-afternoon');
    const db = withBriefs([row], nowMs);
    for (const url of ['/api/delays-page?utm_source=x', '/api/delays-page?page=2&q=united', '/api/delays-page?a', '/api/delays-page']) {
      const res = await call({ url });
      expect(res.statusCode, url).toBe(200);
      expect(res.headers.Location, url).toBeUndefined();
      expect(tag(res.body, /<link\s+rel="canonical"\s+href="([^"]*)"/), url).toBe('https://theblueboard.co/delays');
      expect(tag(res.body, /data-dp-state="([^"]*)"/), url).toBe('calm');
    }
    // Crawler-invented parameters cannot cost a database read each: the 30 s memo answers them.
    expect(reads(db)).toBe(1);
    // The handler never touches the platform's lazy req.query getter.
    const req = { method: 'GET', headers: {}, url: '/api/delays-page?x=1' };
    Object.defineProperty(req, 'query', { get() { throw new Error('req.query was read'); } });
    const res = createRes();
    await handler(req, res);
    expect(res.statusCode).toBe(200);
  });

  it('only GET and HEAD; a 429 past the rate limit, never cached', async () => {
    const { row, nowMs } = fixtureRow('calm-afternoon');
    withBriefs([row], nowMs);
    const post = await call({ method: 'POST' });
    expect(post.statusCode).toBe(405);
    expect(post.headers.Allow).toBe('GET, HEAD');
    const head = await call({ method: 'HEAD' });
    expect(head.statusCode).toBe(200);
    expect(head.body).toBe('');
    let last;
    for (let i = 0; i < 61; i++) last = await call({ headers: { 'x-real-ip': '203.0.113.7' } });
    expect(last.statusCode).toBe(429);
    expect(last.headers['Cache-Control']).toBe('no-store');
  });
});

describe('the shell lookup tiers', () => {
  const FAKE_SHELL = `<!doctype html><html><head><title>t</title><meta name="description" content="x"><meta name="robots" content="noindex, nofollow">
<meta property="og:title" content="x"><meta property="og:description" content="x"><meta property="og:url" content="x">
<meta name="twitter:title" content="x"><meta name="twitter:description" content="x"><meta name="twitter:url" content="x">
<link rel="canonical" href="x"></head><body><section data-dp-root data-dp-state="static" data-dp-checked-at=""><div data-dp-live>placeholder</div></section></body></html>`;

  it('without the bundled file, fetches the deployed /delays-shell once from the canonical origin', async () => {
    fsState.hideShell = true;
    vi.setSystemTime(Date.parse('2026-11-10T21:40:00Z'));
    fetchSpy.mockImplementation(async (url) => {
      expect(String(url)).toBe('https://theblueboard.co/delays-shell');
      return new Response(FAKE_SHELL, { status: 200 });
    });
    const res = await call();
    expect(res.statusCode).toBe(200);
    expect(tag(res.body, /<meta name="robots" content="([^"]*)"/)).toBe('index, follow');
    await call();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('with neither, sends the reader to the live map — never an error', async () => {
    fsState.hideShell = true;
    fetchSpy.mockImplementation(async () => new Response('nope', { status: 503 }));
    const res = await call();
    expect(res.statusCode).toBe(307);
    expect(res.headers.Location).toBe('/');
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('a shell that stopped matching is a 307 to the live map, not the noindex shell at /delays', async () => {
    fsState.hideShell = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchSpy.mockImplementation(async () => new Response(FAKE_SHELL.replace('<link rel="canonical" href="x">', ''), { status: 200 }));
    const res = await call();
    expect(res.statusCode).toBe(307);
    expect(res.headers.Location).toBe('/');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('canonical×0'));
  });
});

describe('vercel.json routing for /delays', () => {
  const { routes, error } = getTransformedRoutes({
    cleanUrls: vercelJson.cleanUrls,
    trailingSlash: vercelJson.trailingSlash,
    redirects: vercelJson.redirects,
    rewrites: vercelJson.rewrites,
    headers: vercelJson.headers,
  });
  const rewriteFor = (path) => {
    for (const route of routes) {
      if (!route.dest || route.status) continue;
      if (new RegExp(route.src).test(path)) return route.dest;
    }
    return null;
  };
  const redirectFor = (path) => routes.find((r) => r.status && r.headers?.Location && !r.has && new RegExp(r.src).test(path));
  const headersFor = (path) => routes.filter((r) => r.continue && r.headers && new RegExp(r.src).test(path)).map((r) => r.headers);

  it('compiles, rewrites /delays to the function after the filesystem, and 308s /delays/ to it', () => {
    expect(error).toBeNull();
    expect(rewriteFor('/delays')).toBe('/api/delays-page');
    expect(rewriteFor('/delays-shell')).toBeNull();
    const fsIndex = routes.findIndex((r) => r.handle === 'filesystem');
    expect(routes.findIndex((r) => r.dest === '/api/delays-page')).toBeGreaterThan(fsIndex);
    const slash = redirectFor('/delays/');
    expect(slash.status).toBe(308);
    expect(slash.headers.Location).toBe('/delays');
    expect(redirectFor('/delays')).toBeUndefined();
  });

  it('the page gets the site CSP and NOT /api/\'s noindex header', () => {
    const page = headersFor('/delays');
    expect(page.some((h) => /script-src 'self'/.test(h['Content-Security-Policy'] || ''))).toBe(true);
    expect(page.some((h) => h['X-Robots-Tag'])).toBe(false);
  });

  it('bundles the built shell into the function, and nothing static can shadow the rewrite', () => {
    expect(vercelJson.functions['api/delays-page.ts']).toEqual({ maxDuration: 10, includeFiles: 'dist/delays-shell.html' });
    expect(existsSync(join(ROOT, 'src/pages/delays.astro'))).toBe(false);
    expect(existsSync(join(ROOT, 'src/pages/delays'))).toBe(false);
    expect(existsSync(join(ROOT, 'public/delays.html'))).toBe(false);
    if (hasDist) {
      expect(existsSync(join(ROOT, 'dist/delays.html'))).toBe(false);
      expect(existsSync(join(ROOT, 'dist/delays/index.html'))).toBe(false);
    }
  });

  it('is in the sitemap, hourly; the shell is not', async () => {
    const xml = await getSitemap().text();
    expect(xml).toMatch(/<loc>https:\/\/theblueboard\.co\/delays<\/loc>\s*<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>\s*<changefreq>hourly<\/changefreq>/);
    expect(xml).not.toContain('delays-shell');
  });

  it('is a known route: a Markdown client is handed the HTML, not a 404', async () => {
    expect(isKnownRoutePath('/delays')).toBe(true);
    expect(resolveAgentResponse({ pathname: '/delays', accept: 'text/markdown' })).toEqual({ kind: 'html' });
    const { config } = await import('../middleware.ts');
    expect(config.matcher.some((m) => new RegExp(`^${m}$`).test('/delays'))).toBe(true);
  });
});
