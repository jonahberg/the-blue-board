// The privacy page says what the code stores, and only that (Dec 2026).
//
// It used to say the only personal data the site collects is an email signup, while turning on
// background flight alerts stores the browser's push address, its two keys and the watched flights
// (api/push-subscribe.ts → watch_subscriptions), delivered through the browser maker's push service
// (api/_push-endpoint.ts). It named Vercel Speed Insights, which the site no longer loads, and left
// out that a donor's display name is emailed to the owner (api/stripe-webhook.ts → _payment-alert.ts).
// The guards at the bottom tie the page's words to the code, so a change there brings this page up.
import { readFileSync, readdirSync } from 'node:fs';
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

/** Every source file under `dir` (relative to the repo root), recursively. */
function sourceFiles(dir) {
  return readdirSync(new URL(`../${dir}/`, import.meta.url), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(rel);
    return /\.(ts|tsx|js|astro)$/.test(entry.name) ? [rel] : [];
  });
}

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
  });

  // Dec 2026 review: the dashboard sends the request and swallows a failure (src/app/state/watch.tsx),
  // so the page says what is true: removing the last flight sends a request to delete the record.
  it('says removing flights sends the site a request, not that the record is gone', () => {
    expect(text).toContain('sends a request to delete the record');
    expect(text).not.toMatch(/removing the last one[^.]*deletes the record/);
  });

  // True today (any failed send counts) and after the planned change (only sends that can never
  // work count; a busy push service never removes a record).
  it('words removal on failed sends so it holds while that rule changes', () => {
    expect(text).toContain('no longer valid');
    expect(text).toContain('repeatedly cannot be delivered');
    expect(text).not.toContain('several failed sends in a row');
  });

  it('explains the separate connection opt-in and how to turn it off', () => {
    expect(text).toContain('both routes and scheduled departure times');
    expect(text).toContain('your selected connection alert or a pending request to turn it off');
    expect(text).toContain('Turn off connection alert');
  });

  it('says the IP address limits calls to the data endpoints, in memory, and is not kept', () => {
    expect(text).toContain("to limit how often one visitor can call the site's data endpoints");
    expect(text).toContain('our code does not log or store it');
    expect(text).not.toContain('rate-limit signups');
  });

  it('names the services your browser loads map and radar tiles from directly', () => {
    expect(text).toContain('CARTO');
    expect(text).toContain('Iowa Environmental Mesonet at Iowa State University');
    expect(text).toContain('Cloudflare');
    expect(text).toMatch(/directly from your browser[^.]*IP address/);
  });

  it('says what the site keeps in your browser, and that clearing site data removes it', () => {
    for (const thing of ['your watch list', 'your home hub', 'flights you have opened', 'tips, prompts and news items',
      'seen, dismissed, tapped or answered',
      'whether you have signed up for email', 'copies of pages and data',
      'whether the page has already reloaded itself once in this tab after a file failed to load']) {
      expect(text, thing).toContain(thing);
    }
    expect(text).toContain("Clearing this site's data in your browser removes all of it");
  });

  // Dec 2026: after the last flight is removed, the browser keeps the record's address until the
  // request to delete it is settled, and sends it again on later visits (src/lib/push-delete.js).
  it('says the browser keeps the record\'s address after the last flight is removed, and for how long', async () => {
    const { OWED_DELETE_MAX_MS } = await import('../src/lib/push-delete.js');
    expect(OWED_DELETE_MAX_MS).toBe(30 * 24 * 3600e3);
    expect(text).toContain(
      'After you remove your last watched flight, it also keeps the address of your flight-alert record until the site confirms it has deleted the record or you watch a flight again; otherwise your browser drops it on your first visit after 30 days.',
    );
    expect(text).not.toMatch(/flight-alert record[^.]*days at most/);
    expect(text).toContain(
      'sends a request to delete the record; if that request does not get through, your browser sends it again each time you open the site or come back to its tab, for up to 30 days.',
    );
  });

  it('says when it was last updated, beside when it took effect', () => {
    expect(text).toContain('Effective November 10, 2026');
    expect(text).toContain('Last updated December 31, 2026');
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
    const upsert = /const row = \{([\s\S]*?)\};[\s\S]*?\.upsert\(row,/.exec(api)?.[1] ?? '';
    const columns = [...upsert.matchAll(/^\s*([a-z_0-9]+)\s*[:,]/gm)].map((m) => m[1]);
    // last_seen_at and failed_count are the record's own bookkeeping, not anything about the visitor.
    expect(columns).toEqual(['endpoint', 'p256dh', 'auth', 'watches', 'last_seen_at', 'failed_count']);
  });

  it('alerts go only to the four push services the page names', () => {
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

  it('the IP address is held in memory by the rate limits and never logged or stored', () => {
    const apiFiles = sourceFiles('api');
    const readers = apiFiles.filter((f) => /x-real-ip|x-forwarded-for/.test(read(f))).sort();
    // The shared limiter and the two endpoints with their own: each keeps a Map in memory.
    expect(readers).toEqual(['api/_rate-limit.ts', 'api/flight-times.ts', 'api/fr24-flight.ts']);
    for (const f of readers) {
      const src = read(f);
      expect(src, f).toMatch(/new Map/);
      expect(src, f).not.toMatch(/\.(insert|upsert)\(/);
      expect(src, f).not.toMatch(/console\.\w+\([^)]*\bip\b/);
    }
    // Most of the data endpoints use the shared limiter.
    expect(apiFiles.filter((f) => /createRateLimiter\(['"]/.test(read(f))).length).toBeGreaterThan(15);
  });

  // Dec 2026 review: the page said "briefly", and the email sign-up limit counts a whole hour. The
  // page names every window the limits use, read from the code, so it cannot fall behind a longer one.
  it('says how long the IP address is held, from the limit windows in the code', () => {
    const ms = (expr) => expr.split('*').reduce((product, n) => product * Number(n.trim().replace(/_/g, '')), 1);
    const windows = new Set();
    for (const f of sourceFiles('api')) {
      const src = read(f);
      // createRateLimiter(name, max[, windowMs]): 60 s when no window is given (api/_rate-limit.ts).
      for (const call of src.matchAll(/createRateLimiter\(\s*'[^']+'\s*,\s*\d+\s*(?:,\s*([\d_\s*]+))?\)/g)) {
        windows.add(call[1] ? ms(call[1]) : 60_000);
      }
      // The two endpoints with their own limiter count back from now.
      if (/rateLimitByIp/.test(src)) for (const m of src.matchAll(/ipLog\[0\] < now - ([\d_]+)/g)) windows.add(ms(m[1]));
    }
    expect(read('api/_rate-limit.ts')).toMatch(/windowMs: number = 60_000/);
    const words = (w) => (w % 3_600_000 === 0
      ? (w === 3_600_000 ? 'the last hour' : `the last ${w / 3_600_000} hours`)
      : (w === 60_000 ? 'the last minute' : `the last ${w / 60_000} minutes`));
    expect([...windows].sort((a, b) => a - b).map(words)).toEqual(['the last minute', 'the last hour']);
    const sentence = /Your IP address[^.]*\.[^.]*\./.exec(text)?.[0] ?? '';
    for (const w of windows) expect(sentence, words(w)).toContain(words(w));
    expect(sentence).not.toContain('briefly');
    // After its window it goes at the next cleanup pass or with the instance: each limiter deletes it.
    for (const f of ['api/_rate-limit.ts', 'api/flight-times.ts', 'api/fr24-flight.ts']) {
      expect(read(f), f).toMatch(/if \(!v\.length\) \w+\.delete\(k\)/);
    }
  });

  // The per-address limit on paid flight-summary lookups (api/_cost-state.ts) would keep an address
  // with its count until the UTC day changes, far longer than the windows above. It is off unless
  // FR24_SUMMARY_PER_CLIENT_DAILY_CAP is set, so the address paragraph above stays true.
  it('the per-address limit on flight-summary calls is off by default', async () => {
    const saved = process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP;
    delete process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP;
    try {
      const { getFr24SummaryPerClientDailyCap } = await import('../api/_cost-state.ts');
      expect(
        getFr24SummaryPerClientDailyCap(),
        "A default above zero keeps visitors' addresses in server memory for a UTC day; the privacy page's address paragraph must say so first.",
      ).toBe(0);
    } finally {
      if (saved !== undefined) process.env.FR24_SUMMARY_PER_CLIENT_DAILY_CAP = saved;
    }
  });

  it('the third parties the page names are every outside host the content security policy lets a page load', () => {
    const vercel = JSON.parse(read('vercel.json'));
    const csp = vercel.headers.flatMap((rule) => rule.headers).find((h) => h.key === 'Content-Security-Policy').value;
    const outside = [...new Set(csp.match(/https:\/\/[^\s;]+/g))].filter((h) => h !== 'https://theblueboard.co').sort();
    // If this list changes, the page's "directly from your browser" paragraph has to change with it.
    expect(outside).toEqual(['https://*.basemaps.cartocdn.com', 'https://iem.weather.im', 'https://va.vercel-scripts.com']);
    // The map code is what loads the two tile services the page names.
    expect(read('src/lib/basemap.js')).toContain('https://{s}.basemaps.cartocdn.com/');
    expect(read('src/app/map/basemap.ts')).toContain('https://iem.weather.im/');
    // The analytics script is Vercel's (already named on the page), served from the site itself.
    expect(read('src/components/VercelAnalytics.astro')).toContain('src="/_vercel/insights/script.js"');
  });

  it('the browser storage the page describes is every key the site writes', async () => {
    const { STORAGE_KEYS } = await import('../src/app/state/storage.ts');
    // If a key is added, the page's "In your browser" paragraph has to say what it holds.
    expect(Object.values(STORAGE_KEYS).sort()).toEqual([
      'bb-bmac-dismissed', 'bb-bmac-tapped', 'bb-onboarded', 'bb-visited', 'bb_donate_prompt', 'bb_email_prompt',
      'bb_home_airport', 'bb_live_tools_v1', 'bb_onboarding_dismissed', 'bb_push_connection', 'bb_push_delete_owed', 'bb_push_prompted', 'bb_reg_ledger_v1',
      'bb_sched_preload_ts', 'bb_tips_dismissed', 'bb_waitlist_dismissed', 'bb_waitlist_submitted',
      'bb_watched_flights', 'news_dismissed_slug', 'watchedFlights',
    ]);
    expect(text).toContain('whether you hide the trip tools on the live map');
    // Other local keys live with the features that own them.
    const { SAVED_ROUTES_KEY } = await import('../src/lib/saved-routes.js');
    expect(SAVED_ROUTES_KEY).toBe('bb-saved-routes');
    expect(text).toContain('routes you choose to save stay in this browser');
    const { VISIT_DAYS_KEY } = await import('../src/lib/visit-depth');
    expect(VISIT_DAYS_KEY).toBe('bb_activity_days');
    expect(text).toContain('30 days you opened the dashboard');
    expect(text).toContain('distinct flight numbers and aircraft registrations in memory');
    const { FLIGHT_COUNT_STORAGE_KEY } = await import('../src/lib/usage-count.js');
    expect(FLIGHT_COUNT_STORAGE_KEY).toBe('bb_flights_opened');
    const { swapStorageKey } = await import('../src/lib/schedule-load.js');
    expect(swapStorageKey('ORD', 'departures', 1)).toBe('bb_sched_ORD_departures_1');
    // In session storage: whether this tab has already reloaded once after a file failed to load.
    const { CHUNK_RELOAD_KEY } = await import('../src/lib/chunk-reload.js');
    expect(CHUNK_RELOAD_KEY).toBe('bb_chunk_reload');
    // The service worker's caches: copies of pages and data.
    expect(read('public/sw.js')).toMatch(/const CACHE_PREFIX = 'blueboard-';/);
    // Every file that writes browser storage, so a new writer brings this test (and the page) up.
    const writers = sourceFiles('src').filter((f) => /\.setItem\(|\bwriteString\(|\bwriteJson\(/.test(read(f)));
    expect(writers.sort()).toEqual([
      'src/app/features/BmacToast.tsx', 'src/app/features/NewsBanner.tsx', 'src/app/features/Onboarding.tsx',
      'src/app/features/SupportStrip.tsx', 'src/app/features/TipStrip.tsx', 'src/app/features/WaitlistDialog.tsx',
      'src/app/features/WaitlistStrip.tsx', 'src/app/state/feed.tsx', 'src/app/state/schedule.tsx',
      'src/app/state/storage.ts', 'src/app/state/watch.tsx', 'src/app/views/live/TripTools.tsx',
      'src/lib/chunk-reload.js', 'src/lib/engagement.js',
      'src/lib/equipment-swaps.js',
      'src/lib/home-airport.js', 'src/lib/saved-routes.js', 'src/lib/usage-count.js', 'src/lib/visit-depth.ts', 'src/lib/watch-utils.js',
    ]);
  });
});
