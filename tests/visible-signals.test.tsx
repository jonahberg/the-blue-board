// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useVisibleSignal } from '../src/app/hooks/useVisibleSignal';
import { observeMonitorTime } from '../src/lib/monitor-time';

let visible = true;
const va = vi.fn();
let intersection: (ratio: number, width?: number) => void;
function foreground(value: boolean) {
  visible = value;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('va', va);
  visible = true;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible ? 'visible' : 'hidden');
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (entries: unknown[]) => void) {
      intersection = (ratio, width = 80) => cb([{
        intersectionRatio: ratio, isIntersecting: ratio > 0, intersectionRect: { width, height: 30 },
      }]);
    }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  cleanup();
  va.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('counts a continuous foreground exposure once, without counting refreshes or dismissed panels', () => {
  function Probe({ enabled = true, count = 0 }) {
    const ref = useVisibleSignal('brief', 'visible', 'live_map', enabled, 5000);
    return <div ref={ref}>{count}</div>;
  }
  const ui = render(<Probe />);
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  intersection(1, 0);
  advance(6000);
  intersection(1);
  advance(4200);
  intersection(0.3);
  advance(4000);
  intersection(0.5);
  advance(3000);
  foreground(false);
  advance(20000);
  foreground(true);
  advance(4000);
  ui.rerender(<Probe count={2} />);
  expect(va).not.toHaveBeenCalled();
  advance(1000);
  intersection(1);
  advance(6000);
  expect(va.mock.calls).toEqual([['event', {
    name: 'feature_signal', data: { feature: 'brief', action: 'visible', surface: 'live_map' },
  }]]);
  ui.rerender(<Probe enabled={false} />);
  ui.rerender(<Probe />);
  intersection(1);
  advance(4000);
  ui.unmount();
  intersection(1);
  advance(15000);
  expect(va).toHaveBeenCalledTimes(1);
});

it('restarts the visibility interval after a portal covering the panel closes', async () => {
  function Probe() {
    return <div ref={useVisibleSignal('trip_tools', 'visible', 'live')} />;
  }
  render(<Probe />);
  intersection(1);
  vi.advanceTimersByTime(900);
  const sheet = document.createElement('div');
  sheet.setAttribute('role', 'dialog');
  document.body.append(sheet);
  await Promise.resolve();
  vi.advanceTimersByTime(5000);
  sheet.remove();
  await Promise.resolve();
  vi.advanceTimersByTime(999);
  expect(va).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(va).toHaveBeenCalledTimes(1);
});

it('pauses the monitor clock in background tabs and caps long TV visits at four milestones', () => {
  const milestone = vi.fn();
  const stop = observeMonitorTime(document, milestone);
  vi.advanceTimersByTime(40_000);
  foreground(false);
  vi.advanceTimersByTime(3_600_000);
  foreground(true);
  vi.advanceTimersByTime(19_999);
  expect(milestone).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(milestone.mock.calls).toEqual([['visible_1m']]);
  vi.advanceTimersByTime(24 * 3_600_000);
  foreground(false);
  foreground(true);
  expect(milestone.mock.calls.flat()).toEqual(['visible_1m', 'visible_5m', 'visible_15m', 'visible_60m']);
  expect(vi.getTimerCount()).toBe(0);
  stop();
  const leave = observeMonitorTime(document, milestone);
  leave();
  vi.advanceTimersByTime(120_000);
  expect(milestone).toHaveBeenCalledTimes(4);
});
