// ═══ DEEP-USE EMAIL ASK — WHEN IT MAY BE THE ASK ═══
// Heavy users are asked to cover a day a bit more than half the time and to sign up for email a
// bit less than half the time (`chooseDeepUseAsk`, deep-use-ask.js). The email ask is the "Stay
// in the loop" strip in the engagement slot (`WaitlistStrip.tsx`). Nothing opens by itself: the
// sign-up dialog (`WaitlistDialog.tsx`) opens only on request, from the strip's button or the
// `?waitlist=1` link.
//
// The email strip counts as asked once it has been seen; the money strip does not. The moment the
// strip could be seen (a visible tab, no dialog or sheet over it) it stores the two records a
// close of the old self-opening dialog stored (`emailStripSeenRecords`), so the email ask keeps
// that dialog's calendar: 30 days away, whether the visitor answers or not. A strip nobody could
// see stores nothing and may come back. A "no" (the strip's ✕, or closing the dialog without an
// address) writes `bb_waitlist_dismissed` again; a sign-up writes `bb_waitlist_submitted`: never
// again, which no record here replaces.

import { WAITLIST_STRIP_COOLDOWN_MS } from './waitlist-gate.js';

/** Stored as `<outcome>:<epoch ms>`, e.g. `later:1791300000000` — `bb_donate_prompt`'s shape. */
export const EMAIL_PROMPT_STORAGE_KEY = 'bb_email_prompt';

/** A `bb_email_prompt` record keeps the email ask quiet for 30 days. */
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
 * What the email strip stores once it has been seen: `later:<now>` under `bb_email_prompt` and the
 * shared dismissal, the two records a close of the old self-opening dialog stored. Both keep the
 * email ask (and the strip's own gate) away for 30 days. Neither is `bb_waitlist_submitted`, so a
 * sign-up stays for good.
 *
 * @param {number} [now]
 * @returns {Array<[string, string]>} `[key, value]` pairs to write
 */
export function emailStripSeenRecords(now = Date.now()) {
  return [
    [EMAIL_PROMPT_STORAGE_KEY, `later:${now}`],
    ['bb_waitlist_dismissed', String(now)],
  ];
}

/**
 * May the deep-use email ask be this visit's ask?
 *
 *   - never once the visitor has given an email — `bb_waitlist_submitted`, or the
 *     in-memory `submitted` flag, which outlives a failed storage write;
 *   - not within 30 days of the strip being seen (`bb_email_prompt`);
 *   - not within 30 days of saying no to the strip or to the dialog (`bb_waitlist_dismissed`,
 *     the strip's own window): a dismissal of either surface silences both.
 *
 * Fails CLOSED, like `donatePromptEligible`: without a working store there is nowhere to
 * remember a "no", and an ask that can't remember one would show on every visit.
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
