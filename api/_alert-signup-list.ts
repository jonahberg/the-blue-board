// The Resend side of the disruption-email signup (Dec 2026). A BRAND-NEW signup that asked for an
// email when United has a major disruption, once api/waitlist.ts has enrolled it
// (waitlist.disruption_alerts) and the welcome email's daily cap check has passed, is added to the
// Resend segment RESEND_ALERTS_SEGMENT_ID so the owner-controlled sender has the list ready. The
// consent stored in Supabase is the source of truth; this segment is a copy of it. Nothing here
// sends anything to anyone.
//
// NEVER CHANGES A CONTACT'S SUBSCRIPTION STATE. `unsubscribed` is never sent, and nothing calls
// contacts.update. The address goes to `contacts.segments.add({ email, segmentId })` FIRST, which
// only adds an existing contact to the segment. Only when Resend answers that it holds no such
// contact (`isContactNotFound`) is one created, with `contacts.create({ email, segments: [{ id }] })`
// (resend v6: `segments` replaces the deprecated `audienceId`). So create is never sent for an
// address Resend already holds, and someone who unsubscribed is never re-subscribed by this code;
// any other refusal is a soft failure. (Resend's docs do not say what create does with an address it
// already holds, which is why it is not the first call.)
//
// NEVER IN THE WAY. It runs inside the post-signup task api/waitlist.ts hands to waitUntil, after
// the response. Both calls together are bounded to ALERT_LIST_SYNC_BUDGET_MS, then abandoned (their
// request aborted). It never throws or rejects. RESEND_ALERTS_SEGMENT_ID unset means skip quietly:
// no call, no log. A sending-only API key is refused by the contacts API (`restricted_api_key`
// 401): a soft failure, logged with what to change.
//
// ONE LOG LINE PER SYNC, and never the address: Resend error messages can echo it and segments.add
// carries it in its path, so a reason is the error's name and status only, and a throw is logged by
// its class.
//   alert-list: added (existing contact)                             console.log
//   alert-list: added (new contact)                                  console.log
//   alert-list: skipped (no RESEND_API_KEY)                          console.log
//   alert-list: failed (<reason>)                                    console.warn

import type { AddContactSegmentResponse, CreateContactResponse } from 'resend';

import { withinBudget } from './_bounded.js';
import {
  alertListFailureReason,
  contactPathEmail,
  isContactNotFound,
} from '../src/lib/alert-signup.js';

/** The longest the sync (both calls) may take before it is abandoned. */
export const ALERT_LIST_SYNC_BUDGET_MS = 4000;

export type AlertListResult =
  | { outcome: 'added'; contact: 'new' | 'existing' }
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; reason: string };

const TIMED_OUT = Symbol('alert-list timed out');

type Attempt =
  | { step: 'add'; added: AddContactSegmentResponse }
  | { step: 'create'; added: AddContactSegmentResponse; created: CreateContactResponse };

/** RESEND_ALERTS_SEGMENT_ID, trimmed; '' when unset. */
export function alertsSegmentId(): string {
  return String(process.env.RESEND_ALERTS_SEGMENT_ID ?? '').trim();
}

function failed(reason: string): AlertListResult {
  console.warn(`alert-list: failed (${reason})`);
  return { outcome: 'failed', reason };
}

/**
 * Add one enrolled address to the alerts segment and log exactly one line. Resolves null, silently,
 * when RESEND_ALERTS_SEGMENT_ID is not set. Never rejects.
 */
export async function addToAlertList(
  email: string,
  { budgetMs = ALERT_LIST_SYNC_BUDGET_MS }: { budgetMs?: number } = {},
): Promise<AlertListResult | null> {
  const segment = alertsSegmentId();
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
      const added = await contacts.segments.add({ email: contactPathEmail(email), segmentId: segment }, options);
      if (!added?.error || !isContactNotFound(added.error)) return { step: 'add', added };
      // Resend holds no contact for this address: create it, inside the segment. No `unsubscribed`.
      const created = await contacts.create({ email, segments: [{ id: segment }] }, options);
      return { step: 'create', added, created };
    })();
    const result = await withinBudget<Attempt | typeof TIMED_OUT>(attempt, budgetMs, TIMED_OUT, () => controller.abort());

    if (result === TIMED_OUT) return failed(`timed out after ${budgetMs}ms`);
    if (!result || typeof result !== 'object') return failed('no response from Resend');

    if (result.step === 'add') {
      if (result.added?.error) return failed(`segments.add: ${alertListFailureReason(result.added.error)}`);
      console.log('alert-list: added (existing contact)');
      return { outcome: 'added', contact: 'existing' };
    }

    if (result.created?.error) return failed(`create: ${alertListFailureReason(result.created.error)}`);
    console.log('alert-list: added (new contact)');
    return { outcome: 'added', contact: 'new' };
  } catch (e: unknown) {
    // The class only: a thrown message (a fetch error naming the URL) could hold the address.
    const name = e instanceof Error ? e.name : typeof e;
    return failed(`threw: ${String(name).replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 40) || 'unknown'}`);
  }
}
