// ═══ FAA PROGRAM WINDOW: DOES A PROGRAM STILL COVER THIS MOMENT? ═══
// A ground delay program holds flights due to LAND at its airport until its scheduled end. Two places
// ask whether it covers a flight: the delay-risk score (delay-risk.js, the `-faa-gdp` part) and the
// written explanation's fact sheet (delay-explain-facts.js programLines). Both ask here, so the score
// chip and the explanation can never disagree about it (Dec 2 2026).
//
// Only the END is read. A program's listed start is not a reliable first start: on Dec 2 2026 the
// feed gave the Phoenix program a start of 19:00Z while flights due to land there earlier were already
// being held (it moved with a revision of the program), and the prediction log measured "lands before
// the scheduled end" only. Do not add the start back without measuring it.
//
// Pure, no imports. Every time is epoch SECONDS; each caller converts its own values first.

/**
 * @typedef {'inside'|'after-end'|'unknown'} ProgramWindowRelation
 */

/** A usable epoch-seconds value, or null. */
function seconds(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Where a moment sits against a program's scheduled end.
 *
 * The rules, in order:
 *  - no moment, or no end: `unknown`;
 *  - an end earlier than the moment: `after-end`, with the whole minutes since the end (rounded
 *    down, so 60 min 59 s after the end is 60);
 *  - otherwise `inside`. A moment exactly at the end is inside.
 *
 * @param {{end?: number|null, at?: number|null}} [window]  epoch seconds; a value that is not a
 *   positive finite number counts as unknown.
 * @returns {{relation: ProgramWindowRelation, minutesAfterEnd: number|null}}
 */
export function programWindowRelation({ end = null, at = null } = {}) {
  const moment = seconds(at);
  const until = seconds(end);
  if (moment === null || until === null) return { relation: 'unknown', minutesAfterEnd: null };
  if (until < moment) return { relation: 'after-end', minutesAfterEnd: Math.floor((moment - until) / 60) };
  return { relation: 'inside', minutesAfterEnd: null };
}
