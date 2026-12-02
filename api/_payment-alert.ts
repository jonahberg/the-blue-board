// The owner's payment alert: one short email through Resend for each paid Payment Link checkout
// that api/stripe-webhook.ts accepts for storage (a new row, or a redelivery of one already stored).
// The owner learned of two donations only when a payout landed, so the site now tells him.
//
// WHAT IT MAY CONTAIN. Only the stored row (amount, currency, paid time, live/test, placement,
// monthly or not, the display name, ids) and one link to the payment in the Stripe dashboard.
// The words are built in src/lib/payment-alert.js from the row alone, never from the event, so the
// payer's email, billing name, address and card cannot reach it.
//
// WHERE IT GOES. SUPPORT_ALERT_TO (comma-separated) when set, otherwise the site's public contact
// address. From `payments@` on the domain Resend already sends from. SUPPORT_ALERT=0 (or off,
// false, no) turns it off; without RESEND_API_KEY it does nothing.
//
// ONCE PER CHECKOUT. Resend gets the idempotency key `supporter-payment/<session id>`
// (`emails.send(payload, { idempotencyKey })`, sent as the Idempotency-Key header). A redelivery
// inside Resend's 24-hour window sends nothing new, and an alert is not lost when the row was stored
// but Stripe never saw the 200 and retried. Resend answers a reused key with 409
// `concurrent_idempotent_requests` (a request with that key is still in flight) or
// `invalid_idempotent_request` (the key was already used with different content). Neither is a
// fault in this send, so both log as skipped with Resend's name for it, not as failed; whether an
// email actually went out is what the other request's own `sent` line says.
//
// NEVER IN THE WAY. The webhook queues this after its store and answers without waiting
// (waitUntil). The send is bounded to ALERT_SEND_BUDGET_MS and to the function's own deadline, then
// abandoned (and its request aborted), because work handed to waitUntil dies at maxDuration. It
// never throws and never rejects: a missing key, a Resend error, a throw or a hang changes neither
// the store nor the response.
//
// ONE LOG LINE PER ALERT, ids and amounts only (no display name, no recipient):
//   payment-alert: sent session=… amount=… placement=… resend_id=…     console.log
//   payment-alert: skipped (reason) session=…                          console.log
//   payment-alert: failed (reason) session=…                           console.warn
// The path cannot run before a real payment (production ignores test events), so these lines are
// how the first one proves it.

import { waitUntil } from '@vercel/functions';
import type { CreateEmailResponse } from 'resend';

import type { SupporterRow } from './stripe-webhook.js';
import { budgetWithin, withinBudget } from './_bounded.js';
import { buildPaymentAlert, paymentAlertIdempotencyKey } from '../src/lib/payment-alert.js';
import { sanitizeHeaderValue } from '../src/lib/escape.js';

/** The longest the send may take before it is abandoned. */
export const ALERT_SEND_BUDGET_MS = 4000;
/** The site's public contact address; mail to it reaches the owner. */
export const DEFAULT_ALERT_TO = 'hello@theblueboard.co';
export const ALERT_FROM = 'The Blue Board payments <payments@theblueboard.co>';

/** Resend's answers to a reused idempotency key (another request with this checkout's key). */
const REUSED_KEY = new Set(['concurrent_idempotent_requests', 'invalid_idempotent_request']);
const TIMED_OUT = Symbol('payment-alert timed out');
const REASON_MAX = 200;

export type PaymentAlertResult =
  | { outcome: 'sent'; id: string | null }
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; reason: string };

/** Who gets the alert: SUPPORT_ALERT_TO's addresses, or the public contact address. */
export function alertRecipients(): string[] {
  const configured = String(process.env.SUPPORT_ALERT_TO ?? '')
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean);
  return configured.length ? configured : [DEFAULT_ALERT_TO];
}

/** SUPPORT_ALERT=0 / off / false / no. */
export function alertSwitchedOff(): boolean {
  const v = String(process.env.SUPPORT_ALERT ?? '').trim().toLowerCase();
  return v === '0' || v === 'off' || v === 'false' || v === 'no';
}

