// Client-fallback IROPS severity engine: the F017 weighted score, the
// score→label/class thresholds, and the small-sample rate floor. Both updateIrops
// (client fallback) and renderIropsFromAPI (server path) import these so the
// <20/<40 thresholds live in exactly one place and cannot silently drift apart.

// F007/F015: a cancellation RATE from a tiny sample is a lie — one cancelled GUM
// flight on a 4-flight board is not a "25% cancellation rate". Only publish a rate
// when total >= 10 OR cancellations >= 3; below the floor, expose raw counts only.
export function iropsRateFloor(total, cancellations) {
  return total >= 10 || cancellations >= 3;
}

// F017: weight each flight once — 60m+ delays are ×2, the exclusive 30–60m bucket is
// ×1 (a 61-min delay must not score 1+2=3, i.e. as much as a cancellation). delayed30
// stays cumulative so the caller's ">30m" card remains truthful.
export function iropsScore({ cancellations = 0, delayed60 = 0, delayed30 = 0, diversions = 0, total = 0 } = {}) {
  if (!(total > 0)) return 0;
  const delayed30to60 = Math.max(0, delayed30 - delayed60);
  return ((cancellations * 3 + delayed60 * 2 + delayed30to60 + diversions * 2) / total * 100).toFixed(1);
}

// F007/F015 applied: turn /api/irops `hubMetrics` into the per-hub descriptor the
// delay-risk engine reads (`originIrops`/`destinationIrops`). Extracted verbatim from
// src/dashboard/main.js renderIropsFromAPI's hubMetrics loop.
//
// Counts are ALWAYS published (a consumer can still say "1 of 4 cancelled"); the two
// RATES are null below the floor, so every rate threshold downstream degrades to
// "signal omitted" rather than to a zero or a small-sample spike.
//
// @param {Record<string, {total?: number, cancellations?: number, delayed60?: number}>} hubMetrics
// @returns {Record<string, {cancellations: number, total: number, cancellationRate: number|null, delayed60Rate: number|null}>}
export function iropsHubRates(hubMetrics) {
  const byHub = {};
  for (const [hub, m] of Object.entries(hubMetrics || {})) {
    if (!m || !(m.total > 0)) continue;
    const cancellations = m.cancellations || 0;
    const hasRateFloor = iropsRateFloor(m.total, cancellations);
    byHub[hub] = {
      cancellations,
      total: m.total,
      cancellationRate: hasRateFloor ? Math.round((cancellations / m.total) * 100) : null,
      delayed60Rate: hasRateFloor ? Math.round(((m.delayed60 || 0) / m.total) * 100) : null,
    };
  }
  return byHub;
}

// ── The bands (v1.12.0, Oct 3 2026; were <5 / <15 since Jul 2026) ──
// The old cutoffs were picked before the index measured delay at the gate and before "Likely
// Canceled" flights the live feed saw fly were dropped from it; on the corrected index every
// recent day still read SIGNIFICANT. Full-day departure scores, uncertain-but-seen-flying removed:
//
//   day            D15 on-time   score    old band       new band
//   Sat Oct 3      calm          ≈ 18     SIGNIFICANT    NORMAL
//   Wed Sep 30     66%           ≈ 23–27  SIGNIFICANT    MINOR
//   Fri Oct 2      57%           ≈ 32–35  SIGNIFICANT    MINOR
//   Thu Oct 1      46%           ≈ 34–38  SIGNIFICANT    MINOR
//   Fri Jul 3      meltdown      56.7     SIGNIFICANT    SIGNIFICANT   (151 cancels, 17 ground stops)
//
// Owner-approved. Four ordinary days and one meltdown is a thin base: recheck against the first
// real weather day (docs/specs/irops-delay-measurement.md). The index is one input to the network
// status — a ground stop, a closure or a hub under 50% on-time still reads "Disrupted" whatever it
// says (src/lib/ops-health.js networkStatus).
export const IROPS_MINOR_AT = 20;
export const IROPS_SIGNIFICANT_AT = 40;

// ── The divisor (Dec 2026) ──
// /api/irops divides by the flights due so far: rows whose scheduled departure has come on their own
// board's clock. Nothing counts before its scheduled time, top or bottom: a cancellation known in the
// morning for an afternoon flight counts when that flight was due to leave. It used to divide by every
// row on today's boards, so each morning the top held only the flights already due while the bottom
// held the whole day, and the index crept up all day whatever was happening. The bands above were set
// on whole-day rates; at the end of a day the two agree.
//
// The floor: at the start of a day only a handful of flights are due, and a few late ones
// would swing the label (three flights an hour late among five due would read 120). So the divisor
// is never fewer than this many flights, or than every row on the boards when they hold fewer. At
// 200, one cancellation moves the index 1.5 points.
export const IROPS_DIVISOR_FLOOR = 200;

/**
 * What the index divides by: the flights due so far, never fewer than IROPS_DIVISOR_FLOOR (or than
 * every row, when the boards hold fewer).
 * @param {number} dueFlights
 * @param {number} totalFlights  every row on the boards
 */
export function iropsDivisor(dueFlights, totalFlights) {
  return Math.max(dueFlights, Math.min(totalFlights, IROPS_DIVISOR_FLOOR));
}

