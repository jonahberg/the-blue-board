import { trackFeature } from '../lib/feature-events';
import { routeLink } from '../lib/route-link.js';
import {
  MAX_SAVED_ROUTES, SAVED_ROUTES_KEY, hasSavedRoute, savedRouteHref, savedRouteList, setSavedRoute,
} from '../lib/saved-routes.js';
import { replaceChildrenKeepingFocus } from './flight-link';

function init(root: HTMLElement) {
  const button = root.querySelector('button')!;
  const action = root.querySelector('[data-action]')!;
  const codes = root.querySelector('[data-pair]')!;
  const note = root.querySelector('[data-note]')!;
  const nav = root.querySelector('nav')!;
  let current = routeLink(root.dataset.from, root.dataset.to);
  let routes = savedRouteList();
  let saved = false;

  function render() {
    root.hidden = !routes || (!current && !routes.length);
    if (root.hidden || !routes) return;
    saved = !!current && hasSavedRoute(routes, current);
    const full = !!current && !saved && routes.length === MAX_SAVED_ROUTES;
    button.hidden = !current || full;
    note.textContent = full
      ? `${MAX_SAVED_ROUTES} routes saved. Open one to remove it.`
      : current ? 'On this device' : 'Saved on this device';
    if (current) {
      const verb = saved ? 'Remove' : 'Save';
      action.textContent = verb;
      codes.textContent = `${current.from} → ${current.to}`;
      button.setAttribute('aria-label', `${verb} ${current.from} to ${current.to} ${saved ? 'from' : 'on'} this device`);
    }
    nav.hidden = !routes.length;
    replaceChildrenKeepingFocus(nav, routes.map((route) => {
      const link = document.createElement('a');
      link.href = savedRouteHref(route);
      link.textContent = `${route.from} → ${route.to}`;
      link.setAttribute('aria-label', `${route.from} to ${route.to}`);
      link.className = 'inline-flex min-h-11 shrink-0 items-center rounded-md px-2 font-mono text-primary underline-offset-4 hover:bg-accent hover:underline focus-visible:-outline-offset-2 pointer-fine:md:min-h-8';
      return link;
    }));
  }

  button.addEventListener('click', () => {
    if (!current || !routes) return;
    const save = !saved;
    routes = setSavedRoute(current, save);
    if (routes && hasSavedRoute(routes, current) === save) {
      trackFeature('route_compare', save ? 'save' : 'remove', 'route_page');
    }
    render();
  });
  window.addEventListener('bb:route', (event) => {
    const detail = (event as CustomEvent).detail;
    current = routeLink(detail?.from, detail?.to);
    render();
  });
  function refresh() {
    routes = savedRouteList();
    render();
  }
  window.addEventListener('storage', (event) => {
    if (event.key === SAVED_ROUTES_KEY || event.key === null) refresh();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refresh();
  });
  render();
}

document.querySelectorAll<HTMLElement>('[data-saved-routes]').forEach(init);
