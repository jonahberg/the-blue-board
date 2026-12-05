import { waitUntil } from '@vercel/functions';
import type { VercelRequest, VercelResponse } from './_types.js';
import { createRateLimiter } from './_rate-limit.js';
import { getSupabase } from './_supabase.js';
import { buildEmailFooterHtml, listUnsubscribeHeaders } from './_email-footer.js';
import { SOCIAL_PROOF_USERS, HUB_LINE_LONG } from '../src/data/facts.js';
import { escapeHtml } from '../src/lib/escape.js';
import { supportUrl } from '../src/lib/support-link.js';
import { ANY_AMOUNT_LINE, CORE_LINE_FLYERS, HELP_COVER_LABEL, THIRTY_LINE, UNIT_LINE } from '../src/lib/cover-a-day.js';
import {
  ALERT_SIGNUP_DESCRIPTION,
  alertEnrolmentColumns,
  alertRequestColumns,
  alertsRequested,
  isMissingAlertColumns,
} from '../src/lib/alert-signup.js';
import { addToAlertList } from './_alert-signup-list.js';
import { boundedQuery } from './_bounded.js';

// 5 submissions per IP per hour. Each new address that passes here triggers a welcome email
// (sendWelcomeEmail → Resend), so the ceiling is the backstop against welcome-email spam to
// attacker-chosen recipients. Pass an explicit 1h window: the limiter's default is 60s, which
// would be 5-per-60s (≈300/hr) — 60x looser than the stated hourly intent.
const isRateLimited = createRateLimiter('waitlist', 5, 60 * 60 * 1000);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// RFC 5321's limit on a forward-path. Checked before EMAIL_RE so an oversized body never reaches
// the regex or the table.
const MAX_EMAIL_LENGTH = 254;

// Browsers send Origin on every fetch POST, same-origin included, so a request without one is not
// from the site and is refused like a foreign origin.
function isAllowedOrigin(origin: string): boolean {
  return origin === 'https://theblueboard.co' || /^http:\/\/localhost(:\d+)?$/.test(origin);
}

// Site-wide ceiling on welcome emails: at most this many per rolling 24 h, counted as waitlist rows
// created in that window. Real traffic is a few signups a week; the cap protects the sending
// domain (theblueboard.co, which also sends the broadcasts) if the form is used to mail addresses
// that never asked. Over the cap the signup is still saved, only the email is skipped.
export const WELCOME_EMAIL_DAILY_CAP = 50;
const WELCOME_EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;

// Matches the CHECK constraint in sql/006_waitlist_checks.sql. The API coerces
// out-of-whitelist values to 'popup' (attribution degrades, signup doesn't
// break); the DB is the backstop for any writer that bypasses the API.
// sql/020 revoked the anon grants and dropped the anon INSERT policy, but the waitlist_source_enum CHECK still binds every writer, so 019's constraint half still matters.
//
// Existing callers: 'popup' (the waitlist dialog opened by the ?waitlist=1
// link — and, before Oct 2026, by its passive timers), 'dashboard' (the
// dialog opened from the dashboard's email strip, which replaced
// the passive popup; see src/app/features/WaitlistStrip.tsx) and 'deep-use'
// (the dialog the dashboard opens by itself for a heavy user after a pause,
// Oct 28 2026; see src/app/features/EmailPrompt.tsx). If you add a new
// callsite that passes a different source, add it here AND in a sql/
// migration (006, then 019 for 'deep-use') — both must allow it.
const VALID_SOURCES = new Set([
  'popup',
  'hero',
  'footer',
  'news',
  'hub',
  'fleet',
  'dashboard',
  'deep-use',
]);

// A source the API accepts but the table's CHECK constraint does not yet (a
// migration not applied before the deploy) must not cost the signup: Postgres
// reports it as check_violation 23514 on waitlist_source_enum, and the row is
// retried once as 'popup' — attribution degrades, signup doesn't break, the
// same trade as the coercion above. The warning says which migration is owed.
function isSourceCheckViolation(error: { code?: string; message?: string } | null): boolean {
  return Boolean(error && error.code === '23514' && /waitlist_source_enum/.test(error.message || ''));
}

