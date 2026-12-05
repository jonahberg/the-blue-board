// Major-event alerts: when a newly published ops brief shows a big, widely felt United disruption,
// email the OWNER a ready-to-paste post built from that brief, so he can post while it is
// happening (docs/major-event-alerts.md). Nothing here emails the public.
//
// WHAT FIRES. src/lib/major-event.js: a disrupted brief whose airborne count is far below the
// usual ("nationwide"), or with FAA ground stops at two or more United hubs at once ("multi-hub").
// Every other brief costs one pure function call and no I/O.
//
// THE EVENT (sql/026 major_events). For a matching brief: the event that started within the last
// 36 hours, or a new one. Its last_seen moves, and its level rises if this brief's is higher. The
// owner is emailed when the event has not been emailed yet, or when its level rose above the level
// already emailed (multi-hub, then nationwide: exactly one more email). A failed send leaves
// emailed_level unset, so the next matching brief retries. An event still going 36 hours after it
// started is a new event and emails again.
//
// THE EMAIL. Words in src/lib/event-alert.js, posts in src/lib/event-post.js. To EVENT_ALERT_TO
// (comma-separated), else SUPPORT_ALERT_TO, else the site's public contact address. Resend gets the
// idempotency key `major-event/<event id>/<level>`. A retry comes from a later brief, so its content
// differs; Resend answers a key already used with different content with `invalid_idempotent_request`.
// That is taken to mean an earlier attempt for this event and level was accepted, and is recorded as
// emailed (without a Resend id, logged as a warning) instead of retried every run. UNVERIFIED: if
// Resend also keeps the key for an attempt that reached it and failed, no email went out.
// `concurrent_idempotent_requests` (another request with the key still in flight) is left for that
// request to record.
//
// THE SUBSCRIBER DRAFT. Only when BOTH RESEND_ALERTS_SEGMENT_ID and EMAIL_POSTAL_ADDRESS are set:
// resend.broadcasts.create, once per event, as a DRAFT (send: false) to that segment, with the
// broadcast compliance footer. Its id is stored before the owner email goes out and named in it.
// Nothing in this codebase sends it: the owner reviews it and sends it himself in Resend. If either
// setting is unset, no draft is made and the owner email says which is missing.
//
// SWITCHES. EVENT_ALERT=0 / off / false / no turns the whole feature off (no reads, no writes, no
// email). No RESEND_API_KEY: skipped, nothing read or written. Table missing (sql/026 not applied):
// nothing sent, one line saying so.
//
// NEVER IN THE WAY. The brief cron queues this after its insert and does not wait (waitUntil). The
// whole chain is bounded to EVENT_ALERT_BUDGET_MS and to the function's deadline; every query is
// bounded (boundedQuery) and every Resend call is bounded and aborted (withinBudget). It never
// throws and never rejects.
//
// ONE LOG LINE PER BRIEF (ids, levels and outcomes only; no recipient, no brief text), except a
// calm or watch brief, which logs nothing (it is most of them):
//   major-event: none brief=… tone=disrupted                            console.log  (a near miss)
//   major-event: sent event=… level=… brief=… resend_id=… draft=…       console.log
//   major-event: seen event=… level=… brief=… (emailed at …)            console.log
//   major-event: skipped (reason) …                                     console.log
//   major-event: skipped (sql/026_major_events.sql is not applied …) …  console.error
//   major-event: skipped (duplicate idempotency key: …: recorded …)     console.warn
//   major-event: failed (reason) …                                      console.warn

import { waitUntil } from '@vercel/functions';
import type {
  CreateBroadcastOptions, CreateBroadcastRequestOptions, CreateEmailOptions, CreateEmailRequestOptions, CreateEmailResponse,
} from 'resend';

