// @vitest-environment jsdom
/**
 * The watch panel says background alerts cover up to 10 flights (Dec 2026).
 *
 * "Background alerts on — you'll be notified even when this tab is closed." was untrue past 10
 * watched flights: the browser keeps 20, the server follows at most 10 (src/lib/watch-push-coverage.js).
 * With alerts on and a longer list, one sentence under it gives the limit and the count. It names
 * no flight: which ten the server holds depends on the last post that reached it, which the tab
 * cannot know. Ten or fewer, or alerts not on: the panel is as before. It is not a live region
 * (DESIGN.md: no new one); the panel's existing line keeps its own.
 */

import { cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FollowProvider } from '../src/app/state/follow-link';
import { ScheduleProvider } from '../src/app/state/schedule';
import { UiProvider } from '../src/app/state/ui';
import { WatchPanel } from '../src/app/shell/WatchPanel';

const WATCH = vi.hoisted(() => ({
  watched: [] as { flight: string; route: string; status: string }[],
  toggle: () => {},
  clearAll: () => {},
  isWatched: () => true,
  justAddedFirst: false,
  push: {
    configured: true,
    bootstrapped: true,
    permission: 'granted',
    backgroundActive: true,
    prompted: true,
    enable: async () => 'granted',
    dismissPrompt: () => {},
  },
}));
vi.mock('../src/app/state/watch', () => ({ useWatch: () => WATCH }));
vi.mock('../src/app/state/watch-alerts', () => ({ useWatchAlerts: () => ({ observe: () => {} }) }));

function Host() {
  const [open, setOpen] = useState(true);
  return <WatchPanel open={open} onOpenChange={setOpen} />;
}

function mount() {
  return render(
    <UiProvider>
      <ScheduleProvider defaultHub="ORD">
        <FollowProvider>
          <Host />
        </FollowProvider>
      </ScheduleProvider>
    </UiProvider>,
  );
}

/** Newest first, as the tab keeps it: UA101 is the newest. */
const list = (n: number) => Array.from({ length: n }, (_, i) => ({ flight: `UA${101 + i}`, route: 'ORD→DEN', status: 'Scheduled' }));
const panel = () => document.getElementById('watch-panel') as HTMLElement;
const ON_TEXT = 'Background alerts on — you’ll be notified even when this tab is closed.';
const limitLine = () => Array.from(panel().querySelectorAll('p')).find((p) => /^Background alerts cover up to /.test(p.textContent || '')) ?? null;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0) as unknown as number) as typeof requestAnimationFrame;
  WATCH.push.permission = 'granted';
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: async () => 'granted' });
  vi.stubGlobal('PushManager', function PushManager() {});
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (navigator as unknown as Record<string, unknown>).serviceWorker;
});

describe('background alerts on, and the server\'s limit', () => {
  it('10 flights: the line as before, no extra sentence', () => {
    WATCH.watched = list(10);
    mount();
    expect(panel().textContent).toContain(ON_TEXT);
    expect(limitLine()).toBeNull();
  });

  it('11 flights: one sentence with the limit and the count', () => {
    WATCH.watched = list(11);
    mount();
    expect(panel().textContent).toContain(ON_TEXT);
    expect(limitLine()?.textContent).toBe("Background alerts cover up to 10 flights. You're watching 11.");
  });

  it('12 and 20 flights: the count is the list\'s length, and no flight is named', () => {
    WATCH.watched = list(12);
    mount();
    expect(limitLine()?.textContent).toBe("Background alerts cover up to 10 flights. You're watching 12.");
    cleanup();
    WATCH.watched = list(20);
    mount();
    expect(limitLine()?.textContent).toBe("Background alerts cover up to 10 flights. You're watching 20.");
    expect(limitLine()?.textContent).not.toMatch(/UA\d/);
  });

  it('it follows the "on" line in the Notifications section, outside its live region', () => {
    WATCH.watched = list(11);
    mount();
    const on = Array.from(panel().querySelectorAll('p')).find((p) => p.textContent === ON_TEXT)!;
    const line = limitLine()!;
    expect(on.getAttribute('aria-live')).toBe('polite');
    expect(line.closest('[aria-live]')).toBeNull();
    expect(on.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.closest('section')).toBe(on.closest('section'));
  });

  it('alerts not on (not yet allowed): no sentence, whatever the list', () => {
    WATCH.push.permission = 'default';
    vi.stubGlobal('Notification', { permission: 'default', requestPermission: async () => 'default' });
    WATCH.watched = list(20);
    mount();
    expect(panel().textContent).not.toContain(ON_TEXT);
    expect(limitLine()).toBeNull();
  });
});
