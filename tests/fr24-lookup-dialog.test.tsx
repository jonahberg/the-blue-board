// @vitest-environment jsdom
/**
 * F0 (Sep 2026 audit) — `/?flight=UA2278` opened the lookup dialog on "UA2278 LANDED … N24542"
 * while tonight's UA2278 had not left the gate: FR24's summary lists only legs that have
 * operated, and the dialog presented yesterday's as the flight. /api/fr24-flight now flags such
 * an answer `previousLeg`; the dialog must say it is the last completed leg, with its date.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => ({ response: null as unknown }));

// One stable object: the dialog's effect depends on `openFr24`/`announce`, and fresh functions
// per render would re-run the lookup forever.
const ui = vi.hoisted(() => ({ fr24Query: 'UA2278', fr24FromSearchMiss: false, openFr24: () => {}, openAircraft: () => {}, announce: () => {} }));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ui }));
const fleet = vi.hoisted(() => ({ fleetDb: [] as Record<string, unknown>[], fleetByReg: {} as Record<string, unknown> }));
vi.mock('../src/app/state/fleet', () => ({ useFleet: () => fleet }));
// The dialog's names are dashboard links; where a click lands is tests/overlay-follow-focus.test.tsx.
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
vi.mock('../src/app/data/api', () => ({ fetchFr24Flight: async () => {
  if (lookup.response instanceof Error) throw lookup.response;
  return lookup.response;
} }));

import { TailLink } from '../src/app/features/EntityLinks';
import Fr24LookupDialog from '../src/app/features/Fr24LookupDialog';

/** /api/fr24-flight's answer for UA2278 at 2026-09-27T04:33Z (normalised yesterday's leg). */
function response(previousLeg: boolean) {
  return {
    success: true,
    source: 'fr24-official-summary',
    liveLeg: false,
    legDate: '2026-09-26T06:02:02Z',
    previousLeg,
    cached: false,
    flight: {
      flightNumber: 'UA2278',
      callsign: 'UAL2278',
      status: 'landed',
      origin: { iata: 'SFO', icao: 'KSFO', name: '' },
      destination: { iata: 'ORD', icao: 'KORD', name: '' },
      aircraft: { type: 'A21N', reg: 'N24542' },
      departure: { scheduled: '', actual: '2026-09-26T06:02:02Z' },
      arrival: { scheduled: '', estimated: '', actual: '2026-09-26T09:38:04Z' },
      position: null,
      flightId: '3c9a1f2e',
    },
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  ui.fr24FromSearchMiss = false;
  fleet.fleetDb = [];
  fleet.fleetByReg = {};
});

it.each([true, false])('attributes results only to no-match lookups (fallback %s)', async fromMiss => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  ui.fr24FromSearchMiss = fromMiss;
  lookup.response = response(false);
  render(<Fr24LookupDialog />);
  expect(await screen.findByText('Arr Actual')).toBeTruthy();
  expect(va.mock.calls).toEqual(fromMiss ? [['event', { name: 'feature_signal', data: {
    feature: 'search', action: 'lookup_success', surface: 'search_palette',
  } }]] : []);
});

it('separates a previous leg from a successful current lookup', async () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  ui.fr24FromSearchMiss = true;
  lookup.response = response(true);
  render(<Fr24LookupDialog />);
  await screen.findByText(/Last operated/);
  expect(va.mock.calls.map(([, event]) => event.data.action)).toEqual(['lookup_previous']);
});

it.each([[404, 'lookup_empty'], [500, 'lookup_error']] as const)('classifies HTTP %s without logging the query', async (status, action) => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  ui.fr24FromSearchMiss = true;
  lookup.response = Object.assign(new Error('No data for UA2278'), { status });
  render(<Fr24LookupDialog />);
  await screen.findByRole('button', { name: 'Dismiss', hidden: true });
  expect(screen.getByText('Schedule and history for UA2278').getAttribute('href')).toBe('/flight/UA2278');
  expect(va.mock.calls).toEqual([['event', { name: 'feature_signal', data: {
    feature: 'search', action, surface: 'search_palette',
  } }]]);
});

it('does not put the failed query or response in the search outcome', async () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  ui.fr24FromSearchMiss = true;
  lookup.response = { success: false, error: 'No leg for UA2278' };
  render(<Fr24LookupDialog />);
  expect(await screen.findByRole('button', { name: 'Dismiss', hidden: true })).toBeTruthy();
  expect(va.mock.calls).toEqual([['event', { name: 'feature_signal', data: {
    feature: 'search', action: 'lookup_empty', surface: 'search_palette',
  } }]]);
});

describe('Fr24LookupDialog previous-leg label (F0)', () => {
  it('labels an earlier completed leg as "Last operated <date>", not as the flight', async () => {
    lookup.response = response(true);
    render(<Fr24LookupDialog />);
    expect(await screen.findByText(/Last operated/)).toBeTruthy();
    expect(screen.getByText(/not today.s flight/)).toBeTruthy();
    expect(screen.getByText('Check the schedule for UA2278').getAttribute('href')).toBe('/flight/UA2278');
    // The landing is shown as what it is — an actual — not as an arrival estimate.
    expect(screen.getByText('Arr Actual')).toBeTruthy();
    expect(screen.queryByText('Arr Est')).toBeNull();
  });

  it('says nothing extra about a current leg', async () => {
    lookup.response = response(false);
    render(<Fr24LookupDialog />);
    expect(await screen.findByText('Arr Actual')).toBeTruthy();
    expect(screen.queryByText(/Last operated/)).toBeNull();
  });
});

