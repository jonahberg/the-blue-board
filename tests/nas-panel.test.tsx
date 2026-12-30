// @vitest-environment jsdom
/**
 * FAA text is escaped by React and the operations plan is always an outlook.
 *
 * An item's hub tags are links followed in place, so the panel is mounted in the providers a link
 * needs (UiProvider, ScheduleProvider, FollowProvider), with the Schedule store's watch-list
 * collaborators stubbed. The links themselves are tested in tests/weather-links.test.tsx.
 */

import { cleanup, fireEvent, render as renderBare, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FollowProvider } from '../src/app/state/follow-link';
import { ScheduleProvider } from '../src/app/state/schedule';
import { UiProvider } from '../src/app/state/ui';
import { NasPanel } from '../src/app/views/weather/NasPanel';
import type { NasData } from '../src/app/data/types';

vi.mock('../src/app/state/watch', () => ({ useWatch: () => ({ watched: [] }) }));
vi.mock('../src/app/state/watch-alerts', () => ({ useWatchAlerts: () => ({ observe: () => {} }) }));
const wx = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }));
vi.mock('../src/app/state/weather', () => ({ useWeatherOptional: () => wx.value }));

const render = (node: ReactElement) =>
  renderBare(
    <UiProvider>
      <ScheduleProvider>
        <FollowProvider>{node}</FollowProvider>
      </ScheduleProvider>
    </UiProvider>,
  );

afterEach(() => {
  wx.value = null;
  cleanup();
});

describe('NasPanel', () => {
  it('renders hostile upstream text as literal text, with no injected element', () => {
    const nas = {
      active: [],
      planned: [{ event: 'MIT', decoded: '<img src=x onerror=alert(1)> & co', time: '', affectedAirports: [] }],
    } as unknown as NasData;
    const { container } = render(<NasPanel nas={nas} />);
    expect(screen.getByText('<img src=x onerror=alert(1)> & co')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });

  it('shows a possible ground stop as an outlook without an active warning', () => {
    const nas = {
      active: [],
      planned: [
        { time: '', event: 'AFTER 1500\t-EWR GROUND STOP/DELAY PROGRAM POSSIBLE', decoded: 'AFTER 1500\t-EWR GROUND STOP/DELAY PROGRAM POSSIBLE', affectedAirports: ['EWR'], type: 'terminal' },
      ],
    } as unknown as NasData;
    const { container } = render(<NasPanel nas={nas} />);
    expect(screen.queryByText('Critical')).toBeNull();
    expect(screen.getByText('Outlook')).toBeTruthy();
    expect(screen.queryByText('In effect')).toBeNull();
    expect(container.textContent).toContain('After 1500Z');
    expect(container.querySelector('[class*="destructive"]')).toBeNull();
  });

  it('keeps an ACTIVE ground stop critical and red', () => {
    const nas = {
      active: [{ name: 'GS-EWR', reason: 'WX', affectedFacilities: ['EWR'] }],
      planned: [],
    } as unknown as NasData;
    render(<NasPanel nas={nas} />);
    expect(screen.getByText('Critical').className).toMatch(/\bdestructive\b/);
    expect(screen.getByText('En route programs')).toBeTruthy();
  });

  it('pairs the airport program and the outlook without turning a planned stop red', () => {
    const asOf = Date.parse('2026-12-30T06:18:00Z');
    wx.value = {
      faaIndex: { SFO: { programs: [{type: 'ground_delay', avgDelay: 325, endTime: '2026-12-30T07:59:00Z', reason: 'Wind'}] } },
      faaAsOf: asOf, nasAsOf: asOf, nasStale: false, faaStale: false,
    };
    const nas = { active: [], planned: [
      { event: 'AFTER 1500 -SFO GROUND STOP EXPECTED', type: 'terminal', affectedAirports: ['SFO'] },
      { event: 'AFTER 1500 -SKI COUNTRY ROUTES PROBABLE', type: 'enroute' },
    ] };
    const { container, rerender } = render(<NasPanel nas={nas} />);
    expect(screen.getAllByRole('link', {name:'SFO'})).toHaveLength(1);
    expect(container.textContent).toContain('5h 25m avg delay');
    expect(container.textContent).toContain('Tue 11:59 PM PST');
    expect(container.textContent).toContain('7:00 AM PST');
    expect(container.querySelector('[class*="destructive"]')).toBeNull();
    expect(screen.getByRole('button', {name:/Ski Country routes/i})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name:/my time zone/}));
    expect(screen.getByRole('button', {name:/in Zulu/})).toBeTruthy();
    wx.value = {...wx.value, nasStale: true};
    rerender(<UiProvider><ScheduleProvider><FollowProvider><NasPanel nas={nas} /></FollowProvider></ScheduleProvider></UiProvider>);
    expect(screen.queryByText('Outlook')).toBeNull();
    expect(screen.getByText('In effect')).toBeTruthy();
    expect(container.textContent).not.toContain('SKI COUNTRY');
  });
});
