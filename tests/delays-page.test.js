// /delays: the pure renderer (src/lib/delays-page.js) that turns the built shell plus the /api/brief
// body into the served page. What this file proves:
//   - the head is the indexable /delays head (title, description, canonical, robots, Open Graph);
//   - a fresh calm brief, and ONLY a fresh calm brief, carries the reassuring line;
//   - watch and disrupted print the brief's own headline, items, traveler note and cited facts;
//   - a stale brief (the api/brief.ts rule) or a missing one says the page cannot confirm United's
//     status, gives the last known time when there is one, and never repeats the old brief;
//   - every string from the brief is escaped, every href comes from chipTarget(), and nothing the
//     brief can say adds a <script> or an on*= attribute;
//   - a shell that stopped matching is reported, not half-served.
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const supabaseMocks = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn(async () => null) }));
vi.mock('../api/_schedule-snapshots.js', () => supabaseMocks);

import { BRIEF_STALE_AFTER_MS, briefResponseBody } from '../api/brief.js';
import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { buildTemplateBrief } from '../src/lib/brief-template.js';
import { BRIEF_STALE_AFTER_MS as VIEW_STALE_AFTER_MS } from '../src/lib/brief-view.js';
import { briefIsStaleAt, formatDelaysClock } from '../src/lib/delays-clock.js';
import {
  CALM_LINE,
  DELAYS_META,
  UNCONFIRMED_HEADLINE,
  UNCONFIRMED_RELOAD,
  delaysPageView,
  renderDelaysPage,
} from '../src/lib/delays-page.js';
import { DESCRIPTION_MAX, SHARE_TITLE_MAX, TITLE_TARGET } from '../src/lib/page-seo.js';

const TZ = 'America/New_York';

function fixture(name) {
  const fx = JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
  const nowMs = Date.parse(fx.nowIso);
  return { nowMs, facts: buildBriefFacts(fx.sources, { nowMs }).facts };
}

/** A stored ops_briefs row written from a fixture's facts, `written`/`checked` minutes before now. */
function rowFrom(name, { written = 20, checked = 5, headline, source = 'model' } = {}) {
  const { nowMs, facts } = fixture(name);
  const t = buildTemplateBrief(facts);
  const row = {
    id: 7,
    generated_at: new Date(nowMs - written * 60_000).toISOString(),
    checked_at: new Date(nowMs - checked * 60_000).toISOString(),
    source, template_reason: null, tone: t.tone, headline: headline ?? t.headline,
    items: t.items, traveler_note: t.traveler_note, headline_fact_ids: t.headline_fact_ids ?? [], facts,
    facts_hash: 'a'.repeat(64), verifier: { itemsIn: t.items.length },
  };
  return { row, nowMs };
}

/** The page for a row (or none), exactly as api/delays-page.ts builds it. */
function page(row, nowMs, shell = SHELL) {
  return renderDelaysPage(shell, briefResponseBody(row, nowMs), nowMs, { timeZone: TZ });
}

/** A shell shaped like the built one: Seo.astro's tag order, the root and the live slot. */
const SHELL = `<!doctype html><html lang="en"><head><title>United Airlines Delays Today: Live Status | The Blue Board</title>
<meta name="description" content="x"><meta name="robots" content="noindex, nofollow">
<meta property="og:title" content="x"><meta property="og:description" content="x"><meta property="og:url" content="https://theblueboard.co/delays">
<meta property="og:image" content="https://theblueboard.co/og-image.png"><meta property="og:image:alt" content="x">
<meta name="twitter:title" content="x"><meta name="twitter:description" content="x"><meta name="twitter:image" content="x"><meta name="twitter:url" content="x">
<link rel="canonical" href="https://theblueboard.co/delays"><script type="module" src="/_astro/page.js"></script></head>
<body><main id="main"><h1>United Airlines delays today</h1>
<section aria-label="United right now" class="card" data-dp-root data-dp-state="static" data-dp-checked-at=""><div class="live" data-dp-live>The latest United operations brief appears here.</div>
<p><a href="/?waitlist=1">Email me when United has a major disruption</a></p></section></main></body></html>`;

const tag = (html, re) => (html.match(re) || [])[1];
/** The live slot's markup. */
const live = (html) => tag(html, /<div class="live" data-dp-live>([\s\S]*?)<\/div>\n<p><a href="\/\?waitlist=1">/) ?? '';
/** The live slot minus the client's stale template: what a reader sees on arrival. */
const shown = (html) => live(html).replace(/<template data-dp-stale>[\s\S]*?<\/template>/, '');
/** Visible words (tags dropped) — for wording checks only, never as a sanitiser. */
const words = (html) => html.split(/<[^>]*>/).join(' ').replace(/\s+/g, ' ');

