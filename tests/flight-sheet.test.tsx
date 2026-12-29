// @vitest-environment jsdom
/**
 * The flight detail panel.
 *
 * F20 (Sep 2026 audit): on a phone every "View on map" / "Track" / "Centre map" centred the map
 * and then opened this panel full-screen on top of it (at 768px the 448px right panel covered
 * the centred plane). Below 1024px it is now a bottom sheet that peeks at 40dvh, leaving the
 * map's centre visible; it expands on request and drops back to the peek on "Center map".
 * F10/F71: an unmatched 787-9 was labelled "likely United Express".
 * F11: times are labelled in the airport's zone even when the payload carries none.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Flight } from '../src/app/data/types';

const h = vi.hoisted(() => ({
  focusOn: vi.fn(),
  times: null as unknown,
  lookup: vi.fn(),
}));

const ui = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('../src/app/state/ui', () => ({ useUi: () => ui }));
const feed = vi.hoisted(() => ({ flights: [] as unknown[] }));
vi.mock('../src/app/state/feed', () => ({ useFeed: () => feed }));
const fleet = vi.hoisted(() => ({
  fleetByReg: {} as Record<string, unknown>,
  expressByReg: {} as Record<string, unknown>,
  starlink: { tails: new Set<string>() },
  special: new Map(),
  loading: false,
}));
vi.mock('../src/app/state/fleet', () => ({ useFleet: () => fleet }));
const watch = vi.hoisted(() => ({ isWatched: () => false, toggle: vi.fn((..._args: unknown[]) => true) }));
vi.mock('../src/app/state/watch', () => ({ useWatch: () => watch }));
// The sheet's names are dashboard links; where a click lands is tests/overlay-follow-focus.test.tsx.
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchFlightTimes: async (...args: unknown[]) => { h.lookup(...args); return h.times; },
}));

import { FlightSheet } from '../src/app/features/FlightSheet';

function flight(overrides: Partial<Flight> = {}): Flight {
  return {
    fr24id: '3c9a77d0', icao24: 'a0b7c4', lat: 40.91, lon: -104.62, hdg: 262, alt: 11278,
    spd: 240, vr: 0, squawk: null, acType: 'A21N', reg: 'N14512', origin: 'ORD', dest: 'SFO',
    flightIATA: 'UA2106', onGround: false, callsign: 'UAL2106', airline: 'UAL',
    ...overrides,
  };
}

/** A phone (390px) or a desktop (1280px) viewport, as matchMedia sees it. */
function viewport(width: number) {
  vi.stubGlobal('matchMedia', (query: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? 0);
    return {
      matches: width >= min, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    };
  });
}

async function open(f: Flight) {
  Object.assign(ui, {
    selection: { kind: 'flight', flight: f },
    select: () => {},
    focusOn: h.focusOn,
    openAircraft: () => {},
    announce: () => {},
  });
  feed.flights = [f];
  await act(async () => {
    render(<FlightSheet />);
  });
}

const dialog = () => document.querySelector('[data-slot="sheet-content"]') as HTMLElement;

