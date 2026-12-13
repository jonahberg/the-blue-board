/**
 * One simple ask everywhere (Dec 12 2026): one sentence and one button, the same in every placement
 * and every state. This is the one test that pins the words themselves; every other test imports
 * them from src/lib/cover-a-day.js, so changing a word is one line there and one here.
 *
 *   - the sentence, everywhere an ask speaks: ASK_LINE;
 *   - a button that goes to the fixed $17 link says "Donate $17", in every state; one that goes to
 *     the any-amount link, and every control that opens the amounts, says "Donate"; the amounts are
 *     their plain sums, then "Other amount";
 *   - no ask says "cover" or "covered", "today", "tomorrow", a month, a supporter's name,
 *     "consider", "we" as the speaker, or promises a name on a wall; the one other sentence an ask
 *     may carry is the visitor's own count of flights in the strip ("You've looked up 12 flights here
 *     this month."), which is about the visitor, not the day;
 *   - the record is not an ask and keeps its words: About's calendar and the lines under it, the
 *     Supporters Wall's caption, /thanks.
 *
 * Three ways of checking: every string the library can produce, the source around every element
 * that carries `data-support`, and the built pages in dist/ (skipped without a build, required in CI).
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import * as words from '../src/lib/cover-a-day.js';
import { SUPPORTERS } from '../src/data/supporters.js';
import { SUPPORT_AMOUNTS, supportAmountUrl, supportUrl } from '../src/lib/support-link.js';
import { personalCountLine } from '../src/lib/usage-count.js';

const {
  ASK_LINE,
  DAILY_COST_USD,
  DONATE_DAY_LABEL,
  DONATE_LABEL,
  OTHER_AMOUNT_LABEL,
  UNCONFIGURED_STATUS,
  aboutLadder,
  coverButtonLabel,
  flightPageSupportCopy,
  parseSupportStatus,
  supportCardCopy,
  supportLadder,
  supportSheetCopy,
  supportStatusFromRows,
  supportStripCopy,
} = words;

// ── The words, pinned here and nowhere else ──

describe('the words', () => {
  it('are one constant each', () => {
    expect(words.ASK_LINE).toBe('No ads, no paywall, just me. Please donate.');
    expect(words.DONATE_DAY_LABEL).toBe('Donate $17');
    expect(words.DONATE_LABEL).toBe('Donate');
    expect(words.SUPPORT_SHEET_TITLE).toBe('Donate');
    expect(words.OTHER_AMOUNT_LABEL).toBe('Other amount');
    expect(words.DONATE_MONTHLY_LABEL).toBe('Donate every month');
    expect(SUPPORT_AMOUNTS.map(words.amountLabel)).toEqual(['$5', '$10', '$17', '$100']);
  });

  it('build the day button\'s price from the daily cost, and keep the lines the brief keeps around the sentence', () => {
    expect(DONATE_DAY_LABEL).toBe(`${DONATE_LABEL} $${DAILY_COST_USD}`);
    expect(ASK_LINE).toHaveLength(43);
    expect(words.LANDED_TOAST_LINE).toBe(`Glad you landed ✈️ ${ASK_LINE}`);
    expect(words.ABOUT_INTRO_LINE).toBe(`${ASK_LINE} It costs about $500 a month to run, about $17 a day.`);
    // /about keeps what the money pays for: the sentence, then the full cost sentence, as /thanks
    // says it (a fact about costs, the same in every state; not a second ask).
    expect(words.ABOUT_PAGE_LINE).toBe(
      `${ASK_LINE} It costs about $500 a month to run, about $17 a day: the live flight and schedule data, the servers, and the AI delay explanations.`,
    );
    expect(words.THANKS_COST_LINE).toBe(
      "You just helped keep The Blue Board free, with no ads. It costs about $500 a month to run, about $17 a day: the live flight and schedule data, the servers, and the AI delay explanations. I'm one person, and this is how it gets paid for.",
    );
  });
});

// ── Every string the library can produce ──

/** Every exported string, by what it is. An export in neither list fails the test below. */
const ASK_CONSTANTS = [
  'ASK_LINE',
  'DONATE_DAY_LABEL',
  'DONATE_LABEL',
  'SUPPORT_SHEET_TITLE',
  'DONATE_MONTHLY_LABEL',
  'OTHER_AMOUNT_LABEL',
  'SUPPORT_SHEET_ABOUT_LABEL',
  'ABOUT_INTRO_LINE',
  'ABOUT_PAGE_LINE',
  'LANDED_TOAST_LINE',
];
const RECORD_CONSTANTS = [
  'COVER_RULE_LINE',
  'CENTRAL_TIME_LINE',
  'TODAY_OPEN_LINE',
  'NAME_LINE',
  'WALL_CAPTION_LINE',
  'THANKS_COST_LINE',
  'THANKS_COUNT_LINE',
  'THANKS_WHERE_LINE',
];
/** Not words a visitor reads. */
const OTHER_CONSTANTS = ['COVER_TIME_ZONE', 'COUNTED_CURRENCY'];

