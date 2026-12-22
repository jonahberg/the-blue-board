// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TripAlertProvider, TripBanner, usePublishTripAlert, useTripAlert, useVisibleTripAlert } from '../src/app/state/trip-alert';
import { OpenTripTools, TripTools, useTripTools } from '../src/app/views/live/TripTools';

const ui = vi.hoisted(() => ({
  tab: 'live', announce: vi.fn(), setTab: vi.fn(), setSearchOpen: vi.fn(), watched: [] as { flight: string }[],
}));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ui }));
vi.mock('../src/app/state/watch', () => ({ useWatch: () => ui }));
vi.mock('../src/app/views/live/MapControls', () => ({ MAP_BUTTON: '' }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  ui.watched = [];
});

function Panel({ short = false, mobile = false }) {
  const tools = useTripTools(short);
  return tools.show ? <TripTools controls={tools} mobile={mobile} /> : <OpenTripTools controls={tools} phone />;
}
const button = (name: string) => screen.getByRole('button', { name });
const link = (name: string) => screen.getByRole('link', { name });

it('opens the right tool for each task and keeps an ordinary link to the checker', () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  render(<Panel />);
  expect(link('Compare flights').getAttribute('href')).toBe('/routes');
  expect(link('Compare layovers').getAttribute('href')).toBe('/routes/compare');
  expect(va).not.toHaveBeenCalled();
  fireEvent.click(button('Flight, route, tail or connection'));
  expect(ui.setSearchOpen).toHaveBeenCalledWith(true);
  const checker = link('Check my connection');
  expect(checker.getAttribute('href')).toBe('/?tab=myflight&section=connection');
  fireEvent.click(checker);
  expect(ui.setTab).toHaveBeenCalledWith('myflight', { scrollTo: 'myflight-check' });
  expect(va.mock.calls).toEqual([
    ['event', { name: 'feature_used', data: { feature: 'trip_tools', action: 'search', surface: 'live' } }],
    ['event', { name: 'feature_used', data: { feature: 'trip_tools', action: 'check_connection', surface: 'live' } }],
  ]);
});

it('keeps the manual map choice and keyboard focus through a reload and a turn to landscape', () => {
  const first = render(<Panel />);
  fireEvent.click(button('Hide trip tools'));
  expect(document.activeElement).toBe(button('Trip tools'));
  first.unmount();
  const next = render(<Panel />);
  expect(button('Trip tools')).toBeTruthy();
  next.rerender(<Panel short />);
  fireEvent.click(button('Trip tools'));
  expect(link('Compare flights')).toBeTruthy();
  next.rerender(<Panel />);
  fireEvent.click(button('Trip tools'));
  expect(document.activeElement).toBe(button('Hide trip tools'));
  next.unmount();
  render(<Panel />);
  expect(link('Compare flights')).toBeTruthy();
});

it('restores saved flights when a warning is dismissed while continuing to suppress other prompts', () => {
  ui.watched = [{ flight: 'UA123' }, { flight: 'UA456' }];
  function View() {
    usePublishTripAlert({ key: 'tight', message: 'Tight at ORD', id: 'ord' });
    const visible = useVisibleTripAlert();
    const risk = useTripAlert();
    return <><TripBanner />{!visible && <Panel />}{!risk && <span>Support prompt</span>}</>;
  }
  render(<TripAlertProvider><View /></TripAlertProvider>);
  expect(screen.queryByText('Compare flights')).toBeNull();
  fireEvent.click(button('Dismiss connection alert'));
  expect(screen.queryByText('Support prompt')).toBeNull();
  fireEvent.click(button('My flights, UA123 and 1 more'));
  expect(ui.setTab).toHaveBeenCalledWith('myflight');
});

it('puts one search action below the phone map with watched flights and a reversible hide control', () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  ui.watched = [{ flight: 'UA123' }];
  render(<Panel mobile />);
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Find a flight/ }));
  expect(ui.setSearchOpen).toHaveBeenCalledWith(true);
  fireEvent.click(button('My flights, UA123'));
  expect(ui.setTab).toHaveBeenCalledWith('myflight');
  fireEvent.click(button('Hide trip tools'));
  fireEvent.click(button('Trip tools'));
  expect(document.activeElement).toBe(button('Hide trip tools'));
  expect(va.mock.calls.map(([, event]) => event.data.action)).toEqual(['search', 'my_flights', 'collapse', 'expand']);
  expect(JSON.stringify(va.mock.calls)).not.toContain('UA123');
});

it('does not treat selecting search in the landscape sheet as a manual collapse', () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  render(<Panel short />);
  fireEvent.click(button('Trip tools'));
  fireEvent.click(button('Flight, route, tail or connection'));
  expect(va.mock.calls.map(([, event]) => event.data.action)).toEqual(['expand', 'search']);
});
