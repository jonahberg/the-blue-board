// ═══ THE EMAIL ASK: "EMAIL ME WHEN UNITED HAS A MAJOR DISRUPTION" (Dec 2026) ═══
// The site's traffic spikes when United has a big disruption and falls back when it ends,
// because a visitor has no reason to return. The email ask used to be generic ("Stay in the
// loop: launch updates and new-feature announcements"). Since Dec 2026 it makes ONE specific
// promise, approved by the owner: an email when United has a major disruption, nothing on
// ordinary days. Every surface that collects or advertises the signup takes its words from
// here (the dialog, the strip, the news-article card), so the promise cannot drift between
// them. Sending those emails is a separate, owner-controlled step; this module only words the
// ask, the confirmation email and its two landing pages, and holds the rules for what is recorded.
//
// CONFIRMED OPT-IN (Dec 2026). The form never enrols anyone. A signup that asks records the request
// and gets a confirmation email; its link opens a page (/alerts/confirm) whose button is the
// consent (a POST to api/alerts-confirm.ts; opening the link alone confirms nothing). Only confirmed
// addresses are copied to the Resend alerts segment (api/cron/sync-alert-list.ts).
//
// The rules for WHEN the ask appears did not change with the words: the one-ask-per-visit latch,
// the cooldowns, the dismissal rules and every storage key are the ones in email-prompt.js,
// waitlist-gate.js and deep-use-ask.js, so someone who already signed up or said no is not asked
// again because the promise is new.
//
// No number or frequency of emails is promised anywhere (tests/alert-signup.test.js).

/** The promise, in the visitor's voice: the dialog's title, the strip's lead, the card's lead. */
export const ALERT_SIGNUP_TITLE = 'Email me when United has a major disruption';

/** What counts as major: the dialog's description. */
export const ALERT_SIGNUP_DESCRIPTION =
  'An email when something big is happening across United, like a nationwide ground stop or several hubs down at once.';

/** The confirmation step, what does not happen, and the way out: the line under the dialog's button. */
export const ALERT_SIGNUP_FINE_PRINT = 'You’ll get a link to confirm first. Nothing on ordinary days. Unsubscribe anytime.';

/** The dialog's submit button. */
export const ALERT_SIGNUP_SUBMIT = 'Sign me up';

/** The strip's button, which opens the dialog (the strip is 40 px; a phone needs it short). */
export const ALERT_SIGNUP_STRIP_BUTTON = 'Sign up';

/** The strip's second half, from `sm` up (a phone shows the title alone). */
export const ALERT_SIGNUP_STRIP_DETAIL = 'a nationwide ground stop, several hubs down at once. Nothing on ordinary days.';

/** The strip's dismiss control, an icon button: its accessible name. */
export const ALERT_SIGNUP_DISMISS_LABEL = 'Dismiss the disruption email sign-up';

/** Where a person writes in. */
export const ALERT_SIGNUP_CONTACT = 'hello@theblueboard.co';

/**
 * The dialog after a signup. The answer is the same whether a confirmation went out now, later (the
 * daily cap defers it to the hourly job), or not at all (already confirmed, or one went out in the
 * last day), so the words hold in every case.
 */
export const ALERT_SIGNUP_DONE = 'Check your email';
export const ALERT_SIGNUP_DONE_DETAIL = 'Click the link in it to confirm. You won’t be added until you do.';
export const ALERT_SIGNUP_DONE_NOTHING = `Nothing after an hour? Look in spam, or write to ${ALERT_SIGNUP_CONTACT}.`;

/** The news-article card's link to the dialog (`/?waitlist=1`). */
export const ALERT_SIGNUP_LINK = 'Sign me up';

// ─── The confirmation email and its landing pages (api/_alert-confirm.ts, src/pages/alerts/) ───

export const ALERT_CONFIRM_SUBJECT = 'Confirm: email me when United has a major disruption';
export const ALERT_CONFIRM_PREHEADER = 'One click to confirm. If you did not ask for this, do nothing.';
export const ALERT_CONFIRM_HEADING = 'Confirm your disruption emails';
/** One sentence: what they will get, and that it is rare. */
export const ALERT_CONFIRM_WHAT =
  'Click below and I’ll email you when United has a major disruption, like a nationwide ground stop or several hubs down at once; these are rare, and there is nothing on ordinary days.';
export const ALERT_CONFIRM_BUTTON = 'Yes, email me';
export const ALERT_CONFIRM_IGNORE =
  'If you did not ask for this, do nothing. You will not be added and will not hear from us again.';
export const ALERT_CONFIRM_LINK_NOTE = 'The link works for 14 days.';

/** The confirm page the email links to: a press of its button is the consent, not opening the link. */
export const ALERT_CONFIRM_PAGE_TITLE = 'Confirm your disruption emails';
export const ALERT_CONFIRM_PAGE_TEXT =
  'Press the button to get an email when United has a major disruption, like a nationwide ground stop or several hubs down at once.';
export const ALERT_CONFIRM_PAGE_RETRY = 'That didn’t go through. Please try again.';
export const ALERT_CONFIRM_PAGE_NOSCRIPT = `Confirming needs JavaScript; or write to ${ALERT_SIGNUP_CONTACT}.`;

