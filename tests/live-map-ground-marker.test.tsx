// @vitest-environment jsdom
/**
 * An aircraft on its takeoff or landing roll is drawn and named as on the ground.
 *
 * The sidebar counts it under Ground and, since the phase filter took the counts' rule
 * (`phaseGroupOf`), clicking Ground shows it. Its marker still took its phase from speed and height
 * alone, so under the Ground filter it was drawn in the airborne colour and named "en route". The
 * marker now uses the counts' rule for the on-ground case (`mapMarkerPhase`); an airborne aircraft's
 * marker does not change at all.
 */

import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LiveMap } from '../src/app/map/LiveMap';
import type { LiveMapProps } from '../src/app/map/LiveMap';
import type { Flight } from '../src/app/data/types';
import { getPhase } from '../src/lib/flight-phase.js';
import { mapMarkerPhase, phaseGroupOf } from '../src/lib/live-stats.js';
import { PLANE_COLORS } from '../src/lib/plane-icon.js';

const KT = 1 / 1.944;
const FT = 1 / 3.28084;
const FPM = 1 / 196.85;

function flight(over: Partial<Flight>): Flight {
  return {
    icao24: 'A1', lat: 41.97, lon: -87.9, hdg: 270, alt: 0, spd: 0, vr: 0, acType: 'B39M', reg: '',
    origin: 'ORD', dest: 'DEN', onGround: false, airline: 'UAL', ...over,
  } as Flight;
}

/** The feed's on-ground flag at 120 kt: a takeoff roll. */
const ROLL = flight({ fr24id: 'r', flightIATA: 'UA100', callsign: 'UAL100', onGround: true, spd: 120 * KT });
const PARKED = flight({ fr24id: 'p', flightIATA: 'UA300', callsign: 'UAL300', onGround: true });
const CRUISE = flight({ fr24id: 'c', flightIATA: 'UA200', callsign: 'UAL200', lat: 40, lon: -100, alt: 37000 * FT, spd: 450 * KT });
const CLIMB = flight({ fr24id: 'k', flightIATA: 'UA500', callsign: 'UAL500', lat: 41.5, lon: -88.5, alt: 8000 * FT, spd: 250 * KT, vr: 1500 * FPM });
const ENROUTE = flight({ fr24id: 'e', flightIATA: 'UA600', callsign: 'UAL600', lat: 39, lon: -95, alt: 12000 * FT, spd: 300 * KT });
const ALL = [ROLL, PARKED, CRUISE, CLIMB, ENROUTE];

describe('mapMarkerPhase', () => {
  it('names an aircraft the counts call Ground "Ground", whatever its speed', () => {
    expect(phaseGroupOf(ROLL)).toBe('Ground');
    expect(getPhase(ROLL.alt, ROLL.vr, ROLL.spd).phase).toBe('En Route');
    expect(mapMarkerPhase(ROLL)).toBe('Ground');
    expect(mapMarkerPhase(PARKED)).toBe('Ground');
  });

  it("leaves every airborne aircraft's phase exactly as speed and height give it", () => {
    for (const f of [CRUISE, CLIMB, ENROUTE]) {
      expect(mapMarkerPhase(f)).toBe(getPhase(f.alt, f.vr, f.spd).phase);
    }
  });
});

describe('LiveMap markers', () => {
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

  function markers(): Record<string, { name: string; html: string }> {
    const props = {
      flights: ALL,
      filtered: ALL,
      selectedId: null,
      onSelect: () => {},
      watchedIdents: new Set(),
      starlinkTails: new Set(),
      focus: null,
      layers: { hubs: false, wx: false, longhaul: false },
      regionRequest: null,
    } as unknown as LiveMapProps;
    const { container } = render(<LiveMap {...props} />);
    const out: Record<string, { name: string; html: string }> = {};
    for (const el of container.querySelectorAll('.leaflet-marker-icon[role="img"]')) {
      const name = el.getAttribute('aria-label') ?? '';
      const image = el.querySelector('div')!.style.backgroundImage;
      out[name.split(' ')[0]] = { name, html: decodeURIComponent(image) };
    }
    return out;
  }

  it('a takeoff roll is drawn in the ground colour and named "ground", like a parked aircraft', () => {
    const m = markers();
    expect(m.UA100.name).toBe('UA100 ORD to DEN, ground');
    expect(m.UA100.html).toContain(PLANE_COLORS.ground);
    expect(m.UA100.html).not.toContain(PLANE_COLORS.airborne);
    expect(m.UA300.name).toBe('UA300 ORD to DEN, ground');
  });

  it('airborne markers are unchanged: airborne colour, phase from speed and height', () => {
    const m = markers();
    expect(m.UA200.name).toBe('UA200 ORD to DEN, cruise');
    expect(m.UA500.name).toBe('UA500 ORD to DEN, climb');
    expect(m.UA600.name).toBe('UA600 ORD to DEN, en route');
    for (const id of ['UA200', 'UA500', 'UA600']) expect(m[id].html).toContain(PLANE_COLORS.airborne);
  });
});
