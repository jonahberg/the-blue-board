// The hourly catch-up that fills the Resend alerts segment from stored consent (Dec 2026).
//
// WHY A JOB. The signup endpoint (api/waitlist.ts) stores the consent (waitlist.disruption_alerts,
// set only for a brand-new address) and makes no Resend contact call at all. Syncing at signup time
// had one chance per address: a signup over the welcome's daily cap, a failed call, or any signup
// made before RESEND_ALERTS_SEGMENT_ID was configured would never reach the segment. This job reads
// what is stored and catches up, so every stored yes reaches the segment once the job is configured.
//
// EACH RUN (vercel.json: hourly at :17, maxDuration 60):
//   1. ALERT_LIST_SYNC off (0 / off / false / no): 200 { status: 'disabled' }.
//      RESEND_API_KEY or RESEND_ALERTS_SEGMENT_ID unset: 200 { status: 'unconfigured' }.
//      Neither reads the database.
//   2. Reads up to ALERT_LIST_SYNC_BATCH rows with disruption_alerts = true and
//      disruption_alerts_synced_at null, oldest consent first, with the total still waiting. Before
//      sql/027 is applied the columns are missing: 200 { status: 'unconfigured', reason }.
//   3. Adds each through addToAlertList (api/_alert-signup-list.ts: segment add first, a contact
//      created only when Resend holds none, `unsubscribed` never sent, contacts.update never called),
//      one contact a second. Resend's documented default limit is 10 requests a second per team, shared
//      with the welcome emails, the payment alerts and the major-event alerts; at one contact a second
//      (at most two requests each) this job stays near 2 a second.
//   4. Stamps disruption_alerts_synced_at on each success. A failure is left null, so the next run
//      retries it. ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW failures in a row end the run (a bad or
//      sending-only key is not hammered). The run also stops before ALERT_LIST_SYNC_RUN_BUDGET_MS,
//      leaving the rest for the next hour.
//
// It never throws, sends nothing to anyone, and logs exactly ONE line per run, counts and Resend
// error names only, never an address:
//   alert-list-sync: synced=… failed=… remaining=… [stopped=…] [first_failure=…]
//   alert-list-sync: skipped (reason)
//   alert-list-sync: failed (read: <code>)

import type { VercelRequest, VercelResponse } from '../_types.js';
import { isAuthorizedCronRequest } from '../_cron-auth.js';
import { getSupabase } from '../_supabase.js';
import { boundedQuery } from '../_bounded.js';
import { ALERT_LIST_SYNC_BUDGET_MS, addToAlertList, alertsSegmentId, type AlertListResult } from '../_alert-signup-list.js';
import { isMissingAlertColumns } from '../../src/lib/alert-signup.js';

/** Rows per run. */
export const ALERT_LIST_SYNC_BATCH = 20;
/** Failures in a row that end a run. */
export const ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW = 3;
/** The pause between one contact and the next. */
export const ALERT_LIST_SYNC_SPACING_MS = 1000;
/** The whole run, well inside the function's 60-second maxDuration. */
export const ALERT_LIST_SYNC_RUN_BUDGET_MS = 45_000;
const READ_TIMEOUT_MS = 5000;
const STAMP_TIMEOUT_MS = 3000;
/** What one more contact may need: its Resend calls, its stamp and the pause before it. */
const PER_CONTACT_RESERVE_MS = ALERT_LIST_SYNC_BUDGET_MS + STAMP_TIMEOUT_MS + ALERT_LIST_SYNC_SPACING_MS;
const MIGRATION_REASON = 'sql/027_waitlist_disruption_alerts.sql is not applied';

export type AlertListSyncResult =
  | { status: 'disabled' }
  | { status: 'unconfigured'; reason: string }
  | { status: 'failed'; reason: string }
  | {
      status: 'ok';
      synced: number;
      failed: number;
      /** Rows still waiting after this run, or null when the total could not be read. */
      remaining: number | null;
      /** Why the run ended early: 'failures' (in a row), 'deadline', or null. */
      stopped: 'failures' | 'deadline' | null;
    };

export type AlertListSyncDeps = {
  nowMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

function switchedOff(): boolean {
  const v = String(process.env.ALERT_LIST_SYNC ?? '').trim().toLowerCase();
  return v === '0' || v === 'off' || v === 'false' || v === 'no';
}

/** A short, address-free token for a database error. */
function codeOf(error: { code?: string } | null | undefined): string {
  return String(error?.code ?? 'error').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 20) || 'error';
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function skipped(result: AlertListSyncResult & { reason?: string }, line: string): AlertListSyncResult {
  console.log(`alert-list-sync: skipped (${line})`);
  return result;
}

/** One stamp, bounded. True when it was written. Never rejects. */
async function stampSynced(email: string, atMs: number): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const { error } = (await boundedQuery(
      getSupabase()
        .from('waitlist')
        .update({ disruption_alerts_synced_at: new Date(atMs).toISOString() })
        .eq('email', email),
      STAMP_TIMEOUT_MS,
    )) as { error: { code?: string } | null };
    return error ? { ok: false, reason: `stamp: ${codeOf(error)}` } : { ok: true };
  } catch (e: any) {
    return { ok: false, reason: `stamp: threw ${String(e?.name ?? 'Error').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 30)}` };
  }
}