export const ALERT_CONFIRMED_PAGE_TITLE = 'You’re confirmed';
export const ALERT_CONFIRMED_PAGE_TEXT =
  'I’ll email you when United has a major disruption, like a nationwide ground stop or several hubs down at once. Nothing on ordinary days, and every email has a link to unsubscribe.';
export const ALERT_EXPIRED_PAGE_TITLE = 'That link has expired';
export const ALERT_EXPIRED_PAGE_TEXT =
  'Confirmation links work for 14 days, and a newer sign-up replaces an older link. Sign up again and I’ll send a fresh one.';
export const ALERT_EXPIRED_PAGE_FALLBACK = `Already signed up in this browser? The sign-up won’t open here again, so write to ${ALERT_SIGNUP_CONTACT} from the address you used and I’ll add you.`;

// ─── The consent record (sql/027_waitlist_disruption_alerts.sql) ───
//
// disruption_alerts                  CONFIRMED: set only by the button on the confirm page.
// disruption_alerts_at               when it was confirmed.
// disruption_alerts_requested_at     the last time the form asked (unverified; anyone can type any
//                                    address, so it enrols nothing).
// disruption_alerts_token_hash       sha-256 hex of the newest confirmation token (never the token).
// disruption_alerts_confirm_sent_at  when that confirmation went out; null = owed (the hourly job
//                                    sends it), or none asked for.
// disruption_alerts_synced_at        when the confirmed address reached the Resend segment.
// disruption_alerts_attempted_at     when the hourly job last tried the row and failed; orders its
//                                    queues only, so a row that keeps failing goes to the back.

/** At most one confirmation email per address in this window. */
export const ALERT_CONFIRM_RESEND_AFTER_MS = 24 * 60 * 60 * 1000;
/** A confirmation link works this long after it was sent. */
export const ALERT_CONFIRM_LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** The hourly job sends a deferred confirmation only for a request this recent. */
export const ALERT_CONFIRM_DEFER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Did this signup ask for disruption emails? Only a strict boolean `true` does. `false`, a
 * string, a number or no flag at all (a client cached from before Dec 2026) mean no: nothing
 * about alerts is written.
 * @param {unknown} value  the request body's `alerts`
 * @returns {boolean}
 */
export function alertsRequested(value) {
  return value === true;
}

/**
 * The stamp a flagged signup writes: the request, unverified. Never consent.
 * @param {Date} [now]
 * @returns {{disruption_alerts_requested_at: string}}
 */
export function alertRequestColumns(now = new Date()) {
  return { disruption_alerts_requested_at: now.toISOString() };
}

/**
 * What the confirmation link writes: consent, and when.
 * @param {Date} [now]
 * @returns {{disruption_alerts: true, disruption_alerts_at: string}}
 */
export function alertConfirmedColumns(now = new Date()) {
  return { disruption_alerts: true, disruption_alerts_at: now.toISOString() };
}

/**
 * After a flagged request, is a confirmation email due?
 *   'confirmed'      the address already confirmed: nothing more;
 *   'recently-sent'  one went out within ALERT_CONFIRM_RESEND_AFTER_MS: nothing more;
 *   'due'            send one (if the daily cap allows; otherwise the hourly job will).
 * @param {{disruption_alerts?: boolean|null, disruption_alerts_confirm_sent_at?: string|null}|null|undefined} row
 * @param {number} [nowMs]
 * @returns {'confirmed'|'recently-sent'|'due'}
 */
export function confirmationDue(row, nowMs = Date.now()) {
  if (row?.disruption_alerts === true) return 'confirmed';
  const sentMs = Date.parse(String(row?.disruption_alerts_confirm_sent_at ?? ''));
  if (Number.isFinite(sentMs) && nowMs - sentMs < ALERT_CONFIRM_RESEND_AFTER_MS) return 'recently-sent';
  return 'due';
}

/**
 * Is a confirmation sent at `sentAt` still good?
 * @param {string|null|undefined} sentAt
 * @param {number} [nowMs]
 * @returns {boolean}
 */
export function confirmLinkLive(sentAt, nowMs = Date.now()) {
  const sentMs = Date.parse(String(sentAt ?? ''));
  return Number.isFinite(sentMs) && nowMs - sentMs >= 0 && nowMs - sentMs < ALERT_CONFIRM_LINK_TTL_MS;
}

/**
 * The shape of a token the link carries: 32 random bytes as base64url, 43 characters. Anything else
 * is refused before it is hashed or looked up.
 * @param {unknown} t
 * @returns {boolean}
 */
export function isConfirmTokenShape(t) {
  return typeof t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(t);
}

/** The confirm page (static, noindex, not in the sitemap). The email's button links here. */
export const ALERT_CONFIRM_PAGE_PATH = '/alerts/confirm';
/** Where a press on that page ends up (static pages, noindex, not in the sitemap). */
export const ALERT_CONFIRMED_PATH = '/alerts/confirmed';
export const ALERT_EXPIRED_PATH = '/alerts/expired';

