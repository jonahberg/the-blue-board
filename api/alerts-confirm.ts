// POST /api/alerts-confirm { token } — the press of "Yes, email me" on the confirm page
// (src/pages/alerts/confirm.astro, src/scripts/alert-confirm.ts) that IS the consent to disruption
// emails (confirmed opt-in, Dec 2026; api/_alert-confirm.ts sends the email that links there).
//
// WHY A PRESS, NOT A CLICK. Mail scanners and link previewers open the links in an email. The email
// therefore links to a static page, and only that page's button, by POSTing the token here,
// confirms. A GET is refused (405) whatever it carries, so opening a link can never confirm.
//
//   1. POST only (OPTIONS answers the preflight); the same origin allow-list as api/waitlist.ts
//      (api/_allowed-origin.ts); rate limited per IP; every answer is Cache-Control: no-store.
//   2. A token that is not 43 base64url characters never reaches the database: { status: 'expired' }.
//   3. Its sha-256 is looked up (disruption_alerts_token_hash, unique). Unknown → expired.
//   4. Already confirmed → { status: 'confirmed' } (a repeat press answers the same; the hash is
//      kept for that). Otherwise the email must have been sent within 14 days → set
//      disruption_alerts and disruption_alerts_at, guarded by disruption_alerts = false so it is set
//      once → confirmed. Older, or a send that was given back (no sent time) → expired.
//   5. A database failure → 503 { status: 'error' }; the page says to try again.
//
// The answer carries nothing but that status, so it never reveals an address. One log line per
// press, with no token, hash or address:
//   alerts-confirm: confirmed | already confirmed | expired | unknown | failed (<step>: <code>)

import type { VercelRequest, VercelResponse } from './_types.js';
import { createRateLimiter } from './_rate-limit.js';
import { isAllowedOrigin } from './_allowed-origin.js';
import { getSupabase } from './_supabase.js';
import { boundedQuery } from './_bounded.js';
import { hashConfirmToken } from './_alert-confirm.js';
import { alertConfirmedColumns, confirmLinkLive, isConfirmTokenShape } from '../src/lib/alert-signup.js';

// 30 presses per IP per hour: plenty for a person, nothing for guessing (the token space is 2^256).
const isRateLimited = createRateLimiter('alerts-confirm', 30, 60 * 60 * 1000);
const QUERY_TIMEOUT_MS = 3000;

function codeOf(error: { code?: string } | null | undefined): string {
  return String(error?.code ?? 'error').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 20) || 'error';
}

/** The token from the JSON body (parsed by the platform, or a string when it was not). */
function tokenOf(body: unknown): unknown {
  let parsed: unknown = body;
  if (typeof body === 'string') {
    try {
      parsed = JSON.parse(body);
    } catch {
      return undefined;
    }
  }
  return parsed && typeof parsed === 'object' ? (parsed as { token?: unknown }).token : undefined;
}

function answer(res: VercelResponse, status: 'confirmed' | 'expired', line: string) {
  console.log(`alerts-confirm: ${line}`);
  return res.status(200).json({ status });
}

function unavailable(res: VercelResponse, reason: string) {
  console.warn(`alerts-confirm: failed (${reason})`);
  return res.status(503).json({ status: 'error' });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const origin = req.headers?.origin || '';
  const allowed = isAllowedOrigin(typeof origin === 'string' ? origin : '');

  if (req.method === 'OPTIONS') {
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });
    res.setHeader('Access-Control-Allow-Origin', origin as string);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!allowed) return res.status(403).json({ error: 'Forbidden' });
  res.setHeader('Access-Control-Allow-Origin', origin as string);

  if (isRateLimited(req)) return res.status(429).json({ status: 'error' });

  const token = tokenOf(req.body);
  if (!isConfirmTokenShape(token)) return answer(res, 'expired', 'unknown');
  const hash = hashConfirmToken(token as string);

  try {
    const found = (await boundedQuery(
      getSupabase()
        .from('waitlist')
        .select('disruption_alerts, disruption_alerts_confirm_sent_at')
        .eq('disruption_alerts_token_hash', hash)
        .maybeSingle(),
      QUERY_TIMEOUT_MS,
    )) as {
      data: { disruption_alerts?: boolean | null; disruption_alerts_confirm_sent_at?: string | null } | null;
      error: { code?: string } | null;
    };
    if (found.error) return unavailable(res, `lookup: ${codeOf(found.error)}`);
    if (!found.data) return answer(res, 'expired', 'unknown');
    if (found.data.disruption_alerts === true) return answer(res, 'confirmed', 'already confirmed');
    if (!confirmLinkLive(found.data.disruption_alerts_confirm_sent_at)) return answer(res, 'expired', 'expired');

    const confirmed = (await boundedQuery(
      getSupabase()
        .from('waitlist')
        .update(alertConfirmedColumns())
        .eq('disruption_alerts_token_hash', hash)
        .eq('disruption_alerts', false),
      QUERY_TIMEOUT_MS,
    )) as { error: { code?: string } | null };
    if (confirmed.error) return unavailable(res, `confirm: ${codeOf(confirmed.error)}`);
    return answer(res, 'confirmed', 'confirmed');
  } catch (e: any) {
    return unavailable(res, `threw ${String(e?.name ?? 'Error').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 30)}`);
  }
}
