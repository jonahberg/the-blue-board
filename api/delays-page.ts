// /delays — "United Airlines delays today" (vercel.json rewrites /delays here).
//
// The page is the static shell Astro builds (src/pages/delays-shell.astro → dist/delays-shell.html)
// through BaseLayout: the site's normal head, header, footer and bundled script, no inline script.
// This function serves THOSE bytes with the latest ops brief and the indexable head substituted in
// (src/lib/delays-page.js), so a search engine reads the brief as HTML. The brief is judged exactly
// as /api/brief serves it (briefResponseBody in api/brief.ts: only the cited facts, the 30-minute
// `stale` rule), so this page and the dashboard never disagree about what is current.
//
// Cost and safety, in the order the handler runs:
//   - GET and HEAD only; rate limited per IP; a 429 is never cached.
//   - Any query string → 308 to /delays BEFORE any read, so crawler-invented parameters cannot
//     split the CDN cache or cost a database read.
//   - The shell comes from this function's bundle (vercel.json `includeFiles`), else the deployed
//     /delays-shell fetched once per instance from the canonical origin (never a host taken from
//     the request), else a 307 to / — the live map.
//   - Exactly one bounded read of ops_briefs per CDN miss: `.limit(1)`, raced against a timeout,
//     and memoised for 30 s in the instance as api/brief.ts does. A failed or slow read renders with
//     the last row this instance read, judged by the same rule, or as "cannot confirm".
//   - It never 5xxes: a shell that stopped matching, or anything that throws, is a 307 to /.
//
// The CDN keeps a page with a fresh brief for 2 minutes (and serves it stale for up to 10 while it
// refreshes); a page that cannot confirm United's status for 30 s. The page script re-judges the
// brief's age on the reader's clock (src/scripts/delays-page.ts), so a copy served late, or left
// open in a tab, stops calling the brief current at the same 30 minutes the dashboard does.
//
// CSP: the substitutions change attribute values and the live slot's markup, and add no <script>;
// tests/delays-page-shell.test.js runs this handler on the built shell and checks the served bytes
// against vercel.json with the build's own hash check.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VercelRequest, VercelResponse } from './_types.js';
import { getQuery } from './_query.js';
import { createRateLimiter } from './_rate-limit.js';
import { loadLatestBrief, type BriefRow } from './_brief-store.js';
import { UNAVAILABLE_NOTE, briefResponseBody } from './brief.js';
import { DELAYS_PATH, DELAYS_SHELL_PATH, renderDelaysPage } from '../src/lib/delays-page.js';
import { SITE_URL } from '../src/lib/site.js';

const isRateLimited = createRateLimiter('delays-page', 60);

export const PAGE_CACHE_CONTROL = 'public, max-age=0, s-maxage=120, stale-while-revalidate=600';
export const UNCONFIRMED_CACHE_CONTROL = 'public, max-age=0, s-maxage=30';
export const REDIRECT_CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400';
/** The tier-2 shell fetch gives up after this long. */
export const SHELL_FETCH_TIMEOUT_MS = 3000;
/** The brief read gives up after this long; the page then renders as "cannot confirm". */
export const BRIEF_READ_TIMEOUT_MS = 2500;
const MEMO_TTL_MS = 30_000;

/** The columns briefResponseBody reads (api/brief.ts reads the same set). */
const COLUMNS = 'id, generated_at, checked_at, source, template_reason, tone, headline, items, traveler_note, headline_fact_ids, facts, verifier';
const SHELL_MARKER = 'data-dp-live';

let shellCache: string | null = null;
let shellFetchFailedAt = 0;
/** The last successful read, and when: served from for 30 s, and the fallback when a read fails. */
let lastRead: { at: number; row: BriefRow | null } | null = null;
let readTimeoutMs = BRIEF_READ_TIMEOUT_MS;

/** Test seams. */
export function __resetDelaysPageForTests(): void {
  shellCache = null;
  shellFetchFailedAt = 0;
  lastRead = null;
  readTimeoutMs = BRIEF_READ_TIMEOUT_MS;
}
export function __setBriefReadTimeoutForTests(ms: number): void {
  readTimeoutMs = ms;
}

