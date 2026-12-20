// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Flight } from '../src/app/data/types';
import { MonitorFleet } from '../src/app/views/live/MonitorFleet';

const ui = vi.hoisted(() => ({ setTab: vi.fn(), select: vi.fn(), focusOn: vi.fn() }));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ui }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function row(id: number, acType = 'B77W') {
  return {
    acType, fr24id: String(id), flightIATA: 'UA' + id, reg: 'N' + id + 'UA',
    origin: 'SFO', dest: 'ORD', lat: 40, lon: -110,
  } as Flight;
}

function View({ flights }: { flights: Flight[] }) {
  const [aircraft, onAircraft] = useState('');
  return <MonitorFleet flights={flights} aircraft={aircraft} onAircraft={onAircraft} />;
}

it('shows the most common designators first and keeps a selected type clearable when it vanishes', () => {
  const { rerender } = render(<View flights={[row(1, 'E75L'), row(2), row(3, ' b77w '), row(4, '')]} />);
  const types = within(screen.getByRole('list')).getAllByRole('button');
  expect(types.map(b => b.textContent)).toMatchObject([expect.stringMatching(/B77W.*Boeing 777-300ER.*2/),
    expect.stringMatching(/E75L.*Embraer E175.*1/)]);
  expect(screen.getByText('Type unreported on 1 flight')).toBeTruthy();
  types[0].focus();
  fireEvent.click(types[0]);
  expect(document.activeElement).toBe(types[0]);
  expect(types[0].getAttribute('aria-pressed')).toBe('true');
  expect(screen.getAllByRole('button', { name: /Show on map/ })).toHaveLength(2);
  rerender(<View flights={[row(1, 'E75L')]} />);
  expect(screen.getByText(/No B77W flights/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Clear aircraft filter/ }));
  expect(screen.getByRole('button', { name: /E75L/ }).getAttribute('aria-pressed')).toBe('false');
});

it('searches beyond the visible rows within the selected type and opens the exact live flight', () => {
  const target = row(789);
  const flights = [...Array.from({ length: 42 }, (_, i) => row(40 + i)), target, row(789, 'A319')];
  render(<View flights={flights} />);
  fireEvent.click(screen.getByRole('button', { name: /B77W/ }));
  expect(screen.queryByText('UA789')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'N-789UA' } });
  fireEvent.click(screen.getByRole('button', { name: /Show on map.*UA789.*SFO.*ORD/ }));
  expect(ui.select).toHaveBeenCalledWith({ kind: 'flight', flight: target });
  expect(ui.focusOn).toHaveBeenCalledWith(target.lat, target.lon);
  fireEvent.click(screen.getByRole('button', { name: 'Full fleet' }));
  fireEvent.click(screen.getByRole('button', { name: 'Starlink' }));
  expect(ui.setTab.mock.calls).toEqual([['fleet'], ['starlink']]);
});
