// GET /api/alerts-confirm?t=<token> — the click in the confirmation email that IS the consent to
// disruption emails (confirmed opt-in, Dec 2026; api/_alert-confirm.ts sends the email).
//
//   1. GET only (405 otherwise); rate limited per IP; every answer is Cache-Control: no-store.
//   2. A token that is not 43 base64url characters never reaches the database.
//   3. Its sha-256 is looked up (disruption_alerts_token_hash, unique). Unknown → the expired page.
//   4. Already confirmed → the confirmed page (a second click lands where the first did; the hash is
//      kept for that). Otherwise the link must have been sent within 14 days → set disruption_alerts
//      and disruption_alerts_at, guarded by disruption_alerts = false so it is set once → the
//      confirmed page. Older, or a send that was given back (no sent time) → the expired page.
//   5. A database failure → 503 with a plain sentence; the link can be clicked again.
//
// Every answer is a 303 to one of two static pages (src/pages/alerts/, noindex, not in the sitemap)
// carrying nothing from the request, so it never reveals an address. One log line per click, with
// no token, hash or address:
//   alerts-confirm: confirmed | already confirmed | expired | unknown | failed (<step>: <code>)
//
// KNOWN LIMIT: mail scanners and link prefetchers issue GETs too, so a click proves the mailbox
// received the email, not that a person chose to confirm. The fix, if it is wanted, is a GET page
// whose button POSTs.

import type { VercelRequest, VercelResponse } from './_types.js';
import { createRateLimiter } from './_rate-limit.js';
import { getQuery } from './_query.js';
import { getSupabase } from './_supabase.js';
import { boundedQuery } from './_bounded.js';
import { hashConfirmToken } from './_alert-confirm.js';
import {
  ALERT_CONFIRMED_PATH,
  ALERT_EXPIRED_PATH,
  alertConfirmedColumns,
  confirmLinkLive,
  isConfirmTokenShape,
} from '../src/lib/alert-signup.js';

// 30 clicks per IP per hour: plenty for a person, nothing for guessing (the token space is 2^256).
const isRateLimited = createRateLimiter('alerts-confirm', 30, 60 * 60 * 1000);
const QUERY_TIMEOUT_MS = 3000;

function codeOf(error: { code?: string } | null | undefined): string {
  return String(error?.code ?? 'error').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 20) || 'error';
}

function redirect(res: VercelResponse, path: string) {
  res.setHeader('Location', path);
  return res.status(303).end();
}

function unavailable(res: VercelResponse, reason: string) {
  console.warn(`alerts-confirm: failed (${reason})`);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  return res.status(503).send('Something went wrong on our side. Please click the link again in a few minutes.');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  if (isRateLimited(req)) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.status(429).send('Too many tries. Please wait a while and click the link again.');
  }

  const t = getQuery(req).t;
  if (!isConfirmTokenShape(t)) {
    console.log('alerts-confirm: unknown');
    return redirect(res, ALERT_EXPIRED_PATH);
  }
  const hash = hashConfirmToken(t as string);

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
    if (!found.data) {
      console.log('alerts-confirm: unknown');
      return redirect(res, ALERT_EXPIRED_PATH);
    }
    if (found.data.disruption_alerts === true) {
      console.log('alerts-confirm: already confirmed');
      return redirect(res, ALERT_CONFIRMED_PATH);
    }
    if (!confirmLinkLive(found.data.disruption_alerts_confirm_sent_at)) {
      console.log('alerts-confirm: expired');
      return redirect(res, ALERT_EXPIRED_PATH);
    }

    const confirmed = (await boundedQuery(
      getSupabase()
        .from('waitlist')
        .update(alertConfirmedColumns())
        .eq('disruption_alerts_token_hash', hash)
        .eq('disruption_alerts', false),
      QUERY_TIMEOUT_MS,
    )) as { error: { code?: string } | null };
    if (confirmed.error) return unavailable(res, `confirm: ${codeOf(confirmed.error)}`);
    console.log('alerts-confirm: confirmed');
    return redirect(res, ALERT_CONFIRMED_PATH);
  } catch (e: any) {
    return unavailable(res, `threw ${String(e?.name ?? 'Error').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 30)}`);
  }
}
