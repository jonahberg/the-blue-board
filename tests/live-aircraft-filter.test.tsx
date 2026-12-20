// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import LiveView from '../src/app/views/LiveView';
import type { Flight } from '../src/app/data/types';

const model = vi.hoisted(() => ({
  desktop: true, flights: [] as Flight[], selection: null as null | { kind: 'flight'; flight: Flight },
  announce: vi.fn(), focusOn: vi.fn(), select: vi.fn(), setStarlinkFilter: vi.fn(),
}));
vi.mock('../src/app/state/hooks', () => ({
  useMediaQuery: (query: string) => model.desktop && query.includes('min-width'),
}));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ({ ...model, arrivalSearch: '' }) }));
vi.mock('../src/app/state/feed', () => ({ useFeed: () => ({ flights: model.flights }) }));
vi.mock('../src/app/state/fleet', () => ({
  useFleet: () => ({ starlink: { tails: new Set() }, fleetByReg: {}, fleetDb: [] }),
}));
vi.mock('../src/app/state/watch', () => ({ useWatch: () => ({ watched: [] }) }));
vi.mock('../src/app/state/prefs', () => ({ usePrefs: () => ({ homeAirport: 'ORD' }) }));
vi.mock('../src/app/features/BriefPanel', () => ({ BriefSidebarPanel: () => null }));
vi.mock('../src/app/views/live/MapControls', () => ({
  MAP_BUTTON: '', LABEL: '', ICON_ONLY: '', MapControls: () => null,
}));
vi.mock('../src/app/views/live/AirborneHistory', () => ({
  useAirborneHistory: () => ({}), AirborneHistoryDialog: () => null, AirborneSparkline: () => null,
}));
vi.mock('../src/app/views/live/MapLegend', () => ({
  MapLegend: ({ aside }: { aside: React.ReactNode }) => aside,
}));
vi.mock('../src/app/map/LiveMap', () => ({
  LiveMap: ({ filtered, selectedId }: { filtered: Flight[]; selectedId: string }) =>
    <div data-testid="map" data-selected={selectedId}>{filtered.map((f) => f.fr24id).join(',')}</div>,
}));

const row = (fr24id: string, origin: string, acType: string) => ({
  fr24id, origin, acType, dest: 'EWR', onGround: false, alt: 10000, vr: 0, spd: 230,
  reg: 'N12345', callsign: 'UAL10', flightIATA: 'UA10', lat: 45, lon: -110,
}) as Flight;
const picker = () => screen.getByRole('combobox', { name: 'Aircraft type' }) as HTMLSelectElement;
const choose = (value: string) => fireEvent.change(picker(), { target: { value } });
const map = () => screen.getByTestId('map');

beforeEach(() => {
  model.desktop = true;
  model.selection = null;
  model.flights = [row('a', 'ORD', 'B77W'), row('b', 'ORD', 'E75L'), row('c', 'DEN', 'B77W')];
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('combines the type with the hub, keeps the graph global and clears only the type with the chip', () => {
  render(<LiveView />);
  expect(screen.getByLabelText('Search the live feed').getAttribute('placeholder')).toMatch(/tail or route/);
  expect(screen.getByRole('option', { name: /B77W.*777-300ER.*2/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /ORD/ }));
  expect(screen.getByRole('option', { name: /B77W.*777-300ER.*1/ })).toBeTruthy();
  choose('B77W');
  expect(map().textContent).toBe('a');
  expect(model.announce).toHaveBeenCalledWith('B77W filter on. 1 matching flight.');
  expect(screen.getByTestId('airborne-graph-row').textContent).toMatch(/3\s*airborne/);
  fireEvent.click(screen.getByRole('button', { name: /Clear B77W aircraft filter/ }));
  expect(picker().value).toBe('');
  expect(map().textContent).toBe('a,b');
  choose('E75L');
  fireEvent.click(screen.getByRole('button', { name: /Show all/ }));
  expect(map().textContent).toBe('a,b,c');
  expect(picker().value).toBe('');
});

it('retains the selected type at zero while a linked flight remains selected on the map', () => {
  const view = render(<LiveView />);
  choose('B77W');
  model.flights = [model.flights[1]];
  model.selection = { kind: 'flight', flight: model.flights[0] };
  view.rerender(<LiveView />);
  expect(picker().value).toBe('B77W');
  expect(screen.getByRole('button', { name: /Clear B77W.*0 matching.*plus selected/ })).toBeTruthy();
  expect(map().dataset.selected).toBe('b');
  expect(map().textContent).toBe('');
});

it('selecting a type on a phone closes the sheet and leaves the map reset reachable', () => {
  model.desktop = false;
  render(<LiveView />);
  fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
  choose('B77W');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(map().textContent).toBe('a,c');
  fireEvent.click(screen.getByRole('button', { name: /Clear B77W/ }));
  expect(map().textContent).toBe('a,b,c');
});
