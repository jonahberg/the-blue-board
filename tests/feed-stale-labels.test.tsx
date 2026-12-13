// @vitest-environment jsdom
/**
 * The Fleet and Starlink tabs say STALE when the header does.
 *
 * The header's feed chip turns from "● LIVE" to "▲ STALE" once the newest flight data is over
 * three minutes old. Before this, the Fleet tab's "Live Fleet Status" kept a pulsing green LIVE
 * badge whenever it had a time, the Starlink hero kept "N AIRBORNE NOW", and the departures board
 * and the source line kept "airborne live". Now, while the header reads STALE, they say so in its
 * words and style (▲, STALE, the warn colour) with the newest data's time ("as of"), and drop the
 * live dot. While the feed is live nothing changes. The time is the data's, never the clock's, so
 * the words change only when the feed does (`feedStaleness`).
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FeedValue } from '../src/app/state/feed';
import type { FleetValue, StarlinkState } from '../src/app/state/fleet';
import type { PrefsValue } from '../src/app/state/prefs';
import type { UiValue } from '../src/app/state/ui';
import { feedStaleness } from '../src/lib/feed-stale.js';
import { starlinkScheduleFreshness, starlinkSourceFreshness } from '../src/lib/starlink-roster.js';

const NOW_MS = Date.UTC(2026, 11, 12, 20, 0, 0);
/** The newest data: 19:51:07Z, nine minutes old, which the header calls STALE. */
const LAST_GOOD = Date.UTC(2026, 11, 12, 19, 51, 7);
const iso = (hoursAgo: number) => new Date(NOW_MS - hoursAgo * 3600_000).toISOString();

const ctl = vi.hoisted(() => ({
  feed: { flights: [] as unknown[], lastGoodTs: null as number | null, freshness: 'live' as 'live' | 'stale' },
  fleet: null as unknown,
}));

vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchStarlinkMismatches: () => Promise.resolve({ disputed: [], summary: null }),
}));
vi.mock('../src/app/state/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/feed')>()),
  useFeed: () => ctl.feed as unknown as FeedValue,
}));
vi.mock('../src/app/state/fleet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/fleet')>()),
  useFleet: () => ctl.fleet as FleetValue,
}));
vi.mock('../src/app/state/prefs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/prefs')>()),
  usePrefs: () => ({ homeAirport: '' }) as unknown as PrefsValue,
}));
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
vi.mock('../src/app/state/ui', async (importOriginal) => {
  const { fleetDeepLinksFrom } = await import('../src/lib/fleet-address.js');
  return {
    ...(await importOriginal<typeof import('../src/app/state/ui')>()),
    useUi: () =>
      ({
        tab: 'starlink',
        setTab: () => {},
        select: () => {},
        focusOn: () => {},
        openAircraft: () => {},
        setStarlinkFilter: () => {},
        fleetLink: null,
        coldFleetLink: fleetDeepLinksFrom(new URLSearchParams('')),
      }) as unknown as UiValue,
  };
});

const { default: FleetView } = await import('../src/app/views/FleetView');
const { default: StarlinkView } = await import('../src/app/views/StarlinkView');

/** One Starlink 737 in the air, and one in the fleet database. */
const AIRBORNE = {
  fr24id: 'f1', icao24: 'a1', lat: 40, lon: -100, hdg: 90, alt: 10000, spd: 230, vr: 0,
  squawk: null, acType: 'B738', reg: 'N12345', origin: 'ORD', dest: 'SFO', flightIATA: 'UA1234',
  callsign: 'UAL1234', onGround: false, airline: 'UAL',
};
const FLEET_DB = [{ r: 'N12345', t: '737-800', w: 'Starlink', s: '', d: '2010' }];

function starlinkState(): StarlinkState {
  return {
    tails: new Set(['N12345']),
    flightsByTail: {
      N12345: [{ flight_number: 'UAL1234', origin: 'ORD', destination: 'SFO', departure_ts: NOW_MS / 1000 + 3 * 3600 }],
    },
    flightsStatus: 'ready',
    stats: null,
    aircraft: [{ tail: 'N12345', fleet: 'Mainline', type: '737-800', operator: 'United Airlines', dateFound: '2026-10-01' }],
    lastUpdated: null,
    syncedAt: iso(2),
    servedFrom: 'supabase',
    flightsSyncedAt: iso(2),
    flightsServedFrom: 'supabase',
    degraded: false,
  } as unknown as StarlinkState;
}

