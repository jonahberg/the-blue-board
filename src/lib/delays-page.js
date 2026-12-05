// ═══ /delays — UNITED DELAYS TODAY, AS SERVED HTML ═══
// The ops brief (api/cron/brief.ts, every 10 minutes) only ever reached the dashboard, a
// client-rendered island, so a search engine saw none of it. /delays is the brief as a page. Astro
// builds ONE static shell through BaseLayout (src/pages/delays-shell.astro → dist/delays-shell.html:
// noindex, in no sitemap, linked from nowhere) and api/delays-page.ts serves those bytes with this
// module's output substituted in: the indexable head, two attributes on the page root, and the
// live block.
//
// What the page may say is decided by the dashboard's own rules, not new ones. The input is the
// /api/brief body (briefResponseBody in api/brief.ts: only the cited facts, the `stale` flag);
// briefViewState (src/lib/brief-view.js) judges it with the same 30-minute rule and the same item
// and traveler-note rules; itemChips (src/lib/brief-chips.js) labels and links the cited facts.
//   - A calm, reassuring line is printed ONLY for a fresh calm brief.
//   - Watch and disrupted print the brief's own headline, items and traveler note.
//   - A stale, missing or malformed brief says the page cannot confirm United's status, with the
//     last known time (and its date) when there is one, and never repeats the old brief.
// The head is fixed copy that never states a status: a search snippet or a link preview outlives
// the 30-minute rule by days.
//
// Safety: every string that came from the brief (model-written text, fact statements, labels) goes
// through escapeHtml; every href comes from chipTarget(), never from the row; times are re-derived
// from Date.parse. Head values and the root's attributes are attribute substitutions; the live
// slot's markup is built here from fixed templates, none of which holds a <script> or an on*=
// attribute (tests/delays-page.test.js runs hostile strings through every field, and
// tests/delays-page-shell.test.js runs the build's CSP hash check on the served bytes).
//
// The class strings below are whole literals on purpose: Tailwind finds a class only by scanning
// for it, so a class assembled from pieces would be missing from the built stylesheet.
//
// No DOM, no I/O, no clock reads: `nowMs` is passed in.

import { itemChips } from './brief-chips.js';
import { BRIEF_RADIO_CAVEAT, BRIEF_TONE_WORD, briefSourceLine, briefViewState } from './brief-view.js';
import { formatDelaysClock } from './delays-clock.js';
import { escapeHtml } from './escape.js';
import { SITE_URL } from './site.js';

/** The page's address. The shell is built at DELAYS_SHELL_PATH, never here: a dist/delays.html
 *  would be served before vercel.json's rewrite and shadow the function. */
export const DELAYS_PATH = '/delays';
export const DELAYS_SHELL_PATH = '/delays-shell';

/** The clock the server prints times on. The page script rewrites them onto the reader's own. */
export const DELAYS_PAGE_TIME_ZONE = 'America/New_York';

/** Head copy. Fixed, and never a status (see above). Limits: src/lib/page-seo.js. */
export const DELAYS_META = Object.freeze({
  title: 'United Airlines Delays Today: Live Status | The Blue Board',
  description:
    'Is United delayed right now? A plain-English read on United Airlines delays, cancellations and FAA ground stops at its hubs, checked every 10 minutes.',
  ogTitle: 'Is United Airlines delayed right now?',
  ogDescription:
    'Delays, cancellations and FAA ground stops across United’s hubs, in plain English, checked against live FAA and flight data every 10 minutes.',
});

/** The shell's live-slot text: what a reader sees only if the function never filled it. Neutral. */
export const DELAYS_SLOT_PLACEHOLDER = 'The latest United operations brief appears here.';

/** The reassuring line. Printed for a FRESH CALM brief and nowhere else. */
export const CALM_LINE = 'No widespread disruption right now';

export const UNCONFIRMED_WORD = 'Unconfirmed';
export const UNCONFIRMED_HEADLINE = "This page can't confirm United's status right now.";
const UNCONFIRMED_NEXT = 'The live map and the hub pages below show what is flying now.';
export const UNCONFIRMED_RELOAD = 'Reload this page for the latest brief.';

/** The page's WebPage node (BaseLayout's JSON-LD; the breadcrumb trail adds its own). */
export function delaysWebPageJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${SITE_URL}${DELAYS_PATH}#webpage`,
    url: `${SITE_URL}${DELAYS_PATH}`,
    name: DELAYS_META.title,
    description: DELAYS_META.description,
    isPartOf: { '@id': `${SITE_URL}/#website` },
    inLanguage: 'en-US',
  };
}

