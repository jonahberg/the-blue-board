// ═══ WAITLIST MODAL — THE COMPOSED SHOW/HIDE DECISION ═══
// `engagement.js` answers the STORAGE half of the question (dismissed recently? already
// submitted? which click threshold does this visitor get?). The other half is session
// state that never touches storage — "have we already shown it this session?" and "is the
// onboarding overlay up?" — which lived inline in main.js's IIFE (:6881-6886).
//
// Composing the two here rather than in the React component is what keeps the whole
// decision testable: tests/popup-triggers.test.js asserts against this module, not
// against a DOM or a rendered dialog.

import { waitlistState } from './engagement.js';

/**
 * Should the waitlist modal open right now?
 *
 * The gate order is main.js's, and the ORDER is the behaviour:
 *   1. `submitted` wins over everything, `forced` included. Someone who has already given
 *      an email must never be asked again, and `?waitlist=1` does not revive the ask.
 *   2. `forced` (the `?waitlist=1` deep link) then bypasses the three passive guards,
 *      because arriving on that link IS the intent.
 *   3. Once per session, outside the 7-day dismissal, and never stacked on top of the
 *      onboarding overlay.
 *
 * @param {{getItem: Function}} storage
 * @param {{shownThisSession?: boolean, submitted?: boolean, onboardingVisible?: boolean,
 *   forced?: boolean, now?: number}} [opts]
 * @returns {boolean}
 */
export function shouldShowWaitlist(storage, opts = {}) {
  const {
    shownThisSession = false,
    submitted = false,
    onboardingVisible = false,
    forced = false,
    now = Date.now(),
  } = opts;

  if (submitted) return false;
  if (!forced && shownThisSession) return false;
  if (waitlistState(storage, now, { forced }).suppressed) return false;
  if (!forced && onboardingVisible) return false;
  return true;
}

// (`onboardingMayOpen()`, the other half of the ordering rule above, was retired in Nov 2026:
// the welcome dialog no longer opens by itself, so there is no automatic open left to hold
// back while `?waitlist=1` has the screen. It opens from the header "?" or the phone "More"
// sheet, which a modal waitlist already blocks.)

/**
 * Has the click counter just crossed this visitor's threshold?
 *
 * Equality, not `>=`, on purpose: the document-level click handler fires on EVERY click,
 * and `>=` would re-evaluate the whole gate on click 31, 32, 33… forever (main.js :7081).
 *
 * @param {number} clicks
 * @param {number} triggerClicks  from `waitlistState().triggerClicks` — 20 new / 30 returning.
 * @returns {boolean}
 */
export function clicksReachedThreshold(clicks, triggerClicks) {
  return clicks === triggerClicks;
}

// ═══ THE "STAY IN THE LOOP" STRIP ═══
// The deep-use email ask: on a visit the deep-use latch gives to email (src/lib/deep-use-ask.js),
// the passive triggers (T1: five minutes of use, T2: the click threshold) reveal a slim strip in
// the engagement slot below the panel. Nothing opens by itself; the modal opens only because
// someone asked for it (`?waitlist=1`, or the strip's own button). Its storage gate,
// `shouldShowWaitlistStrip`, reads the dialog's keys — `bb_waitlist_submitted` and
// `bb_waitlist_dismissed` — so a "no" to either surface quiets both; the latch reads it when it
// chooses the visit's ask. A strip that sits in view until dismissed is a bigger ask than a
// one-off modal, so a "no" is honoured for 30 days, not the modal's 7. Within the visit,
// `emailStripShows` decides: it never arrives after the dialog has been open (a `?waitlist=1`
// visitor has already seen the ask), and once there it stays until its ✕ or a sign-up.

/** A dismissed or closed waitlist ask stays away from the strip for 30 days. */
export const WAITLIST_STRIP_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Does storage leave the strip's gate open?
 *
 * Fails CLOSED on a store that throws: without somewhere to record a dismissal the strip
 * would come back on every page view, which is exactly the nagging this replaced.
 *
 * @param {{getItem: Function}|null} storage
 * @param {{triggered?: boolean, submitted?: boolean, now?: number}} [opts]
 *   `triggered` — T1 or T2 has fired this session; `submitted` — the in-memory flag, which
 *   outlives a failed storage write.
 * @returns {boolean}
 */
export function shouldShowWaitlistStrip(storage, opts = {}) {
  const { triggered = false, submitted = false, now = Date.now() } = opts;
  if (!triggered || submitted || !storage) return false;
  try {
    if (storage.getItem('bb_waitlist_submitted') === 'true') return false;
    const ts = parseInt(storage.getItem('bb_waitlist_dismissed'), 10);
    if (ts > 0 && now - ts < WAITLIST_STRIP_COOLDOWN_MS) return false;
  } catch (e) {
    return false;
  }
  return true;
}

/**
 * Should the email strip be on the page now?
 *
 * Only on a visit whose latched ask is 'email', once T1 or T2 has fired, and never after its ✕ or a
 * sign-up. It does not ARRIVE once the sign-up dialog has been open this visit (`dialogSeen`): a
 * `?waitlist=1` visitor has seen the ask already, and a strip mounted behind that modal would be
 * counted unseen. A strip that has arrived (`arrived`) stays when the dialog it opened closes
 * without an address, so the visitor can still dismiss it and focus can go back to its button.
 *
 * @param {{ask: 'donate'|'email'|null|undefined, triggered: boolean, submitted: boolean,
 *   dismissed: boolean, dialogSeen: boolean, arrived: boolean}} s
 * @returns {boolean}
 */
export function emailStripShows({ ask, triggered, submitted, dismissed, dialogSeen, arrived }) {
  if (ask !== 'email' || !triggered || submitted || dismissed) return false;
  return arrived || !dialogSeen;
}
