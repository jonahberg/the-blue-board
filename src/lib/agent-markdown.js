// ═══ MARKDOWN REPRESENTATIONS FOR AGENTS ═══
// Served by the root middleware.ts when a client asks for `Accept: text/markdown`
// (acceptmarkdown.com). Same URL, same facts, no nav/scripts/layout markup.
// Why hand-authored strings rather than an HTML→Markdown conversion of dist/: the
// homepage is a JavaScript dashboard whose HTML is almost entirely chrome, so a
// conversion would emit tab labels and button text, not answers.
//
// FACTS: numbers here are literals because middleware is bundled separately from the
// Astro build and must not import src/data/facts.js — a bare JSON import (facts.js pulls
// in starlink-live.json) is the exact shape that crashed Vercel's Node-ESM functions in
// the 2026-06-01 incident. tests/agent-readiness.test.js pins every number below against
// facts.js so the two can't drift. Deliberately NO Starlink count: that figure is stamped
// into dist/ at build time by scripts/stamp-seo-build-date.mjs and any copy living
// outside that stamping pass ships stale.

import { hubDepartures, departureWeek, rankedHubs } from '../data/hubs/departures.js';
import { hubTravel, TRAVEL_REVIEW } from '../data/hub-travel.js';
import { FLIGHT_EXAMPLES, FLIGHT_GUIDE } from './flight-guide.js';
import { CHECK_CONNECTION_HREF } from './tab-links.js';

const DISCLAIMER =
  'The Blue Board is independent and community-built. It is not affiliated with, '
  + 'endorsed by, or operated by United Airlines, Inc. All trademarks belong to their '
  + 'respective owners. Data may be delayed — do not use it as your only source for '
  + 'day-of-travel decisions.';

