// The hourly job for disruption emails (confirmed opt-in, Dec 2026). Two bounded parts in one run:
//
//   A. CONFIRMATIONS OWED. A flagged signup (api/waitlist.ts) that could not get its confirmation
//      email at once (over the daily email cap, a failed send, no RESEND_API_KEY then) has
//      disruption_alerts_confirm_sent_at null. This part sends up to ALERT_CONFIRM_BATCH of those a
//      run, for requests made in the last 7 days, not confirmed, within the same daily cap
//      (api/_email-cap.ts, failing closed), each through the guarded claim-then-send in
//      api/_alert-confirm.ts. Needs RESEND_API_KEY.
//      Both parts read rows that failed before last (disruption_alerts_attempted_at, nulls first, then
//      age), and stamp it on every failure, so rows that keep failing go to the back of the queue.
//   B. THE SEGMENT. Copies CONFIRMED rows (disruption_alerts = true, set only by the link in that
//      email) that are not yet synced to the Resend segment RESEND_ALERTS_SEGMENT_ID: up to
//      ALERT_LIST_SYNC_BATCH a run, oldest confirmation first, through addToAlertList (segment add
//      first, a contact created only when Resend holds none, `unsubscribed` never sent,
//      contacts.update never called). Success stamps disruption_alerts_synced_at; a failure stays
//      null and is retried next run; ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW in a row end the part.
//      Needs RESEND_API_KEY and RESEND_ALERTS_SEGMENT_ID.
//
// One contact or email a second. Resend's documented default limit is 10 requests a second per team,
// shared with the welcome emails, the payment alerts and the major-event alerts. Part A ends by
// ALERT_CONFIRM_PART_BUDGET_MS and the whole run by ALERT_LIST_SYNC_RUN_BUDGET_MS, well inside the
// function's 60-second maxDuration (vercel.json: hourly at :17).
//
// ALERT_LIST_SYNC off (0 / off / false / no): 200 { status: 'disabled' }. No RESEND_API_KEY: 200
// { status: 'unconfigured' }. Neither reads the database. Before sql/027 is applied: 200
// { status: 'unconfigured', reason } after one read. It never throws, sends nothing to a list, and
// logs exactly ONE line per run, counts and error names only, never an address:
//   alert-list-sync: confirm sent=… failed=… waiting=… [deferred=…]; segment synced=… failed=… remaining=… [stopped=…]
//   alert-list-sync: skipped (reason)

import type { VercelRequest, VercelResponse } from '../_types.js';
import { isAuthorizedCronRequest } from '../_cron-auth.js';
import { getSupabase } from '../_supabase.js';
import { boundedQuery, withinBudget } from '../_bounded.js';
import { ALERT_LIST_SYNC_BUDGET_MS, addToAlertList, alertsSegmentId, type AlertListResult } from '../_alert-signup-list.js';
import { CONFIRM_SEND_BUDGET_MS, sendAlertConfirmation } from '../_alert-confirm.js';
import { confirmationAllowance } from '../_email-cap.js';
import { ALERT_CONFIRM_DEFER_WINDOW_MS, isMissingAlertColumns } from '../../src/lib/alert-signup.js';

/** Owed confirmations sent per run, at most (and never past the daily cap). */
export const ALERT_CONFIRM_BATCH = 5;
/** Confirmed rows synced per run, at most. */
export const ALERT_LIST_SYNC_BATCH = 20;
/** Failures in a row that end the segment part. */
export const ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW = 3;
/** The pause between one email or contact and the next. */
export const ALERT_LIST_SYNC_SPACING_MS = 1000;
/** Part A must be done by this point in the run. */
export const ALERT_CONFIRM_PART_BUDGET_MS = 15_000;
/** The whole run, well inside the function's 60-second maxDuration. */
export const ALERT_LIST_SYNC_RUN_BUDGET_MS = 45_000;
const READ_TIMEOUT_MS = 5000;
const STAMP_TIMEOUT_MS = 3000;
/** What one more confirmation may need: its claim, send, release and the pause before it. */
const PER_CONFIRM_RESERVE_MS = 3000 + CONFIRM_SEND_BUDGET_MS + 3000 + ALERT_LIST_SYNC_SPACING_MS;
/** What one more contact may need: its Resend calls, its stamp and the pause before it. */
const PER_CONTACT_RESERVE_MS = ALERT_LIST_SYNC_BUDGET_MS + STAMP_TIMEOUT_MS + ALERT_LIST_SYNC_SPACING_MS;
const MIGRATION_REASON = 'sql/027_waitlist_disruption_alerts.sql is not applied';

