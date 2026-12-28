// Server only. Reduce inputs to categories before queueing a write. No raw
// addresses, user agents, referrers, query strings, session IDs or cookies.
import { waitUntil } from '@vercel/functions';
import { lookupProfile } from './lookup-traffic.js';

export type Surface = 'home' | 'flight' | 'content' | 'discovery' | 'schedule' | 'flight-times' | 'aircraft-history' | 'fr24-flight' | 'live-position';
export function namedAgent(ua: string) {
  if (/\b(googlebot|bingbot|applebot|duckduckbot|yandexbot|baiduspider)\b/i.test(ua)) return 'search';
  if (/\b(gptbot|oai-searchbot|chatgpt-user|claudebot|claude-searchbot|claude-user|perplexitybot|perplexity-user|meta-externalagent|ccbot|bytespider)\b/i.test(ua)) return 'ai';
  if (/bot\b|crawler|spider|facebookexternalhit|slackbot/i.test(ua)) return 'other-bot';
  return '';
}

export function count(surface: Surface, audience: string, signal: string, subject = '', credits = 0) {
  try {
    if (process.env.VERCEL_ENV !== 'production' || process.env.BOARD_TELEMETRY === 'off') return;
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!base || !key) return;
    const id = /^(UA\d{1,4}|N\d[A-Z0-9]{0,4})$/.test(subject) ? subject : '';
    const write = fetch(base + '/rest/v1/rpc/record_board_traffic', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1600),
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_surface: surface, p_audience: audience, p_signal: signal,
        p_subject: id, p_credits: credits }),
    }).then(r => { if (!r.ok) console.warn('Traffic counter unavailable', r.status); })
      .catch(() => undefined);
    waitUntil(write);
  } catch { /* Never hold up, change, or fail a response for diagnostics. */ }
}

export function pageObservation(url: URL, headers: Headers) {
  const path = url.pathname;
  const flight = /^\/flight\/(UA\d{1,4})\/?$/i.exec(path);
  const discovery = /^\/(?:sitemap(?:-flights)?\.xml|news-sitemap\.xml|llms(?:-full)?\.txt)$/.test(path);
  if (!discovery && !flight && /\.[^/]+$/.test(path)) return;
  const surface: Surface = discovery ? 'discovery' : flight ? 'flight' : path === '/' ? 'home' : 'content';
  const ua = headers.get('user-agent') || '';
  const profile = lookupProfile(ua);
  const referral = headers.get('referer') || '';
  const active = headers.get('sec-fetch-user') === '?1';
  const audience = namedAgent(ua) || (/prefetch|prerender/i.test(headers.get('sec-purpose') || headers.get('purpose') || '')
    ? 'prefetch' : active ? 'activated' : profile ? 'profile' : 'unknown');
  const signal = url.searchParams.has('watch') ? 'watch-link'
    : /^https?:\/\/(?:www\.)?(?:google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com)\//i.test(referral) ? 'search-referral'
    : /^https?:\/\/(?:www\.)?(?:chatgpt\.com|perplexity\.ai|claude\.ai|gemini\.google\.com)\//i.test(referral) ? 'ai-referral'
    : headers.get('sec-fetch-site') === 'same-origin' ? 'internal'
    : headers.get('sec-fetch-site') === 'cross-site' ? 'external' : 'direct-unknown';
  return { surface, audience, signal, subject: audience === 'profile' ? flight?.[1].toUpperCase() : undefined };
}

export function observePage(url: URL, request: Request) {
  try {
    if (request.method !== 'GET' || process.env.VERCEL_ENV !== 'production') return;
    const p = pageObservation(url, request.headers);
    if (p) count(p.surface, p.audience, p.signal, p.subject);
  } catch { /* Even malformed navigation metadata is optional. */ }
}