// ── Previous-day boards (Dec 2026) ──
// /api/irops reads a hub's previous local day's board from its local midnight until its 6 AM rollover
// (hubTz.js BOARD_ROLLOVER_HOUR). Every flight on a finished day is due, so once another hub has begun
// a new day, a finished board would outweigh the few flights due so far on the new one, and the index
// would read the previous evening at a hub that has not opened yet. Such a board is left out of the
// network index once another hub's board began more than this long after it. Tokyo and Guam begin
// their day at most 11 hours after a US hub begins its own (Newark in summer), so their current
// boards never push a US hub out; a US hub's new day begins 13 or more hours after their previous
// day began, so it does push theirs out.
export const IROPS_PREVIOUS_DAY_GAP_SEC = 12 * 60 * 60;

/**
 * The hubs whose boards the network index leaves out: the board's own day is over (`nowSec` at or past
 * its end) and another hub's board began more than IROPS_PREVIOUS_DAY_GAP_SEC after it began. A hub on
 * its current day's board is never left out, and neither is the board that began last, so at least
 * one board always stays in.
 * @param {Record<string, {startSec: number, endSec: number}|null|undefined>} boardDays  each hub's
 *   board day (api/irops.ts getHubBoardDay), for the hubs whose boards have rows; null when unknown.
 * @param {number} nowSec
 * @returns {string[]} sorted
 */
export function iropsHubsLeftOut(boardDays, nowSec) {
  const known = Object.entries(boardDays || {}).filter(([, d]) => d && Number.isFinite(d.startSec) && Number.isFinite(d.endSec));
  if (known.length === 0) return [];
  const latestStart = Math.max(...known.map(([, d]) => d.startSec));
  return known
    .filter(([, d]) => nowSec >= d.endSec && latestStart - d.startSec > IROPS_PREVIOUS_DAY_GAP_SEC)
    .map(([hub]) => hub)
    .sort();
}

/** The bands in words, for the explainer tooltips — built from the constants so copy cannot drift. */
export const IROPS_BANDS_TEXT =
  `Normal under ${IROPS_MINOR_AT} · Minor ${IROPS_MINOR_AT}–${IROPS_SIGNIFICANT_AT} · Significant ${IROPS_SIGNIFICANT_AT}+`;

// ── Acting on a band change (Dec 2026) ──
// Divided by the flights due so far, the index is a running rate: on a day whose rate sits near a
// line it can cross the line many times, where the whole-day formula climbed past it once. What acts
// on a band change and remembers the band it last acted on (the screen-reader announcer, the brief
// job) moves UP a band as soon as the index reaches the line and DOWN only once it is this many points
// under it. The number, the card and the header chip show the current reading. 4 was the smallest
// margin with no band acted on and then withdrawn on any of 60 synthetic days at each rate tried
// either side of 20 and of 40.
export const IROPS_BAND_DOWN_MARGIN = 4;

/** Each band's label, as iropsScoreLabel() prints it. */
export const IROPS_BAND_LABEL = Object.freeze({
  normal: 'NORMAL OPERATIONS',
  minor: 'MINOR DISRUPTION',
  significant: 'SIGNIFICANT DISRUPTION',
});

/**
 * The band of one reading, or null when it is not a number.
 * @param {number|string|null|undefined} score
 * @returns {'normal'|'minor'|'significant'|null}
 */
export function iropsBand(score) {
  if (score === null || score === undefined || score === '') return null;
  const n = Number(score);
  if (!Number.isFinite(n)) return null;
  return n < IROPS_MINOR_AT ? 'normal' : n < IROPS_SIGNIFICANT_AT ? 'minor' : 'significant';
}

/**
 * The band to act on, given the band last acted on and the new reading: up as soon as the reading
 * reaches a line, down only once it is IROPS_BAND_DOWN_MARGIN or more under it. With no band acted on
 * yet (or one it does not know) it is the reading's band; with no reading it keeps the band.
 * @param {string|null|undefined} lastBand
 * @param {number|string|null|undefined} score
 * @returns {'normal'|'minor'|'significant'|null}
 */
export function iropsBandHeld(lastBand, score) {
  const raw = iropsBand(score);
  const last = lastBand === 'normal' || lastBand === 'minor' || lastBand === 'significant' ? lastBand : null;
  if (raw === null) return last;
  const rank = { normal: 0, minor: 1, significant: 2 };
  if (last === null || rank[raw] >= rank[last]) return raw;
  const n = Number(score);
  if (n <= IROPS_MINOR_AT - IROPS_BAND_DOWN_MARGIN) return 'normal';
  if (last === 'significant' && n <= IROPS_SIGNIFICANT_AT - IROPS_BAND_DOWN_MARGIN) return 'minor';
  return last;
}

export function iropsScoreCls(score) {
  return score < IROPS_MINOR_AT ? 'low' : score < IROPS_SIGNIFICANT_AT ? 'med' : 'high';
}

export function iropsScoreLabel(score) {
  return score < IROPS_MINOR_AT
    ? 'NORMAL OPERATIONS'
    : score < IROPS_SIGNIFICANT_AT ? 'MINOR DISRUPTION' : 'SIGNIFICANT DISRUPTION';
}
