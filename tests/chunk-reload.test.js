/**
 * A script file that failed to load (src/lib/chunk-reload.js): the dashboard's error boundaries
 * reload the page once for it, and the session remembers the attempt so it can never loop.
 */

import { describe, expect, it, vi } from 'vitest';

import { CHUNK_RELOAD_KEY, isChunkLoadError, reloadOnceForChunkError } from '../src/lib/chunk-reload.js';

/** Minimal in-memory stand-in for sessionStorage. */
function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
  };
}

const CHROME = new TypeError('Failed to fetch dynamically imported module: https://theblueboard.co/_astro/StatsView.OLDHASH.js');
const SAFARI = new TypeError('Importing a module script failed.');
const FIREFOX = new TypeError('error loading dynamically imported module: https://theblueboard.co/_astro/StatsView.OLDHASH.js');

describe('isChunkLoadError', () => {
  it('recognises each browser’s wording for a script file that failed to load', () => {
    expect(isChunkLoadError(CHROME)).toBe(true);
    expect(isChunkLoadError(SAFARI)).toBe(true);
    expect(isChunkLoadError(FIREFOX)).toBe(true);
  });

  it('recognises a stylesheet that failed to load ahead of its tab’s script (the build’s import wrapper says so)', () => {
    // The Live and Weather tabs' files bring the map's stylesheet, which the build's import wrapper
    // loads first; when it is gone the wrapper rejects with this before the script is asked for.
    expect(isChunkLoadError(new Error('Unable to preload CSS for _astro/basemap.OLDHASH.css'))).toBe(true);
  });

  it('is false for any other error, and for things that are not errors', () => {
    expect(isChunkLoadError(new Error('boom: stats view'))).toBe(false);
    expect(isChunkLoadError(new TypeError('Failed to fetch'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError('Importing a module script failed.')).toBe(false);
    expect(isChunkLoadError({ message: 42 })).toBe(false);
  });
});

describe('reloadOnceForChunkError', () => {
  it('reloads for a failed script load and records the attempt first', () => {
    const storage = fakeStorage();
    const reload = vi.fn(() => {
      // The attempt is on record before the page goes.
      expect(storage.getItem(CHUNK_RELOAD_KEY)).not.toBeNull();
    });
    expect(reloadOnceForChunkError(CHROME, storage, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads twice in one session: the second failure is left to the error screen', () => {
    const storage = fakeStorage();
    const reload = vi.fn();
    reloadOnceForChunkError(CHROME, storage, reload);
    expect(reloadOnceForChunkError(SAFARI, storage, reload)).toBe(false);
    expect(reloadOnceForChunkError(CHROME, fakeStorage({ [CHUNK_RELOAD_KEY]: '1' }), reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload while the browser says it is offline, and keeps the one reload for later', () => {
    // Offline, the reload would only swap a page full of planes for an offline copy; the missing
    // file gets its tab's error screen instead, as it always did.
    const storage = fakeStorage();
    const reload = vi.fn();
    expect(reloadOnceForChunkError(CHROME, storage, reload, { offline: true })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
    // Back online, the next failed load still gets its one reload.
    expect(reloadOnceForChunkError(CHROME, storage, reload, { offline: false })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload for any other error, and records nothing', () => {
    const storage = fakeStorage();
    const reload = vi.fn();
    expect(reloadOnceForChunkError(new Error('boom'), storage, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });

  it('does not reload when the attempt cannot be recorded, so it can never loop', () => {
    const reload = vi.fn();
    // No session storage at all (blocked, or a private mode that hides it).
    expect(reloadOnceForChunkError(CHROME, null, reload)).toBe(false);
    // A write that throws (storage full).
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(reloadOnceForChunkError(CHROME, full, reload)).toBe(false);
    // A write that silently does not stick.
    const forgetful = { getItem: () => null, setItem: () => {} };
    expect(reloadOnceForChunkError(CHROME, forgetful, reload)).toBe(false);
    // A read that throws.
    const unreadable = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {},
    };
    expect(reloadOnceForChunkError(CHROME, unreadable, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
