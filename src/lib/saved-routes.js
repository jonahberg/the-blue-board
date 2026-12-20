// Device-local bookmarks. Never persist a URL, date, flight number or search history.
import { routeLink } from './route-link.js';

export const SAVED_ROUTES_KEY = 'bb-saved-routes';
export const MAX_SAVED_ROUTES = 5;

/** @typedef {{from: string, to: string}} SavedRoute */

/** @param {SavedRoute} route */
export function savedRouteHref(route) {
  return routeLink(route.from, route.to)?.href ?? '';
}

/** @param {SavedRoute[]} routes @param {SavedRoute} route */
export function hasSavedRoute(routes, route) {
  return routes.some(({ from, to }) => from === route.from && to === route.to);
}

/**
 * A blocked store is different from an empty list. The picker hides in the former case.
 * @param {Pick<Storage, 'getItem'> | null} [storage]
 * @returns {SavedRoute[] | null}
 */
export function savedRouteList(storage) {
  let raw;
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    if (!store) return null;
    raw = store.getItem(SAVED_ROUTES_KEY);
  } catch {
    return null;
  }
  if (!raw || raw.length > 4096) return [];
  let list;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const routes = [];
  for (const item of list) {
    const pair = routeLink(item?.from, item?.to);
    if (!pair || hasSavedRoute(routes, pair)) continue;
    routes.push({ from: pair.from, to: pair.to });
    if (routes.length === MAX_SAVED_ROUTES) break;
  }
  return routes;
}

/** @param {Pick<Storage, 'getItem'> | null} [storage] */
export function readSavedRoutes(storage) {
  return savedRouteList(storage) ?? [];
}

/**
 * Re-read on click in case another tab changed the list. Never evict an existing bookmark.
 * @param {SavedRoute} route
 * @param {boolean} save
 * @param {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null} [storage]
 * @returns {SavedRoute[] | null}
 */
export function setSavedRoute(route, save, storage) {
  const routes = savedRouteList(storage);
  const pair = routeLink(route?.from, route?.to);
  if (!routes || !pair || hasSavedRoute(routes, pair) === save) return routes;
  if (save && routes.length >= MAX_SAVED_ROUTES) return routes;
  const { from, to } = pair;
  const next = save
    ? [{ from, to }, ...routes]
    : routes.filter((r) => r.from !== from || r.to !== to);
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    if (next.length) store.setItem(SAVED_ROUTES_KEY, JSON.stringify(next));
    else store.removeItem(SAVED_ROUTES_KEY);
    return next;
  } catch {
    return null;
  }
}