/**
 * The link in the confirmation email: the confirm PAGE, carrying the token. Opening it confirms
 * nothing (a mail scanner or link previewer may open it); only the page's button does, by POSTing
 * the token to /api/alerts-confirm.
 */
export function confirmUrl(token) {
  return `https://theblueboard.co${ALERT_CONFIRM_PAGE_PATH}?t=${encodeURIComponent(token)}`;
}

// ─── The confirm page's script (src/scripts/alert-confirm.ts), as pure functions ───

/**
 * The token in the page's address (`location.search`), or null when there is none, more than
 * one, or it is not in the token shape (then the page shows the expired wording and no button).
 * @param {string|null|undefined} search
 * @returns {string|null}
 */
export function readConfirmToken(search) {
  let params;
  try {
    params = new URLSearchParams(String(search ?? ''));
  } catch {
    return null;
  }
  const all = params.getAll('t');
  return all.length === 1 && isConfirmTokenShape(all[0]) ? all[0] : null;
}

/**
 * The address to put in the bar once the token is read (`history.replaceState`): the same path,
 * query and fragment without `t`, so the token does not linger in the address bar, history,
 * bookmarks or a later Referer. A string that is not a URL yields the bare page path.
 * @param {string} href
 * @returns {string}
 */
export function confirmPageCleanUrl(href) {
  let url;
  try {
    url = new URL(String(href));
  } catch {
    return ALERT_CONFIRM_PAGE_PATH;
  }
  url.searchParams.delete('t');
  const query = url.searchParams.toString();
  return `${url.pathname}${query ? `?${query}` : ''}${url.hash}`;
}

/**
 * What the page does with the answer to its POST: go to the confirmed or the expired page, or show
 * "try again" and let the button be pressed again (a network failure, a 5xx, a refusal, anything
 * unexpected).
 * @param {number} status  the HTTP status (0 when there was no response)
 * @param {{status?: string}|null|undefined} body
 * @returns {{go: string}|{retry: true}}
 */
export function confirmResponseAction(status, body) {
  if (status === 200 && body?.status === 'confirmed') return { go: ALERT_CONFIRMED_PATH };
  if (status === 200 && body?.status === 'expired') return { go: ALERT_EXPIRED_PATH };
  return { retry: true };
}

/**
 * Is this an alert-column update failing because sql/027 has not been applied yet? PostgREST
 * answers a write naming a column it does not know with PGRST204 ("Could not find the
 * 'disruption_alerts' column of 'waitlist' in the schema cache"); a filter on one is Postgres's
 * 42703 (undefined_column). Either, naming one of the alert columns, is the migration owed;
 * anything else is not.
 * @param {{code?: string, message?: string}|null|undefined} error
 * @returns {boolean}
 */
export function isMissingAlertColumns(error) {
  if (!error || (error.code !== 'PGRST204' && error.code !== '42703')) return false;
  return /disruption_alerts/.test(String(error.message ?? ''));
}

// ─── The Resend list sync (api/_alert-signup-list.ts) ───

/**
 * Did `contacts.segments.add` refuse because Resend holds no contact for the address? Only then
 * may the sync create one: create is never sent for an address Resend already holds, so a
 * contact's subscription state is never touched. A 404 that names the SEGMENT (a wrong
 * RESEND_ALERTS_SEGMENT_ID) is not this, and neither is any other refusal (a sending-only key's
 * 401 included): those are soft failures. The message is read here to decide and is never logged
 * (it can echo the address).
 * @param {{name?: string, statusCode?: number|null, message?: string}|null|undefined} error
 * @returns {boolean}
 */
export function isContactNotFound(error) {
  if (!error) return false;
  const message = String(error.message ?? '');
  if (/segment/i.test(message)) return false;
  if (error.name === 'not_found' || error.statusCode === 404) return true;
  return /\bcontact\b.*\b(not found|does not exist|doesn't exist)\b/i.test(message);
}

/**
 * A Resend error as a log reason: its name and status only. Never its message, which can echo
 * the address (and a contacts call can carry the address in its path), so a log line built from
 * this can never hold one. A sending-only key gets a sentence that says what to change.
 * @param {{name?: string, statusCode?: number|null}|null|undefined} error
 * @returns {string}
 */
export function alertListFailureReason(error) {
  const name = String(error?.name ?? 'unknown').replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 40) || 'unknown';
  const status = typeof error?.statusCode === 'number' ? String(error.statusCode) : 'no status';
  if (name === 'restricted_api_key' && error?.statusCode === 401) {
    return `${name} ${status}: this key can only send emails; adding contacts needs a full-access Resend key`;
  }
  return `${name} ${status}`;
}

/**
 * The address as `contacts.segments.add` puts it in its path (`/contacts/<email>/segments/<id>`,
 * interpolated as given). An ordinary address goes as it is; one holding a character that would
 * change the path (`/`, `?`, `#`, `%` …, which the signup's loose address check lets through) is
 * percent-encoded whole.
 * @param {string} email
 * @returns {string}
 */
export function contactPathEmail(email) {
  return /^[A-Za-z0-9._+@-]+$/.test(email) ? email : encodeURIComponent(email);
}
