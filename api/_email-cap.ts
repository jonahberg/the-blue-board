// The site-wide daily email cap, shared by the welcome email (api/waitlist.ts) and the disruption-email
// confirmations (api/_alert-confirm.ts, sent by api/waitlist.ts and the hourly job
// api/cron/sync-alert-list.ts).
//
// At most DAILY_EMAIL_CAP per rolling 24 h. It protects the sending domain (theblueboard.co, which also
// sends the broadcasts) if the form is used to mail addresses that never asked. Both checks fail
// CLOSED: when a count can't be read, nothing is sent.
//
//   welcome        counts waitlist rows created in the window (unchanged since Oct 2026; the new row
//                  is included, so a send is allowed while the count is at most the cap).
//   confirmation   counts the same rows PLUS the confirmations sent in the window. A confirmation can
//                  go to an address that has been on the list for months, which adds no row, so the
//                  signup count alone would let confirmations to old rows go uncapped. This is
//                  stricter than the welcome's count, on purpose.

import { getSupabase } from './_supabase.js';

export const DAILY_EMAIL_CAP = 50;
export const EMAIL_CAP_WINDOW_MS = 24 * 60 * 60 * 1000;

async function countSince(column: string, label: string): Promise<number | null> {
  const since = new Date(Date.now() - EMAIL_CAP_WINDOW_MS).toISOString();
  const { count, error } = await getSupabase()
    .from('waitlist')
    .select('*', { count: 'exact', head: true })
    .gte(column, since);
  if (error) {
    console.error(`${label} cap: ${column === 'created_at' ? 'signup' : 'confirmation'} count failed, email skipped:`, error.message);
    return null;
  }
  return typeof count === 'number' ? count : null;
}

/** How many signups the last 24 h saw, or null when the count can't be read. */
export function countRecentSignups(label = 'Welcome email'): Promise<number | null> {
  return countSince('created_at', label);
}

/**
 * How many more confirmations may go out now: the cap minus (signups + confirmations sent in the last
 * 24 h), never below zero. Zero when either count can't be read. A new signup's own row is in the
 * count, so a flagged new signup is held one email sooner than the welcome would be: stricter, not
 * looser.
 */
export async function confirmationAllowance(): Promise<number> {
  const signups = await countRecentSignups('Confirmation email');
  if (signups === null) return 0;
  const confirmations = await countSince('disruption_alerts_confirm_sent_at', 'Confirmation email');
  if (confirmations === null) return 0;
  return Math.max(0, DAILY_EMAIL_CAP - signups - confirmations);
}
