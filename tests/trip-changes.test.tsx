// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TripChanges } from '../src/app/views/myflight/TripChanges';
import { observeTrip } from '../src/lib/trip-changes.js';

const now = Date.parse('2026-12-22T02:12:00Z');
const ms = (min: number) => now + min * 60000;
const iso = (min: number) => new Date(ms(min)).toISOString();
function pair(inGate = 'C3', outGate = 'B6', day = 0) {
  return {
    hub: 'ORD',
    inbound: { w: { flight: 'UA1215' }, td: {
      origin: { iata: 'ALB' }, destination: { iata: 'ORD', gate: inGate },
      departure: { gate: { scheduled: iso(day * 1440) } },
      arrival: { gate: { scheduled: iso(120), estimated: iso(125) } },
    } },
    outbound: { w: { flight: 'UA786' }, td: {
      origin: { iata: 'ORD', gate: outGate }, destination: { iata: 'LGA' },
      departure: { gate: { scheduled: iso(200), estimated: iso(205) } },
    } },
  };
}
const outlook = (arr = 125, dep = 205) => ({
  level: 'watch', arrivalMs: ms(arr), departureMs: ms(dep), gapMin: dep - arr,
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('only shows changes seen here, with an expandable hub-local timeline for this dated pair', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const view = render(<TripChanges conn={pair()} outlook={outlook()} />);
  expect(view.container.textContent).toBe('');
  clock.mockReturnValue(ms(1));
  view.rerender(<TripChanges conn={pair()} outlook={outlook(140, 210)} />);
  expect(view.container.querySelector('summary')?.textContent).toMatch(/10 min less to connect.*8:13 PM CST/);
  const disclosure = view.container.querySelector('details')!;
  expect(disclosure.open).toBe(false);
  fireEvent.click(view.getByText('What changed'));
  expect(disclosure.open).toBe(true);
  clock.mockReturnValue(ms(2));
  view.rerender(<TripChanges conn={pair('C6', 'F11')} outlook={outlook(140, 220)} />);
  expect(view.container.querySelector('summary')?.textContent).toContain('Departure gate B6 → F11');
  expect(view.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    '8:14 PM CST Departure gate B6 → F11 · Arrival gate C3 → C6 · 10 min more to connect · Departure 10 min later',
    '8:13 PM CST 10 min less to connect · Departure 5 min later · Arrival 15 min later',
  ]);
  view.rerender(<TripChanges conn={pair('C3', 'B6', 1)} outlook={outlook(125, 205)} />);
  expect(view.container.textContent).toBe('');
});

it('ignores stale or missing reports and repeated polls, accumulating small valid movements', () => {
  const first = observeTrip(null, pair(), outlook(), now);
  expect(observeTrip(first, pair('TBD', ''), outlook(127), ms(1))).toBe(first);
  expect(observeTrip(first, pair('C4'), { ...outlook(150), level: 'unknown' }, ms(2))).toBe(first);
  const gate = observeTrip(first, pair(' c3 ', 'B14'), outlook(129), ms(3));
  expect(gate?.updates[0].changes).toEqual(['Departure gate B6 → B14']);
  const loss = observeTrip(gate, pair('C3', 'B14'), outlook(130), ms(4));
  expect(loss?.updates[0].changes).toEqual(['5 min less to connect', 'Arrival 5 min later']);
  expect(observeTrip(loss, pair('C3', 'B14'), outlook(130), ms(5))).toBe(loss);
});

it('avoids fictitious gains after a withdrawn estimate or a live-ground clock and bounds history', () => {
  const first = observeTrip(null, pair(), outlook(145), now);
  const missing = pair();
  missing.inbound.td.arrival.gate.estimated = '';
  const dropout = observeTrip(first, missing, outlook(120), ms(1));
  expect(dropout?.updates).toEqual([]);
  expect(observeTrip(dropout, pair(), outlook(145), ms(2))?.updates).toEqual([]);
  const landed = pair();
  Object.assign(landed.inbound.td.arrival, { etaSource: 'live-ground' });
  let log = observeTrip(first, landed, outlook(135), ms(135));
  expect(log?.updates).toEqual([]);
  expect(observeTrip(log, landed, outlook(140, 215), ms(140))?.updates[0].changes).toEqual(['Departure 10 min later']);
  for (let i = 1; i <= 8; i++) log = observeTrip(log, pair(), outlook(145, 205 + i * 10), ms(135 + i));
  expect(log?.updates.map((item) => item.at)).toEqual([143, 142, 141, 140, 139].map(ms));
});
