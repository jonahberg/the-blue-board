// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Flight } from '../src/app/data/types';
import { MonitorTraffic } from '../src/app/views/live/MonitorTraffic';

const feed = vi.hoisted(() => ({
  freshness: 'live', retrying: false, countdown: 30 as number | null, lastGoodTs: 0,
}));
const select = vi.hoisted(() => vi.fn());
vi.mock('../src/app/state/feed', () => ({ useFeed: () => feed }));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ({ select }) }));

const ground: Flight = {
  fr24id: 'a', flightIATA: 'UA104', callsign: 'UAL104', icao24: 'abc123', reg: 'N123UA',
  origin: 'ORD', dest: 'SFO', lat: 42, lon: -88, alt: 0, spd: 0, vr: 0,
  onGround: true, acType: 'B738', hdg: 0, squawk: null, airline: 'UAL',
};
const air = { ...ground, onGround: false, alt: 10000, spd: 250 };
const other = { ...air, fr24id: 'b', flightIATA: 'UA111', alt: 11000, spd: 200 };

function frame(flights: Flight[], hub = '', scope = flights, ms = 30000) {
  feed.lastGoodTs += ms;
  vi.setSystemTime(feed.lastGoodTs);
  return <MonitorTraffic flights={flights} hub={hub} scope={scope} />;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(feed, { freshness: 'live', retrying: false, countdown: 30, lastGoodTs: Date.parse('2026-12-21T13:00Z') });
});
afterEach(() => { cleanup(); vi.useRealTimers(); select.mockReset(); });

it('ranks measured airborne telemetry within the filter, converts SI and opens the chosen aircraft', () => {
  const parked = { ...ground, fr24id: 'parked' };
  const flights = [parked, air, other, { ...other, fr24id: 'c', spd: 400, alt: 12000, positionEstimated: true },
    { ...air, fr24id: 'd', alt: Infinity, spd: 450 }, { ...air, fr24id: 'e', spd: 999 }];
  const view = render(frame(flights));
  expect(screen.getByRole('button', { name: /Highest altitude.*UA111.*36,089 ft/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Fastest groundspeed.*UA104.*486 kt/ }));
  expect(select).toHaveBeenCalledWith({ kind: 'flight', flight: air });
  view.rerender(frame(flights, '', [parked], 0));
  expect(screen.getByText(/No measured/)).toBeTruthy();
  view.rerender(frame([]));
  expect(screen.getByText(/Waiting for a fresh feed/)).toBeTruthy();
});

it('logs changes newest first, deduplicates and filters history independently of live map phase', () => {
  const view = render(frame([ground]));
  view.rerender(frame([air], 'DEN', []));
  expect(screen.queryByRole('list')).toBeNull();
  const taxi = { ...air, alt: 1, spd: 4 };
  view.rerender(frame([taxi], 'SFO', [], 60000));
  const rows = screen.getAllByRole('listitem');
  expect(rows[0].textContent).toMatch(/On ground.*13:02Z/);
  expect(rows[1].textContent).toMatch(/Airborne.*13:01Z/);
  fireEvent.click(screen.getByRole('button', { name: /Airborne/ }));
  expect(select).toHaveBeenCalledWith({ kind: 'flight', flight: taxi });
  view.rerender(frame([air]));
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  view.rerender(frame([{ ...air, reg: 'N999UA' }]));
  expect(screen.getByRole('button', { name: /On ground/ }).hasAttribute('disabled')).toBe(true);
  view.rerender(frame([other], '', [], 30 * 60000));
  expect(screen.queryByRole('list')).toBeNull();
});

it('does not bridge missing, estimated or reassigned legs, pauses, retries, long gaps or stale feeds', () => {
  const view = render(frame([ground]));
  view.rerender(frame([other]));
  view.rerender(frame([air]));
  for (const changed of [{ dest: 'IAD' }, { flightIATA: 'UA999' }, { reg: 'N999UA' },
    { fr24id: 'new' }, { positionEstimated: true }, { spd: NaN }]) {
    view.rerender(frame([{ ...ground, ...changed }]));
    view.rerender(frame([air]));
  }
  view.rerender(frame([ground], '', [], 61000));
  for (const state of [{ countdown: null }, { retrying: true }, { freshness: 'stale' }]) {
    Object.assign(feed, state);
    view.rerender(frame([air]));
    Object.assign(feed, { countdown: 30, retrying: false, freshness: 'live' });
    view.rerender(frame([ground]));
  }
  view.rerender(frame([air], '', [], 0));
  expect(screen.queryByRole('list')).toBeNull();
});

it('uses local detection time even when a poll is backdated, and expires retained rows during an outage', () => {
  const view = render(frame([ground]));
  const result = frame([air], '', [], 20000);
  vi.setSystemTime(feed.lastGoodTs + 11000);
  view.rerender(result);
  expect(screen.getByText('13:01Z')).toBeTruthy();
  feed.freshness = 'stale';
  vi.setSystemTime(Date.now() + 30 * 60000);
  view.rerender(<MonitorTraffic flights={[air]} scope={[air]} hub="" />);
  expect(screen.queryByRole('list')).toBeNull();
});
