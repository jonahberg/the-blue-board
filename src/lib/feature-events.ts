import { track } from './track.js';
import { searchChoice, searchSignal } from './search-resolution';

// All three dimensions are fixed labels. No caller-supplied properties, IDs,
// text, flight numbers, airport codes, dates or URLs cross this boundary.
const features = [
  'fleet_guide', 'watch', 'ops_monitor', 'map_filters', 'map_layers', 'airborne_history', 'flight_detail', 'brief',
  'trip_tools', 'search', 'connection', 'recovery', 'fleet', 'schedule', 'weather', 'starlink',
  'navigation', 'flight_lookup', 'route_guide', 'route_compare', 'layover_compare', 'layover_planner',
] as const;
const actions = [
  'route_example', 'start', 'show_on_map', 'roster_search', 'filter_fleet', 'filter_operator', 'filter_new',
  'roster_sort', 'roster_toggle', 'board_window', 'board_all', 'show_ledger', 'show_roster',
  'airborne_list', 'live_map', 'aircraft', 'registry_aircraft', 'registry_live', 'registry',
  'watch_add', 'watch_remove', 'clear_all', 'expand', 'collapse', 'my_flights', 'alternatives',
  'inbound', 'chip', 'flight_page', 'open', 'fullscreen', 'hubs', 'metar', 'fleet', 'traffic', 'filter_hub', 'filter_type', 'filter_phase',
  'radar', 'longhaul', 'starlink', 'filters', 'exit', 'search', 'compare_flights', 'compare_layovers',
  'check_connection', 'choose_checker', 'weather', 'choose_connection', 'choose_tool', 'choose_airport', 'choose_route', 'choose_live',
  'choose_schedule', 'choose_aircraft', 'choose_lookup', 'check', 'watch_pair', 'one_stop', 'nearby', 'copy_message', 'copy_route', 'tomorrow',
  'nonstop_flight', 'one_stop_flight', 'nearby_flight',
  'select_type', 'explain_delay', 'radar_station', 'locate_plane', 'dashboard', 'flight', 'routes',
  'connections', 'news', 'submit', 'results', 'save', 'remove', 'share', 'watch', 'adjust',
] as const;
const surfaces = [
  'route_manual', 'route_link', 'route_history', 'route_static', 'route_retry',
  'watch_link', 'flight_sheet', 'fleet_guide', 'aircraft_dialog', 'watch_panel', 'keyboard', 'brief_sheet',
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
  if (feature === 'search' && surface === 'search_palette') searchChoice(action);
}

// These describe exposure, outcomes or time, never a deliberate click. Keep
// them out of feature_used so existing action trends remain comparable.
const signals = [
  'headline_visible', 'add_visible', 'quick_undo', 'compact_visible', 'registry_visible', 'quick_dismiss', 'airborne_loaded',
  'validation_missing', 'validation_invalid', 'comparison_loaded', 'comparison_empty', 'comparison_missing', 'comparison_error',
  'match_live', 'match_schedule', 'no_match', 'partial_coverage', 'no_coverage',
  'lookup_available', 'lookup_success', 'lookup_previous', 'lookup_empty', 'lookup_paused', 'lookup_error',
  'result_under_1s', 'result_1_to_3s', 'result_3s_plus',
  'visible', 'alternatives_visible', 'compare_visible', 'watch_added', 'shown_auto', 'shown_manual', 'shown_link',
  'result_safe', 'result_moderate', 'result_high', 'result_missed', 'result_disrupted',
  'stale_gate', 'missing_arrival', 'missing_departure', 'missing_both',
  'result_insufficient', 'result_unmatched', 'result_outage',
  'visible_1m', 'visible_5m', 'visible_15m', 'visible_60m', 'fullscreen_entered',
] as const;

export function trackSignal(
  feature: typeof features[number],
  action: typeof signals[number],
  surface: typeof surfaces[number],
) {
  if (!features.includes(feature) || !signals.includes(action) || !surfaces.includes(surface)) return;
  track('feature_signal', { feature, action, surface });
  if (feature === 'search' && surface === 'search_palette') searchSignal(action);
}

// Use the boolean returned by WatchProvider, which reconciles cross-tab
// changes before the toggle. A click on a link is not a watch addition.
export function trackWatch(
  added: boolean,
  surface: 'schedule' | 'my_flights' | 'watch_panel' | 'aircraft_dialog' | 'flight_sheet',
) {
  trackFeature('watch', added ? 'watch_add' : 'watch_remove', surface);
}