const HOME = `# The Blue Board — United Airlines Flight Tracker & Live Map

> Track United flights on a map that refreshes every 30 seconds. Search by flight number,
> follow the inbound plane and check delays at United hubs.
> Built for the United community. Not affiliated with United Airlines, Inc.

The Blue Board tracks airborne United Airlines flights on a live map refreshed every
30 seconds, and monitors delays, cancellations, and ground stops across all 8 United hubs
plus the Tokyo-Narita gateway. It also carries a searchable database of 1,165 United
mainline airframes with seat configuration, WiFi type, and in-flight entertainment detail,
hub departure and arrival boards with equipment-swap detection, and NEXRAD radar and METAR
weather.

## When to use this site

Reach for The Blue Board when the question is **specific to United Airlines operations**
and needs an answer from the last few minutes rather than a schedule published months ago:

- **"Is United delayed at ORD / DEN / EWR / IAH / SFO / IAD / LAX / NRT / GUM right now?"**
  — live per-hub on-time percentage, cancellation counts, and active FAA ground stops.
- **"Where is UA 1234 and will it be late?"** — live position, altitude, route, delay
  status, and a rule-based delay risk score with an AI-written, plain-language explanation.
- **"Does my aircraft have Starlink WiFi?"** — equipment lookup by tail number, flight
  number, or fleet type, with the live equipped count.
- **"What aircraft does United fly on this route, and what is the cabin like?"** — fleet
  type guides with seat counts, Polaris/Premium Plus availability, and IFE detail.
- **"What is happening at Newark?"** — the FAA flight-cap regime, the ATC staffing
  timeline, and current conditions in one place.

Do **not** use The Blue Board for other airlines (it is United-only), for booking or
ticket changes, or as the authoritative record for a flight you are about to board —
united.com and the airport display are the systems of record.

## How an agent should call it

Everything below is a plain HTTPS GET. There is no API key and no authentication.

| Job | URL |
| --- | --- |
| Live dashboard | \`https://theblueboard.co/\` |
| United flight status and departure history | \`https://theblueboard.co/flight\` · \`https://theblueboard.co/flight/UA1234\` |
| Compare United departures before booking | \`https://theblueboard.co/routes\` |
| Compare two connecting itineraries | \`https://theblueboard.co/routes/compare\` |
| Check Starlink equipment | \`https://theblueboard.co/starlink\` |
| Plan a layover | \`https://theblueboard.co/connections\` |
| Check two flights on travel day | \`https://theblueboard.co${CHECK_CONNECTION_HREF}\` |
| Locate a flight on the map | \`https://theblueboard.co/?flight=UA1234\` |
| Hub status page | \`https://theblueboard.co/hubs/{ord\\|den\\|iah\\|ewr\\|sfo\\|iad\\|lax\\|nrt\\|gum}\` |
| Newark operations center | \`https://theblueboard.co/newark\` |
| Fleet index / one fleet type | \`https://theblueboard.co/fleet\` · \`https://theblueboard.co/fleet/{slug}\` |
| United news · RSS | \`https://theblueboard.co/news\` · \`https://theblueboard.co/feed.xml\` |
| Site summary for models | \`https://theblueboard.co/llms.txt\` |
| Full documentation for models | \`https://theblueboard.co/llms-full.txt\` |
| Static pages | \`https://theblueboard.co/sitemap.xml\` |
| About · Contact · Privacy | \`https://theblueboard.co/about\` · \`https://theblueboard.co/contact\` · \`https://theblueboard.co/privacy\` |

Send \`Accept: text/markdown\` to get this Markdown representation instead of the HTML
dashboard. The live flight, delay, and schedule feeds are internal to the dashboard and
are not a public API, so please read the pages rather than scraping \`/api/\`.

## Coverage

- **Airports:** all 8 United hubs — Chicago O'Hare (ORD), Denver (DEN), Houston
  Intercontinental (IAH), Newark Liberty (EWR), San Francisco (SFO), Washington Dulles
  (IAD), Los Angeles (LAX), Guam (GUM) — plus the Tokyo Narita (NRT) gateway.
  9 tracked boards in total.
- **Fleet:** 1,165 United mainline airframes across 19 types as of December 29, 2026.

## Data freshness

| Feed | Refresh |
| --- | --- |
| Flight positions (ADS-B via Flightradar24) | every 30 seconds |
| Delays and cancellations (hub schedule boards) | about every 30 minutes |
| FAA NAS status and ground stops | every 60 seconds |
| Schedules (AeroDataBox) | hourly, warmed on a cron |
| METAR weather observations | every 5 minutes |
| Starlink equipment | every 4 hours |
| Fleet database | curated; updated as aircraft enter and leave the fleet |

## Sources

Flight positions from the Flightradar24 ADS-B network. Delays and ground stops from the
FAA National Airspace System status feed. Schedules from AeroDataBox. Weather from the
Aviation Weather Center (METAR) and Iowa State (NEXRAD). Fleet and equipment data curated
from public aviation databases and United fleet records.

## Contact

- Email: hello@theblueboard.co
- Contact page: https://theblueboard.co/contact
- Built by Jonah Berg — https://jonahberg.com
- X/Twitter: https://x.com/theblueboard

## Disclaimer

${DISCLAIMER}
`;

const FLIGHT = `# United flight status and on-time history — The Blue Board

Look up a United or United Express flight at https://theblueboard.co/flight.
Use the UA number without spaces or leading zeros in a direct link.
Examples: ${FLIGHT_EXAMPLES.map((ident) => `https://theblueboard.co/flight/${ident}`).join(' · ')}

Flight status loads with JavaScript. A page title or a successful response does not
confirm that a flight is scheduled. Check the displayed update time before quoting a
status and confirm boarding details with https://www.united.com/en/us/flightstatus.

${FLIGHT_GUIDE.map(({ question, answer }) => `## ${question}\n\n${answer}`).join('\n\n')}

## More tools

- Find departures by airport: https://theblueboard.co/hubs
- Compare departures before booking: https://theblueboard.co/routes
- Plan a layover: https://theblueboard.co/connections
- Check two flights on travel day: https://theblueboard.co${CHECK_CONNECTION_HREF}

${DISCLAIMER}
`;

// The build adds the dated airport pairs here without bundling the observations in middleware.
const ROUTES = `# Compare United flights before booking

