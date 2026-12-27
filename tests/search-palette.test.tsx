// @vitest-environment jsdom
/**
 * ⌘K palette behaviour (F2, F7).
 *
 *  - F2: results are RANKED before the 20-row cap, so an airborne exact match is never sliced
 *    off behind twenty longer idents that happen to come first in feed order.
 *  - F7: the first row of the CURRENT result set is highlighted, so Enter works without an
 *    ArrowDown. Results land 150 ms after the keystroke; cmdk used to keep the previous
 *    query's first row as its value, which matched nothing once those rows unmounted.
 *  - The combobox has an accessible name.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FeedValue } from '../src/app/state/feed';
import type { ScheduleValue } from '../src/app/state/schedule';
import type { UiValue } from '../src/app/state/ui';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { SearchPalette } from '../src/app/features/SearchPalette';

const ctl = vi.hoisted(() => ({
  flights: [] as unknown[],
  boards: {} as Record<string, unknown>, goto: vi.fn(),
  select: vi.fn(),
  seed: vi.fn(), setTab: vi.fn(), preload: vi.fn(),
  setSearchOpen: vi.fn(),
  openAircraft: vi.fn(),
  openFr24: vi.fn(),
}));

vi.mock('../src/app/state/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/ui')>()),
  useUi: () =>
    ({
      searchOpen: true,
      setSearchOpen: ctl.setSearchOpen,
      select: ctl.select,
      openFr24: ctl.openFr24,
      openDelayExplain: () => {},
      openAircraft: ctl.openAircraft,
      setTab: ctl.setTab,
      seedConnection: ctl.seed,
      focusOn: () => {},
    }) as unknown as UiValue,
}));

vi.mock('../src/app/state/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/feed')>()),
  useFeed: () => ({ flights: ctl.flights }) as unknown as FeedValue,
}));

vi.mock('../src/app/state/schedule', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/schedule')>()),
  useSchedule: () => ({ boards: ctl.boards, goto: ctl.goto, preload: ctl.preload }) as unknown as ScheduleValue,
}));

const flight = (n: number | string, over: Record<string, unknown> = {}) => ({
  fr24id: `fr-${n}`,
  icao24: `a${n}`,
  lat: 40,
  lon: -90,
  hdg: 0,
  alt: 10000,
  spd: 200,
  vr: 0,
  squawk: null,
  acType: 'B789',
  reg: `N${70000 + Number(String(n).replace(/\D/g, '') || 0)}`,
  origin: 'SFO',
  dest: 'EWR',
  flightIATA: `UA${n}`,
  callsign: `UAL${n}`,
  onGround: false,
  airline: 'UAL',
  ...over,
});

beforeAll(() => {
  // cmdk scrolls the selected row into view; jsdom has no layout.
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.useFakeTimers();
  ctl.select.mockReset();
  ctl.seed.mockReset();
  ctl.setTab.mockReset();
  ctl.preload.mockReset();
  ctl.setSearchOpen.mockReset();
  ctl.openAircraft.mockReset();
  ctl.openFr24.mockReset();
  ctl.flights = [];
  ctl.boards = {};
  ctl.goto.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function type(value: string) {
  const input = screen.getByRole('combobox');
  fireEvent.change(input, { target: { value } });
  await act(async () => {
    vi.advanceTimersByTime(200);
  });
}

describe('SearchPalette', () => {
  it.each(['2', 'UA-02', 'UAL 002'])('resolves %s as a complete flight number', async query => {
    ctl.flights = [flight(20), flight(2)];
    render(<SearchPalette />);
    await type(query);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(ctl.select).toHaveBeenCalledWith({ kind: 'flight', flight: ctl.flights[1] });
    expect(ctl.preload).not.toHaveBeenCalled();
  });

  it('promotes an exact scheduled answer over live prefixes and past the schedule cap', async () => {
    ctl.flights = [flight(1234)];
    const row = (n: number) => ({ identification: { number: { default: 'UA' + n } } });
    const board = (offset: number, rows: unknown[]) => ({
      dir: 'departures', hub: 'ORD', dayStartSec: getStartOfHubDay('ORD', offset), rows,
    });
    ctl.boards = {
      yesterday: board(-1, [row(12)]),
      today: board(0, [...Array.from({ length: 26 }, (_, n) => row(1200 + n)), row(12)]),
    };
    render(<SearchPalette />);
    await type('UA12');
    const options = screen.getAllByRole('option');
    expect(options[0].textContent).toContain('UA12 ');
    expect(options[0].textContent).toContain('Today');
    expect(options[1].textContent).toContain('Yesterday');
    expect(options.filter(option => option.textContent?.includes('📅'))).toHaveLength(20);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(ctl.goto).toHaveBeenCalledWith({ hub:'ORD', dir:'departures', day:0, flight:'UA12' });
    expect(ctl.select.mock.calls).toEqual([[null]]); // Close the old sheet, never select the live prefix.
    expect(ctl.preload).not.toHaveBeenCalled();
  });

  it('recovers a padded ICAO query on a warmed board without choosing a similar live flight', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    ctl.flights = [flight(1234)];
    const view = render(<SearchPalette />);
    await type('UAL 0123');
    expect(ctl.preload).toHaveBeenCalledTimes(1);
    ctl.boards = { DEN: { dir: 'departures', hub: 'DEN', dayStartSec: getStartOfHubDay('DEN', 0),
      rows: [{ identification: { number: { default: 'UA123' } } }] } };
    view.rerender(<SearchPalette />);
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(va.mock.calls.map(([, event]) => event.data.action)).toEqual(['match_schedule', 'result_under_1s']);
    expect(screen.getAllByRole('option')[0].textContent).toContain('UA123 ');
    expect(screen.getByText('Similar live flights')).toBeTruthy();
  });

  it('offers the lookup while departures load and never reports a pending board as a miss', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    ctl.preload.mockImplementationOnce(onPending => onPending(pending));
    render(<SearchPalette />);
    await type('UA328');
    expect(screen.getByText('Checking departures…')).toBeTruthy();
    expect(screen.getAllByRole('option')[0].textContent).toContain('Times and gates for UA328');
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(va.mock.calls.map(([, event]) => event.data.action)).toEqual(['lookup_available']);
    await act(async () => { finish(); });
    expect(screen.queryByText('Checking departures…')).toBeNull();
    expect(screen.getByText(/Departure boards unavailable/)).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(600); });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(ctl.openFr24).toHaveBeenCalledWith('UA328', 'search_miss');
    expect(va.mock.calls.map(([, event]) => event.data.action)).toEqual(['lookup_available', 'no_coverage', 'choose_lookup']);
    expect(JSON.stringify(va.mock.calls)).not.toContain('328');
    expect(ctl.preload).toHaveBeenCalledTimes(1);
  });

  it('prioritizes the requested number over a longer live number, including on quick Enter', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    ctl.flights = [flight(1234)];
    render(<SearchPalette />);
    await type('UA123');
    expect(screen.getAllByRole('option')[0].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(ctl.preload).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Schedule and history for UA123')).toBeTruthy();
    expect(ctl.openFr24).toHaveBeenCalledWith('UA123', 'search_miss');
    expect(ctl.select).not.toHaveBeenCalled();
    expect(va.mock.calls.map(([, event]) => event.data.action)).toEqual(['lookup_available', 'choose_lookup']);
  });

  it('counts a settled exact answer once even as the feed refreshes', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    ctl.flights = [flight(123)];
    const view = render(<SearchPalette />);
    await type('UA123');
    await act(async () => { vi.advanceTimersByTime(600); });
    ctl.flights = [flight(123), flight(1234)];
    view.rerender(<SearchPalette />);
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(va.mock.calls).toEqual(['match_live', 'result_under_1s'].map(action => ['event', {
      name: 'feature_signal', data: { feature: 'search', action, surface: 'search_palette' },
    }]));
  });

  it('offers useful destinations on open, then hands off a pasted pair without warming boards', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    render(<SearchPalette />);
    expect(screen.getByText('Check my connection')).toBeTruthy();
    expect(screen.getByText('Compare flights')).toBeTruthy();
    expect(screen.getByText('Compare layovers')).toBeTruthy();
    expect(screen.getByText('Test a delay')).toBeTruthy();
    expect(screen.getByText('UA708 / UA43')).toBeTruthy();
    await type('UA 708 / UA43');
    expect(va).not.toHaveBeenCalled();
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(ctl.seed).toHaveBeenCalledWith('UA708', 'UA43');
    expect(va.mock.calls).toEqual([
      ['event', { name: 'feature_used', data: { feature: 'search', action: 'choose_connection', surface: 'search_palette' } }],
    ]);
    expect(ctl.setTab).toHaveBeenCalledWith('myflight', { scrollTo: 'myflight-check' });
    expect(ctl.preload).not.toHaveBeenCalled();
  });

  it('offers fleet tracking and route alternatives, with no preload and no flight identifier in analytics', () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    render(<SearchPalette />);
    expect(screen.getByText('Find alternatives')).toBeTruthy();
    fireEvent.click(screen.getByText('Track an aircraft'));
    expect(ctl.setTab).toHaveBeenCalledWith('fleet', { scrollTo: 'fleet-lookup-zone' });
    expect(ctl.preload).not.toHaveBeenCalled();
    expect(va.mock.calls).toEqual([
      ['event', { name: 'feature_used', data: { feature: 'search', action: 'fleet', surface: 'search_palette' } }],
    ]);
  });

  it('seeds a single live leg beside its exact result without exposing it to analytics', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    ctl.flights = [flight(123), flight(1234, { origin: 'DEN' })];
    render(<SearchPalette />);
    await type('UAL 123');
    const options = screen.getAllByRole('option');
    expect(options[0].getAttribute('aria-selected')).toBe('true');
    expect(options[0].textContent).toContain('UA123SFO');
    expect(options[1].textContent).toContain('Times and gates for UA123');
    expect(options[3].textContent).toContain('SFO → EWR');
    expect(options[4].textContent).toContain('UA1234DEN');
    fireEvent.click(screen.getByText('Check connection after UA123'));
    expect(ctl.select).toHaveBeenCalledWith(null);
    expect(ctl.setSearchOpen).toHaveBeenCalledWith(false);
    expect(ctl.seed).toHaveBeenCalledWith('UA123', '', { from: 'SFO', to: 'EWR' });
    expect(ctl.setTab).toHaveBeenCalledWith('myflight', { scrollTo: 'myflight-check' });
    expect(va.mock.calls).toEqual([
      ['event', { name: 'feature_used', data: { feature: 'search', action: 'check_connection', surface: 'search_palette' } }],
    ]);
  });

  it('does not use the route of a similar flight number for a connection or backup', async () => {
    ctl.flights = [flight(1234)];
    render(<SearchPalette />);
    await type('123');
    expect(screen.queryByText('Find alternatives')).toBeNull();
    fireEvent.click(screen.getByText('Check connection after UA123'));
    expect(ctl.seed).toHaveBeenCalledWith('UA123', '', undefined);
  });

  it('supports older task names and chooses the trip tool without preloading schedules', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    render(<SearchPalette />);
    await type('compare two layovers');
    expect(screen.getByRole('option').textContent).toContain('Compare layovers');
    await type('check a connection');
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(va.mock.calls).toEqual([
      ['event', { name: 'feature_used', data: { feature: 'search', action: 'choose_checker', surface: 'search_palette' } }],
    ]);
    expect(ctl.setTab).toHaveBeenCalledWith('myflight', { scrollTo: 'myflight-check' });
    expect(ctl.preload).not.toHaveBeenCalled();
  });

  it('offers a typed route without warming boards or hiding reverse-direction live flights', async () => {
    ctl.flights = [flight(12, { origin: 'ORD', dest: 'LGA' })];
    render(<SearchPalette />);
    await type('lga to ord');
    expect(screen.getByRole('option', { name: /Compare flights LGA → ORD/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('UA12')).toBeTruthy();
    await type('ord den');
    expect(screen.getByRole('option', { name: /Compare flights ORD → DEN/ }).getAttribute('aria-selected')).toBe('true');
    expect(ctl.preload).not.toHaveBeenCalled();
  });

  it('gives an exact hub a local airport menu even when no flights are in the air', async () => {
    render(<SearchPalette />);
    await type('EWR');
    expect(screen.getByText('Compare flights from EWR')).toBeTruthy();
    fireEvent.click(screen.getByText('EWR weather and FAA delays'));
    expect(ctl.setTab).toHaveBeenCalledWith('weather', { scrollTo: 'hub-card-EWR' });
    expect(ctl.preload).not.toHaveBeenCalled();
  });

  it('keeps a quick Enter on a new query from activating a previous travel tool', () => {
    render(<SearchPalette />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'UA1' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(ctl.setTab).not.toHaveBeenCalled();
  });

  it('lists an airborne exact match first even when 25 longer idents precede it in the feed', async () => {
    ctl.flights = [...Array.from({ length: 25 }, (_, i) => flight(200 + i)), flight(2)];
    render(<SearchPalette />);
    await type('UA2');
    const options = screen.getAllByRole('option');
    expect(options.filter(item => item.getAttribute('data-value')?.startsWith('fr-'))).toHaveLength(20);
    expect(options[0].textContent).toContain('UA2SFO');
  });

  it('pre-selects the first result of the current query so Enter selects it', async () => {
    ctl.flights = [flight(100, { origin: 'ORD' }), flight(24990, { reg: 'N24990', origin: 'IAH' })];
    render(<SearchPalette />);
    await type('ORD');
    // Keystroke by keystroke, as a person types: every change re-runs cmdk's own
    // "select the first item" against the rows still on screen from the previous query.
    for (let i = 1; i <= 'N24990'.length; i++) {
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'N24990'.slice(0, i) } });
    }
    await act(async () => {
      vi.advanceTimersByTime(200);
    });

    const selected = document.querySelectorAll('[cmdk-item][aria-selected="true"]');
    expect(selected).toHaveLength(1);
    expect(selected[0].textContent).toContain('N24990');

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(ctl.select).toHaveBeenCalledTimes(1);
    expect(ctl.select.mock.calls[0][0].flight.reg).toBe('N24990');
  });

  it('gives the combobox an accessible name', () => {
    render(<SearchPalette />);
    const input = screen.getByRole('combobox');
    const labelId = input.getAttribute('aria-labelledby');
    const label = labelId ? document.getElementById(labelId) : null;
    expect(label?.textContent).toBe('Search by flight number, route, tail number or two connecting flights');
  });

  it('offers the aircraft dialog first for a registration that is not airborne (D5)', async () => {
    // Live audit Sep 28 2026: ⌘K "N14534" (on the ground) offered only "Open the Schedule tab";
    // ?aircraft=N14534 opens the aircraft dialog, and the palette now does too.
    render(<SearchPalette />);
    await type('n14534');
    const options = screen.getAllByRole('option');
    expect(options[0].textContent).toContain('Open aircraft details');
    expect(options[0].textContent).toContain('N14534');
    const scheduleIndex = options.findIndex((o) => o.textContent?.includes('Open the Schedule tab'));
    expect(scheduleIndex).toBeGreaterThan(0);
    // Enter acts on it without an ArrowDown (F7).
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(ctl.openAircraft).toHaveBeenCalledWith('N14534');
  });
});
