# Reading usage in Vercel

In the Vercel project, open **Analytics → Web Analytics → Events** and select
**feature_used** for interactions or **feature_signal** for exposures and
outcomes. Use production and full days after the relevant deployment.
`feature_used` began December 20, 2026. The new actions and signals start
with the flight actions release and have no historical backfill. Filter by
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

## Measuring guides, search and Schedule

Use complete days after deployment. Split phone and desktop traffic and
report unique event visitors alongside repeat counts. The compact layout
uses viewport width, which can differ from the analytics device category.
The following ratios use events per 100 opportunities. They cannot link
separate events to one person.

| Question | Numerator | Denominator and guardrail |
| --- | --- | --- |
| Do guide readers reach live flights? | `fleet_guide / airborne_loaded` on `fleet` | `fleet_guide / visible` on `fleet_guide`. Also check `airborne_list` taps and registry taps per guide pageview. |
| Does a fallback lookup find a flight? | `search / lookup_success` | `search / lookup_available` on `search_palette`. Compare live selections per visible palette and the local timing buckets below. |
| Do people open compact row details? | `flight_detail / open` on `schedule` | `schedule / compact_visible` on `schedule`. Check flight-page taps and `quick_dismiss` per row open separately. |
| Do people use an available Watch button? | `watch / watch_add` on `flight_sheet` | `watch / add_visible` on the same surface. Read `quick_undo` per add separately. |

The new counts below are **feature_signal** unless marked as actions.

- **Fleet** counts a fresh, nonempty airborne list after a matching
  same-origin type guide referral. Missing referrers undercount loads.
  The page checks the referrer locally and sends only fixed labels.
- **Search** reports one settled flight-number outcome after 500 ms in an
  open palette. `match_live` and `match_schedule` require exact matches.
  `no_match` requires current, healthy departure data from all preload hubs.
  `partial_coverage` and `no_coverage` describe limited or absent boards.
  None establishes network-wide availability. For settled exact matches,
  `result_under_1s`, `result_1_to_3s` and `result_3s_plus` group time
  from last edit to the local answer, excluding the reporting delay.
  Fast selections can precede that sample.
  `lookup_available` counts the fallback offer after 500 ms or on a
  quicker tap, including while departures load. Only a lookup selected
  from that offer can report `lookup_success`, `lookup_previous` (historical
  leg), `lookup_empty`, `lookup_paused` or `lookup_error`. Cancelled requests
  can have no outcome. The `choose_lookup` action includes other lookups.
- **Schedule** counts a visible compact board with an actionable row.
  A board switch can count again. `quick_dismiss` means closing a sheet
  opened from a row in under three seconds. It cannot establish intent.
- **Flight sheet** counts the visible Watch button only when adding is
  possible. `quick_undo` means removing an addition in the same open sheet
  within ten seconds. `flight_detail / expand` and `collapse` are explicit
  actions. Automatic returns to the map do not count.
- **Brief** counts `headline_visible` after five seconds on narrow Live
  screens. Exclude this from full brief counts. Emergency text is excluded.
- **Route comparisons** use `comparison_loaded`, `comparison_empty`,
  `comparison_missing` (no archive) or `comparison_error` by surface.
  Separate `route_manual`, `route_link` (prefilled), `route_history`,
  `route_static` and `route_retry`. Midnight refreshes and superseded loads
  do not count. Existing `submit` and `results` remain manual.
- **Connections** count the first edit, swap or check per mounted checker
  as a `start` action. Separate `validation_missing` and
  `validation_invalid` from validated checks and automatic refreshes.
- **Starlink** separates `show_on_map` from `locate_plane`. Other actions
  cover roster search starts, sorting, filters, aircraft, board windows,
  roster expansion and jumps to the ledger or roster.

## What to measure after the flight actions release

Read **feature / action** below with the same device and surface filters on
both sides. For example, select `feature_used`, filter `feature=watch` and
`surface=flight_sheet`, and read `watch_add` under action. Divide its events
by `feature_signal` events filtered to `flight_detail / visible` on the same
surface and multiply by 100. In the aggregate API the dimensions are
`eventData/feature`, `eventData/action` and `eventData/surface`.

| Decision | Count in feature_used | Compare with feature_signal |
| --- | --- | --- |
| Keep Watch beside the flight number? | `watch / watch_add` and `watch_remove`, separately on `flight_sheet` | `flight_detail / visible` on `flight_sheet` |
| Which flight actions earn space? | `flight_detail / check_connection`, `compare_flights`, `alternatives`, `inbound` | Sheet headers for overall reach. For route actions use `compare_visible` and `alternatives_visible` respectively, after the schedule lookup settles |
| Are fleet guides useful beyond reading? | `fleet_guide / airborne_list` | `fleet_guide / visible` counts a current, populated list link once per page. Use type guide page views for other links |
| Is the smaller mobile strip working? | `trip_tools / search`, `my_flights`, `expand`, `collapse` on `live` | `trip_tools / visible` for strip actions. Use Live tab opens for expansions when the strip is hidden |
| What do people choose in search? | `search` by action on `search_palette` | `search / visible` on `search_palette` |
| Can people check a trip? | `connection / check` on `my_flights` | `connection / visible` for the checker heading. Compare visible outcomes with validated checks |
| Are backups useful? | `recovery / one_stop`, `nearby`, `tomorrow`, flight links and copy requests | `recovery / shown_auto`, `shown_manual`, `shown_link` count expanded headers by opening reason. They do not establish availability |

