import { track } from './track.js';

// All three dimensions are fixed labels. No caller-supplied properties, IDs,
// text, flight numbers, airport codes, dates or URLs cross this boundary.
const features = [
  'ops_monitor', 'map_filters', 'map_layers', 'airborne_history', 'flight_detail', 'brief',
  'trip_tools', 'search', 'connection', 'recovery', 'fleet', 'schedule', 'weather', 'starlink',
  'navigation', 'flight_lookup', 'route_guide', 'route_compare', 'layover_compare', 'layover_planner',
] as const;
const actions = [
  'open', 'fullscreen', 'hubs', 'metar', 'fleet', 'traffic', 'filter_hub', 'filter_type', 'filter_phase',
  'radar', 'longhaul', 'starlink', 'filters', 'exit', 'search', 'compare_flights', 'compare_layovers',
  'check_connection', 'choose_connection', 'choose_tool', 'choose_airport', 'choose_route', 'choose_live',
  'choose_schedule', 'choose_aircraft', 'choose_lookup', 'check', 'watch_pair', 'one_stop', 'nearby',
  'select_type', 'explain_delay', 'radar_station', 'locate_plane', 'dashboard', 'flight', 'routes',
  'connections', 'news', 'submit', 'results', 'save', 'remove', 'share', 'watch', 'adjust',
] as const;
const surfaces = [
  'live_map', 'monitor_link', 'ops_monitor', 'live', 'search_palette', 'my_flights', 'fleet', 'schedule', 'weather',
  'starlink', 'site_header', 'hub_board', 'flight_page', 'route_page', 'compare_page', 'connections_page',
] as const;

export function trackFeature(
  feature: typeof features[number],
  action: typeof actions[number],
  surface: typeof surfaces[number],
) {
  // Keep runtime checks for JavaScript, generated markup and stale clients.
  if (!features.includes(feature) || !actions.includes(action) || !surfaces.includes(surface)) return;
  track('feature_used', { feature, action, surface });
}
