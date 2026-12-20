// /flight/:ident — the static shell Astro builds (dist/flight.html), served per flight by
// api/flight-page.ts with its head substituted. What this file proves:
//   - the served page is the built shell with the per-flight title, description, canonical, Open
//     Graph and Twitter tags, without the static finder guide;
//   - it carries no inline script the CSP in vercel.json does not already allow (the build's own
//     hash check, run on the SERVED bytes);
//   - vercel.json routes /flight/:ident and its card to the functions, the page gets the site-wide
//     CSP and does NOT get /api/'s `X-Robots-Tag: noindex` (so it is indexable);
//   - non-canonical spellings 308 to the canonical address, junk is a noindex 404, and a missing
//     shell degrades to the static page instead of an error.
// The dist checks need `bun run build` first; like tests/seo-lengths.test.js they skip locally
// without dist/ and fail in CI.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTransformedRoutes, pathToRegexp } from '@vercel/routing-utils';

import { GET as getSitemap } from '../src/pages/sitemap.xml.ts';
import { inlineScripts, sha256 } from '../scripts/lib/csp-hashes.mjs';
import { flightPageMeta, renderFlightShell, renderMissingFlightShell } from '../src/lib/flight-page-seo.js';
import { DESCRIPTION_MAX, SHARE_TITLE_MAX, TITLE_MAX } from '../src/lib/page-seo.js';

const fsState = vi.hoisted(() => ({ hideShell: false }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal();
  const readFileSync = (path, ...rest) => {
    if (fsState.hideShell && String(path).includes('flight.html')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return actual.readFileSync(path, ...rest);
  };
  return { ...actual, readFileSync, default: { ...actual, readFileSync } };
});

import handler, { PAGE_CACHE_CONTROL, __resetFlightPageForTests } from '../api/flight-page.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';

const ROOT = resolve(__dirname, '..');
const SHELL = join(ROOT, 'dist', 'flight.html');
const hasDist = existsSync(SHELL);
if (!hasDist && process.env.CI) throw new Error('dist/ is missing in CI — run `bun run build` before `bun run test`');
if (!hasDist) console.warn('[flight-page-shell] dist/ not built — skipping the built-shell checks. Run `bun run build` first.');

const vercelJson = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
const csp = vercelJson.headers.find((h) => h.source === '/(.*)').headers.find((h) => h.key === 'Content-Security-Policy').value;
const scriptSrc = csp.match(/script-src\s+([^;]+)/)[1];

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
const call = async (query, overrides = {}) => {
  const res = createRes();
  await handler({ method: 'GET', headers: {}, query, ...overrides }, res);
  return res;
};
const tag = (html, re) => (html.match(re) || [])[1];

/** A shell shaped like the built one (Seo.astro's tag order), for the pure substitution tests. */
const FAKE_SHELL = `<!doctype html><html><head><title>Look up a United flight | The Blue Board</title>
<meta name="description" content="x"><meta name="robots" content="index, follow">
<meta property="og:title" content="x"><meta property="og:description" content="x"><meta property="og:url" content="https://theblueboard.co/flight">
<meta property="og:image" content="https://theblueboard.co/og-image.png"><meta property="og:image:type" content="image/png"><meta property="og:image:alt" content="x">
<meta name="twitter:title" content="x"><meta name="twitter:description" content="x"><meta name="twitter:image" content="x"><meta name="twitter:url" content="x">
<link rel="canonical" href="https://theblueboard.co/flight"></head><body><div data-flight-page data-flight-ident="">
<h1 class="font-mono" data-fp-title>Find a United flight</h1></div></body></html>`;

let fetchSpy;
beforeEach(() => {
  fsState.hideShell = false;
  __resetFlightPageForTests();
  __resetRateLimitersForTests();
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    throw new Error('unexpected fetch');
  });
});
afterEach(() => vi.restoreAllMocks());

