// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { MonitorWeather } from '../src/app/views/live/MonitorWeather';
import { WX_HUBS } from '../src/lib/weather-cards.js';

const now = Date.parse('2026-01-01T00:10:00Z');
const raw = 'KORD 312355Z 24012G22KT 2SM BKN008 02/01 A2989 TEMPO 1/4SM RMK AO2 SLP122';
const prefs = { homeAirport: 'GUM' };
const records = {
  ORD: { icaoId: 'KORD', fltCat: 'VFR', rawOb: raw },
  GUM: { icaoId: 'PGUM', fltCat: 'VFR', temp: 25, obsTime: now / 1000 - 600, stale: true, cachedAt: now },
  DEN: { icaoId: 'KDEN', fltCat: 'VFR', temp: 6, obsTime: now / 1000 - 14400 },
  IAH: { icaoId: 'KIAH', rawOb: 'KIAH 011155Z 00000KT 10SM CLR', cachedAt: now },
};
vi.mock('../src/app/state/weather', () => ({ useWeather: () => ({ metarByHub: records }) }));
vi.mock('../src/app/state/hooks', () => ({ useNow: () => now }));
vi.mock('../src/app/state/prefs', () => ({ usePrefs: () => prefs }));
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => vi.fn() }));
afterEach(() => { cleanup(); prefs.homeAirport = 'GUM'; });

it('starts at home and sends hub picks to the map, following its selection back to the station', () => {
  const onHub = vi.fn();
  const { rerender, container } = render(<MonitorWeather hub="" onHub={onHub} />);
  expect(screen.getAllByRole('button')).toHaveLength(WX_HUBS.length);
  expect(screen.getByRole('button', { pressed: true }).textContent).toContain('GUM');
  expect(screen.getByText('PGUM')).toBeTruthy();
  expect(screen.getByText(/Stale report/)).toBeTruthy();
  expect(screen.getByText(/10 min ago/)).toBeTruthy();
  expect(screen.getByText('Raw report unavailable.')).toBeTruthy();
  expect(screen.getByText('25°C / 77°F')).toBeTruthy();
  expect(onHub).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'ORD IFR' }));
  expect(onHub).toHaveBeenCalledWith('ORD');
  rerender(<MonitorWeather hub="ORD" onHub={onHub} />);
  expect(container.querySelector('pre')?.textContent).toBe(raw);
  expect(screen.getByText(/Observed 23:55Z · 15 min ago/)).toBeTruthy();
  expect(screen.getByText('240° @ 12kt G22')).toBeTruthy();
  expect(screen.getByText('2 SM')).toBeTruthy();
  expect(screen.getByText(/800ft/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Full weather for ORD' }).getAttribute('href')).toBe('/?tab=weather&hub=ORD');
});

it('flags old observations and never substitutes another station when the selected one has no data', () => {
  const { rerender } = render(<MonitorWeather hub="DEN" onHub={vi.fn()} />);
  expect(screen.getByText(/Stale report/)).toBeTruthy();
  expect(screen.getByText(/240 min ago/)).toBeTruthy();
  rerender(<MonitorWeather hub="NRT" onHub={vi.fn()} />);
  expect(screen.getByText('RJAA')).toBeTruthy();
  expect(screen.getByText(/METAR unavailable/)).toBeTruthy();
  expect(screen.queryByText(/min ago/)).toBeNull();
  expect(screen.getByRole('link').getAttribute('href')).toBe('/?tab=weather&hub=NRT');
});

it('defaults to ORD without a home hub and leaves a future report age unknown despite a cache timestamp', () => {
  prefs.homeAirport = '';
  const { rerender } = render(<MonitorWeather hub="" onHub={vi.fn()} />);
  expect(screen.getByText('KORD')).toBeTruthy();
  rerender(<MonitorWeather hub="IAH" onHub={vi.fn()} />);
  expect(screen.getByText('Observation time unavailable')).toBeTruthy();
  expect(screen.queryByText(/min ago/)).toBeNull();
});