function readShellFromBundle(): string | null {
  const candidates = [
    new URL('../dist/delays-shell.html', import.meta.url),
    join(process.cwd(), 'dist', 'delays-shell.html'),
  ];
  for (const path of candidates) {
    try {
      const html = readFileSync(path, 'utf8');
      if (html.includes(SHELL_MARKER)) return html;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

async function fetchShell(): Promise<string | null> {
  // One attempt per instance per minute: a broken origin must not turn every page into a fetch.
  if (Date.now() - shellFetchFailedAt < 60_000) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SHELL_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${SITE_URL}${DELAYS_SHELL_PATH}`, { signal: controller.signal, headers: { Accept: 'text/html' } });
    const html = res.ok ? await res.text() : '';
    if (html.includes(SHELL_MARKER)) return html;
  } catch {
    /* fall through */
  } finally {
    clearTimeout(timer);
  }
  shellFetchFailedAt = Date.now();
  return null;
}

/** The shell, from the cheapest tier that has it. */
export async function loadShell(): Promise<string | null> {
  if (shellCache) return shellCache;
  const html = readShellFromBundle() || (await fetchShell());
  if (html) shellCache = html;
  return html;
}

/**
 * The latest row: from the memo while it is under 30 s old, else ONE read of ops_briefs, bounded by
 * `readTimeoutMs`. `ok: false` when that read failed or timed out; `row` is then the last row this
 * instance read (or null), which the page judges by the same 30-minute rule as any other.
 */
async function latestRow(nowMs: number): Promise<{ ok: boolean; row: BriefRow | null }> {
  if (lastRead && nowMs - lastRead.at < MEMO_TTL_MS) return { ok: true, row: lastRead.row };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), readTimeoutMs);
  });
  try {
    const result = await Promise.race([loadLatestBrief<BriefRow>(COLUMNS), timeout]);
    if (result && result.ok) {
      lastRead = { at: nowMs, row: result.value };
      return { ok: true, row: result.value };
    }
    if (!result) console.warn(`delays-page: the brief read took longer than ${readTimeoutMs} ms`);
  } catch (e: any) {
    console.warn('delays-page: the brief read threw:', e?.message || e);
  } finally {
    clearTimeout(timer);
  }
  return { ok: false, row: lastRead?.row ?? null };
}

function redirect(res: VercelResponse, status: 307 | 308, location: string, cacheControl: string) {
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Location', location);
  return res.status(status).end();
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Allow', 'GET, HEAD');
      return res.status(405).send('Method not allowed');
    }
    if (isRateLimited(req)) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(429).send('Too many requests. Try again in a minute.');
    }

    // One address, one cache entry: no parameter is meaningful here, so any query (utm tags, a
    // crawler's guesses) goes to the bare page before anything is read.
    if (Object.keys(getQuery(req)).length > 0) return redirect(res, 308, DELAYS_PATH, REDIRECT_CACHE_CONTROL);

    const shell = await loadShell();
    // No shell at all: the live map answers the same question.
    if (!shell) return redirect(res, 307, '/', 'no-store');

    const nowMs = Date.now();
    const read = await latestRow(nowMs);
    const body = briefResponseBody(read.row, nowMs, read.ok ? undefined : UNAVAILABLE_NOTE);
    const page = renderDelaysPage(shell, body, nowMs);
    if (!page.ok) {
      // The shell stopped matching (an Astro upgrade reordered the head). The raw shell is noindex,
      // so serving it here would drop the page from search: say so in the logs and send the reader
      // to the live map instead.
      console.error(`delays-page: shell substitution failed (${page.missing.join(', ')})`);
      return redirect(res, 307, '/', 'no-store');
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', page.fresh && read.ok ? PAGE_CACHE_CONTROL : UNCONFIRMED_CACHE_CONTROL);
    return res.status(200).send(req.method === 'HEAD' ? '' : page.html);
  } catch (e: any) {
    console.error('delays-page: failed:', e?.message || e);
    try {
      return redirect(res, 307, '/', 'no-store');
    } catch {
      return undefined;
    }
  }
}
