// ═══ DEEP-USE EMAIL PROMPT — WHEN IT MAY BE THE ASK ═══
// Owner, Oct 28 2026: heavy users are asked to donate a bit more than half the time and to
// sign up for email a bit less than half the time (`chooseDeepUseAsk`, deep-use-ask.js).
// The email ask is the "Stay in the loop" strip (`WaitlistStrip.tsx`), whose button opens the
// sign-up dialog. It arrives with the deep-use manners the self-opening dialog had: after a
// pause, never over another dialog, sheet or popover, never into a hidden tab
// (`donatePromptMayOpen`). Arriving is being asked: it stores what a close of that dialog stored
// (`emailStripSeenRecords`), so the email ask keeps that dialog's 30-day calendar.
//
// Why it came back as a modal: the auto-opening dialog brought in 188 of the first 192
// signups. From Oct 4 the passive triggers revealed a strip instead, and from Oct 6 the
// donation modal took the deep-use moment whenever it was eligible, so the strip almost
// never showed (0 opens in 191 showings from Oct 7) and signups stopped at zero.

import { WAITLIST_STRIP_COOLDOWN_MS, shouldShowWaitlistStrip } from './waitlist-gate.js';

/** Stored as `<outcome>:<epoch ms>`, e.g. `later:1791300000000` — `bb_donate_prompt`'s shape. */
export const EMAIL_PROMPT_STORAGE_KEY = 'bb_email_prompt';

/** Being asked (the strip arriving, or closing the dialog without signing up) quiets it for 30 days. */
export const EMAIL_PROMPT_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The stored answer, or null when there is none or it doesn't parse.
 * @param {string|null|undefined} raw
 * @returns {{outcome: 'later', at: number}|null}
 */
export function parseEmailPromptRecord(raw) {
  const match = /^(later):(\d+)$/.exec(String(raw ?? ''));
  if (!match) return null;
  const at = Number(match[2]);
  return at > 0 ? { outcome: 'later', at } : null;
}

/**
 * The email ask's 30-day record. (A signup needs no record of its own: `bb_waitlist_submitted`
 * already retires every email ask for good.)
 * @param {number} [now]
 */
export function emailPromptRecord(now = Date.now()) {
  return `later:${now}`;
}

/**
 * What the email strip stores when it arrives: the two records a close of the self-opening dialog
 * stored. Neither is `bb_waitlist_submitted`, so a sign-up stays for good.
 * @param {number} [now]
 * @returns {Array<[string, string]>} `[key, value]` pairs to write
 */
export function emailStripSeenRecords(now = Date.now()) {
  return [
    [EMAIL_PROMPT_STORAGE_KEY, emailPromptRecord(now)],
    ['bb_waitlist_dismissed', String(now)],
  ];
}

/**
 * May the email strip arrive now, at the end of its pause? What the self-opening dialog checked on
 * an 'email' visit, and the strip's own gate on a 'waitlist' visit: another tab may have answered
 * the ask since the latch was rolled.
 *
 * @param {'donate'|'email'|'waitlist'|null|undefined} ask this visit's latched ask
 * @param {{getItem: Function}|null|undefined} storage
 * @param {number} [now]
 * @param {{submitted?: boolean}} [opts]
 * @returns {boolean}
 */
export function emailStripMayArrive(ask, storage, now = Date.now(), { submitted = false } = {}) {
  if (ask === 'email') return emailPromptEligible(storage, now, { submitted });
  if (ask === 'waitlist') return shouldShowWaitlistStrip(storage, { triggered: true, submitted, now });
  return false;
}

/**
 * May the deep-use email ask be this visit's ask?
 *
 *   - never once the visitor has given an email — `bb_waitlist_submitted`, or the
 *     in-memory `submitted` flag, which outlives a failed storage write;
 *   - not within 30 days of being asked (`bb_email_prompt`);
 *   - not within 30 days of saying no to the strip or to a dialog they opened themselves
 *     (`bb_waitlist_dismissed`, the strip's own window): "a dismissal of either surface
 *     silences both".
 *
 * Fails CLOSED, like `donatePromptEligible`: without a working store there is nowhere to
 * remember a "no", and an ask that can't remember one would open on every visit.
 *
 * @param {{getItem: Function}|null|undefined} storage
 * @param {number} [now]
 * @param {{submitted?: boolean}} [opts]
 * @returns {boolean}
 */
export function emailPromptEligible(storage, now = Date.now(), { submitted = false } = {}) {
  if (!storage || submitted) return false;
  try {
    if (storage.getItem('bb_waitlist_submitted') === 'true') return false;
    const record = parseEmailPromptRecord(storage.getItem(EMAIL_PROMPT_STORAGE_KEY));
    if (record && now - record.at < EMAIL_PROMPT_COOLDOWN_MS) return false;
    const dismissed = parseInt(storage.getItem('bb_waitlist_dismissed'), 10);
    if (dismissed > 0 && now - dismissed < WAITLIST_STRIP_COOLDOWN_MS) return false;
  } catch (e) {
    return false;
  }
  return true;
}