const MONTHS = 'January|February|March|April|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';
/** What no ask may say. ("May" is left out: it is also an ordinary word.) */
const NOT_IN_AN_ASK = new RegExp(
  `\\bcover(?:s|ed|ing)?\\b|\\btoday\\b|\\btomorrow\\b|\\b(?:${MONTHS})\\b|\\bconsider\\b|chip in|coffee|server costs?|support the project|Supporters Wall|on the wall|your name`,
  'i',
);
/** First person plural, which nobody on this site speaks. */
const WE = /\b(?:we|we're|we've|our|ours|us)\b/i;
const NAMES = ['Dana R.', ...SUPPORTERS];
/** The labels a payment button or link may carry. */
const BUTTONS = new Set([DONATE_DAY_LABEL, DONATE_LABEL, OTHER_AMOUNT_LABEL, words.DONATE_MONTHLY_LABEL, ...SUPPORT_AMOUNTS.map(words.amountLabel)]);

let id = 1;
const NOW = Date.parse('2026-11-10T18:00:00Z');
const at = (day) => `2026-11-${String(day).padStart(2, '0')}T15:00:00Z`;
const pay = (dollars, paidAt) => ({ id: id++, amount_cents: dollars * 100, currency: 'usd', paid_at: paidAt, refunded: false, amount_refunded_cents: 0, display_name: 'Dana R.', hidden: false });
const status = (rows) => parseSupportStatus(supportStatusFromRows(rows, NOW), NOW);
const STATES = {
  unknown: UNCONFIGURED_STATUS,
  'today open': status([]),
  'covered, tomorrow open': status([pay(17, at(10))]),
  'covered, a later day open': status([pay(17 * 5, at(10))]),
  'nothing open within a year': status([pay(17 * 400, at(10))]),
  'month full': status([pay(17 * 30, at(1))]),
};

/** [where, value, kind]: every ask string the library makes, in every state. */
function askStrings() {
  const out = ASK_CONSTANTS.map((name) => [name, words[name], 'line']);
  const card = supportCardCopy({ checkedAgainst: 'Fleet data is cross-checked against the FAA registry.' });
  out.push(['card.heading', card.heading, 'line'], ['card.intro', card.intro, 'line'], ['card.button', card.button, 'button']);
  for (const step of supportLadder('fleet-end', { other: 'fleet-end' }).amounts) out.push([`ladder ${step.amount}`, step.text, 'button']);
  for (const step of aboutLadder().amounts) out.push([`about ladder ${step.amount}`, step.text, 'button']);
  out.push(['coverButtonLabel', coverButtonLabel(), 'button']);
  const flight = flightPageSupportCopy();
  out.push(['flight.text', flight.text, 'line'], ['flight.link', flight.link, 'button']);
  const strip = supportStripCopy();
  out.push(['strip.text', strip.text, 'line'], ['strip.button', strip.button, 'button']);
  for (const [state, s] of Object.entries(STATES)) {
    for (const placement of ['mobile-header', 'mobile-more', 'desktop-header']) {
      const sheet = supportSheetCopy(s, placement);
      out.push([`sheet.core(${state})`, sheet.core, 'line']);
      if (sheet.about) out.push([`sheet.about(${state})`, sheet.about, 'line']);
      for (const step of sheet.ladder.amounts) out.push([`sheet ${step.amount}(${state})`, step.text, 'button']);
      out.push([`sheet other(${state})`, sheet.ladder.other.text, 'button']);
    }
  }
  return out;
}

