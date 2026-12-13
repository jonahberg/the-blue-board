// @vitest-environment jsdom
/**
 * The Starlink tab on the older saved roster: a note, and nothing switched off.
 *
 * `/api/starlink-data` answers with the roster file committed in the repository
 * (`servedFrom: 'static'`) when the tracker and the stored snapshot both fail, and the page loads
 * that same file itself when the endpoint cannot be read at all. Either way the roster on screen is
 * an older saved copy, and the tab now says so once, under the "Starlink Roster" heading.
 *
 * That fact is only a label. `degraded` keeps its meaning (the page's own fallback load), so a
 * `static` roster answer asks for the schedules, shows the board, and keeps the map's Starlink
 * toggle and the hero's map shortcut, request for request as before: the edge caches a `static`
 * roster answer for five minutes and the schedules separately for up to an hour, so a short outage
 * often looks like an old roster beside working schedules.
 *
 * Each sequence runs the real FleetProvider and StarlinkView with the API stubbed, and checks the
 * requests made as well as what is shown. The map toggle is read as LiveView reads it
 * (`starlink.tails.size > 0 && !starlink.degraded`).
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FeedValue } from '../src/app/state/feed';
import type { PrefsValue } from '../src/app/state/prefs';
import type { UiValue } from '../src/app/state/ui';

const SAVED_NOTE = 'Showing an older saved copy of the Starlink roster, which may be out of date.';
const MAIN_BOARD_NOTE =
  'Live departures board unavailable — Starlink schedule feed is offline (showing the fleet roster only).';

const NOW_MS = Date.now();

const ctl = vi.hoisted(() => ({
  calls: [] as string[],
  roster: null as unknown,
  rosterFails: false,
  flights: null as unknown,
  flightsFail: false,
  tab: 'starlink',
  mountView: true,
}));

const AIRCRAFT = [
  { tail: 'N12345', fleet: 'Mainline', type: '737-800', operator: 'United Airlines', dateFound: '', wifi: 'Starlink' },
  { tail: 'N801SK', fleet: 'Express', type: 'E175', operator: 'SkyWest', dateFound: '', wifi: 'Starlink' },
];

vi.mock('../src/app/data/api', async (importOriginal) => {
  const record = <T,>(name: string, fn: () => Promise<T>) => async () => {
    ctl.calls.push(name);
    return fn();
  };
  return {
    ...(await importOriginal<typeof import('../src/app/data/api')>()),
    fetchFleetDb: record('fleetDb', async () => []),
    fetchFleetSummary: record('fleetSummary', async () => null),
    fetchExpressFleet: record('expressFleet', async () => []),
    fetchStarlinkRoster: record('roster', async () => {
      if (ctl.rosterFails) throw new Error('down');
      return ctl.roster;
    }),
    fetchStarlinkFallback: record('fallback', async () => AIRCRAFT),
    fetchStarlinkFlights: record('flights', async () => {
      if (ctl.flightsFail) throw new Error('down');
      return ctl.flights;
    }),
    fetchStarlinkMismatches: record('mismatches', async () => ({ disputed: [], summary: null })),
  };
});

/** One Starlink 737 in the air, so the hero's airborne chip (the map shortcut) can show. */
const AIRBORNE = {
  fr24id: 'f1', icao24: 'a1', lat: 40, lon: -100, hdg: 90, alt: 10000, spd: 230, vr: 0,
  squawk: null, acType: 'B738', reg: 'N12345', origin: 'ORD', dest: 'SFO', flightIATA: 'UA1234',
  callsign: 'UAL1234', onGround: false, airline: 'UAL',
};
vi.mock('../src/app/state/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/state/feed')>()),
  useFeed: () => ({ flights: [AIRBORNE], lastGoodTs: NOW_MS, freshness: 'live' }) as unknown as FeedValue,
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
      tab: ctl.tab,
      setTab: () => {},
      select: () => {},
      focusOn: () => {},
      openAircraft: () => {},
      setStarlinkFilter: () => {},
    }) as unknown as UiValue,
}));

const { FleetProvider, useFleet } = await import('../src/app/state/fleet');
const { default: StarlinkView } = await import('../src/app/views/StarlinkView');

let probe: { loading: boolean; degraded: boolean; tails: number } | null = null;
function Probe() {
  const { starlink, loading } = useFleet();
  probe = { loading, degraded: starlink.degraded, tails: starlink.tails.size };
  return null;
}

function Harness() {
  return (
    <FleetProvider>
      <Probe />
      {ctl.mountView ? <StarlinkView /> : null}
    </FleetProvider>
  );
}

/** Let every stubbed answer land (they resolve at once) and the effects they trigger run. */
async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const roster = (servedFrom: string) => ({
  aircraft: AIRCRAFT,
  totalCount: AIRCRAFT.length,
  fleetStats: null,
  lastUpdated: '',
  syncedAt: servedFrom === 'static' ? '' : new Date(NOW_MS - 2 * 3600_000).toISOString(),
  servedFrom,
});
const schedules = (servedFrom: string) => ({
  flightsByTail:
    servedFrom === 'static'
      ? {}
      : { N12345: [{ flight_number: 'UAL1234', origin: 'ORD', destination: 'SFO', departure_ts: NOW_MS / 1000 + 3 * 3600 }] },
  lastUpdated: '',
  syncedAt: servedFrom === 'static' ? '' : new Date(NOW_MS - 2 * 3600_000).toISOString(),
  servedFrom,
});

