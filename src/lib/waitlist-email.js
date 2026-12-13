// ═══ WHICH ADDRESSES THE EMAIL LIST CAN STORE ═══
// The waitlist table checks every address against its own pattern (CHECK waitlist_email_format,
// sql/006_waitlist_checks.sql, matched case-insensitively with `~*`). Until Dec 2026 the sign-up
// function (api/waitlist.ts) only checked that the input was shaped like an address, so one with
// an apostrophe, an accent, an `&`, a trailing dot or an underscore in the domain passed it,
// failed the insert, and the visitor was told "please try again" for an address that could never
// be stored. The function now checks the table's own pattern first and answers in plain words.
// tests/waitlist-email.test.js compares this pattern with the SQL, so the two cannot drift apart.

/**
 * The table's pattern, character for character. The `i` flag alone, like `~*`: with `u` as well,
 * `[a-z]` would also match a few non-ASCII letters (U+017F, U+212A) that the table refuses.
 */
export const WAITLIST_EMAIL_PATTERN = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

/** The 400 for an address the list cannot store. It is the list's limit, not the visitor's mistake. */
export const UNSUPPORTED_EMAIL_MESSAGE =
  "Sorry, the sign-up can't take this address: it only handles the letters a to z, numbers and . _ % + -. That's a limit on our side, not a mistake in your address.";

/**
 * Can the list store this address? Pass it as it will be written (trimmed and lowercased).
 * @param {unknown} email
 * @returns {boolean}
 */
export function waitlistCanStore(email) {
  return typeof email === 'string' && WAITLIST_EMAIL_PATTERN.test(email);
}

/**
 * An ordinary, well-formed address, in any script: a local part of letters, digits and the
 * symbols addresses may carry (`! # $ % & ' * + / = ? ^ _ \` { | } ~ -`), dots only between them;
 * then a domain of dot-separated labels (letters, digits, `_`, inner hyphens) ending in a
 * top-level domain of two or more letters, or `xn--…`. A trailing comma, `>`, `;`, a one-letter
 * or numbered ending, a doubled or trailing dot: none of those passes, and those are typing slips.
 */
const WELL_FORMED_EMAIL =
  /^[\p{L}\p{M}\p{N}!#$%&'\u2019*+\/=?^_`{|}~-]+(?:\.[\p{L}\p{M}\p{N}!#$%&'\u2019*+\/=?^_`{|}~-]+)*@(?:[\p{L}\p{M}\p{N}_](?:[\p{L}\p{M}\p{N}_-]*[\p{L}\p{M}\p{N}_])?\.)+(?:\p{L}[\p{L}\p{M}]+|xn--[a-z0-9-]+)$/u;

/**
 * What to tell the visitor about an address (as it will be written): `ok` when the list can store
 * it; `unsupported` when it is well formed but the table's rule refuses it (the list's limit,
 * UNSUPPORTED_EMAIL_MESSAGE); `invalid` when it is not a well-formed address at all (a typing
 * slip, the ordinary "check your address"). The table's rule comes first, so nothing it would
 * store is ever refused.
 * @param {unknown} email
 * @returns {'ok' | 'unsupported' | 'invalid'}
 */
export function waitlistEmailVerdict(email) {
  if (waitlistCanStore(email)) return 'ok';
  return typeof email === 'string' && WELL_FORMED_EMAIL.test(email) ? 'unsupported' : 'invalid';
}
