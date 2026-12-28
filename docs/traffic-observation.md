# Private traffic operations

Open `/api/ops/traffic` over HTTPS with username `board` and the production-only
`BOARD_TRAFFIC_PASSWORD` from Vercel. Generate at least 32 random bytes, encode
as base64url and rotate by redeploying. Never use the cron secret. Use a private
browser window and close it to clear HTTP Basic credentials. No password in links.
The data response requires the same credentials and never enters the offline cache.

## Collection

Apply `sql/traffic_observation.sql` once before deployment. Only the service role
can record or read counters. A production-only writer uses the existing server
Supabase environment, runs outside the response path and times out after 1.6s.
Only 15-minute counts are stored, with opportunistic pruning of buckets older than
seven days. No cookies, raw referrers, addresses, browser strings or new tracking
IDs are collected by this feature. The new detector keeps at most eight addresses
per route in memory, expires them after 90 seconds on the next check, and does
not export them. Platform logs and existing spend controls have their own policies.

Page counts include navigation requests observed by the routing middleware,
even if a later handler rejects the request. They are neither sessions nor total
CDN requests. Static bundles and the map polling feed are outside observation.
A profile match alone is weak evidence. Named agents are self-declared. Check
verified bots and aggregate edge counts in Vercel before drawing conclusions.
Only suspected traffic contributes public flight and registration identifiers
to rankings. Compare public page availability, search traffic and answer engine
referrals against analytics separately. Unknown includes ordinary private browsers.

Summary and live-position estimates follow the recent-flight tariff in
[FR24's documentation](https://fr24api.flightradar24.com/docs/credit-overview/).
Consult the account for invoices. Cost counters use UTC days independently of
the selected window. Shared-call savings exclude policy denials. Concurrent
work is shared only within one running instance after request validation.
Use `BOARD_SHARE_PAID=off` to disable and `BOARD_TELEMETRY=off` to stop collection.

## Sustained bursts at the existing paid lookup guard

The initial three admissions expire after 90 seconds. To avoid admitting
another three on every cycle of a continuous sweep, also retain the latest
target for up to eight distinct addresses per paid route in process memory.
Include denied arrivals. Discard samples at 90 seconds on the next eligible
request. No addresses leave the process. Only the two existing desktop
profiles qualify. A new admission during a rolling window of five or more
addresses across four or more distinct subjects gets the existing stored-only
response, recorded as `guard-sweep`. Active same-origin lookups and returning
Watch hints bypass the check. Cached data, schedule refreshes, public pages,
discovery and the live feed are unchanged.

This reduces paid calls during sustained rotation. It cannot stop cold starts,
other browser profiles or static downloads. Check `guard-sweep`, upstream calls
and credit estimates alongside real-user failures. To restore the original
admission behavior, set `FR24_SWEEP_GUARD=off` and redeploy. This does not
enable or modify the separate `BOARD_TRAFFIC_MODE` experiment.

## Review after at least 48 hours of production observation

Use the dashboard or the service-only `select public.board_traffic_report(48)`.
Compare candidate volume and recurring bursts against Vercel traffic, named
and verified crawlers, normal and returning Watch flows, deep links, public
flight pages, HTML and Markdown, sitemaps, upstream errors and quota pressure.
Inspect activity conflicts and disabled or missing collection before interpreting
zeros. Check browser tests on a phone and desktop. Escalate 402s, sustained 429s,
5% failures with five or more errors, or 80% of the configured daily reference.

No automatic promotion. Leave `BOARD_TRAFFIC_MODE` unset unless the review
shows recurring high-confidence automated paid requests, without credible
real-user or discovery impact. If evidence is sparse or inconclusive, keep
observing. A reviewed production change to `enforce` plus redeploy is required.
Only uncached paid lookups are eligible. New rules never gate HTML, Markdown,
public data, schedule refreshes or the live map. Remove the setting and
redeploy to roll back just the new rule. The original guard stays independent.
