import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getTransformedRoutes } from '@vercel/routing-utils';
import { hubs } from '../src/data/hubs/index.js';
import { TAB_HASHES, resolveTabParam } from '../src/app/tabs';

// Every other test reads vercel.json as plain JSON, so an invalid path-to-regexp `source`
// passes `bun run test` and only fails the Vercel production build — which fails no GitHub
// check (the 2026-07-09 silent-deploy incident). This file runs the same compiler Vercel's
// build uses and then exercises the compiled redirects the way the edge router does:
// in order, case-sensitively (live: /tsa → 308, /TSA → 404), honouring `has` host guards.

const vercelJson = JSON.parse(readFileSync(resolve(__dirname, '..', 'vercel.json'), 'utf8'));
const { routes, error } = getTransformedRoutes({
  cleanUrls: vercelJson.cleanUrls,
  trailingSlash: vercelJson.trailingSlash,
  redirects: vercelJson.redirects,
  rewrites: vercelJson.rewrites,
  headers: vercelJson.headers,
});

const redirectRoutes = (routes ?? []).filter((r) => r.status && r.headers?.Location);
const headerRoutes = (routes ?? []).filter((r) => r.continue);

/** First matching redirect for `path` on `host`, as { status, location } or null. */
function redirectFor(path, host = 'theblueboard.co') {
  for (const route of redirectRoutes) {
    const hostGuard = route.has?.find((h) => h.type === 'host');
    if (hostGuard && hostGuard.value !== host) continue;
    const match = new RegExp(route.src).exec(path);
    if (!match) continue;
    const location = route.headers.Location.replace(/\$(\d+)/g, (_, i) => match[Number(i)] ?? '');
    return { status: route.status, location };
  }
  return null;
}

describe('vercel.json compiles with @vercel/routing-utils', () => {
  it('has no compile error', () => {
    expect(error).toBeNull();
    expect(routes.length).toBeGreaterThan(0);
  });

  it('compiles every redirect and header rule into a route', () => {
    // cleanUrls adds its own two redirects ahead of ours.
    expect(redirectRoutes.length).toBe(vercelJson.redirects.length + (vercelJson.cleanUrls ? 2 : 0));
    expect(headerRoutes.length).toBe(vercelJson.headers.length);
    for (const route of headerRoutes) expect(Object.keys(route.headers).length).toBeGreaterThan(0);
  });

  it('carries the CSP on the catch-all header route', () => {
    const global = headerRoutes.find((r) => new RegExp(r.src).test('/') && new RegExp(r.src).test('/hubs/ord'));
    expect(global?.headers['Content-Security-Policy']).toMatch(/script-src 'self'/);
  });

  it('rejects an invalid source (the class of error this file exists to catch)', () => {
    const bad = getTransformedRoutes({ redirects: [{ source: '/tsa/:path(*', destination: '/hubs' }] });
    expect(bad.error).not.toBeNull();
  });
});

