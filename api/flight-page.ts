// The flight page, /flight/:ident (vercel.json rewrites it here as /api/flight-page?ident=…).
//
// Render the shell and the dated route record from one bounded archive read.
// Live estimates remain in the browser. No paid providers or extra board reads.
//
// One database read for the number in the page’s window (src/lib/flight-known.js). Only a clean
// miss needs two further checks in parallel: whether the archive is still being written and
// whether it covers the start of that window. With no row and a live, covering archive, the page
// can only say "we don't have this flight", so it is sent as the same page with `noindex, follow`
// and kept briefly. Any doubt (no client, an error, a slow answer, an archive that looks stale or
// incomplete) serves the page as before. A page for one leg (?from=…&to=…&date=…) is served as
// before without any of the reads: /api/flight also looks for a named leg on the boards.
//
// The shell is found in three tiers:
//   1. dist/flight.html from this function's own bundle (vercel.json `includeFiles`; the static
//      build runs before the functions are built, so the file exists when they are bundled);
//   2. the deployed /flight page, fetched once per instance from the canonical origin only (never a
//      host taken from the request);
//   3. failing both, a 307 to /flight?f=UA929 — the static shell, which reads the flight from the
//      query: the page still works, with the generic preview.
//
// CSP: the substitutions use escaped text and static markup. They add no
// <script>; the served page carries exactly the shell's inline scripts (none) and is covered by the
// same header. tests/flight-page-shell.test.js runs this handler on the built shell and checks it
// against vercel.json with the build's own hash check.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VercelRequest, VercelResponse } from './_types.js';
import { getQuery } from './_query.js';
import { createRateLimiter } from './_rate-limit.js';
import { boundedQuery, isDbTimeout } from './_bounded.js';
import { getSupabaseAdmin } from './_schedule-snapshots.js';
import { flightPagePath, parseFlightIdent } from '../src/lib/flight-page.js';
import { legQuery, parseLegPin } from '../src/lib/flight-leg.js';
import {
  ARCHIVE_WITNESS_FLIGHTS,
  archiveAliveSince,
  archiveCoveredRange,
  archiveWindowStart,
  createFlightKnownCheck,
  createLogLimiter,
  logMessage,
} from '../src/lib/flight-known.js';
import { renderFlightShell, renderMissingFlightShell } from '../src/lib/flight-page-seo.js';
import { SITE_URL } from '../src/lib/site.js';

const isRateLimited = createRateLimiter('flight-page', 60);

export const PAGE_CACHE_CONTROL = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400';
export const MISSING_CACHE_CONTROL = 'public, max-age=0, s-maxage=600';
/**
 * A number the archive has no row of: ten minutes at the CDN and no stale window, so a number that
 * starts flying is indexable again within this plus UNKNOWN_MEMO_MS (src/lib/flight-known.js).
 */
export const UNKNOWN_FLIGHT_CACHE_CONTROL = 'public, max-age=0, s-maxage=600';
/** The tier-2 fetch gives up after this long. */
export const SHELL_FETCH_TIMEOUT_MS = 3000;

let shellCache: string | null = null;
let shellFetchFailedAt = 0;

// Each read runs once, with no retry: by default the database client waits a second and retries a
// read that hit a network error, a 503 or a 520, which only ran into the 800 ms limit, so a failing
// database added 800 ms to every uncached flight page. Failing at once costs a page about nothing
// and logs the real cause. A database that does not answer at all still costs one page the 800 ms
// limit; the instance then skips the reads for a minute (NOT_ANSWERING_MS, src/lib/flight-known.js),
// so it costs one page per instance per minute, not every page. Each read's error line is written
// at most once a minute per instance, its message cut to one short line.
const errorLog = {
  number: createLogLimiter({ log: (line) => console.error(line) }),
  recent: createLogLimiter({ log: (line) => console.error(line) }),
  covered: createLogLimiter({ log: (line) => console.error(line) }),
};

/**
 * The page's own first read (api/flight.ts readHistory), bounded to 100 rows for the route summary: our
 * own table, never a provider. Null without settings.
 */
async function readArchiveRow(ident: string, nowMs: number, deadline: number) {
  const supabase = await getSupabaseAdmin();
  if (!supabase) return null;
  const answer = await boundedQuery<any>(
    supabase
      .from('flight_history')
      .select('service_date,origin,dest,outcome,sched_dep,dep_at,dep_basis')
      .eq('flight_no', ident)
      .gte('service_date', archiveWindowStart(nowMs))
      .order('service_date', { ascending: false })
      .limit(100)
      .retry(false),
    deadline - Date.now(),
  );
  if (answer?.error) errorLog.number.write(`flight-page: archive check failed for ${ident} (${logMessage(answer.error.message)}); served indexable`);
  return answer;
}

/**
 * One row for any of a fixed list of long-running daily flights (src/lib/flight-known.js) dated
 * `from` through `to`. The primary key serves it: one short range per listed number, stopping at
 * the first row. Null without settings.
 */
async function readListedRow(from: string, to: string | null, deadline: number) {
  const supabase = await getSupabaseAdmin();
  if (!supabase) return null;
  let query = supabase.from('flight_history').select('service_date').in('flight_no', ARCHIVE_WITNESS_FLIGHTS).gte('service_date', from);
  if (to) query = query.lte('service_date', to);
  return boundedQuery<any>(query.limit(1).retry(false), deadline - Date.now());
}

