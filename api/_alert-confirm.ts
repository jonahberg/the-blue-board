// The confirmation email for disruption emails (confirmed opt-in, Dec 2026).
//
// The public form never enrols anyone (api/waitlist.ts). A signup that asks gets this email; its link
// opens /alerts/confirm, and the press of that page's button (a POST to api/alerts-confirm.ts) is the
// consent. Opening the link alone confirms nothing, so a mail scanner or previewer cannot. The token is 32 random bytes; only its sha-256 hex
// is stored (waitlist.disruption_alerts_token_hash), so the table alone can never confirm anyone. A
// newer confirmation replaces the hash, so only the newest link works.
//
// ONE A DAY PER ADDRESS, EVEN UNDER CONCURRENCY. `sendAlertConfirmation` first CLAIMS the row with a
// guarded update that stores the new hash and disruption_alerts_confirm_sent_at = now, only where the
// address is not confirmed and the sent time is still what the caller read (null, or older than
// 24 h). Two requests racing for the same address: one claim matches, the other changes nothing and
// sends nothing. A failed or timed-out send gives the slot back (confirm_sent_at null, guarded by the
// hash), so the hourly job sends it later.
//
// The caller checks the daily email cap (api/_email-cap.ts) first. This module logs nothing; it
// returns what happened, and its reasons never hold the address, the token or the hash.

import { createHash, randomBytes } from 'node:crypto';
import type { CreateEmailResponse } from 'resend';

import { boundedQuery, withinBudget } from './_bounded.js';
import { buildEmailFooterHtml, listUnsubscribeHeaders } from './_email-footer.js';
import { getSupabase } from './_supabase.js';
import { escapeHtml } from '../src/lib/escape.js';
import {
  ALERT_CONFIRM_BUTTON,
  ALERT_CONFIRM_HEADING,
  ALERT_CONFIRM_IGNORE,
  ALERT_CONFIRM_LINK_NOTE,
  ALERT_CONFIRM_PREHEADER,
  ALERT_CONFIRM_RESEND_AFTER_MS,
  ALERT_CONFIRM_SUBJECT,
  ALERT_CONFIRM_WHAT,
  alertListFailureReason,
  confirmUrl,
  isMissingAlertColumns,
} from '../src/lib/alert-signup.js';

const FROM_ADDRESS = 'Jonah @ The Blue Board <hello@theblueboard.co>';
const REPLY_TO = 'hello@theblueboard.co';
/** The send's own bound. */
export const CONFIRM_SEND_BUDGET_MS = 4000;
const CLAIM_TIMEOUT_MS = 3000;
const MIGRATION_REASON = 'sql/027_waitlist_disruption_alerts.sql is not applied';
const TIMED_OUT = Symbol('confirm send timed out');

export type ConfirmSendResult =
  | { outcome: 'sent' }
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; reason: string };

/** sha-256 hex of a token: what the table stores and what the link is checked against. */
export function hashConfirmToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A new token (32 random bytes, base64url) and its hash. */
export function newConfirmToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashConfirmToken(token) };
}

