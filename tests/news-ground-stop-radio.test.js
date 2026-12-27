/**
 * The ground stop radio story (first published November 13, 2026).
 *
 * The companion page it links to removed its transcripts and audio on December 12, 2026, within
 * thirty days of the stop, as the data provider's terms require, and now keeps a written summary.
 * (November 13 to December 12 is 29 days, so no field may say "thirty days after" or "for thirty
 * days".)
 * The story still promised the tape: its title ("Hear the Ground Stop: The Air Traffic Control
 * Radio Tape", which the dashboard's news banner prints), its search title, its summary ("holds
 * the tape ... with audio"), its meta description ("Read and hear") and its body ("That tape is
 * still there to read, with audio ... to listen to"). Every one of them now says what is true.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { articles } from '../src/data/news/index.js';
import { newsSitemap } from '../src/lib/news-sitemap.js';
import { SHARE_TITLE_MAX } from '../src/lib/page-seo.js';

const SLUG = 'ground-stop-radio-live-air-traffic-control';
const story = articles.find((a) => a.slug === SLUG);

/** Wording that promises a reader can still hear or read the tape ("the page listened" is history). */
const PROMISES = [
  /\bhear\b/i,
  /\blisten\b/i,
  /read and hear/i,
  /still there/i,
  /holds the tape/i,
  /\b(?:is|are) on the tape\b/i,
  /\btape is\b/i,
];

const FIELDS = ['title', 'seoTitle', 'summary', 'seoDescription', 'body'];

describe('the ground stop radio story', () => {
  it('keeps its slug and original publication date', () => {
    expect(story).toBeTruthy();
    expect(articles.filter(a => a.slug === SLUG)).toHaveLength(1);
    expect(story.date).toBe('2026-11-13');
  });

  it.each(FIELDS)('%s promises no tape to hear or read', (field) => {
    const text = story[field] ?? '';
    expect(text, field).not.toBe('');
    for (const re of PROMISES) expect(text, `${field}: ${re}`).not.toMatch(re);
  });

  it.each(FIELDS)('%s gives no wrong day count (the removal came 29 days after the stop)', (field) => {
    const text = story[field] ?? '';
    expect(text, field).not.toMatch(/thirty days after/i);
    expect(text, field).not.toMatch(/for thirty days/i);
    expect(text, field).not.toMatch(/\b30 days\b/i);
  });

  it('the summary and the meta description say the transcripts and audio were removed on December 12, 2026', () => {
    for (const field of ['summary', 'seoDescription']) {
      expect(story[field], field).toMatch(/transcripts and audio were removed/);
      expect(story[field], field).toMatch(/December 12/);
    }
    expect(story.summary).toMatch(/summary/);
  });

  it('is marked updated on December 12, 2026, with an update note that says why', () => {
    expect(story.updated).toBe('2026-12-12');
    const note = story.body.match(/^<p><strong>Update, December 12, 2026:<\/strong>([\s\S]*?)<\/p>/)?.[1] ?? '';
    expect(note).toMatch(/transcripts and audio/);
    expect(note).toMatch(/removed on December 12, 2026/);
    expect(note).toMatch(/within thirty days of the stop/);
    expect(note).toMatch(/data provider's terms require/);
    expect(note).toMatch(/summary/);
  });

  it('the body says the page followed the stop on the radio, and keeps the link to it', () => {
    expect(story.body).toMatch(/to follow the stop on the radio/);
    expect(story.body).toContain('<a href="https://radio.theblueboard.co/">Ground Stop Radio</a>');
  });

  it('the headline stays short enough to be its own share title', () => {
    expect(story.title.length).toBeLessThanOrEqual(SHARE_TITLE_MAX);
  });
});

const DIST = resolve(__dirname, '..', 'dist');
const hasDist = existsSync(join(DIST, 'index.html'));
if (!hasDist && process.env.CI) {
  throw new Error('dist/ is missing in CI — run `bun run build` before `bun run test` (see test.yml)');
}
if (!hasDist) console.warn('[news-ground-stop-radio] dist/ not built — skipping. Run `bun run build` first.');

const read = (rel) => readFileSync(join(DIST, rel), 'utf8');
const OLD = [/Hear the Ground Stop/, /Read and hear/, /still there to read/, /holds the tape/];

it('the news sitemap carries the current headline during the publication window', () => {
  const { xml } = newsSitemap(articles, Date.parse('2026-11-13T12:00:00Z'));
  for (const re of OLD) expect(xml).not.toMatch(re);
  expect(xml).toContain(`/news/${SLUG}<`);
  expect(xml).toContain(`<news:title>${story.title}</news:title>`);
});

describe.skipIf(!hasDist)('the ground stop radio story in the built site', () => {
  it('the article page, the news index and the feed carry the new headline and none of the old promises', () => {
    for (const rel of [`news/${SLUG}.html`, 'news.html', 'feed.xml']) {
      const text = read(rel);
      for (const re of OLD) expect(text, `${rel}: ${re}`).not.toMatch(re);
    }
    expect(read('feed.xml')).toContain(`<title>${story.title}</title>`);
  });

  it('news-latest.json (the dashboard banner) prints the new headline', () => {
    const latest = JSON.parse(read('data/news-latest.json'));
    expect(latest[0].slug).toBe(articles[0].slug);
    expect(latest[articles.indexOf(story)]).toEqual({ slug: SLUG, title: story.title, date: '2026-11-13', category: 'Operations' });
  });

  it('the article page shows the update day beside the publication day', () => {
    const html = read(`news/${SLUG}.html`);
    expect(html).toMatch(/Updated <time datetime="2026-12-12">Dec 12, 2026<\/time>/);
  });
});
