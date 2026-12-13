// @vitest-environment jsdom
/**
 * A dashboard link's extras leave the address bar once they have done their job.
 *
 * A visitor who arrived on `/?tab=schedule&hub=ewr` (the hub pages link it) and then picked Live
 * kept `/?tab=schedule&hub=ewr#live`: a reload or a copied link landed on Schedule again, because
 * `?tab=` outranks the hash. `/?waitlist=1` reopened the email dialog on every reload.
 *
 * Driven here the way Dashboard.tsx drives it: the real UI store, with the real deep-link handler
 * inside it, against jsdom's address bar. What this pins:
 *   - while the dashboard lands, the address stays as the link wrote it (the Live view reads
 *     `?hub=` after the handler has run);
 *   - after that, a tab change drops the link extras (`addressAfterFollow`) and keeps the rest;
 *   - `?flight=` / `?q=` stay through a tab change: until the feed has answered the link is still
 *     being followed, and while the flight sheet is open `?flight=` is its shareable address;
 *   - `?waitlist=1` leaves once the dialog has opened, and a flight link the feed cannot show leaves
 *     once it has been offered as a lookup.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Flight } from '../src/app/data/types';
import { readLiveHubDeepLink, useDeepLinks } from '../src/app/state/deep-links';
import { UiProvider, useUi } from '../src/app/state/ui';
import type { UiValue } from '../src/app/state/ui';

/** A parseFr24Feed-shaped flight. */
function flight(flightIATA: string, callsign: string, reg: string): Flight {
  return {
    fr24id: `id-${reg}`, icao24: 'A1B2C3', lat: 41.97, lon: -87.9, hdg: 270, alt: 10668, spd: 231, vr: 0,
    squawk: '2341', acType: 'B39M', reg, origin: 'ORD', dest: 'SFO', flightIATA, onGround: false, callsign, airline: 'UAL',
  } as unknown as Flight;
}
const FEED = [flight('UA123', 'UAL123', 'N37502')];

const spies = {
  select: vi.fn(),
  openAircraft: vi.fn(),
  openFr24: vi.fn(),
  setWaitlistOpen: vi.fn(),
  setScheduleHub: vi.fn(),
  announce: vi.fn(),
  addWatch: vi.fn((..._args: [string, string, string, number]) => true),
};

let ui: UiValue | null = null;

function Harness({ flights }: { flights: Flight[] }) {
  ui = useUi();
  useDeepLinks({ flights, setTab: ui.setTab, ...spies });
  return null;
}

function mountAt(url: string, flights: Flight[] = []) {
  window.history.replaceState(null, '', url);
  const view = render(
    <UiProvider>
      <Harness flights={flights} />
    </UiProvider>,
  );
  return {
    feedAnswers: (next: Flight[]) =>
      view.rerender(
        <UiProvider>
          <Harness flights={next} />
        </UiProvider>,
      ),
  };
}

const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  for (const spy of Object.values(spies)) spy.mockClear();
});

afterEach(() => {
  cleanup();
  ui = null;
  window.history.replaceState(null, '', '/');
});

describe('a tab the visitor picks drops the link extras', () => {
  it('/?tab=schedule&hub=ewr, then Live: the address names Live, so a reload lands there', () => {
    mountAt('/?tab=schedule&hub=ewr');
    expect(ui!.tab).toBe('schedule');
    act(() => ui!.setTab('live'));
    expect(address()).toBe('/#live');
  });

  it('keeps every parameter that names nothing in the dashboard (utm_*), in order', () => {
    mountAt('/?utm_source=hub-page&tab=schedule&hub=ewr&utm_campaign=dec');
    act(() => ui!.setTab('fleet'));
    expect(address()).toBe('/?utm_source=hub-page&utm_campaign=dec#fleet');
  });

  it('drops a Fleet filter and an aircraft link too, as a followed link does', () => {
    mountAt('/?tab=fleet&type=A319&aircraft=N801UA');
    act(() => ui!.setTab('weather'));
    expect(address()).toBe('/#weather');
  });
});

describe('a tab change that changes nothing leaves the link alone', () => {
  it('/?hub=ORD&utm_source=hubpage: the Live view centring on the hub (focusOn → Live) keeps the link', () => {
    mountAt('/?hub=ORD&utm_source=hubpage');
    expect(ui!.tab).toBe('live');
    // The Live view's own deep-link effect centres the map, which asks for the Live tab again.
    act(() => ui!.focusOn(41.97, -87.9));
    // The query is the link's; the hash is written as the live site writes it.
    expect(address()).toBe('/?hub=ORD&utm_source=hubpage#live');
    expect(readLiveHubDeepLink(['ORD'])).toBe('ORD');
  });

  it('tapping the tab already showing (the phone tab bar does) leaves the address unchanged', () => {
    mountAt('/?tab=schedule&hub=ewr');
    expect(address()).toBe('/?tab=schedule&hub=ewr#schedule');
    act(() => ui!.setTab('schedule'));
    expect(address()).toBe('/?tab=schedule&hub=ewr#schedule');
  });

  it('picking another tab after that still drops the link extras', () => {
    mountAt('/?tab=schedule&hub=ewr');
    act(() => ui!.setTab('schedule'));
    act(() => ui!.setTab('weather'));
    expect(address()).toBe('/#weather');
  });
});

