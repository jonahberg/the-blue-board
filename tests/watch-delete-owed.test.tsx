// @vitest-environment jsdom
/**
 * A delete that could not be confirmed is sent again on the visitor's next visit (Dec 2026).
 *
 * Removing the last watched flight, or Clear all, sends one request asking the server to delete this
 * browser's alert record, and the browser ends its own push subscription at once, as before, so no
 * alert reaches it. If the request failed (offline, a limit, a server error) nothing tried again:
 * the record stayed on the server for good. Now the browser keeps the record's address and sends
 * the request again each time the site is opened or the tab comes back into view, never on a timer,
 * until the server confirms it or says alerts are not configured, until the visitor watches a flight
 * again, or for 30 days at most. Then the stored address is removed. A retry is never sent while the
 * browser holds a subscription on that same address, so a late delete cannot remove a record that
 * address is using.
 *
 * The real WatchProvider and the real api/push-subscribe.ts behind a fake table; the browser's push
 * objects are stubbed with subscriptions that unsubscribing really ends; each new subscription gets
 * a new address, as push services give. No socket can open.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const network = await vi.hoisted(async () => import('./helpers/no-network.js'));

vi.mock('../api/_supabase.js', () => ({ getSupabase: vi.fn() }));
vi.mock('../api/_web-push.js', () => ({
  isPushConfigured: vi.fn(() => true),
  ensureVapidConfigured: vi.fn(() => true),
  getVapidPublicKey: vi.fn(() => 'BPublicKey'),
  sendPush: vi.fn(),
}));
/** What the next requests answer: 'server' (the real handler), or a canned body, or 'offline'. */
const wire = vi.hoisted(() => ({
  answers: [] as unknown[],
  sent: [] as unknown[],
  post: (async () => undefined) as (body: unknown) => Promise<unknown>,
}));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchPushConfig: async () => ({ configured: true, vapidPublicKey: 'BAAA' }),
  postPushSubscribe: (body: unknown) => wire.post(body),
}));

import subscribe from '../api/push-subscribe.js';
import { getSupabase } from '../api/_supabase.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { WatchProvider, useWatch } from '../src/app/state/watch';
import type { WatchValue } from '../src/app/state/watch';
import { BROWSER_SUB, fakeTable, makeRes, subscribeRequest } from './helpers/alerts-harness.js';

const KEY = 'bb_watched_flights';
const OWED = 'bb_push_delete_owed';
const DAY = 24 * 3600e3;
const ENDPOINT = BROWSER_SUB.endpoint;
const DELETE = { action: 'unsubscribe', subscription: { endpoint: ENDPOINT } };
const isDelete = (body: unknown) => (body as { action?: string }).action === 'unsubscribe';

let db: ReturnType<typeof fakeTable>;
let current: { endpoint: string; toJSON: () => unknown; unsubscribe: () => Promise<boolean> } | null;
let unsubscribed: string[];
let made: number;
/** Whether a new subscription gets the same address back, as a push service may hand it. */
let sameAddress: boolean;
/** The n-th subscription's address: the first is the harness's, later ones are new. */
const addressOf = (n: number) => (n === 1 ? ENDPOINT : `${ENDPOINT}-${n}`);

/** The request reaches the real handler, or gets the next canned answer. */
const realWire = async (body: unknown) => {
  wire.sent.push(body);
  const next = wire.answers.length ? wire.answers.shift() : 'server';
  if (next === 'offline') throw new TypeError('Failed to fetch');
  if (next !== 'server') return next;
  const req = { ...subscribeRequest([]), body };
  const res = makeRes();
  await subscribe(req as never, res as never);
  return res._json;
};

function Probe({ into }: { into: { current: WatchValue | null } }) {
  into.current = useWatch();
  return null;
}
/** One visit: the dashboard opens. */
async function visit() {
  cleanup();
  const handle: { current: WatchValue | null } = { current: null };
  await act(async () => {
    render(
      <WatchProvider>
        <Probe into={handle} />
      </WatchProvider>,
    );
  });
  await act(async () => {});
  return handle;
}
async function step(run: () => unknown) {
  await act(async () => {
    run();
  });
  await act(async () => {});
}
async function tabComesBack() {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await act(async () => {});
}
const deletesSent = () => wire.sent.filter(isDelete);
const record = () => db.rows.get(ENDPOINT);

