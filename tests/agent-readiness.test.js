import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

import { FLEET_DB_COUNT, OFFICIAL_HUBS, TRACKED_BOARDS } from '../src/data/facts.js';
import { ROUTE_EVIDENCE } from '../src/data/route-evidence.js';
import { SITE_URL } from '../src/lib/site.js';
import { PRODUCES, resolveAgentResponse } from '../src/lib/agent-negotiation.js';
import {
  agentMarkdown,
  agentMarkdownAssetPath,
  notAcceptableText,
  notFoundMarkdown,
} from '../src/lib/agent-markdown.js';
import {
  FLEET_SUMMARY,
  HOME_BRIEF,
  HOME_NAV_LINKS,
  NOSCRIPT_LINKS,
  homeJsonLd,
} from '../src/lib/home-seo.js';
import { ASSET_PATHS, isKnownRoutePath, normalizePathname } from '../src/lib/site-routes.js';
import { GET as getSitemap } from '../src/pages/sitemap.xml.ts';
import { FLIGHT_GUIDE, FLIGHT_EXAMPLES } from '../src/lib/flight-guide.js';
import { hubs } from '../src/data/hubs/index.js';

// Agent-readiness pins (Ora "Is Agentic" audit, Aug 2026). Each block below guards one
// audited behaviour that lives in a static surface no other test covers:
//   1. the homepage carries a crawlable H1 + prose OUTSIDE <header>
//   2. dead paths 404 with a recoverable body
//   3. Accept: text/markdown negotiates, with Vary: Accept
//   4. llms.txt states when to use the site and how to call it
//   5. Organization JSON-LD carries contactPoint + address
//   6. the trust anchor pages (/about, /contact, /privacy) exist and are linked (Dec 2026)

