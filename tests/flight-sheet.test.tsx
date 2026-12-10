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
const watch = vi.hoisted(() => ({ isWatched: () => false, toggle: vi.fn(() => true), add: vi.fn(() => true) }));
const shared = vi.hoisted(() => ({ urls: [] as string[] }));
vi.mock('../src/app/data/share', () => ({
  shareUrl: async (url: string) => {
    shared.urls.push(url);
    return 'copied';
  },
}));
vi.mock('../src/app/state/watch', () => ({ useWatch: () => watch }));
// The sheet's names are dashboard links; where a click lands is tests/overlay-follow-focus.test.tsx.
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
const timesCalls = vi.hoisted(() => [] as unknown[][]);
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchFlightTimes: async (...args: unknown[]) => {
    timesCalls.push(args);
    return h.times;
  },
}));

import { FlightSheet } from '../src/app/features/FlightSheet';

// The legs below are dated Thu Dec 10 2026: the panel holds a leg to its day only while it is
// yesterday's, today's or tomorrow's, so the clock is that morning (Date only, timers stay real).
vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-10T08:00:00Z') });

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

// Tapping Thursday's UA564 ORD → IAH row on a phone opens a panel about that leg: its route, never
// "— → —", and never another leg's aircraft or times. A Schedule row hands the panel its leg.
describe('FlightSheet for one leg of a multi-leg number (UA564)', () => {
  const LEG = { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 };

  async function openLeg(live: Flight[]) {
    viewport(390);
    timesCalls.length = 0;
    h.times = { success: false, error: 'No schedule data for this flight today.' };
    Object.assign(ui, {
      selection: { kind: 'ident', ident: 'UA564', leg: LEG },
      select: () => {},
      focusOn: h.focusOn,
      openAircraft: () => {},
      announce: () => {},
    });
    feed.flights = live;
    await act(async () => {
      render(<FlightSheet />);
    });
  }

  it("asks for that leg's times, names its route, and links its own page", async () => {
    await openLeg([]);
    expect(timesCalls.map((c) => [c[0], c[2], c[3]])).toEqual([['UA564', 'ORD', 1796903100]]);
    expect(screen.getByText(/Chicago.*→.*Houston/)).toBeTruthy();
    expect(screen.queryByText('—')).toBeNull();
    const page = screen.getByRole('link', { name: 'Open flight page' }) as HTMLAnchorElement;
    expect(page.getAttribute('href')).toBe('/flight/UA564?from=ORD&to=IAH&date=2026-12-10');
  });

  it("never shows another leg's aircraft: the number airborne on Houston → Calgary is not this leg", async () => {
    await openLeg([flight({ flightIATA: 'UA564', callsign: 'UAL564', reg: 'N76523', acType: 'B738', origin: 'IAH', dest: 'YYC' })]);
    expect(screen.queryByText(/N76523/)).toBeNull();
    expect(screen.getByText('No aircraft reported.')).toBeTruthy();
    expect(screen.getByText(/Chicago.*→.*Houston/)).toBeTruthy();
  });
});