beforeEach(() => {
  fleet.fleetByReg = {};
  fleet.expressByReg = {};
  fleet.starlink = { tails: new Set<string>() };
  h.focusOn.mockReset();
  h.times = { success: false, error: 'No schedule data for this flight today.' };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('FlightSheet during fast map browsing', () => {
  beforeEach(() => {
    viewport(390);
    vi.useFakeTimers();
    h.lookup.mockClear();
    feed.flights = [];
    Object.assign(ui, { select: vi.fn(), focusOn: h.focusOn, announce: vi.fn(), openAircraft: vi.fn() });
  });
  afterEach(() => { vi.useRealTimers(); });

  const pick = (ident: string) => ({
    kind: 'flight', flight: flight({ fr24id: ident, flightIATA: ident }), mapDelayMs: 2_500,
  });
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('shows each selection immediately and fetches only the one that stays open', async () => {
    ui.selection = pick('UA12');
    const view = render(<FlightSheet />);
    expect(dialog().textContent).toContain('UA12');
    expect(new URLSearchParams(location.search).get('flight')).toBe('UA12');
    await tick(1_500);
    ui.selection = pick('UA13');
    view.rerender(<FlightSheet />);
    expect(dialog().textContent).toContain('UA13');
    await tick(1_000);
    feed.flights = [flight({ fr24id: 'UA13', flightIATA: 'UA13', alt: 12000 })];
    view.rerender(<FlightSheet />);
    await tick(1_499);
    expect(h.lookup).not.toHaveBeenCalled();
    await tick(1);
    expect(h.lookup).toHaveBeenCalledTimes(1);
    expect(h.lookup).toHaveBeenCalledWith('UA13', expect.anything(), undefined, undefined);
  });

  it('cancels on dismissal and keeps a subsequent ordinary flight selection immediate', async () => {
    ui.selection = pick('UA12');
    const view = render(<FlightSheet />);
    await tick(500);
    ui.selection = null;
    view.rerender(<FlightSheet />);
    await tick(3_000);
    expect(h.lookup).not.toHaveBeenCalled();
    ui.selection = { kind: 'flight', flight: flight() };
    await act(async () => { view.rerender(<FlightSheet />); });
    expect(h.lookup).toHaveBeenCalledTimes(1);
    expect(h.lookup.mock.calls[0][0]).toBe('UA2106');
  });
});

describe('FlightSheet on a phone (F20)', () => {
  it('opens as a bottom peek that leaves the map centre visible', async () => {
    viewport(390);
    await open(flight());
    expect(dialog().getAttribute('data-side')).toBe('bottom');
    expect(dialog().className).toContain('max-h-[40dvh]');
    expect(dialog().className).not.toMatch(/(^|\s)w-full(\s|$)/);
  });

  it('expands on request and drops back to the peek on "Center map"', async () => {
    viewport(390);
    await open(flight());
    fireEvent.click(screen.getByRole('button', { name: 'More details' }));
    expect(dialog().className).toContain('max-h-[85dvh]');

    fireEvent.click(screen.getByRole('button', { name: 'Center map' }));
    expect(h.focusOn).toHaveBeenCalledWith(40.91, -104.62);
    expect(dialog().className).toContain('max-h-[40dvh]');
  });

  it.each([['schedule', 2999, 1], ['schedule', 3000, 0], [undefined, 100, 0]] as const)(
    'limits quick dismiss to a Schedule sheet closed before three seconds (%s, %i ms)',
    async (source, elapsed, count) => {
      viewport(390);
      const va = vi.fn();
      vi.stubGlobal('va', va);
      Object.assign(ui, {
        selection: { kind: 'ident', ident: 'UA2106', source }, select: vi.fn(),
        focusOn: h.focusOn, openAircraft: () => {}, announce: () => {},
      });
      feed.flights = [flight()];
      const time = vi.spyOn(performance, 'now').mockReturnValue(100);
      try {
        await act(async () => { render(<FlightSheet />); });
        time.mockReturnValue(100 + elapsed);
        fireEvent.keyDown(dialog(), { key: 'Escape' });
        expect(ui.select).toHaveBeenCalledWith(null);
        expect(va.mock.calls.filter(([, event]) => event.data.action === 'quick_dismiss')).toHaveLength(count);
      } finally {
        time.mockRestore();
      }
    },
  );

  it('tracks explicit expansion and collapse without changing the phone peek', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    viewport(390);
    await open(flight());
    fireEvent.click(screen.getByRole('button', { name: 'More details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show map' }));
    expect(dialog().className).toContain('max-h-[40dvh]');
    expect(va.mock.calls).toEqual(['expand', 'collapse'].map(action => ['event', {
      name: 'feature_used', data: { feature: 'flight_detail', action, surface: 'flight_sheet' },
    }]));
  });

  it('records a quick undo only when removing a flight just added in this sheet', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    viewport(390);
    await open(flight());
    const button = screen.getByRole('button', { name: 'Watch' });
    const time = vi.spyOn(performance, 'now').mockReturnValue(100);
    try {
      for (const [at, added] of [[100, false], [200, true], [500, false], [700, true], [10700, false]] as const) {
        time.mockReturnValue(at);
        watch.toggle.mockReturnValueOnce(added);
        fireEvent.click(button);
      }
      expect(va.mock.calls.map(([, event]) => event.data.action)).toEqual([
        'watch_remove', 'watch_add', 'watch_remove', 'quick_undo', 'watch_add', 'watch_remove',
      ]);
      expect(va.mock.calls[3][1]).toEqual({
        name: 'feature_signal', data: { feature: 'watch', action: 'quick_undo', surface: 'flight_sheet' },
      });
    } finally {
      time.mockRestore();
    }
  });

  it('stays a right-hand panel on a desktop', async () => {
    viewport(1280);
    await open(flight());
    expect(dialog().getAttribute('data-side')).toBe('right');
    expect(screen.queryByRole('button', { name: 'More details' })).toBeNull();
  });
});

