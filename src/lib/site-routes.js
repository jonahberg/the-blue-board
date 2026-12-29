// ═══ CANONICAL ROUTE SURFACE ═══
// Used by the root middleware.ts to answer one narrow question: "is this path definitely
// not a page on this site?"
// Why: middleware runs BEFORE routing, so it cannot see whether the static host would have
// answered 200 or 404. To synthesise a Markdown 404 for agents we need a test that is
// wrong in only the safe direction — it may classify a dead path as "possibly real"
// (the agent then gets the normal HTML 404, still a real 404 status), but it must NEVER
// classify a live page as missing, which would 404 real content to every Markdown client.
// Hence prefixes, not an enumerated page list: every real page lives under one of these,
// and tests/agent-readiness.test.js pins that against the live sitemap so a new route
// section can't silently fall outside.

/** Exact HTML routes (Astro pages + the dashboard shell at /). */
export const HTML_ROUTE_PATHS = ['/', '/404', '/about', '/contact', '/connections', '/newark', '/privacy', '/routes', '/routes/compare', '/starlink', '/thanks'];

/**
 * Route sections — both the index (/fleet) and everything under it (/fleet/737-800).
 * `/flight` is the static lookup page. Individual numbers (/flight/UA929) are served by
 * api/flight-page.ts through a vercel.json rewrite and stay out of the static sitemap.
 */
export const HTML_ROUTE_PREFIXES = ['/flight', '/fleet', '/hubs', '/news'];

/**
 * Directories served verbatim out of dist/ (public/ assets + Astro's build output).
 *
 * This is the list a build really emits, and it has to stay that way: a prefix kept after
 * its directory is deleted makes every path under it "possibly real", which costs those
 * dead paths their Markdown 404. `/css/`, `/js/` and `/fonts/` went with the hand-written
 * dashboard bundle in v1.8.0 — hashed CSS, JS and the Geist woff2 files all land in
 * `/_astro/` now. `middleware.ts`'s matcher excludes exactly these, and must be edited
 * with them.
 */
export const ASSET_PREFIXES = [
  '/_agent/',
  '/_astro/',
  '/_vercel/',
  '/api/',
  '/data/',
  '/icons/',
  '/og/',
];

/** Individual non-HTML files at the site root. */
export const ASSET_PATHS = [
  '/analytics-privacy.js',
  '/favicon.ico',
  '/favicon.svg',
  '/feed.xml',
  '/llms-full.txt',
  '/llms.txt',
  '/manifest.json',
  '/news-sitemap.xml',
  '/og-image.png',
  '/robots.txt',
  '/sitemap-flights.xml',
  '/sitemap.xml',
  '/sw.js',
];

/**
 * Normalise a request path for lookup: drop the trailing slash (`cleanUrls` is on, so
 * /fleet and /fleet/ are the same page) and default an empty path to the root.
 *
 * @param {string} pathname
 * @returns {string}
 */
export function normalizePathname(pathname) {
  if (typeof pathname !== 'string' || pathname === '') return '/';
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/**
 * True when the path is a file the site serves as itself, not a page: one of ASSET_PATHS (the
 * feed, the sitemaps, the llms files…) or anything under ASSET_PREFIXES. Content negotiation never
 * applies to these (src/lib/agent-negotiation.js), so none of them can be answered 406.
 *
 * @param {string} pathname
 * @returns {boolean}
 */
export function isStaticAssetPath(pathname) {
  const path = normalizePathname(pathname);
  return ASSET_PATHS.includes(path) || ASSET_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/**
 * True when the path could plausibly be served by this site — a known page, a page under a
 * known section, or a static asset. False means "definitely a 404".
 *
 * @param {string} pathname
 * @returns {boolean}
 */
export function isKnownRoutePath(pathname) {
  const path = normalizePathname(pathname);
  if (HTML_ROUTE_PATHS.includes(path)) return true;
  // Only the build knows which airport pairs have evidence. Pass a possible detail
  // page to the static host, which serves the real page or its normal 404. Never
  // rewrite an unlisted pair to the index or load the evidence in middleware.
  if (path.startsWith('/routes/')) {
    const pair = /^\/routes\/([a-z]{3})-([a-z]{3})$/.exec(path);
    return !!pair && pair[1] !== pair[2];
  }
  if (ASSET_PATHS.includes(path)) return true;
  if (ASSET_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  return HTML_ROUTE_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}