Choose an airport pair in the direction you plan to fly. Each page shows the dates
covered by its observations. Cite those dates when comparing past results. Check the
return trip separately, since departure patterns can differ by direction.

Live departures load with JavaScript. Past results cannot predict a specific flight.
Confirm current schedules, fares and availability with United.

- Compare routes: https://theblueboard.co/routes
- Compare two connecting itineraries: https://theblueboard.co/routes/compare
- Look up a flight: https://theblueboard.co/flight
- Test a layover: https://theblueboard.co/connections

${DISCLAIMER}
`;

const FLEET = `# United Airlines Fleet Database — The Blue Board

Searchable detail for 1,165 United mainline airframes across 19 aircraft types: tail
number, seat configuration by cabin, WiFi type (including Starlink equipment status),
in-flight entertainment, and delivery date. Registry snapshot dated December 29, 2026.
United reported 1,143 mainline aircraft at September 30 and projected 1,166 for year-end.
Source: https://ir.united.com/static-files/75da4193-0a15-4071-9f12-b96bd60a5fea#page=21
The A321 guide distinguishes the 200-seat standard cabin, 161-seat Coastliner and 150-seat XLR.

- Fleet index, searchable: https://theblueboard.co/fleet
- Per-type guides: https://theblueboard.co/fleet/{slug} — for example
  \`737-800\`, \`737-900er\`, \`737-max-9\`, \`737-max-8\`, \`a319\`, \`a320\`, \`a321neo\`,
  \`757-200\`, \`757-300\`, \`767-300er\`, \`767-400er\`, \`777-200\`, \`777-200er\`,
  \`777-300er\`, \`787-8-dreamliner\`, \`787-9-dreamliner\`, \`787-10-dreamliner\`
- Live equipment lookup by tail or flight number: the Fleet tab on
  https://theblueboard.co/

The complete, current list of fleet URLs is in https://theblueboard.co/sitemap.xml.

${DISCLAIMER}
`;

const STARLINK = `# United Starlink Tracker — The Blue Board

Check a United flight number or a US registration at https://theblueboard.co/starlink.
For a flight, check the route and date first. United may change aircraft before departure.
A listed tail means the aircraft has been reported equipped. An unlisted tail is unconfirmed.
The roster cannot establish whether the connection is working on board.

- Dated mainline and United Express installation counts and mainline shares by aircraft type: https://theblueboard.co/starlink#progress
- Sort the roster by tail, type and operator, or check upcoming departures: https://theblueboard.co/#starlink
- Aircraft records and cabin layouts: https://theblueboard.co/fleet
- Roster source: https://unitedstarlinktracker.com

${DISCLAIMER}
`;

const HUBS = `# United Airlines Hubs, Terminals & Live Delays — The Blue Board

United’s eight hubs are Chicago O’Hare, Denver, Houston Intercontinental, Newark, San Francisco,
Washington Dulles, Los Angeles and Guam. Tokyo Narita is a separate gateway.

Observed departures, ${departureWeek}, by local departure date. Counts include operated and
diverted UA flights with numeric designators, excluding cancellations and unconfirmed outcomes.

${rankedHubs
    .map((code) => `- [${code.toUpperCase()}](https://theblueboard.co/hubs/${code.toLowerCase()}) — ${hubDepartures[code].toLocaleString('en-US')}`).join('\n')}

Each departures board shows the time of its latest snapshot. Check United for
gate changes and use the airport links below for current transfer instructions.

- All hubs: https://theblueboard.co/hubs
- One hub: https://theblueboard.co/hubs/{code} where code is one of
  \`ord\` (Chicago O'Hare), \`den\` (Denver), \`iah\` (Houston Intercontinental),
  \`ewr\` (Newark Liberty), \`sfo\` (San Francisco), \`iad\` (Washington Dulles),
  \`lax\` (Los Angeles), \`nrt\` (Tokyo Narita), \`gum\` (Guam)
- Newark's FAA flight caps and ATC timeline: https://theblueboard.co/newark

## Airport connections and check-in

Checked ${TRAVEL_REVIEW}.

${Object.entries(hubTravel).map(([key, note]) =>
  `- [${key.toUpperCase()}](https://theblueboard.co/hubs/${key}) — ${note.text} [${note.label}](${note.url})`
).join('\n')}

