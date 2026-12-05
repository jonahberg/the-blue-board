// The paste-ready posts (src/lib/event-post.js): built from a brief with no model call, from either
// a stored ops_briefs row or the public GET /api/brief body (scripts/event-post.mjs uses the latter).
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/_schedule-snapshots.js', () => ({ getSupabaseAdmin: vi.fn(async () => null) }));

import { briefResponseBody } from '../api/brief.js';
import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { buildTemplateBrief } from '../src/lib/brief-template.js';
import { DEFAULT_BRIEF_URL, SHORT_POST_MAX, SITE_URL, briefForPost, buildEventPosts, renderEventPostReport } from '../src/lib/event-post.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));

/** A stored row as api/cron/brief.ts writes it, from the fixture through the template. */
function rowFrom(name, generatedAt) {
  const fx = fixture(name);
  const facts = buildBriefFacts(fx.sources, { nowMs: Date.parse(fx.nowIso) }).facts;
  const t = buildTemplateBrief(facts);
  return {
    id: 501, generated_at: generatedAt ?? fx.nowIso, checked_at: generatedAt ?? fx.nowIso, source: 'template', template_reason: 'model_timeout',
    tone: t.tone, headline: t.headline, items: t.items, traveler_note: t.traveler_note, headline_fact_ids: t.headline_fact_ids, facts, verifier: {},
  };
}

// Nov 13 2026, 2:20 PM PT: the brief published during the nationwide ground stop.
const NATIONWIDE = rowFrom('nationwide-stop-2026-11-13', '2026-11-13T22:20:00.000Z');
const ALL_POSTS = (posts) => [posts.reddit.title, posts.reddit.body, posts.short, posts.forum];
const count = (haystack, needle) => haystack.split(needle).length - 1;

afterEach(() => {
  vi.useRealTimers();
});

describe('the posts for the Nov 13 2026 nationwide ground stop', () => {
  const posts = buildEventPosts(NATIONWIDE);

  it('a Reddit post: the headline as the title, the brief\'s own sentences as the body', () => {
    expect(SITE_URL).toBe('https://theblueboard.co/');
    expect(posts.reddit.title).toBe('Far fewer United flights are in the air than usual right now (as of 2:20 PM PT)');
    expect(posts.reddit.body).toBe([
      "I built The Blue Board, a live dashboard of United's operations. It is independent and not affiliated with United. As of Nov 13, 2:20 PM PT it shows:",
      '',
      `- ${NATIONWIDE.items[0].text}`,
      `- ${NATIONWIDE.items[1].text}`,
      `- ${NATIONWIDE.items[2].text}`,
      `- ${NATIONWIDE.items[3].text}`,
      '',
      NATIONWIDE.traveler_note.text,
      '',
      'The site checks these figures every 10 minutes: https://theblueboard.co/',
    ].join('\n'));
  });

  it('a short post of at most 280 characters that quotes the lead figure', () => {
    expect(posts.short).toBe(
      'As of 2:20 PM PT: The 174 United flights in the air are 73% fewer than usual for this time of day: over the past 7 days, the median at this hour was 651. '
      + 'From the independent United ops dashboard I built (not affiliated with United): https://theblueboard.co/',
    );
    expect(posts.short.length).toBeLessThanOrEqual(SHORT_POST_MAX);
  });

  it('a plain forum post: no Markdown, the headline first', () => {
    expect(posts.forum).toBe([
      'Far fewer United flights are in the air than usual right now.',
      '',
      "I built The Blue Board, a live dashboard of United's operations. It is independent and not affiliated with United. As of Nov 13, 2:20 PM PT it shows:",
      '',
      ...NATIONWIDE.items.flatMap((item) => [item.text, '']),
      NATIONWIDE.traveler_note.text,
      '',
      'The site checks these figures every 10 minutes: https://theblueboard.co/',
    ].join('\n'));
    expect(posts.forum).not.toMatch(/^- /m);
  });

  it('every post: first person, independent, not affiliated, and ends with the one link', () => {
    for (const text of [posts.reddit.body, posts.short, posts.forum]) {
      expect(text).toMatch(/\bI built\b/);
      expect(text).toMatch(/independent/);
      expect(text).toMatch(/not affiliated with United/);
      expect(text.endsWith(SITE_URL)).toBe(true);
      expect(count(text, 'https://')).toBe(1);
      expect(count(text, 'http')).toBe(1);
    }
    expect(posts.reddit.title).not.toMatch(/http/);
  });

  it('quotes the brief\'s sentences word for word, and adds no hype', () => {
    for (const item of NATIONWIDE.items) {
      expect(posts.reddit.body).toContain(item.text);
      expect(posts.forum).toContain(item.text);
    }
    for (const text of ALL_POSTS(posts)) {
      expect(text).not.toMatch(/!|breaking|chaos|meltdown|massive|huge|insane|nightmare|🚨/i);
    }
  });

  it('carries the brief\'s time and tone alongside', () => {
    expect(posts.generatedAt).toBe('2026-11-13T22:20:00.000Z');
    expect(posts.tone).toBe('disrupted');
    expect(posts.headline).toBe(NATIONWIDE.headline);
  });
});