type Skipped = { status: 'skipped'; reason: string };
type Failed = { status: 'failed'; reason: string };
export type ConfirmPartResult =
  | { status: 'done'; sent: number; failed: number; waiting: number | null; deferred: string | null }
  | Skipped
  | Failed;
export type SegmentPartResult =
  | {
      status: 'done';
      synced: number;
      failed: number;
      /** Confirmed rows still unsynced after this run, or null when the total could not be read. */
      remaining: number | null;
      /** Why the part ended early: 'failures' (in a row), 'deadline', or null. */
      stopped: 'failures' | 'deadline' | null;
    }
  | Skipped
  | Failed;
export type AlertListSyncResult =
  | { status: 'disabled' }
  | { status: 'unconfigured'; reason: string }
  | { status: 'error'; reason: string }
  | { status: 'ok' | 'failed'; confirm: ConfirmPartResult; segment: SegmentPartResult };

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

function className(e: any): string {
  return String(e?.name ?? 'Error').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 30) || 'Error';
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type ReadResult = { rows: { email: string }[]; waiting: number | null } | { missing: true } | { error: string };

/** One bounded batch read. Never rejects. */
async function readBatch(query: PromiseLike<unknown>, limit: number): Promise<ReadResult> {
  try {
    const { data, error, count } = (await boundedQuery(query as any, READ_TIMEOUT_MS)) as {
      data: { email: string }[] | null;
      error: { code?: string; message?: string } | null;
      count?: number | null;
    };
    if (error) return isMissingAlertColumns(error) ? { missing: true } : { error: `read: ${codeOf(error)}` };
    const rows = (Array.isArray(data) ? data : [])
      .filter((row) => typeof row?.email === 'string' && row.email.length > 0)
      .slice(0, limit);
    return { rows, waiting: typeof count === 'number' ? count : null };
  } catch (e) {
    return { error: `read: threw ${className(e)}` };
  }
}

/** One bounded stamp. Never rejects. */
async function stampSynced(email: string, atMs: number): Promise<string | null> {
  try {
    const { error } = (await boundedQuery(
      getSupabase()
        .from('waitlist')
        .update({ disruption_alerts_synced_at: new Date(atMs).toISOString() })
        .eq('email', email),
      STAMP_TIMEOUT_MS,
    )) as { error: { code?: string } | null };
    return error ? `stamp: ${codeOf(error)}` : null;
  } catch (e) {
    return `stamp: threw ${className(e)}`;
  }
}

/**
 * A failed row goes to the back of its queue: both reads order by disruption_alerts_attempted_at
 * (nulls first) before age, so rows that keep failing cannot hold the front for ever. Bounded; a
 * stamp that fails is ignored (the row just keeps its place). Never rejects.
 */
async function stampAttempted(email: string, atMs: number): Promise<void> {
  try {
    await boundedQuery(
      getSupabase()
        .from('waitlist')
        .update({ disruption_alerts_attempted_at: new Date(atMs).toISOString() })
        .eq('email', email),
      STAMP_TIMEOUT_MS,
    );
  } catch {
    /* carry on */
  }
}

