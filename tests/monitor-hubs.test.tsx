// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { MonitorHubs } from '../src/app/views/live/MonitorHubs';
import { HUB_ORDER, HUB_READING_STALE_MS } from '../src/lib/hub-health.js';
import { FAA_STALE_AFTER_MS } from '../src/lib/faa-freshness.js';

const now = Date.parse('2026-12-20T23:15:00Z');
const weather = vi.hoisted(() => vi.fn());
vi.mock('../src/app/state/hooks', () => ({ useNow: () => now }));
vi.mock('../src/app/state/weather', () => ({ useWeather: weather }));
vi.mock('../src/app/state/schedule', () => ({
  useHubHealth: () => ({
    hubs: HUB_ORDER.map((hub) => ({
      hub, otp: hub === 'GUM' ? null : hub === 'DEN' ? 35 : 92,
      source: hub === 'IAD' ? 'client' : 'server',
      asOfMs: hub === 'LAX' ? now - HUB_READING_STALE_MS - 1 : now,
    })),
  }),
}));
vi.mock('../src/app/state/irops', () => ({
  useIrops: () => ({ data: { hubMetrics: {
    GUM: { total: 15, departureTimesSeen: 0, departedWithoutTime: 10 },
    NRT: { boardDayOffset: -1 }, IAD: { boardDayOffset: -1 },
  } } }),
}));

const faa = { faaIndex: { ORD: { groundStop: true }, IAH: { groundDelay: true } }, faaAsOf: now };
const row = (code: string) => screen.getByRole('button', { name: new RegExp('^' + code) });
afterEach(cleanup);

it('lists the nine local clocks, prioritizes FAA restrictions and toggles the map filter', () => {
  weather.mockReturnValue(faa);
  const onHub = vi.fn();
  const view = render(<MonitorHubs hub="" onHub={onHub} />);
  expect(screen.getAllByRole('button')).toHaveLength(9);
  expect(row('ORD').textContent).toMatch(/17:15.*Ground stop.*92%/);
  expect(row('IAH').textContent).toContain('Ground delay program');
  expect(row('DEN').textContent).toContain('Mostly late');
  expect(row('NRT').textContent).toContain('08:15');
  fireEvent.click(row('ORD'));
  expect(onHub).toHaveBeenLastCalledWith('ORD');
  view.rerender(<MonitorHubs hub="ORD" onHub={onHub} />);
  expect(row('ORD').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(row('ORD'));
  expect(onHub).toHaveBeenLastCalledWith('');
});

it('qualifies yesterday and stale data and explains a missing rate without implying zero', () => {
  weather.mockReturnValue(faa);
  render(<MonitorHubs hub="" onHub={vi.fn()} />);
  expect(row('LAX').textContent).toContain('Stale');
  expect(row('NRT').textContent).toContain('Yesterday');
  expect(row('IAD').textContent).not.toContain('Yesterday');
  expect(row('GUM').textContent).toContain('No actual times');
  expect(row('GUM').textContent).not.toContain('%');
});

it('withholds old FAA programs and positive signals until the FAA answer is current', () => {
  for (const patch of [{ faaAsOf: null }, { faaStale: true }, { faaUnknownSince: now }, { faaAsOf: now - FAA_STALE_AFTER_MS - 1 }]) {
    weather.mockReturnValue({ ...faa, ...patch });
    const { unmount } = render(<MonitorHubs hub="" onHub={vi.fn()} />);
    expect(row('ORD').textContent).toContain('FAA unavailable');
    expect(screen.queryByText('Ground stop')).toBeNull();
    expect(screen.queryByText('Mostly on time')).toBeNull();
    unmount();
  }
});