const ms = (iso) => {
  if (typeof iso !== 'string' || !iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

/**
 * Which page to print for this body at this moment.
 *   'calm' | 'watch' | 'disrupted'  a fresh brief (`view` is briefViewState's ready view);
 *   'stale'                         a brief past the 30-minute rule (`lastCheckedMs` is its time);
 *   'none'                          no brief, a failed read, or a body that does not parse.
 *
 * @param {any} body  the /api/brief body (briefResponseBody), or null when there is none
 * @param {number} nowMs
 */
export function delaysPageView(body, nowMs) {
  let view;
  try {
    view = briefViewState(body ?? null, { nowMs });
  } catch {
    view = { status: 'unavailable', reason: 'invalid' };
  }
  if (view.status === 'ready') return { state: view.tone, view };
  const lastCheckedMs = view.reason === 'stale' ? (ms(body?.checkedAt) ?? ms(body?.generatedAt)) : null;
  return lastCheckedMs !== null ? { state: 'stale', lastCheckedMs } : { state: 'none', lastCheckedMs: null };
}

// ── The live block ──

const icon = (paths) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-3.5 shrink-0" aria-hidden="true">${paths}</svg>`;

/** lucide CircleCheck, TriangleAlert, OctagonAlert and CircleQuestionMark (ISC), as the dashboard's tone marks. */
const ICONS = {
  calm: icon('<circle cx="12" cy="12" r="10"></circle><path d="m16 9-5.5 5.5L8 12"></path>'),
  watch: icon('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path>'),
  disrupted: icon('<path d="M12 16h.01"></path><path d="M12 8v4"></path><path d="M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z"></path>'),
  unconfirmed: icon('<circle cx="12" cy="12" r="10"></circle><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path><path d="M12 17h.01"></path>'),
};

/** The tracker badge's chrome (src/components/trackers/tones.ts TONE_BADGE): tint, toned border, solid text. */
const BADGE =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider';
const BADGE_TONE = {
  calm: 'border-bb-ok/25 bg-bb-ok/10 text-bb-ok',
  watch: 'border-bb-warn/25 bg-bb-warn/10 text-bb-warn',
  disrupted: 'border-destructive/25 bg-destructive/15 text-destructive',
  unconfirmed: 'border-border bg-muted text-muted-foreground',
};

/** Status is never colour alone (DESIGN.md): the badge is an icon and a word as well. */
function badge(kind) {
  const word = kind === 'unconfirmed' ? UNCONFIRMED_WORD : BRIEF_TONE_WORD[kind];
  return `<span class="${BADGE} ${BADGE_TONE[kind]}">${ICONS[kind]}${escapeHtml(word)}</span>`;
}

const HEADLINE = 'mt-3 text-xl leading-snug font-semibold tracking-tight text-balance text-foreground md:text-2xl';

function timeTag(atMs, { timeZone, withDate = false }) {
  const iso = new Date(atMs).toISOString();
  const text = formatDelaysClock(atMs, { timeZone, withDate });
  return `<time datetime="${iso}" data-dp-clock="${withDate ? 'date' : 'time'}" class="whitespace-nowrap">${escapeHtml(text)}</time>`;
}

/** "Written 4:20 PM EST · last checked 4:35 PM EST", or one time when the run that wrote it is the last check. */
function stamp(view, timeZone) {
  // A brief can stand unchanged overnight; past half a day its written time carries the date.
  const written = timeTag(view.generatedAtMs, { timeZone, withDate: view.checkedAtMs - view.generatedAtMs > 12 * 3_600_000 });
  if (view.checkedAtMs - view.generatedAtMs < 60_000) return `Written and checked ${written}`;
  return `Written ${written} · last checked ${timeTag(view.checkedAtMs, { timeZone })}`;
}

/**
 * A source tag is drawn at 28 px (the dashboard's brief chips) and, as a link, carries a 44 px hit
 * box on touch in an `after:` box that grows it 9 px above and below (measured inside its 1 px
 * border), as DESIGN.md's compact controls do; a mouse at md+ gets the plain 24 px tag.
 */
const CHIP =
  'inline-flex min-h-7 items-center rounded-md border px-2 font-mono text-[11px] leading-none tabular-nums pointer-fine:md:min-h-6';
const CHIP_HIT = 'relative after:absolute after:inset-x-0 after:-inset-y-[9px] pointer-fine:md:after:hidden';
const CHIP_LINK_TONE = {
  alert: 'border-destructive/40 text-destructive',
  warn: 'border-bb-warn/40 text-bb-warn',
  radio: 'border-border text-muted-foreground',
  plain: 'border-border text-muted-foreground',
};
const CHIP_TEXT_TONE = {
  alert: 'border-destructive/40 text-destructive',
  warn: 'border-bb-warn/40 text-bb-warn',
  radio: 'border-bb-info/40 text-bb-info',
  plain: 'border-border text-muted-foreground',
};

/**
 * One cited fact: a link where the dashboard shows it (chipTarget), else a dashed "not an action"
 * tag, as the dashboard's brief chips are. The fact's statement rides as the title.
 */
function chip({ label, tone, target, title }) {
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
  if (target?.href) {
    return `<a href="${escapeHtml(target.href)}"${titleAttr} class="${CHIP} ${CHIP_HIT} bg-background no-underline transition-colors duration-100 hover:border-primary hover:text-foreground ${CHIP_LINK_TONE[tone] ?? CHIP_LINK_TONE.plain}">${escapeHtml(label)}</a>`;
  }
  return `<span${titleAttr} class="${CHIP} border-dashed ${CHIP_TEXT_TONE[tone] ?? CHIP_TEXT_TONE.plain}">${escapeHtml(label)}</span>`;
}

function sources(factIds, factsById) {
  let chips;
  try {
    chips = itemChips(factIds, factsById);
  } catch {
    chips = [];
  }
  if (!chips.length) return '';
  const label = chips.length === 1 ? 'Source' : 'Sources';
  return `<p class="flex flex-wrap items-center gap-x-1.5 gap-y-2"><span class="font-mono text-[11px] text-muted-foreground">${label}</span>${chips.map(chip).join('')}</p>`;
}

const NOTE_RULE = { calm: 'border-l-bb-warn', watch: 'border-l-bb-warn', disrupted: 'border-l-destructive' };

function freshBlock(view, timeZone) {
  const out = [];
  out.push(
    `<div class="flex flex-wrap items-center gap-x-3 gap-y-2">${badge(view.tone)}${
      view.tone === 'calm' ? `<p class="text-sm font-medium text-foreground">${escapeHtml(CALM_LINE)}</p>` : ''
    }</div>`,
  );
  out.push(`<h2 class="${HEADLINE}">${escapeHtml(view.headline)}</h2>`);
  out.push(`<p class="mt-2 font-mono text-[11px] text-muted-foreground tabular-nums">${stamp(view, timeZone)}</p>`);
  out.push(
    `<ul class="mt-5 space-y-4">${view.items
      .map((item) => `<li class="space-y-1.5"><p class="text-base leading-snug text-foreground">${escapeHtml(item.text)}</p>${sources(item.factIds, view.factsById)}</li>`)
      .join('')}</ul>`,
  );
  if (view.travelerNote) {
    out.push(
      `<div class="mt-5 space-y-1.5 border-l-2 ${NOTE_RULE[view.tone]} pl-3"><p class="text-base leading-snug font-medium text-foreground">${escapeHtml(view.travelerNote.text)}</p>${sources(view.travelerNote.factIds, view.factsById)}</div>`,
    );
  }
  const foot = [`<p>${escapeHtml(briefSourceLine(view.source, view.factCount))}</p>`];
  if (view.hasRadio) foot.push(`<p>${escapeHtml(BRIEF_RADIO_CAVEAT)}</p>`);
  out.push(`<div class="mt-5 space-y-1 text-xs text-muted-foreground">${foot.join('')}</div>`);
  return out.join('');
}

/**
 * Cannot confirm: never the old brief's words, only the time it was last checked, with its date.
 * `inTab` is the copy the page script swaps in once an open tab outlives its brief: there, a newer
 * brief may well exist, so it says to reload.
 */
function unconfirmedBlock(lastCheckedMs, timeZone, { inTab = false } = {}) {
  const why = lastCheckedMs !== null
    ? `The last brief was checked ${timeTag(lastCheckedMs, { timeZone, withDate: true })}, more than 30 minutes ago, so it is not repeated here as current.`
    : 'No current brief is available.';
  const next = inTab ? `${UNCONFIRMED_RELOAD} ${UNCONFIRMED_NEXT}` : UNCONFIRMED_NEXT;
  return [
    `<div class="flex flex-wrap items-center gap-x-3 gap-y-2">${badge('unconfirmed')}</div>`,
    `<h2 class="${HEADLINE}">${escapeHtml(UNCONFIRMED_HEADLINE)}</h2>`,
    `<p class="mt-2 max-w-prose text-sm leading-relaxed text-muted-foreground">${why} ${escapeHtml(next)}</p>`,
  ].join('');
}

// ── The substitutions ──

const metaTag = (attr, key) =>
  new RegExp(`(<meta\\s+${attr}="${key.replace(/[.*+?^${}()|[\]\\:]/g, '\\$&')}"\\s+content=")([^"]*)(")`);

/** [name, pattern with three groups (before, old value, after)]. Each must match the shell exactly once. */
const SLOTS = [
  ['title', /(<title>)([^<]*)(<\/title>)/],
  ['description', metaTag('name', 'description')],
  ['robots', metaTag('name', 'robots')],
  ['og:title', metaTag('property', 'og:title')],
  ['og:description', metaTag('property', 'og:description')],
  ['og:url', metaTag('property', 'og:url')],
  ['twitter:title', metaTag('name', 'twitter:title')],
  ['twitter:description', metaTag('name', 'twitter:description')],
  ['twitter:url', metaTag('name', 'twitter:url')],
  ['canonical', /(<link\s+rel="canonical"\s+href=")([^"]*)(")/],
  ['state', /(\bdata-dp-state=")([^"]*)(")/],
  ['checked-at', /(\bdata-dp-checked-at=")([^"]*)(")/],
  // The live block: its placeholder is plain text, so the slot is the element up to its first tag.
  ['live', /(<div\b[^>]*\bdata-dp-live\b[^>]*>)([^<]*)(<\/div>)/],
];

/**
 * The shell, as the /delays page for this brief at this moment.
 *
 * @param {string} shellHtml  the built dist/delays-shell.html
 * @param {any} body  the /api/brief body for the latest row (briefResponseBody), or null
 * @param {number} nowMs
 * @param {{timeZone?: string}} [options]  the clock times are printed on (DELAYS_PAGE_TIME_ZONE)
 * @returns {{ok: true, html: string, state: 'calm'|'watch'|'disrupted'|'stale'|'none', fresh: boolean}
 *   | {ok: false, missing: string[]}}
 */
export function renderDelaysPage(shellHtml, body, nowMs, { timeZone = DELAYS_PAGE_TIME_ZONE } = {}) {
  const shell = String(shellHtml || '');
  const missing = [];
  for (const [name, pattern] of SLOTS) {
    const count = (shell.match(new RegExp(pattern.source, 'g')) || []).length;
    if (count !== 1) missing.push(`${name}×${count}`);
  }
  if (missing.length) return { ok: false, missing };

  const page = delaysPageView(body, nowMs);
  const fresh = page.state !== 'stale' && page.state !== 'none';
  const liveHtml = fresh
    ? `${freshBlock(page.view, timeZone)}<template data-dp-stale>${unconfirmedBlock(page.view.checkedAtMs, timeZone, { inTab: true })}</template>`
    : unconfirmedBlock(page.lastCheckedMs, timeZone);

  /** @type {Record<string, string>} plain values: escaped on the way in. */
  const values = {
    title: DELAYS_META.title,
    description: DELAYS_META.description,
    robots: 'index, follow',
    'og:title': DELAYS_META.ogTitle,
    'og:description': DELAYS_META.ogDescription,
    'og:url': `${SITE_URL}${DELAYS_PATH}`,
    'twitter:title': DELAYS_META.ogTitle,
    'twitter:description': DELAYS_META.ogDescription,
    'twitter:url': `${SITE_URL}${DELAYS_PATH}`,
    canonical: `${SITE_URL}${DELAYS_PATH}`,
    state: page.state,
    'checked-at': fresh ? new Date(page.view.checkedAtMs).toISOString() : '',
  };

  let html = shell;
  for (const [name, pattern] of SLOTS) {
    // The live block is markup built above (every brief string in it already escaped); every other
    // slot takes an escaped plain value. A function replacer: a `$` in a value is never a pattern.
    const value = name === 'live' ? liveHtml : escapeHtml(values[name]);
    html = html.replace(pattern, (_, before, _old, after) => `${before}${value}${after}`);
  }
  return { ok: true, html, state: page.state, fresh };
}