describe('redirects', () => {
  it.each(['/tsa', '/tsa/', '/tsa/ord', '/tsa/hubs/den'])('%s → /hubs (308, TSA page removed)', (path) => {
    expect(redirectFor(path)).toEqual({ status: 308, location: '/hubs' });
  });

  it.each([
    '/trackers',
    '/trackers/',
    '/trackers/atc',
    '/trackers/united-hubs',
    '/trackers/atc.csv',
    '/trackers/atc.json',
    '/trackers/united-hubs.csv',
    '/trackers/united-hubs.json',
    '/trackers/atc/bos',
    '/trackers/united-hubs/nrt',
  ])('%s → /hubs (308, trackers removed)', (path) => {
    expect(redirectFor(path)).toEqual({ status: 308, location: '/hubs' });
  });

  it.each(['ord', 'den', 'iah', 'ewr', 'sfo', 'iad', 'lax', 'gum'])(
    "/trackers/united-hubs/%s → that hub's page (308)",
    (hub) => {
      expect(hubs).toHaveProperty(hub);
      expect(redirectFor(`/trackers/united-hubs/${hub}`)).toEqual({ status: 308, location: `/hubs/${hub}` });
    },
  );

  it.each(['ord', 'den', 'iah', 'ewr', 'sfo', 'iad', 'lax'])("/trackers/atc/%s → that hub's page (308)", (hub) => {
    expect(redirectFor(`/trackers/atc/${hub}`)).toEqual({ status: 308, location: `/hubs/${hub}` });
  });

  // The old per-hub pages answered with a trailing slash too (`/trackers/atc/ord/` was a 200), so
  // that form goes to the hub as well, not to the catch-all's /hubs.
  it.each(['ord', 'den', 'iah', 'ewr', 'sfo', 'iad', 'lax', 'gum'])(
    "/trackers/united-hubs/%s/ (trailing slash) → that hub's page (308)",
    (hub) => {
      expect(redirectFor(`/trackers/united-hubs/${hub}/`)).toEqual({ status: 308, location: `/hubs/${hub}` });
    },
  );

  it.each(['ord', 'den', 'iah', 'ewr', 'sfo', 'iad', 'lax'])(
    "/trackers/atc/%s/ (trailing slash) → that hub's page (308)",
    (hub) => {
      expect(redirectFor(`/trackers/atc/${hub}/`)).toEqual({ status: 308, location: `/hubs/${hub}` });
    },
  );

  it.each(['/trackers/atc/', '/trackers/united-hubs/', '/trackers/atc/bos/', '/trackers/united-hubs/nrt/', '/trackers/atc/ord/x'])(
    '%s → /hubs (308, not a hub page that existed)',
    (path) => {
      expect(redirectFor(path)).toEqual({ status: 308, location: '/hubs' });
    },
  );

  it('does not redirect /hubs or a hub page (no loop)', () => {
    expect(redirectFor('/hubs')).toBeNull();
    expect(redirectFor('/hubs/ord')).toBeNull();
    expect(redirectFor('/tsafe')).toBeNull();
  });

  it('redirects only /trackers and what is under it, not an address that merely starts with the word', () => {
    expect(redirectFor('/trackersx')).toBeNull();
    expect(redirectFor('/trackers-archive')).toBeNull();
    expect(redirectFor('/trackers.json')).toBeNull();
  });

  it.each([
    '/apple-touch-icon.png',
    '/apple-touch-icon-precomposed.png',
    '/apple-touch-icon-180x180.png',
    '/apple-touch-icon-152x152-precomposed.png',
  ])('%s → /icons/icon-192.png (307)', (path) => {
    expect(redirectFor(path)).toEqual({ status: 307, location: '/icons/icon-192.png' });
  });

  it('/favicon.ico → /favicon.svg (308)', () => {
    expect(redirectFor('/favicon.ico')).toEqual({ status: 308, location: '/favicon.svg' });
  });

  it('www → apex only when the host is www', () => {
    expect(redirectFor('/', 'www.theblueboard.co')).toEqual({ status: 308, location: 'https://theblueboard.co/' });
    expect(redirectFor('/hubs/ord', 'www.theblueboard.co')).toEqual({
      status: 308,
      location: 'https://theblueboard.co/hubs/ord',
    });
    expect(redirectFor('/')).toBeNull();
  });

  it.each(Object.keys(hubs))('uppercase hub %s redirects to the lowercase page', (hub) => {
    // Routing is case-sensitive and hub pages are lowercase, so /hubs/ORD (typed or linked
    // from an IATA code) was a 404.
    expect(redirectFor(`/hubs/${hub.toUpperCase()}`)).toEqual({ status: 308, location: `/hubs/${hub}` });
  });

  it('/sitemap-index.xml → /sitemap.xml (the default @astrojs/sitemap name crawlers probe)', () => {
    expect(redirectFor('/sitemap-index.xml')).toEqual({ status: 308, location: '/sitemap.xml' });
  });

  it.each(['/starlink', '/starlink/'])('%s → /#starlink (308; Starlink is a dashboard tab, not a page)', (path) => {
    expect(redirectFor(path)).toEqual({ status: 308, location: '/#starlink' });
  });

  it('the /starlink redirect lands on the hash that really opens the Starlink tab', () => {
    // ui.tsx initialTab() matches location.hash against TAB_HASHES exactly.
    expect(TAB_HASHES.starlink).toBe('#starlink');
    expect(resolveTabParam(redirectFor('/starlink').location.replace(/^\//, ''))).toBe('starlink');
    expect(redirectFor('/starlinks')).toBeNull();
  });

  it('no redirect lands on another redirect (no chains or loops)', () => {
    for (const { source } of vercelJson.redirects) {
      if (source.includes(':') || source.includes('(')) continue; // parameterised — covered above
      const first = redirectFor(source);
      if (!first || /^https?:/.test(first.location)) continue;
      expect(redirectFor(first.location), `${source} → ${first.location}`).toBeNull();
    }
  });
});

describe('discovery at the public URL', () => {
  it.each([
    ['/sitemap-flights.xml', '/api/flight-sitemap'],
    ['/news-sitemap.xml', '/api/news-sitemap'],
  ])('routes the advertised %s to %s', (path, destination) => {
    expect(redirectFor(path)).toBeNull();
    const rewrite = routes.find(r => r.dest && new RegExp(r.src).test(path));
    expect(rewrite?.dest).toBe(destination);
    expect(readFileSync('dist/robots.txt','utf8').split(/\r?\n/))
      .toContain('Sitemap: https://theblueboard.co' + path);
  });

  it('lets Google fetch the flight payload without opening other APIs', () => {
    // The current file uses prefix rules. Select the most specific applicable
    // group first, then the longest path, including the literal query string.
    const groups = [];
    let group;
    for (const raw of readFileSync('dist/robots.txt','utf8').split('\n')) {
      const line = raw.split('#')[0].trim();
      const entry = /^(user-agent|allow|disallow):\s*(.+)$/i.exec(line);
      if (!entry) continue;
      const [,field,value] = entry;
      if (field.toLowerCase() === 'user-agent') {
        if (!group || group.rules.length) groups.push(group = {agents:[], rules:[]});
        group.agents.push(value.toLowerCase());
      } else group.rules.push({prefix:value, allow:field.toLowerCase() === 'allow'});
    }
    const specific = groups.filter(g=>g.agents.includes('googlebot'));
    const rules = (specific.length ? specific : groups.filter(g=>g.agents.includes('*')))
      .flatMap(g=>g.rules).sort((a,b)=>b.prefix.length-a.prefix.length || Number(b.allow)-Number(a.allow));
    const allowed = path => rules.find(r=>path.startsWith(r.prefix))?.allow ?? true;
    expect(allowed('/api/flight?ident=UA310')).toBe(true);
    expect(allowed('/api/flight?ident=UA1&from=SFO&to=SIN')).toBe(true);
    for (const path of ['/api/flight-times?flight=UA310','/api/schedule','/api/flight?ident=other']) {
      expect(allowed(path), path).toBe(false);
    }
  });
});
