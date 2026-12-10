// ═══ DEEP-USE SUPPORT ASK — WHEN IT MAY SHOW ═══
// "Going deep" is the T1/T2 trigger (5 minutes of use, or 20/30 engagement clicks), plus the
// support strip's own earlier moments (src/lib/support-moment.js). That moment may bring up the
// "cover a day" STRIP in the engagement slot (`features/SupportStrip.tsx`), and these are its
// rules:
//
// One ask per visit. The first time a moment fires, `chooseDeepUseAsk` (src/lib/deep-use-ask.js)
// picks the support strip or the email strip, weighted 60/40 while both are eligible, and the
// caller latches that choice for the page's life.
//
// Shown counts as asked. The strip stores `later` when it appears, so one the visitor neither
// dismisses nor taps stays away for 30 days, as a dismiss (which stores `later` again) does. A tap
// on its button stores `donate`: 90 days, since the dashboard cannot see whether they paid. Every
// answer lives under one key (`bb_donate_prompt`) in one `<outcome>:<epoch ms>` format, and every
// record in it is read the same way.

/** Stored as `<outcome>:<epoch ms>`, e.g. `later:1791300000000`. */
export const DONATE_PROMPT_STORAGE_KEY = 'bb_donate_prompt';

/** `later` (shown, or dismissed) quiets the support ask for 30 days. */
export const DONATE_LATER_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

/** A tap on its button (`donate`) quiets it for 90: the dashboard cannot see whether they paid. */
export const DONATE_TAPPED_COOLDOWN_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * The stored answer, or null when there is none or it doesn't parse.
 * @param {string|null|undefined} raw
 * @returns {{outcome: 'later'|'donate', at: number}|null}
 */
export function parseDonatePromptRecord(raw) {
  const match = /^(later|donate):(\d+)$/.exec(String(raw ?? ''));
  if (!match) return null;
  const at = Number(match[2]);
  return at > 0 ? { outcome: /** @type {'later'|'donate'} */ (match[1]), at } : null;
}

/**
 * What to store when the strip appears or is dismissed (`later`), or its button is tapped (`donate`).
 * @param {'later'|'donate'} outcome
 * @param {number} [now]
 */
export function donatePromptRecord(outcome, now = Date.now()) {
  return `${outcome === 'donate' ? 'donate' : 'later'}:${now}`;
}

/**
 * Is the prompt outside its cooldown? Fails CLOSED: without a working store there is
 * nowhere to remember a dismiss, and an ask that can't remember would show on
 * every visit.
 *
 * @param {{getItem: Function}|null|undefined} storage
 * @param {number} [now]
 * @returns {boolean}
 */
export function donatePromptEligible(storage, now = Date.now()) {
  if (!storage) return false;
  let record;
  try {
    record = parseDonatePromptRecord(storage.getItem(DONATE_PROMPT_STORAGE_KEY));
  } catch (e) {
    return false;
  }
  if (!record) return true;
  const cooldown = record.outcome === 'donate' ? DONATE_TAPPED_COOLDOWN_MS : DONATE_LATER_COOLDOWN_MS;
  return now - record.at >= cooldown;
}
