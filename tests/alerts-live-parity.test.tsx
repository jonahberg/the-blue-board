// @vitest-environment jsdom
/**
 * What the browser sends for background flight alerts, pinned (Dec 2026). This file was written
 * against the live code before the change it guards and passed there: it holds the requests the
 * live dashboard makes when a visitor watches flights by each way in, removes them, watches again,
 * uses two tabs and reloads. The retried delete request must leave every one of them as it was.
 *
 * The real WatchProvider in two React roots on one storage (two tabs); the API module and the
 * browser's push objects are stubbed, with a subscription that a removal really ends.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ post: vi.fn(async (_body: unknown): Promise<unknown> => ({ configured: true, success: true })) }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchPushConfig: async () => ({ configured: true, vapidPublicKey: 'BAAA' }),
  postPushSubscribe: (body: unknown) => api.post(body),
}));

import { WatchProvider, useWatch } from '../src/app/state/watch';
import type { WatchValue } from '../src/app/state/watch';

const KEY = 'bb_watched_flights';
type Sub = { endpoint: string; toJSON: () => unknown; unsubscribe: () => Promise<boolean> };

/** Everything the browser did, in order: each post to /api/push-subscribe, each subscribe and unsubscribe. */
let log: unknown[];
let current: Sub | null;
let made: number;

function makeSub(): Sub {
  made += 1;
  const endpoint = `https://push.example/s${made}`;
  const sub: Sub = {
    endpoint,
    toJSON: () => ({ endpoint, keys: { p256dh: 'k', auth: 'a' } }),
    unsubscribe: async () => {
      log.push(['unsubscribe', endpoint]);
      if (current === sub) current = null;
      return true;
    },
  };
  return sub;
}

function Probe({ into }: { into: { current: WatchValue | null } }) {
  into.current = useWatch();
  return null;
}

/** One tab: a WatchProvider in its own root. */
async function openTab() {
  const handle: { current: WatchValue | null } = { current: null };
  const view = await act(async () =>
    render(
      <WatchProvider>
        <Probe into={handle} />
      </WatchProvider>,
    ),
  );
  await act(async () => {});
  return { watch: handle, view };
}

/** A change made by `run`, with every promise it started settled. */
async function step(run: () => unknown) {
  await act(async () => {
    run();
  });
  await act(async () => {});
}

/** Another tab wrote the list: the `storage` event a browser fires in every other tab. */
async function storageEvent() {
  await act(async () => {
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
  });
}

const save = (endpoint: string, flights: string[]) => [
  'post',
  { subscription: { endpoint, keys: { p256dh: 'k', auth: 'a' } }, watches: flights.map((flight) => ({ flight })) },
];
const remove = (endpoint: string) => ['post', { action: 'unsubscribe', subscription: { endpoint } }];

beforeEach(() => {
  localStorage.clear();
  log = [];
  current = null;
  made = 0;
  api.post.mockReset();
  api.post.mockImplementation(async (body: unknown) => {
    log.push(['post', body]);
    return { configured: true, success: true };
  });
  const registration = {
    pushManager: {
      getSubscription: async () => current,
      subscribe: async () => {
        current = makeSub();
        log.push(['subscribe', current.endpoint]);
        return current;
      },
    },
  };
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: async () => 'granted' });
  vi.stubGlobal('PushManager', function PushManager() {});
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve(registration), getRegistration: async () => registration },
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  delete (navigator as unknown as Record<string, unknown>).serviceWorker;
});

describe('what the browser sends for background alerts, as the live site sends it', () => {
  it('watching by each way in, removing, watching again, two tabs and a reload', async () => {
    const DEP = Math.floor(Date.now() / 1000) + 6 * 3600;
    const a = await openTab();
    expect(log).toEqual([]); // opening the dashboard sends nothing

    await step(() => a.watch.current!.toggle('UA1', 'ORD→DEN', 'Scheduled')); // an eye button
    await step(() => a.watch.current!.add('UA929', 'ORD→LHR', '', DEP)); // the flight page's ?watch= link, with its leg
    await step(() => a.watch.current!.add('UA929', 'ORD→LHR', '', DEP)); // already watched: nothing
    await step(() => a.watch.current!.push.enable()); // the panel's "Turn on notifications"
    expect(log).toEqual([
      ['subscribe', 'https://push.example/s1'],
      save('https://push.example/s1', ['UA1']),
      save('https://push.example/s1', ['UA929', 'UA1']),
      save('https://push.example/s1', ['UA929', 'UA1']),
    ]);

    // A second tab watches a flight; the first hears of it through storage and sends nothing.
    const b = await openTab();
    await step(() => b.watch.current!.toggle('UA2', 'EWR→SFO', 'Scheduled'));
    await storageEvent();
    // The first tab removes one, then clears the list.
    await step(() => a.watch.current!.toggle('UA929'));
    await step(() => a.watch.current!.clearAll());
    expect(log.slice(4)).toEqual([
      save('https://push.example/s1', ['UA2', 'UA929', 'UA1']),
      save('https://push.example/s1', ['UA2', 'UA1']),
      remove('https://push.example/s1'),
      ['unsubscribe', 'https://push.example/s1'],
    ]);

    // A reload sends nothing; watching again subscribes afresh; removing the last flight ends it.
    cleanup();
    const c = await openTab();
    expect(log).toHaveLength(8);
    await step(() => c.watch.current!.toggle('UA1', 'ORD→DEN', 'Scheduled'));
    await step(() => c.watch.current!.toggle('UA1'));
    expect(log.slice(8)).toEqual([
      ['subscribe', 'https://push.example/s2'],
      save('https://push.example/s2', ['UA1']),
      remove('https://push.example/s2'),
      ['unsubscribe', 'https://push.example/s2'],
    ]);
    cleanup();
    await openTab();
    expect(log).toHaveLength(12);
  });

  it('a delete answered with an error body still ends the browser subscription at once', async () => {
    api.post.mockImplementation(async (body: unknown) => {
      log.push(['post', body]);
      return (body as { action?: string }).action ? { error: 'Too many requests — try again later' } : { configured: true, success: true };
    });
    const a = await openTab();
    await step(() => a.watch.current!.toggle('UA1', 'ORD→DEN', 'Scheduled'));
    await step(() => a.watch.current!.toggle('UA1'));
    expect(log).toEqual([
      ['subscribe', 'https://push.example/s1'],
      save('https://push.example/s1', ['UA1']),
      remove('https://push.example/s1'),
      ['unsubscribe', 'https://push.example/s1'],
    ]);
  });
});