function fleetValue(): FleetValue {
  return {
    fleetDb: FLEET_DB,
    fleetByReg: Object.fromEntries(FLEET_DB.map((a) => [a.r, a])),
    starlink: starlinkState(),
    fleetSummary: null,
    special: new Map(),
    loading: false,
    loadFailed: false,
    retry: () => {},
    loadStarlinkFlights: () => {},
    expressDb: [],
    expressByReg: {},
    expressStatus: 'ready',
  } as unknown as FleetValue;
}

function feed(freshness: 'live' | 'stale') {
  ctl.feed = { flights: [AIRBORNE], lastGoodTs: LAST_GOOD, freshness };
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW_MS);
  ctl.fleet = fleetValue();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('feedStaleness: the header chip rule, with the data time', () => {
  it('a live feed is not stale and carries no time', () => {
    expect(feedStaleness({ flightCount: 3, freshness: 'live', lastGoodTs: LAST_GOOD })).toEqual({ stale: false, asOf: null, none: false });
  });

  it('a stale feed with flights on screen is stale, as of the newest data (HH:MMZ, UTC)', () => {
    expect(feedStaleness({ flightCount: 3, freshness: 'stale', lastGoodTs: LAST_GOOD })).toEqual({ stale: true, asOf: '19:51Z', none: false });
  });

  it('with no flights there is no airborne data (the header reads LOADING or NO DATA): neither live nor stale', () => {
    expect(feedStaleness({ flightCount: 0, freshness: 'stale', lastGoodTs: null })).toEqual({ stale: false, asOf: null, none: true });
    expect(feedStaleness({ flightCount: 0, freshness: 'live', lastGoodTs: LAST_GOOD })).toEqual({ stale: false, asOf: null, none: true });
  });
});

describe('starlinkScheduleFreshness: "airborne live" only while the feed is live', () => {
  const base = { syncedAt: iso(2), servedFrom: 'supabase', nowMs: NOW_MS };

  it('unchanged while live', () => {
    expect(starlinkScheduleFreshness(base)).toBe('schedule synced 2h ago · airborne live');
    expect(starlinkScheduleFreshness({ ...base, airborne: { stale: false, asOf: null } })).toBe(
      'schedule synced 2h ago · airborne live',
    );
  });

  it('a stale feed: the airborne marks are dated with the newest data, no longer "live"', () => {
    const airborne = { stale: true, asOf: '19:51Z' };
    expect(starlinkScheduleFreshness({ ...base, airborne })).toBe('schedule synced 2h ago · airborne as of 19:51Z');
    expect(starlinkSourceFreshness({ ...base, airborne })).toBe('schedule synced 2h ago · airborne as of 19:51Z');
  });

  it('a stale feed with no time to give drops the airborne part rather than say "live"', () => {
    expect(starlinkScheduleFreshness({ ...base, airborne: { stale: true, asOf: null } })).toBe('schedule synced 2h ago');
  });

  it('a feed that has never answered: only the schedule part, no "airborne live"', () => {
    const none = { stale: false, asOf: null, none: true };
    expect(starlinkScheduleFreshness({ ...base, airborne: none })).toBe('schedule synced 2h ago');
    expect(starlinkSourceFreshness({ ...base, airborne: none })).toBe('schedule synced 2h ago');
  });

  it('an offline tracker says nothing about airborne marks either way, as before', () => {
    const offline = { syncedAt: iso(22), servedFrom: 'supabase-stale', nowMs: NOW_MS, airborne: { stale: true, asOf: '19:51Z' } };
    expect(starlinkScheduleFreshness(offline)).toBe('tracker offline, schedule from 22h ago');
  });
});