// /api/flight-times sends "" (never null) for a time it does not have: an empty actual is no
// actual. Real response shapes: UA564 from production (not yet departed, and flown),
// /api/flight-times?flight=UA564&from=ORD&dep=…
describe('FlightSheet times for a flight that has not left, and one that has', () => {
  const ORD = { iata: 'ORD', name: 'ORD', terminal: '1', gate: '', tz: 'America/Chicago' };
  const IAH = { iata: 'IAH', name: 'Houston', terminal: 'C', gate: '', tz: 'America/Chicago' };
  const empty = { scheduled: '', estimated: '', actual: '' };
  const row = (label: string) => (screen.getByText(label).parentElement as HTMLElement).textContent ?? '';

  async function openTimes(times: any) {
    viewport(390);
    h.times = times;
    Object.assign(ui, {
      // The leg the answer is: its departure day in Chicago (the panel shows only that leg's times).
      selection: { kind: 'ident', ident: 'UA564', leg: { from: 'ORD', to: 'IAH', date: times.departure.gate.scheduled.slice(0, 10), dep: Date.parse(times.departure.gate.scheduled) / 1000 } },
      select: () => {},
      focusOn: h.focusOn,
      openAircraft: () => {},
      announce: () => {},
    });
    feed.flights = [];
    await act(async () => {
      render(<FlightSheet />);
    });
  }

  it('not yet departed: the scheduled time, and the expected time where it differs, each labelled; never an actual', async () => {
    await openTimes({
      success: true, flight: 'UA564', source: 'schedule-cache', status: 'scheduled', origin: ORD, destination: IAH,
      departure: { gate: { scheduled: '2026-12-10T11:45:00.000Z', estimated: '', actual: '' }, takeoff: empty },
      arrival: { landing: empty, gate: { scheduled: '2026-12-10T14:41:00.000Z', estimated: '2026-12-10T14:32:00.000Z', actual: '' } },
    });
    expect(row('Gate departure')).toBe('Gate departure5:45 AM CSTScheduled');
    expect(row('Gate arrival')).toBe('Gate arrival8:32 AM CSTExpected-9mScheduled 8:41 AM CST');
    expect(screen.queryByText('Takeoff')).toBeNull();
    expect(screen.queryByText('Landing')).toBeNull();
    expect(dialog().textContent).not.toMatch(/Actual/);
  });

  it('flown: the actual times, labelled, against the schedule', async () => {
    await openTimes({
      success: true, flight: 'UA564', source: 'schedule-cache', status: 'landed', origin: ORD, destination: IAH,
      departure: { gate: { scheduled: '2026-12-09T11:45:00.000Z', estimated: '', actual: '2026-12-09T11:47:00.000Z' }, takeoff: empty },
      arrival: { landing: empty, gate: { scheduled: '2026-12-09T14:41:00.000Z', estimated: '2026-12-09T14:32:00.000Z', actual: '2026-12-09T14:32:00.000Z' } },
    });
    expect(row('Gate departure')).toBe('Gate departure5:47 AM CSTActualOn time');
    expect(row('Gate arrival')).toBe('Gate arrival8:32 AM CSTActual-9mScheduled 8:41 AM CST');
  });
});

// The panel says what the board row behind it says, in the board's own words
// (src/lib/schedule-phone-row.js): the type, and that the tail is not in the feed yet.
describe('FlightSheet aircraft line for a flight with no live aircraft', () => {
  const ORD = { iata: 'ORD', name: 'ORD', terminal: '1', gate: '', tz: 'America/Chicago' };
  const IAH = { iata: 'IAH', name: 'Houston', terminal: 'C', gate: '', tz: 'America/Chicago' };
  const empty = { scheduled: '', estimated: '', actual: '' };
  const aircraftLine = () => (screen.getByText('Aircraft').parentElement as HTMLElement).querySelector('p')?.textContent ?? '';

  async function openWith(times: Record<string, unknown>) {
    viewport(390);
    // Six hours from now: not yet due, whenever the suite runs.
    const later = new Date(Date.now() + 6 * 3600e3).toISOString();
    h.times = {
      success: true, flight: 'UA564', source: 'schedule-cache', origin: ORD, destination: IAH,
      departure: { gate: { scheduled: later, estimated: '', actual: '' }, takeoff: empty },
      arrival: { landing: empty, gate: { scheduled: '2026-12-10T14:41:00.000Z', estimated: '2026-12-10T14:32:00.000Z', actual: '' } },
      ...times,
    };
    Object.assign(ui, {
      selection: { kind: 'ident', ident: 'UA564', leg: null },
      select: () => {}, focusOn: h.focusOn, openAircraft: () => {}, announce: () => {},
    });
    feed.flights = [];
    await act(async () => {
      render(<FlightSheet />);
    });
  }

  it('the type it is scheduled with, and plainly that the tail is not named yet — as the board row says it', async () => {
    await openWith({ aircraft: 'Airbus A320', registration: '', status: 'scheduled' });
    expect(aircraftLine()).toBe('Tail not in feed yet · A320');
    expect(screen.queryByText('No aircraft reported.')).toBeNull();
  });

  it('the tail and type once the schedule names them', async () => {
    await openWith({
      aircraft: 'Airbus A321 NEO', registration: 'N14524', status: 'landed',
      departure: { gate: { scheduled: '2026-12-09T11:45:00.000Z', estimated: '', actual: '2026-12-09T11:47:00.000Z' }, takeoff: empty },
    });
    expect(aircraftLine()).toBe('N14524 · A321 NEO');
  });

  it('"No aircraft reported." only when nothing at all is known', async () => {
    await openWith({ aircraft: '', registration: '', status: 'scheduled' });
    expect(aircraftLine()).toBe('No aircraft reported.');
  });
});

