import { trackFeature } from '../lib/feature-events';
import { CHECK_CONNECTION_HREF } from '../lib/tab-links.js';

const destinations = ['dashboard', 'flight', 'routes', 'connections', 'hubs', 'fleet', 'news'] as const;
const installed = new WeakSet<Document>();

/** One listener for the static pages, including rows replaced during board refreshes. */
export function installPageFeatures(doc: Document) {
  if (installed.has(doc)) return;
  installed.add(doc);
  function follow(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== (event.type === 'auxclick' ? 1 : 0)) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link || link.hasAttribute('data-support')) return;
    const destination = destinations.find(key => key === link.getAttribute('data-feature-nav'));
    if (destination) {
      trackFeature('navigation', destination, 'site_header');
    } else if (link.matches('[data-hub-board] a[data-f="ident"]')) {
      trackFeature('flight_detail', 'open', 'hub_board');
    } else if (link.matches('[data-hub-board] a[href^="/routes"]')) {
      trackFeature('route_compare', 'open', 'hub_board');
    } else if (link.matches('[data-route-guide], #guide-shortcut')) {
      trackFeature('route_guide', 'open', 'route_page');
    } else if (link.hasAttribute('data-fp-watch')) {
      trackFeature('flight_detail', 'watch', 'flight_page');
    } else if (link.closest('[data-flight-page]')) {
      const href = link.getAttribute('href');
      if (href === '/routes') trackFeature('route_compare', 'open', 'flight_page');
      if (href === '/connections') trackFeature('layover_planner', 'open', 'flight_page');
      if (href === CHECK_CONNECTION_HREF) trackFeature('connection', 'open', 'flight_page');
    } else if (link.getAttribute('href') === CHECK_CONNECTION_HREF && doc.getElementById('planner')) {
      trackFeature('connection', 'open', 'connections_page');
    }
  }
  doc.addEventListener('click', follow);
  doc.addEventListener('auxclick', follow);
}
