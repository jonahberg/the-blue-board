// ═══ FAA PROGRAM WINDOW: DOES A PROGRAM COVER THIS MOMENT? ═══
// A ground delay program controls flights due to LAND at its airport between its start and its
// end. Two places ask whether it covers a flight: the delay-risk score (delay-risk.js, the
// `-faa-gdp` part) and the written explanation's fact sheet (delay-explain-facts.js programLines).
// Both ask here, so the score chip and the explanation can never disagree about it (Dec 2 2026).
//
// Pure, no imports. Every time is epoch SECONDS; each caller converts its own values first.

/**
 * @typedef {'inside'|'before-start'|'after-end'|'unknown'} ProgramWindowRelation
 */

/** A usable epoch-seconds value, or null. */
function seconds(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Where a moment sits against a program's scheduled window.
 *
 * The rules, in order:
 *  - no moment: `unknown`;
 *  - a known start later than the moment: `before-start`;
 *  - a known end earlier than the moment: `after-end`, with the whole minutes since the end
 *    (rounded down, so 60 min 59 s after the end is 60);
 *  - an unknown end: `unknown`;
 *  - otherwise `inside`. A moment exactly at the start or exactly at the end is inside.
 *
 * @param {{start?: number|null, end?: number|null, at?: number|null}} [window]  epoch seconds; a
 *   value that is not a positive finite number counts as unknown.
 * @returns {{relation: ProgramWindowRelation, minutesAfterEnd: number|null}}
 */
export function programWindowRelation({ start = null, end = null, at = null } = {}) {
  const moment = seconds(at);
  const from = seconds(start);
  const until = seconds(end);
  if (moment === null) return { relation: 'unknown', minutesAfterEnd: null };
  if (from !== null && from > moment) return { relation: 'before-start', minutesAfterEnd: null };
  if (until !== null && until < moment) return { relation: 'after-end', minutesAfterEnd: Math.floor((moment - until) / 60) };
  if (until === null) return { relation: 'unknown', minutesAfterEnd: null };
  return { relation: 'inside', minutesAfterEnd: null };
}
