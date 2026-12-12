// @vitest-environment jsdom
/**
 * A component that throws — in render or in an effect — must be contained by the boundary
 * instead of unmounting the whole dashboard island (the v1.8.0 black-page crash).
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Suspense, lazy, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorBoundary } from '../src/app/shell/ErrorBoundary';
import { CHUNK_RELOAD_KEY } from '../src/lib/chunk-reload.js';

function ThrowsInEffect() {
  useEffect(() => {
    throw new Error('Invalid LatLng object: (NaN, NaN)');
  }, []);
  return <p>map</p>;
}

let broken = true;
function Flaky() {
  if (broken) throw new Error('boom');
  return <p>recovered</p>;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  broken = true;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('contains an error thrown inside an effect and keeps siblings mounted', () => {
    render(
      <div>
        <p>header stays</p>
        <ErrorBoundary scope="This tab">
          <ThrowsInEffect />
        </ErrorBoundary>
      </div>,
    );
    expect(screen.getByText('header stays')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('This tab hit an error');
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeTruthy();
  });

  it('"Try again" re-renders the children', () => {
    render(
      <ErrorBoundary scope="This tab">
        <Flaky />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain('This tab hit an error');
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('recovered')).toBeTruthy();
  });
});

/**
 * A lazily-loaded script file that is gone: a new version went out while the page was open, or the
 * network dropped. React keeps the failure, so "Try again" can never fetch the file; a page load can.
 */
const CHUNK_ERROR = 'Failed to fetch dynamically imported module: https://theblueboard.co/_astro/StatsView.OLDHASH.js';
function missingScript() {
  return lazy(() => Promise.reject(new TypeError(CHUNK_ERROR)));
}

/** True once a boundary has logged that `scope` crashed (componentDidCatch has run). */
function crashed(scope: string): boolean {
  return vi.mocked(console.error).mock.calls.some((args) => String(args[0]).includes(`[ErrorBoundary] ${scope} crashed`));
}

describe('a script file that failed to load', () => {
  let reload: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sessionStorage.clear();
    reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('reloads the page once, and remembers in the session that it did', async () => {
    const View = missingScript();
    await act(async () => {
      render(
        <ErrorBoundary scope="This tab">
          <Suspense fallback={<p>loading</p>}>
            <View />
          </Suspense>
        </ErrorBoundary>,
      );
    });
    await vi.waitFor(() => expect(crashed('This tab')).toBe(true));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).not.toBeNull();
  });

  it('after that one reload, shows the normal error screen and never reloads again', async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    const View = missingScript();
    await act(async () => {
      render(
        <ErrorBoundary scope="This tab">
          <Suspense fallback={<p>loading</p>}>
            <View />
          </Suspense>
        </ErrorBoundary>,
      );
    });
    await vi.waitFor(() => expect(crashed('This tab')).toBe(true));
    expect(screen.getByRole('alert').textContent).toContain('This tab hit an error');
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('while the browser says it is offline, does not reload: the tab shows its error screen, the rest stays', async () => {
    // The map is loaded, the connection is gone, and a tab not opened before is tapped: the
    // service worker answers for the missing file with an error. Reloading would lose the planes.
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const View = missingScript();
    await act(async () => {
      render(
        <div>
          <p>map stays</p>
          <ErrorBoundary scope="This tab">
            <Suspense fallback={<p>loading</p>}>
              <View />
            </Suspense>
          </ErrorBoundary>
        </div>,
      );
    });
    await vi.waitFor(() => expect(crashed('This tab')).toBe(true));
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText('map stays')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('This tab hit an error');
    // The one reload is still there for when the connection is back.
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });

  it('any other error does not reload: the error screen, as before', () => {
    render(
      <ErrorBoundary scope="This tab">
        <Flaky />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain('This tab hit an error');
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });

  it('a quiet boundary (the overlays) also reloads once for it', async () => {
    const Overlay = missingScript();
    await act(async () => {
      render(
        <ErrorBoundary scope="The overlays" quiet>
          <Suspense fallback={null}>
            <Overlay />
          </Suspense>
        </ErrorBoundary>,
      );
    });
    await vi.waitFor(() => expect(crashed('The overlays')).toBe(true));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('after that, a quiet boundary renders nothing and leaves the rest of the dashboard up', async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    const Overlay = missingScript();
    await act(async () => {
      render(
        <ErrorBoundary scope="The dashboard">
          <p>map stays</p>
          <ErrorBoundary scope="The overlays" quiet>
            <Suspense fallback={null}>
              <Overlay />
            </Suspense>
          </ErrorBoundary>
        </ErrorBoundary>,
      );
    });
    await vi.waitFor(() => expect(crashed('The overlays')).toBe(true));
    expect(screen.getByText('map stays')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a quiet boundary passes any other error to the boundary above, as before', () => {
    render(
      <ErrorBoundary scope="The dashboard">
        <p>map</p>
        <ErrorBoundary scope="The overlays" quiet>
          <Flaky />
        </ErrorBoundary>
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain('The dashboard hit an error');
    expect(reload).not.toHaveBeenCalled();
  });
});
