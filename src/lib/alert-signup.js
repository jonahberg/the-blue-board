// ═══ THE EMAIL ASK: "EMAIL ME WHEN UNITED HAS A MAJOR DISRUPTION" (Dec 2026) ═══
// The site's traffic spikes when United has a big disruption and falls back when it ends,
// because a visitor has no reason to return. The email ask used to be generic ("Stay in the
// loop: launch updates and new-feature announcements"). Since Dec 2026 it makes ONE specific
// promise, approved by the owner: an email when United has a major disruption, nothing on
// ordinary days. Every surface that collects or advertises the signup takes its words from
// here (the dialog, the strip, the news-article card), so the promise cannot drift between
// them. Sending those emails is a separate, owner-controlled step; this module only words the
// ask and decides what a signup records.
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

/** What does not happen, and the way out: the line under the dialog's button. */
export const ALERT_SIGNUP_FINE_PRINT = 'Nothing on ordinary days. Unsubscribe anytime.';

/** The dialog's submit button. */
export const ALERT_SIGNUP_SUBMIT = 'Sign me up';

/** The strip's button, which opens the dialog (the strip is 40 px; a phone needs it short). */
export const ALERT_SIGNUP_STRIP_BUTTON = 'Sign up';

/** The strip's second half, from `sm` up (a phone shows the title alone). */
export const ALERT_SIGNUP_STRIP_DETAIL = 'a nationwide ground stop, several hubs down at once. Nothing on ordinary days.';

/** The strip's dismiss control, an icon button: its accessible name. */
export const ALERT_SIGNUP_DISMISS_LABEL = 'Dismiss the disruption email sign-up';

/** The dialog after a signup. */
export const ALERT_SIGNUP_DONE = 'You’re on the list';
export const ALERT_SIGNUP_DONE_DETAIL = "I'll email you when United has a major disruption. Nothing until then.";

/** Where a person writes in; the confirmation's second line links it. */
export const ALERT_SIGNUP_CONTACT = 'hello@theblueboard.co';

/**
 * The confirmation's second line. The answer to a signup is the same whether the address was new
 * or already on the list (so the form never tells anyone who is on it), and only a NEW address is
 * enrolled. An address already on the list (an earlier signup, before the promise changed) is left
 * as it was; this line is how its owner switches the emails on.
 */
export const ALERT_SIGNUP_DONE_RETURNING = `Already on the list from before? Email ${ALERT_SIGNUP_CONTACT} to switch these emails on.`;

/** The news-article card's link to the dialog (`/?waitlist=1`). */
export const ALERT_SIGNUP_LINK = 'Sign me up';

// ─── The consent record (api/waitlist.ts, sql/027_waitlist_disruption_alerts.sql) ───

// WHO CAN BE ENROLLED. The signup endpoint is public, so it must not let anyone enrol (or
// re-enrol) somebody else's address. Only a BRAND-NEW signup that carried the flag is enrolled
// (`alertEnrolmentColumns`). An address already on the list is never changed by the endpoint: a
// flagged request for it only stamps `disruption_alerts_requested_at` (`alertRequestColumns`), an
// unverified, pending request, never consent. New addresses are still single opt-in, the site's
// existing stance (the welcome email's "Didn't sign up?" line is the way out).

/**
 * Did this signup ask for disruption emails? Only a strict boolean `true` does. `false`, a
 * string, a number or no flag at all (a client cached from before Dec 2026) mean no: nothing
 * about alerts is written, and nothing can switch an earlier yes off.
 * @param {unknown} value  the request body's `alerts`
 * @returns {boolean}
 */
export function alertsRequested(value) {
  return value === true;
}

/**
 * The update that enrols a brand-new signup: consent, stamped with when it was given. api/waitlist.ts
 * runs it only for a row its upsert just created, guarded by `disruption_alerts = false`.
 * @param {Date} [now]
 * @returns {{disruption_alerts: true, disruption_alerts_at: string}}
 */
export function alertEnrolmentColumns(now = new Date()) {
  return { disruption_alerts: true, disruption_alerts_at: now.toISOString() };
}

/**
 * The update that records a flagged request for an address that was ALREADY on the list: a
 * pending, unverified request, not consent. It never touches `disruption_alerts`; api/waitlist.ts
 * runs it guarded by `disruption_alerts = false`, so a yes already given is left as it was.
 * @param {Date} [now]
 * @returns {{disruption_alerts_requested_at: string}}
 */
export function alertRequestColumns(now = new Date()) {
  return { disruption_alerts_requested_at: now.toISOString() };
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
