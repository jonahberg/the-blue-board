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

/** The news-article card's link to the dialog (`/?waitlist=1`). */
export const ALERT_SIGNUP_LINK = 'Sign me up';

// ─── The consent record (api/waitlist.ts, sql/027_waitlist_disruption_alerts.sql) ───

/**
 * Did this signup ask for disruption emails? Only a strict boolean `true` does. `false`, a
 * string, a number or no flag at all (a client cached from before Dec 2026) all mean "say
 * nothing about it": the upsert then leaves both alert columns as they are, so a re-submission
 * can never turn an earlier yes back to no, and no request can switch someone else's alerts off.
 * @param {unknown} value  the request body's `alerts`
 * @returns {boolean}
 */
export function alertsRequested(value) {
  return value === true;
}

/**
 * The alert columns to add to the waitlist upsert: both for a yes, stamped with the time of
 * this answer (a returning subscriber who says yes again moves the stamp to now), none
 * otherwise.
 * @param {boolean} requested  `alertsRequested(body.alerts)`
 * @param {Date} [now]
 * @returns {{disruption_alerts?: true, disruption_alerts_at?: string}}
 */
export function alertConsentColumns(requested, now = new Date()) {
  if (requested !== true) return {};
  return { disruption_alerts: true, disruption_alerts_at: now.toISOString() };
}

/**
 * Is this the upsert failing because sql/027 has not been applied yet? PostgREST answers a
 * write naming a column it does not know with PGRST204 ("Could not find the 'disruption_alerts'
 * column of 'waitlist' in the schema cache"); Postgres itself says 42703 (undefined_column).
 * Either, naming one of the two alert columns, is the migration owed; anything else is not.
 * @param {{code?: string, message?: string}|null|undefined} error
 * @returns {boolean}
 */
export function isMissingAlertColumns(error) {
  if (!error || (error.code !== 'PGRST204' && error.code !== '42703')) return false;
  return /disruption_alerts/.test(String(error.message ?? ''));
}

// ─── The Resend list sync (api/_alert-signup-list.ts) ───

/**
 * Resend's answers that refuse the KEY or the account, not this contact. A second call with the
 * same key would be refused the same way, so the sync stops there. `restricted_api_key` 401 is a
 * sending-only key, which the contacts API does not accept; `validation_error` 401 is a missing,
 * deleted or inactive key.
 */
const KEY_REFUSALS = new Set([
  'restricted_api_key',
  'missing_api_key',
  'invalid_api_key',
  'suspended_api_key',
  'invalid_permission',
  'rate_limit_exceeded',
  'daily_quota_exceeded',
  'monthly_quota_exceeded',
]);

/**
 * @param {{name?: string, statusCode?: number|null}|null|undefined} error  a Resend error
 * @returns {boolean}
 */
export function isAlertListKeyRefusal(error) {
  if (!error) return false;
  if (KEY_REFUSALS.has(String(error.name))) return true;
  return error.name === 'validation_error' && error.statusCode === 401;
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
