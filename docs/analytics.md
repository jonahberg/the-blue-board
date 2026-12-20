# Reading usage in Vercel

In the Vercel project, open **Analytics → Web Analytics → Events** and select
**feature_used**. Pick a date range that starts after this release. Filter by
**feature** for the tool, **action** for what happened and **surface** for where
it happened. Keep dates and traffic filters the same when comparing counts.
The dashboard only shows events it has received. Custom event availability
and property limits depend on the Vercel plan.

| Question | Feature | Action | Surface |
| --- | --- | --- | --- |
| Where do people start? | `navigation` | Destination such as `routes` or `flight` | `site_header` |
| How often do people open the operations monitor? | `ops_monitor` | `open` | `live_map` for the button or `monitor_link` for More, bookmarks and shared links |
| What do viewers explore? | `ops_monitor` | `hubs`, `traffic`, `metar`, `fleet`, `fullscreen` | `ops_monitor` |
| Which map filters get used? | `map_filters` | `filter_hub`, `filter_type`, `filter_phase` | `live_map` or `ops_monitor` |
| What do people pick from search? | `search` | `choose_route`, `choose_connection` and other result types | `search_palette` |
| Do people check a connection and save the pair? | `connection` | `check`, `watch_pair` | `my_flights` |
| Which backup tools get used? | `recovery` | `open`, `one_stop`, `nearby` | `my_flights` |
| Which comparisons show results? | `route_compare` or `layover_compare` | `submit`, `results` | `route_page` or `compare_page` |
| Do people save route comparisons? | `route_compare` | `save`, `remove` | `route_page` |
| Do people experiment with layovers? | `layover_planner` | `adjust` | `connections_page` |
| Do people open flight details from departure boards? | `flight_detail` | `open` | `hub_board` |
| How often do people submit a flight lookup? | `flight_lookup` | `submit` | `flight_page` |

## Comparing weeks

Use the same seven days of the week for each comparison. Compare the number
of monitor opens per 100 Live tab opens and the number of submitted checks per
100 checker opens from the trip panel. Other paths lead into the checker, so
read both as activity trends. Split desktop and mobile when evaluating layout
changes. In the monitor, Hubs is the default and only explicit panel presses
count. A fullscreen press is a request. The browser may decline it.

## Reading the counts

- Each deliberate action can count again. A planner adjustment counts once per
  page load to keep a single slider drag from producing dozens of events.
- A comparison submission has passed validation. Results count when the tool
  displays the comparison, which may include incomplete coverage. The route
  tool skips automatic page loads, history restores and clock updates.
- For example, 80 results against 100 submissions means 80 displayed comparisons
  per 100 submissions. Canceled requests, repeated actions, blocked events and
  coverage gaps affect this ratio. Counts cannot establish which visitors
  completed both steps. There is no event history tied to a saved trip.
- Use the existing `tab_open` and `hub_view` events for dashboard discovery.
  Each tab or Schedule hub counts once per page load. Use `support_open` and
  `support_click` by placement for donations. Confirm payments with the
  payment processor.

## Privacy and verification

The three properties accepted by [feature-events.ts](../src/lib/feature-events.ts)
are fixed labels. Never pass a query, URL, airport, flight, tail number, date,
message, email or identifier. The helper adds no cookies or storage.

[analytics-privacy.js](../public/analytics-privacy.js) registers Vercel’s
`beforeSend` filter ahead of the analytics script. It removes the query and
fragment from the analytics URL and groups numbered flight pages under
`/flight`. Public guide paths remain visible. This filter applies to the
analytics URL field. It cannot redact the original hosting request or HTTP
headers.

To check a deployment, open the browser network panel and filter for
`_vercel/insights`. Compare a route once. Inspect the custom events for the
three fixed labels and a query-free URL. Reload the same link and check that
the automatic lookup produces no new submission. Browser blockers and the
deployment’s analytics settings may prevent requests.

- [Vercel custom events and dashboard](https://vercel.com/docs/analytics/custom-events)
- [Vercel URL redaction](https://vercel.com/docs/analytics/redacting-sensitive-data)