// DISRUPTION EMAILS (Dec 2026). Every ask now says "Email me when United has a major disruption",
// and the dashboard sends `alerts: true` with the signup. Only a strict boolean true is a yes
// (src/lib/alert-signup.js `alertsRequested`); anything else, an old cached client's missing flag
// included, writes nothing about alerts.
//
// This endpoint is public, so it must not let anyone enrol (or re-enrol) someone else's address,
// and it must not say who is on the list. So:
//   - The upsert never names an alert column. It is today's upsert, and its answer to the visitor is
//     the same for a new and an existing address: same status, same body, nothing extra awaited.
//   - A BRAND-NEW row (the NEW_SIGNUP_WINDOW_MS rule) whose request carried the flag is enrolled
//     after the response by a separate update, guarded by disruption_alerts = false. Enrolled, it
//     gets the alerts welcome and, when the welcome's daily cap check passes, the Resend segment
//     sync. Over the cap it stays enrolled and is simply not synced.
//   - An address ALREADY on the list is never changed: disruption_alerts keeps whatever it was, it
//     is sent nothing and synced nowhere. A flagged request for it only stamps
//     disruption_alerts_requested_at (when disruption_alerts is false): a pending, unverified
//     request, not consent.
// New addresses are still single opt-in, the site's existing stance: the welcome email's "Didn't
// sign up?" line is the way out. Nobody already on the list is enrolled (no backfill; sql/027).
//
// Before sql/027 is applied the alert updates fail on the missing columns (PostgREST PGRST204, or
// Postgres 42703): one warning naming the migration, the signup already saved, no sync, and a
// signup that asked gets the ordinary welcome, since its yes was not stored.
const MISSING_ALERT_COLUMNS_WARNING =
  'Waitlist disruption_alerts columns missing: apply sql/027_waitlist_disruption_alerts.sql. Signup saved without the alert opt-in';

/** Each alert update's own time limit (it runs after the response, inside waitUntil). */
const ALERT_UPDATE_TIMEOUT_MS = 3000;

// Window for classifying a signup as "new" rather than a re-submission. After
// the upsert returns, if created_at is within this window of now, the row was
// just inserted (not updated-in-place by conflict). 10s absorbs clock skew
// between Supabase and the serverless instance while still catching
// re-submissions on the order of seconds.
const NEW_SIGNUP_WINDOW_MS = 10_000;

const FROM_ADDRESS = 'Jonah @ The Blue Board <hello@theblueboard.co>';
const REPLY_TO = 'hello@theblueboard.co';

