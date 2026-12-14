// The line a My Flights card shows when its status is another leg's (Dec 2026).
//
// A card follows its flight number, and one number often flies two legs a day: a card headed
// "SFO → SAN" can show the EWR→SFO leg's status, times and gates. It says so in words, decided by
// the test the risk score and the explanation already use for "this answer is another leg"
// (delay-explain-inputs.js myFlightOtherLeg), with the card's own route ends. An end the card does
// not know ('' or the '?' a route saved from a live row with no destination carries) shows nothing.

import { describe, expect, it } from 'vitest';

import { myFlightOtherLeg } from '../src/lib/delay-explain-inputs.js';
import { myFlightOtherLegNote } from '../src/lib/my-flight-leg-note.js';

const td = (origin, destination) => ({ success: true, origin: { iata: origin }, destination: { iata: destination } });

describe('myFlightOtherLegNote', () => {
  it('names the flight and the leg its answer is about, with the header\'s arrow', () => {
    expect(myFlightOtherLegNote('UA794', 'SFO', 'SAN', td('EWR', 'SFO'))).toBe("Status shown is for UA794's EWR → SFO leg.");
    expect(myFlightOtherLegNote('UA1872', 'IAH', 'MSP', td('MCO', 'IAH'))).toBe("Status shown is for UA1872's MCO → IAH leg.");
  });

  it('nothing when the answer is this card\'s leg (in any case)', () => {
    expect(myFlightOtherLegNote('UA794', 'SFO', 'SAN', td('SFO', 'SAN'))).toBe('');
    expect(myFlightOtherLegNote('UA794', 'sfo', 'san', td('SFO', 'SAN'))).toBe('');
  });

  it('nothing when the answer names no airports, or there is no answer', () => {
    expect(myFlightOtherLegNote('UA794', 'SFO', 'SAN', td('EWR', ''))).toBe('');
    expect(myFlightOtherLegNote('UA794', 'SFO', 'SAN', td('', 'SFO'))).toBe('');
    expect(myFlightOtherLegNote('UA794', 'SFO', 'SAN', null)).toBe('');
    expect(myFlightOtherLegNote('UA794', 'SFO', 'SAN', { success: false })).toBe('');
  });

  it('nothing when an end of the card\'s route is unknown: "IAH → ?"', () => {
    // resolveMyFlightRoute('IAH→?') gives destCode '?', which myFlightOtherLeg reads as a code.
    expect(myFlightOtherLeg('IAH', '?', td('MCO', 'IAH'))).toEqual({ origin: 'MCO', destination: 'IAH' });
    expect(myFlightOtherLegNote('UA1872', 'IAH', '?', td('MCO', 'IAH'))).toBe('');
    expect(myFlightOtherLegNote('UA1872', 'IAH', '?', td('IAH', 'MSP'))).toBe('');
    expect(myFlightOtherLegNote('UA1872', '?', 'MSP', td('MCO', 'IAH'))).toBe('');
    expect(myFlightOtherLegNote('UA1872', 'IAH', '', td('MCO', 'IAH'))).toBe('');
    expect(myFlightOtherLegNote('UA1872', '', '', td('MCO', 'IAH'))).toBe('');
  });

  it('with both ends known, it shows exactly when myFlightOtherLeg finds another leg', () => {
    const codes = ['MCO', 'IAH', 'MSP', 'EWR'];
    for (const o of codes) for (const d of codes) for (const ao of [...codes, '']) for (const ad of [...codes, '']) {
      const answer = td(ao, ad);
      expect(myFlightOtherLegNote('UA1', o, d, answer) !== '').toBe(myFlightOtherLeg(o, d, answer) !== null);
    }
  });
});
