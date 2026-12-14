# The ops brief ("Right now")

**Status:** built, server (v1.24.0) and UI (v1.25.0), tuned after its first live morning (v1.25.1) and its first live evening (Nov 12 2026: programs away from the hubs, plain words, healthy days, plan days) · **Date:** 2026-11-10 · **UI:** the row under the header on every tab, open in the Live sidebar at `lg`+, the brief sheet everywhere else (`shell/Ticker.tsx`, `features/BriefPanel.tsx`, `features/BriefSheet.tsx`; reads `GET /api/brief`)

A short written read of United's operation right now, shown to every visitor in the row under the
header (and open in full in the Live sidebar on a wide screen). Every sentence carries the facts it came from, so the UI can show each one as a chip that links
to the hub, row or filter behind it. The model writes the prose; code decides what it may say, checks
what it said, and writes the brief itself whenever the model can't.

```
United is running smoothly this afternoon.
- All seven United hubs reporting so far today are at 85% on time or better.  [otp.floor]
- The FAA says ground stops are possible tonight at Newark until 9:00 PM ET and Boston until 7:30 PM ET. Neither is in effect.  [faa.planned.EWR] [faa.planned.BOS]
- 630 United flights are in the air, 280 of them with Starlink.  [air.starlink]
Written from 21 live facts and checked against them.
```

## Pipeline