/** The confirmation email: one button, one sentence on what and that it is rare, the do-nothing line. */
export function buildConfirmEmail(token: string): { subject: string; html: string; text: string } {
  const link = confirmUrl(token);
  const p = 'font-size:16px;line-height:1.7;color:#b0b0b0;margin:0 0 16px';
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background-color:#0a0e1a;color:#e0e0e0;padding:0;margin:0;">
  <div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:#0a0e1a;">
    ${escapeHtml(ALERT_CONFIRM_PREHEADER)}
  </div>
  <div style="max-width:560px;margin:0 auto;padding:40px 24px;">
    <p style="font-size:13px;color:#4a90d9;letter-spacing:0.5px;margin:0 0 24px;text-transform:uppercase;">
      THE BLUE BOARD
    </p>
    <h1 style="color:#e0e0e0;font-size:24px;font-weight:600;margin:0 0 24px;line-height:1.3;">
      ${escapeHtml(ALERT_CONFIRM_HEADING)}
    </h1>
    <p style="${p}">
      ${escapeHtml(ALERT_CONFIRM_WHAT)}
    </p>
    <div style="text-align:center;margin:32px 0;">
      <a href="${escapeHtml(link)}" style="background-color:#4a90d9;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:6px;font-size:16px;font-weight:600;display:inline-block;">
        ${escapeHtml(ALERT_CONFIRM_BUTTON)}
      </a>
    </div>
    <p style="${p}">
      ${escapeHtml(ALERT_CONFIRM_IGNORE)}
    </p>
    <p style="font-size:13px;line-height:1.6;color:#666;margin:0 0 16px;">
      ${escapeHtml(ALERT_CONFIRM_LINK_NOTE)}
    </p>
    <p style="font-size:11px;color:#444;margin:40px 0 0;">
      Not affiliated with United Airlines, Inc. You&rsquo;re receiving this because this address was entered at theblueboard.co.
    </p>
    ${buildEmailFooterHtml('transactional')}
  </div>
</body>
</html>`;
  const text = [
    ALERT_CONFIRM_HEADING,
    '',
    ALERT_CONFIRM_WHAT,
    '',
    `${ALERT_CONFIRM_BUTTON}: ${link}`,
    '',
    ALERT_CONFIRM_IGNORE,
    ALERT_CONFIRM_LINK_NOTE,
    '',
    'The Blue Board, theblueboard.co. Not affiliated with United Airlines, Inc.',
  ].join('\n');
  return { subject: ALERT_CONFIRM_SUBJECT, html, text };
}

function codeOf(error: { code?: string } | null | undefined): string {
  return String(error?.code ?? 'error').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 20) || 'error';
}

function className(e: unknown): string {
  const name = e instanceof Error ? e.name : typeof e;
  return String(name).replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 30) || 'unknown';
}

/** Give a claimed slot back after a failed send, so the hourly job sends it later. Never rejects. */
async function releaseClaim(email: string, hash: string): Promise<void> {
  try {
    await boundedQuery(
      getSupabase()
        .from('waitlist')
        .update({ disruption_alerts_confirm_sent_at: null })
        .eq('email', email)
        .eq('disruption_alerts_token_hash', hash),
      CLAIM_TIMEOUT_MS,
    );
  } catch {
    /* the slot stays taken for 24 h; the next request or the job after that sends it */
  }
}

/**
 * Claim the address and send its confirmation. `previousSentAt` is the disruption_alerts_confirm_sent_at
 * the caller just read (null when none was ever sent); the claim only matches while it is still that,
 * and the address is not confirmed. Never rejects; logs nothing.
 */
export async function sendAlertConfirmation(
  email: string,
  previousSentAt: string | null,
  { nowMs = Date.now }: { nowMs?: () => number } = {},
): Promise<ConfirmSendResult> {
  try {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return { outcome: 'skipped', reason: 'no RESEND_API_KEY' };

    const now = nowMs();
    const { token, hash } = newConfirmToken();
    let claim: any = getSupabase()
      .from('waitlist')
      .update({ disruption_alerts_token_hash: hash, disruption_alerts_confirm_sent_at: new Date(now).toISOString() })
      .eq('email', email)
      .eq('disruption_alerts', false);
    claim = previousSentAt
      ? claim.lt('disruption_alerts_confirm_sent_at', new Date(now - ALERT_CONFIRM_RESEND_AFTER_MS).toISOString())
      : claim.is('disruption_alerts_confirm_sent_at', null);
    const claimed = (await boundedQuery(claim.select('id'), CLAIM_TIMEOUT_MS)) as {
      data: unknown[] | null;
      error: { code?: string; message?: string } | null;
    };
    if (claimed.error) {
      if (isMissingAlertColumns(claimed.error)) return { outcome: 'failed', reason: MIGRATION_REASON };
      return { outcome: 'failed', reason: `claim: ${codeOf(claimed.error)}` };
    }
    if (!Array.isArray(claimed.data) || claimed.data.length === 0) return { outcome: 'skipped', reason: 'already claimed' };

    const { subject, html, text } = buildConfirmEmail(token);
    const controller = new AbortController();
    const attempt = (async (): Promise<CreateEmailResponse> => {
      const { Resend } = await import('resend');
      return new Resend(apiKey).emails.send(
        { from: FROM_ADDRESS, replyTo: REPLY_TO, to: email, subject, html, text, headers: listUnsubscribeHeaders() },
        { idempotencyKey: `alert-confirm/${hash.slice(0, 40)}`, signal: controller.signal },
      );
    })();
    let reason: string | null = null;
    try {
      const sent = await withinBudget<CreateEmailResponse | typeof TIMED_OUT>(attempt, CONFIRM_SEND_BUDGET_MS, TIMED_OUT, () =>
        controller.abort(),
      );
      if (sent === TIMED_OUT) reason = `send: timed out after ${CONFIRM_SEND_BUDGET_MS}ms`;
      else if (!sent || typeof sent !== 'object') reason = 'send: no response from Resend';
      else if (sent.error) reason = `send: ${alertListFailureReason(sent.error)}`;
    } catch (e) {
      reason = `send: threw ${className(e)}`;
    }
    if (reason) {
      await releaseClaim(email, hash);
      return { outcome: 'failed', reason };
    }
    return { outcome: 'sent' };
  } catch (e) {
    return { outcome: 'failed', reason: `threw ${className(e)}` };
  }
}
