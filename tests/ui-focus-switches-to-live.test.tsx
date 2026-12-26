// @vitest-environment jsdom
/**
 * Asking the map to centre on something means showing the map. The legacy dashboard's
 * focusFlight() always switched to Live and then centred; after the v1.8.0 rebuild the flight
 * sheet's "Centre map" and the ⌘K "Airborne now" result left the viewer on whatever tab they
 * were on, looking at nothing. `focusOn` owns the tab switch so no caller can forget it.
 *
 * Scope: this pins the UI-state half only (tab + focus point). That the map then actually moves
 * once the Live panel is visible is tests/live-map-hidden-focus.test.tsx; whether the map is
 * visible on a phone (the flight sheet is full-width below `sm`) is layout jsdom cannot see.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { UiProvider, useUi } from '../src/app/state/ui';
import type { UiValue } from '../src/app/state/ui';

let ui: UiValue | null = null;
function Probe() {
  ui = useUi();
  return null;
}

afterEach(() => {
  cleanup();
  ui = null;
  window.history.replaceState(null, '', '/');
});

// Before useDeepLinks runs, the first tab is already in the visited set.
// A spurious Live render would keep the map mounted for the entire session.
describe('the first dashboard panel', () => {
  it.each([
    ['/?tab=myflight&section=connection#connect-UA929', 'myflight'],
    ['/?tab=schedule&hub=DEN#live', 'schedule'],
    ['/?tab=irops', 'weather'],
    ['/?tab=analytics', 'stats'],
    ['/?tab=fleet&view=starlink', 'starlink'],
    ['/?watch=UA929&tab=fleet&view=starlink#live', 'myflight'],
    ['/?watch=bad&tab=weather', 'weather'],
    ['/#live?tab=sources', 'sources'],
    ['/?tab=unknown#fleet', 'fleet'],
    ['/?hub=ORD', 'live'],
  ])('opens %s on %s immediately', (url, tab) => {
    window.history.replaceState(null, '', url);
    render(<UiProvider><Probe /></UiProvider>);
    expect(ui!.tab).toBe(tab);
  });
});

describe('focusOn', () => {
  it('switches to the Live tab and records the focus point', () => {
    render(
      <UiProvider>
        <Probe />
      </UiProvider>,
    );
    act(() => ui!.setTab('schedule'));
    expect(ui!.tab).toBe('schedule');

    act(() => ui!.focusOn(41.9786, -87.9048));
    expect(ui!.tab).toBe('live');
    expect(window.location.hash).toBe('#live');
    expect(ui!.focus).toMatchObject({ lat: 41.9786, lon: -87.9048 });
  });
});
