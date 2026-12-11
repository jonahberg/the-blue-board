// ═══ CANCELLATIONS: CONFIRMED, OR NOT AT ALL ═══
// AeroDataBox has two cancellation words. "Canceled" is confirmed. "CanceledUncertain" is the
// provider saying it has no word on the flight, and it is almost always wrong: most such flights
// fly. So it is NOT a cancellation anywhere: the board shows it as "No update"
// (src/lib/schedule-status.js) and nothing counts it as a cancellation. Only "Canceled" says canceled.
//
// Shared by the board classifier, the sightings overlay, the IROPS index (api/irops.ts) and the watch
// engines, so "is this a cancellation?" has one answer on every surface.

/**
 * The provider's unconfirmed state, in every shape it arrives in: the normalizer's
 * generic text/type, and the raw provider word on old cached payloads ("CanceledUncertain").
 *
 * @param {object|null|undefined} status  a board row's `status`.
 * @returns {boolean}
 */
export function isCanceledUncertainStatus(status) {
  if (!status || typeof status !== 'object') return false;
  const generic = status.generic;
  if (generic?.status?.text === 'canceled_uncertain' || generic?.type === 'canceled_uncertain') return true;
  const text = String(status.text || '').toLowerCase();
  return text.includes('canceleduncertain') || text.includes('canceled uncertain');
}

/**
 * The unconfirmed state as a STATUS WORD — what the watch engines compare: the provider token
 * /api/flight-times passes through ("canceled_uncertain"), or the board label older builds showed
 * ("Likely Canceled"), which an older saved watch may still hold.
 *
 * @param {string|null|undefined} text
 * @returns {boolean}
 */
export function isLikelyCanceledText(text) {
  const s = String(text || '').toLowerCase();
  return s.includes('likely cancel') || s.includes('canceled_uncertain') || s.includes('canceleduncertain')
    || s.includes('canceled uncertain');
}

/**
 * Whether a board row is a cancellation: 'confirmed' when the provider's generic status is
 * canceled / cancelled, otherwise null. The unconfirmed state is null: it is not a cancellation.
 *
 * @param {object} fl  a normalized board row.
 * @returns {'confirmed'|null}
 */
export function cancellationKind(fl) {
  const text = String(fl?.status?.generic?.status?.text || '').toLowerCase();
  return text === 'canceled' || text === 'cancelled' ? 'confirmed' : null;
}
