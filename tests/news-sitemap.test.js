import { expect, it, vi } from 'vitest';
import { XMLValidator } from 'fast-xml-parser';
import handler from '../api/news-sitemap.ts';
import { articles } from '../src/data/news/index.js';
import { newsSitemap } from '../src/lib/news-sitemap.js';

const story = { date: '2026-11-13', updated: '2026-12-12', slug: 'test', title: 'A & B < C' };
const published = Date.parse('2026-11-13T12:00:00Z');
const expires = Date.parse('2026-11-15T12:00:00Z');

it('does not publish early or cache beyond the next publication or expiry', () => {
  const before = newsSitemap([story], published - 5000);
  expect(before.xml).not.toContain('<url>');
  expect(before.maxAge).toBe(5);
  const live = newsSitemap([story], published);
  expect(live.xml).toContain('<loc>https://theblueboard.co/news/test</loc>');
  expect(live.xml).toContain('<news:publication_date>2026-11-13T12:00:00Z</news:publication_date>');
  expect(live.xml).toContain('<news:title>A &amp; B &lt; C</news:title>');
  expect(XMLValidator.validate(live.xml)).toBe(true);
  expect(newsSitemap([story], expires - 1200)).toMatchObject({ xml: live.xml, maxAge: 1 });
});

it('returns an empty urlset after 48 hours even when the old story has just been updated', () => {
  for (const now of [expires, Date.parse('2026-12-12T12:00:00Z')]) {
    const { xml } = newsSitemap([story], now);
    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toMatch(/<urlset[^>]*>\s*<\/urlset>/);
  }
});

it('filters at request time and serves XML on GET, headers only on HEAD, and no writes', () => {
  const request = (method) => {
    const res = {
      headers: {}, setHeader(k, v) { this.headers[k] = v; },
      status(code) { this.code = code; return this; },
      send(body) { this.body = body; }, end() {},
    };
    handler({ method }, res);
    return res;
  };
  const now = vi.spyOn(Date, 'now');
  try {
    const start = Date.parse(articles[0].date + 'T12:00:00Z');
    now.mockReturnValue(start);
    const live = request('GET');
    expect(live.code).toBe(200);
    expect(live.headers['Content-Type']).toMatch(/^application\/xml/);
    expect(live.body).toContain(`/news/${articles[0].slug}<`);
    expect(request('HEAD')).toMatchObject({ code: 200, headers: live.headers, body: '' });
    now.mockReturnValue(start + 48 * 60 * 60 * 1000);
    expect(request('GET').body).not.toContain('<url>');
    expect(request('POST')).toMatchObject({ code: 405, headers: { Allow: 'GET, HEAD' } });
  } finally {
    now.mockRestore();
  }
});
