import { describe, expect, it } from 'vitest';

import { hubOrder, hubs } from '../src/data/hubs/index.js';

// Audit F77/F78: NRT and GUM rendered description-less cards on /hubs, and ORD's "Key Routes"
// list carried two different "Pacific:" rows.
describe('hub copy', () => {
  it.each(hubOrder)('%s has a card subtitle', (key) => {
    expect(typeof hubs[key].subtitle).toBe('string');
    expect(hubs[key].subtitle.length).toBeGreaterThan(20);
  });

  it('no hub page repeats a label within one list', () => {
    for (const key of hubOrder) {
      for (const list of hubs[key].contentHtml.match(/<ul>[\s\S]*?<\/ul>/g) ?? []) {
        const labels = [...list.matchAll(/<li><strong>([^<]+)<\/strong>/g)].map((m) => m[1]);
        expect(new Set(labels).size, `${key}: ${labels.join(', ')}`).toBe(labels.length);
      }
    }
  });
});

// Old tracker addresses for a hub's projects now land on its hub page (Dec 2026). Six of the seven
// full pages anchored their terminal or construction callout and linked it from the jump row;
// Newark had the callout but no anchor, so the row had nothing to jump to.
describe('hub jump links and the construction callout', () => {
  // A full page's jump row is its `jumpNav`; the two compact pages (NRT, GUM) write theirs into
  // the content. Either way a "#…" link needs an element with that id on the page.
  it.each(hubOrder)('%s: every in-page link points at an anchor the page has', (key) => {
    const hub = hubs[key];
    const hrefs = [
      ...(hub.jumpNav ?? []).map((item) => item.href),
      ...[...hub.contentHtml.matchAll(/href="(#[^"]+)"/g)].map((m) => m[1]),
    ];
    expect(hrefs.length, key).toBeGreaterThan(3);
    for (const href of new Set(hrefs)) {
      if (href === '#all-hubs') continue; // the layout's own section, below the content
      expect(hub.contentHtml.includes(`id="${href.slice(1)}"`), `${key} ${href}`).toBe(true);
    }
  });

  const fullHubs = hubOrder.filter((key) => hubs[key].variant === 'full');

  it('covers the seven full hub pages', () => {
    expect(fullHubs).toEqual(['ord', 'den', 'iah', 'ewr', 'sfo', 'iad', 'lax']);
  });

  it.each(fullHubs)('%s: the callout is anchored once, inside a callout box, and the jump row links it', (key) => {
    const hub = hubs[key];
    expect(hub.contentHtml.match(/id="construction"/g) ?? [], key).toHaveLength(1);
    expect(hub.contentHtml, key).toMatch(/<div class="highlight-box[^"]*">\s*<span id="construction"><\/span>/);
    expect(hub.jumpNav, key).toContainEqual({ href: '#construction', label: 'Construction' });
    // After Starlink WiFi, before the FAQ: the same place on every full page.
    const hrefs = hub.jumpNav.map((item) => item.href);
    expect(hrefs.indexOf('#construction'), key).toBe(hrefs.indexOf('#starlink') + 1);
    expect(hrefs.indexOf('#faq'), key).toBe(hrefs.indexOf('#construction') + 1);
  });

  it('ewr: the callout names the work a traveler meets, the AirTrain replacement, with its source', () => {
    const box = hubs.ewr.contentHtml.match(/<div class="highlight-box[^"]*">\s*<span id="construction"><\/span>([\s\S]*?)<\/div>/);
    expect(box, 'the #construction callout').toBeTruthy();
    // Read as written, markup included: the link wraps the name and the sentence runs on after it.
    const html = box[1];
    expect(html).toContain('Terminal A');
    expect(html).toContain('>AirTrain Newark</a>, which opened in 1996');
    expect(html).toContain('$3.5 billion');
    expect(html).toContain('began construction in October 2025');
    expect(html).toContain('expected in 2030');
    // "More outages" needs one named before it: the AirTrain being out of service is that one.
    expect(html).toContain(
      'the AirTrain is out of service between the Airport Train Station and parking lot P4 at times, with shuttle buses in its place, and more AirTrain outages are planned in 2027 and 2028.',
    );
    expect(html).toContain(
      '<a href="https://www.portauthoritybuilds.com/redevelopment/us/en/ewr/navigation/projects/AirTrain.html" target="_blank" rel="noopener noreferrer">AirTrain Newark</a>',
    );
  });
});