- **Schedule and watches.** A Schedule row opening a sheet is
  `flight_detail / open`. Its number linking to a standalone page is
  `flight_detail / flight_page`. For historical comparisons, use Schedule
  tab opens as a proxy when compact board exposures are unavailable.
  Watch toggles use the resulting state on `schedule`,
  `flight_sheet`, `aircraft_dialog`, `my_flights` and `watch_panel`. Clearing
  the list counts once. A flight page Watch click is `flight_detail / watch`.
  A new addition via a watch link is separately `watch / watch_added` on
  `watch_link`. Saving a checked pair is one `connection / watch_pair`.
- **Search.** Header, monitor and keyboard launches are `search / open`.
  The trip panel launch is `trip_tools / search`. In the palette,
  `choose_checker` selects the generic checker, `check_connection` seeds
  one flight and `choose_connection` seeds two. Other shortcuts include
  `flight`, `alternatives`, `compare_flights`, `compare_layovers`, `connections`
  (test a delay), `weather`, `fleet` and `starlink`. Use these only to describe
  selections. Route links can display a comparison without a new submission.
- **Fleet guides.** Split `live_map`, `flight`, `aircraft`, `hubs`, `fleet`,
  `starlink`, `registry` and `registry_aircraft`. Public type guide paths
  identify the page. A stale or empty count offers no live-list link.
- **Checks.** Manual verdicts emit `result_safe`, `result_moderate`,
  `result_high`, `result_missed`, `result_disrupted` or `result_insufficient`.
  Separate `result_unmatched` (including unverified legs) and `result_outage`.
  Automatic watch refreshes do not count as manual checks. An explicit
  recovery expansion is `open`. A request to copy an agent note is
  `copy_message` or `copy_route`, regardless of clipboard success. Links to
  alternatives use `nonstop_flight`, `one_stop_flight` and `nearby_flight`.
  None of these records a reservation, rebooking or message delivery.
- **Brief and monitor.** `brief / visible` requires the ready headline in
  view for five continuous seconds in the sidebar or sheet. `open` and
  `chip` are separate deliberate actions. Monitor milestones `visible_1m`,
  `visible_5m`, `visible_15m` and `visible_60m` each fire at most once per
  active visit, with background time paused. Compare each to monitor opens
  separately. `fullscreen_entered` confirms actual entry. These are display
  signals and cannot establish attention or reading time.

Visibility requires at least half of the observed element in the viewport
of a foreground tab for one continuous second, except for the brief.
Dashboard dialogs pause underlying exposure checks. A new mount, selection
or result can count again. Refreshing a stable view does not create a new
impression. Quick taps can precede the threshold. Blockers and unsupported
observers can suppress counts. Ratios are events per 100 opportunities and
may exceed 100. For reach use event visitors divided by relevant page or tab
visitors. For depth divide events by visitors to that same event. Never sum
visitor counts across actions or devices, infer a person's path or claim a
conversion or retention rate from aggregates.

## Comparing weeks

Use the same seven days of the week for each comparison. Compare the number
of monitor opens per 100 Live tab opens and the number of submitted checks per
100 visible checker headings. Read both as activity trends. Split desktop and mobile when evaluating layout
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

For manual QA, add `bb_qa=1` to the initial query of **each document**
before loading it. That document suppresses analytics pageviews and events,
even after a dashboard URL rewrite. WebDriver sessions are also suppressed.
The flag does not persist across page loads. Untagged manual tests can
still appear in production data.

To check a deployment, open the browser network panel and filter for
`_vercel/insights`. Compare a route once. Inspect the custom events for the
three fixed labels and a query-free URL. Reload the same link and check that
the automatic lookup produces no new submission. Browser blockers and the
deployment’s analytics settings may prevent requests.

- [Vercel custom events and dashboard](https://vercel.com/docs/analytics/custom-events)
- [Vercel URL redaction](https://vercel.com/docs/analytics/redacting-sensitive-data)

### Flight discovery and connection checks

On aircraft guides, `fleet_guide / route_example` records a click from a dated route example to a numbered flight page. The existing live list actions stay separate. On manual connection checks, visible insufficient results can also record a reason (`stale_gate`, `missing_arrival`, `missing_departure` or `missing_both`). These are diagnostic events for the same result. Count the verdict once, without adding the reason to totals. Neither event includes a flight number, airport, date or itinerary.