describe('FlightSheet focus on open (Nov 2026)', () => {
  // Radix focused the first button, so a click on a map marker opened the panel with "Center map"
  // (or "More details") ringed. The heading takes focus now, and after a pointer it asks for no
  // ring; no outline is removed anywhere.
  it('lands on the heading, which is not a Tab stop, never on a control', async () => {
    viewport(1280);
    await open(flight());
    const title = screen.getByRole('heading', { name: 'UA2106' });
    expect(document.activeElement).toBe(title);
    expect(title.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement?.tagName).not.toBe('BUTTON');
  });

  it('asks for no focus ring when a pointer opened it, and leaves a key-opened panel to the browser', async () => {
    viewport(390);
    const f = flight();
    feed.flights = [f];
    Object.assign(ui, { selection: null, select: () => {}, focusOn: h.focusOn, openAircraft: () => {}, announce: () => {} });
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    // Mounted closed first, as on the page; then the opening input, then the selection.
    const view = render(<FlightSheet />);
    const openWith = async (input: () => void) => {
      Object.assign(ui, { selection: null });
      await act(async () => view.rerender(<FlightSheet />));
      focus.mockClear();
      input();
      Object.assign(ui, { selection: { kind: 'flight', flight: f } });
      await act(async () => view.rerender(<FlightSheet />));
      const title = screen.getByRole('heading', { name: 'UA2106' });
      return focus.mock.calls.find((_, i) => focus.mock.contexts[i] === title)?.[0];
    };
    expect(await openWith(() => fireEvent.pointerDown(document.body))).toEqual({ preventScroll: true, focusVisible: false });
    expect(await openWith(() => fireEvent.keyDown(document.body, { key: 'Enter' }))).toEqual({ preventScroll: true });
    focus.mockRestore();
  });
});

describe('FlightSheet aircraft line for a tail missing from the fleet DB (F10/F71)', () => {
  it('a 787-9 is a recent delivery, never "United Express"', async () => {
    viewport(1280);
    await open(flight({ acType: 'B789', reg: 'N71108', flightIATA: 'UA28', origin: 'SIN', dest: 'SFO' }));
    expect(screen.getByText(/N71108 \(not yet in fleet DB \(recent delivery\?\)\)/)).toBeTruthy();
    // Plain: the aircraft dialog would only repeat this line, or guess "United Express" (ruling 6).
    expect(screen.queryByRole('link', { name: 'N71108' })).toBeNull();
    expect(screen.queryByText(/United Express/)).toBeNull();
  });

  it('a 737 MAX 9 likewise', async () => {
    viewport(1280);
    await open(flight({ acType: 'B39M', reg: 'N17475' }));
    expect(screen.queryByText(/United Express/)).toBeNull();
  });

  it('an E175 is labelled United Express', async () => {
    viewport(1280);
    await open(flight({ acType: 'E75L', reg: 'N612UX' }));
    expect(screen.getByText(/United Express \(regional\)/)).toBeTruthy();
  });
});

