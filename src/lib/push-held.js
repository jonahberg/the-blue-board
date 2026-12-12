// ═══ DOES THIS BROWSER HOLD A PUSH SUBSCRIPTION? ═══
// A browser that holds one gets the server's own alert for a watched flight through the service
// worker (api/cron/watch-alerts.ts → public/sw.js). The in-tab watch alert then leaves the
// operating-system notification to that push instead of showing a second one for the same event
// (src/app/state/watch-alerts.tsx).
//
// Any doubt answers "no", so the tab shows its own notification: two notifications for one event
// are better than none. It reads the registration with `getRegistration()`, never
// `serviceWorker.ready`, which never settles on a page without a worker.

/**
 * @param {any} nav  `navigator`, or anything shaped like it.
 * @returns {Promise<boolean>}  true only when the site's registration holds a subscription.
 */
export async function holdsPushSubscription(nav) {
  try {
    const registration = await nav?.serviceWorker?.getRegistration?.();
    const subscription = await registration?.pushManager?.getSubscription?.();
    return Boolean(subscription);
  } catch {
    return false;
  }
}
