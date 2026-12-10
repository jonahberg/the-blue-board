/**
 * Counts, in aggregate, which dashboard tabs people open and which hubs they look at on the
 * Schedule board. Two anonymous Web Analytics events, each at most once per tab or hub per page
 * load:
 *
 *   tab_open  { tab }        a tab id from the tab registry (src/app/tabs.ts)
 *   hub_view  { hub, how }   a hub code from HUB_ORDER, sent when the Schedule tab shows its
 *                            board, and why the board shows it: `default` (the fallback board,
 *                            ORD with no home hub saved), `saved` (the visitor's home hub),
 *                            `chosen` (the board's hub control), `link` (an address or a
 *                            followed link naming the hub)
 *
 * Nothing else travels: a value outside these lists sends nothing, and no field of what the
 * caller passed is copied into the event. Web Analytics already records the page path.
 */
import { HUB_ORDER } from './hub-health.js';
import { track } from './track.js';

export const TAB_OPEN_EVENT = 'tab_open';
export const HUB_VIEW_EVENT = 'hub_view';

/** The tab registry's ids (`TabId` in src/app/tabs.ts); a test keeps the two in step. */
export const TRACKED_TABS = Object.freeze(['myflight', 'live', 'schedule', 'fleet', 'starlink', 'weather', 'stats', 'sources']);

/** The hubs the Schedule board offers. */
export const TRACKED_HUBS = Object.freeze([...HUB_ORDER]);

/** Why the board shows a hub. A board set by search, or with no reason given, sends nothing. */
export const HUB_VIEW_HOW = Object.freeze(['default', 'saved', 'chosen', 'link']);

/**
 * One page load's tally. A tab or hub counts once: a repeat, or a hub shown again for another
 * reason, sends nothing, so the first `how` stands. Default ORD picked again stays `default`.
 * @param {(name: string, data: Record<string, string>) => void} [send] test seam
 */
export function createViewTracking(send = track) {
  const tabsSent = new Set();
  const hubsSent = new Set();
  return {
    /** @param {unknown} tab @returns {boolean} whether an event was sent */
    tabOpen(tab) {
      if (typeof tab !== 'string' || !TRACKED_TABS.includes(tab) || tabsSent.has(tab)) return false;
      tabsSent.add(tab);
      send(TAB_OPEN_EVENT, { tab });
      return true;
    },
    /** @param {unknown} hub @param {unknown} how @returns {boolean} whether an event was sent */
    hubView(hub, how) {
      if (typeof hub !== 'string' || !TRACKED_HUBS.includes(hub) || hubsSent.has(hub)) return false;
      if (typeof how !== 'string' || !HUB_VIEW_HOW.includes(how)) return false;
      hubsSent.add(hub);
      send(HUB_VIEW_EVENT, { hub, how });
      return true;
    },
  };
}

const thisPageLoad = createViewTracking();

/** @param {string} tab a `TabId` */
export function trackTabOpen(tab) {
  return thisPageLoad.tabOpen(tab);
}

/**
 * @param {string} hub a code from HUB_ORDER
 * @param {'default' | 'saved' | 'chosen' | 'link'} how
 */
export function trackHubView(hub, how) {
  return thisPageLoad.hubView(hub, how);
}
