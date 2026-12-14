// ═══ MY FLIGHTS: SAYING WHICH LEG A CARD'S STATUS IS ABOUT ═══
// A watch follows its flight number, and one number often flies two legs a day (UA794: Newark to
// San Francisco, then San Francisco to San Diego). A card keeps the route it was saved with in its
// header (my-flights.js resolveMyFlightRoute), while its status, times and gates come from whichever
// leg /api/flight-times answered with. This only puts that in words; it changes nothing the card
// asks for, scores or stores.

import { myFlightOtherLeg } from './delay-explain-inputs.js';

/** A route end the card knows: not empty, and not the '?' a route saved without that end carries. */
function knownEnd(code) {
  const c = String(code || '').trim();
  return c !== '' && c !== '?';
}

/**
 * The line a My Flights card shows above its status when the answer is about another leg of the
 * same number, or '' when it is this card's leg or either end of the card's route is unknown.
 * "Another leg" is myFlightOtherLeg's test, the one the card's risk score and its explanation use.
 *
 * @param {string} flight  the watched flight number, as the card prints it.
 * @param {string} origCode  the card's origin (resolveMyFlightRoute).
 * @param {string} destCode  the card's destination.
 * @param {any} td  the flight-times payload the card shows.
 * @returns {string}  e.g. "Status shown is for UA794's EWR → SFO leg."
 */
export function myFlightOtherLegNote(flight, origCode, destCode, td) {
  if (!knownEnd(origCode) || !knownEnd(destCode)) return '';
  const leg = myFlightOtherLeg(origCode, destCode, td);
  return leg ? `Status shown is for ${flight}'s ${leg.origin} → ${leg.destination} leg.` : '';
}
