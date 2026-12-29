import { execFileSync } from 'node:child_process';

const FALLBACK_DATE = new Date().toISOString().slice(0, 10);
const lastModifiedCache = new Map();

export const homeLastmodPaths = [
  'src/pages/index.astro',
  'src/app',
  'src/lib/home-seo.js',
  'public/data/fleet.json',
  'public/data/starlink.json',
];

export const starlinkLastmodPaths = [
  'src/pages/starlink.astro',
  'src/scripts/starlink-check.ts',
  'src/lib/starlink-check.js',
  'src/data/starlink-facts.js',
  'src/data/starlink-live.json',
  'public/data/fleet.json',
];

export const connectionsLastmodPaths = [
  'src/pages/connections.astro',
  'src/scripts/connection-planner.ts',
  'src/lib/connection-planner.js',
  'src/lib/connection-risk.js',
];

// A sample's end date describes the observations, not the publication date.
export const routeLastmodPaths = ['src/pages/routes', 'src/data/route-evidence.js'];

export const flightIndexLastmodPaths = [
  'src/pages/flight/index.astro',
  'src/scripts/flight-page.ts',
  'src/lib/flight-guide.js',
  'src/lib/flight-page.js',
  'src/lib/hub-health.js',
  'src/data/hubs/index.js',
];

export const fleetIndexLastmodPaths = [
  'src/pages/fleet/index.astro',
  'src/data/fleet/index.js',
  'src/data/fleet-report.js',
  'public/data/fleet.json',
];

export const hubIndexLastmodPaths = [
  'src/pages/hubs/index.astro',
  'src/data/hubs/departures.js',
  'src/components/site/HubMap.astro',
  'src/data/hub-travel.js',
  'src/data/hubs/index.js',
];

export const newsIndexLastmodPaths = [
  'src/pages/news/index.astro',
  'src/data/news/index.js',
];

function normalizePaths(paths) {
  return Array.isArray(paths) ? paths : [paths];
}

export function getLastModified(paths) {
  const pathList = normalizePaths(paths);
  const cacheKey = pathList.join('\0');
  if (lastModifiedCache.has(cacheKey)) {
    return lastModifiedCache.get(cacheKey);
  }

  let value = FALLBACK_DATE;
  try {
    const output = execFileSync('git', ['log', '-1', '--format=%cs', '--', ...pathList], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (output) {
      value = output;
    }
  } catch {
    value = FALLBACK_DATE;
  }

  lastModifiedCache.set(cacheKey, value);
  return value;
}

export function getFleetRouteLastmodPaths(slug) {
  return [
    'src/pages/fleet/[type].astro',
    'src/layouts/FleetTypeLayout.astro',
    'src/data/fleet/index.js',
    'src/data/fleet-report.js',
    `src/data/fleet/${slug}.js`,
    'public/data/fleet.json',
  ];
}

export function getHubRouteLastmodPaths(slug) {
  return [
    'src/pages/hubs/[hub].astro',
    'src/layouts/HubLayout.astro',
    'src/data/hub-travel.js',
    'src/data/hubs/index.js',
    `src/data/hubs/${slug}.js`,
  ];
}

export function getNewsRouteLastmodPaths(slug) {
  return [
    'src/pages/news/[slug].astro',
    'src/layouts/NewsLayout.astro',
    'src/data/news/index.js',
  ];
}

export const newarkLastmodPaths = [
  'src/pages/newark.astro',
  'src/data/hub-travel.js',
  'src/scripts/newark-live.ts',
  'src/data/hubs/ewr.js',
];

export const privacyLastmodPaths = [
  'src/pages/privacy.astro',
  'src/components/site/BaseLayout.astro',
];

export const aboutLastmodPaths = [
  'src/pages/about.astro',
  'src/lib/trust-pages.js',
  'src/components/site/BaseLayout.astro',
];

export const contactLastmodPaths = [
  'src/pages/contact.astro',
  'src/lib/trust-pages.js',
  'src/components/site/BaseLayout.astro',
];

export function xmlEscape(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