describe('the strings the library makes', () => {
  it('sorts every exported string into the ask, the record or neither', () => {
    const exported = Object.entries(words).filter(([, v]) => typeof v === 'string').map(([k]) => k).sort();
    expect(exported).toEqual([...ASK_CONSTANTS, ...RECORD_CONSTANTS, ...OTHER_CONSTANTS].sort());
  });

  it('say none of what an ask may not say, in any state', () => {
    for (const [where, value] of askStrings()) {
      expect(value, where).not.toMatch(NOT_IN_AN_ASK);
      expect(value.replace(/\bUS\b/g, ''), where).not.toMatch(WE);
      for (const name of NAMES) expect(value, where).not.toContain(name);
    }
  });

  it('make every button one of the allowed labels, and every sentence the one sentence', () => {
    for (const [where, value, kind] of askStrings()) {
      if (kind === 'button') expect(BUTTONS.has(value), `${where}: ${value}`).toBe(true);
    }
    expect(supportStripCopy().text).toBe(ASK_LINE);
    expect(flightPageSupportCopy().text).toBe(ASK_LINE);
    for (const s of Object.values(STATES)) expect(supportSheetCopy(s, 'mobile-header').core).toBe(ASK_LINE);
    expect(supportCardCopy({ checkedAgainst: 'Checked.' }).intro).toBe(`Checked. ${ASK_LINE}`);
    expect(supportCardCopy({}).intro).toBe(ASK_LINE);
  });

  it("let the strip lead with the visitor's own count, and nothing else", () => {
    expect(supportStripCopy({ flightsThisMonth: 12 }).lead).toBe(personalCountLine(12));
    expect(supportStripCopy({ flightsThisMonth: 12 }).lead).toBe("You've looked up 12 flights here this month.");
    expect(supportStripCopy({ flightsThisMonth: 0 }).lead).toBeNull();
  });

  it('keep the record in its own words: it says which days are covered and by whom', () => {
    for (const name of RECORD_CONSTANTS) expect(words[name], name).toMatch(/\S/);
    expect(words.monthLine(STATES['month full'])).toBe('Every day in November is covered. Thank you.');
    expect(words.todayLine(STATES['covered, tomorrow open'])).toBe('Today is covered by Dana R.');
  });
});

describe('the README', () => {
  // Markdown cannot import the lib, so its copy of the words is pinned to the lib's.
  const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8');

  it('carries the sentence, and "Donate" on both of its links', () => {
    expect(readme).toContain(ASK_LINE);
    expect(readme.match(/\[(?:→ )?Donate\]\(https:\/\/buy\.stripe\.com\//g)).toHaveLength(2);
    expect(readme).not.toMatch(/Help cover a day/);
  });

  it('asks in the same words as the site', () => {
    const section = readme.slice(readme.indexOf('## Donate'), readme.indexOf('## 💡'));
    expect(section.length).toBeGreaterThan(50);
    expect(section.replace(/\(https:[^)]+\)/g, '')).not.toMatch(NOT_IN_AN_ASK);
  });
});

// ── The source around every element that carries data-support ──

const ROOT = process.cwd();
const DIRS = ['src/app', 'src/components', 'src/pages', 'src/layouts'];

function sourceFiles(dir) {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(ROOT, path)).isDirectory()) return sourceFiles(path);
    return /\.(astro|tsx|ts)$/.test(name) ? [path] : [];
  });
}

/** The source with comments blanked (line count kept), so a doc comment is never "copy". */
function stripComments(src) {
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  return src
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, blank)
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, (m, lead) => lead + blank(m.slice(lead.length)));
}

