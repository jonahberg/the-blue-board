import { expect, it } from 'vitest';
import { nextMapLookup } from '../src/lib/map-lookup';

it('delays only the fourth and later picks inside twelve seconds', () => {
  let recent: number[] = [];
  function pick(now: number) {
    const next = nextMapLookup(recent, now);
    recent = next.recent;
    return next.delayMs;
  }
  expect([0, 4_000, 8_000, 11_999, 12_000].map(pick)).toEqual([0, 0, 0, 2_500, 2_500]);
  expect(recent).toEqual([8_000, 11_999, 12_000]);
  expect(pick(24_000)).toBe(0);
  expect(recent).toEqual([24_000]);
  expect(nextMapLookup([0, 4_000, 8_000], 12_000).delayMs).toBe(0);
});