type Seen = {
  requests: Record<string, number>;
  degraded: boolean;
  mapToggle: boolean;
  shortcut: 'button' | 'text' | 'none';
  board: boolean;
  boardNote: string | null;
  savedNote: string | null;
};

function seen(): Seen {
  const requests: Record<string, number> = {};
  for (const name of ctl.calls) requests[name] = (requests[name] ?? 0) + 1;
  const chips = document.getElementById('sl-hero-chips');
  const shortcut = document.querySelector('[data-action="view-starlink-on-map"]')
    ? 'button'
    : /airborne/i.test(chips?.textContent ?? '')
      ? 'text'
      : 'none';
  const result: Seen = {
    requests,
    degraded: Boolean(probe?.degraded),
    mapToggle: Boolean(probe && probe.tails > 0 && !probe.degraded),
    shortcut,
    board: Boolean(document.getElementById('sl-board')),
    boardNote: document.getElementById('sl-board-note')?.textContent ?? null,
    savedNote: document.getElementById('sl-roster-saved')?.textContent ?? null,
  };
  // Printed so the same sequences can be run against another build of the tab and compared.
  console.log(`SEEN ${expect.getState().currentTestName} ${JSON.stringify(result)}`);
  return result;
}

/** Boot with the tab closed, then open it (the usual visit), or land on `/#starlink` with it open. */
async function run(how: 'after-boot' | 'landing'): Promise<Seen> {
  ctl.mountView = how === 'landing';
  const view = render(<Harness />);
  await settle();
  expect(probe?.loading).toBe(false);
  if (how === 'after-boot') {
    ctl.mountView = true;
    view.rerender(<Harness />);
    await settle();
  }
  return seen();
}

const BOOT = { fleetDb: 1, fleetSummary: 1, expressFleet: 1, roster: 1 };

beforeEach(() => {
  probe = null;
  ctl.calls = [];
  ctl.roster = null;
  ctl.rosterFails = false;
  ctl.flights = null;
  ctl.flightsFail = false;
  ctl.tab = 'starlink';
  vi.stubGlobal('fetch', () => {
    throw new Error('no network in this test');
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the Starlink tab on the older saved roster', () => {
  it('(a) roster static, schedules answer, tab opened after boot: as before, plus the note', async () => {
    ctl.roster = roster('static');
    ctl.flights = schedules('supabase');
    const s = await run('after-boot');
    expect(s.requests).toEqual({ ...BOOT, mismatches: 1, flights: 1 });
    expect(s).toMatchObject({ degraded: false, mapToggle: true, shortcut: 'button', board: true, boardNote: null });
    expect(s.savedNote).toBe(SAVED_NOTE);
  });

  it('(b) the same, landing on /#starlink: as before, plus the note', async () => {
    ctl.roster = roster('static');
    ctl.flights = schedules('supabase');
    const s = await run('landing');
    expect(s.requests).toEqual({ ...BOOT, mismatches: 1, flights: 1 });
    expect(s).toMatchObject({ degraded: false, mapToggle: true, shortcut: 'button', board: true, boardNote: null });
    expect(s.savedNote).toBe(SAVED_NOTE);
  });

  it('(c1) roster static, schedules static (none): the board note as before, plus the note', async () => {
    ctl.roster = roster('static');
    ctl.flights = schedules('static');
    const s = await run('after-boot');
    expect(s.requests).toEqual({ ...BOOT, mismatches: 1, flights: 1 });
    expect(s).toMatchObject({ degraded: false, mapToggle: true, shortcut: 'button', board: false, boardNote: MAIN_BOARD_NOTE });
    expect(s.savedNote).toBe(SAVED_NOTE);
  });

  it('(c2) roster static, schedules fail: the board note as before, plus the note', async () => {
    ctl.roster = roster('static');
    ctl.flightsFail = true;
    const s = await run('after-boot');
    expect(s.requests).toEqual({ ...BOOT, mismatches: 1, flights: 1 });
    expect(s).toMatchObject({ degraded: false, mapToggle: true, shortcut: 'button', board: false, boardNote: MAIN_BOARD_NOTE });
    expect(s.savedNote).toBe(SAVED_NOTE);
  });

  it("(d) endpoint unreachable, the page's own fallback loaded: degraded as before, plus the note", async () => {
    ctl.rosterFails = true;
    const s = await run('after-boot');
    expect(s.requests).toEqual({ ...BOOT, fallback: 1, mismatches: 1 });
    expect(s).toMatchObject({ degraded: true, mapToggle: false, shortcut: 'text', board: false, boardNote: MAIN_BOARD_NOTE });
    expect(s.savedNote).toBe(SAVED_NOTE);
  });

  for (const tier of ['memory', 'supabase', 'cron', 'upstream', 'memory-stale', 'supabase-stale']) {
    it(`(e) roster from '${tier}': no note, as before`, async () => {
      ctl.roster = roster(tier);
      ctl.flights = schedules(tier);
      const s = await run('after-boot');
      expect(s.requests).toEqual({ ...BOOT, mismatches: 1, flights: 1 });
      expect(s).toMatchObject({ degraded: false, mapToggle: true, shortcut: 'button', board: true, boardNote: null });
      expect(s.savedNote).toBeNull();
    });
  }
});