beforeEach(() => {
  localStorage.clear();
  wire.post = realWire;
  wire.answers = [];
  wire.sent = [];
  unsubscribed = [];
  __resetRateLimitersForTests();
  db = fakeTable();
  (getSupabase as unknown as { mockReturnValue: (v: unknown) => void }).mockReturnValue(db.client);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test.supabase.co';
  current = null;
  made = 0;
  sameAddress = false;
  const registration = {
    pushManager: {
      getSubscription: async () => current,
      subscribe: async () => {
        made += 1;
        const endpoint = sameAddress ? ENDPOINT : addressOf(made);
        const sub = {
          endpoint,
          toJSON: () => ({ endpoint, keys: BROWSER_SUB.keys }),
          unsubscribe: async () => {
            unsubscribed.push(endpoint);
            current = null;
            return true;
          },
        };
        current = sub;
        return sub;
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (navigator as unknown as Record<string, unknown>).serviceWorker;
  delete (document as { visibilityState?: string }).visibilityState;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  expect(network.refusedAttempts).toEqual([]);
});
afterAll(() => network.restoreNetwork());

/** A visitor with background alerts on watches UA1; the server stores the record. */
async function watching() {
  const tab = await visit();
  await step(() => tab.current!.toggle('UA1', 'ORD→DEN', 'Scheduled'));
  expect(record()?.watches).toEqual([expect.objectContaining({ flight: 'UA1' })]);
  return tab;
}

describe('the request to delete the alert record', () => {
  for (const [label, answer] of [
    ['a server error (500)', { error: 'Something went wrong' }],
    ['a limit (429)', { error: 'Too many requests — try again later' }],
  ] as const) {
    it(`answered with ${label}, then the tab closes: no further alert can arrive, and the record is deleted on the next visit`, async () => {
      const tab = await watching();
      wire.answers = [answer];
      await step(() => tab.current!.toggle('UA1'));
      // The browser ended its subscription at once, as before: the push service delivers nothing more to it.
      expect(unsubscribed).toEqual([ENDPOINT]);
      expect(record()).toBeDefined();
      cleanup(); // the tab closes

      await visit();
      expect(deletesSent()).toEqual([DELETE, DELETE]);
      expect(record()).toBeUndefined();
      expect(localStorage.getItem(OWED)).toBeNull();
    });
  }

  it('offline: sent again when the tab comes back into view, without a reload', async () => {
    const tab = await watching();
    wire.answers = ['offline'];
    await step(() => tab.current!.clearAll());
    expect(unsubscribed).toEqual([ENDPOINT]);
    expect(localStorage.getItem(OWED)).not.toBeNull();
    await tabComesBack();
    expect(deletesSent()).toHaveLength(2);
    expect(record()).toBeUndefined();
    expect(localStorage.getItem(OWED)).toBeNull();
  });

  it('a failed retry stays owed until a later one gets through', async () => {
    const tab = await watching();
    wire.answers = ['offline', 'offline', { error: 'Something went wrong' }];
    await step(() => tab.current!.toggle('UA1'));
    await visit();
    await tabComesBack();
    expect(localStorage.getItem(OWED)).not.toBeNull();
    expect(record()).toBeDefined();
    await visit();
    expect(deletesSent()).toHaveLength(4);
    expect(record()).toBeUndefined();
  });
});

describe('a flight watched while a retry is on its way', () => {
  it('keeps its new record: the late delete names only the old address', async () => {
    const tab = await watching();
    wire.answers = ['offline'];
    await step(() => tab.current!.toggle('UA1'));
    // The next visit's retry is held on the wire while the visitor watches a flight again.
    let release: () => void = () => {};
    wire.post = async (body: unknown) => {
      if (isDelete(body)) await new Promise<void>((resolve) => { release = resolve; });
      return realWire(body);
    };
    const next = await visit();
    await step(() => next.current!.toggle('UA2', 'EWR→SFO', 'Scheduled'));
    expect(db.rows.get(addressOf(2))?.watches).toEqual([expect.objectContaining({ flight: 'UA2' })]);
    await act(async () => { release(); });
    await act(async () => {});
    // The old record is gone and the new one stays.
    expect(record()).toBeUndefined();
    expect(db.rows.get(addressOf(2))?.watches).toEqual([expect.objectContaining({ flight: 'UA2' })]);
  });

  it('keeps its new record when the push service hands back the same address: the list is posted again', async () => {
    sameAddress = true;
    const tab = await watching();
    wire.answers = ['offline'];
    await step(() => tab.current!.toggle('UA1'));
    let release: () => void = () => {};
    wire.post = async (body: unknown) => {
      if (isDelete(body)) await new Promise<void>((resolve) => { release = resolve; });
      return realWire(body);
    };
    const next = await visit();
    await step(() => next.current!.toggle('UA2', 'EWR→SFO', 'Scheduled'));
    expect(record()?.watches).toEqual([expect.objectContaining({ flight: 'UA2' })]);
    // The late delete lands after the new watch's post, on the same address…
    await act(async () => { release(); });
    await act(async () => {});
    // …and the browser posts its list again, so the record the visitor wants is back.
    expect(record()?.watches).toEqual([expect.objectContaining({ flight: 'UA2' })]);
    expect(wire.sent.filter((b) => !isDelete(b)).at(-1)).toMatchObject({ watches: [{ flight: 'UA2' }] });
  });
});

describe('the retries end', () => {
  async function owing() {
    const tab = await watching();
    wire.answers = ['offline'];
    await step(() => tab.current!.toggle('UA1'));
    expect(localStorage.getItem(OWED)).not.toBeNull();
    return tab;
  }

  it('when the server confirms: nothing more is sent on later visits or when the tab comes back', async () => {
    await owing();
    await visit();
    expect(localStorage.getItem(OWED)).toBeNull();
    const sent = deletesSent().length;
    await visit();
    await tabComesBack();
    expect(deletesSent()).toHaveLength(sent);
  });

  it('when the server says alerts are not configured', async () => {
    await owing();
    wire.answers = [{ configured: false }];
    await visit();
    expect(localStorage.getItem(OWED)).toBeNull();
    await visit();
    expect(deletesSent()).toHaveLength(2);
  });

  it('when the visitor watches a flight again: that flight\'s own post stores the record, and no delete follows', async () => {
    const tab = await owing();
    await step(() => tab.current!.toggle('UA2', 'EWR→SFO', 'Scheduled'));
    expect(localStorage.getItem(OWED)).toBeNull();
    await visit();
    expect(deletesSent()).toHaveLength(1);
    expect(db.rows.get(addressOf(2))?.watches).toEqual([expect.objectContaining({ flight: 'UA2' })]);
  });

  it('when another copy of the site has listed a flight again: no delete is sent', async () => {
    await owing();
    localStorage.setItem(KEY, JSON.stringify([{ flight: 'UA2', route: '', status: '', ts: 1 }]));
    await visit();
    expect(deletesSent()).toHaveLength(1);
    expect(localStorage.getItem(OWED)).toBeNull();
  });

  it('30 days after the first request: the address is dropped without another request', async () => {
    await owing();
    const start = Date.now();
    wire.answers = ['offline'];
    vi.useFakeTimers({ toFake: ['Date'], now: start + 29 * DAY });
    await visit(); // day 29: still trying
    expect(deletesSent()).toHaveLength(2);
    expect(localStorage.getItem(OWED)).not.toBeNull();
    vi.useFakeTimers({ toFake: ['Date'], now: start + 30 * DAY });
    await visit();
    expect(deletesSent()).toHaveLength(2);
    expect(localStorage.getItem(OWED)).toBeNull();
  });

  it('a first request stamped while the device clock was far ahead is dropped on the next visit, not kept for good', async () => {
    await owing();
    const owed = JSON.parse(localStorage.getItem(OWED)!);
    localStorage.setItem(OWED, JSON.stringify({ ...owed, since: Date.now() + 365 * DAY }));
    await visit();
    expect(deletesSent()).toHaveLength(1);
    expect(localStorage.getItem(OWED)).toBeNull();
  });

  it('when the browser holds a subscription on that address again: the retry is dropped, not sent', async () => {
    await owing();
    // Its own unsubscribe did not take (or the push service handed the same address back).
    current = {
      endpoint: ENDPOINT,
      toJSON: () => ({ endpoint: ENDPOINT, keys: BROWSER_SUB.keys }),
      unsubscribe: async () => true,
    };
    await visit();
    expect(deletesSent()).toHaveLength(1);
    expect(localStorage.getItem(OWED)).toBeNull();
  });

  it('when what is stored cannot be read', async () => {
    localStorage.setItem(OWED, 'not a record');
    await visit();
    expect(wire.sent).toEqual([]);
    expect(localStorage.getItem(OWED)).toBeNull();
  });
});