describe('FlightSheet United Express aircraft from the Express fleet', () => {
  const N85377 = {
    r: 'N85377', t: 'E175', tk: 'E175', o: 'SkyWest Airlines', oc: 'SKW', w: '', c: '',
    fs: '2026-10-01T06:00:00Z', ls: '2026-10-04T18:00:24Z', lf: 'UA5928', x: true,
  };
  const skw = (overrides: Partial<Flight> = {}) =>
    flight({ flightIATA: 'UA5928', callsign: 'SKW5928', acType: 'E75L', reg: 'N85377', ...overrides });
  const aircraftSection = () =>
    [...dialog().querySelectorAll('h3')].find((h) => h.textContent === 'Aircraft')!.parentElement!;

  it('shows type, tail, operator and "seen flying United since" instead of the unmatched note', async () => {
    viewport(1280);
    fleet.expressByReg = { N85377 };
    await open(skw());
    const section = aircraftSection();
    expect(section.textContent).toContain('E175');
    expect(screen.getByRole('link', { name: 'N85377' }).getAttribute('href')).toBe('/?aircraft=N85377');
    expect(section.textContent).toContain('SkyWest Airlines · United Express');
    // Zulu, like the dashboard clock: the backfilled 06:00Z reads Oct 1 in every zone.
    expect(section.textContent).toContain('Seen flying United since Oct 1, 2026');
    expect(section.textContent).not.toContain('not in mainline fleet DB');
    // Not on the Starlink roster: Wi-Fi is not stated at all — never "no Wi-Fi".
    expect(section.textContent).not.toMatch(/Starlink|No Wi-?Fi|None/i);
    // The operating-carrier header line is untouched.
    expect(screen.getByText(/^Operated by SkyWest Airlines \(United Express\)/)).toBeTruthy();
  });

  it('says Starlink when the roster lists the tail, and the cabin only when one is verified', async () => {
    viewport(1280);
    fleet.expressByReg = {
      N140SY: { ...N85377, r: 'N140SY', w: 'Starlink', c: '12F/16E+/48Y', seats: { F: 12, 'E+': 16, Y: 48 }, tot: 76 },
    };
    fleet.starlink = { tails: new Set(['N140SY']) };
    await open(skw({ reg: 'N140SY' }));
    const section = aircraftSection();
    expect(section.textContent).toContain('Starlink confirmed');
    expect(section.textContent).toContain('12F/16E+/48Y · Starlink');
    expect(section.textContent).toContain('(76 total)');
  });

  it('says "No Wi-Fi" for a type verified to have none, beside its verified cabin', async () => {
    viewport(1280);
    fleet.expressByReg = {
      N946SW: { ...N85377, r: 'N946SW', t: 'CRJ200', tk: 'CRJ200', w: 'None', c: '50Y', seats: { Y: 50 }, tot: 50 },
    };
    await open(skw({ reg: 'N946SW', callsign: 'SKW5102', flightIATA: 'UA5102', acType: 'CRJ2' }));
    const section = aircraftSection();
    expect(section.textContent).toContain('50Y · No Wi-Fi');
    expect(section.textContent).toContain('(50 total)');
    expect(section.textContent).not.toContain('Starlink');
  });

  it('falls back to the feed designator when the Express fleet has no type yet', async () => {
    viewport(1280);
    fleet.expressByReg = { N14148: { ...N85377, r: 'N14148', t: '', tk: '', o: 'CommutAir', oc: 'UCA' } };
    await open(skw({ reg: 'N14148', callsign: 'UCA4226', flightIATA: 'UA4226', acType: 'E145' }));
    const section = aircraftSection();
    expect(section.textContent).toContain('E145');
    expect(section.textContent).toContain('CommutAir · United Express');
  });

  it('leaves a mainline aircraft block byte-identical', async () => {
    viewport(1280);
    fleet.fleetByReg = {
      N14512: { r: 'N14512', t: 'A321neo', c: '20F/57E+/119Y', w: 'ViaSatKA', i: 'Seatback', tot: 196, seats: { F: 20, 'E+': 57, Y: 119 } },
    };
    await open(flight());
    const before = aircraftSection().innerHTML;
    cleanup();
    // Even an Express index that (wrongly) listed the same tail must not touch the mainline block.
    fleet.expressByReg = { N14512: { ...N85377, r: 'N14512' } };
    await open(flight());
    expect(aircraftSection().innerHTML).toBe(before);
  });
});