import { getSupabaseAdmin } from './_schedule-snapshots.js';
import { boundedQuery, budgetWithin, isDbTimeout, withinBudget } from './_bounded.js';
import { buildEmailFooterHtml } from './_email-footer.js';
import { detectMajorEvent, higherMajorEventLevel, majorEventRank, type MajorEvent } from '../src/lib/major-event.js';
import { buildEventAlertEmail, buildSubscriberDraft, majorEventIdempotencyKey } from '../src/lib/event-alert.js';
import { sanitizeHeaderValue } from '../src/lib/escape.js';

export const MAJOR_EVENTS_TABLE = 'major_events';
/** An event is open this long from its start; a matching brief after that starts a new one. */
export const EVENT_WINDOW_MS = 36 * 60 * 60 * 1000;
/** The longest the whole chain (reads, writes, the draft, the email) may take. */
export const EVENT_ALERT_BUDGET_MS = 20_000;
/** Each Supabase query. */
export const EVENT_DB_BUDGET_MS = 3_000;
/** Each Resend call (the module import included). */
export const EVENT_SEND_BUDGET_MS = 5_000;
/** The site's public contact address; mail to it reaches the owner. */
export const DEFAULT_EVENT_ALERT_TO = 'hello@theblueboard.co';
export const EVENT_ALERT_FROM = 'The Blue Board alerts <alerts@theblueboard.co>';
export const SUBSCRIBER_DRAFT_FROM = 'The Blue Board <hello@theblueboard.co>';
export const SUBSCRIBER_DRAFT_REPLY_TO = 'hello@theblueboard.co';
/** The env settings a subscriber draft needs, in the order the owner email names them. */
export const SUBSCRIBER_DRAFT_SETTINGS = ['RESEND_ALERTS_SEGMENT_ID', 'EMAIL_POSTAL_ADDRESS'] as const;

const COLUMNS = 'id, started_at, last_seen_at, level, first_brief_id, last_brief_id, reasons, emailed_level, emailed_at, resend_id, broadcast_draft_id';
const REUSED_KEY_RECORDED = 'invalid_idempotent_request';
const REUSED_KEY_IN_FLIGHT = 'concurrent_idempotent_requests';
const TIMED_OUT = Symbol('major-event timed out');
const REASON_MAX = 200;

type Level = 'multi-hub' | 'nationwide';

/** A newly published brief, as the cron stored it (its id from the insert, possibly null). */
export type PublishedBrief = {
  id: number | null;
  generated_at: string;
  tone: string;
  headline: string;
  items: unknown[];
  traveler_note: unknown;
  facts: unknown[];
};

export type MajorEventRow = {
  id: number;
  started_at: string;
  last_seen_at: string;
  level: Level;
  first_brief_id: number | null;
  last_brief_id: number | null;
  reasons: unknown;
  emailed_level: Level | null;
  emailed_at: string | null;
  resend_id: string | null;
  broadcast_draft_id: string | null;
};

export type MajorEventResult =
  | { outcome: 'none' }
  | { outcome: 'seen'; eventId: number; level: Level }
  | { outcome: 'sent'; eventId: number; level: Level; resendId: string | null; draft: string }
  | { outcome: 'skipped'; reason: string; eventId?: number }
  | { outcome: 'failed'; reason: string; eventId?: number };

export type OwnerSendResult =
  | { ok: true; id: string | null }
  | { ok: false; reason: string; reusedKey?: string };

const reasonOf = (value: unknown) => sanitizeHeaderValue(String(value ?? '')).slice(0, REASON_MAX) || 'unknown';

function switchOff(name: string): boolean {
  const v = String(process.env[name] ?? '').trim().toLowerCase();
  return v === '0' || v === 'off' || v === 'false' || v === 'no';
}

/** EVENT_ALERT=0 / off / false / no. */
export function eventAlertSwitchedOff(): boolean {
  return switchOff('EVENT_ALERT');
}

function addresses(name: string): string[] {
  return String(process.env[name] ?? '').split(',').map((a) => a.trim()).filter(Boolean);
}