describe('inputs', () => {
  it('the public /api/brief body builds the same posts as the stored row', () => {
    const body = JSON.parse(JSON.stringify(briefResponseBody(NATIONWIDE, Date.parse('2026-11-13T22:25:00Z'))));
    expect(body.facts.every((f) => f.toneFloor === undefined)).toBe(true);
    expect(buildEventPosts(body)).toEqual(buildEventPosts(NATIONWIDE));
    expect(briefForPost(body)).toEqual(briefForPost(NATIONWIDE));
  });

  it('a brief object with generatedAt beside it works too', () => {
    const { headline, items, traveler_note, tone } = NATIONWIDE;
    expect(buildEventPosts({ headline, items, traveler_note, tone, generatedAt: NATIONWIDE.generated_at })).toEqual(buildEventPosts(NATIONWIDE));
  });

  it('null when there is no brief to post (the public "No brief yet." body, junk, an empty headline)', () => {
    expect(buildEventPosts(briefResponseBody(null, Date.now()))).toBeNull();
    for (const input of [null, undefined, 'x', 7, {}, { brief: null }, { headline: '' }, { headline: '   ', items: [] }]) {
      expect(buildEventPosts(input), JSON.stringify(input)).toBeNull();
      expect(briefForPost(input)).toBeNull();
    }
  });

  it('skips items that are not text, and leaves out the note and the time when absent', () => {
    const posts = buildEventPosts({ headline: 'A ground stop is holding flights into Newark.', items: [{ text: 'One.' }, null, { text: 7 }, 'Two.'], traveler_note: null, tone: 'disrupted' });
    expect(posts.reddit.title).toBe('A ground stop is holding flights into Newark');
    expect(posts.reddit.body).toBe([
      "I built The Blue Board, a live dashboard of United's operations. It is independent and not affiliated with United. Right now it shows:",
      '',
      '- One.',
      '- Two.',
      '',
      'The site checks these figures every 10 minutes: https://theblueboard.co/',
    ].join('\n'));
    expect(posts.short.startsWith('A ground stop is holding flights into Newark. One. Two. From')).toBe(true);
    expect(posts.generatedAt).toBeNull();
  });

  it('is a pure function of the brief (no clock)', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-13T22:21:00Z'));
    const first = buildEventPosts(NATIONWIDE);
    vi.setSystemTime(new Date('2027-03-01T08:00:00Z'));
    expect(buildEventPosts(NATIONWIDE)).toEqual(first);
  });
});