describe('FlightSheet operating carrier (v1.14.0)', () => {
  // The feed's airline field is 'UAL' on every row; the callsign names who flies it.
  it('names the United Express operator and its own callsign', async () => {
    viewport(1280);
    await open(flight({ flightIATA: 'UA5123', callsign: 'SKW5123', acType: 'E75L', reg: 'N612UX' }));
    expect(screen.getByText(/^Operated by SkyWest Airlines \(United Express\)/)).toBeTruthy();
    expect(screen.getByText('· SKW5123')).toBeTruthy();
  });

  it('is display only: a GoJet flight keeps its feed ident in the title and the share link', async () => {
    viewport(1280);
    await open(flight({ flightIATA: 'G73375', callsign: 'GJS3375' }));
    expect(screen.getByText(/^Operated by GoJet Airlines \(United Express\)/)).toBeTruthy();
    expect(dialog().querySelector('[data-slot="sheet-title"]')?.textContent).toBe('G73375');
    expect(new URL(window.location.href).searchParams.get('flight')).toBe('G73375');
  });

  it('says United Airlines for mainline, without repeating the callsign', async () => {
    viewport(1280);
    await open(flight());
    const line = screen.getByText('Operated by United Airlines');
    expect(line.textContent).toBe('Operated by United Airlines');
    expect(screen.queryByText(/UAL2106/)).toBeNull();
  });

  it('says nothing when the operator is unknown (edge case)', async () => {
    viewport(1280);
    await open(flight({ callsign: 'N123AB' }));
    expect(screen.queryByText(/^Operated by/)).toBeNull();
    cleanup();
    await open(flight({ callsign: '' }));
    expect(screen.queryByText(/^Operated by/)).toBeNull();
  });
});

