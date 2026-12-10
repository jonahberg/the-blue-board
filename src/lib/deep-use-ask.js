// ═══ THE DEEP-USE ASK — WHICH ONE THIS VISIT GETS ═══
// "Going deep" is the T1/T2 trigger in `src/app/state/deep-use.ts` (five minutes of use, or
// 20/30 engagement clicks); the support strip also has its own earlier moments
// (src/lib/support-moment.js). The first time any of them fires, ONE ask is chosen and latched for
// the page's life, so answering it never brings another ask up in the same visit. Heavy users are
// asked to cover a day a bit more than half the time and to sign up for email a bit less than
// half the time. Among the asks eligible right now:
//
//   donate eligible | email eligible | ask
//   ----------------+----------------+---------------------------------------------
//   yes             | yes            | 'donate' with DEEP_USE_DONATE_WEIGHT, else 'email'
//   yes             | no             | 'donate'
//   no              | yes            | 'email'
//   no              | no             | 'email' while the strip's own gate is open, else null
//   no store        |                | null
//
// Both asks are strips in the engagement slot, below the board. 'donate' is the "cover a day"
// support strip (`SupportStrip.tsx`, eligibility `donatePromptEligible`); 'email' is the "Stay in
// the loop" strip (`WaitlistStrip.tsx`), whose button opens the sign-up dialog. The email ask's own
// eligibility (`emailPromptEligible`) also reads `bb_email_prompt`; when only that record keeps it
// out, the strip's gate (`shouldShowWaitlistStrip`: no sign-up, no "no" within 30 days) is still
// open, and the strip shows. The email strip counts as asked once it has been seen; the money strip
// does not (it stores only an answer: a dismiss or a tap on its button).

import { donatePromptEligible } from './donate-prompt.js';
import { emailPromptEligible } from './email-prompt.js';
import { shouldShowWaitlistStrip } from './waitlist-gate.js';

/** The share of two-way choices that go to the support ask (the strip); the rest go to email. */
export const DEEP_USE_DONATE_WEIGHT = 0.6;

/**
 * @param {{getItem: Function}|null|undefined} storage
 * @param {number} [now]
 * @param {{random?: () => number, submitted?: boolean}} [opts]
 *   `random` — a uniform [0, 1) source, rolled only when both asks are eligible;
 *   `submitted` — the in-memory "already gave an email" flag.
 * @returns {'donate'|'email'|null}
 */
export function chooseDeepUseAsk(storage, now = Date.now(), { random = Math.random, submitted = false } = {}) {
  if (!storage) return null;
  const donate = donatePromptEligible(storage, now);
  const email = emailPromptEligible(storage, now, { submitted });
  if (donate && email) return random() < DEEP_USE_DONATE_WEIGHT ? 'donate' : 'email';
  if (donate) return 'donate';
  if (email) return 'email';
  return shouldShowWaitlistStrip(storage, { triggered: true, submitted, now }) ? 'email' : null;
}

/**
 * Could the visitor see an ask strip now? Only in a visible tab with no dialog or sheet open over
 * the page. A strip that mounts in a background tab or under an overlay reports `shown` once this
 * turns true, not before.
 *
 * @param {{hidden: boolean, dialogOpen: boolean}} s
 * @returns {boolean}
 */
export function askCanBeSeen({ hidden, dialogOpen }) {
  return !hidden && !dialogOpen;
}
