// @vitest-environment jsdom
/**
 * A full (or blocked) browser storage must not take the dashboard down when the home hub changes.
 *
 * `writeHomeAirport` (src/lib/home-airport.js) lets a storage error through on purpose; the
 * preferences store hands it the dashboard's wrapped storage helpers instead, so a failed write is
 * silent like every other preference write. Before, the header's "Home hub" button threw inside a
 * React state updater (the whole dashboard fell to its error screen), and "Done" in "What is this
 * dashboard?" threw before it could close the dialog.
 */

import { Component } from 'react';
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Onboarding from '../src/app/features/Onboarding';
import { PrefsProvider, usePrefs } from '../src/app/state/prefs';
import { UiProvider, useUi } from '../src/app/state/ui';
import type { UiValue } from '../src/app/state/ui';

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? <p>crashed: {this.state.error.name}</p> : this.props.children;
  }
}

function HomeButton() {
  const { homeAirport, cycleHomeAirport } = usePrefs();
  return (
    <button type="button" onClick={cycleHomeAirport}>
      Home hub {homeAirport || 'none'}
    </button>
  );
}

let ui: UiValue | null = null;
function UiProbe() {
  ui = useUi();
  return null;
}

/** Storage that reads but refuses every write, as a full one does. */
function fillStorage() {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('bb_home_airport', 'ORD');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  ui = null;
});

describe('home hub with browser storage full', () => {
  it('the Home hub button moves to the next hub and the dashboard stays up', async () => {
    fillStorage();
    render(
      <Boundary>
        <PrefsProvider>
          <HomeButton />
        </PrefsProvider>
      </Boundary>,
    );
    expect(screen.getByRole('button').textContent).toBe('Home hub ORD');

    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });

    expect(screen.queryByText(/crashed/)).toBeNull();
    expect(screen.getByRole('button').textContent).toBe('Home hub DEN');
  });

  it('"Done" in "What is this dashboard?" still closes the dialog', async () => {
    fillStorage();
    render(
      <UiProvider>
        <PrefsProvider>
          <UiProbe />
          <Onboarding />
        </PrefsProvider>
      </UiProvider>,
    );
    await act(async () => ui!.setOnboardingOpen(true));
    expect(screen.queryByRole('dialog')).not.toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ui!.onboardingOpen).toBe(false);
  });

  it('clearing the hub still removes the stored key', async () => {
    fillStorage();
    let prefs: ReturnType<typeof usePrefs> | null = null;
    function Probe() {
      prefs = usePrefs();
      return null;
    }
    render(
      <PrefsProvider>
        <Probe />
      </PrefsProvider>,
    );
    await act(async () => prefs!.setHomeAirport(''));
    expect(prefs!.homeAirport).toBe('');
    expect(localStorage.getItem('bb_home_airport')).toBeNull();
  });
});
