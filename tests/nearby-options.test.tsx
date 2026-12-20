// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Board } from '../src/app/state/schedule';
import { NearbyOptions } from '../src/app/views/myflight/NearbyOptions';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { nearbyDestinations, nearbyRecoveryOptions } from '../src/lib/nearby-options.js';
import { rankRecoveryOptions } from '../src/lib/recovery-options.js';
import fixture from './fixtures/schedule-board-rows.json';

const source = fixture.UA2278_SFO_departures;
const nowMs = Math.floor(fixture.capturedAt / 60) * 60_000;
const seconds = (minutes: number) => nowMs / 1000 + minutes * 60;
const iso = (minutes: number) => new Date(seconds(minutes) * 1000).toISOString();
function connection(dest = 'EWR', from = 'LAX') {
  return {
    hub: 'SFO',
    inbound: { w: { flight: 'UA1' }, td: {
      origin: { iata: from }, destination: { iata: 'SFO', terminal: '2' },
      arrival: { gate: { scheduled: iso(5), estimated: iso(15) } },
    } },
    outbound: { w: { flight: 'UA2' }, td: {
      origin: { iata: 'SFO' }, destination: { iata: dest }, departure: { gate: { scheduled: iso(45) } },
    } },
  };
}
function row(flight: string, destination: string, dep: number, arr: number) {
  return {
    ...source, identification: { number: { default: flight } },
    airport: { ...source.airport, destination: { code: { iata: destination } } },
    time: { scheduled: { departure: seconds(dep), arrival: seconds(arr) } },
  };
}
function board(rows: Record<string, unknown>[], day = 0): Board {
  return {
    hub: 'SFO', dir: 'departures', rows, day, fetchedAt: nowMs,
    dayStartSec: getStartOfHubDay('SFO', day, new Date(nowMs)), meta: null, serverNowMs: nowMs,
    degraded: false, stale: false, partial: false, error: null, fromCache: false, swaps: [],
  };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('keeps other destinations out of the normal results and avoids returning the traveler to the starting airport', () => {
  expect(nearbyDestinations(connection('BUR', 'SNA'))).toEqual(['LAX', 'ONT']);
  expect(nearbyDestinations(connection('SJC'))).toEqual(['OAK']);
  expect(nearbyDestinations(connection('LHR'))).toEqual([]);
  const conn = connection();
  const boards = [board([row('UA3', 'EWR', 90, 340), row('UA4', 'LGA', 100, 400)])];
  const before = rankRecoveryOptions({ conn, boards, nowMs });
  const alt = nearbyRecoveryOptions({ conn, boards, nowMs });
  expect(alt.options).toMatchObject([{ flight: 'UA4', origin: 'SFO', destination: 'LGA' }]);
  expect(before.options).toMatchObject([{ flight: 'UA3', origin: 'SFO', destination: 'EWR' }]);
  expect(rankRecoveryOptions({ conn, boards, nowMs })).toEqual(before);
});

it('ranks one usable option per airport, preferring the connection target over earlier landing', () => {
  const boards = [board([
    row('UA3', 'LGA', 90, 400), row('UA4', 'LGA', 110, 390), row('UA5', 'JFK', 60, 350),
    row('UA6', 'JFK', 40, 330), { ...row('UA7', 'JFK', 100, 380), status: { text: 'Canceled' } },
    row('UA8', 'BWI', 90, 340),
  ])];
  const { options } = nearbyRecoveryOptions({ conn: connection(), boards, nowMs });
  expect(options).toMatchObject([
    { flight: 'UA4', destination: 'LGA', marginMin: 30 },
    { flight: 'UA5', destination: 'JFK', marginMin: -20 },
  ]);
});

it('waits for an explicit request and shows airport-local dates, exact leg links and transfer caveats', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const onExpand = vi.fn();
  const conn = connection();
  const boards = [board([row('UA3', 'LGA', 90, 345)])];
  const view = render(<NearbyOptions {...{ conn, boards, nowMs, onExpand }} />);
  const toggle = screen.getByRole('button', { name: /Compare nearby airports/ });
  expect(screen.queryByRole('link')).toBeNull();
  expect(onExpand).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(onExpand).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', { name: 'UA3' }).getAttribute('href')).toBe('/flight/UA3?from=SFO&to=LGA&date=2026-09-26');
  expect(screen.getByText(/Sep 26.*11:03.*PM.*PDT/)).toBeTruthy();
  expect(screen.getByText(/Sep 27.*6:18.*AM.*EDT/)).toBeTruthy();
  expect(screen.getByText(/Ground travel time and cost are unknown.*Confirm seats/)).toBeTruthy();
  expect(screen.getByText('10 min above our target')).toBeTruthy();
  const tomorrow = board([row('UA4', 'JFK', 180, 510)], 1);
  view.rerender(<NearbyOptions {...{ conn, boards: [...boards, tomorrow], nowMs, onExpand }} />);
  expect(screen.getByRole('link', { name: 'UA4' }).getAttribute('href')).toContain('date=2026-09-27');
  expect(onExpand).toHaveBeenCalledTimes(1);
  fireEvent.click(toggle);
  expect(screen.queryByRole('link')).toBeNull();
  expect(onExpand).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});

it('respects stale or missing boards and never carries opt-in across a new destination', () => {
  const onExpand = vi.fn();
  const boards = [{ ...board([row('UA3', 'LGA', 90, 340)]), fetchedAt: nowMs - 7 * 3600_000 }];
  const view = render(<NearbyOptions conn={connection()} {...{ boards, nowMs, onExpand }} />);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('status').textContent).toMatch(/No current departure board/);
  expect(screen.queryByRole('link')).toBeNull();
  view.rerender(<NearbyOptions conn={connection('LAX')} {...{ boards, nowMs, onExpand }} />);
  expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false');
  view.rerender(<NearbyOptions conn={connection('LHR')} {...{ boards, nowMs, onExpand }} />);
  expect(screen.queryByRole('button')).toBeNull();
});