function addFailure(result: AlertListResult | null): string | null {
  if (!result) return 'not configured';
  return result.outcome === 'added' ? null : result.reason;
}

/** Part A: confirmations owed. */
async function sendOwedConfirmations(
  startedMs: number,
  { nowMs, sleep }: Required<AlertListSyncDeps>,
  notes: string[],
): Promise<ConfirmPartResult | { missing: true }> {
  const now = nowMs();
  const read = await readBatch(
    getSupabase()
      .from('waitlist')
      .select('email', { count: 'exact' })
      .eq('disruption_alerts', false)
      .is('disruption_alerts_confirm_sent_at', null)
      .gte('disruption_alerts_requested_at', new Date(now - ALERT_CONFIRM_DEFER_WINDOW_MS).toISOString())
      .order('disruption_alerts_attempted_at', { ascending: true, nullsFirst: true })
      .order('disruption_alerts_requested_at', { ascending: true })
      .limit(ALERT_CONFIRM_BATCH),
    ALERT_CONFIRM_BATCH,
  );
  if ('missing' in read) return read;
  if ('error' in read) return { status: 'failed', reason: read.error };
  if (read.rows.length === 0) return { status: 'done', sent: 0, failed: 0, waiting: read.waiting ?? 0, deferred: null };

  // The cap counts are bounded too; a slow or failed count allows nothing (fails closed).
  const allowance = await withinBudget(confirmationAllowance().catch(() => 0), READ_TIMEOUT_MS, 0);
  const batch = read.rows.slice(0, Math.max(0, allowance));
  let sent = 0;
  let failed = 0;
  let deferred: string | null = batch.length < read.rows.length ? 'daily email cap' : null;
  for (let i = 0; i < batch.length; i++) {
    if (ALERT_CONFIRM_PART_BUDGET_MS - (nowMs() - startedMs) < PER_CONFIRM_RESERVE_MS) {
      deferred = 'deadline';
      break;
    }
    if (i > 0) await sleep(ALERT_LIST_SYNC_SPACING_MS);
    const result = await sendAlertConfirmation(batch[i].email, null, { nowMs });
    if (result.outcome === 'sent') sent++;
    else if (result.outcome === 'failed') {
      failed++;
      if (notes.length === 0) notes.push(`confirm: ${result.reason}`);
      await stampAttempted(batch[i].email, nowMs());
    }
  }
  const waiting = read.waiting === null ? null : Math.max(0, read.waiting - sent);
  return { status: 'done', sent, failed, waiting, deferred };
}

/** Part B: confirmed rows to the segment. */
async function syncConfirmedToSegment(
  startedMs: number,
  { nowMs, sleep }: Required<AlertListSyncDeps>,
  notes: string[],
): Promise<SegmentPartResult | { missing: true }> {
  if (!alertsSegmentId()) return { status: 'skipped', reason: 'no RESEND_ALERTS_SEGMENT_ID' };
  const read = await readBatch(
    getSupabase()
      .from('waitlist')
      .select('email', { count: 'exact' })
      .eq('disruption_alerts', true)
      .is('disruption_alerts_synced_at', null)
      .order('disruption_alerts_attempted_at', { ascending: true, nullsFirst: true })
      .order('disruption_alerts_at', { ascending: true })
      .limit(ALERT_LIST_SYNC_BATCH),
    ALERT_LIST_SYNC_BATCH,
  );
  if ('missing' in read) return read;
  if ('error' in read) return { status: 'failed', reason: read.error };

  let synced = 0;
  let failed = 0;
  let failuresInARow = 0;
  let stopped: 'failures' | 'deadline' | null = null;
  for (let i = 0; i < read.rows.length; i++) {
    if (failuresInARow >= ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW) {
      stopped = 'failures';
      break;
    }
    if (ALERT_LIST_SYNC_RUN_BUDGET_MS - (nowMs() - startedMs) < PER_CONTACT_RESERVE_MS) {
      stopped = 'deadline';
      break;
    }
    if (i > 0) await sleep(ALERT_LIST_SYNC_SPACING_MS);
    const email = read.rows[i].email;
    let reason = addFailure(await addToAlertList(email, { budgetMs: ALERT_LIST_SYNC_BUDGET_MS }));
    if (!reason) reason = await stampSynced(email, nowMs());
    if (reason) {
      failed++;
      failuresInARow++;
      if (!notes.some((n) => n.startsWith('segment:'))) notes.push(`segment: ${reason}`);
      await stampAttempted(email, nowMs());
    } else {
      synced++;
      failuresInARow = 0;
    }
  }
  const remaining = read.waiting === null ? null : Math.max(0, read.waiting - synced);
  return { status: 'done', synced, failed, remaining, stopped };
}