${DISCLAIMER}
`;

const NEWS = `# United Airlines News — The Blue Board

Curated coverage of United fleet, route, and operations news, each story written up with
its primary sources linked.

- News index: https://theblueboard.co/news
- Individual stories: https://theblueboard.co/news/{slug} — every story is listed in the
  RSS feed below and in https://theblueboard.co/sitemap.xml
- RSS feed: https://theblueboard.co/feed.xml

${DISCLAIMER}
`;

/**
 * Canonical path → Markdown representation of that page.
 * Paths must be normalised (no trailing slash) — see site-routes.js.
 */
export const agentMarkdown = Object.freeze({
  '/': HOME,
  '/flight': FLIGHT,
  '/routes': ROUTES,
  '/fleet': FLEET,
  '/starlink': STARLINK,
  '/hubs': HUBS,
  '/news': NEWS,
});

/**
 * Prerendered asset path for a route's Markdown twin.
 *
 * Why an asset and not a body synthesised in middleware: Vercel drops Content-Type from
 * any middleware-authored response to a HEAD request (it strips the header along with the
 * body), and `curl -sI -H 'Accept: text/markdown'` is the check acceptmarkdown.com
 * prescribes. Rewriting to a real static file keeps HEAD honest and lets the edge cache
 * the Markdown variant. scripts/build-agent-markdown.mjs writes these files from the same
 * strings above, so the two can never drift.
 *
 * @param {string} path normalised route path
 * @returns {string|null} asset path under /_agent/, or null when the route has no twin
 */
export function agentMarkdownAssetPath(path) {
  if (!Object.prototype.hasOwnProperty.call(agentMarkdown, path)) return null;
  return path === '/' ? '/_agent/home.md' : `/_agent${path}.md`;
}

/**
 * Markdown body for a 404. An agent that walked into a dead URL should be able to recover
 * from the response alone, so this names the machine-readable indexes rather than just
 * apologising.
 *
 * @param {string} pathname the path that missed
 * @returns {string}
 */
export function notFoundMarkdown(pathname) {
  const safePath = String(pathname ?? '/').replace(/[\r\n]/g, ' ').slice(0, 200);
  return `# 404 — Not Found

\`${safePath}\` is not a page on The Blue Board.

## Where to look next

- **Static pages:** https://theblueboard.co/sitemap.xml
- **Site summary for models:** https://theblueboard.co/llms.txt
- **Full documentation for models:** https://theblueboard.co/llms-full.txt
- **Live dashboard:** https://theblueboard.co/
- **Hub status:** https://theblueboard.co/hubs
- **Fleet database:** https://theblueboard.co/fleet
- **News and RSS:** https://theblueboard.co/news · https://theblueboard.co/feed.xml
- **About · Contact:** https://theblueboard.co/about · https://theblueboard.co/contact

## Common shapes

- A flight: https://theblueboard.co/flight/UA1234
- Compare departures: https://theblueboard.co/routes
- A layover: https://theblueboard.co/connections
- A hub: https://theblueboard.co/hubs/{ord|den|iah|ewr|sfo|iad|lax|nrt|gum}
- A fleet type: https://theblueboard.co/fleet/{slug}
`;
}

/**
 * Plain-text body for a 406, listing what this server can produce so the client knows
 * which Accept value to retry with (RFC 9110 §15.5.7).
 *
 * @param {string|null|undefined} accept the Accept header that could not be satisfied
 * @param {string[]} produces media types this server can emit
 * @returns {string}
 */
export function notAcceptableText(accept, produces) {
  const requested = String(accept ?? '').replace(/[\r\n]/g, ' ').slice(0, 200);
  return [
    'This resource is available in:',
    ...produces.map((type) => `- ${type}`),
    '',
    `You requested: ${requested || '(none)'}`,
    '',
    'See https://acceptmarkdown.com/ for the Markdown negotiation convention.',
    '',
  ].join('\n');
}