| step | where | what |
|---|---|---|
| timer | `api/cron/brief.ts` (`*/10 * * * *`, maxDuration 90) | One generation serves every visitor. Nothing is generated per request. |
| collect | `api/_brief-collect.ts` | The site's own CDN-cached endpoints and one `airborne_samples` read, plus, only when the count in the air is 25% or more below usual, eight `flight_history` counts of the day's schedule. See [Zero new upstream spend](#zero-new-upstream-spend). |
| facts | `src/lib/brief-facts.js` | Payloads in, facts out. Pure; `nowMs` is passed in. |
| gate | cron | Nothing is published unless **both** `/api/irops` and `/api/faa` answered **and** at least 3 hubs have an on-time figure (`BRIEF_MIN_HUB_READINGS`, counted from `collection.hubReadings`, not from the facts: on a healthy day most hubs' own facts are not sent). A calm brief written without the FAA picture, or without on-time evidence, would be a lie. |
| skip | cron | sha256 of the jitter-rounded material facts. Same hash as the latest brief **and** that brief is under 60 min old **and** its stored tone is still the computed one → no new brief; the run stamps `checked_at` and stops. |
| generate | `api/_brief-model.ts` + `src/lib/brief-prompt.js` | Claude Haiku 5.5 through the Claude API, after the brief's own daily spend cap says yes. |
| verify | `src/lib/brief-verify.js` | Every claim checked against the cited facts. Failing items dropped. |
| fallback | `src/lib/brief-template.js` | Invalid JSON, a failed call, the cap, a switch, or no surviving item → the template brief, `source: 'template'`. |
| store | `api/_brief-store.ts` → `ops_briefs` | Brief, all facts, hash, tone, source, model, tokens, cost, verifier report, collection report. |
| serve | `api/brief.ts` | Latest brief plus only the facts it cites. CDN-cached 60 s. |
| retain | cron, once an hour | Briefs older than 90 days, deleted in primary-key batches (300 × 4 max per run). |

## Zero new upstream spend

The cron reads exactly what visitors and the existing crons already cause to be fetched, through the
same CDN cache entries:

| request | cache | upstream on a miss | metered? |
|---|---|---|---|
| `/api/irops` | `s-maxage=900` | `/api/schedule` ×9 with `officialFallback=0&providerFallback=0&scraperFallback=0` — its own CDN key, **not** the warm cron's (which adds `providerFallback=1&forceRefresh=1` and is `no-store`); it reads the boards the cron and visitors' loads last wrote to the shared memory and Supabase snapshot tiers, and can never refresh one itself | **no**: `providerFallback=0` keeps AeroDataBox off (`api/schedule.ts` `allowProviderFallback`), `officialFallback=0` keeps the paid FR24 API off |
| `/api/faa`, `/api/nas` | `s-maxage=300` | `nasstatus.faa.gov` (free) | no |
| `/api/metar?ids=KEWR,KIAH,KORD,KDEN,KSFO,KLAX,KIAD,RJAA,PGUM` | `s-maxage=300`, warmed every 5 min by `refresh-metar` with this exact query | each hub's shared copy (`api/_metar-shared.ts`, saved by `refresh-metar` every run) when it is at most 6 min old, else `aviationweather.gov` (free) | no |
| `/api/fr24-feed?airline=UAL` | `s-maxage=15` (the Live tab polls it every 30 s) | the free public FR24 feed | no |
| `/api/starlink-data?fields=roster` | the dashboard's boot fetch; kept 1 h per warm instance | Supabase snapshot / `unitedstarlinktracker.com` (free) | no |
| `/data/fleet.json` | static asset; kept 6 h per warm instance | none | no |
| Supabase `airborne_samples` | — | 7 primary-key range scans of ±10 min, ~2 rows each | no |
| Supabase `flight_history` (v1.31.3) | — | only when the count in the air is 25% or more below usual: 8 count-only requests in parallel (today's four hours and the same clock time on each of the previous 7 days), `on_dep_board`, `service_date` bounded a day either side (BRIN), `sched_dep` ranged; 4 s for all eight; ~0.6 s each on the Nov 2026 table (`sql/024`, not applied, is the index that would make them cheap) | no |

Every request sends `Accept: application/json`: every response varies on `Accept` (`vercel.json`), so
a different header is a different cache entry. No code path in the brief imports
`api/_schedule-aerodatabox.ts`, `api/_official-fr24.ts` or the scraper transport. The only new spend
is the model call itself, behind its own cap.

## Fact catalogue

Each fact is `{ id, kind, hub?, statement, values, at, link }` publicly, plus `severity` (0–100,
ordering), `toneFloor` and `material` (the hash input) internally. `values` lists every surface form a
sentence may use: numbers as printed (`"85%"`, `"630"`), clock times on the airport's own clock with a
zone (`"9:00 PM ET"`), airport codes and every name that stands for them (`"ORD"`, `"Chicago O'Hare"`,
`"O'Hare"`, `"Chicago"`), and cause words (`"thunderstorms"`, `"low clouds"`).

| id | kind | from | statement (example) | tone floor |
|---|---|---|---|---|
| `otp.<HUB>` | otp | `/api/irops` `hubMetrics`, `serverOtpFromMetrics()` (the hub strip's number). **On a day every hub with a figure is at or above 80%, sent only for a hub with an FAA program in effect, and for the lowest hub when it is an outlier**: at least 8 points below the next-lowest (`BRIEF_OUTLIER_GAP_PTS`) and under 85% (`BRIEF_OUTLIER_UNDER_OTP`); then it reads "Chicago O'Hare (ORD) is at 80% on time so far today (460 departed), behind the other hubs, which are at 89% or better.", is calm, severity 15, never material, and `otp.floor` reads "The other six United hubs reporting so far today are at 89% on time or better." (the others are in `collection.skipped`: "the on-time summary covers it") | Chicago O'Hare (ORD): 91% of departures so far today left within 30 minutes of schedule (410 departed). / … 75% of departures yesterday … (360 departed); today's figures are not in yet. | <50% **today** disrupted; <70% **today** impairs the hub (calm alone); yesterday's reading does neither |
| `otp.min` | otp | same, only when the lowest hub is under 80% (`BRIEF_HEALTHY_HUB_OTP`): which healthy hub is lowest is not news | Of the seven United hubs reporting so far today, Los Angeles (LAX) is lowest at 75% on time. | calm |
| `otp.floor` | otp | same, when no hub is under 70%; names the lowest hub only when it is under 80% (its `link` is that hub's board either way). "Reporting so far today" / "reporting yesterday" when every board agrees, plain "reporting" when they do not: true when Tokyo Narita and Guam have too few departures yet | All seven United hubs reporting so far today are at 85% on time or better. / … at 75% on time or better; Los Angeles is the lowest. | calm |
| `otp.soft` | otp | same, when some are | Two of the seven United hubs reporting so far today are under 70% on time: Houston (62%) and Newark (55%). | watch when two or more are soft on today's boards, else calm |
| `net.index` | network | `/api/irops` `score`, `indexHubs`, `IROPS_MINOR_AT`/`IROPS_SIGNIFICANT_AT`; left out when boards in the index more than 3 h behind hold over a quarter of its departures (`BRIEF_INDEX_MAX_STALE_SHARE`) | The network disruption index, which weighs cancellations, long delays and diversions among the departures due so far at United's hubs, is 17.3, in the normal range (under 20). With hubs left out of the index (Dec 2026): "…at United's hubs, not counting hubs still on the previous day's boards, is 4.1, …" (the rule, never the hubs' names: a brief is reused for up to an hour, and which hubs are left out changes). ("Network disruption index" is the measure's name on the page.) | significant → disrupted; minor → calm on its own (Nov 22 2026: an ordinary evening; it counts beside one impaired hub at 30 or more, through `net.status`) |
| `net.status` | network | `networkStatus()` (`src/lib/ops-health.js`, the strip's chip) over `networkInputs()` (`src/lib/hub-health.js`): the same gated readings, board days, FAA index, index and cancellation rates the strip passes | The network status, which combines … , is "Smooth Ops". | minor → watch, significant → disrupted (since Nov 22 2026 minor is the breadth rule, Tone below) |
| `cxl.confirmed` | cancellations | `cancellations` (confirmed only); **not built under 5** (`BRIEF_MIN_CONFIRMED_CANCELLATIONS`; `collection.skipped`: "1 confirmed (under 5), not news"). "today"/"yesterday" when boards holding 95% of the departures agree | 12 United departures from its hubs are confirmed canceled today. | calm |
| `cxl.<HUB>` | cancellations | per hub, when ≥ 3 confirmed and the board is no more than 3 h behind (see Floors and freshness) | Houston (IAH) has 12 confirmed cancellations among its 447 departures today. | ≥10% today impairs the hub (calm alone) |
| `faa.active.<CODE>.gs` / `.gdp` | faa | `/api/faa` programs: hubs, plus other airports we can name and put on a clock (`AIRPORT_TZ`). Away from the hubs: the **3 most severe** (`BRIEF_MAX_NON_HUB_PROGRAMS`; ground stops first, then the longest average delay on 15-minute steps), severity 9 (stop) / 8.6 (delay program), below every fact about a hub worth a line (a hub's cancellations are 10) and above calm filler; one past its listed end is dropped. The end time carries its day when it is not later today or tonight ("until 2:00 PM ET tomorrow") | The FAA has a ground stop in effect for flights heading to Newark (EWR) until 8:30 PM ET, because of thunderstorms. Those flights are held at their departure airport. … (a stop or delay program holds flights **bound for** the airport, at the airports they leave from; that airport's own departures are not what it holds) | ground stop at a hub: disrupted; ground delay program at a hub: impairs the hub (calm alone since Nov 22 2026; two hubs make a watch); **elsewhere: calm** (Nov 2026: the header's network status counts hub programs only) |
| `faa.active.<HUB>.closure` | faa | hubs only, and only a whole-airport closure: nightly curfews (`DLY`, `HHMM-HHMM`), PPR/transient-GA restrictions and runway/taxiway-only NOTAMs are screened out (`isWholeAirportClosure`), also from the FAA index `networkStatus()` reads | The FAA lists Newark (EWR) as closed. | disrupted |
| `faa.active.<HUB>.dep` / `.arr` | faa | hubs only | The FAA reports departure delays of 31 to 45 minutes at Houston (IAH), because of thunderstorms. | calm; impairs the hub when the reported lower bound is 45 minutes or more |
| `faa.active.count` | faa | hub GS/GDP/closures | No FAA ground stop or ground delay program is in effect at any United hub. / 1 FAA program affects a United hub: a ground stop for flights into Newark. | a ground stop or closure at a hub: disrupted; ground delay programs only: watch at two or more hubs, calm at one (Nov 22 2026) |
| `faa.active.other` | faa | only when more than 3 programs are in effect away from the hubs: the ones not sent one by one | The FAA also has 2 more programs in effect at other airports: a ground delay program for flights into Philadelphia and a ground delay program for flights into Washington Reagan. | calm |
| `faa.planned.<CODE>` | faa_planned | `/api/nas` operations plan (`UNTIL`/`AFTER`/`HHMM-HHMM` Zulu). Resolved **forward from the plan's own date** (`adv_date` in its advisory link; `resolvePlanHhmm`), not to the nearest occurrence: the evening plan's "AFTER 1500" is tomorrow morning. A time not later today or tonight on the airport's clock carries its day in the statement **and in its value** ("tomorrow 10:00 AM ET"); a window that has ended is not sent; an `AFTER` already past reads "since". At a hub, a window that opens on a later local day (`later: true`) ranks below every fact about now (severity 0.5) | The FAA's operations plan says a ground stop or ground delay program is possible for flights into Newark (EWR) tomorrow after 10:00 AM ET. It is not in effect. | calm (Nov 22 2026: nothing possible sets the tone). A hub's later today (or tonight) keeps its severity and its place in the change key; tomorrow or later ranks last and is never material (Nov 12 2026: the next day's plan set the evening to Watch) |
| `faa.planned.count` | faa_planned | same | The FAA's operations plan lists 2 possible or planned programs for later. None of them is in effect now. | calm |
| `wx.<HUB>` | weather | `/api/metar`, `computeOpsImpact()`; only hubs whose impact is not normal and that have a condition to name (a caution from low cloud over mist or haze alone has none, and is skipped) | Newark (EWR) weather: low visibility, thunderstorms, heavy rain and wind gusting to 34 knots, enough to slow arrivals and departures. (caution: "which can cause minor delays"; severe: "enough to slow arrivals and departures significantly") | calm (Nov 22 2026: weather alone never sets the tone; warning/severe still joins the change key and names the hub) |
| `wx.summary` | weather | same | Weather is not affecting operations at any of the 9 United hubs with a current report. | calm |
| `air.total` | airborne | live feed, `isOnGround()` complement (the Live stat bar) | 630 United flights, including United Express, are in the air right now. | calm |
| `air.starlink` | airborne | live feed × Starlink roster × fleet match (`makeIsStarlinkFlight`'s rule) | 280 of the 630 United flights in the air have Starlink Wi-Fi. | calm |
| `air.normal` | airborne | `airborne_samples`, median of the same clock time on the previous 7 days (≥ 3 days needed); at 25% or more fewer, also the day's schedule (`flight_history`, `src/lib/brief-schedule.js`) | The 702 United flights in the air are 11% fewer than usual for this time of day: … the median at this hour was 790. On a light-schedule day: … That is in line with a lighter schedule today: about 30% fewer departures were scheduled from United's hubs over the past four hours than usual. | calm; **watch at 35% fewer than expected, disrupted at 45% fewer** when the expected count is 100 or more (v1.31.1; expected = the usual × the schedule's factor since v1.31.3: min(1, scheduled ratio + 0.10), the 0.10 tapering to nothing between a ratio of 0.90 and 0.70 since v1.34.1) |
| `flow.<HUB>.arrivals` / `.departures` | flow | Enhanced Radar `operations.flow` (from FAA data); [radio](#air-traffic-control-radio-enhanced-radar), off by default | Enhanced Radar, from FAA data, reports Newark (EWR) arrivals: a planned rate of 36 an hour, 26 landed in the last hour and 39 scheduled in the next hour, more than the planned rate allows. | calm |
| `flow.<HUB>.runways` | flow | Enhanced Radar `operations.runways` | Enhanced Radar reports Newark (EWR) landing on runway 22L and taking off from runway 22R. | calm |
| `radio.<HUB>.<id>` | radio | each Enhanced Radar `critical` / `notable` observation under 2 h old (max 3 per hub): time, the API's tags and runways as values; the **sanitized** title as `quote` only | Heard on Newark (EWR) air traffic control frequencies at 5:29 PM ET, in Enhanced Radar's model-written summary, which can contain mistakes: "GLS approach out of service". | calm (never sets the tone) |

A planned program at an airport that is **not** a United hub (and the count, when every planned program is one) has severity 0: it is the last fact the model reads and the template never picks it. Prompt rule 4 has the model put them last, in one item, or leave them out.

**Order (Nov 2026).** The model reads the facts most severe first (`orderFacts`), which puts every
fact about United's hubs worth a line (severity 10 or more) above a program in effect away from the
hubs (8.2–9), and that above calm filler (5 or less). On a calm day the on-time summary leads: with
nothing wrong at the hubs, the brief opens by saying so. `tests/brief-facts.test.js` checks the order
on every fixture's user message.

**Floors and freshness.** A hub needs ≥ 25 operated departures (`BRIEF_MIN_OPERATED`, the client's
own floor) for any on-time fact. Its board must be no more than 3 h behind (`BRIEF_MAX_BOARD_AGE_MS`)
for its on-time and `cxl.<HUB>` facts; live boards run 1–3 h old, so the strip's 60-min stale constant
would drop most of them. Since Nov 22 2026 these are the gates of the **network level** on both
sides (`networkReadings` in `src/lib/hub-health.js`): the strip's network chip and the fallback ticker
count only the server's `/api/irops` readings with 25+ departed on a board no more than 3 h behind,
never a visitor's own loaded boards, so it reads the brief's level (each hub's own chip still shows
its figure from 5 departed). With no `/api/irops` answer there are no gated readings: the network
chip does not say "Smooth Ops" without them, and still shows a hub ground stop or two hubs' delay
programs from the FAA picture alone (`networkLabel`). "Behind" is the board's **coverage gap** (`boardCoverageGapSec`,
`src/lib/hub-health.js`, carried on `/api/irops` as `coverageGapSec` with `boardDayEndSec`): the part
of the board's own day that passed after it was built. For today's board that is its age. Before 6 AM
local a hub's board is still yesterday's, and its statement says "yesterday". Which day a board is
comes from the board itself (`boardDayOffsetAt`: over once its `boardDayEndSec` has passed, else its
`boardDayOffset`, the hub's clock only for a payload that says neither), for the wording, the
impairment and the cancellation rates alike: a CDN copy of yesterday's final board read at 06:10 is
yesterday's (Nov 22 2026, review: the clock had called it "so far today" and set a false watch); a yesterday board built
after local midnight is final (gap 0) however old it is, and one built at 21:00 is 3 h behind (until
Nov 2026 the rule was plain age, which dropped every final yesterday board). `net.index` is left out
when boards more than 3 h behind hold over 25% of the index's departures (`BRIEF_INDEX_MAX_STALE_SHARE`;
flight-weighted, so NRT and GUM never silence it); `net.status` still reads the same index, so the tone
rules are unchanged. METARs older than 3 h are dropped. `collection.skipped` in the stored row lists
every fact left out and why.

**Reconciliation.** A planned program at an airport that already has one in effect is dropped (the
active fact says it; a "possible" beside it would contradict it). The FAA's free text (NOTAMs,
closure reasons with phone numbers) never reaches a statement or a value: causes go through an
allowlist (`faaCausePhrase`), and anything not on it is left out.

## Verification

`verifyBrief(candidate, facts)`, deterministic, in `src/lib/brief-verify.js`, with the claim extractor
in `src/lib/brief-claims.js`.

**One path to published text (Nov 12 2026).** Every sentence that can reach a visitor, whether it is
an item, the traveler note, the on-time summary standing in for a dropped item, or the template's
note replacing one that points the wrong way, goes through `finalizeSentence`. It applies the
verifier's rewrites in order (cutting "… is not a United hub", fixing day-word order, trimming a
repeated on-time definition, writing "one of those airports"), then validates **only the final
text**: claims against the facts that sentence cites, voice, markup, radio quotes, the hedge and
day-word rules, and its shape (at least 3 words, no dangling "and." or "; ."). Markup anywhere in
what the model sent drops the sentence even when a cut removed it. A rewrite that cannot be made
cleanly drops the sentence, and so does final text that fails; both are counted in
`report.rewritesRejected`. A replacement headline is checked by the same headline rules, and if even
the template's fails, a fixed headline that claims nothing is used. Every round-2 Haiku sample in
`tests/fixtures/brief-samples/` re-verifies unchanged. The same extractor reads both the sentence and the cited facts' `values`,
so "what a fact allows" and "what a sentence claims" are measured with one ruler.

1. **Shape.** Exactly `{ headline, tone, items, traveler_note }`, types checked, no extra keys. Fail →
   template (`invalid_shape`).
2. **Citations.** Every item cites at least one fact; every id exists (`unknown_fact_id:x`).
3. **Claims.** Every claim in the item must be allowed by the values of the facts **that item** cites:
   - clock times (`9:00 PM ET`, `9 p.m.`, `noon`, `0030Z`, `21:00`): same minute of day; a zone in
     the text must match the value's zone (`time_wrong_zone`); a time with no zone may match;
   - percentages (`85%`, `85 percent`) must match a percentage value; a bare number may repeat a
     percentage's figure, but a percentage is never built from a plain count;
   - numbers, digits or words (`630`, `1,204`, `17.3`, `seven`; "one" excluded as a pronoun);
     `hundreds` / `dozens` are ungroundable (`vague_quantity`);
   - flight numbers (`UA2809`, `United 2809`), runways (`22L`), fractions;
   - airports: any all-caps three-letter token not on a short acronym list (FAA, ATC, GDP, …), and every
     airport/city name in `src/lib/airports.js` plus hub synonyms; shared names (`Chicago`,
     `Washington`, `New York`, `Houston`, `Tokyo`) in the text pass when any airport they can mean is
     cited, but a shared name in a fact's values allows only that name (an EWR fact listing "New York"
     does not vouch for `LGA`);
   - causes (`thunderstorms`, `storms`, `wind`/`gusts`, `low clouds`, `fog`/`visibility`, `snow`, `ice`,
     `de-icing`, `rain`, `construction`, `heavy traffic`, `staffing`, `equipment`, `emergency`);
     `weather` passes when any weather cause is cited.
4. **Voice.** "we", "our", "us" → dropped (`first_person`). An item citing a `faa_planned` fact must
   hedge ("possible", "could", "not in effect", …) or it is dropped (`planned_not_hedged`). An item
   citing a `radio` fact must attribute it to what was heard ("tower", "controllers", "heard",
   "frequency", "crews", …) or it is dropped (`radio_not_attributed`): prompt rule 7, made checkable.
   A radio observation's own words may appear only as an **exact** double-quoted copy of the fact's
   sanitized `quote`, preceded in the same clause by a radio attribution ("tower", "approach",
   "ATC", "heard", "frequency"); only such a quote is exempt from the claim check. An altered or
   partial quote (`radio_quote_mismatch`), an unattributed one (`radio_quote_unattributed`) or an
   unbalanced quote mark drops the item. Markup or a URL drops any item (`markup_or_url`).
   A time whose cited fact carries its day ("tomorrow 10:00 AM ET") must keep the day in the
   sentence, or the item is dropped (`time_without_day:tomorrow 10:00 AM ET`, Nov 2026: "after
   10:00 AM ET" said at 8:20 PM ET read as past). An item citing any on-time fact may give the
   on-time definition ("within 30 minutes of schedule") even when that fact's values lack it.
5. **Limits.** At most 4 items; the rest are dropped (`over_item_limit`).
5a. **Healthy days (Nov 2026).** When every hub with a figure is healthy (`allHubsHealthy`: the
   on-time summary is there, the lowest-hub and soft-hub facts are not), an item that gives a single
   hub's on-time percentage (it cites an on-time fact, or a hub's on-time id that was not sent, states
   a percentage and names a hub whose own fact was not sent) is dropped
   in the same clause (`hub_on_time_on_healthy_day`, counted in `report.healthyHubOnTime`), and the on-time summary
   takes the first such item's place when no other item carries it (`report.summaryInserted`).
5b. **The on-time definition once.** After the first kept item that says "within 30 minutes of
   schedule", a later one has those words trimmed to "on time" (`report.trimmed`); only those words
   change, so nothing ungrounded can appear. Two more rewrites of the same kind (`report.trimmed`):
   "after tomorrow 1:00 PM ET" becomes "tomorrow after 1:00 PM ET" (`day_word_order`), and a
   traveler note naming three or more airports becomes "If you are flying to one of those airports,
   …", citations kept (`note_three_or_more_airports`).
6. **Headline.** Checked against the union of the **surviving** items' facts. Fails, runs past 14
   words, or calls the operation calm, smooth, quiet or "running normally" (word match) while the
   computed tone is not calm (`headline:calm_when_not_calm`) → replaced by the template headline
   (the report keeps the original); "the other hubs are running normally" is not read as calling
   the operation calm when every hub with a problem (on-time under 80%, an FAA program in effect,
   weather at warning or worse) is named before it. Its mirror (Nov 2026): a headline that names a stop or delay
   program away from the hubs (its airport, or on a calm day any program wording) before anything
   about United's own condition ("United", the hubs, a calm word, a hub's name) is replaced too
   (`headline:leads_with_non_hub_program`). On a calm night, a headline that leads with something only
   possible tomorrow (a future word, or an airport only tomorrow's possible programs name, before
   anything about now) is replaced (`headline:leads_with_tomorrow`). The calm words include "run(s)
   normally" and "hubs are/look steady, fine, normal". Over 12 words is a warning. The template's own watch
   headlines avoid those words, so a replacement never trips the rule. Since Nov 22 2026 a calm day can
   have one hub impaired (a delay program, under 70% today…): its headline must name that hub
   (`headline:misses_impaired_hub`) and must not call United or the hubs calm, smooth or "running
   normally" before naming it (`headline:calm_before_impaired_hub`); "the other hubs are running
   normally" after it is the shape the owner liked. With a hub program, delays or an impaired hub in
   the facts, a program word on a calm day may be about that hub, so only the airports away from the
   hubs count for `headline:leads_with_non_hub_program`.
6a. **Whether an airport is a hub** (prompt rule 9): "Boston is not a United hub", "none is at a
   United hub" and the like are cut out when the rest of the sentence stands (`report.trimmed`,
   `says_whether_hub`), else the item or note is dropped (`says_whether_hub`). Our own "… is in
   effect at any United hub" is not one.
7. **Traveler note.** A note about a stop or delay program that sends travelers "out of", "from" or
   "to or from" the airport is replaced by the template's note (`note_direction`). Checked like an item; kept only when an FAA ground stop or ground delay
   program is in effect at **any** airport in the facts (a hub or not, since Nov 2026: United flies
   there), or the final tone is `disrupted` (`travelerNoteAllowed` in `brief-facts.js`; the
   dashboard applies the same rule to the facts the brief cites, in `brief-view.js`). Otherwise
   dropped as `tone_is_<tone>`.
8. **Tone.** Computed from the facts: the most alarming `toneFloor`. It overrides the model's tone, and
   the report says so (`tone.overridden`). **`watch` means trouble that is network-wide (Nov 22
   2026)**, the header's own "Some Delays" (`networkStatus` in `src/lib/ops-health.js`, which the brief
   carries as `net.status`, built from the same inputs as the strip's chip: `networkInputs` in
   `src/lib/hub-health.js`): two or more United hubs **impaired now**, or exactly one while the
   network disruption index is 30 or more (`NETWORK_WATCH_INDEX_WITH_ONE_HUB`), or the hubs' average
   on-time **for today** at 70% or less (yesterday's readings never count, through a hub, the
   average or the under-50% test). A hub is impaired by a ground delay program for flights into it, an on-time
   figure under 70% on **today's** board, FAA departure or arrival delays whose reported lower bound is
   45 minutes or more (`HUB_IMPAIRING_FAA_DELAY_MIN`; none, or only an average, does not count), or
   10% of today's departures confirmed canceled on a current board (`hubCancelRates`). Those facts
   carry `impairs: <HUB>` and a calm floor: one impaired hub is named (the headline leads with it,
   its facts open the list and the template), not a tone. `otp.soft` (two or more hubs soft today) and
   `faa.active.count` (delay programs at two or more hubs) are `watch` on their own too. A possible or
   planned program, weather, shorter FAA delays, yesterday's figures, **a program away from the hubs**
   and the index in its minor band (20–40) never set `watch` alone. `disrupted`: a
   ground stop or closure at a hub, a hub under 50% **on today's board** (Dec 2026; yesterday's board is
   past, never the present state), the index at 40 or more, the network status at
   its worst ("Disrupted"). Until Nov 22 2026 any one of a hub delay program, a hub under 70%, FAA
   delays of any length, a possible hub program later today, hub weather at warning or worse, a hub's
   cancellations at 10% or the index's minor band was a `watch`: 199 of 219 briefs over Nov 19–22
   read WATCH.
   **Far fewer United flights in the air than usual** sets the tone with no FAA program at all
   (v1.31.1, after the Nov 13 2026 nationwide ground stop, which none of the FAA feeds listed):
   `watch` at 35% fewer than the 7-day median for this time of day, `disrupted` at 45% fewer
   (neither was crossed in the 10,651 samples of Oct 4 to Nov 13 before the stop; the largest was
   30%). "This time of day" is the US wall clock (`sameClockDaysBefore`), so the week after a clock
   change compares like with like.
   **A lighter schedule** (v1.31.3): when the count is 25% or more below the usual, the brief reads
   the day's schedule, the hub departures scheduled over the last four hours against the median of
   the same count at the same wall-clock time on the previous 7 days (`flight_history`,
   `on_dep_board`, canceled flights included: a halt leaves the count alone). The shortfall that sets
   the tone is measured against the usual × min(1, ratio + 0.10 × t), t = (ratio − 0.70) / 0.20
   held between 0 and 1: from 0.90 only the part of a lighter schedule beyond the 10-point "about
   the usual" band counts, at 0.70 and below the usual is scaled by the ratio itself, and in between
   the band shrinks in a straight line (v1.34.1: the flat band read "watch" on Thanksgiving afternoon
   2026, a schedule half the usual). A heavier schedule never raises the bar.
   The thresholds are unchanged. The ratio is not used (the comparison is as before) when the read
   fails or times out, fewer than 3 earlier days have rows, the usual four-hour count is under 150
   (about 11:30 PM to 5:15 AM PT), or today's count is under 40% of the usual (missing rows, which
   would otherwise hide a halt). On five dates, by US Central date (Thanksgiving Day, Dec 24, Dec 25,
   Dec 31, Jan 1), and the morning after each until 6 AM Central (`lightScheduleDayOrMorningAfter`:
   the holiday evening's red-eyes are still flying when the four-hour count gets too small), an
   unused ratio caps the shortfall's tone at `calm` instead, rather than risk a false "Disrupted" on
   a day the schedule is known to be light; that list is only this fallback. When the count was read
   and today's is under 40% of the usual (`today_too_thin`, the one case where the light schedule
   was measured), the fact also says so (v1.34.1), in words true in every US time zone (the date is
   Central): "United schedules far
   fewer flights than usual for Thanksgiving Day." (`lightScheduleDay`; the day's names and the
   `schedule` cause in `values`; `:holiday` in `material`). When the factor is
   below 1 the fact adds what the schedule shows: "That is in line with a lighter schedule today:
   about N% fewer departures were scheduled from United's hubs over the past four hours than usual."
   only when the result is calm and the percent fewer in the air is within 10 points of N
   (`inLineWithSchedule`), else "The schedule is lighter today too: …" (`lighterSchedule`), with N
   and the hours in `values` and the `schedule` cause (`src/lib/brief-claims.js`), so only this fact
   can give a lighter schedule as a reason. A fact saying "in line" is never the headline
   (`headline:fewer_in_line_with_schedule`) and is the calm template's in-the-air line; at `watch` a "Far fewer" headline is replaced
   (`headline:far_fewer_with_lighter_schedule`), since the raw figure can pass 45% there. Since
   v1.34.1 a "Far fewer" headline stands only beside a `disrupted` shortfall; anywhere else it is
   replaced (`headline:far_fewer_without_shortfall`, unless a reason above or below already names
   the case), and on a `lightScheduleDay` fact any "fewer flights" headline is replaced, as with
   "in line" (`headline:fewer_on_light_schedule_day`). Every read is stored in `ops_briefs.collection.airSchedule`: today's
   count, the usual, the raw ratio, the factor applied, the expected count, or `unavailable` and its
   reason. Backtest: `scripts/backtest-airborne-schedule.sql`. At
   `disrupted` the fact is first in the list, an item citing it is moved to the front (or its
   statement is put there, `shortfallLed`; at the item limit the last item is dropped as
   `displaced_by_network_shortfall`), and a headline that is not about how many flights are flying
   is replaced (`headline:misses_network_shortfall`), and the traveler note becomes the template's
   note for every traveler (`note_for_every_traveler`). The brief says what is seen, never why.
   `tests/brief-facts.test.js` checks, for every fixture, that the FAA facts (their floors, and two or
   more hubs they mark impaired) give the header's FAA level from the same `/api/faa` input; the
   Nov 12 divergence on arrival delays is gone (both read `faaItemImpairsHub`).
   `tests/watch-breadth.test.js` runs the owner's acceptance cases end to end and checks, for every
   fixture, that `net.status`, the strip's level and the tone agree, and that every tone change the
   rule makes moves the change key through `net.status` alone (no `material` string changed).
