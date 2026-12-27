/**
 * Fleet and hub copy that described past dates as still to come (Dec 12, 2026).
 *
 * Each sentence was checked against a published report. Where a report confirmed the event, the
 * sentence says it happened, with its date; where none did, it says only what was scheduled, which
 * stays true either way:
 *  - A321XLR transatlantic flights, Washington Dulles to Dublin and Amsterdam: began December 1,
 *    2026 (post-flight reports in the aviation press).
 *  - Dulles Concourse E: opened November 10, 2026 (the page already said "open since").
 *  - O'Hare Concourse E: broke ground November 17, 2026.
 *  - Houston departures of the Polaris Studio 787-9: the first-flight date is not confirmed, so
 *    the fleet guide and the 787-9 page say they were scheduled to begin on October 24, 2026.
 *  - Houston and Dulles to Cartagena: Caracol Radio reported both launches on December 17, 2026.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { _787_9_dreamliner } from '../src/data/fleet/787-9-dreamliner.js';
import { a321neo } from '../src/data/fleet/a321neo.js';
import { hubs } from '../src/data/hubs/index.js';

const fleetIndex = readFileSync(resolve(__dirname, '../src/pages/fleet/index.astro'), 'utf8');
const xlrFaq = a321neo.faqSchema.find((f) => /A321XLR/.test(f.question))?.answer ?? '';

describe('the A321XLR began transatlantic flying on December 1, 2026', () => {
  it('the fleet guide says the first two flights began, not that they are scheduled', () => {
    expect(fleetIndex).not.toMatch(/are scheduled from December 1, 2026/);
    expect(fleetIndex).not.toMatch(/It is scheduled to start replacing/);
    expect(fleetIndex.replace(/\s+/g, ' ')).toMatch(
      /its first transatlantic flights, <a href=\{hubHref\('IAD'\)\}>Washington Dulles<\/a> to Dublin and Amsterdam, began on December 1, 2026\./,
    );
  });

  it('the A321neo page says so in its body and in its FAQ (and so in its FAQ search data)', () => {
    for (const [where, text] of [['contentHtml', a321neo.contentHtml], ['FAQ', xlrFaq]]) {
      expect(text, where).not.toMatch(/scheduled (?:from|to move to transatlantic flying on)[^.]*December 1, 2026/);
    }
    expect(xlrFaq).toMatch(/its first transatlantic flights, Washington Dulles to Dublin and Amsterdam, began on December 1, 2026\./);
    expect(a321neo.contentHtml).toMatch(/and began transatlantic flying on <strong>December 1, 2026<\/strong>\./);
    expect(a321neo.contentHtml).toMatch(/Dulles–Dublin, began on December 1, 2026\./);
  });
});

describe('Polaris Studio 787-9 Houston departures (start date not confirmed)', () => {
  it('says they were scheduled to begin on October 24, 2026, and not that they are scheduled', () => {
    expect(fleetIndex).not.toMatch(/departures scheduled from October 24, 2026/);
    expect(fleetIndex.replace(/\s+/g, ' ')).toMatch(
      /<a href=\{hubHref\('IAH'\)\}>Houston<\/a> departures were scheduled to begin on October 24, 2026\./,
    );
  });

  it('the 787-9 page says the same in its Routes & Hubs list', () => {
    const html = _787_9_dreamliner.contentHtml;
    expect(html).not.toMatch(/Elevated jets scheduled to São Paulo, Tokyo Narita and Sydney from October 24, 2026/);
    expect(html).toContain(
      'Elevated jets were scheduled to begin flying to São Paulo, Tokyo Narita and Sydney on October 24, 2026, and to London Heathrow on January 5, 2027',
    );
  });
});

describe('hub pages', () => {
  it('IAD: Concourse E opened on November 10, 2026', () => {
    const html = hubs.iad.contentHtml;
    expect(html).not.toMatch(/Concourse E Opens November 10/);
    expect(html).not.toMatch(/said it opens to travelers/);
    expect(html).toContain('Concourse E opened November 10, 2026.');
    expect(html).toContain('https://www.mwaa.com/news/dulles-international-unveils-concourse-e');
  });

  it('ORD: Concourse E broke ground on November 17, 2026; its first 14 gates are expected in 2030', () => {
    const html = hubs.ord.contentHtml;
    expect(html).not.toMatch(/break ground in fall 2026/);
    expect(html).toContain('broke ground on November 17, 2026.');
    expect(html).toContain('expects the first 14 gates to open in 2030');
    expect(html).toContain('https://www.ord21.com/projects/Pages/TheNewConcourseE.aspx');
  });

  it.each(['iah', 'iad'])('%s: Cartagena launched on December 17, 2026', (key) => {
    const html = hubs[key].contentHtml;
    expect(html).not.toMatch(/Cartagena \(CTG\) starting in December 2026/);
    expect(html).toContain('began flying to Cartagena (CTG) on December 17, 2026');
    expect(html).toContain('https://caracol.com.co/2026/12/17/');
  });
});