describe('flight page head copy', () => {
  it('fits the SERP limits for the longest ident', () => {
    const meta = flightPageMeta('UA9999');
    expect(meta.title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(meta.description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(meta.ogTitle.length).toBeLessThanOrEqual(SHARE_TITLE_MAX);
    expect(meta.canonical).toBe('https://theblueboard.co/flight/UA9999');
    expect(meta.ogImage).toBe('https://theblueboard.co/flight/UA9999/card.png');
  });

  it('substitutes every head tag exactly once and escapes values', () => {
    const out = renderFlightShell(FAKE_SHELL, 'UA929');
    expect(out.ok).toBe(true);
    expect(tag(out.html, /<title>([^<]*)<\/title>/)).toBe('UA929 flight status and on-time history | The Blue Board');
    expect(tag(out.html, /data-flight-ident="([^"]*)"/)).toBe('UA929');
    expect(tag(out.html, /<h1[^>]*>([^<]*)<\/h1>/)).toBe('UA929');
    expect(out.html.replace(/content="[^"]*"|href="[^"]*"|<title>[^<]*<\/title>|data-flight-ident="[^"]*"|<h1[^>]*>[^<]*<\/h1>/g, ''))
      .toBe(FAKE_SHELL.replace(/content="[^"]*"|href="[^"]*"|<title>[^<]*<\/title>|data-flight-ident="[^"]*"|<h1[^>]*>[^<]*<\/h1>/g, ''));
  });

  it('reports, rather than half-serves, a shell that no longer matches', () => {
    const out = renderFlightShell(FAKE_SHELL.replace('<link rel="canonical"', '<link data-x rel="canonical"'), 'UA929');
    expect(out).toEqual({ ok: false, missing: ['canonical×0'] });
  });

  it('marks a non-flight address noindex', () => {
    expect(renderMissingFlightShell(FAKE_SHELL)).toContain('<meta name="robots" content="noindex, follow">');
  });
});

describe.skipIf(!hasDist)('GET /flight/:ident on the built shell', () => {
  const shell = hasDist ? readFileSync(SHELL, 'utf8') : '';

  it('serves the built shell with the per-flight head, CDN-cacheable, without fetching anything', async () => {
    const res = await call({ ident: 'UA929' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toBe('text/html; charset=utf-8');
    expect(res.headers['Cache-Control']).toBe(PAGE_CACHE_CONTROL);
    const html = res.body;
    expect(shell).toContain('data-fp-guide');
    expect(html).not.toContain('data-fp-guide');
    expect(html).not.toContain('Find departures by airport');
    expect(html).toContain('data-fp-lookup');
    expect(html).toContain('data-fp-trip');
    expect(tag(html, /<title>([^<]*)<\/title>/)).toBe('UA929 flight status and on-time history | The Blue Board');
    expect(tag(html, /<link rel="canonical" href="([^"]*)"/)).toBe('https://theblueboard.co/flight/UA929');
    expect(tag(html, /<meta property="og:url" content="([^"]*)"/)).toBe('https://theblueboard.co/flight/UA929');
    expect(tag(html, /<meta property="og:image" content="([^"]*)"/)).toBe('https://theblueboard.co/flight/UA929/card.png');
    expect(tag(html, /<meta name="twitter:image" content="([^"]*)"/)).toBe('https://theblueboard.co/flight/UA929/card.png');
    expect(tag(html, /<meta name="robots" content="([^"]*)"/)).toBe('index, follow');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a page for one leg previews that leg: its card address carries the leg, its canonical does not', async () => {
    const res = await call({ ident: 'UA564', from: 'ORD', to: 'IAH', date: '2026-12-10' });
    const html = res.body;
    const card = 'https://theblueboard.co/flight/UA564/card.png?from=ORD&amp;to=IAH&amp;date=2026-12-10';
    expect(tag(html, /<meta property="og:image" content="([^"]*)"/)).toBe(card);
    expect(tag(html, /<meta name="twitter:image" content="([^"]*)"/)).toBe(card);
    expect(tag(html, /<link rel="canonical" href="([^"]*)"/)).toBe('https://theblueboard.co/flight/UA564');
  });

  it('passes the CSP: every inline script in the SERVED page is hashed in vercel.json, and there are no new ones', async () => {
    const html = (await call({ ident: 'UA929' })).body;
    const served = inlineScripts(html);
    expect(served.map(sha256)).toEqual(inlineScripts(shell).map(sha256));
    for (const body of served) expect(scriptSrc).toContain(sha256(body));
    // Every executable script is an external, same-origin file (or the analytics beacon).
    for (const [, src] of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) expect(src.startsWith('/')).toBe(true);
    expect(html).not.toMatch(/\son[a-z]+="/i);
  });

  it('308s ua929, UAL929 and "UA 929" to /flight/UA929, keeping the visitor\'s query', async () => {
    for (const ident of ['ua929', 'UAL929', 'UA 929', 'UA0929']) {
      const res = await call({ ident, utm_source: 'sms' });
      expect(res.statusCode, ident).toBe(308);
      expect(res.headers.Location).toBe('/flight/UA929?utm_source=sms');
    }
  });

  it('reads the rewrite\'s ident and the visitor\'s query from req.url, never the lazy req.query getter', async () => {
    // In production the rewrite's `?ident=` arrives in req.url (the platform's req.query getter
    // is derived from it), so getQuery sees exactly what req.query would.
    const req = { method: 'GET', headers: {}, url: '/api/flight-page?ident=ua929&utm_source=sms' };
    Object.defineProperty(req, 'query', { get() { throw new Error('req.query was read'); } });
    const res = createRes();
    await handler(req, res);
    expect(res.statusCode).toBe(308);
    expect(res.headers.Location).toBe('/flight/UA929?utm_source=sms');
  });

  it('a non-flight address is the lookup page as a noindex 404', async () => {
    const res = await call({ ident: 'hello' });
    expect(res.statusCode).toBe(404);
    expect(tag(res.body, /<meta name="robots" content="([^"]*)"/)).toBe('noindex, follow');
  });

  it('only GET and HEAD', async () => {
    expect((await call({ ident: 'UA929' }, { method: 'POST' })).statusCode).toBe(405);
    const head = await call({ ident: 'UA929' }, { method: 'HEAD' });
    expect(head.statusCode).toBe(200);
    expect(head.body).toBe('');
  });
});

describe('the shell lookup tiers', () => {
  it('without the bundled file, fetches the deployed /flight once from the canonical origin', async () => {
    fsState.hideShell = true;
    fetchSpy.mockImplementation(async (url) => {
      expect(String(url)).toBe('https://theblueboard.co/flight');
      return new Response(FAKE_SHELL, { status: 200 });
    });
    const res = await call({ ident: 'UA1' });
    expect(res.statusCode).toBe(200);
    expect(tag(res.body, /<title>([^<]*)<\/title>/)).toBe('UA1 flight status and on-time history | The Blue Board');
    await call({ ident: 'UA2' });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('with neither, sends the reader to the static page with the flight in the query — never an error', async () => {
    fsState.hideShell = true;
    fetchSpy.mockImplementation(async () => new Response('nope', { status: 503 }));
    const res = await call({ ident: 'UA929' });
    expect(res.statusCode).toBe(307);
    expect(res.headers.Location).toBe('/flight?f=UA929');
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('keeps the leg the address names through that redirect', async () => {
    fsState.hideShell = true;
    fetchSpy.mockImplementation(async () => new Response('nope', { status: 503 }));
    const res = await call({ ident: 'UA564', from: 'ORD', to: 'IAH', date: '2026-12-10' });
    expect(res.headers.Location).toBe('/flight?f=UA564&from=ORD&to=IAH&date=2026-12-10');
  });
});

describe('vercel.json routing for flight pages', () => {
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
      const m = new RegExp(route.src).exec(path);
      if (m) return route.dest.replace(/\$(\d+)/g, (_, i) => m[Number(i)] ?? '');
    }
    return null;
  };
  const headersFor = (path) => routes.filter((r) => r.continue && r.headers && new RegExp(r.src).test(path)).map((r) => r.headers);

  it('compiles, and rewrites the page and its card to their functions', () => {
    expect(error).toBeNull();
    expect(rewriteFor('/flight/UA929')).toBe('/api/flight-page?ident=UA929');
    expect(rewriteFor('/flight/UA929/card.png')).toBe('/api/flight-card?ident=UA929');
    expect(rewriteFor('/flight')).toBeNull();
  });

  it('the page gets the site CSP and NOT /api/\'s noindex header; the rewrite comes after the filesystem', () => {
    const page = headersFor('/flight/UA929');
    expect(page.some((h) => /script-src 'self'/.test(h['Content-Security-Policy'] || ''))).toBe(true);
    expect(page.some((h) => h['X-Robots-Tag'])).toBe(false);
    expect(headersFor('/flight/UA929/card.png').some((h) => h['X-Robots-Tag'])).toBe(false);
    const fsIndex = routes.findIndex((r) => r.handle === 'filesystem');
    const rewriteIndex = routes.findIndex((r) => r.dest === '/api/flight-page?ident=$1');
    expect(rewriteIndex).toBeGreaterThan(fsIndex);
  });

  it('bundles the built shell, the fleet files, the card fonts and the resvg and HarfBuzz wasm into their functions', () => {
    expect(vercelJson.functions['api/flight-page.ts'].includeFiles).toBe('dist/flight.html');
    expect(vercelJson.functions['api/flight.ts'].includeFiles).toBe('public/data/{fleet,starlink}.json');
    // The card imports api/flight.ts (loadFlightPayload), so it needs the fleet files too.
    expect(vercelJson.functions['api/flight-card.ts'].includeFiles).toBe(
      '{api/_flight-card/*.ttf,node_modules/@resvg/resvg-wasm/index_bg.wasm,node_modules/harfbuzzjs/hb.wasm,public/data/{fleet,starlink}.json}',
    );
    // satori 0.33 shapes text with HarfBuzz, whose Node build reads hb.wasm beside itself
    // (fs.readFileSync(__dirname + '/hb.wasm')) on every first render — a path the function
    // bundler cannot see. Without it each card would fall back to the site's generic image.
    for (const file of ['public/data/fleet.json', 'public/data/starlink.json', 'node_modules/@resvg/resvg-wasm/index_bg.wasm', 'node_modules/harfbuzzjs/hb.wasm']) {
      expect(existsSync(join(ROOT, file)), file).toBe(true);
    }
    expect(existsSync(join(ROOT, 'api/_flight-card/GeistMono-SemiBold.ttf'))).toBe(true);
    expect(existsSync(join(ROOT, 'api/_flight-card/Geist-Medium.ttf'))).toBe(true);
  });

  // The Markdown-negotiation middleware used to match /flight/UA929/card.png and answer 406 to an
  // image-only Accept, so an image proxy asking for `image/png` or `image/*` got no card. The
  // matcher now excludes the card path; the page itself is still negotiated (and, being under the
  // /flight route prefix, a Markdown client gets its HTML rather than a Markdown 404).
  it('the share card is not negotiated by the Markdown middleware; the page still is', async () => {
    const { config } = await import('../middleware.ts');
    const { resolveAgentResponse } = await import('../src/lib/agent-negotiation.js');
    const matches = (path) => config.matcher.some((m) => new RegExp(`^${m}$`).test(path));
    expect(matches('/flight/UA929/card.png')).toBe(false);
    for (const accept of ['image/png', 'image/*']) {
      const decision = matches('/flight/UA929/card.png') ? resolveAgentResponse({ pathname: '/flight/UA929/card.png', accept }).kind : 'not-matched';
      expect(decision, accept).not.toBe('not-acceptable');
    }
    for (const page of ['/flight/UA929', '/flight', '/flight/UA929/']) expect(matches(page), page).toBe(true);
    // Only the exact card file is excluded: a look-alike path is still a page path.
    expect(matches('/flight/UA929/card.png.html')).toBe(true);
    expect(resolveAgentResponse({ pathname: '/flight/UA929', accept: 'text/markdown' })).toEqual({ kind: 'html' });
    expect(resolveAgentResponse({ pathname: '/flight', accept: 'text/markdown' }))
      .toEqual({ kind: 'markdown-asset', assetPath: '/_agent/flight.md' });
  });

  it('…and Vercel compiles the matcher the same way (path-to-regexp, as @vercel/build-utils does)', async () => {
    // getRegExpFromMatcher in @vercel/build-utils: pathToRegexp('316', matcher).source per entry.
    const { config } = await import('../middleware.ts');
    const compiled = new RegExp(config.matcher.map((m) => pathToRegexp('316', m).source).join('|'));
    expect(compiled.test('/flight/UA929/card.png')).toBe(false);
    for (const page of ['/flight/UA929', '/flight', '/', '/hubs/ord']) expect(compiled.test(page), page).toBe(true);
    for (const skipped of ['/api/faa', '/og/og-news.jpg', '/_astro/x.js']) expect(compiled.test(skipped), skipped).toBe(false);
  });

  it('sizes the cards grid by the cards shown, so a hidden read card leaves no empty column', () => {
    const page = readFileSync(join(ROOT, 'src/pages/flight/index.astro'), 'utf8');
    const grid = page.match(/<div class="([^"]*)" data-fp-cards hidden>/)?.[1] || '';
    expect(grid.split(' ')).toEqual(expect.arrayContaining(['grid', 'lg:grid-flow-col', 'lg:auto-cols-fr']));
    expect(grid).not.toMatch(/grid-cols-\d/);
  });

  it('lists the finder and planner once, without flight numbers or query variants', async () => {
    const sitemap = await getSitemap().text();
    const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    for (const page of ['flight', 'connections']) {
      const root = `https://theblueboard.co/${page}`;
      expect(paths.filter((url) => url.startsWith(root))).toEqual([root]);
    }
  });
});

// Dec 2026 review: llms.txt / llms-full.txt said a missing page inside a section gets the site's HTML
// 404. Under /flight/ that is not what happens, so the files say what does, and this asks the
// resolver and the handler (shell from the fake fetch, so it runs offline and without dist/).
describe('what the llms files say about addresses under /flight/', () => {
  const llms = ['llms.txt', 'llms-full.txt'].map((name) => [name, readFileSync(join(ROOT, 'public', name), 'utf8')]);

  for (const [name, source] of llms) {
    it(`${name}: a flight number answers with its page, record or not; anything else is a 404 lookup page`, async () => {
      const sentence = /Under\s+\/flight\/,[\s\S]*?\./.exec(source)?.[0]?.replace(/\s+/g, ' ');
      expect(sentence, name).toBe(
        'Under /flight/, a flight number such as /flight/UA929 answers with that number\'s flight page whether or not we have a record of it (ua929 or UAL929 redirect there first), and any other address answers 404 with the flight lookup page.',
      );
      const { resolveAgentResponse } = await import('../src/lib/agent-negotiation.js');
      fsState.hideShell = true;
      fetchSpy.mockImplementation(async () => new Response(FAKE_SHELL, { status: 200 }));
      for (const ident of ['UA929', 'UA9999']) {
        // Not a 404 for a Markdown client either: the middleware hands it to the page.
        expect(resolveAgentResponse({ pathname: `/flight/${ident}`, accept: 'text/markdown' })).toEqual({ kind: 'html' });
        // A number we have no record of is the same page, 200. The handler asks the archive only to
        // choose the robots value (tests/flight-page-noindex.test.js); here there are no database
        // settings, so it does not ask.
        const res = await call({ ident });
        expect(res.statusCode, ident).toBe(200);
        expect(tag(res.body, /data-flight-ident="([^"]*)"/)).toBe(ident);
      }
      for (const ident of ['ua929', 'UAL929']) {
        const res = await call({ ident });
        expect(res.statusCode, ident).toBe(308);
        expect(res.headers.Location).toBe('/flight/UA929');
      }
      const junk = await call({ ident: 'hello' });
      expect(junk.statusCode).toBe(404);
      expect(tag(junk.body, /<h1[^>]*>([^<]*)<\/h1>/)).toBe('Find a United flight'); // the lookup page
      expect(resolveAgentResponse({ pathname: '/flight/hello', accept: 'text/markdown' })).toEqual({ kind: 'html' });
    });
  }
});