describe('FlightSheet times (F11)', () => {
  it('does not report another sector’s cancellation on a live flight with the same number', async () => {
    viewport(390);
    h.times = {
      success: true, flight: 'UA2106', cancelled: true,
      origin: { iata: 'SFO' }, destination: { iata: 'LAX' },
    };
    await open(flight());
    expect(screen.queryByText('Cancelled')).toBeNull();
    expect(screen.getByRole('link', { name: 'Compare flights ORD → SFO' })).toBeTruthy();
    expect(screen.getByText(/schedule returned a different leg/)).toBeTruthy();
  });

  it('rejects tomorrow’s partial schedule on a live map peek', async () => {
    viewport(390);
    h.times = {
      success: true, flight: 'UA2106', destination: { iata: 'SFO' },
      departure: { gate: { scheduled: new Date(Date.now() + 86400000).toISOString() } },
      arrival: { gate: { estimated: new Date(Date.now() + 99000000).toISOString() } },
    };
    await open(flight());
    expect(screen.queryByText('Est. gate arrival')).toBeNull();
    expect(screen.getByText(/schedule returned a different leg/)).toBeTruthy();
    expect(screen.getByText('Open flight page').getAttribute('href')).toBe('/flight/UA2106');
    expect(dialog().dataset.peek).toBe('true');
  });

  it('labels an ORD takeoff in Chicago time even when the payload has no tz', async () => {
    viewport(1280);
    h.times = {
      success: true, source: 'fr24', flight: 'UA2106',
      origin: { iata: 'ORD', name: '', terminal: '', gate: '', tz: '' },
      destination: { iata: 'SFO', name: '', terminal: '', gate: '', tz: '' },
      departure: { gate: { scheduled: '', estimated: '', actual: '' }, takeoff: { scheduled: '', estimated: '', actual: '2026-09-27T03:17:53Z' } },
      arrival: { landing: { scheduled: '', estimated: '', actual: '' }, gate: { scheduled: '', estimated: '', actual: '' } },
    };
    await open(flight());
    expect(await screen.findByText('10:17 PM CDT')).toBeTruthy();
    expect(screen.getByText(/Flightradar24 live tracking/)).toBeTruthy();
  });

  it('labels the altitude bar as altitude, not route progress (D10)', async () => {
    // Live audit Sep 28 2026: an unlabelled filling bar under the metrics read as "how far along
    // the route". It is altitude against a 41,000 ft scale — it now says so.
    viewport(1280);
    await open(flight({ alt: 11278 }));
    const meter = dialog().querySelector('[role="meter"]') as HTMLElement;
    expect(meter).not.toBeNull();
    expect(meter.getAttribute('aria-label')).toMatch(/^Altitude/);
    expect(meter.getAttribute('aria-valuenow')).toBe('37001');
    expect(meter.getAttribute('aria-valuemax')).toBe('41000');
    expect(dialog().textContent).toContain('Altitude scale');
  });
});

describe('FlightSheet links to the flight page', () => {
  it('offers "Open flight page" at the canonical /flight/UA… address', async () => {
    viewport(1280);
    await open(flight({ flightIATA: 'UA2106', callsign: 'UAL2106' }));
    const link = screen.getByRole('link', { name: 'Open flight page' });
    expect(link.getAttribute('href')).toBe('/flight/UA2106');
    expect(link.getAttribute('target')).toBeNull();
  });

  it('a callsign-only row (UAL…) maps to the same page; a non-United ident gets no link', async () => {
    viewport(1280);
    await open(flight({ flightIATA: '', callsign: 'UAL929' }));
    expect(screen.getByRole('link', { name: 'Open flight page' }).getAttribute('href')).toBe('/flight/UA929');
    cleanup();
    await open(flight({ flightIATA: '', callsign: 'SKW5123' }));
    expect(screen.queryByRole('link', { name: 'Open flight page' })).toBeNull();
  });
});

