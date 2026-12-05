// The Resend side of the disruption-email signup (Dec 2026). A signup that asked for an email when
// United has a major disruption (`alerts: true`, stored in waitlist.disruption_alerts by
// api/waitlist.ts) is added as a contact in the Resend segment RESEND_ALERTS_SEGMENT_ID, so the
// owner-controlled sender has the list ready. The consent stored in Supabase is the source of
// truth; this segment is a copy of it. Nothing here sends anything to anyone.
//
// HOW. `contacts.create({ email, segments: [{ id }] })` (resend v6: `segments` replaces the
// deprecated `audienceId`). Resend's docs do not say what create answers for an address it already
// holds, so any refusal that is not about the key falls back to
// `contacts.segments.add({ email, segmentId })`, which adds an existing contact to the segment.
// The global `unsubscribed` flag is never sent: a contact who unsubscribed from everything earlier
// stays unsubscribed (they can say yes again by writing in).
//
// NEVER IN THE WAY. api/waitlist.ts queues this after the response (waitUntil). Both calls together
// are bounded to ALERT_LIST_SYNC_BUDGET_MS and then abandoned (their request aborted). It never
// throws or rejects. RESEND_ALERTS_SEGMENT_ID unset means skip quietly: no call, no log. A
// sending-only API key is refused by the contacts API (`restricted_api_key` 401): a soft failure,
// logged with what to change.
//
// ONE LOG LINE PER SIGNUP, and never the address: Resend error messages can echo it and
// segments.add carries it in its path, so a reason is the error's name and status only, and a
// throw is logged by its class.
//   alert-list: added (new contact)                                  console.log
//   alert-list: added (existing contact; create said <name> <status>) console.log
//   alert-list: skipped (no RESEND_API_KEY)                          console.log
//   alert-list: failed (<reason>)                                    console.warn

import { waitUntil } from '@vercel/functions';
import type { AddContactSegmentResponse, CreateContactResponse } from 'resend';

import { withinBudget } from './_bounded.js';
import { alertListFailureReason, contactPathEmail, isAlertListKeyRefusal } from '../src/lib/alert-signup.js';

/** The longest the sync (both calls) may take before it is abandoned. */
export const ALERT_LIST_SYNC_BUDGET_MS = 4000;

export type AlertListResult =
  | { outcome: 'added'; contact: 'new' | 'existing' }
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; reason: string };

const TIMED_OUT = Symbol('alert-list timed out');

type Attempt =
  | { step: 'create'; created: CreateContactResponse }
  | { step: 'add'; created: CreateContactResponse; added: AddContactSegmentResponse };

function segmentId(): string {
  return String(process.env.RESEND_ALERTS_SEGMENT_ID ?? '').trim();
}

function failed(reason: string): AlertListResult {
  console.warn(`alert-list: failed (${reason})`);
  return { outcome: 'failed', reason };
}

/**
 * Add one address to the alerts segment and log exactly one line. Resolves null, silently, when
 * RESEND_ALERTS_SEGMENT_ID is not set. Never rejects.
 */
export async function addToAlertList(
  email: string,
  { budgetMs = ALERT_LIST_SYNC_BUDGET_MS }: { budgetMs?: number } = {},
): Promise<AlertListResult | null> {
  const segment = segmentId();
  if (!segment) return null;
  try {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      console.log('alert-list: skipped (no RESEND_API_KEY)');
      return { outcome: 'skipped', reason: 'no RESEND_API_KEY' };
    }

    const controller = new AbortController();
    const options = { signal: controller.signal };
    // The import is inside the bound too: nothing on this path waits unbounded.
    const attempt = (async (): Promise<Attempt> => {
      const { Resend } = await import('resend');
      const { contacts } = new Resend(apiKey);
      const created = await contacts.create({ email, segments: [{ id: segment }] }, options);
      if (!created?.error || isAlertListKeyRefusal(created.error)) return { step: 'create', created };
      const added = await contacts.segments.add({ email: contactPathEmail(email), segmentId: segment }, options);
      return { step: 'add', created, added };
    })();
    const result = await withinBudget<Attempt | typeof TIMED_OUT>(attempt, budgetMs, TIMED_OUT, () => controller.abort());

    if (result === TIMED_OUT) return failed(`timed out after ${budgetMs}ms`);
    if (!result || typeof result !== 'object') return failed('no response from Resend');

    if (result.step === 'create') {
      if (result.created?.error) return failed(alertListFailureReason(result.created.error));
      console.log('alert-list: added (new contact)');
      return { outcome: 'added', contact: 'new' };
    }

    const createSaid = alertListFailureReason(result.created?.error);
    if (result.added?.error) {
      return failed(`create: ${createSaid}; segments.add: ${alertListFailureReason(result.added.error)}`);
    }
    console.log(`alert-list: added (existing contact; create said ${createSaid})`);
    return { outcome: 'added', contact: 'existing' };
  } catch (e: unknown) {
    // The class only: a thrown message (a fetch error naming the URL) could hold the address.
    const name = e instanceof Error ? e.name : typeof e;
    return failed(`threw: ${String(name).replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 40) || 'unknown'}`);
  }
}

/**
 * Start the sync and hand it to waitUntil, so the signup's response does not wait for it. Starts
 * nothing (and returns null) when RESEND_ALERTS_SEGMENT_ID is unset. Outside a Vercel request
 * (tests, scripts) waitUntil has nothing to attach to and the promise runs on in-process. Never
 * throws; the task never rejects.
 */
export function queueAlertListSync(email: string): Promise<AlertListResult | null> | null {
  if (!segmentId()) return null;
  const task = addToAlertList(email);
  try {
    waitUntil(task);
  } catch {
    /* no request context */
  }
  return task;
}