function describeConfirm(part: ConfirmPartResult): string {
  if (part.status !== 'done') return `confirm ${part.status} (${part.reason})`;
  return [`confirm sent=${part.sent}`, `failed=${part.failed}`, `waiting=${part.waiting ?? 'unknown'}`, ...(part.deferred ? [`deferred=${part.deferred}`] : [])].join(' ');
}

function describeSegment(part: SegmentPartResult): string {
  if (part.status !== 'done') return `segment ${part.status} (${part.reason})`;
  const bits = [`segment synced=${part.synced}`, `failed=${part.failed}`, `remaining=${part.remaining ?? 'unknown'}`];
  if (part.stopped) bits.push(`stopped=${part.stopped === 'failures' ? `${ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW} failures in a row` : 'deadline'}`);
  return bits.join(' ');
}

/** The run, for the handler and the tests. Never rejects; logs exactly one line. */
export async function syncAlertList({ nowMs = Date.now, sleep = realSleep }: AlertListSyncDeps = {}): Promise<AlertListSyncResult> {
  const skip = <T extends AlertListSyncResult>(result: T, line: string): T => {
    console.log(`alert-list-sync: skipped (${line})`);
    return result;
  };
  try {
    if (switchedOff()) return skip({ status: 'disabled' }, 'ALERT_LIST_SYNC is off');
    if (!process.env.RESEND_API_KEY) return skip({ status: 'unconfigured', reason: 'no RESEND_API_KEY' }, 'no RESEND_API_KEY');

    const deps = { nowMs, sleep };
    const startedMs = nowMs();
    const notes: string[] = [];
    const confirm = await sendOwedConfirmations(startedMs, deps, notes);
    if ('missing' in confirm) return skip({ status: 'unconfigured', reason: MIGRATION_REASON }, MIGRATION_REASON);
    const segment = await syncConfirmedToSegment(startedMs, deps, notes);
    if ('missing' in segment) return skip({ status: 'unconfigured', reason: MIGRATION_REASON }, MIGRATION_REASON);

    const failedRead = confirm.status === 'failed' || segment.status === 'failed';
    const trouble =
      failedRead ||
      (confirm.status === 'done' && (confirm.failed > 0 || confirm.deferred !== null)) ||
      (segment.status === 'done' && (segment.failed > 0 || segment.stopped !== null));
    const line = `alert-list-sync: ${describeConfirm(confirm)}; ${describeSegment(segment)}${notes.length ? ` first_failure=${notes.join(', ')}` : ''}`;
    if (trouble) console.warn(line);
    else console.log(line);
    return { status: failedRead ? 'failed' : 'ok', confirm, segment };
  } catch (e) {
    // Unreachable in practice (every step catches its own); here so the run still logs one line.
    console.warn(`alert-list-sync: failed (threw ${className(e)})`);
    return { status: 'error', reason: `threw ${className(e)}` };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Timing-safe, fails closed when CRON_SECRET is unset.
  if (!isAuthorizedCronRequest(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const result = await syncAlertList();
  return res.status(result.status === 'failed' || result.status === 'error' ? 500 : 200).json(result);
}
