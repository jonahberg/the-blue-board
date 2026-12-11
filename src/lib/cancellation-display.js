// ═══ CANCELLATIONS, FOR DISPLAY ═══
// A figure labelled "canceled" counts the provider's CONFIRMED cancellations, and so does the IROPS
// score. The provider's unconfirmed state ("CanceledUncertain") is the provider having no word on a
// flight, not a cancellation (src/lib/cancellation.js): the rows say "No update" and nothing counts
// it. The bands (NORMAL < 20 / MINOR 20–40 / SIGNIFICANT ≥ 40) live in irops-score.js.

/**
 * The IROPS "?" tooltip's sentence about cancellations — shared by the server and the
 * loaded-boards fallback so the two cannot drift.
 */
export const IROPS_CANCELLATION_TOOLTIP =
  'Canceled counts confirmed cancellations only, and so does the score. A flight the schedule provider has no word on shows “No update” and is not counted.';