/** Whether the archive is still being written: a listed row since UTC today minus two days. */
async function readArchiveAlive(nowMs: number, deadline: number) {
  const answer = await readListedRow(archiveAliveSince(nowMs), null, deadline);
  if (answer?.error) errorLog.recent.write(`flight-page: archive-alive check failed (${logMessage(answer.error.message)}); served indexable`);
  return answer;
}

/** Whether the archive covers the page's window: a listed row near its start. */
async function readArchiveCovered(nowMs: number, deadline: number) {
  const { from, to } = archiveCoveredRange(nowMs);
  const answer = await readListedRow(from, to, deadline);
  if (answer?.error) errorLog.covered.write(`flight-page: archive-coverage check failed (${logMessage(answer.error.message)}); served indexable`);
  return answer;
}

const flightKnown = createFlightKnownCheck({
  read: readArchiveRow,
  readAlive: readArchiveAlive,
  readCovered: readArchiveCovered,
  warn: (message) => console.warn(message),
  timedOut: (answer) => isDbTimeout((answer as { error?: unknown } | null)?.error),
});

/** Test seams. */
export function __resetFlightPageForTests(): void {
  shellCache = null;
  shellFetchFailedAt = 0;
  flightKnown.reset();
  for (const limiter of Object.values(errorLog)) limiter.reset();
}

function readShellFromBundle(): string | null {
  const candidates = [
    new URL('../dist/flight.html', import.meta.url),
    join(process.cwd(), 'dist', 'flight.html'),
  ];
  for (const path of candidates) {
    try {
      const html = readFileSync(path, 'utf8');
      if (html.includes('data-flight-page')) return html;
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
    const res = await fetch(`${SITE_URL}/flight`, { signal: controller.signal, headers: { Accept: 'text/html' } });
    const html = res.ok ? await res.text() : '';
    if (html.includes('data-flight-page')) return html;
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

/** The query string the visitor came with, minus the rewrite's own `ident` (kept on a redirect). */
function carriedQuery(req: VercelRequest): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(getQuery(req))) {
    if (key === 'ident') continue;
    for (const v of Array.isArray(value) ? value : [value]) if (typeof v === 'string') params.append(key, v);
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).send('Method not allowed');
  }
  if (isRateLimited(req)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(429).send('Too many requests. Try again in a minute.');
  }

  const raw = getQuery(req).ident as unknown;
  const parsed = parseFlightIdent(raw);
  // The leg the address names (src/lib/flight-leg.js): kept through the redirect and on the card.
  const leg = parseLegPin(getQuery(req));
  const legQ = legQuery(leg);

  // ua929, UAL929, "UA 929" → one canonical address.
  if (parsed && !parsed.canonical) {
    res.setHeader('Cache-Control', PAGE_CACHE_CONTROL);
    res.setHeader('Location', `${flightPagePath(parsed.ident)}${carriedQuery(req)}`);
    return res.status(308).end();
  }

  const shell = await loadShell();
  if (!shell) {
    // Tier 3: the static page, told the flight by query. Short-lived, so a recovered shell wins.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Location', parsed ? `/flight?f=${parsed.ident}${legQ ? `&${legQ}` : ''}` : '/flight');
    return res.status(307).end();
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (!parsed) {
    // Not a flight number: the lookup page, honestly a 404, kept out of search.
    res.setHeader('Cache-Control', MISSING_CACHE_CONTROL);
    return res.status(404).send(renderMissingFlightShell(shell));
  }

  const rendered = renderFlightShell(shell, parsed.ident, leg);
  if (!rendered.ok) {
    // The shell stopped matching (an Astro upgrade reordered the head): say so in the logs and
    // serve the page with its generic head rather than a half-substituted one.
    console.error(`flight-page: shell substitution failed (${rendered.missing.join(', ')})`);
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
    return res.status(200).send(shell);
  }
  // A number the page has nothing for: the same page, kept out of search, briefly. Only a clean
  // "no row" answer with a live archive does this; a page for one leg never asks.
  const known = leg ? null : await flightKnown.check(parsed.ident);
  if (known === 'unknown') {
    const noindex = renderMissingFlightShell(rendered.html);
    if (noindex !== rendered.html) {
      res.setHeader('Cache-Control', UNKNOWN_FLIGHT_CACHE_CONTROL);
      return res.status(200).send(req.method === 'HEAD' ? '' : noindex);
    }
  }
  if (known === 'known' && req.method !== 'HEAD') {
    const archived = renderFlightShell(shell, parsed.ident, leg, flightKnown.rows(parsed.ident));
    if (archived.ok) rendered.html = archived.html;
  }
  // Keep the indexable shell on a timeout, but let the next visitor recover
  // the route history after five minutes instead of caching its absence for an hour.
  res.setHeader('Cache-Control', known === 'doubt' && flightKnown.coolingDown()
    ? 'public, max-age=0, s-maxage=300' : PAGE_CACHE_CONTROL);
  return res.status(200).send(req.method === 'HEAD' ? '' : rendered.html);
}
