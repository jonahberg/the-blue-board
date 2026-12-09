// ═══ TRUST PAGES: /about AND /contact ═══
// The two pages the "Is Agentic" audit (is-agentic.com, Dec 2026) looked for beside /privacy
// under "Trust anchor pages": real /about, /contact and /privacy pages with at least 500
// characters of content each. Their copy is written out in src/pages/about.astro and
// src/pages/contact.astro, and every sentence there restates something the site already said
// (llms.txt, the dashboard's About dialog and Sources tab, the privacy page, the homepage
// Organization JSON-LD).
//
// What lives here is what the two pages share with the rest of the site and must not drift
// from it: their head copy, the contact details the homepage Organization node publishes, and
// the page-level schema.org nodes. Those name the homepage's Organization and WebSite by `@id`
// and carry their type, name and url beside it, as the NewsArticle publisher does: the full
// nodes are emitted on the homepage only, so a bare `@id` would point at nothing on this page.

import { SITE_URL } from './site.js';

/** The homepage Organization node's `@id` (src/lib/home-seo.js). */
export const ORGANIZATION_ID = `${SITE_URL}/#organization`;
/** The homepage WebSite node's `@id`. */
export const WEBSITE_ID = `${SITE_URL}/#website`;

/** The one public address: the Organization's email, the privacy page, every email footer. */
export const CONTACT_EMAIL = 'hello@theblueboard.co';

/**
 * City level only, as the Organization's PostalAddress gives it (Los Angeles, CA, US).
 * Never a street address.
 */
export const CONTACT_CITY = 'Los Angeles, California';

/**
 * Head copy and schema.org type for each page. Titles stay within 65 characters and
 * descriptions within 160 (tests/seo-lengths.test.js checks the built pages).
 */
export const TRUST_PAGES = Object.freeze({
  about: Object.freeze({
    path: '/about',
    schemaType: 'AboutPage',
    title: 'About | The Blue Board',
    description:
      'The Blue Board is a free, independent United Airlines operations dashboard built by one '
      + 'person. Who it is for, where its data comes from, how it is paid for.',
  }),
  contact: Object.freeze({
    path: '/contact',
    schemaType: 'ContactPage',
    title: 'Contact | The Blue Board',
    description:
      `Email ${CONTACT_EMAIL} with bug reports, data corrections, feature requests or press `
      + 'questions. Not affiliated with United Airlines, Inc.',
  }),
});

/**
 * The page's own schema.org node: an AboutPage or ContactPage that is part of the site and is
 * about the Organization. No Person node: tests/author-credit.test.js pins the exact shape of
 * every Person on every built page, and the homepage already carries the founder.
 *
 * @param {'about' | 'contact'} key
 * @returns {Record<string, unknown>}
 */
export function trustPageJsonLd(key) {
  const page = TRUST_PAGES[key];
  if (!page) throw new Error(`trustPageJsonLd: unknown page "${key}"`);
  const url = `${SITE_URL}${page.path}`;
  return {
    '@context': 'https://schema.org',
    '@type': page.schemaType,
    '@id': `${url}#webpage`,
    url,
    name: page.title,
    description: page.description,
    isPartOf: { '@type': 'WebSite', '@id': WEBSITE_ID, name: 'The Blue Board', url: SITE_URL },
    about: { '@type': 'Organization', '@id': ORGANIZATION_ID, name: 'The Blue Board', url: SITE_URL },
    inLanguage: 'en-US',
  };
}
