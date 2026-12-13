// ═══ VISIT / WAITLIST / BMAC FREQUENCY RULES ═══
// When the asks are allowed to appear. They read the same pattern — an epoch timestamp
// in localStorage plus a TTL. (The welcome dialog was the third ask until Nov 2026; it
// now opens only on request, so all that is left of it here is the visit record.)
//
// Storage guarding is copied from main.js read for read, NOT normalised. The reads
// main.js wrapped in try/catch (`bb_waitlist_submitted`, and the shared TTL check over
// `bb_waitlist_dismissed` / `bb-bmac-dismissed`) still swallow; the read and the write it
// left bare (`bb-visited`) still throw. A throwing store therefore aborts the caller at
// exactly the point it always did. Do NOT normalise this into uniform fail-open here —
// that is a behaviour change, and it belongs to the React port, made deliberately and
// documented there.
//
// Extracted verbatim from src/dashboard/main.js (:7979-7984 the suppression guards,
// :8169-8249 the triggers, :8197-8205 the BMAC cooldown, :8243-8249 the visit check).
// Modal construction, timers and the per-session "already shown" flag stay in the
// components — that flag is session state, not storage.

import { DONATE_TAPPED_COOLDOWN_MS } from './donate-prompt.js';

/** Dismissals of the waitlist last 7 days. */
export const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** The landing thank-you toast is capped to once per 14 days. */
export const BMAC_LANDED_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * A tap on the toast's link keeps it away for 90 days (Dec 2026), the same quiet the support
 * strip keeps after a tap on its button: the dashboard cannot see whether they paid. Stored as
 * an epoch under `bb-bmac-tapped`, beside the dismiss record.
 */
export const BMAC_TAPPED_COOLDOWN_MS = DONATE_TAPPED_COOLDOWN_MS;

/** Time-based waitlist trigger: 5 minutes of active use. */
export const TRIGGER_TIME_MS = 5 * 60 * 1000;

/**
 * Click-based waitlist trigger. P2-A item 4c: the old 8-click/90s new-visitor trigger
 * interrupted a first-timer mid-search (F044), so it only fires on visitors who are
 * genuinely engaged, not the first few taps of orientation.
 */
export const TRIGGER_CLICKS_NEW = 20;
export const TRIGGER_CLICKS_RETURNING = 30;

/** Was `key` dismissed within the TTL? Never throws. */
function isDismissedRecently(storage, key, now) {
  try {
    const ts = parseInt(storage.getItem(key), 10);
    return ts > 0 && (now - ts) < DISMISS_TTL_MS;
  } catch (e) { return false; }
}

/**
 * Record the visit: a first-time visitor is marked `bb-visited`.
 *
 * Until Nov 2026 this was `shouldShowOnboarding()`, which also decided whether the welcome
 * dialog opened by itself. It no longer does — the live map is the first impression, and
 * the dialog opens only from the header "?" or the phone "More" sheet — so only the visit
 * record is left. That write is what later decides the waitlist click threshold, so it
 * must stay at this point in the sequence (the waitlist reads `bb-visited` BEFORE this
 * runs, on purpose: a first-timer gets 20 clicks, not 30).
 *
 * `bb-onboarded` and `bb_onboarding_dismissed` are still written when the dialog closes
 * (`features/Onboarding.tsx`), so a returning visitor's storage reads exactly as before;
 * nothing gates on them any more.
 *
 * @param {{getItem: Function, setItem: Function}} storage
 * @returns {boolean} true when this load was the visitor's first.
 */
export function recordVisit(storage) {
  // Bare, like main.js :8243-8245 — a throwing store propagates out to the caller, which
  // decides what that means (`state/engagement.tsx` fails closed).
  const visited = storage.getItem('bb-visited');
  if (visited) return false;
  storage.setItem('bb-visited', '1');
  return true;
}

/**
 * What the welcome dialog's home-hub picker should show each time it OPENS.
 *
 * NOT a main.js port — legacy rebuilt the overlay from scratch on every show, so the select
 * was always freshly seeded and could not go stale. The rebuilt overlay is mounted once for
 * the life of the page and only toggles `open`, so the seed has to be re-applied deliberately
 * or the picker keeps whatever the hub was at mount. That matters because the overlay's
 * dismiss writes the picker's value back: reopening it via "?" after changing the hub in the
 * header would otherwise silently revert the header's choice.
 *
 * Radix's Select cannot hold "" as a value, hence the sentinel rather than an empty string.
 *
 * @param {string|null|undefined} homeAirport  the current preference, "" when unset.
 * @param {string} sentinel  the picker's "No preference" option value.
 * @returns {string}
 */
export function onboardingHubSeed(homeAirport, sentinel) {
  return homeAirport || sentinel;
}

/**
 * Storage-derived state for the waitlist modal.
 *
 * `suppressed` is exactly main.js's third gate, `!force && isDismissedRecently(...)`.
 * It deliberately does NOT fold in `submitted`: main.js's first gate reads the
 * in-memory `waitlistSubmitted` var, so a failed write still suppresses the modal for
 * the rest of the session. `submitted` is returned only so main.js can seed that var.
 * The remaining gates (per-session "already shown", onboarding overlay up) stay there.
 *
 * @param {{getItem: Function}} storage
 * @param {number} [now]  epoch ms.
 * @param {{clicks?: number, forced?: boolean}} [opts]  `forced` = the ?waitlist=1 bypass.
 * @returns {{submitted: boolean, dismissedRecently: boolean, isNewVisitor: boolean,
 *   triggerClicks: number, clicksReached: boolean, suppressed: boolean}}
 */
export function waitlistState(storage, now = Date.now(), { clicks = 0, forced = false } = {}) {
  let submitted = false;
  try { submitted = storage.getItem('bb_waitlist_submitted') === 'true'; } catch (e) { /* unreadable */ }

  // Bare, like main.js :8173. Every caller sits after the point the original read it,
  // so a throwing store aborts the same work it always aborted.
  const isNewVisitor = !storage.getItem('bb-visited');

  const dismissedRecently = isDismissedRecently(storage, 'bb_waitlist_dismissed', now);
  const triggerClicks = isNewVisitor ? TRIGGER_CLICKS_NEW : TRIGGER_CLICKS_RETURNING;

  return {
    submitted,
    dismissedRecently,
    isNewVisitor,
    triggerClicks,
    // Exactly ON the threshold — the click handler fires once, not on every later click.
    clicksReached: clicks === triggerClicks,
    suppressed: !forced && dismissedRecently,
  };
}

/**
 * Is the "glad you landed" BMAC toast outside its 14-day cooldown after a dismiss, and its
 * 90-day one after a tap on its link?
 * @param {{getItem: Function}} storage
 * @param {number} [now]  epoch ms.
 * @returns {boolean} true (eligible) when nothing is stored or storage throws.
 */
export function bmacEligible(storage, now = Date.now()) {
  try {
    const last = Number(storage.getItem('bb-bmac-dismissed') || 0);
    if (last && (now - last) < BMAC_LANDED_COOLDOWN_MS) return false;
    const tapped = Number(storage.getItem('bb-bmac-tapped') || 0);
    if (tapped && (now - tapped) < BMAC_TAPPED_COOLDOWN_MS) return false;
  } catch (e) { /* storage unavailable — fail open */ }
  return true;
}