/** Who gets the owner email: EVENT_ALERT_TO, else SUPPORT_ALERT_TO, else the public contact address. */
export function eventAlertRecipients(): string[] {
  const own = addresses('EVENT_ALERT_TO');
  if (own.length) return own;
  const support = addresses('SUPPORT_ALERT_TO');
  return support.length ? support : [DEFAULT_EVENT_ALERT_TO];
}

/** The subscriber-draft settings that are not set (both must be for a draft to be made). */
export function subscriberDraftMissing(): string[] {
  return SUBSCRIBER_DRAFT_SETTINGS.filter((name) => !String(process.env[name] ?? '').trim());
}

export function isMissingMajorEventsTable(error: any): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const message = String(error.message || '');
  return /major_events/i.test(message) && /(does not exist|could not find|schema cache)/i.test(message);
}

/** A query's error as a short reason. */
function dbReason(op: string, error: any): string {
  if (isDbTimeout(error)) return `${op} timed out`;
  return `${op} failed: ${reasonOf(error?.code ? `${error.code} ${error.message ?? ''}` : error?.message ?? error)}`;
}

/** Resend, imported and constructed inside a bound. Null when the import ran out of time. */
async function loadResend(apiKey: string, budgetMs: number): Promise<any | null> {
  const attempt = import('resend').then(({ Resend }) => new Resend(apiKey));
  const result = await withinBudget<any>(attempt, budgetMs, TIMED_OUT);
  return result === TIMED_OUT ? null : result;
}

/**
 * Send one owner email through Resend, bounded and aborted at `budgetMs`. Never rejects.
 * Shared with POST /api/event-post?mode=test.
 */
export async function sendOwnerEmail(
  email: { subject: string; text: string; html: string },
  { apiKey, idempotencyKey, budgetMs, resend }: { apiKey: string; idempotencyKey?: string; budgetMs: number; resend?: any },
): Promise<OwnerSendResult> {
  try {
    if (budgetMs <= 0) return { ok: false, reason: 'no time left before the function deadline' };
    const started = Date.now();
    const client = resend ?? (await loadResend(apiKey, budgetMs));
    if (!client) return { ok: false, reason: `timed out after ${budgetMs}ms` };
    const left = Math.max(0, budgetMs - (Date.now() - started));
    const controller = new AbortController();
    const payload: CreateEmailOptions = { from: EVENT_ALERT_FROM, to: eventAlertRecipients(), subject: email.subject, text: email.text, html: email.html };
    const options: CreateEmailRequestOptions = idempotencyKey ? { signal: controller.signal, idempotencyKey } : { signal: controller.signal };
    const attempt: Promise<CreateEmailResponse> = Promise.resolve().then(() => client.emails.send(payload, options));
    const result = await withinBudget<CreateEmailResponse | typeof TIMED_OUT>(attempt, left, TIMED_OUT, () => controller.abort());
    if (result === TIMED_OUT) return { ok: false, reason: `timed out after ${budgetMs}ms` };
    if (!result || typeof result !== 'object') return { ok: false, reason: 'no response from Resend' };
    if (result.error) {
      const name = reasonOf(result.error.name);
      if (name === REUSED_KEY_RECORDED || name === REUSED_KEY_IN_FLIGHT) return { ok: false, reason: `duplicate idempotency key: ${name}`, reusedKey: name };
      return { ok: false, reason: `${name} ${result.error.statusCode ?? 'no status'}: ${reasonOf(result.error.message)}` };
    }
    return { ok: true, id: typeof result.data?.id === 'string' ? result.data.id : null };
  } catch (e: any) {
    return { ok: false, reason: `threw: ${reasonOf(e?.message ?? e)}` };
  }
}

type DraftState =
  | { status: 'created' | 'exists'; id: string }
  | { status: 'failed'; reason: string }
  | { status: 'missing'; missing: string[] };

