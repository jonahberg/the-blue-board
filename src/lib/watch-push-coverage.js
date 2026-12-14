// ═══ THE SERVER'S LIMIT ON BACKGROUND ALERTS ═══
// The browser keeps up to 20 watched flights (watch-utils.js MAX_WATCHED); the server's background
// alerts follow at most 10 (api/push-subscribe.ts MAX_WATCHES). Past 10, the watch panel says so.
// It names no flight: which ten the server holds depends on the last list post that reached it, and
// the tab cannot know that (a post can fail). tests/watch-push-coverage.test.js reads the server's
// number, so the two cannot drift apart silently.

/** api/push-subscribe.ts MAX_WATCHES. */
export const PUSH_MAX_WATCHES = 10;

/**
 * The watch panel's sentence when more flights are watched than background alerts cover; ''
 * otherwise.
 *
 * @param {unknown} watched  the tab's watch list.
 * @returns {string}  e.g. "Background alerts cover up to 10 flights. You’re watching 12."
 */
export function backgroundAlertsLimitText(watched) {
  if (!Array.isArray(watched) || watched.length <= PUSH_MAX_WATCHES) return '';
  return `Background alerts cover up to ${PUSH_MAX_WATCHES} flights. You’re watching ${watched.length}.`;
}