describe('Fr24LookupDialog links the names it prints (links part 2)', () => {
  const N24542 = { r: 'N24542', t: 'A321neo', c: '20F/57E+/119Y', w: 'Starlink' };

  it('hub ends link to their boards, from inside the dialog', async () => {
    lookup.response = response(false);
    render(<Fr24LookupDialog />);
    expect((await screen.findByRole('link', { name: 'SFO' })).getAttribute('href')).toBe('/?tab=schedule&hub=SFO');
    expect(screen.getByRole('link', { name: 'ORD' }).getAttribute('href')).toBe('/?tab=schedule&hub=ORD');
  });

  it("the feed's ICAO type links by the tail's fleet type; the tail opens its aircraft dialog", async () => {
    fleet.fleetDb = [N24542];
    fleet.fleetByReg = { N24542 };
    lookup.response = response(false);
    render(<Fr24LookupDialog />);
    const type = await screen.findByRole('link', { name: 'A21N' });
    expect(type.getAttribute('href')).toBe('/?tab=fleet&type=A321neo');
    expect(screen.getByRole('link', { name: 'N24542' }).getAttribute('href')).toBe('/?aircraft=N24542');
    expect(screen.queryByRole('button', { name: 'N24542' })).toBeNull();
    // The fleet match's type links too; its label is not link-coloured.
    expect(screen.getByRole('link', { name: 'A321neo' }).getAttribute('href')).toBe('/?tab=fleet&type=A321neo');
    expect(screen.getByText('Fleet Match:').className).not.toContain('text-primary');
  });

  // The lookup's tail is written by hand (`TailAnchor`) so that it closes only the lookup; it must
  // stay what a quiet inline TailLink renders, or a change to TailLink would leave it behind.
  it("the tail's markup is a quiet inline TailLink's: class, href and data-tail-link", async () => {
    lookup.response = response(false);
    render(<Fr24LookupDialog />);
    const tail = await screen.findByRole('link', { name: 'N24542' });
    const reference = render(<TailLink reg="N24542" tone="quiet" hit="inline" className="font-mono" />).container.querySelector('a')!;
    expect(tail.getAttribute('class')).toBe(reference.getAttribute('class'));
    expect(tail.getAttribute('href')).toBe(reference.getAttribute('href'));
    expect(tail.getAttribute('data-tail-link')).toBe(reference.getAttribute('data-tail-link'));
    expect(tail.getAttribute('data-tail-link')).toBe('N24542');
  });

  it('a tail with no aircraft page prints as TailLink prints it: plain, in the same span', async () => {
    const answer = response(false);
    answer.flight.aircraft.reg = 'G-XWBA';
    lookup.response = answer;
    render(<Fr24LookupDialog />);
    const tail = await screen.findByText('G-XWBA');
    expect(screen.queryByRole('link', { name: 'G-XWBA' })).toBeNull();
    const reference = render(<TailLink reg="G-XWBA" tone="quiet" hit="inline" className="font-mono" />).container.firstElementChild!;
    expect(tail.outerHTML).toBe(reference.outerHTML);
  });

  it('without a tail the fleet knows, the ICAO code stays plain', async () => {
    lookup.response = response(false);
    render(<Fr24LookupDialog />);
    expect(await screen.findByText('A21N')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'A21N' })).toBeNull();
    // The tail is still a link: the aircraft dialog says what it knows of any tail.
    expect(screen.getByRole('link', { name: 'N24542' })).toBeTruthy();
  });
});

describe('Fr24LookupDialog address: the flight link leaves when the visitor closes the lookup (Dec 2026)', () => {
  // `/?flight=` (a flight alert, the search box) naming a flight not in the live feed opens this
  // lookup (state/deep-links.ts). Once the visitor closes it, a reload must not reopen it; until
  // then, and when the lookup closes itself on a failure, the link stays so a reload tries again.
  const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('stays while the lookup shows, then leaves when the visitor closes it, keeping the rest', async () => {
    lookup.response = response(false);
    window.history.replaceState(null, '', '/?flight=ua2278&utm_source=alert#schedule');
    render(<Fr24LookupDialog />);
    expect(await screen.findByText('Arr Actual')).toBeTruthy();
    expect(address()).toBe('/?flight=ua2278&utm_source=alert#schedule');
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(address()).toBe('/?utm_source=alert#schedule');
  });

  it('?q= is the same link under its older name', async () => {
    lookup.response = response(false);
    window.history.replaceState(null, '', '/?q=2278');
    render(<Fr24LookupDialog />);
    expect(await screen.findByText('Arr Actual')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(address()).toBe('/');
  });

  it('leaves a flight link that names another flight alone', async () => {
    lookup.response = response(false);
    window.history.replaceState(null, '', '/?flight=UA1');
    render(<Fr24LookupDialog />);
    expect(await screen.findByText('Arr Actual')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(address()).toBe('/?flight=UA1');
  });

  it('stays when the lookup fails and closes itself, so a reload tries again', async () => {
    lookup.response = { success: false, error: 'upstream unavailable' };
    window.history.replaceState(null, '', '/?flight=UA2278');
    render(<Fr24LookupDialog />);
    // The lookup's own failure path: it closes and says what happened (a Dismiss note; the mocked
    // store keeps the dialog up, which hides the note from the accessibility tree here).
    expect(await screen.findByRole('button', { name: 'Dismiss', hidden: true })).toBeTruthy();
    expect(address()).toBe('/?flight=UA2278');
  });
});