/** Create the subscriber DRAFT (never sent here). Bounded; never rejects. */
async function createSubscriberDraft(resend: any, brief: PublishedBrief, event: MajorEventRow, budgetMs: number): Promise<DraftState> {
  try {
    if (budgetMs <= 0) return { status: 'failed', reason: 'no time left' };
    const content = buildSubscriberDraft(brief, { footerHtml: buildEmailFooterHtml('broadcast') });
    if (!content) return { status: 'failed', reason: 'the brief has no headline' };
    const controller = new AbortController();
    const payload: CreateBroadcastOptions = {
      name: `Major event ${event.id} (${event.level}) ${String(event.started_at).slice(0, 16)}Z`,
      segmentId: String(process.env.RESEND_ALERTS_SEGMENT_ID).trim(),
      from: SUBSCRIBER_DRAFT_FROM,
      replyTo: SUBSCRIBER_DRAFT_REPLY_TO,
      subject: content.subject,
      previewText: content.previewText,
      html: content.html,
      // A draft. The owner reviews and sends it in Resend.
      send: false,
    };
    const options: CreateBroadcastRequestOptions = { signal: controller.signal };
    const attempt = Promise.resolve().then(() => resend.broadcasts.create(payload, options));
    const result: any = await withinBudget<any>(attempt, budgetMs, TIMED_OUT, () => controller.abort());
    if (result === TIMED_OUT) return { status: 'failed', reason: `timed out after ${budgetMs}ms` };
    if (!result || typeof result !== 'object') return { status: 'failed', reason: 'no response from Resend' };
    if (result.error || typeof result.data?.id !== 'string') {
      return { status: 'failed', reason: result.error ? `${reasonOf(result.error.name)} ${result.error.statusCode ?? 'no status'}` : 'no draft id returned' };
    }
    return { status: 'created', id: result.data.id };
  } catch (e: any) {
    return { status: 'failed', reason: `threw: ${reasonOf(e?.message ?? e)}` };
  }
}

/** The event row from a select: its first row, or null. */
function firstRow(data: unknown): MajorEventRow | null {
  return ((data as MajorEventRow[] | null) || [])[0] ?? null;
}

/**
 * Handle one newly published brief: detect, record the event, email the owner when due. Logs
 * exactly one line. Never rejects.
 * @param deadlineMs the function's deadline (epoch ms); the chain is cut to end before it.
 */
