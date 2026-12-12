// The privacy page says what the code stores, and only that (Dec 2026).
//
// It used to say the only personal data the site collects is an email signup, while turning on
// background flight alerts stores the browser's push address, its two keys and the watched flights
// (api/push-subscribe.ts → watch_subscriptions), delivered through the browser maker's push service
// (api/_push-endpoint.ts). It named Vercel Speed Insights, which the site no longer loads, and left
// out that a donor's display name is emailed to the owner (api/stripe-webhook.ts → _payment-alert.ts).
// The guards at the bottom tie the page's words to the code, so a change there brings this page up.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { DESCRIPTION_MAX } from '../src/lib/page-seo.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const source = read('src/pages/privacy.astro');
/** The page's words as a reader gets them: tags out, entities and whitespace collapsed. */
const text = source
  .replace(/^---[\s\S]*?---/, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(?:ldquo|rdquo);/g, '"')
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ');

describe('privacy page', () => {
  it('no longer says an email signup is the only personal data the site keeps', () => {
    expect(text).not.toContain('is what you give us when you sign up for email updates');
    expect(text).toMatch(/background (?:flight )?alerts/);
  });

  it('says what flight alerts store, who delivers them, and how the record is removed', () => {
    expect(text).toContain('push address');
    expect(text).toContain('two keys');
    expect(text).toContain('flight numbers you watch');
    for (const maker of ['Google', 'Apple', 'Mozilla', 'Microsoft']) expect(text, maker).toContain(maker);
    // Opera and Samsung Internet use Google's service (api/_push-endpoint.ts): it is not always the
    // browser's own maker that runs it.
    expect(text).not.toContain('company that makes the browser');
    expect(text).toContain('when you added each flight');
    expect(text).toContain('Watched flights');
    expect(text).toContain('Clear all');
    expect(text).toContain('deletes the record');
  });

  it('says a donor display name reaches the owner by email', () => {
    expect(text).toMatch(/emails? the site's owner[^.]*display name/);
  });

  it('names no analytics service the site no longer loads', () => {
    expect(source).not.toContain('Speed Insights');
  });

  it('keeps its meta description within the search-snippet limit', () => {
    const description = /const description =\s*\n?\s*"([^"]+)"/.exec(source)?.[1];
    expect(description).toBeTruthy();
    expect(description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(description).toContain('flight alerts');
  });
});

describe('privacy page: the code it describes', () => {
  it('a flight-alert record holds the push address, its two keys and the watches, nothing else', () => {
    const api = read('api/push-subscribe.ts');
    const upsert = /\.upsert\(\s*\{([\s\S]*?)\}\s*,\s*\{ onConflict/.exec(api)?.[1] ?? '';
    const columns = [...upsert.matchAll(/^\s*([a-z_0-9]+)\s*[:,]/gm)].map((m) => m[1]);
    // last_seen_at and failed_count are the record's own bookkeeping, not anything about the visitor.
    expect(columns).toEqual(['endpoint', 'p256dh', 'auth', 'watches', 'last_seen_at', 'failed_count']);
  });

  it('alerts go only to the four browser makers\' push services the page names', () => {
    const hosts = read('api/_push-endpoint.ts');
    for (const host of ['fcm.googleapis.com', '.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com']) {
      expect(hosts, host).toContain(`'${host}'`);
    }
  });

  it('the watch panel still has the controls the page tells readers to use', () => {
    const panel = read('src/app/shell/WatchPanel.tsx');
    expect(panel).toContain('<SheetTitle>Watched flights</SheetTitle>');
    expect(panel).toMatch(/>\s*Remove\s*</);
    expect(panel).toMatch(/>\s*Clear all\s*</);
  });

  it('the payment alert carries the display name and never the email address', () => {
    expect(read('src/lib/payment-alert.js')).toContain("['Name to show'");
    expect(read('api/stripe-webhook.ts')).toContain('NEVER stored, logged or emailed: the email');
  });
});