describe('Fleet tab: "Live Fleet Status"', () => {
  const pulse = () => document.querySelector('[data-fleet-pulse]') as HTMLElement;

  it('live: the pulsing LIVE badge and "Updated HH:MM:SSZ", as before', () => {
    feed('live');
    render(<FleetView />);
    const badge = pulse().querySelector('[data-slot="badge"]') as HTMLElement;
    expect(badge.textContent).toBe('LIVE');
    expect(badge.querySelector('.animate-pulse')).not.toBeNull();
    expect(pulse().textContent).toContain('Updated 19:51:07Z');
  });

  it('stale: ▲ STALE in the header chip style, "as of HH:MM:SSZ", and no live dot', () => {
    feed('stale');
    render(<FleetView />);
    const badge = pulse().querySelector('[data-slot="badge"]') as HTMLElement;
    expect(badge.textContent).toBe('▲STALE');
    expect(badge.querySelector('[aria-hidden="true"]')?.textContent).toBe('▲');
    expect(badge.className).toMatch(/text-bb-warn/);
    expect(badge.className).toMatch(/border-bb-warn\/30/);
    expect(pulse().querySelector('.animate-pulse')).toBeNull();
    expect(pulse().querySelector('.bg-bb-ok')).toBeNull();
    expect(pulse().textContent).not.toMatch(/LIVE|Updated/);
    expect(pulse().textContent).toContain('as of 19:51:07Z');
  });
});

describe('Starlink tab', () => {
  const subtitle = () => document.getElementById('sl-board-updated')?.textContent ?? '';
  const sourceLine = () => document.getElementById('sl-source')?.textContent?.replace(/\s+/g, ' ') ?? '';

  it('live: "1 Airborne now" with its dot, and "airborne live" on the board and the source line, as before', () => {
    feed('live');
    render(<StarlinkView />);
    const chip = screen.getByRole('button', { name: 'Show 1 Airborne now Starlink aircraft on the live map' });
    expect(chip.querySelector('.bg-bb-ok')).not.toBeNull();
    expect(chip.className).not.toMatch(/bb-warn/);
    expect(subtitle()).toBe('schedule synced 2h ago · airborne live');
    expect(sourceLine()).toContain('· schedule synced 2h ago · airborne live ·');
  });

  it('stale: the chip says STALE in the warn style with no live dot; the board and the source line say "as of"', () => {
    feed('stale');
    render(<StarlinkView />);
    const chip = document.querySelector('[data-action="view-starlink-on-map"]') as HTMLElement;
    expect(chip.textContent).not.toMatch(/now/i);
    expect(chip.textContent).toMatch(/Airborne/);
    expect(chip.textContent).toMatch(/stale/i);
    expect(chip.querySelector('.bg-bb-ok')).toBeNull();
    expect(chip.querySelector('[aria-hidden="true"]')?.textContent).toBe('▲');
    expect(chip.className).toMatch(/text-bb-warn/);
    expect(chip.className).toMatch(/border-bb-warn\/30/);
    // Its name still holds its visible words, then the time and where it goes.
    expect(
      screen.getByRole('button', { name: /^Show 1 Airborne, stale as of 19:51Z, Starlink aircraft on the live map$/ }),
    ).toBe(chip);
    expect(subtitle()).toBe('schedule synced 2h ago · airborne as of 19:51Z');
    expect(sourceLine()).toContain('· schedule synced 2h ago · airborne as of 19:51Z ·');
    expect(document.body.textContent).not.toMatch(/airborne live|Airborne now/i);
  });

  it('never answered (the header reads LOADING or NO DATA): the board and the source line drop "airborne live"', () => {
    ctl.feed = { flights: [], lastGoodTs: null, freshness: 'stale' };
    render(<StarlinkView />);
    expect(subtitle()).toBe('schedule synced 2h ago');
    expect(sourceLine()).toContain('· schedule synced 2h ago · 1 aircraft');
    expect(document.body.textContent).not.toMatch(/airborne live/i);
  });
});

describe('Fleet tab: the Special cards\' AIRBORNE badge', () => {
  /** N12345 is a named special aircraft, and it is the one in the air. */
  async function specialBadge(): Promise<HTMLElement> {
    ctl.fleet = { ...fleetValue(), special: new Map([['N12345', { name: 'Test Name', type: 'named' }]]) };
    render(<FleetView />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Special/ }), { button: 0 });
    return (await screen.findByText('AIRBORNE')) as HTMLElement;
  }

  it('live: pulses, as before', async () => {
    feed('live');
    const badge = await specialBadge();
    expect(badge.querySelector('.animate-pulse')).not.toBeNull();
  });

  it('stale: keeps its words and its dot, and stops pulsing', async () => {
    feed('stale');
    const badge = await specialBadge();
    expect(badge.textContent).toBe('AIRBORNE');
    expect(badge.querySelector('.bg-bb-ok')).not.toBeNull();
    expect(badge.querySelector('.animate-pulse')).toBeNull();
  });
});