describe('the /delays head', () => {
  it('leads with the search phrase and fits the SERP limits', () => {
    expect(DELAYS_META.title.startsWith('United Airlines Delays Today')).toBe(true);
    expect(DELAYS_META.title.length).toBeLessThanOrEqual(TITLE_TARGET);
    expect(DELAYS_META.description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(DELAYS_META.ogTitle.length).toBeLessThanOrEqual(SHARE_TITLE_MAX);
    expect(DELAYS_META.ogDescription.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });

  it('never carries a status: a snippet or a link preview outlives the 30-minute rule', () => {
    for (const text of Object.values(DELAYS_META)) {
      expect(text).not.toMatch(/\b(normal|calm|smooth|on time|no delays|disrupted|ground stop is)\b/i);
    }
  });

  it('turns the noindex shell into the indexable /delays page, whatever the brief says', () => {
    const { row, nowMs } = rowFrom('calm-afternoon');
    for (const out of [page(row, nowMs), page(null, nowMs)]) {
      expect(out.ok).toBe(true);
      const html = out.html;
      expect(tag(html, /<title>([^<]*)<\/title>/)).toBe(DELAYS_META.title);
      expect(tag(html, /<meta name="description" content="([^"]*)"/)).toBe(DELAYS_META.description);
      expect(tag(html, /<meta name="robots" content="([^"]*)"/)).toBe('index, follow');
      expect(tag(html, /<link rel="canonical" href="([^"]*)"/)).toBe('https://theblueboard.co/delays');
      expect(tag(html, /<meta property="og:url" content="([^"]*)"/)).toBe('https://theblueboard.co/delays');
      expect(tag(html, /<meta name="twitter:url" content="([^"]*)"/)).toBe('https://theblueboard.co/delays');
      expect(tag(html, /<meta property="og:title" content="([^"]*)"/)).toBe(DELAYS_META.ogTitle);
      expect(tag(html, /<meta name="twitter:title" content="([^"]*)"/)).toBe(DELAYS_META.ogTitle);
      expect(tag(html, /<meta property="og:description" content="([^"]*)"/)).toBe(DELAYS_META.ogDescription);
    }
  });

  it('changes only head values, the root\'s two attributes and the live slot', () => {
    const { row, nowMs } = rowFrom('hub-ground-stop');
    const out = page(row, nowMs);
    const strip = (html) => html
      .replace(/content="[^"]*"|href="[^"]*"|<title>[^<]*<\/title>|data-dp-state="[^"]*"|data-dp-checked-at="[^"]*"/g, '')
      .replace(/(data-dp-live>)[\s\S]*?(<\/div>\n<p><a)/, '$1$2');
    expect(strip(out.html)).toBe(strip(SHELL));
  });
});

describe('a fresh brief', () => {
  it('calm: the tone, the reassuring line, the brief\'s headline and items, and when it was written and checked', () => {
    const { row, nowMs } = rowFrom('calm-afternoon', { written: 20, checked: 5 });
    const out = page(row, nowMs);
    expect(out.state).toBe('calm');
    expect(out.fresh).toBe(true);
    const html = shown(out.html);
    expect(html).toContain('>Calm</span>');
    expect(html).toContain(CALM_LINE);
    expect(tag(html, /<h2[^>]*>([^<]*)<\/h2>/)).toBe('United is running smoothly right now.');
    for (const item of row.items) expect(html).toContain(item.text.replace(/'/g, '&#39;'));
    // calm-afternoon is 2026-11-10 21:40Z: written 21:20Z, checked 21:35Z, printed on the page's clock.
    expect(html).toContain('<time datetime="2026-11-10T21:20:00.000Z" data-dp-clock="time" class="whitespace-nowrap">4:20 PM EST</time>');
    expect(html).toContain('<time datetime="2026-11-10T21:35:00.000Z" data-dp-clock="time" class="whitespace-nowrap">4:35 PM EST</time>');
    expect(words(html)).toContain('Written 4:20 PM EST · last checked 4:35 PM EST');
    expect(tag(out.html, /data-dp-state="([^"]*)"/)).toBe('calm');
    expect(tag(out.html, /data-dp-checked-at="([^"]*)"/)).toBe('2026-11-10T21:35:00.000Z');
  });

  it('cites each sentence\'s facts as short source lines, linked where the dashboard shows them', () => {
    const { row, nowMs } = rowFrom('hub-ground-stop');
    const html = shown(page(row, nowMs).html);
    // faa.active.EWR.gs → that hub's Weather card; otp.EWR → its Schedule board (src/lib/brief-chips.js).
    expect(html).toMatch(/<a href="\/\?tab=weather&amp;hub=EWR" title="[^"]*"[^>]*>FAA ground stop · EWR<\/a>/);
    expect(html).toMatch(/<a href="\/\?tab=schedule&amp;hub=EWR" title="[^"]*"[^>]*>EWR 58%<\/a>/);
    // A program at an airport without a card is a plain-text source, not a link.
    expect(html).toMatch(/<span title="[^"]*"[^>]*>FAA delay program · LGA<\/span>/);
    // Every link on the block goes to a dashboard address chipTarget() writes, never to the row.
    for (const [, href] of html.matchAll(/<a href="([^"]*)"/g)) expect(href).toMatch(/^\/(\?tab=[a-z]+(&amp;(hub|section)=[A-Za-z]+)?|#[a-z]+)$/);
  });

  it('watch: the brief\'s own words, its traveler note, and no reassuring line', () => {
    const { row, nowMs } = rowFrom('watch-two-hub-gdp');
    const out = page(row, nowMs);
    expect(out.state).toBe('watch');
    const html = shown(out.html);
    expect(html).toContain('>Watch</span>');
    expect(html).not.toContain(CALM_LINE);
    expect(tag(html, /<h2[^>]*>([^<]*)<\/h2>/)).toBe(row.headline);
    expect(html).toContain(row.traveler_note.text.replace(/'/g, '&#39;'));
  });

  it('disrupted: the brief\'s own words, its traveler note, and no reassuring line', () => {
    const { row, nowMs } = rowFrom('hub-ground-stop');
    const out = page(row, nowMs);
    expect(out.state).toBe('disrupted');
    const html = shown(out.html);
    expect(html).toContain('>Disrupted</span>');
    expect(html).not.toContain(CALM_LINE);
    expect(tag(html, /<h2[^>]*>([^<]*)<\/h2>/)).toBe('A ground stop is holding flights into Newark.');
    expect(html).toContain(row.traveler_note.text.replace(/'/g, '&#39;'));
  });

  it('says what wrote it: the model\'s fact count, or that a template brief has no AI text', () => {
    const { row, nowMs } = rowFrom('calm-afternoon');
    expect(words(shown(page(row, nowMs).html))).toContain(`Written from ${row.facts.length} live facts and checked against them.`);
    expect(words(shown(page({ ...row, source: 'template' }, nowMs).html))).toContain('listed straight from the data, with no AI text');
  });

  it('carries the cannot-confirm block in a <template> for the page script, never as page text', () => {
    const { row, nowMs } = rowFrom('calm-afternoon');
    const html = live(page(row, nowMs).html);
    const tpl = tag(html, /<template data-dp-stale>([\s\S]*?)<\/template>/);
    expect(tpl).toContain(UNCONFIRMED_HEADLINE.replace(/'/g, '&#39;'));
    expect(tpl).toContain('<time datetime="2026-11-10T21:35:00.000Z" data-dp-clock="date" class="whitespace-nowrap">Nov 10, 4:35 PM EST</time>');
    expect(tpl).not.toContain(CALM_LINE);
    expect(tpl).not.toContain('running smoothly');
    // A tab that outlived its brief may be one reload from a newer one; a page served stale is not.
    expect(tpl).toContain(UNCONFIRMED_RELOAD);
  });
});

describe('no current brief: the page cannot confirm United\'s status', () => {
  it('uses the same 30-minute rule as /api/brief and the dashboard', () => {
    expect(VIEW_STALE_AFTER_MS).toBe(BRIEF_STALE_AFTER_MS);
    const at29 = rowFrom('calm-afternoon', { written: 40, checked: 29 });
    const at31 = rowFrom('calm-afternoon', { written: 40, checked: 31 });
    expect(page(at29.row, at29.nowMs).state).toBe('calm');
    expect(page(at31.row, at31.nowMs).state).toBe('stale');
  });

  it('stale: says so, gives the last known time with its date, and never repeats the old brief', () => {
    const { row, nowMs } = rowFrom('calm-afternoon', { written: 300, checked: 95, headline: 'United is running normally at every hub.' });
    const out = page(row, nowMs);
    expect(out.state).toBe('stale');
    expect(out.fresh).toBe(false);
    const html = live(out.html);
    expect(html).toContain('>Unconfirmed</span>');
    expect(tag(html, /<h2[^>]*>([^<]*)<\/h2>/)).toBe(UNCONFIRMED_HEADLINE.replace(/'/g, '&#39;'));
    // 21:40Z − 95 min = 20:05Z = 3:05 PM EST.
    expect(html).toContain('<time datetime="2026-11-10T20:05:00.000Z" data-dp-clock="date" class="whitespace-nowrap">Nov 10, 3:05 PM EST</time>');
    expect(html).not.toContain(CALM_LINE);
    expect(html).not.toMatch(/normal/i);
    expect(html).not.toContain('>Calm<');
    for (const item of row.items) expect(html).not.toContain(item.text.slice(0, 30));
    expect(html).not.toContain('<template');
    expect(html).not.toContain(UNCONFIRMED_RELOAD);
    expect(tag(out.html, /data-dp-state="([^"]*)"/)).toBe('stale');
    expect(tag(out.html, /data-dp-checked-at="([^"]*)"/)).toBe('');
  });

  it('a stale disrupted brief is not repeated either', () => {
    const { row, nowMs } = rowFrom('hub-ground-stop', { checked: 45 });
    const html = live(page(row, nowMs).html);
    expect(html).not.toContain('ground stop');
    expect(html).not.toContain('>Disrupted<');
    expect(html).toContain(UNCONFIRMED_HEADLINE.replace(/'/g, '&#39;'));
  });

  it('missing: no brief yet, a failed read, or no body at all', () => {
    const nowMs = Date.parse('2026-11-10T21:40:00Z');
    for (const body of [briefResponseBody(null, nowMs), briefResponseBody(null, nowMs, 'The brief is unavailable right now.'), null, undefined]) {
      const out = renderDelaysPage(SHELL, body, nowMs, { timeZone: TZ });
      expect(out.ok).toBe(true);
      expect(out.state).toBe('none');
      expect(out.fresh).toBe(false);
      const html = live(out.html);
      expect(html).toContain(UNCONFIRMED_HEADLINE.replace(/'/g, '&#39;'));
      expect(words(html)).toContain('No current brief is available');
      expect(html).not.toMatch(/normal/i);
      expect(html).not.toContain(CALM_LINE);
      expect(html).not.toContain('<time');
    }
  });

  it('a malformed body is "cannot confirm", never a throw', () => {
    const nowMs = Date.parse('2026-11-10T21:40:00Z');
    const { row } = rowFrom('calm-afternoon');
    const good = briefResponseBody(row, nowMs);
    const bodies = [
      { ...good, brief: { ...good.brief, tone: 'panic' } },
      { ...good, brief: { ...good.brief, items: 'not a list' } },
      { ...good, brief: { ...good.brief, items: [] } },
      { ...good, brief: { ...good.brief, headline: '' } },
      { ...good, generatedAt: 'yesterday', checkedAt: null },
      { ...good, brief: 'calm' },
      'calm',
      42,
    ];
    for (const body of bodies) {
      const out = renderDelaysPage(SHELL, body, nowMs, { timeZone: TZ });
      expect(out.ok).toBe(true);
      expect(['none', 'stale']).toContain(out.state);
      expect(live(out.html)).not.toContain(CALM_LINE);
    }
    // Junk facts and junk citations still render the sentence, with only the usable sources.
    const junk = { ...good, facts: [null, 7, { id: 5 }, ...good.facts], brief: { ...good.brief, items: [{ text: 'Still printed.', fact_ids: ['nope', null, 3] }] } };
    const out = renderDelaysPage(SHELL, junk, nowMs, { timeZone: TZ });
    expect(out.state).toBe('calm');
    expect(live(out.html)).toContain('Still printed.');
  });
});

describe('hostile brief text', () => {
  const EVIL = `<script>alert("x")</script><img src=x onerror='alert(1)'> & "quoted" $& $1`;

  function hostileRow() {
    const { row, nowMs } = rowFrom('hub-ground-stop');
    const facts = row.facts.map((f) => ({ ...f, statement: EVIL, hub: f.hub ? `${f.hub}"><script>` : f.hub }));
    facts.push({ id: `x.${EVIL}`, kind: EVIL, statement: EVIL, values: [EVIL, '99%'], at: EVIL, link: { tab: EVIL, hub: EVIL, section: EVIL } });
    return {
      nowMs,
      row: {
        ...row,
        headline: EVIL,
        items: [...row.items.map((i) => ({ ...i, text: EVIL })), { text: EVIL, fact_ids: [`x.${EVIL}`] }],
        traveler_note: { text: EVIL, fact_ids: row.traveler_note.fact_ids },
        facts,
      },
    };
  }

  it('escapes every field and adds no script, handler or tag of its own', () => {
    const { row, nowMs } = hostileRow();
    const out = page(row, nowMs);
    expect(out.ok).toBe(true);
    expect(out.state).toBe('disrupted');
    const html = out.html;
    // Read the way a browser reads it: the only script is the shell's, no element is an <img>, and
    // no element anywhere (the <template>'s content included) carries an on* handler.
    const dom = new JSDOM(html);
    try {
      const doc = dom.window.document;
      const all = [...doc.querySelectorAll('*'), ...[...doc.querySelectorAll('template')].flatMap((t) => [...t.content.querySelectorAll('*')])];
      expect(doc.querySelectorAll('script')).toHaveLength(1);
      expect(all.filter((el) => el.tagName === 'IMG' || el.tagName === 'SCRIPT').length).toBe(1);
      expect(all.flatMap((el) => [...el.attributes].map((a) => a.name)).filter((n) => /^on/i.test(n))).toEqual([]);
    } finally {
      dom.window.close();
    }
    expect(html.match(/<script\b/gi)).toHaveLength(SHELL.match(/<script\b/gi).length);
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&lt;img src=x onerror=&#39;alert(1)&#39;&gt; &amp; &quot;quoted&quot; $&amp; $1');
    // `$&` and `$1` arrive as text, never as a replacement pattern.
    expect(html).not.toContain('data-dp-live>The latest');
    // The hostile fact's own link is never followed: its chip is text.
    for (const [, href] of html.matchAll(/<a href="([^"]*)"/g)) expect(href).not.toMatch(/script|&quot;|javascript:/i);
  });

  it('a hostile timestamp is no time at all', () => {
    const { row, nowMs } = rowFrom('calm-afternoon');
    const body = { ...briefResponseBody(row, nowMs), checkedAt: '"><script>', generatedAt: '"><script>' };
    const out = renderDelaysPage(SHELL, body, nowMs, { timeZone: TZ });
    expect(out.state).toBe('none');
    expect(out.html).not.toContain('"><script>');
  });
});

describe('a shell that stopped matching', () => {
  it('reports every missing or doubled slot instead of half-serving', () => {
    const { row, nowMs } = rowFrom('calm-afternoon');
    const body = briefResponseBody(row, nowMs);
    expect(renderDelaysPage(SHELL.replace(' data-dp-live', ''), body, nowMs)).toEqual({ ok: false, missing: ['live×0'] });
    expect(renderDelaysPage(SHELL.replace('<link rel="canonical"', '<link data-x rel="canonical"'), body, nowMs)).toEqual({ ok: false, missing: ['canonical×0'] });
    const doubled = SHELL.replace('</main>', '<div data-dp-live>again</div></main>');
    expect(renderDelaysPage(doubled, body, nowMs)).toEqual({ ok: false, missing: ['live×2'] });
    expect(renderDelaysPage('', body, nowMs).ok).toBe(false);
  });
});

describe('delaysPageView', () => {
  it('names the state and keeps the last known time only for a stale brief', () => {
    const { row, nowMs } = rowFrom('calm-afternoon', { checked: 31 });
    expect(delaysPageView(briefResponseBody(row, nowMs), nowMs)).toEqual({ state: 'stale', lastCheckedMs: nowMs - 31 * 60_000 });
    expect(delaysPageView(null, nowMs)).toEqual({ state: 'none', lastCheckedMs: null });
  });
});

describe('the page script\'s clock helpers (src/lib/delays-clock.js)', () => {
  it('formats on a named clock, with the date when asked', () => {
    const at = Date.parse('2026-07-14T22:20:00Z');
    expect(formatDelaysClock(at, { timeZone: TZ })).toBe('6:20 PM EDT');
    expect(formatDelaysClock(at, { timeZone: 'America/Los_Angeles', withDate: true })).toBe('Jul 14, 3:20 PM PDT');
    expect(formatDelaysClock(Number.NaN, { timeZone: TZ })).toBe('');
  });

  it('judges staleness on the reader\'s clock by the same 30 minutes', () => {
    const checked = Date.parse('2026-11-10T21:00:00Z');
    expect(briefIsStaleAt(checked, checked + BRIEF_STALE_AFTER_MS)).toBe(false);
    expect(briefIsStaleAt(checked, checked + BRIEF_STALE_AFTER_MS + 1)).toBe(true);
    expect(briefIsStaleAt(Number.NaN, checked)).toBe(false);
  });
});