/** A Starlink badge rendered as a link keeps its own colour on hover, never a Badge variant's. */
function expectStarlinkHover(badge: HTMLElement) {
  const classes = badge.className.split(/\s+/);
  expect(classes.filter((c) => c.startsWith('[a]:hover:'))).toEqual(
    expect.arrayContaining([expect.stringMatching(/^\[a\]:hover:bg-bb-starlink\//)]),
  );
  expect(classes.some((c) => /primary-fill|muted/.test(c) && c.includes('hover'))).toBe(false);
}

describe('FlightSheet links the names it prints (links part 2)', () => {
  const mainline = {
    r: 'N37502', t: '737 MAX 9', c: '20F/48E+/111Y', w: 'Satl Ku', i: 'PDE', seats: {}, tot: 179,
  };

  it('the hub ends of the big route link to their boards; another airport is plain', async () => {
    viewport(1280);
    await open(flight({ origin: 'ORD', dest: 'LHR' }));
    const ord = screen.getByRole('link', { name: 'ORD' });
    expect(ord.getAttribute('href')).toBe('/?tab=schedule&hub=ORD');
    expect(ord.className).not.toContain('text-primary');
    expect(screen.queryByRole('link', { name: 'LHR' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Compare flights ORD → LHR' }).getAttribute('href')).toBe('/routes?from=ORD&to=LHR');
  });

  it('does not send a guessed destination to the departure comparison', async () => {
    viewport(390);
    await open(flight({ origin: 'ORD', dest: '' }));
    expect(screen.queryByRole('link', { name: /Compare flights/ })).toBeNull();
  });

  it('the mainline type links by its tail, the tail is the identity link, the Starlink badge opens the tab', async () => {
    viewport(1280);
    fleet.fleetByReg = { N37502: mainline };
    fleet.starlink = { tails: new Set(['N37502']) };
    await open(flight({ reg: 'N37502', acType: 'B39M' }));
    const type = screen.getByRole('link', { name: '737 MAX 9' });
    expect(type.getAttribute('href')).toBe('/?tab=fleet&type=737%20MAX%209');
    expect(type.className).not.toContain('text-primary');
    const tail = screen.getByRole('link', { name: 'N37502' });
    expect(tail.getAttribute('href')).toBe('/?aircraft=N37502');
    expect(tail.className).toContain('text-primary');
    expect(screen.queryByRole('button', { name: 'N37502' })).toBeNull();
    const badge = screen.getByRole('link', { name: 'Starlink confirmed' });
    expect(badge.getAttribute('href')).toBe('/#starlink');
    expectStarlinkHover(badge);
  });

  it("a named aircraft's ★ badge stays a plain badge, as it is on every other dashboard row", async () => {
    viewport(1280);
    fleet.fleetByReg = { N37502: mainline };
    fleet.special = new Map([['N37502', { name: 'Star of the Show', type: 'named' }]]);
    await open(flight({ reg: 'N37502' }));
    expect(screen.queryByRole('link', { name: 'Star of the Show' })).toBeNull();
    expect(screen.getByText('Star of the Show').tagName).toBe('SPAN');
    fleet.special = new Map();
  });

  it("an unmatched aircraft's ICAO code and tail stay plain when no database or roster knows the tail", async () => {
    viewport(1280);
    await open(flight({ acType: 'A320', reg: 'N401UA' }));
    expect(screen.queryByRole('link', { name: 'A320' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'N401UA' })).toBeNull();
    expect(screen.getByText(/A320 · N401UA/)).toBeTruthy();
  });

  it('an unmatched tail the Starlink roster knows links to its aircraft dialog', async () => {
    viewport(1280);
    fleet.starlink = {
      tails: new Set(['N642SY']),
      aircraft: [{ tail: 'N642SY', fleet: 'Express', type: 'E175SC', operator: 'SkyWest dba UAX' }],
    } as typeof fleet.starlink;
    await open(flight({ acType: 'E75L', reg: 'N642SY' }));
    expect(screen.getByRole('link', { name: 'N642SY' }).getAttribute('href')).toBe('/?aircraft=N642SY');
  });

  it('the title stays plain text', async () => {
    viewport(1280);
    await open(flight());
    const title = dialog().querySelector('[data-slot="sheet-title"]')!;
    expect(title.querySelector('a')).toBeNull();
  });
});

describe('FlightSheet address: ?q= leaves with ?flight= (Dec 2026)', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('closing the sheet takes ?q= out of the address along with ?flight=, keeping the rest', async () => {
    viewport(1280);
    // Arrived on a `?q=` link (`useDeepLinks` reads `?flight=` or `?q=`); the sheet writes `?flight=`.
    window.history.replaceState(null, '', '/?q=UA2106&utm_source=post#live');
    const f = flight();
    Object.assign(ui, {
      selection: { kind: 'flight', flight: f },
      select: () => {},
      focusOn: h.focusOn,
      openAircraft: () => {},
      announce: () => {},
    });
    feed.flights = [f];
    let view: ReturnType<typeof render> | null = null;
    await act(async () => {
      view = render(<FlightSheet />);
    });
    expect(new URL(window.location.href).searchParams.get('flight')).toBe('UA2106');

    Object.assign(ui, { selection: null });
    await act(async () => {
      view!.rerender(<FlightSheet />);
    });
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe('/?utm_source=post#live');
  });
});
// Dec 12 2026 guard: watches follow their flight number. Adding one passes exactly what the live
// site passes (no leg, no departure pin, no extra field), so the request it makes is the live one.
describe('FlightSheet: Watch adds the flight as the live site does (the search palette opens this sheet too)', () => {
  it('passes the flight, the route it shows and its phase, and nothing else', async () => {
    viewport(1280);
    watch.toggle.mockClear();
    await open(flight());
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    expect(watch.toggle.mock.calls).toEqual([['UA2106', 'ORD→SFO', expect.any(String)]]);
  });
});

it('offers Watch beside the flight and seeds the checker with the selected route without logging its identity', async () => {
  const seedConnection = vi.fn(), setTab = vi.fn(), analytics = vi.fn();
  Object.assign(ui, { seedConnection, setTab });
  vi.stubGlobal('va', analytics);
  viewport(390);
  await open(flight());
  const toggle = screen.getByRole('button', { name: 'Watch' });
  expect(toggle.closest('[data-slot="sheet-header"]')).toBeTruthy();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
  expect(seedConnection).toHaveBeenCalledWith('UA2106', '', { from: 'ORD', to: 'SFO' });
  expect(setTab).toHaveBeenCalledWith('myflight', { scrollTo: 'myflight-check' });
  expect(analytics.mock.calls).toEqual([
    ['event', { name: 'feature_used', data: { feature: 'watch', action: 'watch_add', surface: 'flight_sheet' } }],
    ['event', { name: 'feature_used', data: { feature: 'flight_detail', action: 'check_connection', surface: 'flight_sheet' } }],
  ]);
});


describe('schedule leg and gate preview', () => {
  const dep = Date.parse('2026-12-26T12:00Z') / 1000;
  const leg = { from: 'ORD', to: 'SFO', date: '2026-12-26', dep };
  async function boardRow(scheduled: string, number = 'UAL2106') {
    viewport(390);
    feed.flights = [flight({ origin: 'DEN', dest: 'IAH' })];
    Object.assign(ui, { selection: { kind: 'ident', ident: 'UA2106', source: 'schedule', leg },
      select: vi.fn(), focusOn: vi.fn(), openAircraft: vi.fn(), announce: vi.fn() });
    h.times = {
      success: true, flight: number, origin: { iata: 'ORD' }, destination: { iata: 'SFO' },
      departure: { gate: { scheduled } }, arrival: { gate: { estimated: '2026-12-26T16:00Z' } },
    };
    await act(async () => { render(<FlightSheet />); });
  }

  it('keeps the selected sector and previews the destination gate clock', async () => {
    await boardRow('2026-12-26T12:00Z');
    expect(h.lookup).toHaveBeenLastCalledWith('UA2106', expect.anything(), 'ORD', dep);
    expect(screen.getByText('Est. gate arrival').nextElementSibling?.textContent).toMatch(/8:00.*PST/);
    expect(screen.getByText('Open flight page').getAttribute('href')).toContain('2026-12-26');
    expect(dialog().dataset.peek).toBe('true');
  });

  it('rejects a different number even at the same departure time', async () => {
    await boardRow('2026-12-26T12:00Z', 'UA2107');
    expect(screen.queryByText('Est. gate arrival')).toBeNull();
    expect(screen.getByText(/different leg/)).toBeTruthy();
  });

  it('rejects another day on the same route, retaining the displayed board departure', async () => {
    await boardRow('2026-12-27T12:00Z');
    expect(screen.queryByText('Est. gate arrival')).toBeNull();
    expect(screen.getByText('Board departure')).toBeTruthy();
    expect(screen.getByText(/different leg/)).toBeTruthy();
  });
});