describe('FlightSheet time rows keep one column for labels and one for times', () => {
  it('a note under a time sits in the time column, never under the label', async () => {
    viewport(390);
    h.times = {
      success: true, flight: 'UA564', source: 'schedule-cache',
      origin: { iata: 'ORD', name: '', terminal: '', gate: '', tz: 'America/Chicago' },
      destination: { iata: 'IAH', name: '', terminal: '', gate: '', tz: 'America/Chicago' },
      departure: { gate: { scheduled: '2026-12-10T11:45:00.000Z', estimated: '2026-12-10T12:30:00.000Z', actual: '' }, takeoff: { scheduled: '', estimated: '', actual: '' } },
      arrival: { landing: { scheduled: '', estimated: '', actual: '' }, gate: { scheduled: '2026-12-10T14:41:00.000Z', estimated: '2026-12-10T14:32:00.000Z', actual: '' } },
    };
    Object.assign(ui, {
      selection: { kind: 'ident', ident: 'UA564', leg: null },
      select: () => {}, focusOn: h.focusOn, openAircraft: () => {}, announce: () => {},
    });
    feed.flights = [];
    await act(async () => {
      render(<FlightSheet />);
    });
    for (const [label, time, note] of [
      ['Gate departure', '6:30 AM CST', 'Scheduled 5:45 AM CST'],
      ['Gate arrival', '8:32 AM CST', 'Scheduled 8:41 AM CST'],
    ]) {
      const row = screen.getByText(label).parentElement as HTMLElement;
      // Two columns: the label, then one cell holding the time and everything after it.
      expect(row.children).toHaveLength(2);
      expect(row.children[0].textContent).toBe(label);
      const timeCell = row.children[1] as HTMLElement;
      expect(timeCell.firstElementChild?.textContent).toBe(time);
      expect(timeCell.contains(screen.getByText(note))).toBe(true);
    }
  });
});

describe('FlightSheet keeps the leg it shows: in its address, its Share link and its Watch', () => {
  const dep = Math.floor(Date.now() / 1000) + 6 * 3600;
  const LEG = { from: 'ORD', to: 'IAH', date: '2026-12-10', dep };
  async function openLeg() {
    viewport(390);
    window.history.replaceState(null, '', '/');
    h.times = { success: false, error: 'No schedule data for this flight today.' };
    Object.assign(ui, {
      selection: { kind: 'ident', ident: 'UA564', leg: LEG },
      select: () => {}, focusOn: h.focusOn, openAircraft: () => {}, announce: () => {},
    });
    feed.flights = [];
    await act(async () => {
      render(<FlightSheet />);
    });
  }

  it('?flight= names the leg, so a reload opens the same leg', async () => {
    await openLeg();
    expect(window.location.search).toBe(`?flight=UA564&from=ORD&to=IAH&date=2026-12-10&dep=${dep}`);
  });

  it('Share copies the leg', async () => {
    shared.urls.length = 0;
    await openLeg();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    });
    expect(new URL(shared.urls[0]).search).toBe(`?flight=UA564&from=ORD&to=IAH&date=2026-12-10&dep=${dep}`);
  });

  it("Watch follows this leg: it is stored with the leg's departure", async () => {
    watch.add.mockClear();
    watch.toggle.mockClear();
    await openLeg();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Watch/ }));
    });
    expect(watch.add).toHaveBeenCalledWith('UA564', 'ORD→IAH', '', dep);
    expect(watch.toggle).not.toHaveBeenCalled();
  });
});

describe('FlightSheet aircraft line keeps one height and baseline', () => {
  it('the line with a tail link and the line without one share the same box', async () => {
    const classes: string[] = [];
    for (const times of [
      { aircraft: 'Airbus A320', registration: '', status: 'scheduled' },
      { aircraft: 'Airbus A321 NEO', registration: 'N14524', status: 'landed' },
    ]) {
      viewport(390);
      h.times = {
        success: true, flight: 'UA564', source: 'schedule-cache',
        origin: { iata: 'ORD', name: '', terminal: '', gate: '', tz: 'America/Chicago' },
        destination: { iata: 'IAH', name: '', terminal: '', gate: '', tz: 'America/Chicago' },
        departure: { gate: { scheduled: '2026-12-10T11:45:00.000Z', estimated: '', actual: '' }, takeoff: { scheduled: '', estimated: '', actual: '' } },
        arrival: { landing: { scheduled: '', estimated: '', actual: '' }, gate: { scheduled: '', estimated: '', actual: '' } },
        ...times,
      };
      Object.assign(ui, { selection: { kind: 'ident', ident: 'UA564', leg: null }, select: () => {}, focusOn: h.focusOn, openAircraft: () => {}, announce: () => {} });
      feed.flights = [];
      await act(async () => {
        render(<FlightSheet />);
      });
      const p = (screen.getByText('Aircraft').parentElement as HTMLElement).querySelector('p') as HTMLElement;
      classes.push(p.className);
      cleanup();
    }
    expect(classes[0]).toBe(classes[1]);
    expect(classes[0]).toMatch(/min-h-11/);
  });
});