function failureReason(result: AlertListResult | null): string {
  if (!result) return 'not configured';
  return result.outcome === 'added' ? 'none' : result.reason;
}

/** The run, for the handler and the tests. Never rejects; logs exactly one line. */
export async function syncAlertList({ nowMs = Date.now, sleep = realSleep }: AlertListSyncDeps = {}): Promise<AlertListSyncResult> {
  if (switchedOff()) return skipped({ status: 'disabled' }, 'ALERT_LIST_SYNC is off');
  if (!process.env.RESEND_API_KEY) return skipped({ status: 'unconfigured', reason: 'no RESEND_API_KEY' }, 'no RESEND_API_KEY');
  if (!alertsSegmentId()) {
    return skipped({ status: 'unconfigured', reason: 'no RESEND_ALERTS_SEGMENT_ID' }, 'no RESEND_ALERTS_SEGMENT_ID');
  }

  const startedMs = nowMs();
  let rows: { email: string }[];
  let waiting: number | null;
  try {
    const { data, error, count } = (await boundedQuery(
      getSupabase()
        .from('waitlist')
        .select('email', { count: 'exact' })
        .eq('disruption_alerts', true)
        .is('disruption_alerts_synced_at', null)
        .order('disruption_alerts_at', { ascending: true })
        .limit(ALERT_LIST_SYNC_BATCH),
      READ_TIMEOUT_MS,
    )) as { data: { email: string }[] | null; error: { code?: string; message?: string } | null; count?: number | null };
    if (error) {
      if (isMissingAlertColumns(error)) return skipped({ status: 'unconfigured', reason: MIGRATION_REASON }, MIGRATION_REASON);
      const reason = `read: ${codeOf(error)}`;
      console.warn(`alert-list-sync: failed (${reason})`);
      return { status: 'failed', reason };
    }
    rows = (Array.isArray(data) ? data : [])
      .filter((row) => typeof row?.email === 'string' && row.email.length > 0)
      .slice(0, ALERT_LIST_SYNC_BATCH);
    waiting = typeof count === 'number' ? count : null;
  } catch (e: any) {
    const reason = `read: threw ${String(e?.name ?? 'Error').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 30)}`;
    console.warn(`alert-list-sync: failed (${reason})`);
    return { status: 'failed', reason };
  }

  let synced = 0;
  let failed = 0;
  let failuresInARow = 0;
  let firstFailure: string | null = null;
  let stopped: 'failures' | 'deadline' | null = null;

  for (let i = 0; i < rows.length; i++) {
    if (failuresInARow >= ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW) {
      stopped = 'failures';
      break;
    }
    const left = ALERT_LIST_SYNC_RUN_BUDGET_MS - (nowMs() - startedMs);
    if (left < PER_CONTACT_RESERVE_MS) {
      stopped = 'deadline';
      break;
    }
    if (i > 0) await sleep(ALERT_LIST_SYNC_SPACING_MS);

    const email = rows[i].email;
    const added = await addToAlertList(email, { budgetMs: ALERT_LIST_SYNC_BUDGET_MS });
    let reason: string | null = added?.outcome === 'added' ? null : failureReason(added);
    if (!reason) {
      const stampedRow = await stampSynced(email, nowMs());
      if (!stampedRow.ok) reason = stampedRow.reason;
    }
    if (reason) {
      failed++;
      failuresInARow++;
      firstFailure ??= reason;
    } else {
      synced++;
      failuresInARow = 0;
    }
  }
  if (!stopped && failuresInARow >= ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW && synced + failed < rows.length) {
    stopped = 'failures';
  }

  const remaining = waiting === null ? null : Math.max(0, waiting - synced);
  const parts = [`synced=${synced}`, `failed=${failed}`, `remaining=${remaining ?? 'unknown'}`];
  if (stopped) parts.push(`stopped=${stopped === 'failures' ? `${ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW} failures in a row` : 'deadline'}`);
  if (firstFailure) parts.push(`first_failure=${firstFailure}`);
  const line = `alert-list-sync: ${parts.join(' ')}`;
  if (failed || stopped) console.warn(line);
  else console.log(line);

  return { status: 'ok', synced, failed, remaining, stopped };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Timing-safe, fails closed when CRON_SECRET is unset.
  if (!isAuthorizedCronRequest(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const result = await syncAlertList();
  if (result.status === 'failed') return res.status(500).json({ status: 'failed' });
  return res.status(200).json(result);
}
