import { describe, expect, it } from 'vitest';

import * as display from '../src/lib/cancellation-display.js';

// The figure labelled Canceled and the IROPS score count confirmed cancellations only. The
// provider's unconfirmed state reads "No update" on the rows and is never counted.

describe('IROPS_CANCELLATION_TOOLTIP', () => {
  it('says the figure and the score count confirmed cancellations only', () => {
    expect(display.IROPS_CANCELLATION_TOOLTIP).toMatch(/Canceled counts confirmed cancellations only, and so does the score/);
    expect(display.IROPS_CANCELLATION_TOOLTIP).toMatch(/“No update”/);
    expect(display.IROPS_CANCELLATION_TOOLTIP).not.toMatch(/Likely Canceled|unconfirmed/);
  });

  it('is the only thing left: no footnote about flights seen flying', () => {
    expect(Object.keys(display)).toEqual(['IROPS_CANCELLATION_TOOLTIP']);
  });
});