// The homepage is an Astro page that mounts a client:only React island, so every string a
// crawler reads is rendered from src/lib/home-seo.js. These pins therefore read the module
// (the content) and the page source (the ORDER it is rendered in), not a static HTML file.
const indexAstro = readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8');
const llmsTxt = readFileSync(new URL('../public/llms.txt', import.meta.url), 'utf8');
const llmsFullTxt = readFileSync(new URL('../public/llms-full.txt', import.meta.url), 'utf8');
const notFoundPage = readFileSync(new URL('../src/pages/404.astro', import.meta.url), 'utf8');
const vercelJson = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const middlewareSource = readFileSync(new URL('../middleware.ts', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const robotsTxt = readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');
const siteFooter = readFileSync(new URL('../src/components/site/SiteFooter.astro', import.meta.url), 'utf8');

/** The homepage's structured data, as the page renders it through <JsonLd />. */
function jsonLdBlocks() {
  return homeJsonLd({ lastmod: '2026-01-01' });
}

/** Everything the page renders as visible/crawlable text, joined the way an extractor sees it. */
function homeText() {
  return [
    HOME_BRIEF.h1,
    HOME_BRIEF.intro,
    HOME_BRIEF.checksHeading,
    ...HOME_BRIEF.checks.map((c) => `${c.term} ${c.text}`),
    HOME_BRIEF.howToUseHeading,
    HOME_BRIEF.howToUseHtml,
    NOSCRIPT_LINKS.heading,
    NOSCRIPT_LINKS.intro,
    ...NOSCRIPT_LINKS.hubs.map((l) => l.label),
    ...NOSCRIPT_LINKS.resources.map((l) => l.label),
    FLEET_SUMMARY.heading,
    FLEET_SUMMARY.body,
    ...HOME_NAV_LINKS.map((l) => l.label),
  ].join(' ');
}

describe('1. homepage content without JavaScript', () => {
  it('renders the page H1 before anything a boilerplate extractor would strip', () => {
    // Readability-style extractors (the ones AI crawlers run) drop <header>/<nav> regions,
    // which is why the audit reported "no H1 tag" while the canopy's brand heading was right
    // there in the markup. The brief's h1 is emitted before the island — and the island is
    // client:only, so it contributes no server-rendered <header> at all.
    const h1At = indexAstro.indexOf('<h1 id="page-brief-title">');
    const islandAt = indexAstro.indexOf('<Dashboard');
    expect(h1At).toBeGreaterThan(-1);
    const built = readFileSync('dist/index.html', 'utf8');
    const heading = built.match(/<h1[^>]*id="page-brief-title"[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? '';
    expect(heading).toContain(HOME_BRIEF.h1);
    expect(islandAt).toBeGreaterThan(-1);
    expect(h1At).toBeLessThan(islandAt);
    // The pre-hydration fallback must not introduce a <header> either.
    const fallback = indexAstro.slice(islandAt);
    expect(fallback).not.toContain('<header');
  });

  it('ships well past 3000 characters of raw text', () => {
    expect(homeText().length).toBeGreaterThan(3000);
  });

  it('puts nothing focusable between the skip link and the island', () => {
    // The sr-only nav, the brief's llms.txt/sitemap links and the fleet-summary link used to
    // precede the island: 19 invisible Tab stops before the header (audit F12). They follow
    // it now. <noscript> content is inert whenever the island can run, so it is excluded.
    const beforeIsland = indexAstro
      .slice(indexAstro.indexOf('---', 3) + 3, indexAstro.indexOf('<Dashboard'))
      .replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
    expect(beforeIsland).not.toMatch(/<a\b|set:html=\{HOME_BRIEF\.howToUseHtml\}|HOME_NAV_LINKS|FLEET_SUMMARY\.linkHref/);
    const afterIsland = indexAstro.slice(indexAstro.indexOf('<Dashboard'));
    expect(afterIsland).toContain('set:html={HOME_BRIEF.howToUseHtml}');
    expect(afterIsland).toContain('HOME_NAV_LINKS.map');
    expect(afterIsland).toContain('FLEET_SUMMARY.linkHref');
  });

  it('keeps the crawlable brief visually hidden so the dashboard looks unchanged', () => {
    expect(indexAstro).toContain('<section class="sr-only" aria-labelledby="page-brief-title">');
  });

  it('renders the crawlable site nav and the noscript fallback', () => {
    expect(indexAstro).toContain('<nav class="sr-only"');
    expect(indexAstro).toContain('<noscript>');
    // Structural, not counted: every hub page is linked, and every link resolves to a real route.
    const hubHrefs = Object.keys(hubs).map((hub) => `/hubs/${hub}`).sort();
    expect(NOSCRIPT_LINKS.hubs.map((l) => l.href).sort()).toEqual(hubHrefs);
    expect(HOME_NAV_LINKS.map((l) => l.href)).toEqual(expect.arrayContaining(hubHrefs));
    expect(NOSCRIPT_LINKS.resources.length).toBeGreaterThan(0);
    const all = [...HOME_NAV_LINKS, ...NOSCRIPT_LINKS.resources];
    for (const { href } of all) expect(isKnownRoutePath(href), href).toBe(true);
    expect(new Set(HOME_NAV_LINKS.map((l) => l.href)).size).toBe(HOME_NAV_LINKS.length);
  });

  it('states the fleet count that facts.js is the source of truth for', () => {
    const expected = FLEET_DB_COUNT.toLocaleString('en-US');
    const brief = HOME_BRIEF.checks.map((c) => c.text).join(' ');
    expect(brief).toContain(expected);
  });
});

describe('2. agent-friendly 404s', () => {
  it('points a dead HTML path at the machine-readable indexes', () => {
    for (const target of ['/sitemap.xml', '/llms.txt', '/llms-full.txt', '/feed.xml']) {
      expect(notFoundPage, target).toContain(`href="${target}"`);
    }
  });

  it('offers the section indexes as recovery links', () => {
    for (const target of ['/fleet', '/hubs', '/news']) {
      expect(notFoundPage, target).toContain(`href="${target}"`);
    }
  });

  it('answers a dead path with a 404 Markdown body when Markdown is preferred', () => {
    const decision = resolveAgentResponse({
      pathname: '/some-path-that-does-not-exist',
      accept: 'text/markdown',
    });
    expect(decision).toMatchObject({ kind: 'markdown', status: 404 });
    expect(decision.body).toContain('# 404');
    expect(decision.body).toContain('https://theblueboard.co/sitemap.xml');
    expect(decision.body).toContain('https://theblueboard.co/llms.txt');
  });

  it('never caches a Markdown 404', () => {
    const decision = resolveAgentResponse({ pathname: '/nope', accept: 'text/markdown' });
    expect(decision.cacheControl).toBe('no-store');
  });

  it('strips CRLF out of the echoed path so the body cannot be used for injection', () => {
    const body = notFoundMarkdown('/evil\r\n# Fake heading');
    expect(body).not.toMatch(/\r/);
    expect(body.split('\n')[2]).toContain('/evil  # Fake heading');
  });

  it('does not 404 a real page just because it has no Markdown twin', () => {
    for (const path of ['/hubs/ord', '/fleet/737-800', '/news/anything', '/about', '/contact', '/privacy']) {
      expect(resolveAgentResponse({ pathname: path, accept: 'text/markdown' }), path)
        .toEqual({ kind: 'html' });
    }
  });
});

describe('2b. the route surface stays in step with the sitemap', () => {
  it('recognises every URL the sitemap publishes', async () => {
    const xml = await getSitemap().text();
    const paths = [...xml.matchAll(/<loc>https:\/\/theblueboard\.co([^<]*)<\/loc>/g)]
      .map((m) => m[1] || '/');
    expect(paths.length).toBeGreaterThan(40);
    for (const path of paths) {
      expect(isKnownRoutePath(path), `sitemap path ${path}`).toBe(true);
    }
  });

  it('still calls obvious junk a 404', () => {
    for (const path of ['/some-path-that-does-not-exist', '/wp-admin', '/fleetx', '/hub', '/.env', '/flightx']) {
      expect(isKnownRoutePath(path), path).toBe(false);
    }
  });

  it('lists the comparison tool and only observed pairs, negotiating Markdown for the index', async () => {
    const xml = await getSitemap().text();
    const listed = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
      .filter((path) => path === '/routes' || path.startsWith('/routes/'));
    const paths = ROUTE_EVIDENCE.map(({ from, to }) => `/routes/${from.toLowerCase()}-${to.toLowerCase()}`);
    expect(paths.length).toBeGreaterThan(0);
    paths.push('/routes/compare');
    expect(listed.sort()).toEqual(['/routes', ...new Set(paths)].sort());
    const requested = (pathname) => resolveAgentResponse({ pathname, accept: 'text/markdown' });
    expect(requested('/routes/')).toEqual({ kind: 'markdown-asset', assetPath: '/_agent/routes.md' });
    for (const path of paths) expect(requested(path), path).toEqual({ kind: 'html' });
    for (const slug of ['ORD-LGA', 'ord-ord', 'ord-lga/more', 'ord-lga.html', 'abc', 'ord-lg1']) {
      expect(requested('/routes/' + slug), slug).toMatchObject({ kind: 'markdown', status: 404 });
    }
  });

  const dist = new URL('../dist/', import.meta.url);
  const built = existsSync(new URL('index.html', dist));
  it.skipIf(!built && !process.env.CI)('links every route from both indexes with the same canonical address', () => {
    const read = (path) => readFileSync(new URL(path, dist), 'utf8');
    const index = read('routes.html');
    const guide = read('_agent/routes.md');
    const slugs = ['compare', ...ROUTE_EVIDENCE.map(({ slug }) => slug)];
    const expected = slugs.map((slug) => slug + '.html');
    expect(readdirSync(new URL('routes/', dist)).filter((f) => f.endsWith('.html')).sort()).toEqual(expected.sort());
    for (const slug of slugs) expect(index).toContain(`href="/routes/${slug}"`);
    expect(guide).toContain(`${SITE_URL}/routes/compare`);
    for (const { slug, from, to, start, end } of ROUTE_EVIDENCE) {
      expect(guide).toContain(`[${from} to ${to}](${SITE_URL}/routes/${slug}) · ${start} to ${end}`);
    }
    for (const path of ['routes', ...slugs.map((slug) => 'routes/' + slug)]) {
      const html = read(path + '.html');
      expect(html, path).toContain(`<link rel="canonical" href="${SITE_URL}/${path}"`);
      expect(html, path).toContain(`<meta property="og:url" content="${SITE_URL}/${path}"`);
      expect(html, path).not.toMatch(/<meta name="robots" content="[^"]*noindex/);
    }
  });

  it('serves the finder guide as Markdown and individual flight pages as HTML', () => {
    for (const path of ['/flight', '/flight/']) {
      expect(resolveAgentResponse({ pathname: path, accept: 'text/markdown' }), path)
        .toEqual({ kind: 'markdown-asset', assetPath: '/_agent/flight.md' });
    }
    for (const { question, answer } of FLIGHT_GUIDE) {
      expect(agentMarkdown['/flight']).toContain(question);
      expect(agentMarkdown['/flight']).toContain(answer);
    }
    for (const id of FLIGHT_EXAMPLES) expect(agentMarkdown['/flight']).toContain(`/flight/${id}`);
    expect(agentMarkdown['/flight']).toContain('Flight status loads with JavaScript');
    // /flight/UA929 is api/flight-page.ts behind a vercel.json rewrite. Without the /flight
    // prefix a Markdown client was told every flight page was a 404.
    for (const path of ['/flight/UA929', '/flight/ua929', '/connections']) {
      expect(isKnownRoutePath(path), path).toBe(true);
      expect(resolveAgentResponse({ pathname: path, accept: 'text/markdown' }), path).toEqual({ kind: 'html' });
    }
  });

  it('calls the retired v1.7 asset directories a 404 too', () => {
    // /css/, /js/ and /fonts/ were the hand-written dashboard's bundle. Keeping them in
    // ASSET_PREFIXES after the rebuild deleted them would classify every dead path under
    // them as "possibly real" forever.
    for (const path of ['/js/dashboard.js', '/css/style.css', '/fonts/satoshi-latin.woff2']) {
      expect(isKnownRoutePath(path), path).toBe(false);
    }
    // ...while the directories a build really emits stay live.
    for (const path of ['/_astro/index.BcD3f.js', '/icons/icon-192.png', '/og/og-news.jpg',
      '/data/fleet.json']) {
      expect(isKnownRoutePath(path), path).toBe(true);
    }
  });

  it('treats a trailing slash as the same page (cleanUrls is on)', () => {
    expect(normalizePathname('/fleet/')).toBe('/fleet');
    expect(normalizePathname('/')).toBe('/');
    expect(normalizePathname('')).toBe('/');
    expect(resolveAgentResponse({ pathname: '/hubs/', accept: 'text/markdown' }))
      .toEqual({ kind: 'markdown-asset', assetPath: '/_agent/hubs.md' });
  });
});

describe('3. Markdown content negotiation (acceptmarkdown.com)', () => {
  it('rewrites the homepage to its prerendered Markdown twin', () => {
    // A rewrite rather than an authored body: Vercel strips Content-Type from any
    // middleware-authored HEAD response, and `curl -sI` is acceptmarkdown.com's own check.
    expect(resolveAgentResponse({ pathname: '/', accept: 'text/markdown' }))
      .toEqual({ kind: 'markdown-asset', assetPath: '/_agent/home.md' });
    expect(agentMarkdown['/'].startsWith('# The Blue Board')).toBe(true);
  });

  it('maps every negotiable route to an asset, and nothing else', () => {
    for (const route of Object.keys(agentMarkdown)) {
      expect(agentMarkdownAssetPath(route), route).toMatch(/^\/_agent\/[a-z-]+\.md$/);
    }
    for (const route of ['/hubs/ord', '/nope', '/_agent/home.md']) {
      expect(agentMarkdownAssetPath(route), route).toBe(null);
    }
  });

  it('writes those assets as part of the production build', () => {
    expect(packageJson.scripts.build).toContain('bun scripts/build-agent-markdown.mjs');
    expect(existsSync(new URL('../scripts/build-agent-markdown.mjs', import.meta.url))).toBe(true);
  });

  it('keeps the rewrite target out of the index — same content as the HTML pages', () => {
    expect(robotsTxt).toContain('Disallow: /_agent/');
  });

  it('serves HTML to every browser Accept header', () => {
    const browsers = [
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      '*/*',
      null,
    ];
    for (const accept of browsers) {
      expect(resolveAgentResponse({ pathname: '/', accept }), String(accept))
        .toEqual({ kind: 'html' });
    }
  });

  it('returns 406 with a body naming what it can produce', () => {
    const decision = resolveAgentResponse({ pathname: '/', accept: 'application/pdf' });
    expect(decision).toMatchObject({ kind: 'not-acceptable', status: 406 });
    expect(decision.body).toContain('text/html');
    expect(decision.body).toContain('text/markdown');
    expect(decision.body).toContain('application/pdf');
  });

  it('never negotiates a non-GET request into a Markdown document', () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
      expect(resolveAgentResponse({ pathname: '/', accept: 'text/markdown', method }), method)
        .toEqual({ kind: 'html' });
    }
    expect(resolveAgentResponse({ pathname: '/', accept: 'text/markdown', method: 'HEAD' }).kind)
      .toBe('markdown-asset');
  });

  // Dec 2026: the matcher sends the feed, the sitemaps and the llms files through the resolver, which
  // answered a client asking for the file's own type (a feed reader's application/rss+xml, a sitemap
  // fetcher's application/xml, text/plain for llms.txt) with 406 "available in text/html,
  // text/markdown". Files pass through to the static host or their Vercel rewrite, whatever the Accept header.
  it('passes through every non-page file, whatever the Accept header', () => {
    const accepts = [
      'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8',
      'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8',
      'application/rss+xml',
      'application/xml',
      'text/xml',
      'application/xml,text/xml',
      'text/plain',
      'text/markdown',
      'application/json',
      'text/html;q=0',
      '*/*',
      null,
    ];
    const files = [...ASSET_PATHS, '/data/fleet.json', '/_astro/index.BcD3f.css', '/icons/icon-192.png'];
    for (const path of ['/feed.xml', '/sitemap.xml', '/sitemap-flights.xml', '/news-sitemap.xml', '/llms.txt', '/llms-full.txt']) {
      expect(files, path).toContain(path);
    }
    for (const path of files) {
      for (const accept of accepts) {
        for (const method of ['GET', 'HEAD']) {
          expect(resolveAgentResponse({ pathname: path, accept, method }), `${method} ${path} ${accept}`)
            .toEqual({ kind: 'html' });
        }
      }
    }
  });

  it('still answers 406 for a page that cannot be served as asked', () => {
    for (const path of ['/', '/hubs/ord', '/fleet', '/flight/UA1', '/about']) {
      for (const accept of ['application/json', 'application/xml', 'text/plain']) {
        expect(resolveAgentResponse({ pathname: path, accept }), `${path} ${accept}`)
          .toMatchObject({ kind: 'not-acceptable', status: 406 });
      }
    }
  });

  it('declares HTML first so an unconstrained client keeps getting the dashboard', () => {
    expect(PRODUCES[0]).toBe('text/html');
  });

  it('sets Vary: Accept on every response via vercel.json', () => {
    const global = vercelJson.headers.find((rule) => rule.source === '/(.*)');
    const vary = global.headers.find((header) => header.key === 'Vary');
    expect(vary).toBeDefined();
    expect(vary.value.toLowerCase()).toContain('accept');
  });

  it('sets Content-Type, Vary, and nosniff on the authored 404/406 responses', () => {
    expect(middlewareSource).toContain("'Content-Type': 'text/markdown; charset=utf-8'");
    expect(middlewareSource).toContain("'Content-Type': 'text/plain; charset=utf-8'");
    expect(middlewareSource).toContain("Vary: 'Accept, Accept-Encoding'");
    expect(middlewareSource).toContain("'X-Content-Type-Options': 'nosniff'");
  });

  it('never puts a noindex header on a negotiated page — same URL as the HTML', () => {
    expect(middlewareSource).not.toContain('X-Robots-Tag');
  });

  it('keeps polling traffic out of the middleware matcher', () => {
    const matcher = middlewareSource.match(/matcher: \[\s*'([^']+)'/)?.[1];
    expect(matcher).toBeDefined();
    // The matcher is a plain JS regex in this form; assert what it does, not how it reads.
    const re = new RegExp(`^${matcher.replace(/\\\\/g, '\\')}$`);
    // Every exclusion names a directory or file a build really emits into dist/.
    for (const skipped of ['/api/irops', '/data/fleet.json', '/icons/icon-192.png',
      '/og/og-news.jpg', '/sw.js', '/manifest.json', '/robots.txt', '/favicon.svg',
      '/og-image.png', '/_astro/x.js', '/_astro/index.BcD3f.css', '/_agent/home.md',
      '/email/2026-10/hero-live-map.jpg', '/flight/UA929/card.png']) {
      expect(re.test(skipped), `should skip ${skipped}`).toBe(false);
    }
    // The v1.7 bundle directories are gone, so their paths are ordinary dead URLs now and
    // must reach the middleware to be answered as the 404s they are.
    for (const matched of ['/', '/hubs/ord', '/fleet', '/flight', '/flight/UA929', '/llms.txt', '/sitemap.xml',
      '/some-path-that-does-not-exist', '/js/dashboard.js', '/css/style.css',
      '/fonts/satoshi-latin.woff2']) {
      expect(re.test(matched), `should match ${matched}`).toBe(true);
    }
  });

  it('degrades to the unmodified site if the resolver ever throws', () => {
    expect(middlewareSource).toContain('} catch {');
    expect(middlewareSource).toMatch(/catch \{[\s\S]*?return next\(\);/);
  });
});

describe('4. agent instruction / when-to-use', () => {
  // Dec 2026: the news twin sent agents to news-sitemap.xml for "the current list" of stories, and
  // that file holds only the last two days' (api/news-sitemap.ts). The feed and the main
  // sitemap list every story.
  it('the news twin points agents at files that list every story', async () => {
    const news = agentMarkdown['/news'];
    expect(news).not.toContain('news-sitemap.xml');
    expect(news).toContain('https://theblueboard.co/feed.xml');
    expect(news).toContain('https://theblueboard.co/sitemap.xml');
    const { articles } = await import('../src/data/news/index.js');
    const { GET: getFeed } = await import('../src/pages/feed.xml.ts');
    const feed = await getFeed().text();
    const sitemap = await getSitemap().text();
    expect(articles.length).toBeGreaterThan(2);
    for (const { slug } of articles) {
      expect(feed, slug).toContain(`https://theblueboard.co/news/${slug}<`);
      expect(sitemap, slug).toContain(`https://theblueboard.co/news/${slug}<`);
    }
  });

  // Dec 2026: both llms files promised "a clean Markdown representation of the page" for any page;
  // only the routes in agentMarkdown have one, and every other page answers with its HTML.
  for (const [name, source] of [['llms.txt', llmsTxt], ['llms-full.txt', llmsFullTxt]]) {
    it(`${name} names the pages that have a Markdown version, and only those`, () => {
      const paragraph = source.split(/\n\s*\n/).find((p) => p.startsWith('Send `Accept: text/markdown`'));
      expect(paragraph).toBeTruthy();
      const named = [...paragraph.matchAll(/`(\/[a-z-]*)`/g)].map((m) => m[1]);
      expect(named).toEqual(Object.keys(agentMarkdown));
      expect(source).not.toMatch(/Markdown representation of the\s+page instead/);
      expect(source).not.toMatch(/every page URL answers `Accept: text\/markdown`/);
    });
  }

  // Dec 2026 review: both files said every nonexistent path gets a Markdown 404 body. Only a path
  // outside the site's sections does: one under a section may be a real page as far as the
  // middleware can tell (site-routes.js), so the static host answers it with the HTML 404 page.
  for (const [name, source] of [['llms.txt', llmsTxt], ['llms-full.txt', llmsFullTxt]]) {
    it(`${name} says which missing paths get a Markdown 404 and which get the HTML one`, () => {
      expect(source).not.toMatch(/Nonexistent paths return a real HTTP 404, with a Markdown body/);
      const sentence = /A path outside the site's\s+sections[\s\S]*?HTML 404 page[^.]*\./.exec(source)?.[0];
      expect(sentence).toBeTruthy();
      expect(sentence).toMatch(/Markdown body/);
      // What the resolver really does, for the sections the sentence names and for a stray path.
      const sections = [...sentence.matchAll(/\/([a-z]+)\/…/g)].map((m) => m[1]);
      expect(sections.length).toBeGreaterThan(0);
      for (const section of sections) {
        expect(resolveAgentResponse({ pathname: `/${section}/no-such-page`, accept: 'text/markdown' }), section)
          .toEqual({ kind: 'html' });
      }
      expect(resolveAgentResponse({ pathname: '/no-such-page', accept: 'text/markdown' }))
        .toMatchObject({ kind: 'markdown', status: 404 });
    });
  }

  for (const [name, source] of [['llms.txt', llmsTxt], ['llms-full.txt', llmsFullTxt]]) {
    it(`${name} names when to use the site and how to call it`, () => {
      expect(source).toContain('## When To Use This Site');
      expect(source).toContain('## How An Agent Should Call It');
      // Specific jobs, not marketing copy.
      expect(source).toContain('?flight=UA1234');
      for (const path of ['/flight', '/flight/UA1234', '/routes', '/routes/compare', '/connections', '/?tab=myflight&section=connection']) {
        expect(source).toContain(`https://theblueboard.co${path}\``);
        expect(agentMarkdown['/']).toContain(`https://theblueboard.co${path}\``);
      }
      expect(source).toContain('Live times load with');
      expect(source).toContain('https://theblueboard.co/hubs/{ord');
      expect(source).toContain('Accept: text/markdown');
      // And an explicit statement of what it is NOT for.
      expect(source).toContain('Do **not** use The Blue Board');
    });
  }

  // The llms files are static and cannot import src/data/facts.js; this is what keeps the
  // hand-copied figures honest (the maintainer note that said so used to ship inside them).
  it('keeps the hand-copied facts in llms.txt / llms-full.txt in step with facts.js', () => {
    const fleet = FLEET_DB_COUNT.toLocaleString('en-US');
    for (const source of [llmsTxt, llmsFullTxt]) {
      expect(source).not.toMatch(/<!--/);
      const fleetFigures = [...source.matchAll(/(\d{1,3}(?:,\d{3})+)\+? aircraft/g)].map((m) => m[1]);
      expect(fleetFigures.length).toBeGreaterThan(0);
      for (const figure of fleetFigures) expect(figure).toBe(fleet);
      const hubFigures = [...source.matchAll(/\b(\d+) (?:United )?hubs\b/g)].map((m) => Number(m[1]));
      expect(hubFigures.length).toBeGreaterThan(0);
      for (const n of hubFigures) expect(n).toBe(OFFICIAL_HUBS.length);
    }
  });

  // v1.28.0: llms-full still said Dulles "Concourses C & D" after Concourse E opened. Each hub line
  // names its terminals; they must be the hub page's own (its subtitle).
  it('names each hub\'s terminals as the hub page does', async () => {
    const { hubs } = await import('../src/data/hubs/index.js');
    for (const [key, hub] of Object.entries(hubs)) {
      const terminals = /(?:Concourses?|Terminals?) [^·]+/.exec(hub.subtitle ?? '')?.[0]?.trim();
      if (!terminals) continue;
      const line = llmsFullTxt.split('\n').find((l) => l.includes(`theblueboard.co/hubs/${key}**`));
      expect(line, `llms-full.txt line for /hubs/${key}`).toBeTruthy();
      // A line that names terminals at all names the page's (NRT's names none).
      if (/Terminal|Concourse/.test(line ?? '')) expect(line, key).toContain(terminals);
    }
    expect(llmsFullTxt).not.toContain('Concourses C & D');
  });

  it('robots.txt: the AI-crawler group repeats the site-wide disallows (RFC 9309)', () => {
    const robots = readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');
    const aiGroup = robots.slice(robots.indexOf('User-agent: ChatGPT-User'));
    for (const rule of ['Disallow: /api/', 'Disallow: /data/', 'Disallow: /_agent/']) {
      expect(aiGroup).toContain(rule);
    }
    expect(robots).toContain('Sitemap: https://theblueboard.co/news-sitemap.xml');
  });

  it('does not advertise a path robots.txt disallows', () => {
    for (const source of [llmsTxt, llmsFullTxt, agentMarkdown['/'], agentMarkdown['/news']]) {
      expect(source).not.toContain('/data/news-latest.json');
    }
  });
});

describe('5. Organization schema completeness', () => {
  const organization = jsonLdBlocks().find((node) => node['@type'] === 'Organization');

  it('exists with a stable @id', () => {
    expect(organization).toBeDefined();
    expect(organization['@id']).toBe('https://theblueboard.co/#organization');
  });

  it('has a contactPoint an agent can act on', () => {
    expect(organization.contactPoint).toMatchObject({
      '@type': 'ContactPoint',
      contactType: 'customer support',
      email: 'hello@theblueboard.co',
    });
  });

  it('has a PostalAddress', () => {
    expect(organization.address).toMatchObject({
      '@type': 'PostalAddress',
      addressLocality: 'Los Angeles',
      addressRegion: 'CA',
      addressCountry: 'US',
    });
  });

  it('publishes the same contact address the privacy page and email footer use', () => {
    expect(organization.email).toBe('hello@theblueboard.co');
  });

  it('leaves every other JSON-LD block parseable', () => {
    expect(jsonLdBlocks().map((node) => node['@type'])).toEqual(
      expect.arrayContaining(['Organization', 'WebPage', 'WebApplication', 'Dataset', 'WebSite']),
    );
    for (const node of jsonLdBlocks()) {
      expect(() => JSON.parse(JSON.stringify(node)), String(node['@type'])).not.toThrow();
    }
  });
});

describe('6. trust anchor pages (/about, /contact, /privacy)', () => {
  // The Dec 2026 "Is Agentic" audit scored 100 with one partial check: "Only Privacy page
  // verified - missing: About, Contact", each to carry at least 500 characters of content.
  const TRUST_PATHS = ['/about', '/contact', '/privacy'];

  /** The template's own words: no frontmatter, comments, tags or `{expressions}`. A floor, since
   * imported sentences do not count here; tests/trust-pages.test.js measures the built `<main>`. */
  function templateText(path) {
    const source = readFileSync(new URL(`../src/pages${path}.astro`, import.meta.url), 'utf8');
    return source
      .replace(/^---[\s\S]*?\n---\n/, '')
      .replace(/\{\/\*[\s\S]*?\*\/\}|<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  it('each page exists with more than 500 characters of its own text', () => {
    for (const path of TRUST_PATHS) {
      expect(existsSync(new URL(`../src/pages${path}.astro`, import.meta.url)), path).toBe(true);
      expect(templateText(path).length, path).toBeGreaterThan(500);
    }
  });

  it('the sitemap publishes all three, and the route surface knows them', async () => {
    const xml = await getSitemap().text();
    for (const path of TRUST_PATHS) {
      expect(xml, path).toContain(`<loc>https://theblueboard.co${path}</loc>`);
      expect(isKnownRoutePath(path), path).toBe(true);
    }
  });

  it('the site footer links all three', () => {
    for (const path of TRUST_PATHS) expect(siteFooter, path).toContain(`href="${path}"`);
  });

  it('the HTML and Markdown 404s offer About and Contact', () => {
    for (const path of ['/about', '/contact']) {
      expect(notFoundPage, path).toContain(`href="${path}"`);
      expect(notFoundMarkdown('/nope'), path).toContain(`https://theblueboard.co${path}`);
    }
  });

  it('llms.txt, llms-full.txt and the homepage Markdown twin list all three', () => {
    for (const [name, source] of [['llms.txt', llmsTxt], ['llms-full.txt', llmsFullTxt], ['home.md', agentMarkdown['/']]]) {
      const callTable = source.slice(source.search(/## How an agent should call it/i)).split('\n## ')[0];
      for (const path of TRUST_PATHS) {
        expect(callTable, `${name} ${path}`).toContain(`https://theblueboard.co${path}`);
      }
    }
  });
});

describe('Markdown representations stay factually pinned to facts.js', () => {
  it('quotes the fleet database count from facts.js', () => {
    const expected = FLEET_DB_COUNT.toLocaleString('en-US');
    expect(agentMarkdown['/']).toContain(expected);
    expect(agentMarkdown['/fleet']).toContain(expected);
  });

  it('quotes the tracked-board count from facts.js', () => {
    expect(agentMarkdown['/']).toContain(`${TRACKED_BOARDS} tracked boards`);
  });

  it('carries no Starlink figure — those are stamped into dist/ at build time', () => {
    for (const body of Object.values(agentMarkdown)) {
      expect(body).not.toMatch(/\d{3}\+? (?:United )?aircraft (?:now )?equipped/);
      expect(body).not.toContain('425+');
      expect(body).not.toContain('500+');
    }
  });

  it('carries the independence disclaimer on every page', () => {
    for (const [path, body] of Object.entries(agentMarkdown)) {
      expect(body, path).toContain('not affiliated with, endorsed by, or operated by United Airlines');
    }
  });

  it('opens every representation with a single H1', () => {
    for (const [path, body] of Object.entries(agentMarkdown)) {
      expect(body.startsWith('# '), path).toBe(true);
      expect(body.match(/^# /gm).length, path).toBe(1);
    }
  });

  it('406 text tells the client what to retry with', () => {
    const body = notAcceptableText('application/pdf', PRODUCES);
    expect(body).toContain('This resource is available in:');
    expect(body).toContain('acceptmarkdown.com');
  });
});