// A panel opened from a board row prints the row's own aircraft cell (the board's aircraftCell), so
// an Express type reads as the board reads it: CRJ9, E75L — never "Canadair Regional Je" or "175".
describe('FlightSheet aircraft line is the board row\'s own', () => {
  const later = () => new Date(Date.now() + 6 * 3600e3).toISOString();
  const empty = { scheduled: '', estimated: '', actual: '' };
  const aircraftLine = () => (screen.getByText('Aircraft').parentElement as HTMLElement).querySelector('p')?.textContent ?? '';
  async function openWith(selection: Record<string, unknown>, times: Record<string, unknown>) {
    viewport(390);
    h.times = {
      success: true, flight: 'UA5410', source: 'schedule-cache',
      origin: { iata: 'ORD', name: '', terminal: '', gate: '', tz: 'America/Chicago' },
      destination: { iata: 'GRR', name: '', terminal: '', gate: '', tz: 'America/Detroit' },
      departure: { gate: { scheduled: later(), estimated: '', actual: '' }, takeoff: empty },
      arrival: { landing: empty, gate: empty },
      status: 'scheduled', registration: '',
      ...times,
    };
    Object.assign(ui, { selection, select: () => {}, focusOn: h.focusOn, openAircraft: () => {}, announce: () => {} });
    feed.flights = [];
    await act(async () => {
      render(<FlightSheet />);
    });
  }

  for (const [code, text] of [['CRJ9', 'Canadair Regional Jet 900'], ['E75L', 'Embraer 175']] as const) {
    it(`from a row: ${text} prints ${code}, as the row does`, async () => {
      const { buildScheduleRow } = await import('../src/lib/schedule-row-model.js');
      const { rowFlightSelection } = await import('../src/app/views/schedule/useBoardModel');
      const dep = Math.floor(Date.now() / 1000) + 6 * 3600;
      const boardRow = buildScheduleRow({
        identification: { number: { default: 'UA5410' } },
        status: { text: 'expected', generic: { status: { text: 'scheduled' } } },
        time: { scheduled: { departure: dep, arrival: dep + 3600 }, real: {}, estimated: {} },
        airport: { origin: { code: { iata: 'ORD' }, info: {} }, destination: { code: { iata: 'GRR' }, info: {} } },
        aircraft: { model: { code, text } },
      }, { hub: 'ORD', dir: 'departures', dayStartSec: dep - 12 * 3600, timeZone: 'America/Chicago', status: { key: 'scheduled', text: 'Scheduled' }, nowMs: Date.now() });
      await openWith(rowFlightSelection(boardRow as any) as Record<string, unknown>, { aircraft: text });
      expect(aircraftLine()).toBe(`Tail not in feed yet · ${code}`);
    });
  }

  it('from a link (no row): the times answer\'s own type code, read the same way', async () => {
    await openWith({ kind: 'ident', ident: 'UA5410', leg: null }, { aircraft: 'Embraer 175', aircraftCode: 'E75L' });
    expect(aircraftLine()).toBe('Tail not in feed yet · E75L');
  });
});

