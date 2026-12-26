// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { drawMarkerBatches } from '../src/lib/marker-batches';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('bounds cold work, yields to camera changes and completes every row once', () => {
  const rows = Array.from({ length: 720 }, (_, i) => i);
  const painted: number[] = [];
  const centers = new Set<number>();
  let center = -98;
  drawMarkerBatches(rows, (i, lng) => {
    painted.push(i);
    centers.add(lng);
  }, () => center);
  expect(painted.length).toBeGreaterThan(0);
  expect(painted.length).toBeLessThan(rows.length);
  center = 179;
  vi.runAllTimers();
  expect(centers).toEqual(new Set([-98, 179]));
  expect(painted).toEqual(rows);
});

it('yields early if a phone is slow and cancels outstanding work', () => {
  const draw = vi.fn();
  vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(30);
  const cancel = drawMarkerBatches(Array(300).fill(1), draw, () => 0);
  expect(draw.mock.calls.length).toBeLessThan(32);
  const painted = draw.mock.calls.length;
  cancel();
  vi.runAllTimers();
  expect(draw).toHaveBeenCalledTimes(painted);
});
