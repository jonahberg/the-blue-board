import { describe, expect, it } from 'vitest';

import { isIsoDay } from '../src/lib/iso-day.js';

describe('isIsoDay', () => {
  it('accepts real days only', () => {
    expect(isIsoDay('2026-11-11')).toBe(true);
    expect(isIsoDay('2028-02-29')).toBe(true);
    for (const bad of ['2026-13-45', '2026-02-30', '2027-02-29', '2026-11-1', '11/11/2026', '', null, 20261111]) {
      expect(isIsoDay(bad), String(bad)).toBe(false);
    }
  });
});