/** A reason for a log line: one line, short, never a body. */
const reasonOf = (value: unknown) => sanitizeHeaderValue(String(value ?? '')).slice(0, REASON_MAX) || 'unknown';

function skipped(sessionId: string, reason: string): PaymentAlertResult {
  console.log(`payment-alert: skipped (${reason}) session=${sessionId}`);
  return { outcome: 'skipped', reason };
}

function failed(sessionId: string, reason: string): PaymentAlertResult {
  console.warn(`payment-alert: failed (${reason}) session=${sessionId}`);
  return { outcome: 'failed', reason };
}

/**
 * Send the alert for one stored row and log exactly one line. Never rejects.
 * @param deadlineMs the function's deadline (epoch ms); the send is cut to end before it.
 */
export async function sendPaymentAlert(
  row: SupporterRow,
  { deadlineMs = null, budgetMs = ALERT_SEND_BUDGET_MS }: { deadlineMs?: number | null; budgetMs?: number } = {},
): Promise<PaymentAlertResult> {
  const sessionId = typeof row?.session_id === 'string' ? row.session_id : 'unknown';
  try {
    if (alertSwitchedOff()) return skipped(sessionId, 'SUPPORT_ALERT is off');
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return skipped(sessionId, 'no RESEND_API_KEY');

    const budget = budgetWithin(budgetMs, deadlineMs);
    if (budget <= 0) return failed(sessionId, 'no time left before the function deadline');

    const { subject, text, html } = buildPaymentAlert(row);
    const controller = new AbortController();
    // The import is inside the bound too: nothing on this path waits unbounded.
    const attempt = (async (): Promise<CreateEmailResponse> => {
      const { Resend } = await import('resend');
      return new Resend(apiKey).emails.send(
        { from: ALERT_FROM, to: alertRecipients(), subject, text, html },
        { idempotencyKey: paymentAlertIdempotencyKey(sessionId), signal: controller.signal },
      );
    })();
    const result = await withinBudget<CreateEmailResponse | typeof TIMED_OUT>(attempt, budget, TIMED_OUT, () =>
      controller.abort(),
    );

    if (result === TIMED_OUT) return failed(sessionId, `timed out after ${budget}ms`);
    if (!result || typeof result !== 'object') return failed(sessionId, 'no response from Resend');
    if (result.error) {
      const name = reasonOf(result.error.name);
      if (REUSED_KEY.has(name)) return skipped(sessionId, `duplicate idempotency key: ${name}`);
      const status = result.error.statusCode ?? 'no status';
      return failed(sessionId, `${name} ${status}: ${reasonOf(result.error.message)}`);
    }
    const id = typeof result.data?.id === 'string' ? result.data.id : null;
    console.log(
      `payment-alert: sent session=${sessionId} amount=${row.amount_cents} ${row.currency} placement=${row.placement ?? 'none'} resend_id=${id ?? 'unknown'}`,
    );
    return { outcome: 'sent', id };
  } catch (e: any) {
    return failed(sessionId, `threw: ${reasonOf(e?.message ?? e)}`);
  }
}

/**
 * Start the alert and hand it to waitUntil, so the response does not wait for it. Outside a Vercel
 * request (tests, scripts) waitUntil has nothing to attach to and the promise runs on in-process.
 * Never throws. Returns the task (for the tests), or null if it could not be started.
 */
export function queuePaymentAlert(row: SupporterRow, options: { deadlineMs?: number | null } = {}): Promise<PaymentAlertResult> | null {
  try {
    const task = sendPaymentAlert(row, options);
    try {
      waitUntil(task);
    } catch {
      /* no request context */
    }
    return task;
  } catch (e: any) {
    console.warn(`payment-alert: failed (not started: ${reasonOf(e?.message ?? e)}) session=${row?.session_id ?? 'unknown'}`);
    return null;
  }
}
