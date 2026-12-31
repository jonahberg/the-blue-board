// An archive-backed, dated HTML summary alongside the live browser view.
// No network requests or inline scripts. Only validated routes can name a page.
import { hubLink } from './hub-link.js';
import { ROUTE_EVIDENCE } from '../data/route-evidence.js';
import { flightRecord } from './flight-record.js';
import { DESCRIPTION_MAX, SHARE_TITLE_MAX, TITLE_MAX } from './page-seo.js';
import { legQuery } from './flight-leg.js';
import { SITE_URL } from './site.js';

/**
 * Defaults for flights with insufficient evidence or pinned legs.
 *
 * @param {string} ident  canonical, e.g. "UA929".
 * @param {{from: string, to: string, date: string} | null} [leg]  the leg the address names: its
 *   preview card is that leg's (the canonical page stays the flight number's).
 * @returns {{title: string, description: string, canonical: string, ogTitle: string,
 *   ogDescription: string, ogImage: string, ogImageAlt: string, twitterTitle: string,
 *   twitterDescription: string}}
 */
export function flightPageMeta(ident, leg = null) {
  const q = legQuery(leg);
  const title = `${ident} flight status and on-time history | The Blue Board`;
  const description = `Check United ${ident} flight status, inbound aircraft and cabin details. See past departure delays and compare later flights when available.`;
  const ogTitle = `United ${ident}: live flight status`;
  const ogDescription = description;
  return {
    title: clamp(title, TITLE_MAX),
    description: clamp(description, DESCRIPTION_MAX),
    canonical: `${SITE_URL}/flight/${ident}`,
    ogTitle: clamp(ogTitle, SHARE_TITLE_MAX),
    ogDescription: clamp(ogDescription, DESCRIPTION_MAX),
    ogImage: `${SITE_URL}/flight/${ident}/card.png${q ? `?${q}` : ''}`,
    ogImageAlt: `${ident} flight status card from The Blue Board: route and current status`,
    twitterTitle: clamp(ogTitle, SHARE_TITLE_MAX),
    twitterDescription: clamp(ogDescription, DESCRIPTION_MAX),
  };
}

