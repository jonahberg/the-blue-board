import { trackFeature } from '../lib/feature-events';
import { CHECK_CONNECTION_HREF } from '../lib/tab-links.js';
import { STARLINK_TAB_HREF } from '../lib/starlink-link.js';

const destinations = ['dashboard', 'flight', 'routes', 'connections', 'hubs', 'fleet', 'news'] as const;
const installed = new WeakSet<Document>();

/** Classify only known fleet guide destinations. Never emit a tail, hub or flight number. */
function fleetGuideAction(link: Element) {
  if (link.matches('[data-route-examples] a[href^="/flight/"]')) return 'route_example';
  if (link.hasAttribute('data-registry-live')) return 'registry_live';
  if (link.hasAttribute('data-fl-count-link')) return 'airborne_list';
  if (link.closest('[data-fl-list]')) {
    if (link.matches('[data-f="ident"]')) return 'flight';
    if (link.matches('[data-f="link"]')) return 'live_map';
    if (link.closest('[data-f="reg"]')) return 'aircraft';
    if (link.closest('[data-f="route"]')) return 'hubs';
  }
  const href = link.getAttribute('href');
  if (href === '#registry') return 'registry';
  if (href === STARLINK_TAB_HREF) return 'starlink';
  if (href?.startsWith('/?tab=fleet&type=')) return 'fleet';
  if (href?.startsWith('/?aircraft=')) return 'registry_aircraft';
}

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
    } else if (link.closest('[data-fleet-guide]')) {
      const action = fleetGuideAction(link);
      if (action) trackFeature('fleet_guide', action, 'fleet_guide');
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
      if (href === '/routes' || href?.startsWith('/routes?from=')) trackFeature('route_compare', 'open', 'flight_page');
      if (href?.startsWith('/routes/')) trackFeature('route_guide', 'open', 'flight_page');
      if (href === '/connections' || href?.startsWith('/connections?hub=')) trackFeature('layover_planner', 'open', 'flight_page');
      if (href === CHECK_CONNECTION_HREF || link.hasAttribute('data-fp-connection')) trackFeature('connection', 'open', 'flight_page');
    } else if (link.getAttribute('href') === CHECK_CONNECTION_HREF && doc.getElementById('planner')) {
      trackFeature('connection', 'open', 'connections_page');
    }
  }
  doc.addEventListener('click', follow);
  doc.addEventListener('auxclick', follow);
}
