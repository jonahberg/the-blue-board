// @vitest-environment jsdom
/**
 * The committed Starlink roster, served when both live sources fail, is shown as what it is.
 *
 * When the tracker and the stored snapshot both fail, `/api/starlink-data` answers with the roster
 * file committed in the repository (`servedFrom: 'static'`, an empty `syncedAt`). The page used to
 * take that as a live answer (`degraded: false`) and print no age, so an older saved roster read as
 * current. It is the same file the page's own fallback loads when the endpoint fails outright, so it
 * now counts as degraded too (`starlinkRosterDegraded`), and the tab's existing degraded line says it
 * is an older saved roster that may be out of date. No date is printed: the file carries none.
 * Client only; the server function is unchanged.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FeedValue } from '../src/app/state/feed';
import type { PrefsValue } from '../src/app/state/prefs';
import type { UiValue } from '../src/app/state/ui';
import { starlinkRosterDegraded } from '../src/lib/starlink-roster.js';

const ctl = vi.hoisted(() => ({
  roster: null as unknown,
  rosterFails: false,
  flightsRequested: 0,
}));

const AIRCRAFT = [
  { tail: 'N12345', fleet: 'Mainline', type: '737-800', operator: 'United Airlines', dateFound: '', wifi: 'Starlink' },
  { tail: 'N801SK', fleet: 'Express', type: 'E175', operator: 'SkyWest', dateFound: '', wifi: 'Starlink' },
];

vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchFleetDb: async () => [],
  fetchFleetSummary: async () => null,
  fetchExpressFleet: async () => [],
  fetchStarlinkRoster: async () => {
    if (ctl.rosterFails) throw new Error('down');
    return ctl.roster;
  },
  fetchStarlinkFallback: async () => AIRCRAFT,
  fetchStarlinkFlights: async () => {
    ctl.flightsRequested += 1;
    return { flightsByTail: {} };
  },
  fetchStarlinkMismatches: async () => ({ disputed: [], summary: null }),
}));
vi.mock('../src/app/state/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/feed')>()),
  useFeed: () => ({ flights: [], lastGoodTs: null, freshness: 'live' }) as unknown as FeedValue,
}));
vi.mock('../src/app/state/prefs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/prefs')>()),
  usePrefs: () => ({ homeAirport: '' }) as unknown as PrefsValue,
}));
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
vi.mock('../src/app/state/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/ui')>()),
  useUi: () =>
    ({
      tab: 'starlink',
      setTab: () => {},
      select: () => {},
      focusOn: () => {},
      openAircraft: () => {},
      setStarlinkFilter: () => {},
    }) as unknown as UiValue,
}));

const { FleetProvider, useFleet } = await import('../src/app/state/fleet');
const { default: StarlinkView } = await import('../src/app/views/StarlinkView');
const { BOARD_DEGRADED_NOTE, BOARD_UNAVAILABLE_NOTE } = await import('../src/app/views/starlink/DeparturesBoard');

let degraded: boolean | null = null;
function Probe() {
  const { starlink, loading } = useFleet();
  degraded = loading ? null : starlink.degraded;
  return null;
}

function served(servedFrom: string, syncedAt = '') {
  return { aircraft: AIRCRAFT, totalCount: AIRCRAFT.length, fleetStats: null, lastUpdated: '', syncedAt, servedFrom };
}

async function mount() {
  render(
    <FleetProvider>
      <Probe />
      <StarlinkView />
    </FleetProvider>,
  );
  await waitFor(() => expect(degraded).not.toBeNull());
}

const note = () => document.getElementById('sl-board-note')?.textContent ?? '';

beforeEach(() => {
  degraded = null;
  ctl.roster = null;
  ctl.rosterFails = false;
  ctl.flightsRequested = 0;
});
afterEach(cleanup);

describe('starlinkRosterDegraded', () => {
  it('only the committed file counts as degraded', () => {
    expect(starlinkRosterDegraded('static')).toBe(true);
    for (const tier of ['upstream', 'memory', 'supabase', 'memory-stale', 'supabase-stale', '', null, undefined]) {
      expect(starlinkRosterDegraded(tier)).toBe(false);
    }
  });
});

describe('the Starlink tab on the committed roster', () => {
  it("the endpoint's static tier is degraded, and the tab says it is an older saved roster", async () => {
    ctl.roster = served('static');
    await mount();
    expect(degraded).toBe(true);
    await waitFor(() => expect(note()).toBe(BOARD_DEGRADED_NOTE));
    expect(note()).toMatch(/older saved roster/);
    expect(note()).toMatch(/may be out of date/);
    // No date the data does not carry.
    expect(note()).not.toMatch(/\d/);
    // The hero still counts the roster it has (plus the verified tails the overrides add).
    expect(Number(document.getElementById('sl-hero-count')?.textContent)).toBeGreaterThanOrEqual(2);
    // The source line claims no freshness for it, as before.
    expect(screen.getByText(/Starlink data via/).textContent).not.toMatch(/synced|live/);
  });

  it("the page's own fallback (the same file, the endpoint down) reads the same", async () => {
    ctl.rosterFails = true;
    await mount();
    expect(degraded).toBe(true);
    await waitFor(() => expect(note()).toBe(BOARD_DEGRADED_NOTE));
  });

  it('a stale but live tier is not degraded, as before', async () => {
    ctl.roster = served('supabase-stale', '2026-12-11T20:00:00Z');
    await mount();
    expect(degraded).toBe(false);
    await waitFor(() => expect(ctl.flightsRequested).toBe(1));
    // No schedules came back, so the board is unavailable, in its existing words.
    await waitFor(() => expect(note()).toBe(BOARD_UNAVAILABLE_NOTE));
  });
});