function clamp(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Escape a value for an HTML attribute or text node. */
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Every substitution the served page needs: [what it is, a pattern with three groups (before,
 * old value, after), the new value]. Each must match EXACTLY once in the shell; a shell that
 * stops matching (an Astro upgrade reorders attributes) is reported, not half-served.
 *
 * @param {ReturnType<typeof flightPageMeta>} meta
 * @param {string} ident
 */
function substitutions(meta, ident) {
  const metaTag = (attr, key) => new RegExp(`(<meta\\s+${attr}="${key.replace(/[.*+?^${}()|[\]\\:]/g, '\\$&')}"\\s+content=")([^"]*)(")`);
  return [
    ['title', /(<title>)([^<]*)(<\/title>)/, meta.title],
    ['description', metaTag('name', 'description'), meta.description],
    ['og:title', metaTag('property', 'og:title'), meta.ogTitle],
    ['og:description', metaTag('property', 'og:description'), meta.ogDescription],
    ['og:url', metaTag('property', 'og:url'), meta.canonical],
    ['og:image', metaTag('property', 'og:image'), meta.ogImage],
    ['og:image:type', metaTag('property', 'og:image:type'), 'image/png'],
    ['og:image:alt', metaTag('property', 'og:image:alt'), meta.ogImageAlt],
    ['twitter:title', metaTag('name', 'twitter:title'), meta.twitterTitle],
    ['twitter:description', metaTag('name', 'twitter:description'), meta.twitterDescription],
    ['twitter:image', metaTag('name', 'twitter:image'), meta.ogImage],
    ['twitter:url', metaTag('name', 'twitter:url'), meta.canonical],
    ['canonical', /(<link\s+rel="canonical"\s+href=")([^"]*)(")/, meta.canonical],
    // The page root names its flight, so the script and a no-JS reader agree on it.
    ['data-flight-ident', /(data-flight-ident=")([^"]*)(")/, ident],
    // The heading a crawler or a reader without JavaScript sees.
    ['heading', /(<h1[^>]*data-fp-title[^>]*>)([^<]*)(<\/h1>)/, ident],
  ];
}

/**
 * The shell, as the page for one flight.
 *
 * @param {string} html  the built dist/flight.html.
 * @param {string} ident  canonical ident (already validated: /^UA\d{1,4}$/).
 * @param {{from: string, to: string, date: string} | null} [leg]  the leg the address names.
 * @returns {{ok: true, html: string} | {ok: false, missing: string[]}}
 */
export function renderFlightShell(html, ident, leg = null, rows = [], today = '') {
  const record = !leg && flightRecord(ident, rows, today, Date.now() / 1000);
  const meta = flightPageMeta(ident, leg);
  if (record) {
    meta.title = meta.ogTitle = meta.twitterTitle = record.title;
    meta.description = meta.ogDescription = meta.twitterDescription = clamp(record.description, DESCRIPTION_MAX);
  }
  // The finder guide belongs to /flight alone. Drop this single, non-nested aside from
  // numbered pages so a shared flight never repeats the search examples and hub directory.
  let out = String(html || '').replace(/<aside\b[^>]*\bdata-fp-guide\b[^>]*>[\s\S]*?<\/aside>/, '');
  const missing = [];
  for (const [name, pattern, value] of substitutions(meta, ident)) {
    const global = new RegExp(pattern.source, 'g');
    const count = (out.match(global) || []).length;
    if (count !== 1) {
      missing.push(`${name}×${count}`);
      continue;
    }
    // A function replacer: a `$` in a value must never be read as a group reference.
    out = out.replace(pattern, (_, before, _old, after) => `${before}${escapeHtml(value)}${after}`);
  }
  // The cached page can describe measured history, never the current status.
  // A requested leg is what the reader asked for, not proof that it operates.
  const lead = record ? record.lead : leg
    ? `Check ${ident} from ${leg.from} to ${leg.to} for departure on ${leg.date}.`
    : `Check United ${ident} departure and arrival times, the inbound aircraft and past delays when available.`;
  out = out.replace(/(<p\b[^>]*\bdata-fp-verdict\b[^>]*>)[^<]*(<\/p>)/, (_, before, after) => before + escapeHtml(lead) + after);
  if (record) {
    const anchor = (href, label) => '<a class="inline-flex min-h-11 items-center text-primary underline underline-offset-4" href="' +
      escapeHtml(href) + '">' + escapeHtml(label) + '</a>';
    const links = record.others.map(id => anchor('/flight/' + id, id));
    if (record.compare) links.unshift(anchor(record.compare, 'Compare ' + record.origin + ' to ' + record.dest));
    const guide = ROUTE_EVIDENCE.find(g => g.from === record.origin && g.to === record.dest);
    const planning = [];
    if (guide) planning.push(anchor('/routes/' + guide.slug, 'When to fly ' + record.origin + ' to ' + record.dest));
    for (const code of [record.origin, record.dest]) {
      const hub = hubLink(code, 'site');
      if (hub) planning.push(anchor(hub.href, code + ' airport guide'));
    }
    if (hubLink(record.dest, 'site')) planning.push(anchor('/connections?hub=' + record.dest, 'Test a layover at ' + record.dest));
    // Semantic, visible navigation. The last item is the canonical number,
    // never a URL with a traveller's date or a claimed current assignment.
    const crumbs = [['/', 'Home'], ['/flight', 'United flight status'], ['/flight/' + ident, ident]]
      .map(([path,name],i) => '<span itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem">' +
        '<a itemprop="item" href="' + escapeHtml(path) + '"' + (i === 2 ? ' aria-current="page"' : '') +
        '><span itemprop="name">' + escapeHtml(name) + '</span></a><meta itemprop="position" content="' + (i+1) + '"></span>');
    out = out.replace(/<p[^>]*>Flight status<\/p>/, () =>
      '<nav aria-label="Flight navigation" class="text-xs text-muted-foreground" itemscope itemtype="https://schema.org/BreadcrumbList">' +
      crumbs.join(' / ') + '</nav>');
    const aircraft = record.aircraft
      ? '<p class="mt-2 text-sm">United flew the ' + escapeHtml(record.aircraft.typeCode) +
        ' on this route in our Dec 11–24, 2026 sample. Aircraft can change. ' +
        anchor(record.aircraft.href, record.aircraft.typeCode + ' seats and cabins') + '</p>' : '';
    const summary = '<section data-fp-archive data-route="' + record.origin + '-' + record.dest +
      '" class="mt-6 border-t border-border pt-4 text-sm">' +
      '<h2 class="font-semibold">' + escapeHtml(ident + ' · ' + record.route + ' (' + record.origin + ' to ' + record.dest + ')') + '</h2>' +
      '<div data-fp-history-copy><p class="mt-2 text-xs text-muted-foreground">' + escapeHtml('Departure history · ' + record.period) +
      '</p><p class="mt-2 leading-relaxed">' + escapeHtml(record.record) + '</p>' +
      '<ul class="mt-2 text-xs text-muted-foreground">' + record.recent.map(day => '<li>' + escapeHtml(day) + '</li>').join('') +
      '</ul></div>' + aircraft + (links.length ? '<nav aria-label="Other flights on this route" class="flex flex-wrap gap-x-5">' +
      links.join('') + '</nav>' : '') +
      (record.others.length ? '<p class="text-xs text-muted-foreground">Other flight numbers flew this route Dec 11–24, 2026. Check the current schedule before changing plans.</p>' : '') +
      (planning.length ? '<nav aria-label="Airport and route guides" class="flex flex-wrap gap-x-5">' + planning.join('') + '</nav>' : '') +
      '</section>';
    out = out.replace(/<div data-fp-record><\/div>/, () => summary);
  }
  return missing.length ? { ok: false, missing } : { ok: true, html: out };
}

/**
 * The shell for an address that is not a flight number (/flight/hello): the lookup page, kept out
 * of search. Only the robots value changes; the page script reads the path and says what is wrong.
 * api/flight-page.ts also passes a rendered flight page through it for a number the archive has no
 * row of: the same page, `noindex`.
 *
 * @param {string} html
 * @returns {string}
 */
export function renderMissingFlightShell(html) {
  return String(html || '').replace(
    /(<meta\s+name="robots"\s+content=")([^"]*)(")/,
    (_, before, _old, after) => `${before}noindex, follow${after}`,
  );
}
