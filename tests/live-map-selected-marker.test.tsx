// @vitest-environment jsdom
/**
 * A flight picked from search, the Starlink board's "Track" or the aircraft dialog keeps its marker
 * on the map when the hub or phase filter would hide it.
 *
 * Before: a visitor on `?hub=den` who picked UA857 (SFO to PVG) saw the map pan there and the route
 * line drawn (the route reads every flight) but no aircraft at the end of it: markers came only from
 * the filtered set. The filters, the sidebar count and the list stay as they are; only the map adds
 * the one selected aircraft (`mapMarkerFlights`).
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LiveMap } from '../src/app/map/LiveMap';
import type { LiveMapProps } from '../src/app/map/LiveMap';
import type { Flight } from '../src/app/data/types';
import { filterLiveFlights, mapMarkerFlights } from '../src/lib/live-filters.js';
import { planeIconSpec } from '../src/lib/plane-icon.js';

const HUBS = [{ iata: 'DEN', lat: 39.8561, lon: -104.6737 }];

function flight(over: Partial<Flight>): Flight {
  return {
    icao24: 'A1',
    lat: 40,
    lon: -100,
    hdg: 90,
    alt: 10000,
    spd: 230,
    vr: 0,
    acType: 'B738',
    reg: '',
    origin: '',
    dest: '',
    onGround: false,
    airline: 'UAL',
    ...over,
  } as Flight;
}

const UA857 = flight({ fr24id: 'x1', lat: 45, lon: -170, origin: 'SFO', dest: 'PVG', flightIATA: 'UA857', callsign: 'UAL857', acType: 'B789' });
const UA300 = flight({ fr24id: 'x2', lat: 39, lon: -103, origin: 'DEN', dest: 'ORD', flightIATA: 'UA300', callsign: 'UAL300' });
const FLIGHTS = [UA857, UA300];
const DEN_ONLY = filterLiveFlights(FLIGHTS, { hub: 'DEN' }, { hubs: HUBS }) as Flight[];

describe('mapMarkerFlights', () => {
  it('the hub filter hides UA857 (the condition being fixed)', () => {
    expect(DEN_ONLY.map((f) => f.flightIATA)).toEqual(['UA300']);
  });

  it('adds the selected flight, from the full feed, when the filters hide it', () => {
    const drawn = mapMarkerFlights(DEN_ONLY, FLIGHTS, 'x1') as Flight[];
    expect(drawn.map((f) => f.flightIATA)).toEqual(['UA300', 'UA857']);
    // The filtered set itself is untouched (the sidebar count and the stat bar read it).
    expect(DEN_ONLY.map((f) => f.flightIATA)).toEqual(['UA300']);
  });

  it('returns the filtered set itself when nothing is selected, the selection is already in it, or it left the feed', () => {
    expect(mapMarkerFlights(DEN_ONLY, FLIGHTS, null)).toBe(DEN_ONLY);
    expect(mapMarkerFlights(DEN_ONLY, FLIGHTS, 'x2')).toBe(DEN_ONLY);
    expect(mapMarkerFlights(DEN_ONLY, FLIGHTS, 'gone')).toBe(DEN_ONLY);
  });

  it('draws the selected flight once, at its latest position', () => {
    const moved = { ...UA857, lat: 46 };
    const drawn = mapMarkerFlights(DEN_ONLY, [moved, UA300], 'x1') as Flight[];
    expect(drawn.filter((f) => f.fr24id === 'x1')).toEqual([moved]);
  });
});

describe('LiveMap draws the selected flight under an active filter', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function props(overrides: Partial<LiveMapProps>): LiveMapProps {
    return {
      flights: FLIGHTS,
      filtered: DEN_ONLY,
      selectedId: null,
      onSelect: () => {},
      watchedIdents: new Set(),
      starlinkTails: new Set(),
      focus: null,
      layers: { hubs: false, wx: false, longhaul: false },
      regionRequest: null,
      ...overrides,
    } as LiveMapProps;
  }

  const markerNames = (root: HTMLElement) =>
    [...root.querySelectorAll('.leaflet-marker-icon[role="img"]')].map((el) => el.getAttribute('aria-label') ?? '');

  it('updates the silhouette on an equipment change even at the same heading, size and colour', () => {
    const flights = [UA300, UA857];
    const { container, rerender } = render(<LiveMap {...props({ flights, filtered: flights })} />);
    function check(ident: string, acType: string, size: number) {
      const el = container.querySelector<HTMLElement>(`[aria-label^="${ident} "]`)!;
      expect(el.style.width).toBe(size + 'px');
      expect(el.innerHTML).toContain(planeIconSpec(90, { acType }).src);
      expect(el.innerHTML).not.toContain('drop-shadow');
    }
    check('UA300', 'B738', 14);
    check('UA857', 'B789', 17);
    const changed = [{ ...UA300, acType: 'A320' }, UA857];
    rerender(<LiveMap {...props({ flights: changed, filtered: changed })} />);
    check('UA300', 'A320', 14);
    check('UA857', 'B789', 17);
  });

  it('draws selected and watched markers first and cancels stale additions after a filter change', () => {
    vi.useFakeTimers();
    try {
      const rows = Array.from({ length: 400 }, (_, i) => ({
        ...UA300, fr24id: String(i), flightIATA: 'UA' + (i + 100),
      }));
      const initial = props({
        flights: rows, filtered: rows, selectedId: '399', watchedIdents: new Set(['UA498']),
      });
      const { container, rerender, unmount } = render(<LiveMap {...initial} />);
      const first = markerNames(container);
      expect(first).toContainEqual(expect.stringMatching(/^UA499 /));
      expect(first).toContainEqual(expect.stringMatching(/^UA498 /));
      expect(first.length).toBeLessThan(rows.length);
      const selected = container.querySelector('.bb-plane-selected');
      rerender(<LiveMap {...initial} filtered={[rows[0]]} />);
      act(() => { vi.runOnlyPendingTimers(); });
      expect(markerNames(container).sort()).toEqual(['UA100 DEN to ORD, cruise', 'UA499 DEN to ORD, cruise']);
      expect(container.querySelector('.bb-plane-selected')).toBe(selected);
      rerender(<LiveMap {...initial} />);
      unmount();
      act(() => { vi.runOnlyPendingTimers(); });
      expect(markerNames(container)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('moves one ring with selection and preserves its tap target through refresh', () => {
    const draw = (selectedId: string | null, flights = FLIGHTS) =>
      <LiveMap {...props({ flights, filtered: flights, selectedId })} />;
    const {container, rerender} = render(draw('x1'));
    const rings = () => container.querySelectorAll<HTMLElement>('.bb-plane-marker.bb-plane-selected');
    expect(rings()).toHaveLength(1);
    const first = rings()[0];
    expect(first.getAttribute('aria-label')).toMatch(/^UA857 /);
    rerender(draw('x1', [{ ...UA857, lat: 46 }, UA300]));
    expect(rings()[0]).toBe(first);
    rerender(draw('x2'));
    expect(rings()).toHaveLength(1);
    expect(rings()[0].getAttribute('aria-label')).toMatch(/^UA300 /);
    expect(Number(rings()[0].style.zIndex)).toBeGreaterThan(Number(first.style.zIndex));
    rerender(draw(null));
    expect(rings()).toHaveLength(0);
  });

  it('draws only the filtered flights while nothing is selected', () => {
    const { container } = render(<LiveMap {...props({})} />);
    const names = markerNames(container);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^UA300 /);
  });

  it('adds a marker for UA857 once it is selected, and removes it when the selection clears', () => {
    const { container, rerender } = render(<LiveMap {...props({ selectedId: 'x1' })} />);
    let names = markerNames(container);
    expect(names).toHaveLength(2);
    expect(names.some((name) => name.startsWith('UA857 SFO to PVG'))).toBe(true);

    rerender(<LiveMap {...props({ selectedId: null })} />);
    names = markerNames(container);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^UA300 /);
  });
});