export async function handlePublishedBrief(
  brief: PublishedBrief,
  { deadlineMs = null, budgetMs = EVENT_ALERT_BUDGET_MS, nowMs }: { deadlineMs?: number | null; budgetMs?: number; nowMs?: number } = {},
): Promise<MajorEventResult> {
  const briefId = brief && typeof brief.id === 'number' ? brief.id : null;
  const tag = `brief=${briefId ?? 'unknown'}`;
  let eventId: number | undefined;
  let level: Level | null = null;
  /** Side notes (a write that failed but did not stop the send), carried on the one log line. */
  const notes: string[] = [];
  const where = () => `${eventId !== undefined ? `event=${eventId} ` : ''}${level ? `level=${level} ` : ''}${tag}${notes.length ? ` (${notes.join('; ')})` : ''}`;
  const skipped = (reason: string): MajorEventResult => {
    console.log(`major-event: skipped (${reason}) ${where()}`);
    return { outcome: 'skipped', reason, ...(eventId !== undefined ? { eventId } : {}) };
  };
  const failed = (reason: string): MajorEventResult => {
    console.warn(`major-event: failed (${reason}) ${where()}`);
    return { outcome: 'failed', reason, ...(eventId !== undefined ? { eventId } : {}) };
  };
  const tableMissing = (): MajorEventResult => {
    const reason = 'sql/026_major_events.sql is not applied: major_events is missing';
    console.error(`major-event: skipped (${reason}; apply it in the Supabase SQL editor) ${where()}`);
    return { outcome: 'skipped', reason };
  };

  try {
    if (eventAlertSwitchedOff()) return skipped('EVENT_ALERT is off');
    const detected: MajorEvent | null = detectMajorEvent({ tone: brief?.tone, facts: brief?.facts });
    if (!detected) {
      // A disrupted brief that is not a major event (one hub's ground stop) is the near miss worth a
      // line; calm and watch briefs, almost every brief, log nothing.
      if (brief?.tone === 'disrupted') console.log(`major-event: none ${tag} tone=disrupted`);
      return { outcome: 'none' };
    }
    level = detected.level;
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return skipped('no RESEND_API_KEY');

    const total = budgetWithin(budgetMs, deadlineMs);
    if (total <= 0) return failed('no time left before the function deadline');
    const endAt = Date.now() + total;
    const step = (own: number) => budgetWithin(own, endAt, 0);

    const supabase = await withinBudget<any>(Promise.resolve().then(() => getSupabaseAdmin()), step(EVENT_DB_BUDGET_MS), TIMED_OUT);
    if (supabase === TIMED_OUT) return failed('supabase client timed out');
    if (!supabase || typeof supabase.from !== 'function') return skipped('supabase not configured');

    const at = Number.isFinite(nowMs) ? Number(nowMs) : Number.isFinite(Date.parse(brief.generated_at)) ? Date.parse(brief.generated_at) : Date.now();
    const atIso = new Date(at).toISOString();
    const reasons = detected.reasons;

    // 1. The open event: started within the last 36 hours.
    const open: any = await boundedQuery(
      supabase.from(MAJOR_EVENTS_TABLE).select(COLUMNS)
        .gte('started_at', new Date(at - EVENT_WINDOW_MS).toISOString())
        .order('started_at', { ascending: false })
        .limit(1),
      step(EVENT_DB_BUDGET_MS),
    );
    if (open.error) return isMissingMajorEventsTable(open.error) ? tableMissing() : failed(dbReason('read', open.error));
    let event = firstRow(open.data);

    if (!event) {
      // 2a. A new event.
      const inserted: any = await boundedQuery(
        supabase.from(MAJOR_EVENTS_TABLE).insert({
          started_at: atIso, last_seen_at: atIso, level: detected.level,
          first_brief_id: briefId, last_brief_id: briefId, reasons,
        }).select(COLUMNS).limit(1),
        step(EVENT_DB_BUDGET_MS),
      );
      if (inserted.error && inserted.error.code === '23505' && briefId !== null) {
        // This brief already started an event (handled twice): use that one.
        const again: any = await boundedQuery(
          supabase.from(MAJOR_EVENTS_TABLE).select(COLUMNS).eq('first_brief_id', briefId).limit(1),
          step(EVENT_DB_BUDGET_MS),
        );
        if (again.error) return failed(dbReason('re-read', again.error));
        event = firstRow(again.data);
      } else if (inserted.error) {
        return isMissingMajorEventsTable(inserted.error) ? tableMissing() : failed(dbReason('insert', inserted.error));
      } else {
        event = firstRow(inserted.data);
      }
      if (!event) return failed('insert returned no row');
    } else {
      // 2b. The open event: seen again, its level raised when this brief's is higher.
      const raised = majorEventRank(detected.level) > majorEventRank(event.level);
      const patch: Record<string, unknown> = { last_seen_at: atIso, last_brief_id: briefId };
      if (raised) Object.assign(patch, { level: detected.level, reasons });
      const updated: any = await boundedQuery(supabase.from(MAJOR_EVENTS_TABLE).update(patch).eq('id', event.id), step(EVENT_DB_BUDGET_MS));
      if (updated.error) {
        if (isMissingMajorEventsTable(updated.error)) return tableMissing();
        // Not fatal: the email decision below needs only what was read.
        notes.push(`last_seen ${dbReason('update', updated.error)}`);
      }
      event = { ...event, ...(patch as Partial<MajorEventRow>) };
    }
    eventId = event.id;
    level = higherMajorEventLevel(event.level, detected.level) ?? detected.level;

    // 3. Due an email? Not yet emailed, or its level rose above the level emailed.
    if (event.emailed_level && majorEventRank(event.emailed_level) >= majorEventRank(level)) {
      console.log(`major-event: seen ${where()} (emailed at ${event.emailed_level})`);
      return { outcome: 'seen', eventId: event.id, level };
    }

    const resend = await loadResend(apiKey, step(EVENT_SEND_BUDGET_MS));
    if (!resend) return failed('loading Resend timed out');

    // 4. The subscriber draft: once per event, stored before the owner email.
    let draft: DraftState;
    const missing = subscriberDraftMissing();
    if (event.broadcast_draft_id) draft = { status: 'exists', id: event.broadcast_draft_id };
    else if (missing.length) draft = { status: 'missing', missing };
    else {
      draft = await createSubscriberDraft(resend, brief, { ...event, level }, step(EVENT_SEND_BUDGET_MS));
      if (draft.status === 'created') {
        const saved: any = await boundedQuery(
          supabase.from(MAJOR_EVENTS_TABLE).update({ broadcast_draft_id: draft.id }).eq('id', event.id),
          step(EVENT_DB_BUDGET_MS),
        );
        if (saved.error) notes.push(`draft id ${draft.id} not stored: ${dbReason('update', saved.error)}`);
      }
    }

    // 5. The owner email. When the event's level is above this brief's (a retry after a failed
    // nationwide send, from a brief that shows only multi-hub), the why is the stored one.
    const why = majorEventRank(level) > majorEventRank(detected.level) && Array.isArray(event.reasons) && event.reasons.length
      ? { ...detected, level, reasons: event.reasons as MajorEvent['reasons'] }
      : detected;
    const email = buildEventAlertEmail({ brief, event: why, level, previousLevel: event.emailed_level, draft });
    if (!email) return failed('the brief has no headline');
    const sent = await sendOwnerEmail(email, {
      apiKey, resend, idempotencyKey: majorEventIdempotencyKey(event.id, level), budgetMs: step(EVENT_SEND_BUDGET_MS),
    });
    const accepted = sent.ok || sent.reusedKey === REUSED_KEY_RECORDED;
    if (!accepted) {
      if (sent.reusedKey) return skipped(sent.reason);
      return failed(sent.reason);
    }

    // 6. Record the send (a failure here is retried by the next matching brief under the same key).
    const resendId = sent.ok ? sent.id : null;
    const recorded: any = await boundedQuery(
      supabase.from(MAJOR_EVENTS_TABLE).update({ emailed_level: level, emailed_at: new Date().toISOString(), resend_id: resendId }).eq('id', event.id),
      step(EVENT_DB_BUDGET_MS),
    );
    if (recorded.error) notes.push(`send not recorded: ${dbReason('update', recorded.error)}`);
    if (!sent.ok) {
      // Unverified assumption: Resend keeps a key only for a request it accepted. If it also keeps one
      // for a request that reached it and failed, this marks an event emailed that never was.
      console.warn(`major-event: skipped (${sent.reason}: recorded as emailed, but no send was confirmed; an earlier attempt for this event and level used the key) ${where()}`);
      return { outcome: 'skipped', reason: sent.reason, eventId: event.id };
    }
    console.log(`major-event: sent ${where()} resend_id=${resendId ?? 'unknown'} draft=${draft.status}`);
    return { outcome: 'sent', eventId: event.id, level, resendId, draft: draft.status };
  } catch (e: any) {
    return failed(`threw: ${reasonOf(e?.message ?? e)}`);
  }
}

/**
 * Start the check for a newly published brief and hand it to waitUntil, so the cron does not wait
 * for it. Outside a Vercel request (tests, scripts) the promise runs on in-process. Never throws.
 * Returns the task (for the tests), or null if it could not be started.
 */
export function queueMajorEventCheck(brief: PublishedBrief, options: { deadlineMs?: number | null } = {}): Promise<MajorEventResult> | null {
  try {
    const task = handlePublishedBrief(brief, options);
    try {
      waitUntil(task);
    } catch {
      /* no request context */
    }
    return task;
  } catch (e: any) {
    console.warn(`major-event: failed (not started: ${reasonOf(e?.message ?? e)}) brief=${brief?.id ?? 'unknown'}`);
    return null;
  }
}
