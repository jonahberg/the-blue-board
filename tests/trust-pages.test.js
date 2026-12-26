import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { JSDOM } from 'jsdom';

import { homeJsonLd } from '../src/lib/home-seo.js';
import { DESCRIPTION_MAX, TITLE_MAX } from '../src/lib/page-seo.js';
import {
  CONTACT_CITY,
  CONTACT_EMAIL,
  ORGANIZATION_ID,
  TRUST_PAGES,
  WEBSITE_ID,
  trustPageJsonLd,
} from '../src/lib/trust-pages.js';

// /about and /contact (Dec 9 2026) close the "Is Agentic" audit's one partial check, "Trust
// anchor pages": real /about, /contact and /privacy pages with at least 500 characters of
// content each. The route wiring (sitemap, footer, 404, llms files, Markdown twins) is pinned in
// tests/agent-readiness.test.js section 6. This file pins the shared module and the built pages.

const homeNodes = homeJsonLd({ lastmod: '2026-12-09' });
const organization = homeNodes.find((node) => node['@type'] === 'Organization');
const website = homeNodes.find((node) => node['@type'] === 'WebSite');

describe('src/lib/trust-pages.js', () => {
  it('gives each page a unique, SERP-sized title and description', () => {
    const pages = Object.values(TRUST_PAGES);
    expect(new Set(pages.map((p) => p.title)).size).toBe(pages.length);
    expect(new Set(pages.map((p) => p.description)).size).toBe(pages.length);
    for (const page of pages) {
      expect(page.title.length, page.title).toBeLessThanOrEqual(TITLE_MAX);
      expect(page.description.length, page.description).toBeLessThanOrEqual(DESCRIPTION_MAX);
      expect(page.description, page.path).not.toContain('—');
    }
  });

  it('points each page node at the homepage Organization and WebSite by @id', () => {
    expect(ORGANIZATION_ID).toBe(organization['@id']);
    expect(WEBSITE_ID).toBe(website['@id']);
    // The type, name and url ride beside each @id because the full nodes live on / only.
    expect(organization.name).toBe('The Blue Board');
    expect(website.name).toBe('The Blue Board');
    expect(trustPageJsonLd('about')).toEqual({
      '@context': 'https://schema.org',
      '@type': 'AboutPage',
      '@id': 'https://theblueboard.co/about#webpage',
      url: 'https://theblueboard.co/about',
      name: TRUST_PAGES.about.title,
      description: TRUST_PAGES.about.description,
      isPartOf: { '@type': 'WebSite', '@id': 'https://theblueboard.co/#website', name: 'The Blue Board', url: 'https://theblueboard.co' },
      about: { '@type': 'Organization', '@id': 'https://theblueboard.co/#organization', name: 'The Blue Board', url: 'https://theblueboard.co' },
      inLanguage: 'en-US',
    });
    expect(trustPageJsonLd('contact')['@type']).toBe('ContactPage');
    expect(trustPageJsonLd('contact').url).toBe('https://theblueboard.co/contact');
  });

  it('adds no Person node (tests/author-credit.test.js pins every Person on every page)', () => {
    for (const key of Object.keys(TRUST_PAGES)) {
      expect(JSON.stringify(trustPageJsonLd(key)), key).not.toContain('Person');
    }
  });

  it('refuses a page it does not know', () => {
    expect(() => trustPageJsonLd('privacy')).toThrow(/unknown page/);
  });

  it('publishes the Organization node\'s own email and city, and no more of the address', () => {
    expect(CONTACT_EMAIL).toBe(organization.email);
    expect(CONTACT_EMAIL).toBe(organization.contactPoint.email);
    expect(organization.address.addressRegion).toBe('CA');
    expect(CONTACT_CITY).toBe(`${organization.address.addressLocality}, California`);
    expect(organization.address.streetAddress).toBeUndefined();
    expect(organization.address.postalCode).toBeUndefined();
  });
});

