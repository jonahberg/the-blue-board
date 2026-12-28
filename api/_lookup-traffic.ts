import { observeLookup } from './_traffic-policy.js';
import type { VercelRequest, VercelResponse } from './_types.js';
import { getClientIp } from './_rate-limit.js';
import { lookupProfile } from '../src/lib/lookup-traffic.js';

// Apply only at the metered boundary. Never gate HTML, Markdown, public flight
// data, cards, the live map, or sitemap discovery. Existing spend limits still
// apply to every interactive request. Client hints are not authentication.
const CRAWLER = /\b(?:googlebot|bingbot|applebot|duckduckbot|gptbot|oai-searchbot|chatgpt-user|claudebot|claude-searchbot|claude-user|perplexitybot|perplexity-user|meta-externalagent|facebookexternalhit|twitterbot|slackbot|discordbot|bytespider|ccbot|shapbot|exasearchbot|ahrefsbot|semrushbot)\b/i;
const PREFETCH = /\b(?:prefetch|prerender)\b/i;
type Request = Pick<VercelRequest, 'headers'>;
type Route = 'schedule' | 'flight-times' | 'fr24-flight' | 'aircraft-history';

// At most three addresses per route per warm instance. Rotate across BOTH
// observed profiles. A family on one network or a Watch list polling twenty
// flights from one device must never by itself trigger this check.
const BURST_WINDOW_MS = 90_000;

// Record denied arrivals too. The original window only remembers its first
// three admissions, so it reopens every 90s even during continuous rotation.
// Keep the most recent target per address, in arrival order, only in memory.
function createSweepCheck() {
  const windows = new Map<Route, Map<string, { at: number; subject: string }>>();
  return (route: Route, ip: string, subject: string, now: number) => {
    if (route === 'schedule' || !subject || process.env.FR24_SWEEP_GUARD === 'off') return false;
    const recent = windows.get(route) ?? new Map<string, { at: number; subject: string }>();
    windows.set(route, recent);
    for (const [address, sample] of recent) {
      if (now - sample.at >= BURST_WINDOW_MS) recent.delete(address);
    }
    recent.delete(ip);
    recent.set(ip, { at: now, subject });
    if (recent.size > 8) recent.delete(recent.keys().next().value!);
    return recent.size >= 5 && new Set(Array.from(recent.values(), entry => entry.subject)).size >= 4;
  };
}

export function createLookupGuard() {
  const sweeping = createSweepCheck();
  const windows = new Map<Route, Map<string, number>>();
  return (req: Request, route: Route, now = Date.now(), subject = '') => {
    const h: Request['headers'] = req.headers ?? {};
    const ua = String(h['user-agent'] ?? '');
    if (PREFETCH.test(String(h['sec-purpose'])) || PREFETCH.test(String(h.purpose))) return 'prefetch';
    if (CRAWLER.test(ua)) return 'crawler';
    const profile = lookupProfile(ua);
    if (!profile) return null;
    const sameOrigin = h['sec-fetch-site'] === 'same-origin';
    if (sameOrigin && h['x-board-lookup'] === 'interactive') return null;
    if (h['x-board-lookup'] === 'automated') return 'automation';
    const chromium = /"Chromium"\s*;\s*v="(\d+)"/i.exec(String(h['sec-ch-ua'] ?? ''));
    if (chromium && chromium[1] !== profile) return 'inconsistent-client';
    if (h['sec-fetch-site'] === 'cross-site') return 'cross-site';

    const ip = getClientIp(req);
    if (ip === 'unknown') return null;
    const recent = windows.get(route) ?? new Map<string, number>();
    windows.set(route, recent);
    for (const [address, at] of recent) if (now - at >= BURST_WINDOW_MS) recent.delete(address);
    // Preserve the original decision and counters. Never spend a fresh slot
    // just because a sustained sweep outlasted the first three admissions.
    const sweep = sweeping(route, ip, subject, now);
    if (recent.has(ip)) return null;
    if (recent.size >= 3) return 'burst';
    if (sweep) return 'sweep';
    recent.set(ip, now);
    return null;
  };
}

const classify = createLookupGuard();

export function storedOnly(req: Request, res: VercelResponse, route: Route, subject = ''): boolean {
  if (process.env.FR24_CRAWLER_GUARD === 'off') return false;
  const existing = classify(req, route, Date.now(), subject);
  const restrict = observeLookup(req, route, existing, subject);
  const reason = existing || (restrict ? 'corroborated' : null);
  if (!reason) return false;
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Board-Lookup-Policy', 'stored-only');
  console.info('lookup stored-only', route, reason);
  return true;
}
