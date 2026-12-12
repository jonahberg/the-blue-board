import { describe, expect, it } from 'vitest';

import { holdsPushSubscription } from '../src/lib/push-held.js';

// Whether this browser holds a Web Push subscription for the site. The in-tab watch alert leaves the
// operating-system notification to the server's push when it does (src/app/state/watch-alerts.tsx),
// so any doubt answers "no": a second notification is better than none.
const nav = (registration) => ({ serviceWorker: { getRegistration: async () => registration } });

describe('holdsPushSubscription', () => {
  it('is true when the service worker registration holds a subscription', async () => {
    const registration = { pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example/x' }) } };
    expect(await holdsPushSubscription(nav(registration))).toBe(true);
  });

  it('is false when the registration holds none', async () => {
    const registration = { pushManager: { getSubscription: async () => null } };
    expect(await holdsPushSubscription(nav(registration))).toBe(false);
  });

  it('is false with no registration, no push manager, or no service worker support', async () => {
    expect(await holdsPushSubscription(nav(undefined))).toBe(false);
    expect(await holdsPushSubscription(nav({}))).toBe(false);
    expect(await holdsPushSubscription({})).toBe(false);
    expect(await holdsPushSubscription(undefined)).toBe(false);
  });

  it('is false, never a rejection, when the browser throws', async () => {
    const throwing = { serviceWorker: { getRegistration: async () => { throw new Error('SecurityError'); } } };
    expect(await holdsPushSubscription(throwing)).toBe(false);
    const registration = { pushManager: { getSubscription: () => Promise.reject(new Error('denied')) } };
    expect(await holdsPushSubscription(nav(registration))).toBe(false);
  });

  it('does not wait on serviceWorker.ready, which never settles without a worker', async () => {
    const never = new Promise(() => {});
    const n = { serviceWorker: { ready: never, getRegistration: async () => undefined } };
    expect(await holdsPushSubscription(n)).toBe(false);
  });
});
