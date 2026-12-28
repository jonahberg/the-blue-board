import { getQuery } from '../_query.js';
import { timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '../_types.js';
import { createRateLimiter } from '../_rate-limit.js';
import { getSupabaseAdmin } from '../_schedule-snapshots.js';
import { policyMode } from '../_traffic-policy.js';
import { getFr24SummaryDailyCap } from '../_cost-state.js';
import { shell } from '../_traffic-shell.js';

// Bound both credential checks and report reads. One dashboard view
// normally sends two authenticated requests. Do not charge a Basic challenge.
const limited = createRateLimiter('ops-traffic-auth', 40);
export function authorized(header?: string) {
  const password = process.env.BOARD_TRAFFIC_PASSWORD;
  if (!password || password.length < 32 || !header?.startsWith('Basic ')) return false;
  const actual = Buffer.from(header.slice(6), 'base64');
  const expected = Buffer.from('board:' + password);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Vary', 'Authorization, Accept');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  if (req.method !== 'GET') return res.status(405).end();
  if (req.headers.authorization && limited(req)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).end();
  }
  if (!authorized(req.headers.authorization)) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Blue Board Operations"');
    return res.status(401).end();
  }
  // No private data inside HTML, even with an older offline navigation cache.
  if (req.headers.accept !== 'application/json') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(shell);
  }
  const requested = getQuery(req).hours;
  const hours = [1, 24, 48, 168].find(n => String(n) === requested) ?? 48;
  try {
    const db = await getSupabaseAdmin();
    if (db) {
      const { data, error } = await db.rpc('board_traffic_report', { p_hours: hours })
        .abortSignal(AbortSignal.timeout(5000));
      if (data && !error) return res.status(200).json({
        ...data, hours, mode: policyMode(), cap: getFr24SummaryDailyCap(),
        guard: process.env.FR24_CRAWLER_GUARD !== 'off',
        enabled: process.env.BOARD_TELEMETRY !== 'off', asOf: Date.now(),
      });
    }
  } catch { /* Never reflect database errors or secrets. */ }
  return res.status(503).json({ error: 'Traffic report unavailable' });
}