function buildWelcomeEmail(): string {
  const p = 'font-size:16px;line-height:1.7;color:#b0b0b0;margin:0 0 16px';
  const divider = 'border:none;border-top:1px solid #1a2035;margin:32px 0';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background-color:#0a0e1a;color:#e0e0e0;padding:0;margin:0;">
  <!-- Preheader (inbox preview text) -->
  <div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:#0a0e1a;">
    You just joined ${SOCIAL_PROOF_USERS} United flyers. Here's what's live right now.
  </div>

  <div style="max-width:560px;margin:0 auto;padding:40px 24px;">

    <!-- Header -->
    <p style="font-size:13px;color:#4a90d9;letter-spacing:0.5px;margin:0 0 24px;text-transform:uppercase;">
      THE BLUE BOARD
    </p>

    <!-- Welcome -->
    <h1 style="color:#e0e0e0;font-size:24px;font-weight:600;margin:0 0 24px;line-height:1.3;">
      Welcome aboard ✈️
    </h1>

    <p style="${p}">
      You just joined ${SOCIAL_PROOF_USERS} United flyers who are tired of checking three different apps to figure out what's happening with their flight.
    </p>

    <p style="${p}">
      I built The Blue Board because I wanted to see United the way an ops center would — live flight positions, delay predictions, fleet data, hub weather, all in one dark, data-dense dashboard. No ads. No paywalls. Just one United nerd who hates bad flight trackers.
    </p>

    <!-- Features -->
    <p style="font-size:15px;color:#e0e0e0;font-weight:600;margin:24px 0 16px;">
      Here's what's live right now:
    </p>

    <table role="presentation" style="width:100%;border-collapse:collapse;">
      <tr>
        <td style="padding:8px 12px 8px 0;vertical-align:top;width:24px;font-size:15px;">&#x1F4E1;</td>
        <td style="padding:8px 0;font-size:15px;line-height:1.5;color:#b0b0b0;">
          <strong style="color:#e0e0e0;">600+ flights tracked live</strong> — updated every 30 seconds on a dark ops map
        </td>
      </tr>
      <tr>
        <td style="padding:8px 12px 8px 0;vertical-align:top;width:24px;font-size:15px;">&#x26A0;&#xFE0F;</td>
        <td style="padding:8px 0;font-size:15px;line-height:1.5;color:#b0b0b0;">
          <strong style="color:#e0e0e0;">Delay risk scores</strong> — a rule-based score for every flight, with an AI-written, plain-English explanation
        </td>
      </tr>
      <tr>
        <td style="padding:8px 12px 8px 0;vertical-align:top;width:24px;font-size:15px;">&#x2708;&#xFE0F;</td>
        <td style="padding:8px 0;font-size:15px;line-height:1.5;color:#b0b0b0;">
          <strong style="color:#e0e0e0;">Starlink WiFi tracker</strong> — check if your plane has it before you board
        </td>
      </tr>
      <tr>
        <td style="padding:8px 12px 8px 0;vertical-align:top;width:24px;font-size:15px;">&#x1F4C5;</td>
        <td style="padding:8px 0;font-size:15px;line-height:1.5;color:#b0b0b0;">
          <strong style="color:#e0e0e0;">Departure boards for ${HUB_LINE_LONG}</strong> — with equipment swap alerts
        </td>
      </tr>
      <tr>
        <td style="padding:8px 12px 8px 0;vertical-align:top;width:24px;font-size:15px;">&#x1F50D;</td>
        <td style="padding:8px 0;font-size:15px;line-height:1.5;color:#b0b0b0;">
          <strong style="color:#e0e0e0;">"Where's My Plane?"</strong> — see your aircraft operating its previous flight
        </td>
      </tr>
    </table>

    <!-- Primary CTA -->
    <div style="text-align:center;margin:32px 0;">
      <a href="https://theblueboard.co" style="background-color:#4a90d9;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:6px;font-size:16px;font-weight:600;display:inline-block;">
        Open The Blue Board
      </a>
    </div>

    <hr style="${divider}">

    <!-- Community / Feedback -->
    <p style="font-size:15px;color:#e0e0e0;font-weight:600;margin:0 0 12px;">
      You can shape what gets built next.
    </p>

    <p style="${p}">
      Some of the best features came from flyers like you — suggestions from Reddit, FlyerTalk, and reply emails like this one. If you find a bug, have an idea, or just want to say something — <strong style="color:#e0e0e0;">hit reply. It goes straight to me.</strong>
    </p>

    <p style="margin:16px 0 0;">
      <a href="https://github.com/jonahberg/the-blue-board/issues" style="color:#4a90d9;text-decoration:none;font-size:14px;">Suggest a Feature on GitHub &rarr;</a>
      &nbsp;&nbsp;&middot;&nbsp;&nbsp;
      <a href="https://x.com/theblueboard" style="color:#4a90d9;text-decoration:none;font-size:14px;">Follow @theblueboard &rarr;</a>
    </p>

    <hr style="${divider}">

    <!-- Donation -->
    <p style="font-size:15px;color:#e0e0e0;font-weight:600;margin:0 0 12px;">
      Keep The Blue Board in the air.
    </p>

    <p style="${p}">
      ${escapeHtml(`${CORE_LINE_FLYERS} ${UNIT_LINE}`)}
    </p>

    <p style="${p}">
      <strong style="color:#e0e0e0;">${escapeHtml(`${THIRTY_LINE} ${ANY_AMOUNT_LINE}`)}</strong>
    </p>

    <div style="text-align:center;margin:24px 0;">
      <a href="${escapeHtml(supportUrl('welcome-email', { medium: 'email' }))}" style="background-color:transparent;color:#4a90d9;text-decoration:none;padding:12px 28px;border-radius:6px;font-size:15px;font-weight:600;display:inline-block;border:1.5px solid #4a90d9;">
        ${escapeHtml(HELP_COVER_LABEL)}
      </a>
    </div>

    <hr style="${divider}">

    <!-- Sign-off -->
    <p style="font-size:16px;color:#e0e0e0;margin:0 0 20px;font-style:italic;">
      Thank you for flying with us ✈️
    </p>

    <p style="font-size:15px;color:#b0b0b0;margin:0 0 4px;">
      — Jonah
    </p>
    <p style="font-size:13px;color:#666;margin:0;">
      Builder of The Blue Board &middot; <a href="https://theblueboard.co" style="color:#4a90d9;text-decoration:none;">theblueboard.co</a>
    </p>

    <!-- Footer -->
    <p style="font-size:11px;color:#444;margin:40px 0 0;">
      Not affiliated with United Airlines, Inc. You're receiving this because you signed up at theblueboard.co.
    </p>
    <!-- CAN-SPAM compliance footer: transactional send, so mailto unsubscribe
         (Resend's broadcast unsubscribe placeholder does not substitute here). -->
    ${buildEmailFooterHtml('transactional')}
  </div>
</body>
</html>`;
}

const WELCOME_SUBJECT = 'Welcome aboard ✈️';
const ALERTS_WELCOME_SUBJECT = 'Signed up: an email when United has a major disruption';

// The welcome for a signup that asked for disruption emails (Dec 2026). It says what they asked
// for and nothing else: what counts as major, that these are rare, and how to stop. No launch
// updates, no feature list, and no number or frequency of emails. Same sender, headers, cover-a-day
// block and shared footer as the welcome above; the footer's courtesy line asks for the unsubscribe
// rather than promising that ignoring this email means silence, since alerts will follow.
function buildAlertsWelcomeEmail(): string {
  const p = 'font-size:16px;line-height:1.7;color:#b0b0b0;margin:0 0 16px';
  const divider = 'border:none;border-top:1px solid #1a2035;margin:32px 0';
  const whatCounts = ALERT_SIGNUP_DESCRIPTION.charAt(0).toLowerCase() + ALERT_SIGNUP_DESCRIPTION.slice(1);

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background-color:#0a0e1a;color:#e0e0e0;padding:0;margin:0;">
  <!-- Preheader (inbox preview text) -->
  <div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:#0a0e1a;">
    ${escapeHtml("Nothing on ordinary days. Here's what to expect, and how to stop.")}
  </div>

  <div style="max-width:560px;margin:0 auto;padding:40px 24px;">

    <!-- Header -->
    <p style="font-size:13px;color:#4a90d9;letter-spacing:0.5px;margin:0 0 24px;text-transform:uppercase;">
      THE BLUE BOARD
    </p>

    <h1 style="color:#e0e0e0;font-size:24px;font-weight:600;margin:0 0 24px;line-height:1.3;">
      You&rsquo;re on the list ✈️
    </h1>

    <!-- What they asked for -->
    <p style="${p}">
      ${escapeHtml(`You asked for an email when United has a major disruption, so that's what you'll get: ${whatCounts}`)}
    </p>

    <p style="${p}">
      <strong style="color:#e0e0e0;">These are rare.</strong> ${escapeHtml("On ordinary days you won't hear from me.")}
    </p>

    <p style="${p}">
      ${escapeHtml("In the meantime, the live picture of United's operation is always on the board.")}
    </p>

    <div style="text-align:center;margin:32px 0;">
      <a href="https://theblueboard.co" style="background-color:#4a90d9;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:6px;font-size:16px;font-weight:600;display:inline-block;">
        Open The Blue Board
      </a>
    </div>

    <!-- How to stop -->
    <p style="${p}">
      ${escapeHtml(`Changed your mind? Reply "unsubscribe" to this email, or to any email from me, and I'll take you off the list.`)}
    </p>

    <hr style="${divider}">

    <!-- Donation -->
    <p style="font-size:15px;color:#e0e0e0;font-weight:600;margin:0 0 12px;">
      Keep The Blue Board in the air.
    </p>

    <p style="${p}">
      ${escapeHtml(`${CORE_LINE_FLYERS} ${UNIT_LINE}`)}
    </p>

    <p style="${p}">
      <strong style="color:#e0e0e0;">${escapeHtml(`${THIRTY_LINE} ${ANY_AMOUNT_LINE}`)}</strong>
    </p>

    <div style="text-align:center;margin:24px 0;">
      <a href="${escapeHtml(supportUrl('welcome-email', { medium: 'email' }))}" style="background-color:transparent;color:#4a90d9;text-decoration:none;padding:12px 28px;border-radius:6px;font-size:15px;font-weight:600;display:inline-block;border:1.5px solid #4a90d9;">
        ${escapeHtml(HELP_COVER_LABEL)}
      </a>
    </div>

    <hr style="${divider}">

    <!-- Sign-off -->
    <p style="font-size:15px;color:#b0b0b0;margin:0 0 4px;">
      — Jonah
    </p>
    <p style="font-size:13px;color:#666;margin:0;">
      Builder of The Blue Board &middot; <a href="https://theblueboard.co" style="color:#4a90d9;text-decoration:none;">theblueboard.co</a>
    </p>

    <!-- Footer -->
    <p style="font-size:11px;color:#444;margin:40px 0 0;">
      Not affiliated with United Airlines, Inc. You&rsquo;re receiving this because you asked for disruption emails at theblueboard.co.
    </p>
    <!-- CAN-SPAM compliance footer: transactional send, so mailto unsubscribe. -->
    ${buildEmailFooterHtml('transactional', { sendsAgain: true })}
  </div>
</body>
</html>`;
}

async function sendWelcomeEmail(email: string, alerts: boolean): Promise<void> {
  if (!process.env.RESEND_API_KEY) return;

  try {
    const { Resend } = await import('resend');
    const resend = new Resend(process.env.RESEND_API_KEY);

    const { error } = await resend.emails.send({
      from: FROM_ADDRESS,
      replyTo: REPLY_TO,
      to: email,
      subject: alerts ? ALERTS_WELCOME_SUBJECT : WELCOME_SUBJECT,
      html: alerts ? buildAlertsWelcomeEmail() : buildWelcomeEmail(),
      // Gmail/Yahoo bulk-sender rules look for List-Unsubscribe headers.
      headers: listUnsubscribeHeaders(),
    });

    if (error) {
      console.error('Welcome email failed:', error);
    }
  } catch (e) {
    // Don't let email failures block the signup
    console.error('Welcome email error:', e);
  }
}

// How many signups the last 24 h saw, or null when the count can't be read.
async function countRecentSignups(): Promise<number | null> {
  const since = new Date(Date.now() - WELCOME_EMAIL_WINDOW_MS).toISOString();
  const { count, error } = await getSupabase()
    .from('waitlist')
    .select('*', { count: 'exact', head: true })
    .gte('created_at', since);
  if (error) {
    console.error('Welcome email cap: signup count failed, email skipped:', error.message);
    return null;
  }
  return typeof count === 'number' ? count : null;
}

type AlertUpdateOutcome = 'updated' | 'unchanged' | 'migration-owed' | 'failed';

// One alert update for this address, guarded by disruption_alerts = false so it can never touch a
// yes already given, and bounded (it runs after the response). Logs its own failure in one line,
// the migration owed named when the columns are missing. Never rejects.
async function runAlertUpdate(
  email: string,
  columns: Record<string, unknown>,
  what: 'enrolment' | 'request',
): Promise<AlertUpdateOutcome> {
  try {
    const { data, error } = (await boundedQuery(
      getSupabase()
        .from('waitlist')
        .update(columns)
        .eq('email', email)
        .eq('disruption_alerts', false)
        .select('id'),
      ALERT_UPDATE_TIMEOUT_MS,
    )) as { data: unknown; error: { code?: string; message?: string } | null };
    if (error) {
      if (isMissingAlertColumns(error)) {
        console.warn(MISSING_ALERT_COLUMNS_WARNING);
        return 'migration-owed';
      }
      console.error(`Waitlist alert ${what} failed:`, error.code ?? 'no code', error.message ?? '');
      return 'failed';
    }
    return Array.isArray(data) && data.length > 0 ? 'updated' : 'unchanged';
  } catch (e: any) {
    console.error(`Waitlist alert ${what} error:`, e?.name ?? 'unknown');
    return 'failed';
  }
}

// After the response, for a row the upsert has just CREATED (never for an address already on the
// list, which is never mailed by this endpoint). In order:
//   1. a flagged signup is enrolled (the guarded update); only a stored yes counts as enrolled;
//   2. one site-wide daily-cap count, shared by the welcome and the segment sync, failing CLOSED:
//      when it can't be read, neither runs; over the cap, neither runs (the consent stays stored);
//   3. the welcome (the alerts one for an enrolled signup, today's otherwise) and, for an enrolled
//      signup, the Resend segment sync (api/_alert-signup-list.ts), side by side.
// Without RESEND_API_KEY there is no welcome and no sync, and no count query either. Never rejects.
async function afterNewSignup(email: string, alertsYes: boolean): Promise<void> {
  try {
    const enrolled = alertsYes && (await runAlertUpdate(email, alertEnrolmentColumns(), 'enrolment')) === 'updated';
    if (!process.env.RESEND_API_KEY) return; // no sender configured: skip the count query too
    const recent = await countRecentSignups();
    if (recent === null) return;
    if (recent > WELCOME_EMAIL_DAILY_CAP) {
      console.warn(
        `Welcome email skipped: ${recent} signups in the last 24 h is over the daily cap of ${WELCOME_EMAIL_DAILY_CAP}` +
          (enrolled ? ' (alert-list sync skipped too; the stored consent stays)' : ''),
      );
      return;
    }
    await Promise.all([sendWelcomeEmail(email, enrolled), enrolled ? addToAlertList(email) : null]);
  } catch (e) {
    console.error('Welcome email cap check error, email skipped:', e);
  }
}

// After the response, for a flagged request naming an address that was ALREADY on the list: stamp
// disruption_alerts_requested_at (only while disruption_alerts is false). A pending, unverified
// request, not consent: nothing is enrolled, sent or synced. Never rejects.
async function recordAlertRequest(email: string): Promise<void> {
  await runAlertUpdate(email, alertRequestColumns(), 'request');
}

// Everything after the upsert runs after the response, so a new address and one already on the
// list get the same answer in the same time: both wait only for the upsert. waitUntil keeps the
// function alive until the work finishes; outside a Vercel request it is unavailable and the
// promise simply runs on in-process.
function queueAfterResponse(task: Promise<void>): void {
  try {
    waitUntil(task);
  } catch {
    /* no request context (tests, local scripts) */
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // CORS. An absent Origin is refused too (see isAllowedOrigin).
  const origin = req.headers?.origin || '';
  if (!isAllowedOrigin(origin)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (isRateLimited(req)) {
    return res.status(429).json({ error: 'Too many submissions — try again later' });
  }

  const { email, source, featureRequest, alerts } = req.body || {};

  const trimmedEmail = typeof email === 'string' ? email.trim() : '';
  if (!trimmedEmail || trimmedEmail.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(trimmedEmail)) {
    return res.status(400).json({ error: 'Invalid or missing email address' });
  }

  const normalizedEmail = trimmedEmail.toLowerCase();
  const safeSource = typeof source === 'string' && VALID_SOURCES.has(source) ? source : 'popup';
  const safeFeatureRequest =
    typeof featureRequest === 'string' ? featureRequest.slice(0, 500) : null;
  const alertsYes = alertsRequested(alerts);

  try {
    // Atomic classification: use the upsert's returned created_at to decide if
    // this was a fresh insert or a conflict-triggered update. The previous
    // SELECT-before-upsert pattern had two failure modes:
    //   1. With anon key + no SELECT policy, SELECT returned [] and every
    //      resubmission sent a welcome email (ultrareview bug #1).
    //   2. Two concurrent first-time submissions both saw existing=[], both
    //      upserted, both sent email.
    // Reading created_at from the upsert's returning-row closes both.
    // The upsert never names an alert column: see "DISRUPTION EMAILS" above.
    const upsert = (rowSource: string) =>
      getSupabase()
        .from('waitlist')
        .upsert(
          {
            email: normalizedEmail,
            source: rowSource,
            feature_request: safeFeatureRequest,
          },
          { onConflict: 'email' }
        )
        .select('created_at')
        .single();

    let { data, error } = await upsert(safeSource);
    if (safeSource !== 'popup' && isSourceCheckViolation(error)) {
      console.warn(`Waitlist source '${safeSource}' rejected by waitlist_source_enum — apply the sql/ migration that allows it; saved as 'popup'`);
      ({ data, error } = await upsert('popup'));
    }

    if (error) {
      console.error('Waitlist upsert error:', error.message);
      return res.status(500).json({ error: 'Something went wrong — please try again' });
    }

    const createdAtMs = data?.created_at ? new Date(data.created_at).getTime() : 0;
    const isNewSignup = createdAtMs > 0 && Date.now() - createdAtMs < NEW_SIGNUP_WINDOW_MS;

    // Not awaited, either way: the answer below is identical for a new and an existing address.
    if (isNewSignup) {
      queueAfterResponse(afterNewSignup(normalizedEmail, alertsYes));
    } else if (alertsYes) {
      queueAfterResponse(recordAlertRequest(normalizedEmail));
    }

    return res.status(200).json({ success: true });
  } catch (e: any) {
    console.error('Waitlist error:', e);
    return res.status(500).json({ error: 'Something went wrong — please try again' });
  }
}
