import { useCallback, useEffect, useRef, useState } from 'react';
import { trackFeature, trackSignal } from '@/lib/feature-events';
import { observeMonitorTime } from '@/lib/monitor-time';
import { removeFromAddress } from '../../state/address';

function bookmarked() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('monitor') === '1' && (!params.has('tab') || params.get('tab') === 'live');
}

function markAddress() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('monitor') === '1') return;
    url.searchParams.set('monitor', '1');
    window.history.replaceState(window.history.state, '', url);
  } catch {
    // The monitor still works in a browser that refuses history changes.
  }
}

async function leaveNative() {
  if (document.fullscreenElement !== document.documentElement) return;
  try { await document.exitFullscreen(); } catch { /* The browser still owns Escape. */ }
}

// The browser drops screen locks on backgrounding. A grant can arrive after the tab
// went away, so tie each request to the visible interval that made it.
function useScreenLock(fullscreen: boolean) {
  useEffect(() => {
    if (!fullscreen || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined;
    let interval = 0;
    function release() {
      interval++;
      void lock?.release().catch(() => {});
      lock = undefined;
    }
    async function update() {
      release();
      if (document.visibilityState !== 'visible') return;
      const current = interval;
      try {
        const grant = await navigator.wakeLock.request('screen');
        if (current === interval) lock = grant;
        else await grant.release();
      } catch { /* Power saving or permissions may preclude a lock. */ }
    }
    void update();
    document.addEventListener('visibilitychange', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      release();
    };
  }, [fullscreen]);
}

/** In-window by default, including bookmarks. Only an explicit gesture requests fullscreen. */
export function useOpsMonitor(activeTab: boolean) {
  const [enabled, setEnabled] = useState(() => activeTab && bookmarked());
  // More links, bookmarks and shared links open directly, without clicking the map button.
  const linked = useRef(enabled);
  useEffect(() => {
    if (linked.current) trackFeature('ops_monitor', 'open', 'monitor_link');
    linked.current = false;
  }, []);
  const [native, setNative] = useState(false);
  const active = activeTab && enabled;
  const fullscreen = active && native;
  const available = typeof document !== 'undefined' && document.fullscreenEnabled !== false &&
    typeof document.documentElement.requestFullscreen === 'function' &&
    typeof document.exitFullscreen === 'function';
  const owned = useRef(false);
  const pending = useRef(false);
  const enter = useCallback(() => { if (activeTab) setEnabled(true); }, [activeTab]);
  const exit = useCallback(() => setEnabled(false), []);

  useEffect(() => {
    if (!activeTab) exit();
  }, [activeTab, exit]);

  const toggleFullscreen = useCallback(() => {
    if (!active || !available || pending.current) return;
    if (document.fullscreenElement) {
      void leaveNative();
      return;
    }
    owned.current = true;
    pending.current = true;
    async function request() {
      try {
        await document.documentElement.requestFullscreen();
        // The visitor may have already closed the monitor while the prompt was up.
        if (!owned.current) await leaveNative();
      } catch {
        owned.current = false;
      } finally {
        pending.current = false;
      }
    }
    void request();
  }, [active, available]);

  useEffect(() => {
    if (!active) return;
    markAddress();
    const sync = () => {
      const root = document.fullscreenElement === document.documentElement;
      if (!root && !pending.current) owned.current = false;
      setNative(root);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat ||
          document.fullscreenElement || pending.current) return;
      // A sheet, popover or menu owns its first Escape, even if focus is on its trigger.
      if (document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]') ||
          event.target instanceof HTMLSelectElement) return;
      exit();
    };
    sync();
    document.addEventListener('fullscreenchange', sync);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      window.removeEventListener('keydown', onKey);
      removeFromAddress(['monitor']);
      if (owned.current) void leaveNative();
      owned.current = false;
      setNative(false);
    };
  }, [active, exit]);

  useEffect(() => {
    if (!active) return;
    return observeMonitorTime(document, action => trackSignal('ops_monitor', action, 'ops_monitor'));
  }, [active]);
  useEffect(() => {
    if (fullscreen && owned.current) trackSignal('ops_monitor', 'fullscreen_entered', 'ops_monitor');
  }, [fullscreen]);
  useScreenLock(fullscreen);
  return { active, enter, exit, fullscreen, toggleFullscreen, available };
}
