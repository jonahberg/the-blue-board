import { fleetOrder, fleetTypes } from '../data/fleet/index.js';
import { hubOrder } from '../data/hubs/index.js';
import { articles } from '../data/news/index.js';
import {
  aboutLastmodPaths,
  contactLastmodPaths,
  fleetIndexLastmodPaths,
  getFleetRouteLastmodPaths,
  getHubRouteLastmodPaths,
  getLastModified,
  getTrackerRouteLastmodPaths,
  getTrackerDetailRouteLastmodPaths,
  homeLastmodPaths,
  hubIndexLastmodPaths,
  newarkLastmodPaths,
  newsIndexLastmodPaths,
  privacyLastmodPaths,
  trackersIndexLastmodPaths,
  xmlEscape,
} from '../lib/buildMetadata.js';
import { trackerOrder } from '../data/trackers/index.js';
import { atcHubDetailCodes, unitedHubDetailCodes } from '../lib/tracker-detail.js';
import { SITE_URL as BASE_URL } from '../lib/site.js';

const BUILD_DATE = new Date().toISOString().slice(0, 10);

function renderUrl(path: string, lastmod: string, changefreq: string, priority: string) {
  return [
    '  <url>',
    `    <loc>${xmlEscape(`${BASE_URL}${path}`)}</loc>`,
    `    <lastmod>${lastmod}</lastmod>`,
    `    <changefreq>${changefreq}</changefreq>`,
    `    <priority>${priority}</priority>`,
    '  </url>',
  ].join('\n');
}

export function GET() {
  const fleetKeys = fleetOrder as Array<keyof typeof fleetTypes>;
  const urls = [
    renderUrl('/', getLastModified(homeLastmodPaths), 'daily', '1.0'),
    // The live brief as a page (api/delays-page.ts): its words change with every brief, so its
    // lastmod is the build's date rather than the template's last commit, and it is re-read hourly.
    renderUrl('/delays', BUILD_DATE, 'hourly', '0.9'),
    renderUrl('/fleet', getLastModified(fleetIndexLastmodPaths), 'daily', '0.9'),
    ...fleetKeys.map((key) =>
      renderUrl(
        `/fleet/${fleetTypes[key].slug}`,
        getLastModified(getFleetRouteLastmodPaths(fleetTypes[key].slug)),
        'weekly',
        '0.8'
      )
    ),
    renderUrl('/hubs', getLastModified(hubIndexLastmodPaths), 'weekly', '0.9'),
    ...hubOrder.map((key) =>
      renderUrl(`/hubs/${key}`, getLastModified(getHubRouteLastmodPaths(key)), 'weekly', '0.8')
    ),
    renderUrl('/newark', getLastModified(newarkLastmodPaths), 'weekly', '0.8'),
    renderUrl('/about', getLastModified(aboutLastmodPaths), 'yearly', '0.3'),
    renderUrl('/contact', getLastModified(contactLastmodPaths), 'yearly', '0.3'),
    renderUrl('/privacy', getLastModified(privacyLastmodPaths), 'yearly', '0.3'),
    renderUrl('/trackers', getLastModified(trackersIndexLastmodPaths), 'weekly', '0.9'),
    ...trackerOrder.map((slug: string) =>
      renderUrl(`/trackers/${slug}`, getLastModified(getTrackerRouteLastmodPaths(slug)), 'weekly', '0.8')
    ),
    ...atcHubDetailCodes.map((code: string) =>
      renderUrl(
        `/trackers/atc/${code.toLowerCase()}`,
        getLastModified(getTrackerDetailRouteLastmodPaths('atc')),
        'weekly',
        '0.7'
      )
    ),
    ...unitedHubDetailCodes.map((code: string) =>
      renderUrl(
        `/trackers/united-hubs/${code.toLowerCase()}`,
        getLastModified(getTrackerDetailRouteLastmodPaths('united-hubs')),
        'weekly',
        '0.7'
      )
    ),
    renderUrl('/news', getLastModified(newsIndexLastmodPaths), 'daily', '0.9'),
    // Per-article lastmod — the article's own date, so each entry has a distinct value: the day
    // it was last updated (`updated`, an "Update, …" note) or else its publication date. The
    // previous getNewsRouteLastmodPaths call hashed against shared template files, producing
    // identical lastmod for every article which hurt Google indexing signals.
    ...articles.map((a) => renderUrl(`/news/${a.slug}`, a.updated ?? a.date, 'weekly', '0.7')),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
}
