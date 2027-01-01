import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

// Regression guard: once 'unsafe-inline' was dropped from script-src (bug #4),
// CI should block any future change that re-adds it.
//
// Astro emits a small number of inline scripts for a client:only React island (the
// `astro:only` shim, the `astro-island` runtime, and the bundled service-worker
// registration). Those are allowed by 'sha256-…' hash, never by re-opening
// 'unsafe-inline' — and scripts/verify-csp-hashes.mjs fails the build if a hash in
// dist/ is missing from the header, so an Astro upgrade that changes one byte is
// caught at build time rather than by a blank dashboard in production.

const packageJson = JSON.parse(
  readFileSync(resolve(__dirname, '..', 'package.json'), 'utf8')
);

describe('Content-Security-Policy configuration', () => {
  const vercelJson = JSON.parse(
    readFileSync(resolve(__dirname, '..', 'vercel.json'), 'utf8')
  );
  const globalHeaders = vercelJson.headers.find((h) => h.source === '/(.*)');
  const cspHeader = globalHeaders.headers.find(
    (h) => h.key === 'Content-Security-Policy'
  );
  const csp = cspHeader.value;

  function directive(name) {
    const match = csp.match(new RegExp(`${name}\\s+([^;]+)`));
    return match ? match[1].trim() : '';
  }

  it('defines a CSP header for all paths', () => {
    expect(cspHeader).toBeTruthy();
    expect(csp).toMatch(/script-src/);
    expect(csp).toMatch(/style-src/);
  });

  it('does NOT include unsafe-inline in script-src (bug #4)', () => {
    const scriptSrc = directive('script-src');
    expect(scriptSrc).not.toContain("'unsafe-inline'");
  });

  it("allows the island's inline scripts by sha256 hash instead", () => {
    const scriptSrc = directive('script-src');
    const hashes = scriptSrc.match(/'sha256-[A-Za-z0-9+/=]+'/g) || [];
    expect(hashes.length, 'expected sha256 tokens for the Astro island scripts').toBeGreaterThan(0);
    // Base64 of a SHA-256 digest is always 44 characters, the last one '='.
    for (const hash of hashes) {
      expect(hash, hash).toMatch(/^'sha256-[A-Za-z0-9+/]{43}='$/);
    }
  });

  it('fails the build when a dist/ inline script is not in the header', () => {
    // Without this step in `bun run build`, a changed Astro runtime silently stops
    // matching its hash and the production page ships a skeleton with no dashboard —
    // green build, correct HTML, broken only under the real CSP header.
    expect(packageJson.scripts.build).toContain('bun scripts/verify-csp-hashes.mjs');
    expect(existsSync(resolve(__dirname, '..', 'scripts', 'verify-csp-hashes.mjs'))).toBe(true);
  });

  it('does NOT include unsafe-eval in script-src', () => {
    const scriptSrc = directive('script-src');
    expect(scriptSrc).not.toContain("'unsafe-eval'");
  });

  it('retains unsafe-inline in style-src (React style props + Leaflet inline positioning)', () => {
    // The React island sets computed styles through `style={...}` props (chart bars, sheet
    // offsets) and Leaflet positions every tile, marker and popup with inline styles, so
    // style-src needs 'unsafe-inline'. Tightening script-src is the security win that matters.
    const styleSrc = directive('style-src');
    expect(styleSrc).toContain("'unsafe-inline'");
  });

  it('allows no CDN at all — Leaflet is bundled from npm (v1.8.0)', () => {
    // Leaflet used to load from unpkg.com, which had to be allowed in both script-src
    // and style-src. The rebuild imports `leaflet` and `leaflet/dist/leaflet.css` into
    // the React island, so Vite emits both under `_astro/` and 'self' covers them.
    // Re-adding a CDN host here would re-introduce a third-party script origin on
    // every page for no benefit, so this is a regression guard, not a bookkeeping test.
    expect(directive('script-src')).not.toContain('https://unpkg.com');
    expect(directive('style-src')).not.toContain('https://unpkg.com');
    expect(csp).not.toContain('unpkg.com');
  });

  it('allows Vercel analytics script endpoints', () => {
    expect(directive('script-src')).toContain('https://va.vercel-scripts.com');
  });

  it('disallows framing (frame-ancestors none)', () => {
    expect(csp).toMatch(/frame-ancestors\s+'none'/);
  });

  it("locks base-uri, form-action and object-src to 'none' (Oct 28 2026)", () => {
    // base-uri: an injected <base href> could re-point every relative script/link URL.
    // form-action: the site has no <form> that submits natively (inputs post via fetch), so no
    //   form may navigate anywhere — see the guard below.
    // object-src: no <object>/<embed> plugins; default-src 'self' would otherwise allow them.
    expect(directive('base-uri')).toBe("'none'");
    expect(directive('form-action')).toBe("'none'");
    expect(directive('object-src')).toBe("'none'");
  });

  it('names each directive once (a duplicate is ignored by browsers, so it hides an edit)', () => {
    const names = csp
      .split(';')
      .map((part) => part.trim().split(/\s+/)[0])
      .filter(Boolean);
    expect(names.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });

  it('allows the basemap + radar tile hosts in img-src (dropping one blanks the map)', () => {
    // Leaflet loads the CARTO basemap and Iowa Mesonet NEXRAD radar as <img> tiles;
    // both are gated by img-src. Removing a host silently blanks the map/radar —
    // the same visible outcome as the guarded Leaflet-CSS incident.
    const imgSrc = directive('img-src');
    expect(imgSrc).toContain('https://*.basemaps.cartocdn.com');
    expect(imgSrc.split(/\s+/)).toContain('https://iem.weather.im');
  });

  it('requests NEXRAD directly from the permitted IEM host on both maps', () => {
    // The campus host redirects to iem.weather.im. Browsers check img-src again
    // after a redirect, so permitting only the original URL left both maps blank.
    const origin = 'https://iem.weather.im';
    const read = (path) => readFileSync(resolve(__dirname, '..', path), 'utf8');
    expect(read('src/app/map/basemap.ts')).toContain(
      `${origin}/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png`,
    );
    expect(read('src/pages/index.astro')).toContain(`rel="dns-prefetch" href="${origin}"`);
  });

  it('does not allow OpenStreetMap tile servers (tiles come only from CARTO and IEM — see basemap.ts)', () => {
    // OSM is credited in the attribution links (plain <a href>, not gated by CSP) because
    // CARTO's basemap is built on OSM data, but no layer loads tiles from openstreetmap.org.
    // Keep that host from creeping back in as dead allowlist weight.
    expect(directive('img-src')).not.toContain('openstreetmap.org');
  });

  it('allows self and the Web Analytics beacon host in connect-src (dropping self breaks /api fetches)', () => {
    const connectSrc = directive('connect-src');
    expect(connectSrc).toContain("'self'");
    expect(connectSrc).toContain('https://va.vercel-scripts.com');
    // Speed Insights was canceled on the project in Jul 2026 and removed in 1.7.22; its vitals
    // endpoint must not creep back into the allowlist as dead weight.
    expect(connectSrc).not.toContain('https://vitals.vercel-insights.com');
  });
});

describe('authored markup carries no inline script', () => {
  // public/index.html is gone (the `legacy/` copy was deleted in v1.8.0). The
  // homepage is now src/pages/index.astro plus the React island it mounts. Astro's own
  // island runtime is hash-allowed above; what must never come back is an inline
  // <script> or an on*= handler we write ourselves, because either would force
  // 'unsafe-inline' back into script-src.
  //
  // Only .astro files are scanned for handlers: `onClick={...}` in JSX is a React prop,
  // not an HTML attribute, and never reaches the document.

  function astroFilesIn(dir) {
    const found = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = resolve(dir, entry.name);
      if (entry.isDirectory()) found.push(...astroFilesIn(path));
      else if (entry.name.endsWith('.astro')) found.push(path);
    }
    return found;
  }

  const pageSource = readFileSync(
    resolve(__dirname, '..', 'src', 'pages', 'index.astro'),
    'utf8'
  );

  it('index.astro has no inline executable <script> block', () => {
    // A <script src="..."> is bundled by Astro and served from 'self'; JSON-LD is data.
    const inline =
      pageSource.match(
        /<script(?![^>]*\b(type="application\/ld\+json"|src=))[^>]*>[\s\S]*?<\/script>/g
      ) || [];
    expect(inline).toHaveLength(0);
  });

  it('no .astro file carries an inline event handler', () => {
    const offenders = [];
    for (const file of astroFilesIn(resolve(__dirname, '..', 'src'))) {
      const source = readFileSync(file, 'utf8');
      const handlers =
        source.match(
          /\bon(click|load|error|focus|blur|mouseover|mouseout|submit|change|keydown|keyup|keypress)\s*=\s*["']/gi
        ) || [];
      if (handlers.length) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("no .astro page or public/ HTML has a <form> (form-action 'none' would block its submit)", () => {
    // Every input on the site posts with fetch() and never navigates, which is what lets the CSP
    // say form-action 'none'. A native <form> added later would fail silently in the browser.
    function filesIn(dir, exts) {
      const found = [];
      if (!existsSync(dir)) return found;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = resolve(dir, entry.name);
        if (entry.isDirectory()) found.push(...filesIn(path, exts));
        else if (exts.some((ext) => entry.name.endsWith(ext))) found.push(path);
      }
      return found;
    }
    const offenders = [
      ...filesIn(resolve(__dirname, '..', 'src'), ['.astro']),
      ...filesIn(resolve(__dirname, '..', 'public'), ['.html']),
    ].filter((file) => /<form[\s>]/i.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('the dashboard island is client:only, so Astro emits no hydration payload to inline', () => {
    expect(pageSource).toContain('client:only="react"');
  });
});
