/**
 * A hub page's FAQ search data (the FAQPage JSON-LD) is exactly the FAQ the page shows.
 *
 * Until Dec 12 2026 each hub data file carried a visible FAQ inside `contentHtml` and a separate,
 * hand-written `faqSchema` for the JSON-LD. The two had drifted: the search data asked "What causes
 * the most delays at ORD for United?", which no page shows, and worded the terminal question and
 * every answer differently from the page. The JSON-LD is now read from the visible FAQ
 * (`hubFaqEntries`, src/lib/hub-content.js), so there is one source.
 *
 * The built-site check parses each page with a DOM, independently of `hubFaqEntries`.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { hubOrder, hubs } from '../src/data/hubs/index.js';
import { htmlText, hubFaqEntries } from '../src/lib/hub-content.js';

const squash = (s) => s.replace(/\s+/g, ' ').trim();

/** The visible FAQ: each <h3> under the section holding #faq, and the text of what follows it. */
function visibleFaq(document) {
  const heading = document.getElementById('faq');
  if (!heading) return [];
  const entries = [];
  for (const el of heading.parentElement.children) {
    if (el.tagName === 'H3') entries.push({ question: squash(el.textContent), answer: [] });
    else if (entries.length) entries.at(-1).answer.push(el.textContent);
  }
  return entries.map(({ question, answer }) => ({ question, answer: squash(answer.join(' ')) }));
}

/** The FAQPage JSON-LD's questions and answers. */
function faqSearchData(document) {
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    const nodes = [JSON.parse(script.textContent)].flat();
    const faq = nodes.find((n) => n['@type'] === 'FAQPage');
    if (faq) return faq.mainEntity.map((q) => ({ question: q.name, answer: q.acceptedAnswer.text }));
  }
  return null;
}

describe('htmlText', () => {
  it('leaves no tag behind when one tag is split around another', () => {
    const text = htmlText('<scr<script>ipt>alert(1)</scr</script>ipt>');
    expect(text).not.toContain('<script');
    expect(text).not.toMatch(/<\/?[a-z]/i);
  });

  it('a block tag leaves a space, an inline tag leaves nothing, and whitespace collapses', () => {
    expect(htmlText('<p>One <a href="/?a=1&b=2">link</a> and <strong>bold</strong>.</p><p>Two.</p>')).toBe('One link and bold. Two.');
    expect(htmlText('  <h3>\n Q? </h3>  ')).toBe('Q?');
  });

  it('decodes entities only after the tags are gone, so text written as &lt;b&gt; stays text', () => {
    expect(htmlText('Use &lt;b&gt; for bold &amp; &#39;quotes&#39;&nbsp;here')).toBe("Use <b> for bold & 'quotes' here");
    expect(htmlText('<p>a &lt; b</p>')).toBe('a < b');
  });

  it('reads nothing from a missing string', () => {
    expect(htmlText(undefined)).toBe('');
  });
});

describe('hubFaqEntries', () => {
  it('reads the questions and the text of their answers, and nothing outside the FAQ section', () => {
    const html =
      '<div class="section"><h3>Not the FAQ</h3><p>no</p></div>' +
      '<div class="section">\n  <h2 id="faq">Frequently Asked Questions</h2>\n\n' +
      '  <h3>Q &amp; A?</h3>\n  <p>One <a href="/?a=1&b=2">link</a> and <strong>bold</strong>.</p><p>Second&nbsp;paragraph.</p>\n\n' +
      '  <h3>Two?</h3>\n  <p>Yes.</p>\n</div>' +
      '<div class="section"><h3>After</h3><p>no</p></div>';
    expect(hubFaqEntries(html)).toEqual([
      { question: 'Q & A?', answer: 'One link and bold. Second paragraph.' },
      { question: 'Two?', answer: 'Yes.' },
    ]);
  });

  it('throws when there is no FAQ section, or a section with no questions', () => {
    expect(() => hubFaqEntries('<div class="section"><h3>Q?</h3><p>A.</p></div>')).toThrow(/faq/i);
    expect(() => hubFaqEntries('<div class="section"><h2 id="faq">FAQ</h2><p>Nothing.</p></div>')).toThrow(/faq/i);
    expect(() => hubFaqEntries(undefined)).toThrow(/faq/i);
  });

  it('ORD: the four questions the page shows, worded as the page words them', () => {
    expect(hubFaqEntries(hubs.ord.contentHtml).map((e) => e.question)).toEqual([
      'Is United Airlines delayed at ORD today?',
      "What terminal is United at O'Hare?",
      'How many United flights depart from ORD daily?',
      'Which United planes at ORD have Starlink WiFi?',
    ]);
  });

  it.each(hubOrder)('%s: agrees with a DOM reading of the same HTML, and no hub keeps a second FAQ copy', (key) => {
    const { document } = new JSDOM(hubs[key].contentHtml).window;
    expect(hubFaqEntries(hubs[key].contentHtml)).toEqual(visibleFaq(document));
    expect(hubs[key].faqSchema).toBeUndefined();
  });
});

// NRT and GUM sent the "delayed today?" reader to "the Delays & Weather tab" for "METAR conditions,
// and FAA advisories": the tab has another name and the FAA issues no advisories for Narita. Both
// pages carry the same departures board as the US hubs (src/components/site/HubBoard.astro, right
// under the page header): next departures with their delays, today's on-time share and
// cancellations, and a "Data as of" time.
describe('NRT and GUM: "Is United Airlines delayed today?" describes the board the page has', () => {
  it.each([
    ['nrt', 'NRT', 'Tokyo Narita International Airport'],
    ['gum', 'GUM', 'Guam International Airport'],
  ])('%s', (key, iata, airport) => {
    const entry = hubFaqEntries(hubs[key].contentHtml).find((e) => e.question === `Is United Airlines delayed at ${iata} today?`);
    expect(entry?.answer).toBe(
      `Check The Blue Board for real-time United delay status at ${airport}. The departures board near the top of this page lists the next United departures with their delays, plus today's on-time share and cancellations, and says what time its data is from.`,
    );
    expect(hubs[key].contentHtml).not.toMatch(/Delays (?:&|&amp;) Weather tab|METAR conditions|FAA advisories/);
  });
});

const DIST = resolve(__dirname, '..', 'dist');
const hasDist = existsSync(join(DIST, 'index.html'));
if (!hasDist && process.env.CI) {
  throw new Error('dist/ is missing in CI — run `bun run build` before `bun run test` (see test.yml)');
}
if (!hasDist) console.warn('[hub-faq] dist/ not built — skipping. Run `bun run build` first.');

describe.skipIf(!hasDist)('hub pages in the built site: FAQ search data = the FAQ the page shows', () => {
  it.each(hubOrder)('%s', (key) => {
    const { document } = new JSDOM(readFileSync(join(DIST, `hubs/${key}.html`), 'utf8')).window;
    const shown = visibleFaq(document);
    expect(shown.length, 'visible FAQ entries').toBeGreaterThanOrEqual(4);
    expect(faqSearchData(document)).toEqual(shown);
  });
});