describe('FlightSheet time labels and the leg\'s day', () => {
  const ORD = { iata: 'ORD', name: '', terminal: '', gate: '', tz: 'America/Chicago' };
  const IAH = { iata: 'IAH', name: '', terminal: '', gate: '', tz: 'America/Chicago' };
  const empty = { scheduled: '', estimated: '', actual: '' };
  const row = (label: string) => (screen.getByText(label).parentElement as HTMLElement).textContent ?? '';
  async function openTimes(departure: Record<string, string>, leg: Record<string, unknown> | null = null) {
    viewport(390);
    h.times = { success: true, flight: 'UA564', source: 'schedule-cache', origin: ORD, destination: IAH, departure: { gate: departure, takeoff: empty }, arrival: { landing: empty, gate: empty } };
    Object.assign(ui, { selection: { kind: 'ident', ident: 'UA564', leg }, select: () => {}, focusOn: h.focusOn, openAircraft: () => {}, announce: () => {} });
    feed.flights = [];
    await act(async () => {
      render(<FlightSheet />);
    });
  }

  it('an expected time equal to the schedule is labelled Expected and says On time; no expected time is Scheduled', async () => {
    await openTimes({ scheduled: '2026-12-10T11:45:00.000Z', estimated: '2026-12-10T11:45:00.000Z', actual: '' });
    expect(row('Gate departure')).toBe('Gate departure5:45 AM CSTExpectedOn time');
    cleanup();
    await openTimes({ scheduled: '2026-12-10T11:45:00.000Z', estimated: '', actual: '' });
    expect(row('Gate departure')).toBe('Gate departure5:45 AM CSTScheduled');
  });

  it("names the leg's day when it is not today at the origin", async () => {
    const yesterday = new Date(Date.now() - 86400e3).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
    const words = new Date(`${yesterday}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    const dep = Date.parse(`${yesterday}T17:00:00Z`) / 1000;
    await openTimes({ scheduled: new Date(dep * 1000).toISOString(), estimated: '', actual: '' }, { from: 'ORD', to: 'IAH', date: yesterday, dep });
    expect(dialog().textContent).toContain(`Chicago O'Hare → Houston · ${words}`);
  });

  it("a leg whose day is over is no leg: the panel answers for the number, as it always has", async () => {
    await openTimes({ scheduled: '2026-12-10T11:45:00.000Z', estimated: '', actual: '' }, { from: 'ORD', to: 'IAH', date: '2026-12-01', dep: 0 });
    expect(screen.getByText('Gate departure')).toBeTruthy();
    expect(dialog().textContent).not.toMatch(/No schedule data/);
  });

  it("today's leg answered with another day's flight: those times are not shown under it", async () => {
    await openTimes({ scheduled: '2026-12-09T11:45:00.000Z', estimated: '', actual: '' }, { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 0 });
    expect(screen.queryByText('Gate departure')).toBeNull();
    expect(dialog().textContent).toContain('No schedule data for this flight on Thu, Dec 10.');
  });

  it("a saved watch (number only, its departure long past) opens today's flight, as on main", async () => {
    await openTimes({ scheduled: '2026-12-10T11:45:00.000Z', estimated: '', actual: '' }, null);
    expect(screen.getByText('Gate departure')).toBeTruthy();
    expect(dialog().textContent).not.toMatch(/No schedule data/);
  });

});

// Whether an answer is the leg is decided by what cannot change in flight: the number, the origin
// and the day. A diversion changes the destination; the leg keeps its times, aircraft and badge.
describe('FlightSheet for a diverted leg', () => {
  it('a row leg ORD → IAH answered as diverted to Austin shows its times, its aircraft and Diverted', async () => {
    viewport(390);
    h.times = {
      success: true, flight: 'UA564', source: 'schedule-cache+fr24', status: 'diverted', diverted: true, cancelled: false,
      origin: { iata: 'ORD', name: '', terminal: '1', gate: '', tz: 'America/Chicago' },
      destination: { iata: 'AUS', name: '', terminal: '', gate: '', tz: 'America/Chicago' },
      departure: { gate: { scheduled: '2026-12-10T11:45:00.000Z', estimated: '', actual: '2026-12-10T11:52:00.000Z' }, takeoff: { scheduled: '', estimated: '', actual: '2026-12-10T12:05:00.000Z' } },
      arrival: { landing: { scheduled: '', estimated: '', actual: '' }, gate: { scheduled: '2026-12-10T14:41:00.000Z', estimated: '', actual: '' } },
      aircraft: 'Airbus A320', aircraftCode: 'A320', registration: 'N14524',
    };
    Object.assign(ui, {
      selection: { kind: 'ident', ident: 'UA564', leg: { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 } },
      select: () => {}, focusOn: h.focusOn, openAircraft: () => {}, announce: () => {},
    });
    feed.flights = [];
    await act(async () => {
      render(<FlightSheet />);
    });
    expect(screen.getByText('Diverted')).toBeTruthy();
    expect(screen.getByText('Gate departure')).toBeTruthy();
    expect((screen.getByText('Aircraft').parentElement as HTMLElement).querySelector('p')?.textContent).toBe('N14524 · A320');
    expect(dialog().textContent).not.toMatch(/No schedule data|No aircraft reported/);
  });
});