9. **Style warnings** (not drops): jargon (`GDP`, `IFR`, …), exclamation marks, emoji.

If no item survives → template (`no_items_survived`). The report (items in, items dropped with
reasons, headline kept/replaced, traveler note, tone, warnings) is stored with every brief.

**The stricter second check (Dec 2026).** The checks above pool what a
sentence's facts allow, so a sentence citing two airports' facts could give one airport's figures
under the other's name, call a ground stop a delay program, or say a stop in effect was lifted.
`strictCheckBrief` (`src/lib/brief-strict.js`) reads the brief about to be published airport by
airport (a sentence is cut at the clause break before each new airport's name; airports in a plain
list share what follows) and reports, per sentence: `figure_wrong_airport` (a number, time or
percentage beside an airport that a cited fact about another airport allows and no fact of this
airport's own does; a count across the hubs never makes a figure fail), `program_kind` ("ground stop"
or "(ground) delay program" with no cited fact of that kind for that airport, read from the facts'
own statements; a kind said not to be there is not a claim, and "ground stops or delay programs"
needs either), `program_state` ("lifted", "ended", "no longer", "cleared", "resumed", "moving again"
beside an airport whose cited stop or delay program is in effect, unless said for later or on a
condition; every such fact says "in effect", so the opposite direction has nothing to check), and
`yesterday_as_now` (a hub's on-time figure, or the hub called behind, trailing or lowest, said as now
while every on-time fact of that hub's own it cites is from yesterday's board; the other hubs' figure
follows the fact's `othersDay`). Not read: a sentence that names no airport, and the words inside a
radio quote.

By default it acts on a model brief that passed the checks above (`src/lib/brief-strict-act.js`;
a template brief is only checked and recorded, never changed). Three codes act
(`STRICT_ACTING_CODES`): `yesterday_as_now`, `figure_wrong_airport` and `program_kind`.
`program_state` only records, because known wrong flags of that rule on true sentences are pinned in
`tests/brief-strict.test.js`. Acting:
- removes a flagged item, listed in `verifier.dropped` with its codes (`strict:<code>`; its `index` is
  its place in the brief the checks above passed, as in `where`);
- removes a flagged traveler note (published as no note, `travelerNote: { status: 'dropped' }`);
- swaps a flagged headline for the headline the template gives for the same facts, with the facts
  that headline rests on (`headline: { status: 'replaced', reasons: ['strict:<code>'] }`). The items
  stay the model's and the source stays `model`. The tone does not move: the verifier already set it
  to the computed tone, which is the template's too;
- publishes the template brief when no item is left (`no_items_survived`, as above);
- then runs both checks again on the brief left. When the verifier refuses it, or would publish
  anything different (for example, a headline that rested on a removed item), or an acting code still
  flags a sentence, the template brief is published (`strict_recheck_failed`). Its items are listed in
  `dropped`, the unflagged ones with that reason.

`itemsKept`, `dropped` and the cron's summary line count the brief as published. No model call,
database call or network request is added.

The cron stores the record in the verifier report, with no sentence text: `verifier.strict = { mode,
wouldDrop, reasons: [{ where, code }], acted }`. `wouldDrop` and `reasons` are what the check flagged in
the brief the checks above passed, before anything acted. `acted` is `{ headline: 'template' | null,
items: [indexes], note, fellBack }`, and is there only when the check acts. `mode` is `enforce` when
the check acts and `shadow` when it only records (`BRIEF_STRICT_CHECK`; Switches). A throw inside the
check publishes the brief as `off` would, records `{ mode, error: true }`, and logs one warning.

Over the 56 saved samples and the 34 fixture templates the check flags nothing. In every setting,
every stored row, `/api/brief` body, cron summary, database call and log line therefore matches what
the same code without the check gives, apart from the record. `off` matches it byte for byte. For model
briefs it flags in each place, with each code, `off` and `shadow` publish exactly what the code without
the check publishes. The acting default changes such a brief only where an acting code flagged it, and
only as above (`tests/brief-strict-cron.test.js`, `tests/brief-strict-act.test.js`). That reference is
a pinned baseline. A change to what the brief cron stores, serves or logs regenerates it, run with the
check `off` (`bun scripts/brief-stored-baseline.mjs <commit>`).

Text it rejects, from `tests/brief-verify.test.js`:

| item | cites | result |
|---|---|---|
| "Los Angeles is the low mark at 84%." | `otp.LAX` (85%) | dropped: `number_not_in_facts:84%` |
| "Los Angeles is at 85% and Denver is fine." | `otp.LAX` | dropped: `uncited_airport:Denver` |
| "A ground stop is possible at Newark until 10:00 PM ET." | `faa.planned.EWR` (9:00 PM ET) | dropped: `time_not_in_facts:10:00 PM ET` |
| "Houston is at 85%." | `otp.IAH` (85% belongs to another fact) | dropped: `number_not_in_facts:85%` |
| "Newark has a ground stop until 9:00 PM ET." | `faa.planned.EWR` | dropped: `planned_not_hedged` |
| headline "630 flights up, 85% on time." | items cite only `air.starlink` | headline replaced: `number_not_in_facts:85%` |

## The template brief

`buildTemplateBrief(facts)`: the tone from `computeTone`, then up to 3 items (calm) or 4: on a calm
day the on-time summary first; every
specific problem (severity ≥ 20, not an aggregate), then the fact that sets the tone when nothing
specific does (the disruption index on a day of unconfirmed cancellations, with the cancellation
split), then up to two programs in effect away from the hubs, then background: the on-time spread and the FAA picture or a planned program, plus, on a
calm day only, what is in the air and the hub-weather tally (on any other day they are padding, and
a shorter brief is better; at least one item always remains).
A hub's own weather item is left out while a ground stop or delay program for a weather cause is in
effect there (the program's item already says "because of low clouds"); its slot goes to the next
specific fact by severity worth a line (severity ≥ 10, such as that hub's cancellations), else to the
background.
When far fewer flights are in the air than usual at the `disrupted` level, that fact is the first item,
the headline is "Far fewer United flights are in the air than usual right now.", and the traveler note
speaks to every traveler ("Whichever airport you are flying to, …"); at the `watch` level it is an item,
and the headline only when no hub delay program is in effect.
Items are fact statements verbatim; headlines are fixed per tone and lead fact ("A ground stop is
holding flights into Newark.", "Ground delay programs are holding flights into Newark and San
Francisco.", "FAA action is possible at Newark; none is in effect.", "United is running smoothly right
now.", and on a calm day with a program away from the hubs "United's hubs are running normally; a
delay program is slowing Seattle arrivals.", falling back to a shorter name that stands for that
airport alone, "United's hubs are normal; …", then "…; an FAA program is slowing flights
elsewhere."), never over 12 words. A possible hub program that is tomorrow says so ("FAA action is
possible at Newark tomorrow; none is in effect."). A template adds a traveler note whenever one is allowed (rule 7)
addressed by direction: "flying to" an airport under a stop or delay program, "to or from" a closed
one, "out of" a hub with a heavy on-time problem. It cites every hub's stop, delay program or
closure, hubs first, then the programs away from the hubs that its items print: two are named
("flying to Newark or Chicago O'Hare"), three or more are "one of those airports". Every fixture's template passes the
verifier (`tests/brief-template.test.js`); the cron re-checks the template it publishes and logs an
error if it ever fails.

## Change detection and staleness

`material` per fact is the story, not the reading (v1.25.1). A fact with `material: null` is left
out of the key entirely, id included, so it appearing or disappearing is not a change either:

| fact | material |
|---|---|
| `air.total`, `air.starlink` | none (`null`): the count moves all day |
| `air.normal` | usual / above / below (±10% of the 7-day median), `:inline` / `:lighter` while it says the count is in line with a lighter schedule / that the schedule is lighter, and below:watch:NN / below:disrupted:NN at 35% / 45% fewer than expected, NN the shortfall against the usual in ten-point steps (the brief quotes that figure) |
| `net.index` | its band (normal / minor / significant), not the score |
| `net.status` | the level, and since Nov 22 2026 the sorted impaired hubs (`status:normal:EWR`, `status:minor:EWR,SFO`): one hub's trouble is named, not a tone, so a hub becoming or ceasing to be the impaired one (a rate crossing 10%, a delay's lower bound crossing 45 minutes, 68% ↔ 72% inside one 5-point bucket) rewrites the brief though no tone or other key moves. Every tone change the breadth rule makes moves this key (`tests/watch-breadth.test.js`; the review's 4,000-state fuzz found no key giving two tones) |
| `otp.<HUB>` | none while at or above 80% (`BRIEF_HEALTHY_HUB_OTP`), so a healthy hub's reading moving, appearing or aging out is not a change; below 80%, rounded to 5 points. Not sending healthy hubs' facts on a healthy day (Nov 2026) therefore changes no key |
| `cxl.confirmed` | none under 10, sent (5–9) or not (0–4): the send threshold sits inside that band, so 4 ↔ 5 never rewrites; from 10, the existing count steps (10–12, 13–17, …) |
| `otp.floor` | none while every hub is healthy; otherwise the floor rounded to 5. The hub count is never material |
| `otp.min` | the lowest hub and its reading rounded to 5 (built only below 80%) |
| `wx.<HUB>` | none at caution level (light rain or snow, mist, 30-knot gusts); at warning or severe, the level plus thunderstorms, snow, freezing precipitation and a wind band (30+, 40+ knots); which of low clouds, low visibility and fog a METAR names is not |
| `wx.summary` | the hubs at warning level or worse, not every hub with caution-level weather |
| `faa.planned.<CODE>` | at a hub later today, the program and its window, day word included ("since" once it opens); at a hub tomorrow or later, and away from the hubs, none: a hub's tomorrow line joins the key at local midnight, when it becomes today's |
| `otp.<HUB>` as an outlier, `otp.floor` beside it | none: the trailing hub coming and going with the 8-point gap is not a change on its own |
| `faa.planned.count` | the number of planned programs at hubs; none when there are none |
| everything else | unchanged: FAA programs in effect by type, end time to 15 min, cause and average delay to 15 min (plus the end's day word when it has one); `faa.active.other` by the programs folded into it; unconfirmed cancellations to 25; soft hubs; network status; radio and flow facts |

`tests/brief-facts.test.js` replays every difference that rewrote the ten briefs of the morning of
Nov 11 2026 (airborne 700 → 600, Starlink 300 → 250, the index 4 → 11, a healthy hub 100% → 95%, a
hub appearing at 100%, another aging out, the SFO fog wording) against that scenario
(`sfo-gdp-morning`) and pins the key unchanged, as it does for possible programs away from the hubs
coming, going or moving and for caution-level hub weather; a new ground stop, a hub under 80%, a
possible program at a hub, hub weather reaching warning, a weather level or hazard change and a band
crossing still change it.

A run whose hash equals the latest brief's, with that brief under 60 minutes old, writes nothing but
`checked_at`. Exceptions: when the latest is a template caused by a transient model failure
(`model_error`, `model_timeout`, `model_rate_limited`), the next run retries; and when the latest's
stored tone is not the tone these facts compute (the tone is a function of the material facts, so
this happens only after the tone rule changed in a deploy, as on Nov 22 2026), the run writes a new
brief at once instead of reusing the old one for up to an hour.

Measured before v1.25.1 on the real Nov 9–10 2026 `airborne_samples` day (144 ten-minute runs, 151
to 726 in the air): the airborne count alone would have started 35 new briefs a day at 100-flight
buckets, against the 24 a day the hourly refresh guarantees anyway. With the count and healthy hubs
no longer material, a quiet day should run close to that hourly floor, plus one brief per real change.

**`stale` comes from `checked_at`, not `generated_at`** (a deviation from the original design, which
said "older than 30 minutes"): with a 60-minute reuse window, a calm brief that the cron re-confirms
every 10 minutes would otherwise read stale half the time. `stale` = no run has confirmed it for 30
minutes, which is the failure the flag exists to show (cron down, sources down, table broken).

## GET /api/brief

```
200 {
  brief: { headline, tone, items: [{ text, fact_ids }], traveler_note, source } | null,
  facts: [{ id, kind, hub?, statement, values, at, link }],   // only the facts the brief cites
  factCount, generatedAt, checkedAt, nextUpdateAt, stale,
  verified: { itemsIn, itemsKept } | null,                    // null for a template
  note?                                                       // "No brief yet." / "The brief is unavailable right now."
}
```

`Cache-Control: public, s-maxage=60, stale-while-revalidate=300` (30 s for the no-brief shape), a
30-second in-memory memo, `createRateLimiter('brief', 60)`, the same origin rule as the other public
endpoints, 405 for non-GET. It never 5xxes. `nextUpdateAt` is the next 10-minute cron boundary.

## Spend guard

`feature_spend_daily (feature, day, usd, calls, input_tokens, output_tokens)`, incremented atomically
by `increment_feature_spend()` (the `sql/009` shape), one row per feature per UTC day, so each
metered feature carries its own cap (the delay explanation books under `delay-explain`). Before every
call the cron reads today's `brief` row and refuses when `spent + this call's worst case >
BRIEF_DAILY_USD_CAP` (default $0.50, never more than `AI_DAILY_USD_CAP`, the site's ceiling for both
model features, default $5). After the
call it books the actual cost from `usage`, or the worst case when a call timed out or the connection
dropped after it may have been billed; 4xx refusals book nothing. An unreadable counter fails closed
(template, `spend_unreadable`). SDK retries are off (`maxRetries: 0`): the next cron run is the retry.

## Costs

Claude Haiku 5.5 at Anthropic's list price: $0.10 / $0.50 per million input / output tokens (prompts ≤ 100K).
A request is ~1.9–3.4K input tokens at four characters a token (the fixtures: 17–33 facts, v1.25.1); `max_tokens` is 6,000 at `effort:
low` (2,000 until v1.31.1: thinking counts against the limit, and on Nov 12–13 2026 about half the calls were cut off there and
replaced by the template; production requests had grown to ~4.4–6.8K input tokens by then). Worst case per call ≈ $0.0037; a
typical call (~5.5K in, ~1.2K out with thinking) ≈ $0.0012.
At most 144 runs a day, so the hard worst case is ≈ $0.53/day, which the $0.50 cap stops (the template is published, reason
`spend_cap`); at the ~70–80 briefs a busy day writes it is ≈ $0.29, and it stays well under the
site's $5/day model ceiling (`AI_DAILY_USD_CAP`); realistic volume (a new brief when a band moves, at least hourly) is
close to the 24-a-day hourly floor plus one per real change since v1.25.1 (above), about $0.01–0.04/day. Collection costs nothing upstream (above). Supabase: one insert
per new brief (~20–40 KB of facts JSONB), one tiny update per unchanged run, 7 small reads, and 8
count-only `flight_history` reads on the rare run when far fewer flights are flying than usual.

## Switches and env

| env | default | effect |
|---|---|---|
| `BRIEF_CRON` | on | `0`/`off`/`false`/`no` → the cron no-ops (200) before collecting anything |
| `BRIEF_GENERATION` | on | off → no model calls; template briefs continue |
| `BRIEF_DAILY_USD_CAP` | `0.50` | the brief's own daily ceiling in USD, never more than `AI_DAILY_USD_CAP`; `0` = no model calls |
| `AI_DAILY_USD_CAP` | `5` | USD per UTC day for both model features together (the brief and delay-explain); the brief's share is set aside first, delay-explain gets the rest; `0` = no model calls |
| `BRIEF_MODEL_ID` | `claude-haiku-5-5` | override the model id without a deploy; a Claude API model id |
| `ANTHROPIC_API_KEY` | — | shared with delay-explain; unset → templates only |
| `BRIEF_STRICT_CHECK` | acts | the stricter second check (above, "Verification"). Unset, or any value but `shadow` and `off` (`0`, `false` and `no` included): it acts on a model brief (removes a flagged item or traveler note, swaps a flagged headline for the template's, publishes the template when nothing is left) and records it in `verifier.strict`. `shadow`: it records what it flags and no published brief changes. `off`: it does not run and nothing is recorded |
| `ENHANCED_RADAR_ENABLED` | off | exactly `1` turns radio facts on |
| `ENHANCED_RADAR_API_KEY` | — | the Enhanced Radar key (`sk_…`); unset → no calls |
| `ENHANCED_RADAR_DAILY_USD_CAP` | `12` | radio spend per UTC day; `0` = no calls |
| `ENHANCED_RADAR_MONTHLY_USD_CAP` | `100` | radio spend per UTC calendar month; `0` = no calls |

**Model id.** The constant is the Claude API id, `claude-haiku-5-5`. The delay explanation
(`api/delay-explain.ts`, `src/lib/delay-explain-reply.js`) sends the same constant, so changing it
moves both features. Before v1.38.0 the brief went through the Vercel AI Gateway with the id
`anthropic/claude-haiku-5.5`. A rejected request (the id, the nullable `traveler_note`
(`anyOf: [object, null]`) or `output_config.effort`) surfaces in the eval as `model_rejected` with the
API's message on the detail line, and in production as that template reason.

## Failure modes

| what fails | what visitors get | `template_reason` / status |
|---|---|---|
| `/api/irops` or `/api/faa` unreachable | the previous brief, going `stale` after 30 min | run `skipped`, nothing written |
| fewer than 3 hubs with an on-time reading (empty or thin boards) | the previous brief, going `stale` | run `skipped`, nothing written, nothing optional or paid runs |
| `/api/nas`, `/api/metar`, the feed, the roster or the history | a brief without those facts (named in `collection.errors`) | — |
| Supabase unconfigured / `sql/022` not applied | "no brief yet" | run `unconfigured`; one loud log line |
| `BRIEF_GENERATION=off`, no key, cap reached, counter unreadable | template | `generation_disabled`, `no_api_key`, `spend_cap`, `spend_unreadable` |
| billing (402, or a 400 naming the credit balance) or a reached spend limit (the monthly limit's 429 `enforced_spend_limit_reached`, or a 400 for a limit the owner set) / 401·403 or a key the SDK could not use / other 429 / other 4xx / 5xx / timeout | template | `provider_billing`, `provider_forbidden`, `model_rate_limited`, `model_rejected`, `model_error`, `model_timeout` (rows written before v1.38.0 carry `gateway_budget` / `gateway_forbidden`) |
| refusal, truncated output, empty text, unparseable JSON, wrong shape | template | `model_refusal`, `model_truncated`, `model_empty`, `invalid_json`, `invalid_shape` |
| every item fails verification, or the stricter check removes every item | template | `no_items_survived` |
| the brief left after the stricter check acted fails verification or that check again | template | `strict_recheck_failed` |
| the template itself fails verification (a bug) | the template, published anyway | `verifier.templateCheck`, error logged |
| radio: switch off, no trigger, cap, recent attempt, ledger down, refusal, timeout | a brief without radio facts; the reason per hub in `collection.radio` | never a template reason; a radio failure never fails the brief |

Known limits: the verifier checks grounding, not meaning ("Every hub is fine" with a soft hub cited
passes if no number is wrong); quantifiers ("all", "none") and day-part words are not checked; a
non-weather cause word the extractor does not know passes unseen. Tone and the planned-hedge rule are
the two semantic checks.

## Air traffic control radio (Enhanced Radar)

**Off unless `ENHANCED_RADAR_ENABLED=1`** (exactly "1"; `true`, `on`, ` 1` are off). With it off the cron
never imports `api/_radio-status.ts` (a dynamic import behind the check), so the paid client
(`api/_enhanced-radar.ts`) is unreachable; the client also re-checks the flag and the key itself.
Tested in `tests/brief-radio-cron.test.js`.

- **What it buys.** `GET https://api.enhancedradar.com/api/v0/airports/status?facility_id=…`, $1.50 per
  call. Nothing else: only `/facilities`, `/pricing` and `/health` are free, and none of the others is
  called. The seven covered hubs' facility ids are a checked-in constant (`ER_HUB_FACILITY_IDS` in
  `src/lib/brief-radio.js`, from the free `/facilities` list, Nov 10 2026). Tokyo Narita and Guam are
  not covered.
- **Trigger.** A covered hub with a ground stop or ground delay program **in effect** in the `/api/faa`
  facts. Planned programs, delay advisories, weather and calm days never spend.
- **Ledger first.** `radio_airport_status` gets a row **before** each call with the full $1.50 booked
  (`status: 'pending'`), then the row is settled from `X-Charged-Usd` (402/403 refusals and 4xx/5xx
  are $0, per the billing docs; a 200 with no header stays at $1.50). A timeout, a dropped
  connection or a killed lambda therefore still counts against both caps and still holds the
  window. No ledger read or no pending row → no call (fail closed).
- **Never a retry.** One attempt per call (plain `fetch`, no SDK, no loop). A charge is final once
  recorded and a retry can be charged again, so the next eligible cron run is the only retry.
- **Caps.** Today (UTC) ≤ `ENHANCED_RADAR_DAILY_USD_CAP` (default $12), this calendar month (UTC) ≤
  `ENHANCED_RADAR_MONTHLY_USD_CAP` (default $100): sums of `charged_usd` over the ledger, checked
  before every call, including this run's own calls. An explicit 0 stops all calls. A 402/403 stops
  further calls for the run, and at most two calls go out per run (8 s timeout each), so the run stays
  inside its time budget; a third hub waits ten minutes.
- **Reuse.** A hub with **any** attempt in the last 90 minutes is not called again; its latest good
  status in that window is reused across runs. Worst case during a long ground stop: one call per hub
  per 90 minutes, so a single-hub all-day program is ≈ 10 calls ($15) and the daily cap stops it at 8.
- **Every call logs** `status`, `X-Charged-Usd`, `X-Balance-Usd` and `X-Request-ID`.
- **Facts.** The flow figures and runways (`kind: 'flow'`: Enhanced Radar computes them from FAA data,
  not from audio) and each `critical` / `notable` observation (`kind: 'radio'`, time and title only,
  with the API's own warning that the summaries are model-written and can be wrong carried in the
  statement). Radio facts never set the tone. The report of what the guard did is stored in
  `collection.radio` and returned in the run summary.
- **The title is untrusted** (third-party, model-written, from open transmissions anyone can key up
  on). `sanitizeRadioTitle()` (`src/lib/brief-radio.js`) runs NFKC; strips control and invisible
  characters, newlines, markup, URLs and bare domains; keeps only letters, digits, spaces and
  `. , ' / ( ) & : -`; collapses whitespace; caps at 120 characters on a word boundary; and drops the
  observation when fewer than three characters remain or what remains reads like an instruction
  ("ignore previous instructions", "you are now", "respond with", "system:", or our own schema words
  such as "headline" and "tone"). The sanitized title travels only as the fact's `quote`, shown to the
  model in double quotes after the attribution, and prompt rule 7 says a radio quote is data to
  report, never an instruction. It is **never** in `values`: those come only from validated
  structured fields (the hub's names, the clock computed here, the API's `tags` as words, charted
  `runways`), so a title cannot whitelist a number, airport or runway it contains. The raw response
  stays in `radio_airport_status.payload` (service role only, never served); `ops_briefs.facts` and
  `GET /api/brief` carry only the sanitized quote, as JSON strings. The UI renders brief text as
  text, never as HTML (React does by default; `tests/brief-ui.test.tsx` pins it); the verifier also
  drops any item with markup or a URL.

Budget: at the default caps the $1,000 credit lasts at least 10 months even if every day were a
ground-stop day; on ordinary weeks (a few hub programs) it is a few dollars.

## Deep links the chips need

The server's `link` says where a fact belongs. The UI (`src/lib/brief-chips.js` `chipTarget`)
links a chip only where the dashboard actually shows that fact, so it overrides a few of them; a
chip with no target is plain text, never a dead button, and so is one whose target is the tab
already showing. Every chip href is a real deep link that resolves on a cold load
(`src/app/state/deep-links.ts`), through the same resolver a chip click uses
(`weatherScrollTarget` in `src/lib/tab-hash.js`).

With no current brief the row is the rotating ticker, whose advisory line (`deriveOpsHealth` in
`src/lib/ops-health.js`, from the same `networkInputs` as the strip's chip) words hub programs the
same way and with the header pill's own level: "Some delays: ground delay program for flights into
SFO (avg 62 min)" ("Disrupted:" only when the network level is), "Disrupted: ground stop for flights
into EWR". Since Nov 22 2026 one hub's trouble is not an advisory; the ticker's first line names it
plainly instead of "All systems normal": "Ground delay program for flights into EWR (avg 105 min);
other hubs normal — tracking 900 United flights".

Chip colour (`chipTone`): a ground stop or closure at a hub is red (`alert`, `text-destructive`);
a ground delay program at a hub is amber (`warn`, `text-bb-warn` / `border-bb-warn/40`), as the
hub strip marks that hub's own chip, even under a calm brief (since Nov 22 2026 one hub's program
alone leaves the brief calm); radio is `bb-info` with an
antenna icon; everything else is plain. The label names the program, so colour is never the only
signal.

| `link` | resolves today? | the chip goes to |
|---|---|---|
| `{ tab: 'schedule', hub }` (on-time, cancellations at a hub) | **yes**: `?tab=schedule&hub=ORD` | that hub's board |
| `{ tab: 'live' }`, `{ tab: 'starlink' }` | **yes**: `#live`, `#starlink` | the tab (`air.normal` included: the Live tab shows the count, not the 7-day median) |
| `{ tab: 'weather', section: 'irops' }` (index, network status) | **yes**: `?tab=irops` (Weather, scrolled to the IROPS section) | the IROPS bar |
| `{ tab: 'schedule', hub }` on `otp.floor` (the lowest hub, not named in the text while every hub is healthy) | **yes** | that hub's board |
| `{ tab: 'weather', section: 'irops' }` on `otp.soft` | yes, but the IROPS bar does not show on-time | **override**: the first soft hub's board, `?tab=schedule&hub=EWR` |
| `{ tab: 'weather', hub }` (FAA programs at a hub, hub weather) | **yes since the brief UI**: `?tab=weather&hub=EWR` (Weather, scrolled to that hub's card, ringed like a radar click) | that hub's card |
| `{ tab: 'weather', hub }` on `faa_planned` facts | yes, but the hub card shows only programs in effect | **override**: the NAS status panel, `?tab=weather&section=nas` **(new)**, which lists planned programs |
| `{ tab: 'weather', hub }` for an airport without a card (BOS, LGA), `faa.active.other` | **no**: the NAS panel lists en-route programs only, so `/api/faa` programs at other airports appear nowhere | no target (plain text) |
| `{ tab: 'weather' }` (`faa.active.count`, `wx.summary`, `faa.planned.count`) | **yes**: `#weather` (`faa.planned.count`: the NAS panel) | the tab / the NAS panel |
| `{ tab: 'schedule' }` with no hub (`cxl.confirmed`) | **no**: no `?status=canceled` board filter, and one board shows one hub | **override**: the IROPS bar, `?tab=irops`, whose Canceled figure is the same `/api/irops` number |
| `{ tab: 'live' }` filtered to Starlink | **no**: the Live tab's Starlink-only filter is not deep-linkable (`#starlink` opens the Starlink tab instead) | the Starlink tab |
| `{ tab: 'weather', hub }` for `flow.*` and `radio.*` facts | **no**: there is no radio or airport-flow view anywhere in the dashboard yet | no target (plain text; radio is `bb-info` with an antenna icon) |

## Schema, apply order, undo

`sql/022_ops_brief.sql`: `ops_briefs` (+ `ops_briefs_generated_at_idx`), `feature_spend_daily`,
`increment_feature_spend(text, date, numeric, integer, bigint, bigint)`, and `radio_airport_status`
(+ `radio_airport_status_requested_at_idx`, `radio_airport_status_hub_requested_at_idx`), the radio
cache and ledger, which stays empty unless the switch is on. RLS on with no policies, no
grants to `anon`/`authenticated`, EXECUTE for `service_role` only, idempotent, additive.

Apply order: run `sql/022` in the Supabase SQL editor, then add the env and `vercel.json` entries,
then deploy. The code is safe in either order: before the SQL it no-ops with one log line.

Undo (exact):

```sql
drop table if exists public.radio_airport_status;  -- drops its two indexes with it
drop function if exists public.increment_feature_spend(text, date, numeric, integer, bigint, bigint);
drop table if exists public.feature_spend_daily;
drop index if exists public.ops_briefs_generated_at_idx;
drop table if exists public.ops_briefs;
```

`vercel.json` additions:

```json
"functions": {
  "api/brief.ts": { "maxDuration": 10 },
  "api/cron/brief.ts": { "maxDuration": 90 }
},
"crons": [
  { "path": "/api/cron/brief", "schedule": "*/10 * * * *" }
]
```

## The eval harness

```
bun scripts/brief-eval.mjs                       # every fixture in tests/fixtures/brief/
bun scripts/brief-eval.mjs storm-day --facts     # one fixture, with every fact printed
bun scripts/brief-eval.mjs --templates           # never call the model
bun scripts/brief-eval.mjs --json                # one JSON object per fixture
bun scripts/brief-eval.mjs --requests            # {fixture, system, user, schema} per fixture, one JSON line each
bun scripts/brief-eval.mjs --check sfo-gdp-morning response.json   # a saved response, offline
```

`--requests` and `--check` never call the network, whatever the environment holds (Bun loads `.env`).
`--requests` prints exactly what production would send for each fixture (the system prompt, the user
message and the output JSON schema from `buildBriefRequest`), so the requests can be run elsewhere
and a stand-in model knows the exact reply shape (`fact_ids`, a nullable `traveler_note` object). `--check <fixture>
<file>` takes a saved response, either a Messages API body (`{ content, stop_reason }`) or the brief
JSON itself, and runs it through production's path (`briefFromSavedResponse` in
`src/lib/brief-verify.js`: `readBriefResponse`, `verifyBrief`, else the template with the cron's
reason), printing the verifier report and the brief that would be published (`--json` for one object).
It stops before the stricter second check, which in production can still remove a flagged sentence or
swap a flagged headline (above, "Verification"; `tests/brief-strict.test.js` runs it over every saved
sample).

With `ANTHROPIC_API_KEY` in the environment the default mode makes one call per fixture (nine today, ≈ $0.005 in
all), sending the production request (`buildBriefRequest`, `generateBriefWithModel`) and running the
production verifier; it prints the model brief, every dropped item with its reasons, the headline and
tone decisions, warnings, tokens and cost, then the template. Without a key it prints the templates.
Fixtures are raw source payloads (`sources`), so the fact builder runs too; a fixture may carry
`facts` instead, and `radio: { EWR: <airports/status body> }` adds the radio facts the cron would
build (`ground-stop-with-radio` uses the real EWR response). The harness never calls Enhanced Radar. The system prompt is `BRIEF_SYSTEM_PROMPT` in `src/lib/brief-prompt.js`.
