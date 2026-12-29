// A fixed historical comparison, not a forecast or a rolling feed. Reproduce with:
// SELECT origin, COUNT(*) FROM public.flight_history
// WHERE service_date BETWEEN DATE '2026-12-21' AND DATE '2026-12-27'
// AND on_dep_board AND flight_no ~ '^UA[0-9]+$' AND outcome IN ('operated', 'diverted')
// GROUP BY origin;
// One row per local service date, flight number, origin and destination.
// All nine airports had records on each of the seven dates.
export const departureWeek = 'December 21–27, 2026';
export const hubDepartures = {
  ord: 4284, den: 3701, iah: 3370, ewr: 2630, sfo: 2108, iad: 1928, lax: 1053, gum: 75,
  nrt: 83,
};
export const rankedHubs = Object.keys(hubDepartures)
  .filter((key) => key !== 'nrt')
  .sort((a, b) => hubDepartures[b] - hubDepartures[a]);