describe('the short post budget', () => {
  it('stays within 280 characters on every fixture brief, and always ends with the link', () => {
    const names = ['nationwide-stop-2026-11-13', 'hub-ground-stop', 'storm-day', 'ground-stop-with-radio', 'light-schedule-halt', 'calm-afternoon', 'five-nonhub-storm', 'watch-two-hub-gdp'];
    for (const name of names) {
      const posts = buildEventPosts(rowFrom(name));
      expect(posts.short.length, name).toBeLessThanOrEqual(SHORT_POST_MAX);
      expect(posts.short.endsWith(SITE_URL), name).toBe(true);
    }
  });

  it('when the lead item does not fit beside the headline, the headline and the next items that fit are used, whole', () => {
    // Newark's ground stop sentence is long; its on-time figure fits beside the headline.
    const row = rowFrom('hub-ground-stop', '2026-07-14T22:20:00Z');
    const posts = buildEventPosts(row);
    expect(posts.short).toBe(
      `As of 3:20 PM PT: A ground stop is holding flights into Newark. ${row.items[1].text} `
      + 'From the independent United ops dashboard I built (not affiliated with United): https://theblueboard.co/',
    );
  });

  it('a 200-character headline (the most ops_briefs allows) with long items: the headline is cut at a word, nothing else breaks', () => {
    const headline = `${'Ground stops are holding flights into several United hubs '.repeat(4).trim()}.`.slice(0, 199).replace(/\s+\S*$/, '') + '.';
    expect(headline.length).toBeGreaterThan(190);
    const long = 'x'.repeat(250);
    const posts = buildEventPosts({ headline, items: [{ text: long }, { text: long }], traveler_note: null, generatedAt: '2026-11-13T22:20:00Z' });
    expect(posts.short.length).toBeLessThanOrEqual(SHORT_POST_MAX);
    expect(posts.short.endsWith(SITE_URL)).toBe(true);
    expect(posts.short).not.toContain('xxx');
    // The headline is cut on a word boundary and marked with an ellipsis; the time went first.
    const cut = posts.short.split('… From the independent')[0];
    expect(cut.length).toBeGreaterThan(100);
    expect(headline.startsWith(cut)).toBe(true);
    expect(headline[cut.length]).toBe(' ');
  });

  it('keeps the time when the headline fits with it, drops the time before cutting the headline', () => {
    const fits = buildEventPosts({ headline: 'H'.repeat(150), items: [], generatedAt: '2026-11-13T22:20:00Z' });
    expect(fits.short.startsWith('As of 2:20 PM PT: ')).toBe(true);
    const tight = buildEventPosts({ headline: 'H'.repeat(170), items: [], generatedAt: '2026-11-13T22:20:00Z' });
    expect(tight.short.startsWith('H')).toBe(true);
    expect(tight.short).toContain('H'.repeat(170));
    expect(tight.short.length).toBeLessThanOrEqual(SHORT_POST_MAX);
  });
});

describe('renderEventPostReport (scripts/event-post.mjs)', () => {
  const NOW = Date.parse('2026-11-13T22:25:00Z');

  it('prints the three posts from the public body, with the brief time and tone', () => {
    const body = JSON.parse(JSON.stringify(briefResponseBody(NATIONWIDE, NOW)));
    const posts = buildEventPosts(body);
    const report = renderEventPostReport(body);
    expect(report.ok).toBe(true);
    expect(DEFAULT_BRIEF_URL).toBe('https://theblueboard.co/api/brief');
    expect(report.text.split('\n')[0]).toBe('Brief published Nov 13, 2:20 PM PT (tone: disrupted), from https://theblueboard.co/api/brief');
    for (const block of [posts.reddit.title, posts.reddit.body, posts.short, posts.forum]) expect(report.text).toContain(`\n${block}\n`);
    expect(report.text).not.toMatch(/Note: this brief/);
  });

  it('says so when the brief is stale', () => {
    const body = JSON.parse(JSON.stringify(briefResponseBody(NATIONWIDE, NOW + 3 * 60 * 60_000)));
    expect(body.stale).toBe(true);
    expect(renderEventPostReport(body).text.split('\n')[1]).toBe('Note: this brief was last confirmed Nov 13, 2:20 PM PT, more than 30 minutes ago. Check the site before posting.');
  });

  it('is honest when there is no brief, or the response is not one', () => {
    const none = renderEventPostReport(briefResponseBody(null, NOW, 'The brief is unavailable right now.'), { source: 'https://example.test/api/brief' });
    expect(none).toEqual({ ok: false, text: 'No brief is published right now at https://example.test/api/brief, so there is nothing to post. It says: "The brief is unavailable right now."' });
    expect(renderEventPostReport(null)).toEqual({ ok: false, text: 'The response from https://theblueboard.co/api/brief is not a brief, so there is nothing to post.' });
    expect(renderEventPostReport([1, 2]).ok).toBe(false);
    expect(renderEventPostReport({ brief: null }).text).toBe('No brief is published right now at https://theblueboard.co/api/brief, so there is nothing to post.');
  });
});