describe('the page sources', () => {
  const read = (key) => readFileSync(new URL(`../src/pages/${key}.astro`, import.meta.url), 'utf8');

  it('render through BaseLayout with the module\'s head copy and node', () => {
    for (const key of Object.keys(TRUST_PAGES)) {
      const source = read(key);
      expect(source, key).toContain("import BaseLayout from '../components/site/BaseLayout.astro';");
      expect(source, key).toContain(`const page = TRUST_PAGES.${key};`);
      expect(source, key).toContain('canonical={page.path}');
      expect(source, key).toContain(`jsonLd={[trustPageJsonLd('${key}')]}`);
      expect(source, key).not.toMatch(/<script|\son[a-z]+=/i);
    }
  });

  it('/contact is one plain mailto link: no form, no phone number', () => {
    const source = read('contact');
    expect(source).toContain('href={`mailto:${CONTACT_EMAIL}`}');
    expect(source).toContain('{CONTACT_CITY}');
    expect(source).toContain('href="/privacy"');
    expect(source).not.toMatch(/<form|<input|<textarea|tel:/i);
  });

  it('/about links /contact and /privacy, and pays through the footer, not a link of its own', () => {
    const source = read('about');
    expect(source).toContain('href="/contact"');
    expect(source).toContain('href="/privacy"');
    expect(source).not.toContain('data-support');
  });
});

// ── The built pages ──
// dist/ only exists after `bun run build`. CI runs build BEFORE test (.github/workflows/test.yml)
// and this file hard-fails there if dist/ is missing; locally it skips with a message (same
// contract as tests/seo-lengths.test.js). `build.format: 'file'` writes /about as about.html.

const DIST = resolve(__dirname, '..', 'dist');
const hasDist = existsSync(join(DIST, 'index.html'));

if (!hasDist && process.env.CI) {
  throw new Error('dist/ is missing in CI — run `bun run build` before `bun run test` (see test.yml)');
}
if (!hasDist) console.warn('[trust-pages] dist/ not built — skipping. Run `bun run build` first.');

/** What a reader sees in `<main>`: its text, without the JSON-LD the breadcrumbs put there. */
function mainText(rel) {
  const doc = new JSDOM(readFileSync(join(DIST, rel), 'utf8')).window.document;
  const main = doc.querySelector('main');
  for (const el of main.querySelectorAll('script, style, template')) el.remove();
  return { doc, text: main.textContent.replace(/\s+/g, ' ').trim() };
}

describe.skipIf(!hasDist)('the built /about and /contact', () => {
  for (const [key, page] of Object.entries(TRUST_PAGES)) {
    const rel = `${page.path.slice(1)}.html`;

    it(`${rel} carries more than 500 characters of visible text, in plain style`, () => {
      const { text } = mainText(rel);
      expect(text.length).toBeGreaterThan(500);
      expect(text).not.toContain('—');
    });

    it(`${rel} has its title, canonical and ${page.schemaType} node`, () => {
      const { doc } = mainText(rel);
      expect(doc.title).toBe(page.title);
      expect(doc.querySelector('link[rel="canonical"]').getAttribute('href')).toBe(`https://theblueboard.co${page.path}`);
      const nodes = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent));
      expect(nodes).toContainEqual(trustPageJsonLd(key));
    });
  }

  it('contact.html: the address as a mailto link, the city, and the privacy route', () => {
    const { doc, text } = mainText('contact.html');
    const mail = doc.querySelector(`main a[href="mailto:${CONTACT_EMAIL}"]`);
    expect(mail?.textContent).toBe(CONTACT_EMAIL);
    expect(text).toContain(CONTACT_CITY);
    expect(doc.querySelector('main a[href="/privacy"]')).not.toBeNull();
    expect(doc.querySelector('main form')).toBeNull();
  });

  it('the homepage Dataset license resolves to the visible source terms in about.html', () => {
    const url = new URL(homeNodes.find((node) => node['@type'] === 'Dataset').license);
    const { doc } = mainText('about.html');
    expect(url.origin + url.pathname).toBe(doc.querySelector('link[rel="canonical"]').href);
    const section = doc.querySelector(`main ${url.hash}`);
    expect(section.querySelector('h2').textContent).toBe('Data licensing');
    const links = [...section.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toContain('https://www.flightradar24.com/terms-of-service');
    expect(links).toContain('https://aerodatabox.com/terms');
    expect(links).toContain('/fleet');
    expect(links).toContain('https://github.com/jonahberg/the-blue-board/blob/main/LICENSE');
  });

  it('about.html: names the builder as the footer does, and links the main sections', () => {
    const { doc, text } = mainText('about.html');
    expect(text).toContain('built for the United community by one person, Jonah Berg.');
    expect(doc.querySelector('main a[href="https://jonahberg.com"]')?.textContent).toBe('Jonah Berg');
    for (const href of ['/', '/hubs', '/fleet', '/news', '/newark', '/contact', '/privacy']) {
      expect(doc.querySelector(`main a[href="${href}"]`), href).not.toBeNull();
    }
  });
});
