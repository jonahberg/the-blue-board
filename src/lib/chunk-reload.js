// ═══ A SCRIPT FILE THAT FAILED TO LOAD: RELOAD THE PAGE ONCE ═══
// The dashboard's tabs and overlays are separate script files, loaded when first needed
// (React.lazy in src/app/tabs.ts and src/app/Dashboard.tsx). When one fails to load (a new version
// went out while the page was open, so the old file name is gone; or the network dropped), React
// keeps the failure: "Try again" can never fetch the file, and only a page load can. The error
// boundaries (src/app/shell/ErrorBoundary.tsx) reload the page once for such an error, and record
// the attempt in session storage first, so a file that is still missing after the reload gets the
// normal error screen instead of another reload. The record is never cleared: a page that keeps
// failing must not keep reloading.
//
// DOM-free; tested in tests/chunk-reload.test.js.

/** Session storage key, set when a reload for a failed script load has been tried in this tab. */
export const CHUNK_RELOAD_KEY = 'bb_chunk_reload';

/**
 * How a lazily-loaded file that failed to load is worded: a module script in Chrome and Edge, in
 * Safari, in Firefox; and a stylesheet the build's import wrapper loads ahead of the script (the
 * Live and Weather tabs bring the map's), which rejects before the script is asked for.
 */
const CHUNK_LOAD_MESSAGES = Object.freeze([
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'error loading dynamically imported module',
  'unable to preload css for',
]);

/**
 * True when `error` is a script file that failed to load.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isChunkLoadError(error) {
  const message = error && typeof error === 'object' && 'message' in error ? error.message : null;
  if (typeof message !== 'string') return false;
  const lower = message.toLowerCase();
  return CHUNK_LOAD_MESSAGES.some((text) => lower.includes(text));
}

/**
 * Reload the page for a script file that failed to load, at most once per tab session. True when it
 * reloaded. It does not for any other error, when a reload was already tried, or when the attempt
 * cannot be recorded (no session storage, or a write that throws or does not stick): an attempt that
 * is not on record could repeat on every load. Nor while the browser says it is offline: the file
 * is missing because the connection is, and a reload would only swap the page the visitor has (the
 * planes already on the map) for an offline copy. Nothing is recorded then, so the one reload is
 * still there once the connection is back.
 *
 * @param {unknown} error  what the error boundary caught.
 * @param {{getItem: (k: string) => string|null, setItem: (k: string, v: string) => void} | null} storage
 *   the tab's session storage, or null when it is unavailable.
 * @param {() => void} reload  reloads the page.
 * @param {{offline?: boolean}} [options]  `offline`: the browser says it is offline
 *   (`navigator.onLine === false`).
 * @returns {boolean}
 */
export function reloadOnceForChunkError(error, storage, reload, { offline = false } = {}) {
  if (offline || !storage || !isChunkLoadError(error)) return false;
  try {
    if (storage.getItem(CHUNK_RELOAD_KEY) !== null) return false;
    storage.setItem(CHUNK_RELOAD_KEY, '1');
    if (storage.getItem(CHUNK_RELOAD_KEY) !== '1') return false;
  } catch {
    return false;
  }
  reload();
  return true;
}