describe('while the dashboard lands, the address stays as the link wrote it', () => {
  it('/?tab=schedule&hub=ewr still names the board it opened', () => {
    mountAt('/?tab=schedule&hub=ewr');
    expect(spies.setScheduleHub).toHaveBeenCalledWith('EWR');
    expect(address()).toBe('/?tab=schedule&hub=ewr#schedule');
  });

  it('/?tab=live&hub=ORD keeps ?hub= for the Live view, which reads it after the handler runs', () => {
    mountAt('/?tab=live&hub=ORD');
    expect(readLiveHubDeepLink(['ORD'])).toBe('ORD');
  });

  it('/?hub=ORD: the arrival copy holds the hub while the visitor stays, and asking for Live again keeps it', () => {
    mountAt('/?hub=ORD&utm_source=hubpage');
    expect(ui!.arrivalSearch).toBe('?hub=ORD&utm_source=hubpage');
    act(() => ui!.focusOn(41.97, -87.9));
    expect(readLiveHubDeepLink(['ORD'], ui!.arrivalSearch)).toBe('ORD');
  });

  it('/?hub=ORD: the visitor’s first change of tab uses the link up, in the address and in the arrival copy', () => {
    mountAt('/?hub=ORD&utm_source=hubpage');
    act(() => ui!.setTab('schedule'));
    expect(address()).toBe('/?utm_source=hubpage#schedule');
    // A Live view that first mounts after this reads no hub.
    expect(ui!.arrivalSearch).toBe('');
    expect(readLiveHubDeepLink(['ORD'], ui!.arrivalSearch)).toBeNull();
  });
});

describe('the flight link stays through a tab change', () => {
  it('/?flight=: picked away from before the feed answers, the flight still opens', () => {
    const { feedAnswers } = mountAt('/?flight=UA123');
    act(() => ui!.setTab('schedule'));
    expect(address()).toBe('/?flight=UA123#schedule');
    feedAnswers(FEED);
    expect(spies.select).toHaveBeenCalledWith({ kind: 'flight', flight: FEED[0] });
  });

  it('/?q=: the same', () => {
    const { feedAnswers } = mountAt('/?tab=weather&q=UA123');
    act(() => ui!.setTab('live'));
    expect(address()).toBe('/?q=UA123#live');
    feedAnswers(FEED);
    expect(spies.select).toHaveBeenCalledWith({ kind: 'flight', flight: FEED[0] });
  });

  it('?flight= written by the open flight sheet stays its shareable address through a tab change', () => {
    mountAt('/', FEED);
    // The sheet writes its flight into the address while it is open (FlightSheet.tsx).
    window.history.replaceState(null, '', '/?flight=UA123#live');
    act(() => ui!.setTab('schedule'));
    expect(address()).toBe('/?flight=UA123#schedule');
  });
});

describe('a link extra stays until the visitor closes what it opened', () => {
  // The dialogs take their own parameter out when the visitor closes them (WaitlistDialog.tsx,
  // Fr24LookupDialog.tsx, FlightSheet.tsx); until then, or when one never opened (its file failed
  // to load, and the reload in ErrorBoundary.tsx ran), a reload tries the link again.
  it('?waitlist=1 opens the dialog and stays in the address', () => {
    mountAt('/?waitlist=1&utm_source=post');
    expect(spies.setWaitlistOpen).toHaveBeenCalledWith(true);
    expect(address()).toBe('/?waitlist=1&utm_source=post');
  });

  it('a flight link the feed cannot show opens the lookup and stays in the address', () => {
    const { feedAnswers } = mountAt('/?q=UA999&utm_source=post#schedule');
    feedAnswers(FEED);
    expect(spies.select).not.toHaveBeenCalled();
    expect(spies.openFr24).toHaveBeenCalledWith('UA999');
    expect(address()).toBe('/?q=UA999&utm_source=post#schedule');
  });

  it('a flight link the feed can show is left to the flight sheet, which owns ?flight= while open', () => {
    const { feedAnswers } = mountAt('/?flight=UA123');
    feedAnswers(FEED);
    expect(spies.select).toHaveBeenCalledTimes(1);
    expect(address()).toBe('/?flight=UA123');
  });
});