/** What a visitor reads or hears in a stretch of markup: text between tags, string children, titles and labels. */
function visibleText(chunk) {
  const out = [];
  for (const m of chunk.matchAll(/>([^<>{}]+)</g)) out.push(m[1]);
  for (const m of chunk.matchAll(/\{\s*(['"`])([^'"`]*)\1\s*\}/g)) out.push(m[2]);
  for (const m of chunk.matchAll(/\b(?:title|aria-label)=(?:"([^"]*)"|\{`([^`]*)`\})/g)) out.push(m[1] ?? m[2]);
  return out.map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => /[a-z]/i.test(t));
}

const donationContexts = DIRS.flatMap(sourceFiles).flatMap((path) => {
  const lines = stripComments(readFileSync(join(ROOT, path), 'utf8')).split('\n');
  const out = [];
  lines.forEach((line, i) => {
    // A link that asks: `data-support=…`, or the dialogs' `<Ext … support="…">`.
    if (!/\bdata-support=|<Ext\b[^>]*\bsupport=/.test(line)) return;
    const chunk = lines.slice(Math.max(0, i - 8), i + 9).join('\n');
    out.push({ where: `${path}:${i + 1}`, text: visibleText(chunk) });
  });
  return out;
});

describe('the source around every element that carries data-support', () => {
  it('finds the donation links on the dashboard, the content pages and the flight page', () => {
    const files = new Set(donationContexts.map((c) => c.where.split(':')[0]));
    for (const file of [
      'src/app/features/SupportStrip.tsx',
      'src/app/features/BmacToast.tsx',
      'src/app/features/CoverADay.tsx',
      'src/app/features/SupportAmounts.tsx',
      'src/app/features/DisclaimerDialog.tsx',
      'src/app/features/LegalPopover.tsx',
      'src/components/site/SupportNote.astro',
      'src/components/site/SiteFooter.astro',
      'src/layouts/NewsLayout.astro',
      'src/pages/flight/index.astro',
    ]) {
      expect(files.has(file), file).toBe(true);
    }
  });

  it('types no ask words of its own near any of them: they come from the lib', () => {
    for (const { where, text } of donationContexts) {
      for (const t of text) {
        expect(t, where).not.toMatch(NOT_IN_AN_ASK);
        expect(t, where).not.toMatch(/\bdonate\b|help cover a day/i);
      }
    }
  });

  it('names no control in the island or the pages in the old words', () => {
    for (const path of DIRS.flatMap(sourceFiles)) {
      const src = stripComments(readFileSync(join(ROOT, path), 'utf8'));
      for (const m of src.matchAll(/\b(?:title|aria-label)=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
        expect(m[1] ?? m[2], path).not.toMatch(/cover a day|help cover/i);
      }
    }
  });
});

// ── The built pages ──

const DIST = resolve(ROOT, 'dist');
const hasDist = existsSync(join(DIST, 'flight.html'));
if (!hasDist && process.env.CI) throw new Error('dist/ is missing in CI — run `bun run build` before `bun run test`');

function page(rel) {
  const html = readFileSync(join(DIST, rel), 'utf8');
  return new JSDOM(html).window.document;
}
const squash = (s) => (s || '').replace(/\s+/g, ' ').trim();
function builtPages(dir = DIST) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return builtPages(path);
    return name.endsWith('.html') ? [path.slice(DIST.length + 1)] : [];
  });
}

describe.skipIf(!hasDist)('the built pages', () => {
  it('label every payment link with one of the allowed labels, and say nothing an ask may not around it', () => {
    let links = 0;
    for (const rel of builtPages()) {
      const doc = page(rel);
      for (const a of doc.querySelectorAll('[data-support]')) {
        links += 1;
        expect(BUTTONS.has(squash(a.textContent)), `${rel} ${a.getAttribute('data-support')}: ${squash(a.textContent)}`).toBe(true);
        const block = a.closest('p, aside, li, div');
        expect(squash(block?.textContent), `${rel} ${a.getAttribute('data-support')} (block)`).not.toMatch(NOT_IN_AN_ASK);
      }
    }
    expect(links).toBeGreaterThan(100);
  });

  /** Every link that asks opens the payment page in a new tab. */
  const expectNewTab = (a, where) => {
    expect(a.getAttribute('target'), where).toBe('_blank');
    expect(a.getAttribute('rel'), where).toBe('noopener noreferrer');
  };

  it('every footer: "Donate", on the any-amount link', () => {
    let n = 0;
    for (const rel of builtPages()) {
      for (const a of page(rel).querySelectorAll('a[data-support="footer"]')) {
        n += 1;
        expect(squash(a.textContent), rel).toBe(DONATE_LABEL);
        expect(a.getAttribute('href'), rel).toBe(supportUrl('footer'));
        expectNewTab(a, rel);
      }
    }
    expect(n).toBeGreaterThan(20);
  });

  it('every content page: the sentence and "Donate" under the header, and the card after the content', () => {
    let notes = 0;
    let cards = 0;
    for (const rel of builtPages()) {
      const doc = page(rel);
      for (const note of doc.querySelectorAll('[data-support-note="inline"]')) {
        notes += 1;
        const a = note.querySelector('a[data-support]');
        expect(squash(note.textContent), rel).toBe(`${ASK_LINE} ${DONATE_LABEL}`);
        expect(a.getAttribute('href'), rel).toBe(supportUrl(a.getAttribute('data-support')));
        expectNewTab(a, rel);
      }
      for (const card of doc.querySelectorAll('[data-support-note="card"]')) {
        cards += 1;
        expect(squash(card.querySelector('h2').textContent), rel).toBe('Did this page help?');
        const paragraphs = [...card.querySelectorAll('p')].map((p) => squash(p.textContent));
        expect(paragraphs, rel).toHaveLength(1);
        expect(paragraphs[0].endsWith(ASK_LINE), rel).toBe(true);
        const links = [...card.querySelectorAll('[data-support-ladder] a')];
        const label = links.at(-1).getAttribute('data-support');
        expect(links.map((a) => [squash(a.textContent), a.getAttribute('data-support'), a.getAttribute('href')]), rel).toEqual([
          ...SUPPORT_AMOUNTS.map((amount) => [words.amountLabel(amount), `${label}-${amount}`, supportAmountUrl(amount, `${label}-${amount}`)]),
          [OTHER_AMOUNT_LABEL, label, supportUrl(label)],
        ]);
        for (const a of links) expectNewTab(a, rel);
        // The ladder is the card's only row of buttons, so the day amount is the filled one.
        expect(links.map((a) => a.className.includes('bg-primary-fill')), rel).toEqual([false, false, true, false, false]);
      }
    }
    expect(notes).toBeGreaterThan(20);
    expect(cards).toBeGreaterThan(20);
    // The fleet index's card keeps its page's own line on how its facts are checked.
    expect(squash(page('fleet.html').querySelector('[data-support-note="card"] p').textContent)).toBe(
      `Fleet data is cross-checked against the FAA registry and United's own announcements. ${ASK_LINE}`,
    );
  });

  it('every news article: the sentence, then "Donate"', () => {
    let n = 0;
    for (const rel of builtPages()) {
      for (const a of page(rel).querySelectorAll('a[data-support="news-article"]')) {
        n += 1;
        expect(squash(a.parentElement.textContent), rel).toBe(`${ASK_LINE} ${DONATE_LABEL}`);
        expect(a.getAttribute('href'), rel).toBe(supportUrl('news-article'));
        expectNewTab(a, rel);
      }
    }
    expect(n).toBeGreaterThan(5);
  });

  it('the flight page ships the whole line: the sentence and "Donate $17" on the fixed $17 link', () => {
    const line = page('flight.html').querySelector('[data-fp-support]');
    expect(squash(line.textContent)).toBe(`${ASK_LINE} ${DONATE_DAY_LABEL}`);
    expect(line.querySelector('a').getAttribute('href')).toBe(supportAmountUrl(DAILY_COST_USD, 'flight-page'));
  });

  it('/about: the sentence, then what the site costs and what that pays for; the footer\'s "Donate" serves the page', () => {
    const doc = page('about.html');
    const heading = [...doc.querySelectorAll('h2')].find((h) => squash(h.textContent) === 'How it is paid for');
    expect(squash(heading.nextElementSibling.textContent)).toBe(words.ABOUT_PAGE_LINE);
  });

  it('/thanks is the record: it speaks as Jonah, in days', () => {
    const doc = page('thanks.html');
    const body = [...doc.querySelectorAll('main p')].map((p) => squash(p.textContent));
    expect(body).toContain(words.THANKS_COST_LINE);
    expect(body).toContain(`${words.THANKS_COUNT_LINE} ${words.THANKS_WHERE_LINE}`);
    expect(body[body.length - 1]).toBe('— Jonah');
    expect(squash(doc.querySelector('main').textContent)).not.toMatch(WE);
    expect(squash(doc.querySelector('h1').textContent)).toBe('Thank you.');
  });

  it('no page carries an ask in the old words', () => {
    const OLD = /one day at a time|Help cover a day|Cover today|Cover tomorrow|Readers cover the cost|Any amount counts toward a day|It takes about 30 people|\$17 · one day|nearly six days/;
    for (const rel of builtPages()) expect(squash(page(rel).body.textContent), rel).not.toMatch(OLD);
  });
});
