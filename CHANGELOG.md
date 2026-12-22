# Changelog

All notable changes to The Blue Board are documented here.

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioned per [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.44.1] - 2026-12-22

### Changed

- A connection check on gate times over an hour old now gets new ones before it answers, usually within seconds. Saved connections do the same while My Flights is open. If no newer times are available, the check still says so.

### Fixed

- Connection checks use the arriving aircraft's live position when the arrivals board is old.
- A canceled or diverted flight shows as such on a saved connection, even when its board is old. Backup flights need a current arrival time.
- A saved connection keeps its flight alerts after a schedule change of up to two hours, and reports a diversion.
- A donation prompt you answered stays away after you leave Ops Monitor. Prompts also stay away after a trip alert clears.

## [1.44.0] - 2026-12-20

### Changed

- Turn on Weather in Live Ops or Ops Monitor for U.S. precipitation radar and observed flight conditions at the hubs. Hide Hubs to see just the radar.
- Radar refreshes every five minutes while the map is visible. Failed tiles trigger an incomplete radar warning. Missing, undated and stale observations use neutral labels.

## [1.43.1] - 2026-12-20

### Changed

- Live Ops opens with the full Network brief at the top of the desktop sidebar. Switch to Filters without losing the report or your selections. Trip tools stay within reach below both views.
- The phone headline now has a visible Full brief action.

## [1.43.0] - 2026-12-20

### Added

- Open Ops Monitor on the live map or in More. Bookmark the view, go fullscreen and keep the map in place as you switch between hubs, traffic, weather reports and fleet activity.
- See local hub clocks and FAA disruptions, read raw and decoded METARs, and follow individual aircraft. The movement log compares consecutive fresh observations while the display is open.

### Changed

- Vercel Web Analytics counts selected feature actions by area of the site. The new events use fixed labels. Analytics URLs omit queries and fragments, and numbered flight pages are grouped together.

## [1.42.0] - 2026-12-20

### Added

- Plan a trip from Live Ops. Look up a flight or tail number, compare departures or layovers, or check a booked connection. Hide the tools once for a larger map on this device.
- Filter aircraft by type, hub and phase together. The 24-hour graph still covers the whole network.

### Changed

- A watched connection at risk takes priority over planning tools and support prompts. See the gate-to-gate interval and jump to the relevant backup flights.
- Search, My Flights and the route guides use the same names for each task.

## [1.41.0] - 2026-12-20

### Added

- Compare upcoming United departures by arrival time, aircraft, recent delays and later same-day options. Save up to five routes on this device.
- Compare two U.S. layovers against recorded arrival delays and onward schedules. Read dated, direction-specific guides for 52 routes.
- Watched connections now show recent changes, one-stop alternatives and nearby arrival airports. The checker can resolve both numbers when each still shows a previous leg.

### Changed

- Simplified donation choices and retired the daily calendar, public status endpoint and background requests for day credits.

## [1.40.1] - 2026-12-20

### Fixed

- The connection checker, saved trips and background alerts use the observation behind each connecting gate time. An old update at the final destination no longer disqualifies a fresh departure at the hub. An outdated connecting gate time no longer gives a reassuring initial verdict.

## [1.40.0] - 2026-12-20

### Added

- **My Flights.** Watch a pair of United flights to see the current layover, time lost, estimated walk and the reason a connection is at risk. Open the trip from a warning on any dashboard tab.
- **Later nonstops.** Compare departure boards for today and tomorrow, then copy a message for United. Only United can confirm seats and rebooking.
- **Optional connection alert.** On supported browsers, choose one saved pair for a warning if fresh estimates show a worsening high-risk connection. The privacy page explains what is shared and how to switch it off.

### Changed

- Search and flight details load on demand. Automatic donation and waitlist prompts stay out of travel disruptions. The first visit waits for a useful interaction.
- Live aircraft checks now distinguish the same route on different days.

## [1.39.2] - 2026-12-20

### Security

- Updated Astro and its script policy, the build tooling, the flight card compressor and the route matcher. Removed two development tools from the installation while retaining the HTTP types and UI states the site uses.

## [1.39.1] - 2026-12-20

### Security

- Updated the XML parser used by the FAA fallback, the Vite development and build tooling, and both semver lines. Updated their supporting packages and native binaries in the lockfile.

## [1.39.0] - 2026-12-20

### Added

- **United layover calculator.** Compare nine airports before booking. Change the arrival delay or the domestic and international legs to see the time left after walking. The targets are The Blue Board’s estimates.
- **Check and watch a connection.** Paste two flight numbers into search, check the pairing, then watch both flights together. My Flights keeps the selected legs through a reload. Background push notifications still follow flight numbers.
- **Airport shortcuts.** Search for a hub code to find departures, weather, FAA delays, the local guide and the layover calculator.

### Changed

- **Flight finder.** The public finder explains repeated flight numbers, coverage and on-time history. The site navigation, airport guides, sitemap and machine-readable guides now link to the travel tools.
- **Connection checks.** Missing gate times and missing airport codes no longer produce a reassuring verdict.

## [1.38.19] - 2026-12-20

### Fixed

- **Hub weather.** Hub reports, FAA alerts and airspace notices appear independently. Airports on saved routes no longer hold up the hub cards. Saved reports are labeled and expire after six hours. A missing reading no longer earns a green check.
- **Donations.** The strip waits until the tab is visible and the reader is finished with the phone flight sheet or a dialog. Opening checkout with the middle mouse button starts the usual quiet period.
- **Privacy.** Signup, notification and payment failures log diagnostic codes in place of provider messages that could include personal information.

### Changed

- **First load.** The browser can start loading the dashboard and React earlier. Shared controls and icons travel in fewer files. Secondary dialogs load on first use.

## [1.38.18] - 2026-12-17

**The automated pull-request review posts what it finds.**

### Fixed
- **Review comments.** The Claude review ran on every pull request and passed, but was never told to comment and did not have the tool for comments on a line. It now has both. The review still does not block a merge. Nothing on the site changes.

### Changed
- `CLAUDE.md`: the testing note says why bare `bun test` is wrong here, and no longer refers to a global rule that is gone.

## [1.38.17] - 2026-12-14

**The shared weather copy is kept for the nine hubs only.**

### Changed
- **Hubs only.** v1.38.16 kept a shared saved copy of every airport a weather request asked for. The 5-minute weather job refreshes only the nine hubs, so only they keep one now. Every other airport is asked of the aviation-weather service on each request and falls back to the server's own last observation, as before v1.38.16.
- **Hubs unchanged.** A hub is read, answered, saved and backfilled exactly as in v1.38.16. A request with no hub airport does not touch the shared copy.

## [1.38.16] - 2026-12-14

**Hub weather answers from a shared saved copy.**

### Changed
- **Faster weather.** When the weather answer was not already cached at the edge, the server asked the aviation-weather service for every airport on every request. It now keeps one shared copy per airport and answers from it when it is recent, and the 5-minute weather job keeps the nine hubs' copies fresh. An airport without a recent copy is asked for as before.
- **Same answer, same fallbacks.** The response, its headers and its checks are unchanged. If the shared copy cannot be read, the request runs exactly as before. An older copy is used only when the weather service does not answer, and is marked as such, as the per-server fallback already was.

## [1.38.15] - 2026-12-14

**A third setting for the flight-lookup limits, and an honest message when lookups are paused.**

### Added
- **`FR24_SUMMARY_LIMIT_MODE=ceiling`.** It applies the daily ceiling alone; everything else is only counted, as in `count`. Unset, `count` and `enforce` behave exactly as before.
- **A paused lookup says so.** In `ceiling` mode, when live flight lookups are paused the lookup dialog reads "Live flight lookups are paused until 4:00 PM. Schedule times still work." (the visitor's own time, with "tomorrow" when that is the next day) instead of "Lookup failed … try again in a moment."

## [1.38.14] - 2026-12-14

**A My Flights card says which leg its status is for, and alert texts name the route.**

### Changed
- **My Flights card.** One flight number often flies two legs a day. When the status, times and gates on a card come from another leg than the card's own route, the card now says so in one line: "Status shown is for UA794's EWR → SFO leg."
- **Background alert texts.** A delay, gate-change or aircraft-swap alert leads with the leg's route when both airports are known: "ORD→SFO is now expected to leave at 1:47 PM (scheduled 1:00 PM)."
- **Watch panel.** With background alerts on and more than 10 watched flights, the panel says so: "Background alerts cover up to 10 flights. You’re watching 12."

## [1.38.13] - 2026-12-13

**The ops brief's second check now removes what it flags, for three kinds of claim.**

### Changed
- **The stricter second check acts instead of only recording.** When it flags a sentence for stating yesterday's figure as today's, for attaching a figure to the wrong airport, or for naming the wrong kind of FAA program, that sentence is removed before the brief is published. A flagged headline is replaced by the code-written headline. If no item is left, or the result does not pass both checks again, the code-written brief is published instead. The fourth kind (whether a program is in effect) is still only recorded. `BRIEF_STRICT_CHECK=shadow` goes back to recording only; `off` turns the check off.

## [1.38.12] - 2026-12-13

**A dependency is updated to its patched release.**

### Security
- **`cross-spawn` 7.0.6 → 7.1.2.** It comes in through the shadcn command-line tool and Vercel's functions helper. The three advisories fixed between those versions apply to spawning commands on Windows; the site's servers run Linux and its own code does not call the package. Only the lockfile changes.

## [1.38.11] - 2026-12-13

**The flight-watch alerts no longer start in the same minute as the site's other scheduled jobs.**

### Changed
- **The flight-watch alerts start two minutes past the mark.** They still run every 5 minutes. They used to start in the same minute as the schedule warm-up, the brief and the Starlink sync, so their database calls arrived together. The other jobs keep their start minutes. A test keeps the alerts from sharing a start minute with any other scheduled job.

## [1.38.10] - 2026-12-12

**Schedule boards are loaded for the five days around today, and the weather and live-map functions check a request before passing it on.**

### Changed
- **Schedule boards are loaded for today and the two days either side of it.** Yesterday, Today and Tomorrow, the days the site shows, load as before, and so do the days a phone or computer with the wrong date asks for. A request for a day further away is answered from a stored copy if there is one, and otherwise as a board that is not loaded yet.
- **The weather function takes four-character station ids, asks for a repeated id once, and takes at most 40 stations in one request.** Every request the site makes is inside that.
- **The live-map function answers for United**, the one airline the site asks it about.

## [1.38.9] - 2026-12-12

**One ask, the same everywhere: "No ads, no paywall, just me. Please donate."**

### Changed
- **Every place the site asks for money now says one sentence and shows one button.** The sentence is "No ads, no paywall, just me. Please donate." The button says "Donate $17" where it goes to the $17 page (the strip, flight pages, the landed toast, About) and "Donate" where it opens the amounts or goes to the choose-your-amount page (the header, footer, menus, news and content pages, the welcome email). The amounts are plain sums: $5, $10, $17, $100 and "Other amount".
- **The ask no longer changes with the day.** It does not mention which day is covered, tomorrow, a date or a supporter's name, and the strip is no longer held back when the coming days are already covered. About's calendar and its record of covered days keep their words, and so does the thank-you page.
- **The $17 button always goes to the $17 page.** Before, when the site could not tell which day was open, the same button went to the choose-your-amount page under a different label.

Known limits: on a phone the sentence takes two lines in the strip. The sheet and panel no longer carry the line about adding a name at checkout; it stays in About beside the calendar. A supporter's name is shown in About and no longer in the strip, the menu or the toast.

## [1.38.8] - 2026-12-12

**My Flights: a missed connection says MISSED, a risk badge says when it had no FAA status, and a number the site cannot find is asked about less often.**

### Fixed
- **A missed connection stays on the card and reads MISSED.** When the inbound's estimate slipped past the outbound's departure the connection line vanished. A pair that was a connection by its scheduled times now stays paired and says which flight gets in after the other leaves. Two watched flights whose onward leg was scheduled to leave before the inbound gets in are no longer shown as a connection.
- **A risk badge carries "NO FAA DATA" when the FAA status could not be read or has gone stale**, so a low score is not shown as if the FAA picture were clear. The score itself and the number logged for grading it are unchanged.
- **A flight number the site cannot find is asked about again after a minute, then two, four and five minutes**, where it used to be asked every 15 seconds for as long as the tab stayed open. The card still says "status unavailable" just as soon.

Known limits: a flight that appears after a "not found" spell can show up to about five minutes later than before.

## [1.38.7] - 2026-12-12

**The "Cover a day" amounts no longer move after they appear, so a tap lands on the amount it was aimed at.**

### Fixed
- **The amounts in the phone's "Cover a day" sheet and the desktop panel hold their place.** A moment after the sheet opened, the line about today arrived and pushed every amount up by a row; a tap in that moment could land on a different amount. The sheet now reserves that row from the first frame, and the $17 button holds the width of its longest label, so nothing shifts when the status arrives. Measured at phone widths upright and sideways, at 150% text size and on the desktop panel: no movement in any state.

Known limits: on the desktop panel a supporter's name of about 29 characters or more still wraps the line about today and moves the amounts down one line, as before. The $17 button is a little wider than it was while the status loads.

## [1.38.6] - 2026-12-12

**The disruption index counts the flights that were due to leave, not the whole day.**

### Changed
- **The network disruption index counts a flight once its scheduled departure time has come.** It used to divide by every flight on the day's boards, so it started near zero each morning and crept up all day whatever was happening; a bad morning could read "Normal operations" until the afternoon. A cancellation announced early shows in the Canceled figure at once and enters the index when that flight was due to leave. The weights and the two thresholds (20 and 40) are unchanged, and the end-of-day figure equals the old formula's.
- **A floor under the divisor.** While fewer than 200 flights are due, the index is per 200 (or per every flight on the counted boards if they hold fewer), so a handful of early departures cannot swing the label.
- **A hub still showing its previous day's board is left out of the index** once another hub's day began more than 12 hours later. The card says which hubs are left out.
- **A band change is announced once.** A move up is spoken at once; a move down only when the index is 4 points under the line. The card's label and the left-out line are no longer re-read by screen readers on every refresh.
- **The ops brief's sentence about the index says what it counts**: "among the departures due so far at United's hubs".

## [1.38.5] - 2026-12-12

**A flight page for a number the site has no record of asks search engines not to index it.**

### Changed
- **Flight pages for unknown numbers carry `noindex`.** A plain flight address whose number has no row in the site's flight archive for the page's own 32-day window is now served with `noindex`. The page itself reads the same. A flight the archive knows keeps exactly the page, headers and caching it had.
- **When in doubt, nothing changes.** The page is marked only when the archive answers cleanly and is shown to be current and to cover the whole window. A slow, failing or partly refilled archive serves the page as before.

## [1.38.4] - 2026-12-12

**The ops brief records what a stricter second check would flag. No published brief changes.**

### Added
- **A stricter read of each brief, recorded only.** Airport by airport, it notes a figure beside the wrong airport, a ground stop called a delay program (or the reverse), a program in effect described as lifted, and yesterday's on-time figure said as now. What it flags is stored with the brief's internal check report (`verifier.strict`, codes only); `/api/brief` does not return it. `BRIEF_STRICT_CHECK=off` stops it.

## [1.38.3] - 2026-12-12

**A request to delete your flight-alert record is sent again until it gets through.**

### Fixed
- **Removing your last watched flight now reliably deletes the alert record.** If the delete request did not get through, the browser sends it again each time you open the site or come back to its tab, for up to 30 days, and stops once the site confirms or you watch a flight again.
- **A flight added while a resend is on its way keeps its alerts.** The browser posts the list again when a late delete settles.

### Changed
- **The privacy page** says the browser keeps the record's address while a delete is owed, and that it drops it on your first visit after 30 days.

## [1.38.2] - 2026-12-12

**Four-digit GoJet and CommutAir flight numbers can be looked up, and the flight lookups are counted per day.**

### Fixed
- **A four-digit GoJet (G7) or CommutAir (C5) flight number opens a flight card.** The lookup read G73375 as a code followed by five digits and refused it; a code that ends in a digit is now part of the airline code.

### Added
- **A daily count of flight lookups.** The three functions that ask the flight-data provider about one flight or aircraft share one counter per UTC day and log what they count. Every other answer is as before. Settings: see `.env.example`.

## [1.38.1] - 2026-12-12

**A Schedule tab left open past a hub's midnight no longer shows yesterday's flights under today's date, and "Yesterday" is never filled with this morning's aircraft.**

### Fixed
- **Each board remembers the day it was asked for.** After a hub's midnight the Schedule tab shows its loading state and loads the new day once, instead of drawing the old board under the new date. The hub's on-time chip, the disruption card and the equipment-swap badges read only a board for their own day. On a page that is not visible the load waits until the page is shown.
- **Search names a result's day as the dashboard names it now**, so a result found on a board loaded before midnight no longer opens the wrong day.
- **The live-feed stand-in is used only for the hub's calendar today.** Before 6 AM during an outage of the schedule source, "Yesterday" shows a stored copy or says it could not be loaded, where it used to list this morning's aircraft under yesterday's date.

Known limits: a daily flight number found on a board held from before midnight opens Yesterday's instance; a screen reader may hear "Operations status changed" once at the day change while the disruption figures are unavailable.

## [1.38.0] - 2026-12-12

**The ops brief and the delay explanation call the Claude API directly, and the site now has its own daily ceiling on model spend, which the delay explanation counts against too.**

### Changed
- **The brief and the delay explanation call the Claude API directly** with `ANTHROPIC_API_KEY`, instead of going through the Vercel AI Gateway. The model is the same, Claude Haiku 5.5, now named by its Claude API id `claude-haiku-5-5`, and the requests are otherwise unchanged. `BRIEF_MODEL_ID`, when set, must be a Claude API model id.
- **`AI_GATEWAY_API_KEY` and `AI_GATEWAY_BASE_URL` are no longer read.** Without `ANTHROPIC_API_KEY` the delay explanation answers 503 and the brief publishes its template, as they did without the gateway key. A key that is blank or only whitespace counts as no key.
- **The key is only ever sent to `api.anthropic.com`.** The host is fixed in code (`api/_claude-client.ts`, the one place both features build their client), so `ANTHROPIC_BASE_URL` in the environment is ignored.
- **The delay explanation answers by its deadline even while the SDK waits to retry.** The model call is raced against a deadline 12.5 seconds from the start of the request, as well as aborted, because the SDK's wait between retries does not watch the abort signal.
- **The brief's fallback reasons are renamed.** A billing problem or a reached Claude API spend limit is now `provider_billing` (it was `gateway_budget`), and a refused key or a missing permission is `provider_forbidden` (it was `gateway_forbidden`). Briefs stored before this release keep the old names.
- **The delay explanation pauses for five minutes on an account-wide refusal from the Claude API:** a 402 billing error, the monthly spend limit (a 429 that is not a rate limit), a spend limit the account owner set (a 400), and, as before, a credit or billing 400 and an account-level 403. Visitors get the calm "temporarily unavailable" message meanwhile.
- **`BRIEF_DAILY_USD_CAP` is never more than `AI_DAILY_USD_CAP`.**

### Added
- **A site-wide daily ceiling on model spend:** `AI_DAILY_USD_CAP`, default $5 a UTC day for the brief and the delay explanation together. The brief's share (`BRIEF_DAILY_USD_CAP`, default $0.50) is set aside first and the delay explanation gets the rest, so it can never use up the brief's share. `0` stops every model call. The gateway's daily budget does not apply to direct calls, so the site keeps its own.
- **The delay explanation counts its spend.** Each call's cost is booked under `delay-explain` in `feature_spend_daily` (from the response's usage, or the most the call could have cost when the response did not say), and before each call the explanation checks that the day's spend plus the call's worst case stays under its share. Over it, visitors get the calm "temporarily unavailable" message and no model call is made. When the shared count cannot be read, explanations keep working against a count kept per server instance, with a smaller allowance of $0.50 an instance a day.

Known limits: the ceiling is counted per UTC day. When the database cannot be read, the delay explanation's ceiling holds per server instance ($0.50 each), not across instances. Requests that arrive together can each pass the check, so the ceiling can be passed by one call's worst case (a fraction of a cent) per such request. A call the SDK retried is booked once. The Claude API is a single provider: if it is down, the brief publishes templates and the delay explanation cannot answer until it recovers.

## [1.37.25] - 2026-12-12

**The test suite stops failing at random: a Schedule load that outlives the dashboard now stops instead of running on, and three timing-sensitive tests wait for the thing they test.**

### Fixed
- **A Schedule load still running when the dashboard is torn down stops where it is.** After the dashboard's "Try again" (or at the end of a test), a load, a retry waiting out its backoff or the background preload left over from the old dashboard no longer goes on to request boards or set state. A dashboard that stays up behaves as before.
- **Tests wait for the event, not the clock.** The followed-link tab tests wait for the browser's own history event instead of a fixed 20 ms, the every-fire rollover test has a 30-second limit, and a new test loads a board with React's StrictMode on.

Known limit: right after "Try again", the fresh dashboard can ask for one board once more than it used to.

## [1.37.24] - 2026-12-12

**The Live map, Fleet and Starlink tabs stop saying "live" for data that is not: a stale feed is labelled stale, older counts carry their date, and the selected flight keeps its marker.**

### Fixed
- **The selected flight keeps its marker on the Live map** when a hub or phase filter would hide it. Counts and the list are unchanged.
- **Fleet and Starlink say STALE when the header does.** With the flight feed stale, the Fleet card's badge and the Starlink hero chip read STALE with the time of the last good reading instead of LIVE, the board's subtitle says "airborne as of" that time, and the Special cards' airborne dot stops pulsing. With no feed at all, nothing claims "airborne live".
- **"Live Fleet Status" dates the counts that come from the fleet database** with a line under them.
- **Tokyo and Guam departure times on the Starlink board carry their time zone** (for example "10:30 GMT+9").
- **An older saved copy of the Starlink roster is labelled** with one note under the roster heading. Everything else on the tab works as before.
- **A phase filter shows exactly the aircraft its count counts**, and an aircraft on its takeoff or landing roll is drawn and named as on the ground, matching the sidebar.

Known limits: on the saved roster the "Aircraft Equipped" number is not itself labelled; the flight panel can name a rolling aircraft's phase differently from its marker for the minute a roll lasts; some headings ("Live Fleet Status", "Airborne Now") keep their names while the feed is stale; on phones narrower than about 350 px the Starlink chip row takes one more line when the feed turns stale.

## [1.37.23] - 2026-12-12

**The email sign-up says plainly when it cannot take an address instead of "please try again" forever, signing up twice keeps the first sign-up, and the landed toast remembers a tap.**

### Fixed
- **An address the email list cannot store gets a clear answer.** The sign-up accepted addresses with an apostrophe, an accent, an ampersand, a trailing dot or an underscore in the domain; the list refused them, and the visitor was told to try again every time. The sign-up now checks with the list's own rule (`src/lib/waitlist-email.js`) and says the limit is on the site's side, not a mistake in the address. An address that looks like a typing slip keeps the ordinary "Invalid or missing email address". The list's rule itself is unchanged.
- **Signing up again keeps the first sign-up.** A second sign-up with the same address wiped the first one's feature request and source. The first source now stays, and the feature request is replaced only when the new sign-up carries one.
- **One welcome email per sign-up.** Two quick submissions (a double Enter) could both send it. Only the request that creates the list entry sends the email, and the dialog ignores a second submit while the first is in flight. The daily cap on welcome emails is unchanged.
- **The landed toast remembers a tap on its link** for 90 days, as the support strip does, instead of asking again. A middle-click counts as a tap. The privacy page's "In your browser" section says so.
- **The cover-a-day calendar says its days are counted in US Central time**, once, under the calendar.

Known limit, unchanged: after a payment, the "today" line can take about five minutes to show the cover.

## [1.37.22] - 2026-12-12

**A dashboard file that fails to load reloads the page once instead of leaving a dead tab, link extras leave the address bar once they are used, and a stalled live-feed request no longer freezes the map.**

### Fixed
- **A script file that fails to load reloads the page once.** Tabs and overlays load their code when first needed. When a file was gone (a new version went out while the tab was open, or a network blip), the tab showed an error that "Try again" could never clear, and one failed overlay file replaced the whole dashboard. The page now reloads once (`src/lib/chunk-reload.js`), recording the attempt first so it cannot loop, and each overlay has its own boundary, so a failed overlay shows nothing instead of taking the dashboard down. The privacy page says a tab remembers that one reload.
- **Link extras leave the address bar once they are used.** After arriving on `/?tab=schedule&hub=ewr` and moving to another tab, a reload or a copied link opens the tab the visitor is on. `?waitlist=`, `?aircraft=`, `?q=` and a flight lookup's `?flight=` leave when their dialog closes, each only its own. Tracking parameters and an open flight's link stay, and arriving on a link and staying keeps it exactly as it was.
- **The arrival link's hub is used once.** After the visitor's first change of tab, a Live view that loads late no longer filters the map or pulls the visitor back to it. Known limit: a saved address that carries a hub and another tab's hash (`/?hub=ORD#schedule`) no longer filters the Live map when Live is opened later; the site's own links never produce that form.
- **A live-feed request gives up after 35 seconds** (`FEED_TIMEOUT_MS`) and falls into the existing retry ladder, so a connection that never answers cannot block every later poll, the Refresh button and the return-to-tab refresh.
- **A failed save of the home hub is silent**, like every other preference, instead of crashing the dashboard when browser storage is full.
- **Only a middle-click counts as a secondary click on the support links.** A right-click no longer does; left clicks are unchanged.

## [1.37.21] - 2026-12-12

**The backup reader for FAA airport status reads the FAA's real XML, fog reported in metres is read, and yesterday's bad day no longer reads as "Disrupted" now.**

### Fixed
- **The FAA backup reader reads the real document.** When the FAA's JSON source is down the site falls back to the XML one, and the reader was written against a hand-made sample: on the real document it found nothing and answered "no programs", so a ground delay program in force disappeared from the site. It is now tested against a saved copy of the FAA's own feed. A document it cannot read in full is never served or stored as "no programs": the last good answer is served marked stale, or the existing error. A closure counts as a whole-airport closure only in its plain form; anything narrower, or one that states a purpose, is listed as a notice. A ground stop's end time is kept only when it is an absolute time.
- **During an outage the FAA is asked at most once per 30 seconds per server instance**, and the failure is logged once per window. The last good answer is still looked up and served on every request. Known limit: an instance with nothing to serve can take up to 30 seconds longer to show the FAA's recovery.
- **Visibility reported in metres is read** (`visibilityMiles`), so fog at Tokyo Narita or Guam is no longer scored as clear weather. The statute-mile group wins when present.
- **A figure from yesterday's board is yesterday's.** Before a hub's first flights of the day its on-time figure still comes from yesterday's board; under 50% there set the network status and the brief's tone to "Disrupted", and the brief's facts called it "so far today". The network status now takes its worst hub from today's readings only, and the brief, its prompt and the fallback template state such figures in the past tense with "yesterday". "Yesterday" is the hub's local day.
- **The brief is rewritten when an FAA program's listed end time passes**, instead of describing it until something else changes.

## [1.37.20] - 2026-12-12

**The feed, sitemaps and llms files load for any client, the privacy page says what the site really stores, and a hub page's departed count matches its board.**

### Fixed
- **The feed, the sitemaps and the llms files are served whatever the `Accept` header.** A client that asked for `/feed.xml` as RSS, a sitemap as XML or `/llms.txt` as plain text got a 406 naming only HTML and Markdown. A request for a known file now goes straight to the static file (`isStaticAssetPath`); only page routes can answer 406, and pages negotiate as before.
- **The privacy page says what flight alerts store and how to delete it.** It names the push address and keys, the watched flights and what was last seen of them, the push services that deliver alerts, and how the record is removed. It also lists the map and radar tile hosts the dashboard loads from, adds an "In your browser" section for what is kept on the device, says how long an IP address is held for rate limits, notes that a donation emails the site's owner its amount and optional display name, drops a service the site no longer loads, and carries a "Last updated" date. Tests tie the sentences to the code (stored columns, allowed hosts, storage keys, limiter windows).
- **A hub page's departed count no longer reads lower than its own board.** A flight shown as departed with no departure time recorded yet was left out of "N departed", so the line could count fewer departures than the rows under it. The board data now carries a whole-board `untimed` count and the line adds it. Known limit: the figure is each answer's own, so in two rare cases (an answer built without the live overlay; a sighting that moves to a flight number's second leg) it can step down until the next answer.
- **"N canceled" says it counts confirmed cancellations only**, in words from tablet width up and in the tooltip at every width, using the Schedule tab's wording.
- **The documents written for AI agents say what is true.** The Markdown version of `/news` points to the feed and the sitemap for the full story list; the llms files name the four pages that have a Markdown version and say what an address under `/flight/` answers.

## [1.37.19] - 2026-12-12

**A flight alert that fails to send is sent on the next run instead of being lost, and a busy push service can no longer cost a subscription.**

### Fixed
- **A failed alert send is retried.** The alert job stored a flight's new state before it knew the send had worked, so one busy answer from the push service lost that alert for good. A failed send is now sorted into one of three kinds (`pushFailureKind`): the address is gone (the subscription is removed at once, as before); the send can never work (not retried, counted, and the subscription is removed at three); or the failure is passing, such as no answer or a busy push service (the old state is kept so the alert goes out on a later run, and the subscription is never removed for it). Subscriptions with a recent failure are served after every healthy one.
- **Each send has a 10-second limit**, so one push service that never answers cannot hold up a run. Known limit, unchanged: the sends are made one after another and the limit bounds each send, not the run.
- **A second alert for the same flight sounds again** instead of replacing the first one silently.
- **Alert times name their zone honestly.** Seven airports are added to the zone table (BNE, NAN, BLR, AMM, GYE, MAN, YAP). An airport still missing prints its time as UTC and says so; "local" appears only when the zone is known.
- **Tapping an alert opens the flight page for the watched leg** (flight, route and departure day) instead of a dashboard search by flight number, which could land on another leg or on nothing.
- **The alerts sign-up uses the site's own flight-number rule.** A leading zero is the same flight (`UA0929` is `UA929`), numbers that cannot exist (`UA0`) are dropped, and a subscription whose keys are not the shape browsers send is refused.

## [1.37.18] - 2026-12-12

**The Schedule tab says when its board was really built, equipment swaps compare a board only with the same day, and a hub's on-time chip no longer mixes days.**

### Fixed
- **"Data as of" is the board's build time.** The stamp was worked out from when the browser received the board, which missed time spent in the network cache or the offline copy, so it could read up to about an hour too fresh, and an offline copy opened hours later showed no age at all. The stamp now reads the board's own build time (`boardAsOfMs`), the age is the board's real age and never less than the age the server reported (`boardAgeSec`), and a board built on another day carries its date ("data as of Dec 11, 5:20 PM CST"). Dates and times are the hub's own.
- **The warning banner on an old or partial board is settled once per board.** It is an alert region, so its age and tone are worked out when the board is first shown (`boardConditionAt`) and stay as they are while it is on screen.
- **Equipment-swap warnings compare a board only with an earlier load of the same day.** Today's aircraft were compared with whichever board the browser saved last, which could be another day's flights. Snapshots are now kept per hub, direction and day (yesterday, today and tomorrow); older ones, including those saved before this change, are removed, so a returning visitor's first load reports no swaps, once.
- **A hub's on-time chip, when worked out in the browser, uses today's departures board only.** Yesterday's flights and arrivals could be counted into "today's departures". With only another day's or an arrivals board loaded and no server figure yet, the chip shows a dash.

## [1.37.17] - 2026-12-12

**Wording that was no longer true is corrected: the radio story, a few fleet and hub dates, and the hub pages' FAQ search data.**

### Fixed
- **The Ground Stop Radio story no longer promises a tape that is gone.** The companion page removed its transcripts and audio on December 12, 2026, as its data provider's terms require, and now keeps a written summary. The story's headline, summary, search description and body say so, and the story is marked as updated. The dashboard's news banner prints the new headline.
- **Fleet and hub pages no longer describe past dates as still to come.** The A321XLR's first transatlantic flights (December 1, 2026), Dulles Concourse E's opening (November 10, 2026) and O'Hare Concourse E's groundbreaking (November 17, 2026) are written in the past tense. Dates that could not be confirmed as having happened are written as what was scheduled.
- **Each hub page's FAQ search data is now exactly the FAQ the page shows.** The two had drifted: seven pages published a question the page never showed, and all nine worded questions or answers differently from the page. The search data is now built from the visible FAQ (`hubFaqEntries` in `src/lib/hub-content.js`), and a test compares the two on every built hub page.
- **Narita and Guam: the "Is United delayed today?" answer points to the departures board on the page,** instead of a dashboard tab under a name the tab does not have.

## [1.37.16] - 2026-12-12

**A donor's name now shows on the day their gift covers.**

### Fixed
- **A gift that covers a full day is shown under its donor's name.** The support page says a name added at checkout shows on the day you cover. Each day used to be paid from the oldest money first, so once an earlier gift had left a few dollars over, the next full-day gift read "2 supporters" instead of its donor's name, and so did every full-day gift after it. A gift's own money now pays for its own days first. Older leftover money waits until leftovers add up to a day, and that day still reads "N supporters".
- **Which days are covered does not change.** For any history of gifts the same dates are covered, the same number of them, with the same amount left over. Only whose name is on a day can differ (`allocateDays` in `src/lib/cover-a-day.js`).

## [1.37.13] - 2026-12-10

**The email pop-up no longer opens by itself. It is now a one-line strip under the board.**

### Changed
- **The "Stay in the loop" pop-up is now a one-line strip under the board.** It arrives at the moment the pop-up used to open: after the same amount of use, once the page has been quiet for 3 seconds, with no dialog or panel open and the tab in view. The sign-up form opens only when a visitor taps "Get updates". Nothing covers the board any more.
- **Arriving counts as asking.** When the strip arrives it stores what closing the pop-up stored, so it stays away for 30 days, as the pop-up did.
- **A visitor who left the page with the pop-up still open is no longer asked again soon.** The pop-up stored nothing until it was closed, so it could open again on a later visit. Of its 252 opens in the 30 days to Dec 8, 165 were closed and 8 ended in a sign-up, which leaves up to 79 that ended that way. The strip stores on arrival, so that visitor now gets the email ask once in 30 days and the money strip on the other visits.
- **Both strips' buttons are outline buttons, not filled blue,** and both strips sit in one shared band of the same height (`src/app/features/engagement-band.ts`).
- **Closing the sign-up form with Escape returns focus to "Get updates".** After a sign-up, focus goes to "Find a flight".
- **`email_prompt` analytics:** `shown` now means the strip arrived (it was the pop-up opening), a new `open` means its button was tapped, `later` is the strip's ✕ (it was the pop-up's close), `submit` is unchanged. `waitlist_strip` no longer fires. Sign-ups through the strip are stored with the source `deep-use`.
- **Why:** in the 30 days to Dec 8 the pop-up opened 252 times, was dismissed 165 times and collected 8 addresses; the money strip was shown 914 times and its button tapped 6 times. The owner asked for both asks to stay but be less prominent. Expect fewer sign-ups than the pop-up's 8 a month.

### Unchanged
- **The money strip,** apart from its outline button and the shared band. When it appears, what it stores and its `donate_prompt` events are as they were.
- **How often each ask appears, for a reader who closed the pop-up.** A daily reader who closed the pop-up, and now leaves the strip alone, sees the money strip 29 times and the email ask once in 30 days, before and after. (The one visitor for whom it differs is under Changed: one who left with the pop-up still open.) The 60/40 split, one ask per visit, the 30 days after a ✕, the 90 days after a tap on the money button, and every other support link (header, flight page, landed toast) are as they were.

### Removed
- **`EmailPrompt.tsx`,** the component that opened the pop-up by itself.

## [1.37.12] - 2026-12-09

**The Trackers section is removed. Its old addresses forward to the hub pages.**

### Removed
- **`/trackers` and the pages under it are gone:** the hub projects tracker, the control tower tracker, their per-hub pages and their CSV and JSON downloads, with the data files and components behind them.
- **The "Infrastructure watch" card is gone from the Delays tab,** and the "Construction & Modernization" box from the eight hub pages that had one.
- **The Trackers link is gone** from the header, the phone menu, About, the 404 page, the legal popover, the homepage's plain-HTML navigation, Newark's "More" list, the sitemap, the RSS feed, llms.txt, llms-full.txt and the Markdown version of the homepage. The contact page no longer mentions tracker corrections.
- **The three tracker share images are gone** and are not forwarded: those addresses now answer "not found".
- **Why:** the section took 116 of about 9,600 US page views in the 30 days to Dec 8. It was about 7,900 lines of pages, data and tests.

### Changed
- **Old tracker addresses redirect permanently.** A per-hub tracker page goes to that hub's page, with or without a trailing slash, and everything else under `/trackers` goes to `/hubs`, the CSV and JSON downloads included.
- **`isIsoDay` moved to `src/lib/iso-day.js`,** because the news pages use it too.

## [1.37.11] - 2026-12-09

**"Ask the board" is removed. The search box goes back to finding a flight, a tail or a route.**

### Removed
- **The "Ask: …" row, its example questions and the answer chips are gone** from the ⌘K search and from the Live, Schedule, Fleet and Starlink tabs. Searching by flight number, tail number or route works as before, and so does every filter.
- **`/api/ask` and its model call are gone,** with `scripts/ask-eval.mjs` and the `ASK_MODEL`, `ASK_DAILY_USD_CAP` and `ASK_MODEL_ID` settings. The brief and the delay explanation keep their own settings.
- **Words the Ask row answered by itself no longer do anything.** Typing "denver", "starlink" or "B789" and pressing Enter used to filter the Live map or open a tab, with no model call. The search now says "Nothing airborne matches that." and offers the Schedule tab. A search with no letters in it, like "787-9", never got the Ask row: it was, and still is, read as a flight number (UA7879).
- **A bare airport code and Enter picks a flight.** While no loaded board has a row for it, typing DEN and pressing Enter used to filter the Live map to Denver. It now opens the first flight in the air whose route includes DEN. Once a loaded board has a match the Ask row was not offered, so the search behaves as it did.
- **The privacy page's sentence about typed questions is removed** with the feature it described.
- **Why:** in the 30 days to Dec 8 it was used 20 times by 14 visitors, and 11 of those 20 questions were ones it could not answer. It was about 4,200 lines of code and tests.

### Changed
- **The rule that hides the on-time percentage while the Status filter picks the rows now lives in `src/lib/board-stats.js`.** It sat in an Ask file. Its behaviour is unchanged.

## [1.37.10] - 2026-12-10

**A flight's link on a board now opens that flight, not another flight with the same number.**

### Fixed
- **A board row's link opened the wrong flight.** One flight number is often flown as several flights in a day: UA564 flies Chicago to Houston and also Houston to Calgary. The link on the Chicago to Houston row opened the Houston to Calgary flight, on another day and another aircraft. A row's link now names its own origin, destination and day (`/flight/UA564?from=ORD&to=IAH&date=2026-12-10`), and the flight page shows that flight or says it has no record of it. The dashboard boards (table rows and phone rows), the hub page boards, and the flight page's Share and its preview card all carry it.

### Added
- **The flight page lists the other flights with the same number** for yesterday, today and tomorrow, each as a link.
- **A flight the page has no record of says so** and offers the flights it does have.

### Changed
- **`/api/flight` accepts `from`, `to` and `date`** and answers for exactly that flight. A flight's day is the date of its scheduled departure in the origin airport's local time; a row with no scheduled departure gets a plain link, never a guessed day.
- **A plain `/flight/UA564` still opens the flight in progress or the next to leave.** Its answer differs from before in four fields: `legs` and `asked` are new; `aircraft` and `tail` no longer come from another flight with the same number; `lastSeen.date` is the departure date at the origin; and `leg.serviceDate` for a flight only a board holds is the day the archive files it under.
- **For a flight the archive does not hold yet, the page reads the hub's stored board.** Only 63 boards are ever read (each hub's departures for three days and arrivals for four), each at most once in five minutes per server instance, whatever addresses visitors make up.
- **Fourteen more airports have a time zone:** Saipan, Palau, Chuuk, Pohnpei, Kosrae, Kwajalein, Majuro, Fukuoka, Nagoya, Sapporo, Evansville, Bloomington-Normal, Lansing and Kalamazoo. Their times print in the airport's own time, and their board rows link to their own flight. A test fails when a recorded board holds an airport with no zone.
- **A board row whose flight number carries a letter suffix has no flight-page link,** because the plain number is a different flight.

### Not changed yet
- **The panel that opens when a row is tapped still looks a flight up by number alone,** so on a phone it can still show another flight with the same number. The number printed in the row is the link that opens the right flight. The panel's own fix follows separately.

## [1.37.9] - 2026-12-09

**The dashboard now counts, anonymously, which tabs people open and which hub boards they look at.**

### Added
- **`tab_open { tab }`** is sent once per tab per page load, including the tab the page lands on.
- **`hub_view { hub, how }`** is sent once per hub per page load when the Schedule tab shows that hub's board. `how` says why the board shows it: `default` (Chicago, with no home hub saved), `saved` (the visitor's home hub), `chosen` (the board's hub control) or `link` (an address or a followed link that names the hub).
- **Nothing else travels.** Each event carries one tab id or one hub code and the reason, from fixed lists in `src/lib/view-tracking.js`; a value outside the lists sends nothing. No flight, search text or address is included. The privacy page already covers this ("page views and interaction events via Vercel Web Analytics") and is unchanged.
- **Why:** Web Analytics sees one address, `/`, for the whole dashboard, so there was no way to tell which of the eight tabs or nine hubs anyone uses. Decisions about what to keep, cut or put first need that. Expected cost is under $1 a month at Vercel's $3 per 100,000 events.

## [1.37.4] - 2026-12-09

**A flight the schedule provider has no word on now reads "No update" instead of "Likely Canceled", and no longer counts as a cancellation.**

### Fixed
- **"Likely Canceled" was wrong almost every time.** The schedule provider marks a flight `CanceledUncertain` when it has no word on it. The boards showed that as "Likely Canceled", and the disruption score counted it as a cancellation. In a check of 100 board rows against a second source on Dec 9, all 8 rows marked "Likely Canceled" had not been canceled: 7 flew and 1 was delayed to the next morning. Later that night the seven hub departure boards carried 126 such rows.
- **The boards read only a quarter of the live feed's sightings.** The table of flights the live feed has seen held 4,021 rows for the last 36 hours, and the read that loads it stopped at the database's 1,000-row page limit. It now reads every page, in two round trips. Those sightings are what turn a row the provider has no word on into "Departed", put the LIVE badge on a row and fill in a tail.

### Changed
- **Such a row reads "No update" in neutral grey** on the boards, the hub pages, the flight page and saved watches. It is never presumed departed or landed from the clock alone, and never scored as a delay from the clock alone.
- **Only confirmed cancellations count** on the board's Canceled card, the Delays tab, the hub pages, the brief and the disruption score.
- **The schedule stat strip has an "N no update" chip** beside "presumed departed", for rows whose time has passed with no word. The cards and chips still add up to the board total.
- **A watch saved while a flight read "Likely Canceled" now reads "No update".** Entering that state never sent an alert, and still does not. When the provider's word comes back the watch shows it ("Expected", "Departed"), as it did before.

### Removed
- **`cancellationsLikely` and `likelyCanceledSeenFlying` are gone from `/api/irops`,** with the "+N unconfirmed" line and the footnote on the Delays tab, the "likely canceled (unconfirmed)" figure on hub pages, and the "Possibly canceled, not confirmed" wording on the flight page.

## [1.37.3] - 2026-12-09

**The site now has an About page and a Contact page, linked from the footer of every content page.**

### Added
- **`/about` says what The Blue Board is,** who it is for and what not to use it for, where its data comes from, that it is not affiliated with United Airlines, Inc., and how it is paid for. Every sentence restates something the site already says (llms.txt, the dashboard's About dialog and Sources tab, the "cover a day" lines); the cost sentences come from `src/lib/cover-a-day.js`, and the page links no payment of its own.
- **`/contact` gives the one address, hello@theblueboard.co, as a plain email link,** with what to write about (bug reports, data corrections, feature requests, press), the city the site's structured data already gives (Los Angeles, California), and the privacy page for unsubscribing or deletion. No form, no phone number, no promised reply time.
- **Both pages are in the sitemap, the footer and the 404 page,** and in the URL tables of llms.txt, llms-full.txt and the homepage's Markdown version. Each carries an AboutPage or ContactPage node that points at the existing Organization (`src/lib/trust-pages.js`).
- **Why:** the site's "Is Agentic" audit scored 100 with one partial check, "Trust anchor pages", which found only the privacy page and asked for real About and Contact pages of at least 500 characters each. Both were 404s. This is not expected to move traffic.

### Changed
- **The footer's first row has five links,** The Blue Board, About, Contact, Privacy and Open Dashboard. On a phone it wraps, and each separator stays with the link after it.

### Removed
- **`docs/` is cut from 37 files to 11:** the five screenshots the README shows, the push-alert setup guide, and five specs the code points at. The planning notes, link inventories, hand-off note and review write-up are gone; nothing in the code or the tests read them.
- **Two of the specs moved into `docs/specs/`** as `schedule-phase2.md` and `links-everywhere.md`, and the eight comments and `DESIGN.md` rows that name them now give the new paths.
- **Three of the removed notes named a folder on the build machine by its full local path.** The name test in `tests/author-credit.test.js` now reads `docs/` too, so a pasted local path fails the suite.

## [1.37.2] - 2026-12-09

**"Why might this flight be late?" now records what each answer cost to write.**

### Added
- **Each delay explanation logs its token counts and how the reply ended.** The brief and "Ask the board" already record tokens and stop reason for every model call. The delay explanation recorded neither, so its cost, and the share of its replies that reach the length limit, could not be counted. One log line per model call now holds the model, whether the fact sheet was sent, the input and output tokens, and the stop reason. It holds counts only, never the flight's facts or the explanation. An answer served from the cache logs nothing, because no model was called. Nothing a visitor sees changes. (`api/delay-explain.ts`)

## [1.37.1] - 2026-12-02

**A My Flights card no longer sits on "LOADING…" when the site already has the flight's times.**

### Fixed
- **A watched flight's card could stay on "LOADING…" with "RISK N/A" for as long as the page was open.** Two parts of the page ask for a watched flight's times: the My Flights tab, and the flight-watch alerts that run on every tab. They share one poller, so each flight is asked about once, but each part heard only the answers to requests it had started itself. When the alerts asked first, the card never got the answer, and a reload did not reliably fix it. Every answer now goes to both. On a local build with three watched flights, opening My Flights directly left cards stuck on three of three tries before the fix and none of three after it. The same gap could leave the alerts working from old times when the card had asked first. It had been there since 1.13.0. (`src/app/views/myflight/useFlightTimes.ts`)

## [1.37.0] - 2026-12-02

**The delay-risk score now weighs FAA actions by what they do to your flight, regraded against three weeks of its own predictions.**

### Changed
- **A ground stop where you are going now counts for more than one where you are leaving from.** A ground stop holds flights bound for the airport at their gates; it does not hold departures from it. The score had it the other way round. A ground stop at your destination now adds 35 points (it added 20) and one at your departure airport 25 (it added 30). Graded against about 43,000 logged predictions for hub departures from November 10 to December 1 against when the flights really left the gate, where 17% of ordinary flights left 30 minutes or more late: 58% did with a ground stop at the destination, 41% with one at the departure airport.
- **A ground delay program counts by its own average hold and by whether your flight lands before it ends.** A program holds flights due to land at its airport, at the airports they leave from, until its scheduled end. For a flight due to land at your destination before that end, the score now goes by the program's own average hold: 50 points at 90 minutes or more, 38 at 45 to 89, 12 under 45. A flight due to land more than an hour after the scheduled end gets 4 points, and one due within that hour the ordinary weight. Until now a program counted 12 to 20 points whatever its end, stepped on the airport's longest listed hold: Phoenix's program on December 2 averaged 43 minutes and was scored on its 587-minute outlier. A program at your departure airport, or one at your destination when the site does not know when your flight lands or when the program ends, counts at the ordinary weight: 12 points (16 at the departure airport), plus 4 when its own average hold is 45 minutes or more and 8 when it is 90 or more. The factor under the explanation says which case applies, for example "Ground delay program at PHX (ends before this flight lands)".
- **Departure delays at your destination no longer raise the score.** They slow flights leaving that airport, not yours landing there; on the log 21% of those flights left 30 minutes or more late, against the usual 17%. Arrival delays at the destination now count even when departure delays are listed there too, which they did not before.
- **A delay seen only in the arrival estimate says so.** When the only sign of a delay is a later arrival estimate, with no new departure time, the factor reads "Arrival estimate 95min late" where it read "Already 95min delayed", and it adds at most 30 points. On December 2 four of eleven posted delays were arrival-only, and one, 644 minutes, was gone half an hour later.
- **A routine FAA closure notice no longer counts as a closed airport.** Notices for a nightly closure window, for general aviation only or for one runway were already ignored by the hub strip, the network status, the ticker and the brief. The risk score and its explanation now ignore them too.
- **"Reduced arrival rate" is gone from the factors.** It fired almost only at San Diego, whose normal rate sits just under the line it used, and those flights left late no more often than any others.

## [1.36.0] - 2026-12-02

**"Why might this flight be late?" is now handed the facts with the arithmetic already done, and the risk factors lead with the average delay.**

### Changed
- **The delay explanation is given values, not ready-made phrases.** Until now the page sent short phrases such as "Ground delay program at PHX (up to 587m)" and left the AI to work out what they meant. On December 2 that turned a program whose average hold was 43 minutes into "up to about 10 hours", and described a ground delay program at the destination as a wait on arrival, when it holds flights at their departure gates. The page now sends the values behind the risk score, and the site's server writes them out as a plain-English sheet with the arithmetic done. The explanation now gets the FAA's average hold, the reason it gives and when the program is scheduled to end; times on each airport's local clock; the size of a posted delay and where it comes from (a new departure time, or only a later arrival estimate); and what each FAA action means for this flight: whether it would hold this flight at its gate, and whether the flight leaves or lands inside the program's hours. A reason the FAA feed gives only as a fragment ("LOW", for a program it had listed as "low ceilings" an hour earlier) is left out. The AI's instructions were rewritten for that sheet. The length limit went from 210 to 260 tokens: across the 170 replies of the final measurement the longest was 179 tokens. A page opened before this release keeps getting the old explanation until it is reloaded.
- **The FAA risk factors lead with the average.** In the contributing factors under the explanation and on the flight page, a ground delay program reads "Ground delay program at PHX (avg 43m)" where it read "(up to 587m)", and departure and arrival delays read as the FAA's range, "(16-30m)", when it gives one. The risk score is unchanged.
- **A flight that has already gone is told so.** My Flights keeps its "Explain Delay Risk" button after a flight leaves. For a flight that is in the air, has landed, is cancelled or was diverted, the explanation now opens with that, then gives how it left against its schedule and when it is due to land. The risk level forecasts a late departure, so the explanation says it no longer applies. Before this, the first real request from a My Flights card, for a flight eight minutes from landing, came back "likely to leave on time". The status word is checked against the flight's own times first: one flight number flies several legs a day (on December 2, UA479 was in the air from Cincinnati to Denver while its Denver to Phoenix leg was two hours from leaving), so a leg whose departure is still more than 15 minutes ahead gets the ordinary explanation. And when the site's live times for a flight number are for a different leg than the one on your card, the explanation says that it has no times for your leg yet and describes the two airports, where it used to be handed the other leg's times.
- **My Flights: your connection and your aircraft, said plainly.** A connection is described in the words the card uses (comfortable, tight but workable, very tight, missed) where the AI was handed a bare rating, and a connection at risk names the flight that is cancelled or diverted. When a delay is posted, the explanation is told whether the minutes between your flights already count it, so it no longer takes the delay off a figure that includes it. When the aircraft assigned to your flight has already landed at your departure airport, the explanation says so.
- **Measured on 26 flights from the December 2 boards, 78 replies before the change and 78 after:** replies stating a number that was not in what they were given went from 12 to 0, replies quoting a raw minute count over two hours ("587 minutes") from 21 to 0, and replies opening with the flight number from 72 to 0. A flight with nothing going on got more than one sentence 11 times in 12 before and 2 in 12 after. Replies run a little longer overall: 58 words on average, up from 56. Eight more cases for a flight that has gone were run four times each, and none of the 32 replies forecast a departure. Sixteen cases for connections, the aircraft and a multi-leg flight number were run three times each, with no number that was not on the sheet in any of the 48 replies.

## [1.35.1] - 2026-12-02

**"Why might this flight be late?" now runs on Claude Haiku 5.5, the model the brief and "Ask the board" already use.**

### Changed
- **The delay explanation moved from Claude Haiku 4.5 to Claude Haiku 5.5.** It was the last feature on the older model. All three AI features now read one model setting, so the next model change moves them together. The wording of the prompt is unchanged. The request now switches the model's thinking off (Haiku 5.5 thinks by default, and thinking would use up the short length limit before any answer was written) and the length limit went from 160 to 210 tokens, because Haiku 5.5 counts the same text as about 30% more tokens.

### Fixed
- **A cut-off explanation no longer ends mid-sentence.** If an answer runs into the length limit, the dialog shows its complete sentences only.
- **An answer with no text is no longer shown as "Unable to generate analysis." and kept for five minutes.** The dialog shows the usual "temporarily unavailable" line, and the next click asks again. The same goes for a request the model declines.
## [1.35.0] - 2026-12-02

**On a computer, "Help cover a day" shows the amounts before the payment page; and the site now tells its owner when a payment arrives.**

### Changed
- **On a computer, "Help cover a day" in the header shows the amounts first.** It went straight to the payment page where you type your own amount: from November 22 to December 2 it was clicked about 8 times and nobody paid, while the phone's amounts panel took a payment on November 30. It now opens a small panel under the button with what the phone's panel shows: the line about why the site is free, whether today is covered yet (when the site can tell), and $5, $10, $17, $100 and "Other amount", each its own payment link; the $17 names the day it would cover ("Cover today · $17") when that is known, and then a link to this month's days in About. Click the button again, press Escape or click anywhere else to close it.
- **The "cover a day" line and the email line under the board wait while that panel is open,** and so does the email sign-up dialog. Each arrives once the panel closes; one already showing stays where it is.

### Added
- **The site emails its owner when a payment arrives.** Until now a payment could go unnoticed until its payout landed. The note holds the amount, where on the site the click came from, whether it is monthly, the name the payer asked to show (if any), the time in Pacific Time and a link to the payment in Stripe. It never holds the payer's email address, billing name, address or card. It is sent after Stripe has been answered, so it cannot delay or change how a payment is recorded, and a payment Stripe delivers twice within a day is emailed once. `SUPPORT_ALERT_TO` sends it somewhere other than the site's contact address and `SUPPORT_ALERT=0` turns it off; neither is needed.

## [1.34.1] - 2026-11-27

**On Thanksgiving the brief called a light holiday schedule "Watch", then "Far fewer flights"; both are fixed.**

### Fixed
- **A light holiday schedule no longer reads as a shortfall.** On Thanksgiving afternoon the brief read "Watch" under "Fewer United flights than usual are in the air right now." at 3:10 PM PT and again from 3:50 to 4:20 PM PT. United had scheduled about half its usual departures, and the brief allowed for a lighter schedule only beyond a flat 10-point band meant for ordinary days, so it expected about 19% more flights in the air than that schedule leads one to expect: at 3:10 PM, 432 against the 281 flying, 35% short. The band now shrinks with the schedule: all of it when the day is no more than 10% lighter than usual, as before, and none of it when the day is 30% or more lighter. At 3:10 PM the brief now expects 364, 23% short, which is calm. Replayed against every five-minute count from November 13 to 27, Thanksgiving afternoon goes from 11 "Watch" readings to none, and no other day's "Watch" or "Disrupted" readings change, the November 13 ground stop included ("Watch" from 1:15 PM PT, "Disrupted" from 1:25 PM PT). No count on November 13 or 14 that was 25% or more short came with a schedule more than 10% lighter than usual, so the replay shows only that the change leaves that stop alone; it does not show that a halt on a light day still sets off the alarm. A test does: on a schedule 45% lighter than usual, 150 United flights in the air against a usual 680 reads "Disrupted".
- **"Far fewer United flights are in the air than usual right now." no longer appears on a holiday evening.** From 7:40 to 10:10 PM PT on Thanksgiving the brief opened with that line, the headline meant for a nationwide ground stop, while its tone read calm (or "Watch", for Washington Dulles). In the evening the four-hour schedule count is too small to trust, so the brief rightly set no alarm on the count in the air, but the line under it said only "67% fewer than usual", and that read as a halt. On Thanksgiving, Christmas Eve and Day, New Year's Eve and Day, and the morning after each, when the departures scheduled over the past four hours come to under 40% of the usual, that line now goes on: "United schedules far fewer flights than usual for Thanksgiving Day." It names the day, so it stays true in every US time zone after midnight Central. When the schedule could not be read at all, the brief sets no alarm as before and says nothing about the day. On those days a headline about fewer flights is replaced, and on any day "Far fewer" is kept only when the count in the air is the day's alarm, as it was on November 13. The brief's instructions to the model say the same.

## [1.34.0] - 2026-11-23

**"Watch" now means trouble across the network, not at one hub; a turkey for Thanksgiving.**

### Changed
- **The brief's "Watch", and "Some Delays" on the hub strip, now mean trouble across the network.** From November 19 to 22 the brief read "Watch" on 199 of 219 updates, and 24 of those said "normal" in the headline: with nine hubs, one of them almost always has something. "Watch" now needs two or more United hubs impaired at once, or one impaired hub while the network disruption index is 30 or more, or the hubs averaging 70% on time or less today. A hub is impaired by a ground delay program for flights into it, under 70% on time today, FAA delays that start at 45 minutes or more, or 10% of today's departures canceled. A possible or planned program, weather, shorter FAA delays, yesterday's figures and airports that are not United hubs no longer set it on their own. "Disrupted" is unchanged. One hub in trouble is still named: its own chip keeps its colour and the headline leads with it ("Newark has a ground delay program; the other hubs are running normally.").
- **The network chip on the hub strip reads the same figures as the brief,** so the two cannot disagree: the server's on-time figures with at least 25 departures on a board no more than three hours behind. Each hub's own chip is unchanged. Before today's figures are in, hubs that finished yesterday under 70% are named as yesterday's ("Newark and Washington Dulles ran behind yesterday.") instead of raising a "Watch".

### Added
- **A turkey for Thanksgiving.** On Thanksgiving Day, by your own clock, a small turkey peeks out from behind "The Blue Board" at the top left, runs out along the header, turns round and hides again, then peeks out every minute or so. Point at or tap the name to send it running again. It never covers a button, and with reduced motion it is a still head. `?gobble=1` on the address shows it on any day.

### Fixed
- **Closing a flight opened from search returns the keyboard to "Find a flight".** Opening the ⌘K search, choosing a flight and closing its panel left keyboard focus nowhere, because the search box it came from was gone. The same now holds for any panel whose opener has left the page.
- **A long session no longer keeps every schedule board it has loaded in memory** (at most 54: every hub, direction and day the controls can reach).
- **A server that failed once to load its database client tries again on the next request** instead of going without schedule snapshots until it restarts.
- **The waitlist table's duplicate email index is gone** (`sql/025`); the unique one stays.

## [1.33.0] - 2026-11-22

**The "cover a day" line can come sooner, and the phone's support button shows the amounts before the payment page.**

### Changed
- **The "cover a day" line under the board can come sooner.** It waited for five minutes of use or a lot of clicking, and from November 12 to 22, 374 of about 4,100 visitors saw it; 4 tapped it and 2 paid. Now it can also appear two seconds after you close the second flight you have looked up (it waits for the close, so it never lands behind that flight's panel), and after one minute instead of five on a visit that came from a post: a link tagged for a post, or one followed from Reddit, FlyerTalk or X. This applies only on visits where the line was already going to be the one ask: the choice is made the same way as before, 60/40 with the email sign-up, so the email ask's share is unchanged, and a "no" is still honoured for 30 days.
- **On a phone, the support button in the header and "Help cover a day" in the More menu show the amounts first.** The button went straight to the payment page where you type your own amount: it was tapped 11 times from November 12 to 22 and nobody paid. It now opens a small panel with the line about why the site is free, whether today is covered yet (when the site can tell), and $5, $10, $17, $100 and "Other amount", each its own payment link; the $17 names the day it would cover ("Cover today · $17") when that is known, and then a link to this month's days in About.

## [1.32.0] - 2026-11-22

**On a computer, the header now has a way to help cover a day.**

### Added
- **"Help cover a day" in the dashboard header on a computer.** Two in three visitors use a computer, and there they saw no way to give until the strip that appears after five minutes of use, or unless they opened ⓘ → About. Phones have had a button in the header since October. Now the header on a computer has a quiet "Help cover a day" link beside the "?", to the page where you choose your own amount. On narrower windows (below 1081 pixels) it shows just the icon, and the words appear when you point at it.

## [1.31.3] - 2026-11-18

**A lighter holiday schedule no longer reads as far fewer flights; flight lookups stop flooding the database.**

### Fixed
- **On a day United schedules fewer flights, the brief could have called it a disruption.** Since November 13 the brief reads "Watch" at 35% fewer United flights in the air than usual for the time of day and "Disrupted" at 45% fewer. Thanksgiving Day, Christmas Eve and Day, New Year's Eve and Day are scheduled light, so that count alone could have opened a holiday with "Far fewer United flights are in the air than usual right now." When far fewer flights are flying, the brief now also counts the departures scheduled from United's hubs over the past four hours against the usual for that time of day, and allows for any part of a lighter schedule beyond the ordinary day-to-day spread. A day that is simply lighter stays calm and, when the schedule accounts for the count, says so: "That is in line with a lighter schedule today: about 30% fewer departures were scheduled from United's hubs over the past four hours than usual." Otherwise it says only that the schedule is lighter today too. A halt still reads as one, because a held or canceled flight is still a scheduled one: the November 13 ground stop and the morning after it read exactly as they did. If the schedule cannot be read, or the count looks incomplete, the brief works as it did before, except on those five dates and the morning after each, until 6 AM Central, when the count in the air then sets no alarm.

- **Flight lookups no longer read every hub board to find one flight.** Each day's boards are now one small query that returns only the boards listing the flight. When the boards are slow, a lookup says so ("Flight times are taking too long to load. Try again in a minute.") instead of answering with another day's flight or "no schedule data". This was the cause of the bursts of database timeouts since November 11: a My Flights page with a dozen watched flights sent 489 board reads in seven seconds.
- **When the FAA feed is down, a fresh server has something to show.** The last FAA answer (up to 30 minutes old, marked with its age) is kept in the database, and a page that never got an FAA answer says "FAA status unknown" instead of "All systems normal".

### Security
- **satori 0.33.5** for the flight share card (SVG escaping advisory GHSA-wx4j-mvgx-mqwp).
- **Code-scanning findings cleared at their source:** inline-script hashing reads HTML with a parser, one-pass entity decoding in the scraper transport, least-privilege permissions on the test workflow.

## [1.31.2] - 2026-11-13

**News: hear the ground stop on air traffic control radio.**

### Added
- **"Hear the Ground Stop: The Air Traffic Control Radio Tape"** (`/news/ground-stop-radio-live-air-traffic-control`) links to Ground Stop Radio at radio.theblueboard.co, a companion page with the tape of what pilots and controllers said on the radio during the FAA's nationwide ground stop of November 13, with audio. It is the newest story, so it leads the dashboard's news strip.

## [1.31.1] - 2026-11-13

**The brief notices when far fewer flights are flying than usual.**

### Fixed
- **The brief missed the nationwide ground stop.** On November 13 the FAA halted departures across the country at about 12:54 PM PT. None of the FAA feeds the brief reads listed it, because they list programs airport by airport, so for an hour and a half the brief led with a delay program at San Francisco while the number of United flights in the air fell to 72% below the usual. That count now sets the tone: at 35% fewer than usual for the time of day the brief reads "Watch", and at 45% fewer it reads "Disrupted", opens with "Far fewer United flights are in the air than usual right now.", gives the count against the usual first, and tells every traveler to check their flight. It says what the site sees and does not guess at the cause.
- **The brief's writer was being cut off.** About half the briefs on November 12 and 13 were the plain fallback wording, because the model ran out of room before it finished. It now has three times the room.

## [1.31.0] - 2026-11-12

**The rest of the dashboard links the names it prints.**

### Added
- **Schedule board.** On each flight, the other end of the route opens that hub's schedule board when it is a United hub, the registration opens the aircraft, the aircraft type opens the Fleet tab showing that type (the type comes from the fleet database for that aircraft, not from the code printed), each airport in an FAA delay note opens that hub's weather card (or, for any other airport, the FAA status list), and ⚡ Starlink opens the Starlink tab. "ORD under FAA delay program" above the board opens O'Hare's weather card. On a phone, tapping a flight still opens its flight panel; the row's other names link with a mouse or keyboard only.
- **Live.** In the search results, a United hub at either end of a route opens its schedule board and the registration opens the aircraft, with a mouse or keyboard; on a touch screen, tapping a result still shows the flight on the map. "Check the Schedule tab" is a real link.
- **Watched flights.** In the watched flights panel, each flight number opens its flight page, and "N of 20 slots used" opens My Flights.
- **Stats.** Each aircraft type in Live Fleet Utilization and Average Fleet Age by Type opens the Fleet tab showing that type. Each hub in the Hub-to-Hub Flow Matrix, and a United hub at either end of a route in Top Routes Right Now, opens that hub's schedule board. "Flights Airborne" opens the Live tab, and "Fleet Utilization" opens the Fleet tab's Airborne Now list.
- **Delays · Weather · Hubs.** A hub code beside an FAA program in the NAS status list takes you to that hub's weather card, and each weather card's code opens that hub's schedule board.
- **Sources.** Each source's name opens the part of the dashboard that shows its data: Flightradar24 the Live map, AeroDataBox the Schedule tab, the fleet database the Fleet tab, the Starlink tracker the Starlink tab, the weather and radar sources the Weather tab, and the FAA's NAS status its list there.
- **Fleet tab.** Each list links what it prints. In All Aircraft, Airborne Now and the special aircraft, the registration opens the aircraft and the type shows that type in the tab. In Airborne Now, and on a special aircraft that is in the air, a United flight number opens its flight page and a United hub at either end of the route opens its schedule board. The SL mark in All Aircraft and Airborne Now opens the Starlink tab. In the United Express list, the registration opens the aircraft and the last United flight opens its flight page; each operator, each type and the Starlink count show just those aircraft, and pressed again show them all. In the Fleet Pulse, "fleet utilization" opens the Airborne Now list, and each type shows that type (with a mouse). The newest and oldest aircraft under the delivery timeline open the aircraft, and "Total" among the Starlink figures opens the Starlink tab.
- **My Flights.** On each flight card, a United hub in the route, the aircraft's type and registration, "Starlink Confirmed", and the inbound flight and hubs under "Where's My Plane?" link to their homes, and so do the earlier flights in the aircraft's journey and the flights and hubs in a connection.
- **Flight panel.** A United hub at either end of the route opens its schedule board, the type opens the Fleet tab, the registration opens the aircraft over the panel, and "Starlink confirmed" opens the Starlink tab.
- **Aircraft details.** A new "All 737 MAX 9 in the fleet" link (for mainline aircraft) opens the Fleet tab showing every aircraft of that type. STARLINK opens the Starlink tab, a United Express aircraft's last United flight opens its flight page, and the flight number of an aircraft in the air is its own link beside "View on map".
- **Flight lookup and delay explanation.** In the lookup (⌘K, "Look up … times and gates") and in "Explain Delay Risk", a United hub in the route opens its schedule board; in the lookup the type opens the Fleet tab and the registration opens the aircraft.

### Changed
- **A link inside a panel or dialog takes you there.** From the flight panel, the aircraft details, the flight lookup, the delay explanation, the brief, the watched flights panel or the live map's filters on a phone or tablet, a link to another part of the dashboard closes what it was in and lands where opening its address would, with keyboard focus there and a screen reader told where it went. A registration in the flight panel opens the aircraft over the panel instead, and closing the aircraft brings you back to it.
- **A hub link from another tab opens the schedule board fresh.** Its filters, its "Ask the board" answer and its sort are cleared, and today's board scrolls to now, as when the address is opened directly. A hub link followed while the Schedule tab is showing keeps your status, type and search filters and your sort; the new board's own filters (route type, Wi-Fi, time and risk) start over, as they do whenever you change boards.

### Fixed
- **Back and Forward say where they went.** After a link that changed the tab, Back and Forward now announce the tab they return to and, when keyboard focus was in the tab you left, move it to the tab they open, as the link did. The tab's area shows a focus ring when it has keyboard focus. A place announced twice in a row is now said both times.
- **Airborne Now matches its own count.** An aircraft taxiing with the feed's ground flag unset was listed as airborne without being counted. The list, the special aircraft and the aircraft details now use the rule the count uses, so that aircraft no longer reads "Airborne — View on map".
- **The live map's filters on a phone or tablet stayed open** over the Schedule tab after "Check the Schedule tab", with keyboard focus trapped inside them. A link there now closes them.
- **The brief's chips, in the brief sheet,** now move keyboard focus to the part of the dashboard they open.
- **A Fleet tab reloaded after an error** no longer jumps back to a link's filter you had since changed.
- **A link to a hub's weather card** also switched the Schedule tab to that hub's board when opened directly; it no longer does.
- **Inbound flights on the Starlink departures board.** An Express flight known only by its callsign, such as RPA3568, was printed and linked as a United number; it is shown as sent now, without a link.
- **Text painted like a link that was not one** is now the text's own colour: the NOW line and the "Flight Schedule" heading on the Schedule board, the counts in Top Routes Right Now, the headings on the Sources tab, "Where's My Plane?", "Check a Connection" and "Fleet Match:", the Fleet tab's route notes and average fleet age, and its Mainline and New (7d) Starlink figures. The hubs in the Hub-to-Hub Flow Matrix and the hub codes in the NAS status list were blue without doing anything; they are links now.

## [1.30.0] - 2026-11-12

**The hub, tracker, Newark, fleet and flight pages link the names they print.**

### Added
- **Hub pages.** The other United hubs named in "Key Routes" open their hub pages; the page's own hub and every other airport stay plain. On the departures board, a destination that is another United hub opens its hub page. The Guam and Tokyo Narita pages link to the live map again, "Live GUM map" and "Live NRT map", beside the button into the full board. On the hubs overview, each line of "What The Blue Board Tracks at Each Hub" opens that part of the dashboard: live flights, delays, FAA ground stops, schedules, Starlink and weather ("Seasonal delay patterns" has no single place, so it stays plain).
- **Newark.** "Active United Flights (EWR)" opens the live map showing Newark's flights, the FAA program line opens the dashboard's FAA status panel, and "check the live board" opens Newark's schedule board. "More on Newark & United" adds Newark's construction projects and its paper-strips status, and each hub code in its list of United hubs opens that hub's page.
- **Tracker pages.** On the paper-strips tracker, each United hub's code opens its hub page. On the hubs tracker, each project's name opens its card on that hub's tracker page and the hub code opens the hub page; under "Hub by hub", the code opens the hub page and the hub's name its tracker page. "Club math" links the clubs it describes and the 787-10, and "largest club in the network" opens the Houston club's card. Guam, which sits off the map, links its projects and its hub page. Each hub's page on either tracker has an "ORD hub guide →" link, and a tower's "Airport" tile opens its hub page.
- **Fleet pages.** Every registration in a type's registry opens that aircraft in the dashboard, and "Starlink" in its Wi-Fi column opens the Starlink tab. The "Aircraft" tile opens the dashboard's Fleet tab showing that type. In "in the air right now", a United hub at either end of a route opens its hub page and the tail opens the aircraft, while the rest of the row still opens the live map; on a phone, tapping the row still opens the map, and the hubs and the tail in it link with a mouse. The airborne count opens the dashboard's list of that type in the air. On the fleet overview, each count in the seat table opens the Fleet tab showing that type, and What's New links San Francisco, Houston and Washington Dulles to their hub pages and "United Express regional jets" to the Fleet tab's Express list.
- **Flight pages.** A United hub at either end of the trip, of the 30-day history and of the aircraft's recent flights opens its hub page. The aircraft's registration opens it in the dashboard when the fleet database or the Starlink roster knows that aircraft, a mainline type opens its fleet page (the type comes from the fleet database for that aircraft, not from the words printed), and "Starlink Wi-Fi" opens the Starlink tab. When a flight page has nothing current for a number and shows the route it last flew instead, that route's hub ends link.
- **One blue link per row here too.** As on the Starlink tab, a row has at most one blue link, the thing the row is about: a registration, a flight number, a project's name, a tower's status. The row's other links are underlined and not blue.

### Changed
- **"United hub →" on the paper-strips tracker now reads "ORD projects →"**, with each hub's own code, and still opens that hub's construction projects.

### Fixed
- **"Starlink Tracker" on the fleet overview opened the Fleet tab.** It now opens the Starlink tab.
- **Keyboard focus stays where it was when a list refreshes.** On a hub's departures board, a fleet page's "in the air right now" and a flight page's recent flights, a refresh could move keyboard focus to another row's link with the same address, such as the same flight number on another day. It now stays on the link you were on, in the same departure, aircraft or flight, however the rows around it changed, and a refresh that changes nothing in the list leaves focus untouched. If that row itself has left the list, focus goes to a link with the same address (the same one of several, where there still are as many), otherwise to the list's first link, so it never leaves the list.
- **Codes painted like links.** The hub code in a hub page's title (ORD) and the type in a fleet page's title (737 MAX 9) were blue without being links; they are now the text's own colour. So are the family names and each family's count on the fleet overview, "Hub Airports" on the hubs overview, and the labels and headings on the tracker pages that were blue.
- **A news article's category** ("Fleet" beside the date) was blue without being a link; it is now the text's own colour.
- **The "Construction" jump link on the Newark hub page (/hubs/ewr) went nowhere.** That page has no construction section; the link is gone.

## [1.29.0] - 2026-11-12

**Names in the Starlink tab are links, Express flights show their United number, and the hub chips open the schedule board.**

### Changed
- **The hub chips under the header open the schedule board.** A chip such as "ORD 87%" now opens O'Hare's schedule board in the dashboard, on its departures, where the flights behind that figure are listed. It used to open the O'Hare hub guide, which is now one link further, "ORD hub guide" in the schedule board's header.
- **Express flights show United's flight number.** The Starlink departures board and roster printed the regional carriers' own numbers, such as SkyWest's SKW5415. Where the Starlink feed marks a flight as United's, it now reads UA5415 and links to that flight's page; the carrier that flies it is still named on the row. On November 12, 83 of these flights were checked against the site's flight history by route and departure time: 82 matched, all 82 with the same number. A further 42 later flights, written with the codes YV, G7 and YX, were checked a weaker way: the same United number had flown the same route within the past week, 42 of 42. The live map and the ticker still show callsigns as they are sent.
- The departures board's notes now say "United flight numbers" and "Flight numbers shown as UA are United's", instead of calling them the operating carrier's callsigns.

### Added
- **Click a name in the Starlink tab.** The flight numbers in the roster, in each aircraft's upcoming flights and in "inbound on UA3508" now open their flight pages, as the departures board's already did. A United hub at either end of a route opens that hub's schedule board. A mainline aircraft type (737-900ER, A321neo…) opens the Fleet tab showing that type, and the type comes from the fleet database for that aircraft: a jet the Starlink tracker lists as a "737-900" goes to the 737-900ER when that is what it is. A tail in the verification ledger opens the aircraft. Other airports, regional types and operators stay plain text.
- **One blue link per row, at most.** Only the thing a row is about is blue: the flight number, or a tail in the ledger. The row's other links are in the text's own colour with a faint underline that strengthens on hover. On a phone, tapping a departures row still opens the aircraft; the hubs and the type in it link with a mouse.
- **The Mainline and Express bars and "+N new this week" are buttons.** Each one shows those aircraft in the roster below, with the roster's other filters cleared, and scrolls down to it.
- **"About the 737 MAX 9."** With one type picked in the Fleet tab, the end of the filter row links to that type's fleet page.
- **No reload.** A link that stays inside the dashboard opens its tab, schedule board or aircraft without reloading the page. A hub opens on its departures, whichever direction the board was last left on. A link into the Fleet tab clears the tab's search and filters, sets its own, and scrolls to the list. After a link that changes the tab, Back returns to the tab you were on. A link inside a tab moves keyboard focus to the tab it opens, and a screen reader hears where it went ("Schedule, ORD"). Cmd-click, Ctrl-click and a middle click still open a new tab, and every link has a real address to copy.

### Fixed
- **UAL347 and UA1982 on one board.** The Starlink tab printed mainline flight numbers in two forms, as the feed sent them. Every number that links now reads UA.

## [1.28.2] - 2026-11-12

**The Starlink tab: what the Express bar counts, United's own target, and Alaska with Hawaiian.**

### Fixed
- **"Express 355 / 513 · 69%".** The Express bar counted every United Express jet, including 145 single-cabin CRJ-200s and ERJ-145s. United's stated plan is Starlink on its dual-cabin planes, so the bar now counts the two-cabin regional jets: 354 of 368, 96%, on November 12. Both numbers come from the same snapshot of the Starlink tracker, and the line under the bars says what Express counts and how many single-cabin jets are left out. When that snapshot is unavailable, the Express row shows how many aircraft are equipped, with no bar and no percentage.
- **"Express Fleet 69%" on the Fleet tab** beside 96% on the Starlink tab. The chip now shows the same two-cabin share as the Starlink tab's Express bar, from the same snapshot, and is left out when that snapshot is unavailable.
- **"Express · 100% ETA ~Sep '31".** The tile divided the Express jets still to be fitted by the Express install pace, and 145 of those 158 were the single-cabin jets. It now shows United's own target: "End of 2027", fleet-wide, as United stated on October 20. The site no longer works out a completion date of its own.
- **Alaska and Hawaiian are one airline.** The coverage card listed them separately. They are now one row, "AS+HA", with their counts added together (147 of 418, 35%), and the card is titled "Starlink Coverage · United vs Alaska" when those are its only two rows. If the tracker sends only one of them, it is shown on its own as before.

## [1.28.1] - 2026-11-11

**The "Right now" brief, after an evening of reading it.**

### Fixed
- **"Watch" for things that are not happening at United's hubs.** A delay program or ground stop at an airport that is not a United hub, or an FAA program that is only possible tomorrow, no longer turns the brief to Watch. They are still mentioned, after the hubs: the program that is running now, with its own note for travelers heading there, and tomorrow's possibilities at the end.
- **A quiet day opens with the hubs.** "All seven United hubs reporting so far today are at 84% on time or better." The brief gives one hub's figure only when that hub clearly trails the others (O'Hare at 80% while the rest are at 89% or better), and never the best one.
- **One cancellation is not news.** Confirmed cancellations under five are left out.
- **Plain words.** No more "on United's current hub boards" or "hubs with an on-time reading".
- **"Tomorrow" when it means tomorrow.** At 8:20 PM Eastern the brief said a program was possible "after 10:00 AM ET". FAA plan times now carry their day, and a window that has ended is not shown.
- **Said once.** The on-time definition (within 30 minutes of schedule) appears once per brief.
- The brief no longer tells readers whether an airport is a United hub, and notes for travelers always point *to* the affected airport.
- Source tags that are not links ran together as one line; they are now outlined like the others.
- Every change the checker makes to a sentence is checked again before it is published.

## [1.28.0] - 2026-11-11

**Flight numbers are links, the disruption index stops counting flights that already left, and the rest of the polish list.**

### Added
- **Click a flight number, get its page.** Every flight number shown in blue is now a link to that flight's page: the Schedule board, the Starlink departures board, My Flights, Live search results, the Fleet airborne table, and the departure boards on hub pages. On a phone, tapping the number opens the flight page and tapping the rest of the row still opens the flight panel.
- **Definitions open on a tap.** On a phone, tapping an underlined term (On-Time, Canceled, "presumed departed") opens what it means. It only worked with a mouse before.
- **"8 of 9 hub boards current"** on the IROPS card, when one hub's schedule is older than the rest.
- **Update notes on five older stories** (July earnings, June Starlink, the two A321XLR and Coastliner pieces, March's fuel story), each dated and sourced; the original text is unchanged.

### Fixed
- **The disruption index read too high between schedule refreshes.** A flight still marked "scheduled" 30 minutes after its time was counted as held, measured against the clock on the wall. Hub schedules refresh about every three hours, so flights that had left on time looked held (on a three-hour-old Los Angeles board, about 15 of 17). Each board is now judged by its own clock. The index reads one to three points lower depending on how old the boards are (on Nov 11: 14.4 became about 13.1 in the early afternoon, and 19.9 became 16.6 in the evening, when the Dulles and Los Angeles boards were two and a half hours old), so the card can read NORMAL OPERATIONS where it read MINOR DISRUPTION. The thresholds are unchanged.
- **Stale overnight boards.** Each hub's previous-day board is now refreshed once after midnight; they had been sitting seven to nine hours old.
- **"Updated 16d ago" on the Starlink departures board.** It was reading a date the Starlink tracker stopped updating in October. It now says how old the schedule we hold is, and says the feed is offline if that schedule has run out.
- **Guam's "–" in the hub strip.** The schedule provider sends no actual departure times for Guam, so it can never have an on-time figure. It now says "n/a" and why. Tokyo's dash says how many departures it is waiting for.
- **602 Starlink aircraft on the fleet page** while the Starlink tab said 681. The fleet page was showing a September figure whenever the tracker was down. It now uses the site's own current count, the tile shows mainline aircraft (326), and the combined figure says "mainline + Express" with its date.
- **Dulles.** The hub page and the hubs tracker said Concourse E had no opening date. It opened November 10; United now flies from Concourses C, D and E.
- **"Verified" dates on the hubs tracker** are per entry, so a re-check of two entries no longer stamps all of them.
- The hub strip's dimmed "stale" percentage was hard to read; a focus ring appeared on the flight panel after a map click; three header controls announced a different name from the one on screen; several iPad buttons were under 44 px.

### Changed
- **Tracker tables on a phone** are stacked cards instead of a sideways-scrolling table.
- **Wide tables** on fleet pages can be scrolled from the keyboard.
- **An upright iPad** opens the map on the lower 48. A phone on its side gets more map and no credits strip.
- The ⓘ menu, the phone header icon and the More menu use the new "cover a day" wording.

## [1.27.1] - 2026-11-11

### Changed
- **"Help cover a day" opens at $10, not $17.** The page where you choose your own amount now suggests $10. The day buttons ("Cover today · $17") still go to the $17 page.

## [1.27.0] - 2026-11-11

**One way of asking.** Every place the site asks for money now says the same thing in the same words: The Blue Board is free because flyers cover it, one day at a time.

### Changed
- **One verb, one unit.** A day costs $17, and people "cover" it. A button that can name the day says so ("Cover today · $17", "Cover tomorrow · $17", "Cover Nov 15 · $17"). Everywhere else the ask is "Help cover a day", with no price. The old labels ("Donate to support costs", "Support Server Costs", "supporting the project", "chip in toward the data bill", "Donate to keep it going") are gone.
- **A choice of amounts.** The card at the end of fleet, hub and tracker pages and the About section now offer $5, $10, $17 (one day) and $100 (nearly six days), plus any other amount. Smaller amounts add up toward a day.
- **In the first person.** "I'm Jonah, and I build The Blue Board on my own." The thank-you page says "I", not "we".
- **What it takes.** "It takes about 30 people a month, one for each day."
- **An empty month is an opening**, not a zero: "No one has covered a day in November yet. Be the first."
- **Your name goes on your day.** The site no longer promises a place on the Supporters Wall, which is a list from before days were counted.

### Fixed
- The welcome email told new subscribers that $5 covers a full day. A day is $17.
- The README promised every supporter a place on the wall.

## [1.26.0] - 2026-11-11

**A polish pass over every screen, with the phone first.** On an iPhone the Live map now gets 509 px of a 659 px screen instead of 398.

### Changed
- **More map on a phone.** The header is 44 px instead of 61, with plain icons in place of boxed buttons (tap areas are still 44 px). The hub strip is 28 px instead of 45. The "United airborne" row is now a small chip on the map beside the Key button; it opens the same 24-hour graph. The news line no longer shows on the phone Live tab (it is on every other tab, and News is in the More menu).
- **The phone map opens on the lower 48** instead of spending its top third on Canada, the hub labels no longer sit on top of each other, the layer buttons are icons that all fit, and the Live map's zoom buttons are gone on touch screens (pinch, or the region menu).
- **One "DISRUPTED" per screen.** The hub strip's status chip steps aside when the brief line above it already says the same thing.
- **The IROPS card says what it measures**: "index 14.8 · United cancels + delays". It can read NORMAL OPERATIONS while the brief reads DISRUPTED for an FAA ground stop, because flights a ground stop is still holding have not been delayed or canceled yet.
- **Schedule.** One line of notes under the figures instead of three. The Reg column says Starlink once. The phone figures sit in an even grid. Refresh is a quiet outline button.
- **FAA lines in calm sentence case** ("MIA/FLL ground stop possible"), with airport codes and acronyms left as sent.
- **Flight pages.** The timeline spans the page, and the route line shows the plane where it is.
- **Content pages line up.** One page width and one heading size across news, hubs, fleet, trackers, privacy and thanks; whole cards are clickable; the footer sits at the bottom of short pages; links to a section no longer land under the header.
- **Header on a computer.** The buttons share one style, and the home-hub button says "Home hub" instead of a dash.

### Fixed
- The Starlink "+11 new this week" pill was taller than its neighbor on a phone, and the chart's tallest bar read "62*" instead of "162*".
- The Starlink layer button on the phone map was half hidden under Filters.
- My Flights: the connection checker was pushed below the first screen by an empty gap; a loading flight card showed "() → ()".
- The radar map's zoom buttons overlapped its credit line on a phone.
- Starlink was marked green in three places and violet everywhere else; it is violet.
- Fleet tables used a different sort arrow from the schedule.
- The Sources tab called the fleet database "daily"; it is a snapshot.
- Several controls were 32–42 px tall on an iPad; they are 44.
- The header wrapped to two rows on an upright iPad.
- Emoji in the Guam and Tokyo hub page headings, and in the radar panel title.

## [1.25.1] - 2026-11-11

**The brief, tuned after its first morning live.** On the morning of Nov 11 the FAA ran a ground delay program at San Francisco for low clouds. The first briefs got the direction of that delay wrong, called it "Disrupted" while the header above them said "Some Delays", spent lines on on-time figures that were not news, and rewrote themselves ten times in two and a half hours although nothing had changed.

### Fixed
- **Which flights a ground stop or delay program holds.** A program at San Francisco holds flights heading *to* San Francisco, at the airports they leave from; San Francisco's own departures were running on time. The brief said "flights out of San Francisco" and told departing travelers to check their flights. It now says "flights into", and the note for travelers is addressed to people flying to that airport.
- **The brief's tone matches the header.** Ground delay programs at United hubs now read "Watch", however many hubs have one, like the header's "Some Delays". A ground stop or closure at a hub reads "Disrupted". The brief can now carry its note for travelers whenever a hub has a ground stop or delay program, at either tone.
- **The colors agree too.** The small source tag under a sentence about a hub's ground delay program is now amber, like the hub's marker in the header, instead of red; ground stops and closures stay red.
- **The ticker says the same thing when there is no brief.** The line that read "Disrupted: SFO ground delay program (avg 62m)" while the header said "Some Delays" now reads "Some delays: ground delay program for flights into SFO (avg 62 min)". It says "Disrupted" only when the header does, and a ground stop reads "Disrupted: ground stop for flights into EWR".
- **Fewer rewrites for nothing.** A new brief is written when the story changes: a new FAA program, a hub falling below 80% on time, weather getting better or worse, the disruption index moving into a new range. It is no longer rewritten because the number of flights in the air moved, a hub at 95% on time reached 100%, a hub's reading came and went, a weather report described the same fog differently, light rain came and went at a hub, or a possible FAA action at an airport that is not a hub appeared or moved. The brief is still refreshed at least once an hour.

### Changed
- **Less non-news.** When every hub is at 80% on time or better, the brief no longer names the "lowest" hub, and it never names the "highest". On a day when something is wrong, healthy hubs get one short line at most. The schedule provider's unconfirmed "likely canceled" count is treated as a caveat: it no longer leads the brief, and it comes up only when cancellations are part of the story.
- **No repeated weather.** When a hub's ground stop or delay program is for weather, the program's own line already says so ("because of low clouds"), so the brief no longer adds a separate weather line for that hub.
- **Weather in plain words**, such as "very low clouds and fog, enough to slow arrivals and departures significantly", instead of a rating from the site. Weather with nothing specific to name is left out.
- **Possible FAA actions at airports that are not United hubs** (Miami and Seattle that morning) come last, in one line at most.
- **Shorter, honest headlines.** A headline over 14 words is replaced with a short one written from the data, and so is one that calls the operation calm or smooth while the brief itself reads "Watch" or "Disrupted".
- **Shorter briefs on bad days.** When something is wrong, the brief no longer pads itself with the number of flights in the air or with Starlink; fewer lines is fine.
- **The note for travelers names every affected hub**: "If you are flying to Newark or Chicago O'Hare, …", or "one of those airports" when there are three or more.
- **Claude's instructions** say the same things: write "flights into", keep the headline to what is happening and where, and write about the operation, not about the brief or which airports are hubs.

## [1.25.0] - 2026-11-11

**The brief on screen, a page for every flight, plain questions in the search box, and donations counted in days.** Five features built in parallel on top of v1.24.0, plus the follow-ups the Nov 10 audit deferred.

### Added
- **The brief, on screen** (`shell/Ticker.tsx`, `features/Brief*.tsx`): when a current brief exists, the row under the header shows its headline and tone and opens the full brief; on the Live tab at desktop width the brief also sits open in the sidebar. Each sentence carries chips that link to the hub board or weather card behind it, or stay plain text where the site has nothing to show. A brief is shown only while current; otherwise the rotating ticker is back. An emergency squawk takes the row's text while it lasts. Nothing appears until the brief pipeline (v1.24.0, `sql/022`) has written one.
- **Flight pages** (`/flight/UA929`, `api/flight.ts`, `api/flight-page.ts`, `api/flight-card.ts`): a status sentence written by code whose wording follows the evidence, a progress track and timeline of only the steps the data supports, the flight's record since Nov 6 from the new history table, the aircraft and its recent flights, and the AI explanation on request before departure. Each flight has its own preview card at `/flight/UA929/card.png`. The page reads only stored data: no metered provider, no model call on load. New dependencies: `satori`, `@resvg/resvg-wasm` (preview image).
- **Ask the board** (`api/ask.ts`, `src/lib/ask-*.js`): a plain question in ⌘K ("late arrivals into Denver") becomes the view's own filters, shown as removable chips with the real count. A rules parser in the browser answers most questions with no network call; only the rest reach Claude Haiku 5.5, whose output is limited to a fixed vocabulary and validated in code. Its own daily spend cap (`ASK_DAILY_USD_CAP`, default $0.50), rate limit and kill switch (`ASK_MODEL=off`).
- **Cover a day** (`api/stripe-webhook.ts`, `api/support-status.ts`, `sql/023_supporters.sql`, `features/CoverADay.tsx`, `features/SupportStrip.tsx`): the site costs about $17 a day. A payment covers the day it is given, or the next open day after it. The About section shows the month as a calendar of covered and open days; the heavy-user ask is now a quiet strip whose button names the day it covers ("Cover today · $17"), replacing the donation modal. Payments arrive through a signature-checked Stripe webhook that stores no email or card details. Names show only after a strict check, otherwise "a supporter". Until the webhook and table are set up the site shows the plain ask and makes no coverage claims. New page: `/thanks`.
- **`?watch=UA929`** deep link: adds a flight to the watch list through the same path as the eye button.
- **Phones**: a "Home hub" row in the More sheet.

### Changed
- **No on-time percentage while the board is filtered by status**: a percentage of the rows a status filter picked says nothing about the hub.
- **Stale FAA data is shown as unknown, not calm**: after 25 minutes without a fresh FAA answer no program is shown as live, the NAS panel says "FAA status as of HH:MM", and the ticker and network chip say "FAA status unknown since HH:MM" in place of "All systems normal".
- **Routine closures** (nightly curfews, PPR/GA-only, runway-only notices) no longer mark a hub as disrupted; the strip, the ticker and the brief share one rule.
- **Donate links** carry `client_reference_id=<placement>` so Stripe reports which link a payment came from.
- Privacy page: names the AI provider and says what happens to a typed question and to a supporter's display name.

### Fixed
- **`/api/schedule` could run to its 60-second limit**: every database call and upstream body read in that path is now bounded by one request deadline, and a slow read of a stored board serves the copy in hand rather than falling through to a metered fetch. The FAA disruption fetch and the schedule provider fetch now time out during the body read too.
- **Schedule board**: no "+0m" on a row whose departure was confirmed by the live feed but never timed.
- **`[DEP0169]` log noise**: handlers read the query from `req.url` (`api/_query.ts`) and no longer touch the platform's `req.query`. To be confirmed in production logs.

### Notes
- Needs `sql/023_supporters.sql` and the Stripe webhook setup for cover-a-day to show coverage; everything else works without them.
- The model requests for Ask and the brief have not been run against the gateway before this release.

## [1.24.0] - 2026-11-10

**The server side of "the brief": a short written read of United's operation, regenerated on a timer, where every sentence must cite the facts it came from.** Nothing on the site shows it yet; this release lets it start writing so the output can be reviewed before a visitor sees one.

### Added
- **Brief pipeline** (`api/cron/brief.ts`, every 10 minutes): collects facts from the site's own cached endpoints (hub on-time, FAA programs active and planned, weather that affects operations, airborne and Starlink counts), skips when nothing material changed, asks Claude Haiku 5.5 through the AI Gateway for a headline and up to four items as JSON, then verifies it. No schedule-provider or paid Flightradar24 calls. Spec: `docs/specs/ops-brief.md`.
- **Deterministic verifier** (`src/lib/brief-verify.js`): each item may only use numbers, times, airports and causes present in the facts that item cites. Items that fail are dropped; the headline is checked against the surviving items; tone is computed from the facts, not taken from the model. If the JSON is invalid, the model fails, the spend cap is reached or nothing survives, a template brief built by code is published and marked as such. Every brief stores what the verifier did.
- **`GET /api/brief`**: the latest brief with only the facts it cites, a `stale` flag past 30 minutes, CDN-cached for 60 seconds.
- **Per-feature AI spend cap** (`feature_spend_daily`, `sql/022_ops_brief.sql`): the brief has its own daily cap (default $0.50) inside the project's shared gateway budget, checked before every generation. Kill switches: `BRIEF_GENERATION=off` (templates continue) and `BRIEF_CRON=off`.
- **Air traffic control radio as a source, off by default** (`ENHANCED_RADAR_ENABLED`): when a hub has an active ground stop or ground delay program, one Enhanced Radar airport status may be pulled (at most once per hub per 90 minutes, with daily and monthly caps booked before each call). Observation titles are treated as untrusted text: sanitized, quoted as data, and never allowed to vouch for a number or an airport.
- `scripts/brief-eval.mjs`: runs eight saved scenarios through the production request and verifier.

### Notes
- Needs `sql/022_ops_brief.sql` applied. Until it is, the cron no-ops and the endpoint answers "no brief yet".

## [1.23.0] - 2026-11-10

**The map is the first thing a new visitor sees, hub and fleet pages show the live product, cancellation counts mean what they say, and the site starts keeping its own flight history.** One release from a Nov 10 audit of the live site.

### Added
- **Flight history** (`sql/021_flight_history.sql`, `api/_flight-history.ts`, `src/lib/flight-history.js`): the warm cron now keeps one lean row per United leg from the boards it already fetches, so the data no longer disappears when a board expires after about three days. No new provider calls. Rows only move forward: a real time is never replaced by an estimate, and an outcome never weakens. Kill switch `FLIGHT_HISTORY_ENABLED=0`. Nothing reads it yet; flight pages, hub report cards and the ops brief will. Spec: `docs/specs/flight-history.md`.
- **Risk predictions are logged** (`sql/021_flight_history_predictions.sql`, `api/_delay-predictions.ts`): once per hub departure, about two hours out, the server records the delay-risk score with the same model the board uses, plus which inputs it did not have. This starts the clock for a public accuracy scorecard.
- **Hub pages: a departures board** (`/api/hub-board`, `HubBoard.astro`): the next eight United departures with status and delay, the day's totals, and a "data as of" stamp, in place of a box with one number. It reads only the stored schedule snapshot and never calls the schedule provider.
- **Fleet type pages: the type in the air now** (`FleetLive.astro`): how many of that type are airborne, matched by tail number, with a few of them listed.
- **Donations go to Stripe** (`src/lib/support-link.js`): every one-time support link opens the Stripe payment page and carries the placement it was clicked from, so a payment can be traced to where it was asked for. Monthly memberships stay on Buy Me a Coffee for now. The privacy page names both processors.

### Changed
- **First visit** (`Onboarding.tsx`): the welcome dialog no longer opens by itself over the map. It opens from the header "?" and the phone More sheet, and reads as a short orientation with the home-hub picker.
- **One strip at a time** under the board at every width, not a stack of news, tip and attribution.
- **Canceled means confirmed** (`src/lib/cancellation-display.js`): the Delays tab and the schedule board headline confirmed cancellations and show the provider's unconfirmed "Likely Canceled" flights beside them as "+N unconfirmed". The disruption score and its bands are unchanged.
- **Low delay risk is quiet text**; the pill is kept for moderate risk and above. The badge is still the button to the explanation.
- **The AI explanation says less** (`api/delay-explain.ts`): one sentence of verdict, then at most two facts from the data, 70 words at most. The grounding rules are unchanged.
- **Stats tab**: cards are paired by height, so no card is mostly empty.
- **Copy**: the delay-risk score is described as rule-based with an AI-written explanation, everywhere it was called "AI-powered delay prediction". Hub pages no longer promise a 30-second refresh they do not have.

### Fixed
- **Schedule stat strip** (`src/lib/board-stats.js`): flights the board itself showed as Departed on live-feed evidence were counted as "Uncategorized" (88 at O'Hare on Nov 10). They now count as "Departed · not timed" and, on arrivals boards, "In the air", and the strip adds up to the total.
- **FAA feed** (`api/faa.ts`): when both FAA sources fail, the last good answer is served for up to 30 minutes with an `X-BB-FAA-Stale` header, in place of a 502. The dashboard does not read that header yet.

### Removed
- **The FlightAware scrape** in `api/flight-times.ts`. A production probe found it answered none of 24 live flights; the schedule cache answered all of them.

### Docs
- `TODOS.md` rewritten against the current code; README claims checked against the code; `.env.example` brought up to date.

## [1.22.1] - 2026-11-10

**The author credit links to jonahberg.com again, on the homepage too.** v1.7.18 (#244) pointed "Built by Jonah Berg" at jonahberg.com. The v1.8.0 rebuild then lost it on the homepage in two ways. The dashboard's only credit moved into the ⓘ menu, and that menu's content is only in the page while it is open, so the rendered homepage had no credit link at all. The homepage's static byline and its structured data were also carried over with the GitHub profile URL. The content pages' shared footer already linked jonahberg.com and is unchanged.

### Fixed
- **Dashboard** (`src/app/shell/Attribution.tsx`): the data-credit strip along the bottom now ends "Built by Jonah Berg · Not affiliated with United Airlines, Inc.", the same wording as the ⓘ menu, styled like the strip's other links. The strip is always in the page, so the link is there for crawlers that render the dashboard.
- **Phones** (`src/app/shell/MobileNav.tsx`): that strip is hidden below tablet width, so the More sheet gets a last row, "Built by Jonah Berg", after the Support link and styled like it.
- **Homepage static HTML** (`src/lib/home-seo.js`): the no-JavaScript byline links jonahberg.com instead of the GitHub profile.
- **Structured data:**
  - The homepage's three Person nodes (Organization `founder`, WebApplication `creator`, Dataset `creator`) use `url: https://jonahberg.com`, with the GitHub profile in `sameAs`.
  - The NewsArticle `author` on the news pages already used jonahberg.com and now also lists GitHub in `sameAs`.
  - The Organization and WebApplication `sameAs` lists are unchanged.
- **`public/llms.txt`, `public/llms-full.txt`:** the Creator sections list jonahberg.com first.
- **`README.md`, `package.json` `author`:** jonahberg.com instead of the GitHub profile.
- GitHub repository links and the Buy Me a Coffee links are untouched.

### Tests
- New `tests/author-credit.test.js`:
  - Pins the site footer, the NewsArticle author, the llms files and the homepage Markdown twin.
  - Gates the built site in `dist/`: the homepage byline, every Person node on every page, the footer credit on every content page, and no `href` to the GitHub profile anywhere.
- `tests/attribution-landmark.test.tsx`: the strip renders the credit link.
- `tests/mobile-nav-more.test.tsx`: the More sheet renders the credit link.
- `tests/home-seo.test.js`: pins the byline href and the three Person URLs, and checks the Organization and WebApplication `sameAs` lists are unchanged.

### Verified
- `bun run test`: 3,979 passed in 260 files, up from 3,966 in 259. It ran after the build, so the `dist/` gates ran too.
- `bun run typecheck` passed.
- `bun run build` passed (`verify-csp-hashes`: both inline scripts allowed).
- In `dist/`:
  - All 69 HTML pages link jonahberg.com.
  - No `href` points at the GitHub profile, and no Person `url` does.
  - The remaining `github.com/jonahberg` strings are all `sameAs` entries.

## [1.22.0] - 2026-11-03

**Fleet and airport pages brought up to date as of November 3, 2026.** Every fact that changed was traced to a source dated after the last refresh (Sep 28). A second pass, done separately from the research, then reopened each source. On the fleet side it found 5 claims their own source contradicted. Across both sides it flagged 6 more that were missing a source or overstated one. All 11 are fixed here. The PR description summarises the change ledgers and both verification passes, and lists the calls left for the owner.

### Fleet database (`public/data/fleet.json`)
- **1,139 to 1,154 aircraft.**
  - **17 tails added, each confirmed in the FAA registry:**
    - 737 MAX 9: 10.
    - 787-9 with the Elevated interior: 5.
    - A321neo: 2. One of them, N64324, is United's third A321XLR.
    - N37489 is in the list in place of the sheet's N13489, which the FAA registry shows as a Cessna.
  - **2 A319s removed:** N802UA and N881UA. United's Oct 20 fleet plan matches our database on every family except A319/A320, where we had exactly 2 too many. These were the only two that weren't flying before Sep 30.
  - **Stored, not retired:** N437UA and N466UA were ferried to Victorville, so they are marked VCV Stored.
- **Field changes:** WiFi, configuration and status changes from the fleet sheet, applied field by field. A WiFi change to Starlink was held back unless the Starlink roster confirmed it. That includes the new XLR N64324: its WiFi is left blank until the roster lists it, and the dashboard's live roster overlay will then show Starlink by itself.
- **Database totals:** `FLEET_DB_COUNT` 1,154 and `FLEET_DB_AS_OF` 2026-11-03.

### Fleet pages
- **Starlink target:** United's old "~1,000 aircraft by end of 2026" target is replaced on every page with its Q3 2026 framing: about 61% of flights by the end of 2026 and fleet-wide by the end of 2027. `STARLINK_TARGET_2026` is removed.
- **737 MAX 10:** the FAA certified it on Oct 20, 2026. United's Q3 10-Q expects no deliveries in 2026 and 19 in 2027.
- **A321XLR:** it debuted in domestic service in September. Its first transatlantic flights, Dulles to Dublin and Amsterdam, are scheduled from Dec 1, 2026. Delivery figures come from the 10-Q.
- **787-9 Elevated:**
  - Seats are 39 Economy Plus and 84 Economy, from United's newest release (Mar 19, 2026). An older release said 33/90.
  - New routes: SFO to Zurich and Seoul, and Houston.
- **/fleet:**
  - The FAQ gives United's own fleet count at Sep 30 (1,143 mainline, 432 regional) next to our database total.
  - The Polaris count is now counted aircraft by aircraft (`polarisAircraftCount` in `src/lib/fleet-utils.js`). It shows 223, not 227: 4 of the 777-200ERs fly a domestic layout with no Polaris cabin.
- **Fleet-plan wording:** the 757, 767 and 777 numbers are now described as what United's fleet plan "projects", not "keeps", because the year-end column is an estimate.

### Hub and airport pages
- **IAH:**
  - Terminal B's 22-gate North Concourse and United's largest club anywhere (54,000 sq ft, 800 seats) opened Oct 22, 2026.
  - About 500 daily departures, per United.
  - The Terminal B check-in lobby is still closed.
  - EZE is paused Oct 24 to Nov 10.
  - New: TGZ, and CTG from December.
- **ORD:**
  - ORD to Narita launched Oct 24.
  - TLV is back.
  - Air Wisconsin is removed from the Express list; it left United Express in 2023.
- **IAD:**
  - Concourse E is still "fall 2026", with no date announced.
  - TLV restarted Oct 25.
- **LAX:** the people mover now opens Feb 5, 2027.
- **DEN:**
  - North Checkpoint opened by late October (announced Oct 22).
  - MUC is listed as year-round with a Jan to Feb pause, not as seasonal.
- **GUM:** the 737 MAX 8 swap is complete, and two of those jets have Starlink.
- **NRT:**
  - Daily widebody service to six US hubs.
  - The Tokyo wording now says United splits its service between Narita and Haneda.
- **EWR / SFO / LAX:**
  - Summer 2027 routes added. EWR to LIM ends Mar 26.
  - SFO's AMS is now listed as seasonal.
- **/newark:** Area C staffing corrected to the FAA order's figure: 28 of 46 targeted controllers (60.8%), with the order dated June 18. The page had said about 48%.
- **ATC tracker:** FLL, DEN, SMF and ATL now run on electronic flight strips.
- **`public/llms.txt`, `public/llms-full.txt`:** hub departure figures and Tokyo wording now match the hub pages.

### Verified
- `bun run test`: 3,966 passed in 259 files. The new test file is `tests/polaris-count.test.js`.
- `bun run typecheck` passed.
- `bun run build` passed (`verify-csp-hashes`: both inline scripts allowed).
- The 17 new tails were checked in the FAA registry by the producer and again by the verifier.

## [1.21.0] - 2026-11-03

**An in-page donation ask on the fleet and hub pages.** Google now sends these pages about 1,000 visitors a month, and in October the only ask they saw was the footer button: about 1,800 fleet-page visitors produced 1 support click, and visitors arriving from Google produced 4 in total. Each fleet page, hub page, and the two index pages now ask in the page itself, worded the way the owner worded the donation prompt ("donate to support costs and keep The Blue Board going", no coffee). It's never a popup.

### Added
- `src/components/site/SupportNote.astro`, which has two variants:
  - `inline`: one quiet line under the page header: "Researched and kept current by one person — no ads, no paywall. Donate to support costs".
  - `card`: "Did this page help?" after the content. It says the site is one person's project, how that page's facts are checked, and how many readers are on the Supporters Wall (counted from `src/data/supporters.js`, not typed), with a "Donate to keep it going" button.
  - It is pure markup with no script, so the hash-locked CSP is unchanged.
- Placements, each with its own `data-support` label so Web Analytics reports `support_click` per spot:
  - `/fleet/*`: `fleet-top` and `fleet-end` (after the FAQ).
  - `/fleet`: `fleet-index-top` and `fleet-index-end` (before "About This Data").
  - `/hubs/*`: `hub-top` (US hubs, which have a header) and `hub-end` on every hub, including GUM and NRT.
  - `/hubs`: `hubs-index-top` and `hubs-index-end`.
- `SUPPORT_URL` in `src/lib/support-tracking.js`.
- `tests/support-note.test.js`. It pins the eight placement labels (unique, lowercase, at most 40 characters), checks that the link is one the click tracker recognises, and keeps the component free of scripts, `on*=` handlers and coffee wording.

### How to read it
- Filter `support_click` by `eventData.from` for the eight labels above. The footer stays `footer`. The before number is October's 1 click from about 1,800 fleet-page visitors.

### Verified
- `bun run test`: 3,879 passed, 11 skipped, in 258 files.
- `bun run typecheck` passed.
- `bun run build` passed (`verify-csp-hashes`: both inline scripts allowed).
- The built pages carry the expected labels.
- Screenshots at 1280 and 390 px on `/fleet/757-300` and `/hubs/ord`. No console errors apart from the Vercel analytics script, which 404s locally.

## [1.20.2] - 2026-10-28

**Security hardening. Nothing visitors see changes.** These close the findings of a review of the server functions and the site's security headers.

### Security
- **Email sign-up** (`api/waitlist.ts`):
  - Addresses longer than 254 characters, the most an email address can be, are refused with the usual "invalid email" message.
  - Signing up now takes the same time whether or not the address is already on the list. The welcome email, which only new addresses get, used to be sent before the response, so timing could hint at whether an address was already signed up. It is now sent after the response (`waitUntil`).
  - Welcome emails are capped at 50 a day across the whole site (`WELCOME_EMAIL_DAILY_CAP`), counted as sign-ups in the last 24 hours. Real traffic is a few a week, so the cap only matters if the form is used to send email to addresses that never asked for it. That would hurt the reputation of the address the update emails come from. Over the cap, the sign-up is still saved and only the email is skipped, with a warning in the logs. If the count can't be read, the same happens: the sign-up goes through and the email is skipped.
  - A request without an `Origin` header is now refused, like one from another site. Browsers send it on every sign-up, so the site's own forms are unaffected.
- **Flight alerts** (`api/push-subscribe.ts`, `api/_web-push.ts`, new `api/_push-endpoint.ts`): the server only stores, and only sends to, the push services browsers use: Google's (Chrome and other Chromium browsers), Apple's (Safari), Mozilla's (Firefox) and Microsoft's (Edge). The host must belong to one of those services (a look-alike name doesn't pass), over `https`, with no port. A subscription to anything else is refused. An older one is never contacted: it is skipped when an alert is due, and the existing cleanup removes it after three failed attempts. Unsubscribing still works for any subscription.
- **Security headers** (`vercel.json`): the Content-Security-Policy adds `base-uri 'none'`, `form-action 'none'` and `object-src 'none'`. The site has no forms that submit by navigating (every input posts with `fetch`) and no embedded plugins, so nothing changes on screen.
- **Database permissions** (`sql/020_revoke_public_grants.sql`): records a change applied directly to the database. The public key that ships to every browser no longer has any privileges on the site's tables, and the public sign-up insert rule is gone. The server functions use their own key and are unaffected. The `waitlist_source_enum` check from 006/019 still applies to every writer.

### Verified
- Node 24.22.2 and Bun 1.4.4: `bun install --frozen-lockfile`, `bun run typecheck`, and `bun run build` (`verify-csp-hashes`: both inline scripts allowed). `bun run test` passed 3,955 tests in 257 files, up from 3,851 in 256. The new file is `tests/push-endpoint.test.js`.
- New tests cover the 254/255-character boundary, a missing, empty or look-alike `Origin`, a response that doesn't wait for the email or the cap count, the cap at 50 and 51, a failed or missing count, each browser's push service, look-alike hosts, `http`, IP literals, ports, user-info and other malformed URLs, the send-time skip, and the three new CSP directives.
- There is no `<form>`, `<base>`, `<object>` or `<embed>` in `src/`, `public/` or the built `dist/`. A new test fails if a `.astro` page or `public/` HTML file adds a `<form>`.

## [1.20.1] - 2026-10-28

**Astro 7. Nothing visitors see changes.** This clears all six open Dependabot alerts, which were all on `astro`, including the critical AVIF image-optimization RCE (GHSA-26w7-cxv4-gfx2). `bun audit` drops from 33 advisories (1 critical, 10 high) to 24 (0 critical, 7 high). Every page was compared against a v1.20.0 build (see Verified).

### Security
- `astro` 6.4.8 → 7.3.8. That fixes GHSA-26w7-cxv4-gfx2 (critical, fixed in 7.2.8), GHSA-98hj-9722-w3j8, GHSA-376h-93r7-7g6f, GHSA-f48w-9m4c-m7f5 and GHSA-4g3v-8h47-v7g6 (moderate), and GHSA-7pw4-f3q4-r2p2 (low). 7.3.8 is the newest 7.x that is at least two weeks old; 7.4.0 came out Oct 15.
- `sharp` 0.34.5 → 0.35.5 clears its 3 high advisories. It is Astro's optional image dependency and isn't used here.

### Updated
- `@astrojs/react` 5.0.7 → 7.0.1, the release that pairs with Astro 7.3.
- `vite` 7.3.7 → 8.3.4. Astro 7 is built on Vite 8: Rolldown bundles, Oxc minifies JS, and Lightning CSS minifies CSS. 8.3.4 rather than 8.3.5 because 8.3.5 is a week old, and 8.3.3 already has every Vite security fix.
- There is exactly one Vite in the tree. `astro`, `@astrojs/react`, `@tailwindcss/vite` and `vitest` all use the top-level 8.3.4. v1.8.0 pinned `@astrojs/react` to 5.x because a second, hoisted Vite 8 made `@tailwindcss/vite` fail ("Missing field `tsconfigPaths`"). With a single Vite that can't happen, and `@tailwindcss/vite` 4.3.3 already supports Vite 8.
- `vitest` stays on 4.1.12, which supports Vite 8. Vitest 5 isn't needed for this.

### Changed
Astro 7 changes that would have shown on the site:
- **`compressHTML: true`** in `astro.config.mjs`. Astro 7's new default (`'jsx'`) drops whitespace that contains a line break between inline elements, so the footer read "Privacy ·Open Dashboard". `true` is Astro 6's behaviour.
- **HTML entities in attributes.** Astro 7's compiler no longer decodes an entity in a static attribute or component prop. The tracker search boxes showed a literal `Boise&hellip;` / `Polaris&hellip;`, and the Newark heading read `More on Newark &amp; United`. These three strings now use the characters themselves (`…`, `&`), which render the same on both versions. There are no other entities in `.astro` attributes. (`src/pages/trackers/atc.astro`, `src/pages/trackers/united-hubs.astro`, `src/pages/newark.astro`)
- **CSP hashes.** Astro's two inline island scripts (the `astro:only` shim and the `astro-island` runtime) changed bytes, so both `'sha256-…'` tokens in `vercel.json` are replaced. `verify-csp-hashes` failed the first build until they were.

### Overrides
- `zod: ^4.6.7` stays. `@vercel/cli-config` still pins `zod@4.1.11`.
- `esbuild: ^0.27.7` stays, for a different reason than before:
  - The v1.19.1 reason is gone. Vite 8 loads esbuild only when `build.minify` or `build.cssMinify` is `'esbuild'`, and Astro 7 doesn't depend on it.
  - The only copies left come through `@vercel/node`, which pins 0.27.0, and its `tsx`, which wants `~0.27.0`. Without the override they split into 0.27.0 and 0.27.7, and the low Windows dev-server advisory (`>=0.27.3 <0.28.1`) remains either way.
  - Overriding to `^0.28` would cross a 0.x minor on Vercel's exact pin. So the override now just keeps one copy.
- The 24 advisories left are the ones v1.19.1 lists under "Held back": Vercel's exact pins (`undici`, `@fastify/busboy`, `path-to-regexp`, `ajv`), `deepmerge` in the `shadcn` CLI, and the esbuild one above.

### Verified
- Run on Node 24.22.2 and Bun 1.3.14, the versions CI uses: `bun install --frozen-lockfile`, `bun run typecheck`, and `bun run build` (`verify-csp-hashes`: both inline scripts allowed). `bun run test` passed 3,851 tests in 256 files, the same as v1.20.0.
- Compared with v1.20.0's `dist/`, after normalizing asset hashes:
  - All 69 HTML pages have the same elements, attributes and text.
  - The only whitespace difference left is inside the jump-nav pills (`<a> Overview </a>`). They are `inline-flex`, so it doesn't render.
  - Every other output file is byte-identical except `feed.xml`'s `lastBuildDate`. The font files are identical.
  - The CSS differs only in minification: Lightning CSS keeps some `calc()`s that esbuild folded, and it adds `-webkit-text-decoration` prefixes.
- Screenshots at 1440 and 390 px against v1.20.0: `/` (Schedule tab), `/hubs/ewr`, `/trackers/united-hubs`, `/trackers/atc`, `/fleet`, `/newark`, a news article and `/404`. The static pages are pixel-identical. `/` and `/newark` differ only in live numbers. No page errors on either build.
- `astro dev` still serves the Tailwind CSS and proxies `/api`.

## [1.20.0] - 2026-10-28

**Heavy users are asked to join the email list again, not only to donate.** When someone has been on the dashboard for 5 minutes, or has tapped around 20 times (30 for a returning visitor), they get one ask. Since v1.18.0 that was the donation popup whenever it was eligible, so the "Stay in the loop" email bar almost never showed: 0 opens in 191 showings since Oct 7, and no email signups since Oct 5. The email popup that used to open by itself had brought in 188 of the first 192.

Now, when both asks are eligible, the donation popup is the ask 60% of the time and the "Stay in the loop" dialog 40%. If only one is eligible, it gets that one. If neither is, the email bar is the fallback, as before.

The email dialog stays out of the way the same way the donation popup does:
- It waits until the visitor has stopped tapping, typing and scrolling for 3 seconds.
- It never opens on top of a flight panel, dialog or popover, and never into a tab in the background.
- It doesn't put the cursor in the email field, so a phone's keyboard stays down until they tap it.
- Only one ask ever shows per visit.
- Closing it without signing up quiets it for 30 days, and so does a "no" to the email bar. Anyone who has signed up never sees it.

Implementation:
- The choice is `chooseDeepUseAsk` in `src/lib/deep-use-ask.js` (`DEEP_USE_DONATE_WEIGHT = 0.6`). The email rules are in `src/lib/email-prompt.js` (new `bb_email_prompt` key).
- `features/EmailPrompt.tsx` opens the existing `WaitlistDialog`. The wait-for-a-pause logic is shared with `DonatePrompt` (`useDeepUsePause` in `state/deep-use.ts`).
- Signups from this path carry `source: 'deep-use'`. `sql/019_waitlist_source_deep_use.sql` adds it to the table's CHECK constraint and anon policy. Until that runs, the API saves these signups as `popup` instead of failing.
- Analytics: an `email_prompt` event (`shown`/`submit`/`later`). `donate_prompt` is unchanged.
- DESIGN.md's exception to "engagement surfaces stay quiet" now covers both asks.

**My Flights no longer counts down "12h 4m" right after takeoff.** On a ~5-hour EWR→PTY flight, the countdown read 12h 4m just after takeoff, then 8h 29m and 7h 2m, and was only right at cruise. It divided the remaining distance by the plane's climb-out speed. Once that guess was more than 30 minutes off the schedule provider's estimate, it replaced that estimate, in the countdown and in the connection checker. Now, while a plane more than 150 nm from its destination is below about FL200 or still climbing, the provider's estimate stands. Descent and approach work as before (`liveArrivalEstimate`, `src/lib/my-flights.js`).

**Gabriel Sandoval is on the Supporters Wall.** Thank you!

## [1.19.1] - 2026-10-28

**Dependency and security refresh. Nothing visitors see changes.** `bun audit` drops from 130 advisories (3 critical, 56 high) to 33 (1 critical, 10 high). Every one that remains is in build tooling or a devDependency, and every one is waiting on an upstream release or a major upgrade listed under "Held back" below.

### Fixed
- The AI delay explanation named an arrivals row's departure time in Chicago time and called it "local" when the origin isn't a United hub (GIG, SJO, TLV): v1.19.0's new scheduled-departure line had no time zone for those airports. It now says UTC.

### Updated
- In-range updates for direct dependencies: `@supabase/supabase-js` 2.106.2 → 2.118.0, `@vercel/functions` 3.6.1 → 3.10.4, `fast-xml-parser` 5.8.0 → 5.11.2, `lucide-react` 1.45.0 → 1.63.0, `radix-ui` 1.6.7 → 1.8.1, `react`/`react-dom` 19.3.0 → 19.3.1, `resend` 6.12.4 → 6.35.0, `shadcn` 4.21.0 → 4.23.0, `tailwind-merge` 3.6.0 → 3.7.0.
- Dev dependencies: `vite` 7.3.3 → 7.3.7, `vitest` 4.1.7 → 4.1.12, `@vercel/node` 5.8.8 → 5.10.2, `playwright` 1.60.0 → 1.64.1, `axe-core` and `@axe-core/playwright` → 4.14.0, `jsdom` 30.0.1 → 30.1.3 (still pinned exactly).
- `@types/bun` now uses `~1.3.14` so it can't drift ahead of the Bun 1.3.14 that `packageManager` and CI pin. The `^` range would have pulled in the 1.4 types.

### Security
- **The build now uses the patched Vite.** After the update, `astro` and `@astrojs/react` still had their own nested Vite 7.3.3, which is inside the advisory range (`<=7.3.4`). Both now use the top-level 7.3.7. Vitest uses it too, in place of the nested Vite 8.0.14 it carried before.
- **Stale transitive packages re-resolved to their patched releases** in the same major: `js-yaml` 4.3.2, `devalue` 5.9.4, `svgo` 4.1.0, `smol-toml` 1.9.1, `tar` 7.5.22, `http-cache-semantics` 4.3.0, `source-map-js` 1.2.2, `fast-uri` 3.1.9, `ip-address` 10.7.5, `brace-expansion` 1.1.21, `postcss` 8.5.32, `nanoid` 3.3.20, plus the `undici` 7.x and 8.x copies (7.30.1, 8.12.3). `shadcn` 4.23 replaced `@modelcontextprotocol/sdk` 1.x with `@modelcontextprotocol/server` 2.x. That removes the SDK's express/body-parser/qs/proxy-addr/hono chain, which carried one of the three criticals (`proxy-addr`).
- **Two `overrides`:**
  - `zod: ^4.6.7`. `@vercel/functions` → `@vercel/oidc` → `@vercel/cli-config` pins `zod@4.1.11` exactly, which is in the vulnerable range, and that chain ships with the functions. Every copy of zod in the tree is 4.x, so the override doesn't cross a major.
  - `esbuild: ^0.27.7`. Without it, Bun dedupes Vite onto the `esbuild@0.27.0` that `@vercel/node` pins, and Vite uses esbuild to minify the production bundle. The override keeps every copy on 0.27.7, the version Vite already used.
- PR #277 (`@fastify/busboy` 3.2.1) stays closed for the reason given on it: the vulnerable 2.1.1 comes in through the `undici@5.28.4` that `@vercel/node` pins exactly. That is still true on the newest `@vercel/node` (28.0.0).

### Held back
- **`astro` 6 → 7 and `@astrojs/react` 5 → 7.** All six remaining Astro advisories are fixed only in 7.x, including the critical AVIF image-optimization RCE (GHSA-26w7-cxv4-gfx2). Astro 7 requires Vite 8, and Vite 8 is why v1.8.0 pinned `@astrojs/react` to 5.x: the second Vite it hoisted broke `@tailwindcss/vite`. Why the risk is low until then:
  - This site never uses `astro:assets`, has no `/_image` endpoint, and renders nothing at request time (`output: 'static'`).
  - So these advisories can only be triggered at build time, by content committed to this repo.
  - `sharp` (3 high; Astro's optional image dependency, `^0.34` in Astro 6, unused here) and `esbuild` (1 low; Windows dev server only; Astro 6 needs `^0.27.3`) clear with the same upgrade. It needs its own PR with a visual check.
- **`@anthropic-ai/sdk` 0.100 → 1.x.** SDK 1.0.0 is the release that switches requests to API version `2026-10-21` and changes how credentials are sent. `api/delay-explain.ts` authenticates to Vercel AI Gateway with `apiKey: null` plus `authToken`, so this upgrade needs testing against the gateway.
- **`typescript` 7:** still blocked by `@vercel/node` (see the 1.7.4 note). **`vite` 8 / `vitest` 5:** these go with Astro 7.
- **`cn` 0.2.6 → 0.5.0:** a 0.x minor (breaking under semver) with no published changelog. It builds every shadcn component's class string at runtime inside the client-only island, where neither the build nor the tests would notice a change.
- **Exact pins inside Vercel's own packages:** `undici` 5.28.4 (18 advisories) and `@fastify/busboy` 2.1.1 (2) via `@vercel/node`; `path-to-regexp` 6.1.0 via `@vercel/node` and `@vercel/routing-utils`; `ajv` 8.6.3 via `@vercel/static-config`. All are devDependencies, and the one import in `api/` is type-only. `tests/vercel-routes.test.js` compiles `vercel.json` with routing-utils, so forcing a different `path-to-regexp` would make that test disagree with the platform.
- **`deepmerge` 4.3.1:** no fixed version has been published (it's in the `shadcn` CLI only).

### Verified
- Run on Node 24.22.2 and Bun 1.3.14, the versions CI uses: `bun install --frozen-lockfile`, `bun run typecheck`, and `bun run build`. The CSP hashes didn't change: `verify-csp-hashes` reports both inline scripts allowed. `bun run test` passed 3,786 tests in 252 files, the same as before the update.

## [1.19.0] - 2026-10-28

**Tomorrow's flights stop reading as hours late.** On Oct 7 a reader emailed about tomorrow's 08:20 UA934 EWR→LHR. United had it on time; the board said **RISK: HIGH**, and the AI explanation said it was "already 440 minutes delayed" during "evening peak hours (20:53 local)".

Three things were wrong, and all of them are fixed:

- **The "delay" was the flight's block time.** The risk badge compared the scheduled *departure* with whatever estimate came first, and AeroDataBox sends an *arrival* estimate long before a departure one. 08:20 EDT to 20:40 BST is exactly 440 minutes. Measured on Oct 28, 830 rows across the 20 hub boards (today and tomorrow, both directions) carried a fake "Already N min delayed" worth 30–50 points; tomorrow's EWR departures showed 10 HIGH and 9 MOD. Departures are now measured against departures and arrivals against arrivals (`riskTimesForRow` in `src/lib/delay-risk.js`), on the board and in My Flights. After the fix, 133 rows carry a delay, all of them real.
- **Tonight's conditions were scored onto tomorrow's flights.** FAA programs, the METAR, the day's on-time rate and cancellations, the NAS plan and the inbound aircraft describe the operation in progress. A flight on a later hub-local day that's more than 6 hours out is now scored on what's known about that flight: any published delay, the hub's baseline and its own time of day (`liveConditionsApply`). A 00:30 red-eye seen at 23:00 still counts as tonight's operation. **Visible change:** tomorrow's boards now read mostly LOW.
- **The AI never knew when the flight was.** It got only the current hub time, so it described the time you asked. It now gets the flight's own departure ("Thu Oct 8, 08:20 local (tomorrow)"), which is also part of its cache key. Its time-of-day rule now uses that departure, and a later day's flight is explained without tonight's weather, FAA and disruption lines.

**The Aircraft column fills in from our own fleet database.** The same reader saw "—" next to UA146's N653UA, a tail the aircraft card itself calls a 767-300ER. AeroDataBox sends no type code on about 30% of rows. When the tail is in the mainline or United Express database, the type now comes from there: 417 of the 421 such rows on Oct 28. One shared fill (`src/lib/aircraft-type.js`) feeds the cell, the Aircraft filter and the sort. It also stopped N15712, a 737-700, from showing up as AeroDataBox's "Boeing 707-300". A code the provider did send is never overridden.

**"Not assigned yet" now says "Not in our feed yet".** United usually assigns the aircraft about a day ahead. The reader could see tomorrow's UA934 tail (N657UA) on united.com while the board said "unassigned". AeroDataBox only names tails 1–2 hours before departure. Measured Oct 28: 32% of departures 0–2 hours out had one, 5% at 4–6 hours, and 0 of 1,283 of tomorrow's. The words now describe our feed, not United. On phones the label reads "Tail not in feed yet".

**My Flights borrows the right day's board risk.** A card with no risk inputs of its own reused the first loaded board that had the flight number, which could be tomorrow's. It now uses the instance nearest to now.

## [1.18.1] - 2026-10-07

**The map key explains the blue circles.** A reader asked: "there's some flights that have a blue circle over them, is that to indicate something? When clicked, it says 'P Ground.'"

The circles are the United hub markers (EWR, IAH, ORD, DEN, SFO, LAX, IAD, GUM, NRT). Planes parked at a hub sit underneath them. The key only listed planes, though, so nothing on screen said what the circles were. "🅿️ Ground" just means on the ground, the same as every grey plane.

- The key now ends with a **United hub** row whenever the Hubs layer is on, which is the default.
- The row's swatch uses the same `HUB_RING` style the map draws (`src/lib/plane-icon.js`), so the two can't drift apart.

## [1.18.0] - 2026-10-06

**A donation ask for people who really use the board.** When someone has been on the dashboard for 5 minutes, or has tapped around 20 times (30 for a returning visitor), a small popup asks them to donate:

> **Keep The Blue Board going.** Glad it's been useful. The Blue Board is free, with no ads. Donations cover the flight data and servers that keep it running.
> [Maybe later] [Donate to keep it going]

That moment used to show the "Stay in the loop" email bar. From Oct 3 to Oct 6 it reached 322 visitors and got 5 opens from 376 showings, and no donations.

The popup keeps out of the way:
- It waits until the visitor has stopped tapping, typing and scrolling for 3 seconds.
- It never opens on top of a flight panel, dialog or popover, and never into a tab in the background.
- It shows at most once per visit.
- "Maybe later", Escape or the close button quiets it for 30 days. Donate quiets it for 90, because the site can't see whether they paid.

On visits during that quiet period, the email bar returns as the heavy-use ask. Only one of the two ever shows per visit.

Implementation:
- The trigger now lives in `state/deep-use.ts`, shared by both asks.
- The rules are in `src/lib/donate-prompt.js`.
- The popup is `features/DonatePrompt.tsx`.
- Analytics: a `donate_prompt` event (`shown`/`donate`/`later`). The link also counts as a `support_click` from `deep-use-prompt`.
- DESIGN.md records the exception to "engagement surfaces stay quiet".

## [1.17.2] - 2026-10-06

**The update email's tab links open the right tab.** The Oct 6 email put its UTM tags after the `#` (`/#schedule?utm_source=email…`, `/?view=express#fleet&utm_source=email…`). The dashboard matched the whole hash against `#schedule`, found nothing, and opened Live. So "See United Express →" and the Schedule and Starlink images all landed on the wrong tab, and those visits lost their email attribution.

- The email is already in 183 inboxes and gets clicked for days, so the site now tolerates that shape.
  - The tab is whatever comes before the first `?` or `&` in the hash.
  - The trapped parameters move into the query, where they belong (existing query keys win).
  - The hash-change handler applies the same rule.
  - (`src/lib/tab-hash.js`, `src/app/state/ui.tsx`, `resolveTabParam` in `src/app/tabs.ts`)
- Checked in Chromium against the exact email URLs: the Express link opens the Fleet tab on the United Express list, the Schedule image opens Schedule, and the Starlink image opens Starlink.
- The email builder now puts UTM tags before the `#`, so the next send doesn't repeat this.

## [1.17.1] - 2026-10-06

**"Is this plane missing?" — it wasn't.** A reader emailed that N666UA, the 767-300ER on his UA146 Newark–London flight, was missing from the database and blank on the board. It was in the database all along, and it flew the flight. Two things made it look missing.

- **A search now says which filter is hiding the plane.** The Aircraft Lookup's Wi-Fi filter was still set to Starlink, and N666UA has Satellite Ku Wi-Fi. "No aircraft match your filters" didn't say why. Now a search that matches a plane the filters hide says so: "N666UA (767-300ER) is in the fleet, but your Wi-Fi: Starlink filter is hiding it."
  - **Show it** drops those filters but keeps the search; Clear Filters is still there.
  - With several matches it reads "3 aircraft match "N66", but … hiding them".
  - It blames only the filter that actually empties the list.
  - (`searchHiddenByFilters` / `searchHiddenMessage` in `src/lib/fleet-utils.js`, `FleetTable.tsx`)
- **"Not assigned yet" instead of a dash.** At 3:46 PM PT the schedule hadn't named an aircraft for the 7:00 PM PT departure, so the tail column showed "—", which reads as missing data.
  - A flight that hasn't operated and has no tail now says **Not assigned yet** on the desktop board and **Tail not assigned** on the phone row, with a note that it usually appears a few hours before departure or once the plane shows up on live tracking.
  - Departed, landed, canceled and past-due rows keep the dash.
  - (`isTailPending` in `src/lib/schedule-row-model.js`)

## [1.17.0] - 2026-10-04

**United Express aircraft in the fleet database.** About 40% of a United hub board is United Express, and every one of those aircraft used to read "not in mainline fleet DB". The site now knows about 473 of the ~513 United Express jets: type, operator, Starlink, and the cabin where it's verified.

### How the Express fleet is built
- **Discovered from United's own flying, not imported.** SkyWest and Republic also fly for American and Delta, so no registry or operator list can say which tails are United's.
  - A tail qualifies only when the live feed shows it flying a United-numbered flight (UA…, or G7… for GoJet) under a United Express operator's callsign (SkyWest, Republic, GoJet, CommutAir, Mesa) on a regional type.
  - SkyWest's American and Delta flying, mainline jets, and mismatched board rows (a 737 under a SkyWest callsign) stay out.
  - (`src/lib/express-fleet.js` `expressTailFromFlight`)
- **It keeps itself current.** The 5-minute `watch-alerts` cron already reads the complete United feed. Twice an hour it upserts every qualifying tail into the new `express_tails` table (`sql/018`, row-level security on, no public access). A tail unseen on a United flight for 45 days drops out on its own.
  - Backfilled Oct 4 from four days of hub boards: 454 tails, none of them mainline.
  - With the Starlink roster's Express entries that makes 473 of the ~513 aircraft. The rest arrive as they fly.
  - (`api/_express-tails.ts`, `api/cron/watch-alerts.ts`)
- **`GET /api/express-fleet`** returns the tails seen in the last 45 days with operator, type codes, last United flight, and first/last seen.
  - Cached for 30 minutes at the CDN.
  - It never returns a 5xx: a failed read is an empty 200 with a note.
  - (`api/express-fleet.ts`)
- **`matchAircraft` and the mainline numbers don't move.** The "1,139 mainline" figure, fleet utilization, the Starlink counts and the delivery timeline are untouched, and a guard test pins them with the Express data loaded, failed or pending.

### Cabins only where verified
Every layout below was checked on united.com's aircraft pages (via the Wayback Machine), aeroLOPA, United's FY2025 10-K, SkyWest's Q2 2026 10-Q and Wikipedia:

| Aircraft | Cabin | Notes |
|---|---|---|
| E175, standard | 76: 12F/16E+/48Y | |
| E175 "SC" (Special Configuration, built for pilot scope limits) | 70: 12F/32E+/26Y | |
| CRJ550 (GoJet, SkyWest) | 50: 10F/20E+/20Y | |
| CRJ200 (SkyWest) | 50Y | no Wi-Fi |
| ERJ145 (CommutAir) | 50: 6E+/44Y | no Wi-Fi |

- **SkyWest flies both E175 layouts**, so a SkyWest E175 gets a cabin only when the Starlink roster names its variant.
- **Republic flies only the 76-seat E175.**
- **Mesa's E175s have no cabin shown**, because the sources disagree on which Mesa tails are the 70-seaters.
- **No cabin yet (not verified well enough):** CRJ700, E170, and the new CRJ450.
- **"No Wi-Fi" is shown only for the two types verified to have none.** An unknown Wi-Fi reads "—".

### Where it shows
- **Flight panel:** an Express aircraft's type, operator, cabin and seats, Wi-Fi, and "Seen flying United since…", where it used to say "not in mainline fleet DB".
- **Aircraft dialog:** type, operator, Starlink, Wi-Fi, cabin, last United flight, and first/last seen.
- **Schedule boards:** Express rows get the cabin badge and "type · operator · ⚡ Starlink / No Wi-Fi". On ORD departures, 36 of 153 rows gained aircraft details.
- **Fleet tab:** a new **United Express** sub-tab (`?view=express`) with counts by operator and type, its own search, and a sortable table. "All Aircraft (1139)" is unchanged.

## [1.16.0] - 2026-10-04

**Every United flight on the map, and Express you can't miss.** The owner looked at the map and saw too few United Express flights. Two causes turned up, and this release fixes both.

### The feed now has every United flight
- **SkyWest flights FlightRadar24 files under SkyWest.** FR24 lists some United Express flights under the operator, not United. At 18:08Z on Oct 4, 14 SkyWest flights with United numbers came back only under `airline=SKW`, 10 of them airborne (UA5793 IDA–DEN, UA5068 MEI–IAH, UA5139 IAH–HEZ…). So they were missing from the map, the boards' LIVE badges, the sightings ledger and the airborne count.
  - Every feed read is now two requests: `airline=UAL`, plus the six United Express operators (SKW, RPA, GJS, UCA, ASH, AWI). An operator row is kept only when its flight number is United's (UA…, or G7… for GoJet, which flies only for United).
  - SkyWest's American and Delta flights in that same response stay out (6 at the time).
  - The operator request runs alongside the United one and can't fail or slow the United read. `FR24_EXPRESS_OPERATOR_FEED=0` turns it off without a deploy.
  - (`src/lib/united-feed.js`, `api/_united-feed.ts`, `api/fr24-feed.ts`)
- **Positions FR24's own map shows.** The plain request also left out:
  - estimated positions for flights out of receiver range over an ocean (UA15 LHR–EWR, UA1111 SFO–LIH, about 5 airborne)
  - aircraft seen only by FAA airport-surface tracking (about 56 on the ground, which the "landed" evidence relies on)

  Every read now sends FR24's own source switches. An estimated position is labelled in the flight panel: "Estimated position — out of receiver range".
- **All four readers use the complete feed:** the map's proxy, the schedule's live-feed rescue, the 5-minute watch-alerts cron (and so the 24-hour airborne samples) and the warm-schedules sightings backstop.
- **Cross-checked against the nine hubs' boards.** Every board flight still missing after the merge was absent from FR24 entirely, under any filter. An independent ADS-B network (adsb.lol) showed those tails transmitting nothing, or parked: N27267 (UA2804) was on the ground at Portland, Maine. They were landed flights whose board snapshot hadn't caught the arrival.

### The map: mainline vs Express by default
- **Two colours by default:** mainline blue and United Express white, plus grey on the ground and green for anything you watch.
- **Starlink and Long-haul are highlights you switch on.** Starlink violet used to be on all the time. About 3 in 4 Express jets are Starlink aircraft, so most Express flights drew violet and Express looked missing.
  - The Starlink control now highlights Starlink aircraft violet, like Long-haul highlights amber. It no longer filters the map.
  - The Starlink tab's "● N airborne now" chip still opens the map with the Starlink highlight on.
- **The key shows only what's drawn.** It lists the Starlink and Long-haul rows only while those highlights are on. "Smaller icon = United Express" appears only with Starlink on, because that's the only time Express needs a size cue.
- (`src/app/views/LiveView.tsx`, `src/app/map/LiveMap.tsx`, `src/lib/plane-icon.js`, `src/app/views/live/MapLegend.tsx`)

## [1.15.0] - 2026-10-04

**Special paint jobs, and a 24-hour airborne graph.** Two more asks from the Reddit launch thread. One commenter wanted to know "if the airplane has a special paint job (stars and stripes, friendship plane, continental retro, the future is saf)". Another wanted "the 24 hour graph" of the airborne count.

### Special liveries
- **16 United aircraft wear a special-livery badge.** Every entry names its tail, cites at least two independent sources (United's own release counts once it names the aircraft), and was confirmed in that paint by a 2025–26 photo. All four the commenter named are covered:
  - Stars and Stripes (America 250): N91007 (787-10) and N78285 (737-800)
  - Continental retro: N75435
  - Friend Ship retro: N475UA
  - The Future is SAF: N24988
  - Star Alliance colours: 11 tails

  Left out on purpose:
  - Both "Her Art Here" 757s, which have been repainted, though most online lists still show them
  - the SkyWest "Mountain Ascent" E175, not in service until 2027
  - decal-only aircraft
  - liveries since painted over

  The tests fail if an omitted tail is added back, or if a livery tail leaves the fleet database. A red build there means re-verify the entry, not a flaky test. (`src/data/special-liveries.js`, `src/lib/special-livery.js`)
- **Where the badges show:**
  - the flight sheet and the aircraft dialog ("Special livery: Star Alliance", with a tap-to-open description)
  - the Fleet tab: a chip on the tail, a **Special livery** status filter (`?filter=livery`), and livery cards on the Special panel that show the flight when the aircraft is airborne
  - a small icon on the schedule boards' tail cell and in live-sidebar search

  The icon is lucide `Paintbrush`, since ⭐ already marks named aircraft. (`src/app/features/SpecialLiveryBadge.tsx`)

### 24-hour airborne graph
- **"United airborne" now has a 24-hour graph.**
  - On desktop it's a sparkline in the stat bar's Airborne cell. On a phone, which had no airborne number at all, it's a new 44 px row under the map controls.
  - Either one opens a chart with a tap, hover or arrow-key readout in your own time zone.
  - The number counts every United flight, mainline and Express. Map filters don't apply, and the chart says so beside the live map's own count.
  - (`src/app/views/live/AirborneHistory.tsx`, `src/lib/airborne-history.js`)
- **Recorded every 5 minutes, kept indefinitely.**
  - The 5-minute `watch-alerts` cron reads the live feed once per run and stores the airborne, ground, mainline and Express counts in `airborne_samples` (`sql/017_airborne_samples.sql`). That's about 288 rows a day, so the week- and month-scale trend graphs can come later.
  - A failed feed read stores nothing: gaps are gaps, never zeros. One missed read is bridged; two or more break the line.
  - The count uses the stat bar's own rule (`countAirborne` uses the same `isOnGround`), and a test pins the two together on a real feed snapshot.
  - (`api/_airborne-samples.ts`, `src/lib/airborne-count.js`)
- **Honest from day one.** The table starts empty, so the chart says "Collecting since <time> — the 24-hour graph fills in as data arrives", and shades the part not yet collected instead of drawing a flat line.
- **`GET /api/airborne-history?hours=1–168`**
  - Errors and limits:
    - Invalid input returns 400.
    - The rate limit is 30 requests a minute.
    - A missing table or Supabase error returns 200 with an empty list and a note, cached for only 30 s, and never a 5xx.
  - Successful responses are cached for 5 minutes at the CDN, and long windows are paged past PostgREST's 1,000-row cap.
  - (`api/airborne-history.ts`)
- **The ticker counted airborne differently.** It used the feed's raw ground flag, so its number could disagree with the stat bar. It now uses the same rule. (`src/app/shell/Ticker.tsx`)

## [1.14.0] - 2026-10-04

**A map key, United Express you can tell apart, and a recentre for every region.** Three asks from the Reddit launch thread: nobody could tell what the aircraft colours meant, Express flights looked exactly like mainline ones, and the only preset view was the Pacific.

### Live map
- **A map key.** It sits in the map's bottom-left corner and lists every marker state the map can draw right now: Watching, Starlink Wi-Fi, Long-haul (> 2,500 nm, shown only while the Long-haul layer is on), United Express, Mainline airborne and On the ground, plus "Smaller icon = United Express". On a tablet or desktop it starts open. On a phone it starts as a 44 px "Key" button, so it never covers the map until tapped. The swatches are drawn by `planeIconSpec` itself (`PLANE_LEGEND`), so the key and the markers cannot disagree. It replaces the desktop-only "Starlink-equipped" chip. (`src/app/views/live/MapLegend.tsx`, `src/lib/plane-icon.js`)
- **United Express flights look different.** The feed's airline field reads UAL on every aircraft (821 of 821), so Express is read from the callsign instead: SKW SkyWest, RPA Republic, GJS GoJet, UCA CommutAir, ASH Mesa and AWI Air Wisconsin are United Express, UAL is mainline, and any other prefix is left alone rather than guessed. That sample was UAL 586, SKW 112, ASH 36, RPA 34, GJS 28, UCA 22. An airborne Express flight now draws white at 85% size, because regional jets are the small ones. On the ground it reads as ground like every other aircraft. Watching, Starlink and long-haul still win the colour, but the smaller size stays. That matters: about three in four Express jets are Starlink aircraft and draw violet (179 of 235 in a desktop check at 17:43Z). Each marker's screen-reader name now ends "United Express (SkyWest Airlines)". (`src/lib/express-operators.js`, `src/app/map/LiveMap.tsx`)
- **Fly the map to any region.** The Pacific toggle is now a region menu at the front of the toolbar: United States, Mexico & Central America, Caribbean, South America, Atlantic & Europe, Africa, Middle East & India, East Asia, Southeast Asia, Oceania and Pacific. Each preset is a box drawn around the airports United serves there, and the map picks the zoom that fits it on a phone or a desktop. Picking the region you are already on recentres the map. On a touch screen the menu opens on a tap, not on a swipe that starts on it. (`src/lib/map-regions.js`, `src/app/views/live/MapControls.tsx`)
- **Aircraft no longer vanish after a long move.** Each aircraft was placed on the copy of the world nearest the map's centre only when the feed refreshed, every 30 seconds. After a move from the US to East Asia, everything east of about 82°E sat one world away. So the old Pacific button showed an empty ocean for up to 30 seconds, the West Coast hub rings were missing from the Pacific view, and a SFO→SYD route line drew off-screen. Markers, hub rings and the selected route now move to the visible copy at the end of every move, which is what lets the Oceania and Pacific presets cross the date line. Checked in Chromium on a phone and a desktop: every preset lands inside its box, and the Pacific view shows NRT, GUM, SFO and LAX together. (`src/lib/geo.js` `wrapLonNear`, `src/app/map/LiveMap.tsx`)

### Flight details
- **"Operated by SkyWest Airlines (United Express) · SKW5292"** under the route. A mainline flight reads "Operated by United Airlines", and an unknown callsign shows nothing. It is display only: the title, search, watch, share links and schedule matching keep the feed's own flight number, so a GoJet flight is still G73375. (`src/app/features/FlightSheet.tsx`)
- **The FlightAware link works for Express flights.** It prefixed "UAL" onto the displayed number, which turned a GoJet flight into "UALG73375", not a real flight. Express flights now link by their operator's callsign (GJS3375, SKW4672). Mainline keeps UAL + number. (`flightAwareIdent` in `src/lib/express-operators.js`)

The old `pacific` map-layer key lived only in component state and was never saved, so nothing stored needs migrating. `resolveRegionId()` still maps `pacific`, other casings and unknown values safely.

## [1.13.1] - 2026-10-04

**Tomorrow's board after midnight, and tooltips you can tap.** A full phone-and-desktop click-through of the live site (197 checks) found two real problems.

### Schedule boards
- **Tomorrow's board loads right after a hub's midnight.** When a hub passes local midnight, "tomorrow" becomes a day nobody has fetched yet, and the warm cron reaches it up to ~9 hours later. The AeroDataBox spend pacing (the UTC day starts at 7 PM CDT, so the US evening has the smallest allowance) held back the first load too. With no copy to fall back on and the FR24 web scrape Cloudflare-blocked from Vercel, the board read "Couldn't load". Seen live at 05:20Z Oct 4: **372 of 1,400** units spent against a paced line of 370, ORD and IAH tomorrow boards empty. Now the first load of a yesterday, today or tomorrow board with no copy anywhere may run ahead of the paced line by 10% of the daily budget (140 units, 35 boards). That headroom is measured on the shared cross-instance counter. The absolute budget, the explicit-0 kill switch and pacing for refreshes are unchanged, and other days stay fully paced. (`api/_cost-state.ts` `isAdbFirstLoadGated`, `api/schedule.ts`)
- **"Not loaded yet" is no longer called a failure.** When the budget does hold a board back, the server marks it `meta.providerDeferred`. The page then says "Still waiting on tomorrow's ORD departures… the schedule provider is paced to a daily limit" instead of "Couldn't load… from the schedule provider", and the banner no longer claims the source "is not responding". (`src/lib/schedule-load.js`, `ScheduleTable.tsx`)

### Tooltips on touch screens
- **Tap a "?" or a dotted term and it explains itself.** Radix tooltips open on hover and focus only, so on a phone the IROPS "What does this mean?" button, every jargon term and the hub-chip details did nothing when tapped. A touch or pen tap now toggles the tooltip, and a second tap or a tap elsewhere closes it. Mouse hover and keyboard focus are unchanged. The trigger's own action still runs, so a tapped hub chip still opens its hub guide. The toggle is applied after the event: on a real tap the trigger's focus opens the tooltip and Radix's close-on-click shuts it again, which is why a naive fix makes the *second* tap look like the first. Verified in Chromium with iPhone touch emulation: prod opens **0 of 2** tooltips on tap, this build **2 of 2**. (`src/components/ui/tooltip.tsx`, `src/lib/tap-tooltip.js`)

## [1.13.0] - 2026-10-04

**Every claim on the front page now holds up on a phone.** A Reddit commenter said "half the features don't work", so we audited each claim the post made: a live data audit of the nine hub boards (Oct 4, 00:36–01:28Z), plus phone QA at 360 and 390 px. This release fixes what failed. Before→after numbers come from offline replays of the new code on the same real boards, the live feed and the sightings ledger.

### Flight-watch alerts
- **Watch a flight and you hear when it departs, lands or runs late.** A watch follows one dated leg (scheduled departure plus origin). It no longer jumps to tomorrow's flight with the same number at hub midnight, and it ends quietly 3 hours after landing. Landed and departed come from the arrivals-board row for that leg plus the live-feed sightings ledger: airborne means departed, and seen on the ground at the destination after flying the leg means landed. That works for non-hub destinations too. On real `/api/flight-times` answers the new code called **6 of 6 landings and 6 of 6 departures** right; prod got them wrong. (`src/lib/watch-leg.js`, `api/flight-times.ts`, `api/cron/watch-alerts.ts`)
- **Delay alerts at 15, 30 and 60 minutes, then every hour**, from the estimated or actual gate departure, and never twice for the same band. (`src/lib/watch-rules.js`)
- **Alerts work on whatever tab you're on.** In-tab alerts used to come only from a Schedule-board reload. They now also fire from the My Flights polling path and the live feed, on any tab. Both sources go through one rule, so an alert never fires twice. The background push and the tab share that rule (`src/lib/watch-rules.js`) and only ever move forward. A spelling change ("En route" vs "En Route") is never news, and "Glad you landed" appears only on a real landing. (`src/app/state/watch-alerts.tsx`, `src/lib/watch-utils.js`)
- **A "Turn on notifications" button in the watch panel**, with states for on, blocked, iOS (add to Home Screen first) and unsupported. On a through flight (UA1872 MCO→IAH→MSP), My Flights now follows the leg the aircraft is actually flying. It ignores the other leg's live position, and the ETA stops counting once the aircraft is on the ground at the destination.
- One JSON log line per push (flight, leg date, old → new, reason, result), with no endpoint or other personal data.

### Boards that tell the truth
- **LIVE means airborne now.** The badge used to light for any recent sighting, including aircraft parked at the gate with the transponder on. It now needs a recent airborne fix for this flight, no earlier than 15 minutes before departure. Rows marked LIVE while the aircraft sat on the ground: **80 → 0**.
- **Landed flights say Landed.** An arrival the feed saw airborne on this leg and then on the ground at its destination reads **Landed\*** with "seen landing on the live feed", not "En Route" or "Expected · RISK". Landed aircraft still shown en route: **26 → 0**. Arrivals stuck "En Route" 90+ minutes after their arrival time: **7 → 0**.
- **Delays follow the evidence** (`src/lib/board-delay.js`). The cell uses the live-position ETA, a landing proved by the feed (shown as a floor, "≥"), or departure plus the scheduled block when the provider's estimate is physically impossible. Two examples: UA407 read **−75m** after leaving 38 minutes late and now reads **+38m**; UA1963 read **+0m** while still cruising past its arrival time and now reads **+79m**. A delay measured to wheels-up gets a takeoff icon and the words "from takeoff time; includes taxi". 298 runway-time departures are flagged that way on one snapshot. On airborne arrivals, delays more than 45 minutes off the live-position ETA: **12 → 0**.
- **One flight, one row.** The same flight number, route and tail listed twice collapses into the row with the best evidence, when the board is fetched and when it is served. Duplicate groups: **32 → 0**.
- **Express Starlink shows up.** United Express tails are not in the mainline fleet database, so their Wi-Fi read "—" even on aircraft the Starlink tab lists. Express rows showing Starlink Wi-Fi: **3 → 1,270**.
- "En Route" has one spelling. A missing airport code is recovered from the airport name. Flight numbers print without the provider's letter suffix ("UA526", not "UA526H"); the watch and deep links keep the raw number.
- `warm-schedules` adds one extra today-arrivals refresh per run, paid only while the day's AeroDataBox spend is under its paced line. `SCHEDULE_WARM_EXTRA_ARRIVALS=0` turns it off.

### The board on a phone
- **Below 768 px the schedule is a two-line list**, not a 1,065 px table with status, tail, Wi-Fi and the watch eye off-screen. Line one is time, flight, route, a status pill with LIVE, and the delay or RISK. Line two is tail · type · seats · Wi-Fi, with Starlink badged. Tapping a row opens the flight sheet. The watch eye is a 44 px target. The toolbar folds to two rows and the stat cards to a 4×2 grid. Rows fully on the first screen: **none → 5 at 360×780, 1 → 7 at 390×844**. Desktop and tablet keep the table.
- **The waitlist popup is now a strip.** It used to open over the board after five minutes or a run of clicks. Now a slim "Stay in the loop" line appears above the bottom nav. You can dismiss it, and a "no" holds for 30 days. The sign-up dialog opens only when asked for (the strip's button or `?waitlist=1`). Strip sign-ups are recorded as `source: 'dashboard'`.
- **Radar dots match their labels.** A dot took the worst-of ops colour, and "caution" is the same yellow as MVFR, so a rainy VFR hub wore MVFR yellow under a "VFR" label. Dots now use the flight-category colour, and ops impact shows as "VFR ⚠".
- The welcome dialog's button stays pinned. Hub chips are 44 px on touch screens. A phone shows one engagement strip at a time.

### Smaller fixes
- 219 more airports have time zones, so the flight sheet reads "8:40 PM CDT" instead of "your time".
- Tracker pages pluralise counts correctly ("1 flight", not "1 flights"). (`src/lib/plural.js`)
- Board markers always come with words. "Landed\*" carries "seen landing", "≥"/"≤" are read as "at least"/"at most", and the takeoff/touchdown icon carries its own sentence. The table and the phone row share that wording (`src/lib/schedule-row-display.js`).

**Deploy notes:** existing watches re-baseline silently on their first check after deploy, so no alert fires for a change that happened before it. The extra arrivals refresh is gated by `SCHEDULE_WARM_EXTRA_ARRIVALS`. CDN copies of boards can show old LIVE stamps for up to about an hour.

## [1.12.0] - 2026-10-03

### Fixed
- **A calm night no longer reads as a significant disruption.** On Saturday Oct 3 every hub was 83–96% on time, no hub had an FAA program, and there were no confirmed cancellations. The site still said "SIGNIFICANT DISRUPTION" on the Delays tab and "Disrupted" on the hub strip, and the ticker said "Elevated irregular ops". There were two causes. (1) Flights the schedule provider (AeroDataBox) listed as "Likely Canceled" counted as cancellations at triple weight, even when the live flight feed had seen them flying. At 22:54Z all 45 cancellations in the index were Likely Canceled and 38 of those flights had been seen airborne from their origin. Sep 30 – Oct 2 averaged 130–150 Likely Canceled departures a day against 0–3 confirmed. (2) The bands were set before the index measured delay at the gate, so every recent day landed in the top band. Scores for the whole day with the seen-flying flights removed: Oct 3 ≈ 18, Sep 30 (66% on time within 15 min) ≈ 23–27, Oct 2 (57%) ≈ 32–35, Oct 1 (46%) ≈ 34–38. The Jul 3 meltdown (151 cancellations, 17 ground stops) scored 56.7. On the live boards at 23:25Z, using any sighting as evidence, the index would have gone from 21.8 (SIGNIFICANT) to 16.7 (NORMAL) and cancellations from 55 to 11 (44 seen), and the hub strip and ticker from Disrupted to Smooth Ops. **Deploy note:** the bands change applies at once. Existing sightings have no airborne time and can't be backfilled, so the override only applies to flights seen airborne after this deploys. Flights that had already landed keep "Likely Canceled" until their flight number is seen airborne again. Expect the drop in the score to phase in over a few hours.
- **"Likely Canceled" flights that were seen flying now show as departed.** A row the provider marks CanceledUncertain becomes "Departed" when `reg_sightings` saw that flight number **airborne** from that origin (and, on an arrivals board, heading to that destination). Only an airborne sighting counts. The sightings table also records aircraft on the ground, because the tail ledger wants a tail as soon as the aircraft is at the gate. But a flight held on a taxiway with its transponder on during a ground stop, then cancelled, must never read as flown, or real cancellations would disappear on exactly the nights that have them. New column `reg_sightings.airborne_at` (`sql/016`, already applied to prod on Oct 3) stores the latest airborne sighting, using the dashboard's own ground rule (the feed's flag, or under 100 ft and 50 kt). Ground sightings are written in a separate upsert that never names the column, so taxiing in after landing never erases it. A database without the column falls back to the old row shape and keeps writing. The airborne time has to fall between 15 minutes before and 18 hours after the scheduled departure. An earlier wheels-up is far more likely to be a through flight's inbound leg than an early pushback. The browser's own live-feed check uses the same rule. The board labels the row "seen airborne" and shows LIVE while the sighting is fresh. An arrival becomes "Landed*" once it is well past due. No departure or landing time is made up from a sighting. Likely Canceled flights nobody saw stay Likely Canceled, because some are real. The rewrite happens when a board is served and is never stored, so a later sighting still applies. It reaches every surface: served boards (including the error path, which skipped the sightings merge before), the IROPS index, the browser's own live-feed overlay, the stat strip, the client IROPS fallback, and `/api/flight-times`. (`src/lib/reg-overlay.js`, `src/lib/cancellation.js`, `src/lib/schedule-status.js`, `src/lib/status-display.js`, `api/schedule.ts`, `src/app/views/schedule/*`)
- **No push for an unconfirmed cancellation.** The watch-alerts cron resolves flights through `/api/flight-times`, which reads stored snapshots and never saw `/api/schedule`'s sightings merge. A Likely Canceled flight therefore came through as `canceled_uncertain`, and the cron pushed "UA123: canceled_uncertain". Now a seen-flying flight resolves as departed. An unseen one is treated like Unknown: no push, and the stored status is not overwritten. A confirmed cancellation still pushes. The in-tab watch no longer alerts when a flight changes to Likely Canceled. It still alerts when the flight later changes to Departed or Canceled. To push the soft state again, remove the `isLikelyCanceledText` clause in `api/_watch-diff.ts`. (`api/flight-times.ts`, `api/_watch-diff.ts`, `src/lib/watch-utils.js`)

### Changed
- **New IROPS bands: Normal under 20, Minor 20–40, Significant 40+** (previously under 5, 5–15, 15+). They are defined once in `src/lib/irops-score.js` (`IROPS_MINOR_AT`, `IROPS_SIGNIFICANT_AT`), and the Delays tab tooltip now states them. They are based on four ordinary days and one meltdown, so they should be rechecked after the first real weather day (`docs/specs/irops-delay-measurement.md`). A ground stop or closure at a United hub, or any hub under 50% on time, still marks the network "Disrupted" whatever the index says. A ground delay program still marks it at least "Some Delays".
- **The Delays tab shows how many cancellations are unconfirmed.** `/api/irops` now reports `cancellationsLikely` (Likely Canceled and not seen flying, still included in `cancellations`) and `likelyCanceledSeenFlying` (not counted), both network-wide and per hub. The bar shows "incl. N likely" under the cancellation count, plus one line saying how many Likely Canceled flights were seen flying. The client fallback reports the same fields. `/api/irops` waits up to 5s for the sightings cache so that a freshly started server instance cannot count every seen-flying flight. A Likely Canceled row with a real departure time is no longer counted as a cancellation, which matches the board, where it already showed Departed. Per-hub cancellation rates for the delay-risk model come from the same corrected counts.
- `scripts/supporters-diff.mjs` ignores spacing, punctuation and case when checking whether a supporter is already on the wall. "Flyer Talk JCG1005" now matches "FlyerTalk JCG1005". (`src/lib/supporter-names.js`)

## [1.11.9] - 2026-10-03

### Changed
- **Phones get a support button in the header.** About 77% of visitors arrive on a phone, where the only donate link was two taps deep in More. Below `md:` the header's "?" slot is now a ☕ link to Buy Me a Coffee (counted as `support_click` from `mobile-header`). There was no room for a fifth control — 13 px spare at 360 px — so "What is this dashboard?" moved into the More sheet. Tablets and desktop are unchanged.

## [1.11.8] - 2026-10-03

### Changed
- **Social preview images show the current site.** `public/og-image.png` (the card for every shared theblueboard.co link) still showed the pre-v1.8.0 dashboard — emoji tabs, "Fleet: 1078". It's now today's Live Ops view, and all 15 section/hub/tracker cards in `public/og/` are regenerated from it with `scripts/generate-og.py`, which now shrinks a title that would run off the card ("What's United Building at Your Hub?" lost its "?").
- **README refreshed:** new screenshots (`docs/screenshots/`), fleet count 1,078 → 1,139 (Sep 28 snapshot), Starlink 500+ → 600+, schedule boards credited to AeroDataBox (not Flightradar24, matching the site's own attribution), cron and cache timings brought up to date (warm every 30 min, Starlink every 4h, no more "6h edge cache"), Supabase tables listed as they are, and the support section names the Supporters Wall and membership tiers.

## [1.11.7] - 2026-10-03

### Added
- **One more update-email image:** `public/email/2026-10/trackers-hubs.jpg` (the United hubs tracker, which now leads the email's Trackers section).

## [1.11.6] - 2026-10-03

### Added
- **Images for the October 2026 update email** in `public/email/2026-10/` (six JPEGs, 1120px wide, ~430KB total), served from the site's own domain so the sent email's images never break. `email/` joins the middleware matcher's static-asset exclusions.

## [1.11.5] - 2026-10-03

### Fixed
- **One mainline total on every tab.** The Starlink tab's rollout bar read "Mainline 263 / 1161" while Fleet and Stats said 1,139 mainline aircraft. 1,161 was the upstream Starlink tracker's own census, and it was the stale one. Our fleet database is a strict subset of it; of the 22 extra tails, 19 have no sighting in the 89 days of `reg_sightings` (Jul 6 – Oct 3): 16 A319/A320s (12 of them the tails the database retired on Sep 28), the undelivered 737 MAX 10 and two 787s not yet flying. Only 3 are new deliveries in service (N17482, N37469, N81113), so the tracker overstates the in-service fleet by 17 to 19 and the database understates it by 3. The Starlink tab's Mainline bar is now the Fleet tab's `starlinkMainlineShare()`: roster tails inside the fleet database over the fleet database (263 / 1,139 · 23%). The tracker's mainline total is only a fallback while the database is unavailable, and a line under the bars names each denominator (Express stays the tracker's count; we keep no Express database). (`src/lib/fleet-utils.js`, `src/lib/starlink-roster.js`, `src/app/views/StarlinkView.tsx`, `src/app/views/starlink/SlHero.tsx`, `tests/mainline-total-one-source.test.tsx`)
- **Hub pages print the real Starlink share.** Seven hub pages (ORD, DEN, IAH, EWR, SFO, IAD, LAX) said the 600+ equipped aircraft were "about 24% of the combined fleet". That was hand-typed; the roster is 616 of about 1,650 (37%). The share is now computed at build from the same roster snapshot as the fleet guides' per-type counts: mainline roster tails inside the fleet database plus the tracker's Express count, over the fleet database plus the Express fleet. The refresh script stores the Express counts from the same `/api/data` payload as the tails. A test recomputes it and fails on any other "N% of the fleet" in hub copy. (`scripts/refresh-starlink-facts.mjs`, `src/lib/starlink-facts.js`, `src/data/starlink-facts.js`, `src/data/hubs/*.js`, `tests/starlink-fleet-share.test.js`)
- **`/starlink` no longer 404s.** `/starlink` and `/starlink/` redirect (308) to `/#starlink`, the hash that opens the Starlink tab. (`vercel.json`, `tests/vercel-routes.test.js`)

## [1.11.4] - 2026-10-03

### Added
- **Supporters Wall:** JayS (Oct 3). Caught by `bun scripts/supporters-diff.mjs` on its first real run.

## [1.11.3] - 2026-10-03

### Fixed
- **Boards no longer show flights as Departed or Arrived at times that haven't happened yet.** At 17:55Z on Oct 3 the ORD boards had 13 rows with an "actual" time later than the clock. Two causes: (1) AeroDataBox sometimes returns yesterday's leg with its arrival moved forward a day. UA2113 LAX→ORD "left" Oct 2 17:58Z and "arrived" Oct 3 22:55Z, a 29-hour flight. The schedule repair copied that arrival into the scheduled arrival, which moved the old leg into today's board. (2) Rows marked Departed or Arrived whose time was still ahead: UA845 ORD→GRU showed Departed 9.5 hours before departure, and UA4422 showed Arrived 8 minutes before its gate time. Now an actual time more than 5 minutes ahead of the server clock is treated as an estimate, and the status steps back (en route if the flight really departed, otherwise expected). This check runs before the repair. A row whose departure-to-arrival span is longer than any flight (20h) is dropped and counted in `meta.filtered.staleLegs`. The snapshot guard counts those rows as intentionally dropped. Every board served by `/api/schedule`, and every flight `/api/flight-times` reads from a snapshot (the watch-alerts cron uses this path), is re-checked against the request time. Without that, a snapshot up to 3 hours old could still show an arrival that hasn't happened, or send a false "Landed" push. (`src/lib/schedule-actuals.js`, `src/lib/schedule-plausibility.js`, `api/_schedule-aerodatabox.ts`, `api/schedule.ts`, `api/flight-times.ts`, `api/_schedule-snapshots.ts`)
- **The "Glad you landed" toast now fires when a watched flight lands.** It checked whether the status text contained "landed", but AeroDataBox calls a landed flight "Arrived", so it never matched. The watch alert also ignored Expected → Arrived. "Landed" is now decided by the classified status, never by a presumed landing or a repeat. "Landed" ⇄ "Arrived" vocabulary flips no longer count as a change. (`src/lib/watch-utils.js`, `src/app/state/schedule.tsx`)
- **No ghost row after switching hubs.** Schedule rows were keyed by flight number and scheduled time. EWR listed UA3772 twice at 09:21, so two rows shared a React key. Keys now include the route and the aircraft, and a true duplicate gets a suffix. (`src/lib/schedule-row-model.js`)

### Changed
- **The phone "More" sheet now has About and Support The Blue Board.** On phones the ⓘ menu is hidden along with the attribution strip, which left no way to reach the About dialog (independence statement, safety line, Supporters Wall) or any donate link. This is the release's only visible UI change. Both are plain list rows; nothing opens on its own. (`src/app/shell/MobileNav.tsx`)

## [1.11.2] - 2026-10-03

### Fixed
- **Google Search Console "Datasets: Missing field 'description'" (critical).** The 15 per-airport tracker pages (`/trackers/atc/*`, `/trackers/united-hubs/*`) declared `isPartOf` as a name-and-URL-only `Dataset` node, which Google validates as a Dataset in its own right. They now reference the parent tracker's Dataset by `@id` (`/trackers/atc#dataset`, `/trackers/united-hubs#dataset`). `tests/structured-data-datasets.test.js` fails the build output if any Dataset node lacks a name or description. schema.org validator: 0 errors, 0 warnings.

## [1.11.1] - 2026-10-03

### Added
- **Six new names on the Supporters Wall:** @Benchilada129, Paul Leonard, Mickey Kopanski, /u/bcb354, james macnutt and Greg Calvert — every public Buy Me a Coffee supporter since the wall was last updated in February. The list now lives in `src/data/supporters.js`, pinned by `tests/supporters.test.js`, and `bun scripts/supporters-diff.mjs` lists any public supporter not on it yet (read-only; adding a name stays a manual edit).
- **Support-link click counts.** Every Buy Me a Coffee link (landed toast, About dialog ×3, legal menu, site footer, news articles) sends one anonymous `support_click` Web Analytics event labelled with its placement, so it's knowable which ones people actually use. One delegated listener covers the dashboard and every content page. (`src/lib/support-tracking.js`)

### Fixed
- **Custom analytics events were never recorded.** The dashboard called `window.va.track()`, but with the analytics script tag `va` is a function (`va('event', …)`), so every custom event since v1.8.0 — including the news-banner click count — was silently dropped. `src/lib/track.js` now owns the calling convention and queues events that fire before the deferred script loads.

## [1.11.0] - 2026-09-28

### Changed
- **Shorter titles and descriptions site-wide.** All 69 pages: titles ≤60 characters (were up to 127), search phrase first, " | The Blue Board" only where it fits; descriptions ≤160 (were up to 338). Counts in fleet titles are computed from data. News articles keep their full headline in the h1, JSON-LD and RSS; `<title>` uses a short `seoTitle`. A build-output test fails any page over the limits. (`src/lib/page-seo.js`, layouts, `tests/seo-lengths.test.js`)
- **Per-type Starlink counts on the fleet guides are computed at build time** from the live roster joined to the fleet database (was hand-typed). (`scripts/refresh-starlink-facts.mjs`, `src/data/starlink-facts.js`)
- **Numbers United hasn't published are gone:** the 787-9 Studio upsell price and Elevated projections (now United's own "33 by 2028"), 757 retirement windows; MAX 10 and A321XLR delivery expectations now come from United's Q2 2026 10-Q.

### Fixed
- **ATC tracker:** Dayton (20th) and Louisville (21st) are live on electronic strips per the FAA — 20 of the FAA's 22 now named; FLL and IAD noted as active on the FAA dashboard pending an announcement.
- **O'Hare:** the unsupported "~9,000 departures (~7.6%)" (a departures count paired with a seats percentage) replaced with the FAA's 2,708-operations/day cap (through Oct 30, 2027) and United's ~650 daily departures vs 780 planned.
- **Fleet Wi-Fi:** the sheet's Thales, ViaSatPrtl, ViaSatKA? and Panasnc codes now display correctly ("Thales Ka (US)" is a new Wi-Fi filter option), matching United's per-tail provider data. N777UA is parked at Victorville, not retired.
- Bot-walled united.com sources swapped for the matching United newsroom releases; the Guam MAX article says "unveiled", as United's release does.

## [1.10.0] - 2026-09-28

Information audit: every fleet, Starlink, hub, route, project and news fact re-verified against current sources; three new news articles; fixes from the post-v1.9.1 live audit.

### Added
- **News:** "Live Football at 35,000 Feet" (DISH live TV on Starlink seatbacks, Sep 17), "Keep Your Seat, Chase an Earlier One" (app standby for earlier flights, Sep 1), "Ten New Cities, Five on the XLR" (2027 international expansion, Aug 25).

### Changed — data accuracy
- **Fleet database refreshed to 2026-09-28** from the fleet sheet, with every new tail confirmed in the FAA registry: 1,078 → 1,139 aircraft (+49 737 MAX 9, +14 A321neo incl. the first A321XLRs, +11 787-9; 13 A319/A320 retired — out of the sheet and no flights in 84 days). WiFi/status/IFE/config updated; 250 mainline Starlink tails; the 9 Guam MAX 8s carry their 14-First/164-seat layout. Starlink roster 428 → 601. Fleet guide pages, `/fleet`, and llms files match.
- **Hubs:** Key Routes verified against five days of the site's own departure boards (partner codeshares excluded) and corroborated externally — routes United no longer flies removed, daily ones added, seasonal ones labelled; departures and destination counts dated to the late-September 2026 schedule; Narita's mainland service and LAX's Pacific role corrected; Guam Starlink claim corrected.
- **Trackers and hubs:** Dulles Concourse E and club → October 2026; LAX people mover → early January 2027; O'Hare → ORDNext dates ($8.8B); Newark–Tel Aviv resumed Sept 8; ATC fiber 65% (FAA, Sept 16) and the $30B funding request.

### Fixed
- **My Flights:** while a flight is airborne, the ETA comes from its live position and speed when the provider's estimate contradicts it by more than 30 minutes, so a flight 10 minutes out no longer reads "2h 18m" and the connection checker no longer calls a real connection "missed". A leg that has taken off is never shown as expected. The checker resolves a multi-leg flight number to the leg departing the connecting hub (`/api/flight-times?from=`).
- One "operated" definition for the Schedule header, `/api/irops` and the hub strip; Stats uses the Live tab's five phase buckets; the Fleet Starlink share names its denominator.
- ⌘K opens aircraft details for a registration on the ground; United Express Starlink tails show their Starlink status and current flight; earlier legs in Aircraft Journey show landed instead of unknown; the altitude bar is labelled; FAA runway annotations are stripped; one no-ceiling wording.
- Rollover warm priority displaces only tomorrow slots, never another hub's today board.

## [1.9.1] - 2026-09-28

### Fixed
- **Filtered schedule boards are stored again.** v1.9.0 drops partner codeshares and other-day rows, so a correct board can be much smaller than the pre-filter snapshot it replaces. The snapshot guard that rejects "materially thinner" complete boards (to catch truncated fetches) treated those as truncated. The first post-deploy warm of NRT arrivals (10 flights vs a stored 26) was refused, which left the stale board with codeshares pinned in Supabase. The guard now counts deliberately filtered rows; genuine truncation is still rejected. (`api/_schedule-snapshots.ts`, `tests/schedule-snapshots.test.js`)

## [1.9.0] - 2026-09-28

Fixes every finding from the Sep 27 2026 whole-site audit (141 agents; 128 of 130 findings independently reproduced) and cleans up the test suite.

### Fixed — flight data
- **My Flights, the FR24 lookup and the flight sheet no longer show yesterday's flight** as "Landed" on the wrong tail. `/api/flight-times` resolves the leg from the hub boards first (in the air > just landed > next departure) and uses FR24 only to overlay live facts; the paid FR24 call is skipped until the leg is within 1h of departure. Cache key includes `officialFallback`. (`api/flight-times.ts`, `api/_official-fr24.ts`, `api/fr24-flight.ts`)
- **The connection checker gives real verdicts** (board gate times now reach it). **Delay risk** is fed the inbound aircraft again; the journey signal that could never fire is removed.
- **Schedule boards:** earlier-day rows with +10–54h "delays" are repaired or dropped and no longer counted Late; boards are clipped to the hub day; partner-operated codeshares no longer count as United flights (board totals fall accordingly); the NOW divider sits after the last departed row; a tail from another aircraft family is not shown on a row; JST/ChST instead of GMT offsets; each hub's new today board is warmed right after its local midnight; AeroDataBox 429 retries are jittered.
- **Weather:** fractional visibility (1/2SM was "2 SM"), VV ceilings, "Ceiling" is BKN/OVC/VV only, calm/variable wind. **FAA** snake_case delay types are read by every client helper. **One network-status definition** drives the hub strip, ticker and IROPS badge (no more "SMOOTH OPS" beside "SIGNIFICANT DISRUPTION"); planned NAS outlooks are never "critical"; hub readings show their age.
- **Fleet/Starlink/Stats:** one definition each for fleet utilization and Starlink %; the Starlink board marks only the live leg Airborne; Express ETA uses the Express pace; fleet DB says "as of 12 Feb 2026" instead of "updated daily"; ⌘K ranks exact matches first and Enter works immediately; `/?hub=xxx` opens the Live map on that hub.

### Fixed — design, accessibility, mobile, speed
- Filled primary buttons use a new `--primary-fill` token: white-on-blue contrast 2.99:1 → 5.82:1 sitewide.
- Phones: the flight panel is a bottom peek so "View on map" shows the map; the search button has an accessible name; no keyboard pop-up from Filters; 16px inputs; 44px touch targets on touch screens (`pointer-fine:md:` floor); the phone menu closes on Escape/outside tap; the news and tip strips moved below the content (phone chrome 228px → 122px).
- Status colours use the DESIGN.md tokens (also fixes 6 content pages whose token colours resolved to nothing); chrome icons are lucide-react.
- Speed: overlays lazy-loaded (Dashboard chunk 357 → 238 KB), Geist preloaded, one tile per cell on retina (~3x fewer CARTO tiles); CLS home 0.06 → 0.006, fleet pages 0.145 → 0; reduced-motion respected.
- SEO: `og:image:type` matches the image; robots/llms/feed hygiene; uppercase hub URLs redirect.

### Changed — tests and infrastructure
- Tests: 143 files / 2,480 → 198 files / 2,935, order-independent (shuffle-clean on 3 seeds). Dead-path and copy-of-the-code tests replaced with behaviour tests on real production data shapes; new guards compile `vercel.json`, unit-test the CSP hash parser, catch every Node-ESM load-failure class in `api/`, run axe over every built page, and render every tab.
- Post-deploy smoke fails when the Vercel production deploy fails. `api/types.ts` (deployed as a handler-less function) → `api/_types.ts`. Dead `/api/fleet`, `appendVaryAccept` and `tierNasEvents` removed; legacy `SCHEDULE_SOURCE_PRIORITY` modes and `?page=` retired.

## [1.8.3] - 2026-09-27

### Fixed
- **The service worker's runtime caches finally store anything (v12).** Every runtime-cache branch cloned the network response inside `event.waitUntil` *after* `await caches.open(...)`; by then the browser was already reading the body it had been handed through `respondWith`, so `clone()` threw "Response body is already used", `waitUntil` swallowed the rejection, and nothing was ever cached. Verified on production: after many navigations the data and static caches were empty and only the install-time `/` shell existed. The bug predates the 1.8 rebuild (v10 had the same pattern). The response is now cloned synchronously before it is returned. Result: visited pages open offline, `/_astro` assets load from cache on repeat visits as intended, and icons revalidate in the background. (`public/sw.js`, `tests/sw.test.js`)

### Changed
- **Offline data is limited to responses that are safe to replay.** Only `/data/*.json`, `/api/schedule` (boards carry their own "data as of"), `/api/starlink-data`, `/api/fleet-summary` and `/api/fleet` are kept for offline use. Live and near-real-time endpoints (the FR24 position feed, METAR, FAA/NAS status, IROPS, per-flight lookups) stay network-only, so a flaky connection gets an honest failure instead of hours-old positions under the LIVE badge. That is what those endpoints effectively did before, since the cache never worked. (`public/sw.js`)

## [1.8.2] - 2026-09-27

### Fixed
- **Schedule boards stay fresh through the day.** Measured on production (Sep 26 2026 evening): of today's 18 hub boards, DEN and IAH arrivals were **11.5h** old, LAX arrivals 10.5h, IAH departures 7.5h and ORD arrivals 5.5h, while ~900 of the 1,400 daily AeroDataBox units went unused. Four compounding causes, all fixed:
  - **IROPS warm priority no longer drops other hubs' boards.** The warm ring is stateless, so a today board displaced to make room for a disrupted hub was skipped until its next pass; during a long EWR program that is what left DEN/IAH/LAX arrivals 11.5h stale through US prime time. Priority boards now only displace *tomorrow* slots. (`api/cron/warm-schedules.ts`, `tests/warm-irops.test.js`)
  - **The warm cron runs every 30 minutes** (was hourly), so every today board is re-fetched at least every 3h (was ~6h). ≈768 units/day, inside the 1,400/day budget. `SLOT_MS` moves in lockstep. (`vercel.json`, `api/cron/warm-schedules.ts`, `tests/warm-*.test.js`)
  - **A viewed board refreshes after 1h** (was a 6h hot/CDN cache plus a 3h refresh threshold). Spend stays bounded by the existing paced organic gate. The paid FR24 official API keeps its own 3h gate. (`api/schedule.ts`, `tests/schedule.test.js`)
  - **Refreshes no longer trip AeroDataBox's per-second limit on their own.** A burst of board loads fired every background refresh at once; RapidAPI returned "exceeded the rate limit per second for your plan, ULTRA", the billed retries 429'd again, and the failed attempt then held that board's 1h cooldown. Provider calls are now capped at 2 in flight per instance, and a failed refresh can retry after 5 minutes. (`api/_schedule-aerodatabox.ts`, `api/schedule.ts`, `tests/aerodatabox-concurrency.test.js`)
- **Background refreshes and cron warms no longer fall through to the FR24 web scrape.** It is Cloudflare-challenged from Vercel and could only produce a partial board the cache refuses to store; it accounted for ~200 error-level "FR24 Cloudflare challenge" log lines a day. On-demand requests are unchanged. (`api/schedule.ts`)

## [1.8.1] - 2026-09-26

### Fixed
- **"View on map", Starlink "Track", the aircraft dialog's "View on map" and the flight sheet's "Centre map" no longer blank the whole dashboard.** Each switches to Live Ops and asks the map to centre in the same render, while the Live panel is still hidden and Leaflet's cached size is 0×0; animating against a zero-size map projects to NaN and threw `Invalid LatLng object: (NaN, NaN)` inside a React effect, which unmounted the entire island. The map now measures first and holds the move until the panel has a size again (the same path covers the US/Pacific view toggle). (`src/app/map/LiveMap.tsx`, `tests/live-map-hidden-focus.test.tsx`)
- **An error in one view can no longer take down the page.** Each tab and the dashboard as a whole sit inside an error boundary that shows a contained "hit an error" panel with Try again / Reload instead of a black screen. (`src/app/shell/ErrorBoundary.tsx`, `src/app/Dashboard.tsx`, `tests/error-boundary.test.tsx`)
- **Centring the map takes you to the map again.** `focusOn` switches to Live Ops (as the pre-1.8 `focusFlight()` did), and a ⌘K "Airborne now" result centres the map on the flight instead of opening its sheet over whichever tab you were on. (`src/app/state/ui.tsx`, `src/app/features/SearchPalette.tsx`, `tests/ui-focus-switches-to-live.test.tsx`)
- **The Stats and Starlink tabs no longer make the page itself scrollable.** Screen-reader-only table captions/cells were positioned against the page rather than the tab's scroller, adding ~300px of document height; find-in-page or a screen reader could scroll the header off-screen with no way back. Tab panels are now `relative`. (`src/app/Dashboard.tsx`)
- **`/tsa/` and any `/tsa/*` path redirect to `/hubs`** like `/tsa` already did (it 404'd with a trailing slash). (`vercel.json`)

## [1.8.0] - 2026-09-14

### Changed
- **The site is rebuilt on Astro + one React island + Tailwind v4 + shadcn/ui.** The product had been two design systems wearing the same colours: a 9,000-line `public/index.html` / `src/dashboard/main.js` dashboard bundled by its own Vite config, and a set of Astro content pages with a parallel copy of the tokens. Every shared idea — a stat tile, a status badge, a focus ring, a breakpoint — existed twice and drifted, and anything with real accessibility requirements (a modal's focus trap, an `aria-sort` header, an Escape handler) was hand-maintained in both. There is now one token set (shadcn `radix-nova`, United blue `oklch(0.66 0.17 255)` as `--primary` over neutral zinc surfaces), one component library, and one build.

  The dashboard is a single `client:only="react"` island under `src/app/`: `Dashboard.tsx` composes the shell, `tabs.ts` registers eight lazy-loaded views, and overlays are shadcn primitives — the flight detail panel is a non-modal `Sheet` (the old Leaflet popup could not be focus-trapped, escaped, or kept from being clipped by the map viewport), aircraft/delay-explain/FR24/disclaimer/onboarding are `Dialog`s, and global search is `Command`. Every tab ported with its behaviour intact, including the deep links (`#live`, `#myflight`, `#schedule`, `#fleet`, `#starlink`, `#weather`, `#stats`, `#sources`, `?flight=UA1234`, and the `?tab=irops` alias the hub pages still emit). Starlink and My Flights are now their own tabs rather than sections of Fleet.

  Content pages, fleet/hub/news detail pages and the trackers all render through one `BaseLayout.astro`, which owns the `<head>`, header, footer, skip link and analytics tag — a page can no longer ship without them. Logic came out of the bundle into tested `src/lib` modules along the way: the suite is 133 files / 2,380 tests, up from a dashboard that was mostly untestable.

  Platform contracts were held, not re-derived: the Markdown content negotiation and `_agent/` twins, `llms.txt`/`llms-full.txt`, the sitemaps, the RSS feed, the PWA, and the API surface are unchanged. (`src/app/**`, `src/components/**`, `src/layouts/**`, `src/lib/**`, `src/pages/**`, `src/styles/**`)

- **Leaflet and the fonts are bundled; the CSP has no CDN left.** Leaflet used to load from unpkg.com, which had to be allowed in both `script-src` and `style-src`, and the three woff2 faces (Satoshi, DM Sans, JetBrains Mono) were served from `public/fonts/`. Leaflet and its stylesheet are now npm imports, and Geist Sans + Geist Mono come from `@fontsource-variable` — Vite emits all of it under `_astro/`, which `'self'` and `font-src 'self'` already covered. Astro's two inline island scripts are allowed by `'sha256-…'` hash and `scripts/verify-csp-hashes.mjs` fails the build if a hash in `dist/` is missing from the header; the third, stale hash token has been removed. (`vercel.json`, `src/styles/global.css`, `scripts/verify-csp-hashes.mjs`, `tests/csp.test.js`)

- **The service worker serves hashed `_astro/` assets cache-first, and precaches nothing but the navigation shell.** A filename like `_astro/app-B2kQ9f.js` names its own contents, so the bytes behind it can never change: cache-first with no revalidation is not a staleness risk but the only correct strategy, and a new deploy simply requests different filenames. That replaces the network-first `/js/*` + `/css/style.css` branch, which existed only because those files were *not* hashed — a deploy reused the same URLs, so the worker had to re-check them on every load or shipped fixes never reached returning users. The matching `max-age=3600` + stale-while-revalidate cache rules in `vercel.json` are gone with it. `/fleet/*` gained the rule it never had, and `/icons/*` and `/og/*` cache for a day. (`public/sw.js`, `vercel.json`, `tests/asset-cache.test.js`)

### Removed
- **The TSA checkpoint guide.** `/tsa` 301s to `/hubs`. The MyTSA upstream was decommissioned and `/api/tsa` had returned all-null for every hub since; v1.7.20 rewrote the page's claims around the static checkpoint guide it had been rebuilt on, but a page whose live data source no longer exists is a maintenance liability, not a feature. News posts that mention TSA are content and stay. (`api/tsa.ts`, `api/cron/refresh-tsa.ts`, `src/pages/tsa.astro`, `src/data/tsa/*`, `vercel.json`)
- **The pre-rebuild tree.** `src/dashboard/main.js`, `vite.dashboard.config.js` and the `build:dashboard` script (the island is built by Astro); `legacy/` (the pre-Astro homepage, kept for reference through the port); `public/js/` and `public/fonts/`; and `tests/main-js-imports.test.js`, the strangler guard that pinned what `main.js` was allowed to import — the only test this release deletes.

### Fixed
- The watch list is safe across browser tabs and across a board's batch of status changes. Every mutation now read-modify-writes the stored list and publishes what was written, a `storage` listener reconciles another tab's edits, and a board's watched-flight restamps are applied as one batch (`applyWatchChanges` in `src/lib/watch-utils.js`). Before, a stale tab's whole-list write could delete another tab's additions, and several status updates in one event derived from the same snapshot so only the last one survived.
- The Starlink verification ledger loads even if you switch tabs while its first fetch is in flight; the guard is set only on success, so it can no longer latch without data.
- Keyboard focus returns to the control that opened a dialog or sheet when it closes. The seven overlays opened from state (flight sheet, aircraft, delay explanation, FR24 lookup, onboarding, disclaimer, waitlist) render no Radix trigger, so Radix's default handed focus to `<body>`; the shared `ui/dialog.tsx` / `ui/sheet.tsx` wrappers now remember the opener and restore it when focus was lost (`src/lib/focus-return.js`).
- `?waitlist=1` on a first visit shows the waitlist dialog alone and interactive; the welcome dialog opens after it closes instead of stacking on top of it. Reopening the welcome from the header "?" re-seeds the home-hub picker from the current preference, so dismissing it can no longer write a stale hub back.
- The schedule board's "⚡ Served from cache · N UA flights" note is back, and the weather preload again reads the pre-rename `watchedFlights` key as a fallback when `bb_watched_flights` is absent.
- `https://theblueboard.co` had been declared in four modules that all emit absolute URLs a crawler dedupes against each other (canonical tags, JSON-LD `@id`s, sitemap `<loc>`s). A drifted copy fails no build and no test; it splits the site's identity in a search index. One `src/lib/site.js` now owns it. (`src/lib/site.js`, `src/components/site/Seo.astro`, `src/components/site/Breadcrumbs.astro`, `src/pages/sitemap.xml.ts`, `src/lib/home-seo.js`)
- The mobile menu button, its links, and the footer's donate button were 32–36px tall below `md` — under the 44px minimum, on the widths where they are the only way to navigate. (`src/components/site/SiteHeader.astro`, `src/components/site/SiteFooter.astro`)

### Documentation
- `DESIGN.md` is rewritten for the shadcn system: tokens and where each lives, the Geist pair, the ten `src/lib` modules that own status/phase/category colours, the component map, the `aria-live` inventory, breakpoints, the motion budget, the never-colour-alone rule, and the anti-patterns. `README.md`, `CLAUDE.md` and `MAINTENANCE.md`'s new-route checklist follow the current tree; `llms-full.txt`'s tab list was wrong in both directions and now lists all eight.

## [1.7.24] - 2026-09-10

### Fixed
- **Flight lookup came back empty; aircraft history still 400'd.** With the datetime format fixed in 1.7.23, `/api/fr24-flight` got a real summary row back but rendered it as `status: "unknown"` with blank origin, destination, aircraft and times: its normalizer only read the nested `{ origin: { iata } }` shape, while the live `/flight-summary/light` response is flat (`orig_iata`, `dest_icao_actual`, `datetime_takeoff`, `reg`, `type`, `flight_ended` …) — the same shape `schedule.ts` and `aircraft-history.ts` already parse. It now reads the flat fields first, maps ICAO-only airports through `icaoToIata`, prefers the actual destination over the filed one, and derives landed / en-route / scheduled from `datetime_landed` / `flight_ended` / `datetime_takeoff`. `/api/aircraft-history` was failing for a different reason: it filtered by `regs`, and FR24's parameter is `registrations`, so the API answered 400 "None of the required fields were provided". Both are pinned by tests, including a fixture in the real flat shape. (`api/fr24-flight.ts`, `api/aircraft-history.ts`, `tests/fr24-flight.test.js`, `tests/aircraft-history.test.js`)

## [1.7.23] - 2026-09-10

### Fixed
- **Every FR24 flight-summary lookup was a 400.** Re-enabling the official API in 1.7.22 exposed it: `/api/fr24-flight`, `/api/aircraft-history` and `/api/flight-times` all sent `flight_datetime_from/to` as `Date.toISOString()` — millisecond precision (`…SS.mmmZ`) — while FR24 documents whole seconds (`YYYY-MM-DDTHH:MM:SSZ`) and rejects the rest with 400. `api/schedule.ts` had its own correct `formatForFR24()` all along, with a comment saying exactly that; the other three callers never used it. One shared `fr24Datetime()` in `api/_official-fr24.ts` now formats every datetime sent to the official API, the live and summary error paths log the response body (only the status was logged, which is why this took a re-enable to notice), and a test pins the format and greps every official-API caller for a raw `toISOString()` next to a `flight_datetime` parameter. (`api/_official-fr24.ts`, `api/fr24-flight.ts`, `api/aircraft-history.ts`, `api/flight-times.ts`, `tests/fr24-datetime-format.test.js`)

## [1.7.22] - 2026-09-10

### Fixed
- **Every waitlist signup had failed since Aug 11.** v1.7.16 (#242) added `import starlinkLive from './starlink-live.json'` to `src/data/facts.js` — with a comment saying never to import facts.js from `api/**` — but `api/waitlist.ts` already did, for two string facts. On Vercel's native Node ESM runtime a bare JSON import throws `ERR_IMPORT_ATTRIBUTE_MISSING` at module load, so every `POST /api/waitlist` died before the handler ran: `FUNCTION_INVOCATION_FAILED`, users saw "Network error. Please try again." and retried, and the `waitlist` table recorded 0 rows in a month against 13 the month before. Nothing caught it — vitest transforms JSON imports, tsc allows them, the runtime-errors view doesn't group process exits, and this project has no preview deploys. The three JSON-backed Starlink figures now live in `src/data/starlink-facts.js` (Vite-only), facts.js is JSON-free again, and the eleven fleet/hub data modules that used them import from the new module. Verified by transpiling `api/waitlist.ts` and loading it under real Node 26 ESM: main fails with exactly the production error, this branch loads. A new test walks the static relative-import graph from every `api/**` entry point and fails on any bare `.json` import — the second time this class of bug has reached production, so it now has a guard. (`src/data/facts.js`, `src/data/starlink-facts.js`, `src/data/fleet/*.js`, `src/data/hubs/*.js`, `src/pages/fleet/index.astro`, `tests/api-esm-json-imports.test.js`)
- **Web Analytics only ever saw the dashboard.** The Astro-rendered pages — fleet index and the fleet type pages, hubs, trackers, TSA, news, 404, privacy, newark — never loaded `/_vercel/insights/script.js`; they carried only Speed Insights, and Speed Insights was canceled on the Vercel project on Jul 14 2026. The analytics breakdown by path showed `/` and nothing else for the whole of August, so the trackers, the SEO detail pages and the agent-readiness work shipped without any measurement. `VercelSpeedInsights.astro` is now `VercelAnalytics.astro`, a one-line inline script tag mounted from the same fourteen entrypoints, and the build output was checked page by page. The dead Speed Insights wiring is gone with it: the `@vercel/speed-insights` package, the `injectSpeedInsights()` call in the dashboard bundle, and the `vitals.vercel-insights.com` `connect-src` allowance. (`src/components/VercelAnalytics.astro`, `src/dashboard/main.js`, `src/layouts/*.astro`, `src/pages/**/*.astro`, `src/components/trackers/TrackerDetailLayout.astro`, `vercel.json`, `package.json`, `tests/web-analytics-integration.test.js`, `tests/csp.test.js`)
- **iOS touch-icon probes 404'd 124 times a day.** Safari and iOS home-screen bookmarks request `/apple-touch-icon.png`, `-precomposed`, and the sized variants regardless of the `<link rel="apple-touch-icon">` in the page, which points at `/icons/icon-192.png`. Four temporary redirects now send every variant there. (`vercel.json`)

### Operations (no code change — recorded here so the timeline is in one place)
- **AeroDataBox daily budget raised 700 → 1,400 units.** The 700 cap was reached on 9 of the 12 days to Sep 8, leaving the schedule board stale every US afternoon and evening until the midnight-UTC reset. The RapidAPI Ultra tier is a 50,000-unit hard cap per month; 1,400 × 31 = 43,400 leaves 13% headroom. Set as `AERODATABOX_DAILY_UNIT_BUDGET` in Vercel Production; takes effect with this deploy.
- **FR24 Official API re-enabled.** `SCHEDULE_OFFICIAL_FALLBACK_ENABLED` had been set to off in production on Jul 3 2026 after a "Credit limit reached" 402, and never turned back on, so `/api/fr24-flight` and `/api/aircraft-history` answered 503 "temporarily unavailable" ever since (~17/day). The variable is removed (code default: enabled); the cross-instance 402 breaker from v1.7.9 still stops every caller for 30 minutes on any new credit exhaustion.

## [1.7.21] - 2026-09-02

### Fixed
- **Every map tile was stamped "API KEY REQUIRED".** CARTO began requiring a free API key on its raster basemaps, and a request with no key now returns each dark tile with a diagonal "API KEY REQUIRED — carto.com/basemaps/apikey" watermark. Both Leaflet maps (Live Ops and the NEXRAD radar) hit that path. The tile template now comes from one helper that appends `?key=` when a key is present, and the key is inlined at build time from `VITE_CARTO_BASEMAP_KEY` (set in Vercel Production + Preview) so it never sits in this public repo — it is a public, per-domain tile key rather than a secret, but it is not referer-locked, so it stays out of git. A missing key falls back to the bare template — the map still draws, just watermarked — with a loud build warning rather than a failed build, because a failed production build on this project fails no visible check. The `@2x` retina variant, the `{s}` subdomain rotation, the preconnect hints, and the `img-src` CSP allowance are unchanged; the keyed tile was verified byte-for-byte different from the watermarked one on both the legacy `dark_all` and `rastertiles/dark_all` paths. CARTO is retiring raster basemaps and the same key covers its vector service, so that migration is the follow-up. (`src/lib/basemap.js`, `src/dashboard/main.js`, `vite.dashboard.config.js`, `.env.example`, `README.md`, `tests/basemap.test.js`)

## [1.7.20] - 2026-08-21

### Fixed
- **The new agent-facing copy promised TSA wait times the site cannot produce.** v1.7.19 shipped "How long is the TSA line?" as a best-fit job in both llms files, listed "TSA checkpoint volumes" in the homepage brief, the Markdown representation, and the URL tables, and gave it an "hourly" row in the data-freshness table. A post-merge production check found /api/tsa returning all-null for every hub — which is correct and by design: the MyTSA upstream was decommissioned, /api/tsa reports `feedDown`, and /tsa already says so in the page. The page's real value is the checkpoint guide it was rebuilt around — Pre✓, CLEAR, Priority, and standard lane availability by terminal, checkpoint hours, and tips for the 7 mainland hubs (GUM and NRT have no TSA checkpoints). All nine claims now describe that, name the decommissioned feed so an agent doesn't go looking for live minutes elsewhere on the site, and the 404 page's "TSA wait times" chip is now "TSA checkpoints". (`public/llms.txt`, `public/llms-full.txt`, `public/index.html`, `src/lib/agent-markdown.js`, `src/pages/404.astro`)

## [1.7.19] - 2026-08-21

### Added
- **The site now answers `Accept: text/markdown`, and every response says so.** An agent-readiness audit scored the homepage as "not acceptmarkdown.com compliant: `Accept: text/markdown` returned `text/html`; `Vary` header missing `Accept`" — meaning an AI client asking for clean Markdown got 92 KB of dashboard chrome, and a CDN that cached either variant could hand it to the wrong audience. A new Vercel Routing Middleware (`middleware.ts`) negotiates on the canonical URLs: `/`, `/fleet`, `/hubs`, `/news`, and `/trackers` return purpose-written Markdown, and everything else falls back to HTML, which is the correct RFC 9110 answer for a page with no Markdown twin. Astro's own middleware could not do this — `output: 'static'` means it runs once at build time and never sees a request. The Accept parser is the real thing rather than a substring test, because both common shortcuts are wrong on live traffic: Chrome's header contains no `text/markdown` but matches it through `*/*;q=0.8`, and `text/markdown;q=0` means "anything but Markdown". It ranks by q-value, breaks ties by range specificity then client order, honours `q=0` as an explicit rejection, and returns `406` with a body listing what it can produce only when every representation is refused. A missing Accept, an empty one, `*/*`, and every browser header tested still get the dashboard. `Vary: Accept, Accept-Encoding` is set globally in `vercel.json` and again on each synthesised response, since those bypass the static header layer. The matcher excludes `/api/`, `/js/`, `/css/`, `/data/`, `/fonts/`, `/icons/`, `/og/`, `/_astro/` and the root asset files, so the dashboard's 30-second polling never pays for an invocation. Any throw inside the middleware degrades to `next()` rather than 500-ing the whole site. (`middleware.ts`, `src/lib/accept-negotiation.js`, `src/lib/agent-negotiation.js`, `src/lib/agent-markdown.js`, `src/lib/site-routes.js`, `vercel.json`)
- **llms.txt and llms-full.txt now say when to reach for this site and how to call it.** The same audit failed "agent instruction / when-to-use" outright: both files described what the site is, never what jobs it is the right tool for. Both now carry a `## When To Use This Site` section naming seven concrete questions it answers well, an explicit list of what it is *not* for (other airlines, booking, as the system of record for a boarding flight), and a `## How An Agent Should Call It` URL table covering flight deep-links, hub codes, fleet slugs, the tracker CSV/JSON downloads, and the Markdown negotiation contract. The `/data/news-latest.json` pointer was dropped from both — `robots.txt` disallows `/data/`, so advertising it contradicted the crawl policy. (`public/llms.txt`, `public/llms-full.txt`)

### Changed
- **The homepage carries a crawlable H1 and 2,200 more characters of prose that no visitor will ever see move.** The audit reported "no H1 tag" on a page that has had one since launch: the brand H1 lives inside `<header>`, and the readability-style extractors AI crawlers run strip `<header>`/`<nav>` as boilerplate before they look. The sr-only "About The Blue Board" sentence that used to sit above the canopy is now a full `<section class="sr-only">` opening with the page H1 — product name, what it is, the nine tracked airports, six capability bullets, and a when-to-use paragraph pointing at `/llms.txt`, `/llms-full.txt`, and `/sitemap.xml`. It measures 1×1 px in the layout exactly as the old sentence did, so the dashboard is pixel-identical; screen readers get a real page title where before they got a stray sentence. No Starlink figure appears in it — that number is stamped into `dist/` at build time and any copy outside the stamping pass ships stale. (`public/index.html`)
- **The 404 page tells an agent where to look next, and answers in Markdown when asked.** Dead paths already returned a real 404 rather than a 200 app shell, but the body was a dashboard link and nine hub chips. It now adds a section row (fleet, hubs, trackers, news, TSA, Newark) and a machine-readable row linking `/sitemap.xml`, `/llms.txt`, `/llms-full.txt`, and `/feed.xml`. A request that prefers Markdown gets a `404` with a Markdown body listing the same entry points, gated on a prefix test over the canonical route surface that is deliberately wrong in only the safe direction — an unrecognised path under a known section still falls through to the HTML 404, so a live page can never be 404ed to a Markdown client. A test pins every URL in the sitemap against that test. (`src/pages/404.astro`, `src/lib/site-routes.js`)
- **Organization structured data carries a contact point and an address.** The audit found the Organization node complete except for the two fields that let a search engine verify a business and answer "how do I reach them": it now includes a `ContactPoint` with `hello@theblueboard.co` (the same address the privacy page and every outbound email footer already publish) and a city-level `PostalAddress`. The NewsArticle publisher node now references the homepage Organization by `@id` instead of restating a thinner copy of it. (`public/index.html`, `src/layouts/NewsLayout.astro`)
- The llms-full.txt technical section said "Astro 5.0"; the project has been on Astro 6 since the June upgrade. (`public/llms-full.txt`)
- Both llms files said Starlink equipment data refreshes "daily"; the sync cron has run every 4 hours (`0 */4 * * *`) since it was written. Fleet composition and Starlink equipment are now listed separately, since only the latter is on a cron. (`public/llms.txt`, `public/llms-full.txt`, `src/lib/agent-markdown.js`)

## [1.7.18] - 2026-08-11

### Changed
- The "Built by Jonah Berg" footer credit now links to [jonahberg.com](https://jonahberg.com) instead of the GitHub profile, across the dashboard footer, the shared Astro footer, and the hubs/fleet index pages. The NewsArticle structured-data author URL follows suit. GitHub remains reachable via the existing Support/Feedback repo links. (`public/index.html`, `src/components/Footer.astro`, `src/pages/hubs/index.astro`, `src/pages/fleet/index.astro`, `src/layouts/NewsLayout.astro`)

## [1.7.17] - 2026-08-11

### Fixed
- **The Starlink sync accepted structurally broken upstream feeds and persisted them as the durable "good" snapshot.** The cron's only guard was `length === 0`, which passes anything non-empty — so the failure mode that matters most goes through untouched: if unitedstarlinktracker.com renames `TailNumber` (it already reshaped `flights[]`/`fallback.segments[]` into `flightsByTail` between June and August without notice), the normalizer emits 513 records with empty tails, the guard waves them through, Supabase stores them for 12h, every tail lookup on the board silently stops matching, and every endpoint keeps returning green 200s. The cron now runs §05 structural validators before persisting: an absolute floor of 400 aircraft (live count is 513), a ≥98% valid-N-number tail ratio, a ≥90%-of-previous-snapshot relative check (read back via `loadStarlinkSnapshot`, skipped when no snapshot exists), and a fleetStats-vs-record-count agreement check with a ±max(5, 2%) tolerance — tolerance rather than equality, since upstream double-counts the MAX 9 and a benign one-off drift must not freeze snapshot updates. A rejected payload returns 502 with the specific `reasons`, and the snapshot, the globalThis fast path, and the in-memory cache are all left holding the last good data. Missing fleetStats and a >6h-old upstream `lastUpdated` are logged as warnings, not failures: degraded metadata is still the best data available. The same validators now run on `/api/starlink-data`'s direct-fetch fallback, where a failure throws into the existing degrade ladder (stale snapshot → committed static file) instead of serving a 10-aircraft board and caching it for the next four hours. (`api/_starlink-normalize.ts`, `api/cron/sync-starlink.ts`, `api/starlink-data.ts`)

## [1.7.16] - 2026-08-11

### Changed
- **The public Starlink figure now refreshes at every deploy instead of being hand-synced.** The site said "425+ United aircraft (as of mid-2026)" across 7 hub pages, 3 fleet-type pages, the fleet index, the home page and both llms files while the live count had reached 513 — the number was correct when written and rotted silently, because keeping it honest meant a hand-edit in 13 places. A new build step (`scripts/refresh-starlink-facts.mjs`) fetches upstream's `fleet-summary` endpoint before Vite and Astro run, writes `src/data/starlink-live.json`, and `src/data/facts.js` derives `STARLINK_EQUIPPED`, `STARLINK_EQUIPPED_LABEL` and the new `STARLINK_AS_OF` from it. Astro-importable copy interpolates those constants; the three verbatim-copied `public/` files (`index.html`, `llms.txt`, `llms-full.txt`) keep readable committed strings in source and are stamped with the live values in `dist/` by `scripts/stamp-seo-build-date.mjs`. The prose label floors to the nearest 25 and can never print below the committed last-good value, so between deploys the copy can only be stale in the conservative direction ("500+" while reality is 520). A failed fetch, a bad payload shape, or an implausible count keeps the committed values and never fails the build; a `public/` string that drifts from the JSON's `source` block does fail it, rather than shipping a half-stamped page. (`scripts/refresh-starlink-facts.mjs`, `scripts/stamp-seo-build-date.mjs`, `src/lib/starlink-facts.js`, `src/data/starlink-live.json`, `src/data/facts.js`, `src/data/hubs/*.js`, `src/data/fleet/*.js`, `src/pages/fleet/index.astro`)

## [1.7.15] - 2026-08-11

### Fixed
- **The Starlink badge read upstream's current responses wrong in three different ways, and invented a number in a fourth.** The check-flight adapter still assumed the single `{hasStarlink, confidence, flights}` shape from the endpoint's documentation, but a live probe on Aug 11 found three: a statistical prediction when no tail is assigned yet, a verified result carried in `fallback.segments[]`, and a verified result carried in top-level `flights[]`. Only the last one worked. A legitimate "~71% of recent departures, 4 observations" forecast was discarded and rendered as nothing; a verified-negative segment (tail `N838UA`, Panasonic wifi) had its data thrown away; and `confidence ?? 'likely'` turned any positive response upstream didn't label into a fabricated 70% badge reading "0 observations". The adapter now derives truth from the segments and the prediction object rather than branching on top-level `hasStarlink`/`confidence`, which also covers the unprobed-but-plausible positive-via-fallback shape. Segment wifi values are matched against both live spellings (`Starlink` and `StrLnk` — 170 and 343 aircraft respectively, so an exact-match check would have missed two thirds of the fleet). Predictions now need real evidence behind them: zero observations or a `fleet_prior_*` method is a fleet-wide average rather than an answer about this flight, and upstream serves those as confident-looking 200s, so both are suppressed instead of shown. Predicted responses reach the badge as `confidence: 'predicted'` carrying the real upstream probability, and the dashboard gives them the forecast treatment — "likely ~71%", low-data gating, and a tooltip that reads as an estimate — instead of the deterministic verified badge. The verified path renders exactly as before. (`api/check-flight.ts`, `src/dashboard/main.js`)

## [1.7.14] - 2026-08-04

### Fixed
- **The live map no longer errors when FR24's feed glitches — which it now does on ~20% of requests.** Since July 3, `/api/fr24-feed` returned 503 whenever FR24 served an empty body, and a direct probe showed those empties arrive in streaks (8 of 12 sequential upstream fetches, in runs of 2–5). The endpoint now retries once (UAL only — for United an empty feed is never truth) and, when upstream stays broken, serves its last-known-good UAL payload from up to 3 minutes ago as a 200 with an `X-BB-Feed-Stale` header. The ceiling is the client's own `FEED_FRESH_MS`, imported so the two can never drift, and the env override (`FR24_FEED_STALE_SERVE_MAX_MS`) can only tighten it. The dashboard reads the header, back-dates its freshness clock so the LIVE/STALE chip stays honest, and keeps the fast-retry ladder armed. The fallback state is deliberately United-only: the airline param is caller-controlled, and any per-airline store would hand curl a way to evict the one payload real users depend on. "Empty" is now decided by the client's own `parseFr24Feed` (entries need real positions), so a degraded all-null-position payload can't poison the fallback. First paint during a glitch shows planes instead of an error. (`api/fr24-feed.ts`, `src/lib/feed-health.js`, `src/dashboard/main.js`, `vercel.json`)
- **AI delay explanations no longer hammer the gateway through a permission outage.** From Jul 28 to Aug 2 the AI Gateway rejected calls with 403 "Free tier users do not have access…", and because the AI-unavailable circuit only tripped on 402/billing-400, every click re-hit the gateway and logged a fresh error for the whole window. Account-level 403s now open the same 5-minute circuit and serve the calm fallback message; request-specific 403s get the graceful answer without switching the feature off for every visitor. (`api/delay-explain.ts`)

### Changed
- **Schedule refreshes are paced across the whole day instead of first-come-first-served.** The AeroDataBox daily budget resets at UTC midnight — 7 PM CDT — so evening traffic plus overnight warming drained the pool by ~1 PM and the board froze for exactly the afternoon hours delay drama peaks (observed Aug 4: 732/700 units spent, board stuck at "Statuses as of 1:02 PM CDT (3h old)"). On-demand refreshes are now gated against a pro-rated share of the budget (1-hour head start, same daily ceiling; `AERODATABOX_BUDGET_PACING=off` restores the old flat gate for deliberate backfills). Cron warming is unaffected, and while pacing — rather than true exhaustion — is holding the provider back, the paid FR24 official fallback stays off, so the pacing guard can never increase spend. A once-a-day warning now fires when the configured budget can't clear the warm cron's ~384 units/day floor. (`api/_cost-state.ts`, `api/_schedule-aerodatabox.ts`, `api/schedule.ts`, `.env.example`)

## [1.7.13] - 2026-07-27

### Fixed
- **The TSA page is indexable again.** `/tsa` still carried the `noindex, follow` meta from March (v1.5.x era), added when the live wait-times data was pulled and the page was dropped from the sitemap. The page has since been rebuilt as a full checkpoint guide (the WP2 truth sweep) and live TSA data is back via `/api/tsa` with an hourly refresh cron — but the stale `noindex` remained, and Google Search Console flagged it on July 27 as "Excluded by 'noindex' tag." The meta is now `index, follow` and `/tsa` is restored to the sitemap with its own lastmod paths. (`src/pages/tsa.astro`, `src/pages/sitemap.xml.ts`, `src/lib/buildMetadata.js`)

## [1.7.12] - 2026-07-23

### Added
- **Five July 2026 stories filed to the United News Hub.** The July 18 SHARES-outage post-mortem (75 minutes of downtime, ~268 cancellations, the industry-wide 2,437 figure kept honestly distinct); Q2 earnings ($1.99 adjusted EPS beat, guidance raised despite ~$6B more fuel, full schedule restored this fall, 80+ retirements in 2027); the A321XLR "extra elbow room" Economy Plus row — the productized blocked middle our June 12 story flagged as speculation; the N61101 Elevated 787-9 TCAS saga (returned to Boeing, "fixed," grounded again days later); and United's first transatlantic Starlink flight (UA14, Newark–Heathrow, Boeing 777). The home-page news banner needs no separate update: it rotates the top three stories from the index and re-surfaces for visitors who had dismissed the previous top story. (`src/data/news/index.js`)

## [1.7.11] - 2026-07-16

### Fixed
- **The public support meter's "boards used" bar was structurally stuck at 0.** `/api/support-stats` read `getAdbUnitsToday()`, a per-instance in-memory counter — but the support-stats lambda never records AeroDataBox spend itself (only the schedule and warm-cron paths call `recordAdbUnits`), so that counter is always 0 while the real cross-instance total (Supabase `schedule_provider_spend`, maintained by the `increment_adb_units` RPC) runs past the 700/day budget. Production served `{"boards":{"used":0,…}}` at every hour of the day, understating the site's cost to visitors. The handler now calls `hydrateAdbSpend()` — the existing TTL-limited, never-throwing cross-instance reader — concurrently with the FR24 usage fetch and reports its total, so the meter reflects real spend and degrades to the in-memory value (never an error) if Supabase is unavailable. The FR24 live-feed reading is untouched: its ~0% is truthful, since the FR24 kill-switch keeps credit consumption near zero. (`api/support-stats.ts`)
- **The snapshot GC ran silently on success, so an audit couldn't confirm from logs that it was draining the backlog.** `cleanupExpiredSnapshots` logged only failures; a clean run left no trace of whether it fired or how many rows it removed. It now counts deletions across batches and emits one info summary — `Schedule snapshot cleanup: deleted <N> expired rows` — whenever it deleted anything, appending ` (batch cap reached; backlog may remain)` when it stops at the per-run batch ceiling with a still-full final batch (the operationally important signal that expired rows remain for the next hourly fire). The common empty hourly run stays silent to avoid log noise, and a mid-run select/delete error still reports what was already deleted. (`api/_schedule-snapshots.ts`)

## [1.7.10] - 2026-07-11

### Fixed
- **The v1.7.9 snapshot GC could never actually delete anything.** Its first production run hit `canceling statement due to statement timeout`: `schedule_snapshots` had accumulated **4,110 expired rows (~320 MB of JSONB, 98% of the table) since March**, and a timed-out `DELETE` rolls back whole — so the single-statement sweep would fail identically every hour forever, which is the quiet-failure mode the GC was added to prevent. It now deletes by primary-key batches (300 rows × up to 4 batches per warm-cron fire): every statement is small enough to finish, a deep backlog drains incrementally (~4 hours for the current one), and steady state (~18 new rows/day) completes in one short round. A failed batch still logs and never fails the cron. (`api/_schedule-snapshots.ts`)

## [1.7.9] - 2026-07-11

Full-codebase audit: 20 scoped review agents produced 106 findings, every one adversarially verified (95 confirmed, 11 refuted), then 93 were applied. The suite grew **1,079 → 1,259 tests** (75 → 85 files), and the production diff is a net −150 lines. Every new test was proven load-bearing — sabotage the code, watch it fail, revert — not just green.

### Fixed
- **Watch alerts could flap forever on provider vocabulary.** `isSignificantStatusChange` notified whenever a keyword appeared on *either* side of a transition, so the same physical state arriving as `En Route` (FlightAware tier) then `estimated` (FR24 schedule-cache tier) minted a push on every flip — an endless false-alert loop for the feature's core promise. The differ now maps both sides to one canonical phase class (cancelled/diverted/landed/delayed/airborne/scheduled) and notifies only when the *class* changes. Gate changes keep their own dedicated diff channel. (`api/_watch-diff.ts`)
- **Aircraft history was silently dead in production.** `normalizeSegments` only read a nested `{origin:{iata},departure:{scheduled}}` shape, but the live FR24 flight-summary endpoint returns FLAT fields (`orig_icao`, `datetime_takeoff`) — the same shape `schedule.ts` and `flight-times.ts` already parse. Every real segment was dropped before rendering. Flat-field fallbacks added; also `N-1-2-3`-style registrations now strip every hyphen, not just the first. (`api/aircraft-history.ts`)
- **IROPS day-boundary math had drifted from the hardened copy.** `getStartOfDayForHub` — which drives the board day-key check, IROPS fetch, and warm-cron day selection — carried its own DST correction that (a) never normalized the ICU `hour==="24"` midnight quirk and (b) rolled back "before 6 AM → yesterday" with a naive `-86400` that lands an hour off across a 23/25-hour day. It now delegates to `src/lib/hubTz.js`, the single hardened source of truth; ordinary-day output is byte-identical, pinned by value-asserting DST tests that replaced three tautological `typeof === 'number'` checks.
- **IROPS scoring: two inflation paths closed.** A confirmed real departure a calendar day off no longer mints an impossible ~24h "delay" atop the worstDelays list (16h hub-day ceiling — genuine multi-hour weather holds survive, wrong-day artifacts don't), and a diverted flight that also departed late no longer scores 4 disruption points (diversion ×2 *plus* delay ×2 — more than a confirmed cancellation). (`api/irops.ts`)
- **Two empty-board cache-poisoning paths in the schedule handler.** In `SCHEDULE_SOURCE_PRIORITY=official` mode a transient empty official board (never legitimate for a United hub same-day) was cached and CDN-pinned for 6h; it is now flagged partial so the existing empty-board guards and live-feed rescue apply. And the legacy single-page path cached FR24's `{_rateLimited:true}` sentinel as a valid zero-row page; it now 502s like the aggregation path. (`api/schedule.ts`)
- **The aircraft-family filter dropped United's newest fleets on FR24-sourced boards.** The classifier only matched IATA-style codes, but the FR24 normalizers emit ICAO type codes with empty model text — `B38M`/`B39M` (737 MAX), `A20N`/`A21N` (A320neo family), `E75L` — so the 737 filter silently hid every MAX and the A320 filter every neo. (`src/lib/schedule-filters.js`)
- **Hub health scored the wrong leg.** `updateHubHealth` fell back across legs (`real.departure || real.arrival`), so arrivals boards measured origin-departure punctuality and a departures row missing its real departure scored flight-duration as delay — the same wrong-timestamp class as v1.7.7, latent whenever `/api/irops` is down. Now direction-aware, mirroring `board-stats.js` F021. (`src/dashboard/main.js`)
- **Escaping: one client, one escaper.** The dashboard ran a private `escapeHtml` that diverged from the tested F051 module (non-strings rendered blank); the client now imports `src/lib/escape.js`, and the FAA/METAR explainer strings — the one innerHTML sink that interpolated provider text unescaped — are escaped at the sink. (`src/dashboard/main.js`)
- **Service worker: fixes to peripheral widgets reached returning users one navigation late.** Only `dashboard.js`/`style.css` were network-first; every first-party `/js/*` script (support-meter, news-banner, hub-live-data, sw-register…) now gets the same treatment. (`public/sw.js`)
- **Watch-alerts cron hardening.** Postgres `42P01` (table not yet migrated) now degrades to the graceful-unconfigured 200 instead of a 5-minute 500 storm — the exact deploy-ordering footgun this repo has hit before; the serial resolve loop is bounded by a 100s wall-clock deadline so the run is never force-killed mid-persist (which re-notified next run); Supabase write failures are counted and logged instead of silently swallowed; dead `depMs` prioritization code deleted. (`api/cron/watch-alerts.ts`)
- **Waitlist rate limit was 60× looser than its stated intent** — the "5 per hour" comment sat on a 60-second window (≈300/hr of attacker-directed welcome email). `createRateLimiter` gained an explicit window parameter (default unchanged); the waitlist now enforces a real 5/hr. (`api/waitlist.ts`, `api/_rate-limit.ts`)
- **Smaller correctness fixes:** delay-explain cache keys now slice at the same lengths as the prompt (two contexts sharing a truncated prefix could serve one flight's AI explanation to another); the METAR last-known-good map is size-capped against valid-ICAO enumeration; a thin-but-complete board can no longer clobber a richer stored complete snapshot (>50% shrink is a truncated 200, not a schedule change), and expired snapshot rows are GC'd by the warm cron (the table previously grew without bound); `delay-risk`'s local-hour parse normalizes the ICU `hour=24` quirk; the fleet-table comparator returns 0 on ties (was scrambling tied rows every re-sort); the weather tab's 5-minute refresh pauses while the tab is hidden; the My Flights countdown interval is cleared on tab switch.

### Added
- **Six pure decision engines extracted from `main.js` into tested `src/lib/` modules** — flight-status resolution (`flight-status-resolve.js`), METAR category + ops severity (`metar-category.js`), the client IROPS score/label engine (`irops-score.js`, killing thresholds duplicated verbatim in two functions), fleet matching incl. the icao24 fallback (`fleet-match.js`), the schedule board filter predicate (`schedule-board-filters.js`), and equipment-swap classification (`swap-impact.js`). Behavior-preserving; ~350 lines of logic left the DOM shell and gained 49 tests. The fleet table now runs the *tested* lib sort/filter instead of untested inline copies.
- **The alerts pipeline is no longer test-free.** `api/cron/watch-alerts.ts` (auth, unconfigured/42P01 degradation, caps, dead-sub pruning, failure bookkeeping, deadline) and `api/_web-push.ts` (410/404-gone handling, VAPID memoization, mailto prefixing) each gained a full suite — the feature's server side previously had zero coverage.
- **FAA/NAS parsers now run against captured real payloads.** The four committed fixtures (airport-events ×2, enroute-events, operations-plan) were referenced by zero tests while the closure/arrival-delay/deicing/runway-config branches — the biggest FAA risk signals — went unexercised; all four are now wired into parse-level tests, so an upstream field rename fails CI instead of silently zeroing the signal.
- **Test hardening across the suite** (+180 net): AeroDataBox partial-board and estimated-time derivation; schedule request guards (405/403/timestamp-range spend guard), diverted detection, single-page mode, live-feed row validation; delay-risk magnitude bands, turnaround engine, destination-side scoring, and airport closure; rate-limiter window reset under fake timers; service-worker push/notificationclick/activate-reap/routing behavior; `time-format` timezone-labeling contract; CSP now pins `img-src`/`connect-src` tile+vitals hosts (a dropped basemap host would blank the map with green tests); the Leaflet guard covers `.leaflet-interactive` (the exact v1.7.1 incident vector); fleet data consistency (count hardcodes can no longer desync silently); Supabase snapshot persistence asserted on the sync-starlink success path.

### Docs
- PR #220 (the 199-file v2.0 program) finally has a retroactive CHANGELOG section; README documents all 5 crons and the actual api.market gateway; HANDOFF.md no longer describes the merged branch as open; two completed TODOs deleted.

## [1.7.8] - 2026-07-09

### Fixed
- **The equipment-swap banner never fired, the Aircraft column was all `—`, and the type filter matched nothing — because the aircraft code was hardcoded empty.** `api/_schedule-aerodatabox.ts` built every schedule row with `model.code: ''`. AeroDataBox only ships a free-text model name and *never* a code — 0 of 647 live rows carried one, 610 carried text like `Airbus A321 NEO`, `Boeing 737 MAX 9`, `Boeing 787-9`. The dashboard keys three features off `aircraft.model.code`: the `⚠️ N equipment swaps detected` detector (`detectEquipmentSwaps` gates on `if (fnum && acCode)`, so its baseline map stayed empty and no swap could ever be recorded), the Schedule table's Aircraft column (rendered `—` on every row), and the aircraft-type filter (could never match). The adapter now derives an ICAO-style designator from the model text via a new pure, exported `modelTextToIcaoCode()`, in the same vocabulary the client's `ICAO_TO_FLEET_TYPE` map already speaks (A319/A320/A21N, B737/B738/B739, B38M/B39M, B752/B753, B763/B764, B772/B77E/B77W, B788/B789/B78X) plus the United Express regionals the boards carry (E170/E175, CRJ2/CRJ7/CRJ9).
- **Honest by design: ambiguous text maps to nothing, never a guess.** A bare `Boeing 737` with no `-700`/`-800`/`-900`/`MAX` suffix is ambiguous across four codes, so it returns `''` — likewise bare `Boeing 787`, `Boeing 777`, `Airbus A321` (ceo vs neo), `Bombardier CRJ`, and any unrecognised string. An empty code is honest: the swap detector skips the row and the column shows `—`. A *guessed* variant would be worse than the dead banner it revives — two polls that resolved the same physical jet to different guessed codes would mint a **false** swap alert. AeroDataBox's free text also can't distinguish a 777-200 from a 777-200ER unless it spells out `ER`, so plain `Boeing 777-200` collapses to the generic `B772` (consistent, so it can't fabricate a swap; it only loses the ER split for fleet-stats display).
- User-visible effect: the equipment-swap banner can now actually fire when a flight's aircraft type changes between polls, the Aircraft column shows real type codes (with the full model name beneath), and the aircraft-type filter works. Rows the provider left genuinely ambiguous still read `—`, as they should. `time.*` and `_source.timeSource` (the v1.7.7 gate-vs-runway fix) are untouched.

## [1.7.7] - 2026-07-09

### Fixed
- **The Blue Board was measuring taxi time, not delay.** `time.real.departure` was AeroDataBox's `runwayTime` — the actual *runway* time, wheels-up on departure and wheels-down on arrival — compared against `scheduledTime`, which is a scheduled **gate** time. Every reported delay silently carried taxi-out, and every arrival was timestamped before the aircraft reached the gate. Over 10,518 operated departures the median "delay" was **+24 min** with only **3.7%** at or before schedule, while the same days' arrivals skewed **−18 min** with **73.9%** at or before schedule. Departures late by a taxi, arrivals early by a taxi: operations cannot produce that asymmetry. Now `revisedTime` (the gate time) is preferred, falling back to `runwayTime` only when the provider omits it.
- Verified before changing anything. v1.7.6 shipped instrumentation only, and one hour of production traffic (521 operated legs, live EWR + SFO boards) settled it: `revisedTime` coverage is **100%** (the vendor's "if any" concern was unfounded), and the gate time is **never after** the runway time — 0 of 255 departures — so this swap can only shrink a reported delay, never grow one.
- Measured effect on that sample: departures at or before schedule **2.4% → 26.3%**; `delayed30` **85 → 53** (−38%); `delayed60` 20 → 18. Arrivals now land at the gate rather than on the runway.
- **Honest limit, and a correction to our own spec.** For **64% of departures the provider sets `revisedTime == runwayTime`**, so the fix corrects only the other 36% — where the median gap is 26 min (p90 39 min), which is exactly taxi. The gate-based median departure delay is **+15 min, not ~0**: EWR and SFO at midday are genuinely late. The earlier spec claimed the delay layer was essentially all taxi. It is not, and the instrumentation is what caught the overstatement. `_source.timeSource.gateDistinctDep` / `gateDistinctArr` now mark the rows where `time.real.*` is honestly gate-based, so consumers can tell the difference instead of assuming.
- Downstream, this lowers the IROPS `score`, `delayed30`/`delayed60` and `worstDelays`, and raises hub OTP. The `SIGNIFICANT DISRUPTION` banner (`score >= 15`) is **not** fixed by this alone — that is Phase 2, and it needs a week of gate-based data before thresholds are re-derived. Do not hand-pick new cutoffs.

## [1.7.6] - 2026-07-09

### Added
- **Instrumentation for the taxi-vs-delay bug** (`docs/specs/irops-delay-measurement.md`). The board reports AeroDataBox's `runwayTime` (wheels-up) as the actual departure and compares it against `scheduledTime`, which is a scheduled *gate* time — so every delay the site reports silently includes taxi-out. Across 10,518 operated departures the median "delay" is **+24 min** with only **3.7%** at or before schedule, while the same days' arrivals skew **−18 min** with **73.9%** at or before schedule. That asymmetry is taxi-out and taxi-in, not operations.
- The obvious fix — prefer `revisedTime` (gate) — is **not safe blind.** The provider sends `revisedTime` only "if any", so a naive swap could leave on-time flights taxi-inflated while delayed ones became gate-based: a mixed distribution worse than a uniformly wrong one. `schedule_snapshots` upserts by `cache_key` and keeps no intermediate states, so coverage cannot be recovered retroactively, and the one raw provider call that would settle it needs a credential this session declined to materialize.
- Therefore: `_source.timeSource` now records which raw fields the provider actually sent (`hasGateDep`, `hasRunwayDep`, `hasGateArr`, `hasRunwayArr`), and `_source.gate` carries the gate timestamp for an already-operated leg. **No behaviour change** — `time.real.departure` is still `runwayTime || revisedTime`, pinned by a test. One hour of production traffic makes the coverage measurable, after which the fix is a one-line preference swap with evidence behind it.

## [1.7.5] - 2026-07-09

### Fixed
- **Production had not deployed for 11 hours.** The TypeScript 6 → 7 upgrade (#222) silently broke every production build. `main` kept merging; nothing shipped. The last deploy to reach production was v1.7.3, which means v1.7.4's Schedule fixes never went live.
  ```
  Using TypeScript 7.0.2 (local user-provided)
  Error: Cannot read properties of undefined (reading 'readFile')
  ```
  TypeScript 7 is the native port. Its package ships the CLI but drops the legacy programmatic compiler API — `ts.sys`, `ts.createProgram` and friends are simply gone. `@vercel/node` compiles the `api/*.ts` functions and reads `tsconfig` through `ts.sys.readFile`, so it throws before building a single function. Every published `@vercel/node`, checked through the current 5.8.22, still calls it: there is no TS7-compatible version today. Reverted to `typescript@^6.0.3`.
- **Nothing in CI could have caught it, which is the more interesting problem.** `bun run test`, `tsc --noEmit` and `bun run build` were all green under TS7 — the `tsc` CLI works fine, only the programmatic surface is missing — and the PR's Vercel check reported "pass" because its preview build was skipped by the Ignored Build Step. A failed *production* deploy is not wired to any GitHub check. Added `tests/vercel-build-compat.test.js`, which asserts the installed TypeScript still exposes the API `@vercel/node` compiles with, and that `package.json` pins a major that ships it. Confirmed it fails under 7.0.2 and passes under 6.0.3.

### Note
Restoring TS7 requires `@vercel/node` to support it. When that lands, bump `typescript` and delete `tests/vercel-build-compat.test.js` in the same PR.

## [1.7.4] - 2026-07-09

### Fixed
- **The Schedule tab was empty and useless overnight.** Opened at 00:23 hub-local, it defaulted to "Today" — a board of 644 flights that had not happened yet: `0 OPERATED`, `0 ON TIME`, `0 LATE`, `0 CANCELED`, `644 UPCOMING`, and every row reading `Expected · RISK: LOW`. The completed day, with all of its real data, sat one click away under "Yesterday". `api/irops.ts` has applied the right rule server-side all along — *"Before 6 AM local: no flights have departed yet, show yesterday's data"* — but the client never did. The Schedule board now opens on the completed day before the hub's 6 AM rollover, via a new shared `defaultSchedDayOffset()` in `src/lib/hubTz.js` so client and server can't drift apart again. Today and Tomorrow remain one click away.
- **`ORD → ?` in the route column.** 7 of 644 rows on a real ORD board carry a destination city but no IATA code, and the renderer printed a bare `?` while stranding the city in the subtitle. The city is now promoted into the route line when the code is missing (`ORD → Los Angeles`), with no duplicated subtitle.
- **One flight in 644 read `Unknown` while the rest read `Expected`.** Both had the same normalized `generic.status.text: "scheduled"`, no estimated time, no real time, and were hours in the future. `classifyBase()` surfaced AeroDataBox's free-text `status.text` verbatim — its `|| 'Scheduled'` fallback never fired because `"Unknown"` is truthy. A meaningless provider word now falls back to `Scheduled`; a meaningful one (`Expected`) is still shown. The status `key` is untouched, so time-based reclassification to `Departed` still works.
- Also restamps the Yesterday/Today/Tomorrow date labels after the home hub resolves. They were previously rendered before `schedCurrentHub` was known and fell back to the wrong timezone.

### Note
`tests/schedule.test.js > honors officialFallback=0 when scraping fails` failed twice while this branch was being built (both runs ≈00:45 America/Chicago) and passes on this branch and on `main` at other hours. It is **not** caused by this change: the same commit is green now, and clean `main` shows the identical behaviour. That suite pins `Date` (`vi.setSystemTime`) but leaves real timers real, and `api/_rate-limit.ts:9` captures `Date.now()` at import — before the fake clock installs. Worth chasing separately; flagged rather than papered over.

## [1.7.3] - 2026-07-08

### Fixed
- **The live map's zoom-out button was unclickable on desktop.** The v2.0 program moved `#legal-details` (the About/Donate "ⓘ" control) from an in-flow nav child to `position:fixed; bottom:24px; right:16px; z-index:760`. Leaflet mounts the map's zoom control at `bottomright`, where it occupies roughly the first 42px in from the right edge — so the panel sat directly on top of the `−` button. `document.elementFromPoint()` at the button's centre returned `#legal-btn`: clicking zoom-out opened the About popover. Moved the control (and its popover, to keep them aligned) to `right:56px`. Same failure family as the v1.7.1 marker bug — a positioning change from the v2.0 program quietly eating a map control.
- **Mobile bottom nav lit up two tabs at once.** The v2.0 program promoted My Flights to primary mobile nav but left `tab-myflight` in the hardcoded `overflowTabs` list, so tapping it activated both "My Flights" and "More" — while Fleet and Starlink, which had moved *into* the More menu, activated nothing. `overflowTabs` is now derived from `#mobile-more-menu`'s own contents, which is the definition of "reachable only via More" and cannot desync from the markup again.
- **`/api/support-stats` was an unauthenticated amplifier onto FR24's metered usage API.** It is public, had no rate limiter (19 sibling handlers have one), and the CDN cache is keyed by the full URL — so `?z=<random>` was an origin MISS every time, and every MISS fired a fresh *authenticated* upstream call. Added a 5-minute memo (the real guard: one upstream call per TTL per warm instance, regardless of request volume) plus `createRateLimiter('support-stats', 60)`. The `429` is sent with `Cache-Control: no-store` so it can never enter the shared CDN cache.
- **The support meter flapped between "configured" and "not configured" on identical requests.** A failed FR24 fetch returned `{configured:false}` — the same shape the endpoint uses to mean "no token set" — so a flaky upstream made the meter silently vanish rather than admit a bad fetch. A last-known-good reading is now served for up to 30 minutes when the upstream is failing.
- `api/support-stats.ts` `maxDuration` 10s → 15s. Its only upstream (`fetchFr24UsageRaw`) aborts at exactly 10000ms, so the function was killed before its own `catch` could return the documented graceful fallback.
- Regression guards: `tests/leaflet-required-styles.test.js` now also fails CI if a fixed bottom-right overlay intrudes on the 52px reserved for Leaflet's zoom control; `tests/support-stats.test.js` adds memo, stale-serve and rate-limit cases. Each new test was confirmed to fail against the old code and pass against the new.

### Note
No unit test covers the mobile-nav fix — this repo has no DOM test environment (`jsdom`/`happy-dom` are not devDependencies), which is also why the v2.0 program's "axe: 0 violations" claim was never a CI gate. Verified instead by driving the built bundle in a real browser. Adding a DOM test environment is the natural follow-up.

## [1.7.2] - 2026-07-08

### Fixed
- **IROPS index was manufacturing a network meltdown out of stale board rows.** The `overdueDelayMinutes()` rule added by the v2.0 program (F073) charged `now - scheduledDeparture` minutes to any row that lacked a terminal status — uncapped, and with no way to tell a flight held at the gate from a flight that departed hours ago whose status never updated. Because the board carries a full local day, a 07:00 departure was still accruing "hold" minutes at 23:00. Measured on production: 548 rows scored overdue >30m (122 of them beyond six hours), worst 1,028 minutes — a 17.1-hour hold on a 90-minute regional hop — driving the index to 74.4 against a SIGNIFICANT threshold of 15 and putting impossible phantom holds in the user-visible "worst delays" list.
- Two guards, in order of trust: a flight cannot still be awaiting departure once the clock has passed its **scheduled arrival** (decisive, removes 61% of the phantoms with no policy judgment); and an absolute `OVERDUE_MAX_MIN = 240` cap for the ~25 production rows that carry no scheduled arrival, chosen above the FAA's 3-hour tarmac limit, past which a hold is cancelled rather than held. Beyond that we cannot distinguish a hold from a stale row, so we under-report rather than fabricate — the same honest-degradation rule the boards and freshness chip already follow.
- The F073 ground-stop signal the rule exists for is preserved: a genuine hold still short of its scheduled arrival still counts toward `delayed30`/`delayed60` and still surfaces in `worstDelays`.
- On live production data this moves `delayed30` 1184 → 906, `delayed60` 638 → 378, the worst reported hold 944min → 415min (and that 415 is a real, timestamp-backed delay, not an inferred one). The index reads 74.4 → 55.5. It remains above the SIGNIFICANT threshold: there is a real delay backlog underneath, and this change removes only the fabricated part of it. Scoring calibration is a separate, pre-existing question.
- Regression guard: five new `F073b` cases in `tests/irops.test.js`, including a 15-hour stale row, an unknown-arrival row past the cap, and an assertion that `worstDelays` never reports a hold beyond the cap.

## [1.7.1] - 2026-07-08

### Fixed
- **Live map: every aircraft was drawn in the wrong place.** The marker hit-slop rule added in the v2.0 program set `position:relative` on `.leaflet-marker-icon`, overriding the `position:absolute` that leaflet.css declares under "required styles". Marker icons are `display:block`, so relative positioning returned all 700+ planes to normal flow inside the marker pane: each one stacked below the previous before Leaflet applied its `translate3d()`, sinking marker N by exactly 5N pixels. On a 1280x800 viewport only ~70 of 766 markers landed on screen; the rest smeared south across South America and off the map. Hub markers were unaffected because they are `L.circleMarker` (SVG in the overlay pane), which is what made the outage look partial rather than total.
- The 10px→20px touch target that rule was added for is unchanged: the `::after` hit-slop still resolves against the icon, because an absolutely positioned element is already a containing block for its abspos descendants. `position:relative` was never needed.
- Regression guard: `tests/leaflet-required-styles.test.js` fails CI on any rule that sets `position` on the elements leaflet.css positions itself.

## [Unversioned] — v2.0 Review & Remediation Program (PR #220) - 2026-07-08

The single largest change to the deployed product shipped through PR #220 **without a version bump or a CHANGELOG entry at the time** — the log jumped straight from 1.7.0 to 1.7.1, and every entry since has referenced "the v2.0 program" (and its F0-numbered findings) as if it were recorded here. This section documents it retroactively. It came out of a seven-persona review + five-domain code audit that produced 93 adversarially-verified findings (F001–F093); the full commit map, finding IDs, and owner actions live in `docs/HANDOFF.md` and `docs/reviews/2026-07-08-persona-review.md`.

### Added
- **`/newark` Operations Center** — a live EWR status page: current operational state, the FAA slot-cap timeline through Oct 30 2027, FAQ structured data, and sitemap/llms entries. (P3-EWR)
- **Background flight-watch push alerts** — subscribe to a flight and receive a Web Push when its status meaningfully changes. Adds `sql/014_watch_subscriptions.sql`, `/api/push-subscribe`, the `*/5` `api/cron/watch-alerts.ts` diff cron (free data tiers only), the `sw.js` push handler, and the ported meaningful-change rules in `api/_watch-diff.ts`; degrades gracefully when VAPID is unconfigured. (P3-PUSH)
- **Public `/api/support-stats` cost meter** — a sanitized FR24 usage readout (counts plus 5%-rounded percentages only) surfaced in the About popover. (P3-METER)
- **Jargon tooltips and provenance chips** — plain-English tooltips on aviation jargon, universal timezone labels via `src/lib/time-format.js`, data-age/provenance chips, and a landed-payoff donation moment. (P2-A)
- **Mobile My Flights primary nav** — My Flights promoted into the primary mobile nav, sticky mobile headers, safe-area insets, maskable PWA icons, and 12 per-page OG images (`public/og/`, `scripts/generate-og.py`). (P2-B)
- **Schedule-aware, space-tolerant search** plus keyboard/ARIA reachability across sort headers, registration links, risk badges, search results, and hub rows, and an onboarding focus trap/Escape. (WP7)

### Changed
- **`src/data/facts.js` single source of truth + site-wide truth sweep** — 8 hubs + the NRT gateway (including JSON-LD), Starlink counts (428/425+), the TLV suspension, and an honest TSA gate reconciled across the site and README. (WP2)
- **Accessibility pass** — heading order, landmarks, `--ua-dim → #7C8DA6` (measured ≥4.8:1), blue-as-text eliminated, focus ring, drawer Escape, and an IROPS-change live region — axe: 0 violations; `DESIGN.md` updated. (P2-C)

### Fixed
- **WP1–WP8 data-trust fixes.** Arrivals-OTP direction, AI riskScore coercion, fleet SEATS render, V.HIGH filter, squawk parsing, and the explain-cache key (WP1); the FR24 official-API age gate, a shared 402 quota block across all callers, board `generatedAt`/`dataAge` freshness stamps, METAR backfill TTL, and function `maxDuration`s (WP8); the IROPS single-writer + held-flight (overdue) scoring and FAA-program-blended hub chips (WP3); real `registration` threaded through every flight-times tier — reviving Where's-My-Plane, journey, and inbound-risk — plus `src/lib/connection-risk.js` (never SAFE on cancelled/NaN) (WP6); and the landscape onboarding lockout, `#legalpop` containing-block, stat-strip overlap, and tooltip clipping (WP4).

## [1.7.0] - 2026-07-07

### Added
- Fleet type pages: a **Specifications** section on all 19 aircraft pages (manufacturer, model, body type, engines, range, cruise speed, wingspan, length), rendered from each type's `aircraftSchema` — the data existed but was never shown to users or search engines
- Fleet type pages: those specs are now emitted as structured data (`additionalProperty` on the aircraft guide schema), plus a "Specs" jump-nav link on every page
- Fleet index (`/fleet`): a "What's New in United's Fleet — 2026" section (Polaris Studio, A321XLR entry into service, Starlink milestones, Signature Interior progress, United's centennial)
- 787-9 page: a Polaris Studio / "Elevated" section — the new 8-suite premium product (787-9-exclusive), with the 222-seat Elevated layout shown alongside the standard 257-seat config
- A321neo page: an A321XLR section + FAQ (entered service June 2026; United's first single-aisle with lie-flat Polaris + Premium Plus; the Boeing 757-200 replacement)

### Changed
- Fleet: full July-2026 fact-check refresh across all 19 aircraft-type pages, the fleet index, and the homepage, verified against current sources (AeroLOPA seat maps, United newsroom, aviation press)
  - Starlink story added per type and refreshed site-wide: regional E175 led (May 2025), first mainline 737-800 (Oct 2025), first widebody 777 transatlantic (Jun 2026), free for MileagePlus; counts updated 258 → 425+/430 on the homepage and fleet index (stat card, Dataset schema, FAQs)
  - United Next "Signature Interior" (seatback 4K screens, Bluetooth, larger bins) added to the 737 and A320-family pages, with factory-fit vs retrofit noted per type
  - 757-200/-300 reframed as phasing out across 2026–2028, with the A321XLR replacing the transatlantic 757-200
  - 767-300ER/-400ER: retirement-by-~2030 framing (787-9 replacement); 767-300ER two-config detail (167-seat high-Polaris / 203-seat standard); 767-400ER Polaris corrected to 1-1-1 staggered
  - 777-200: draw-down / stored status (post-2021 PW4000 issue; N777UA retired Dec 2025); 777-300ER reinforced as the flagship/largest; first-widebody-Starlink hook on the ER pages
  - Fleet index FAQs refreshed (the newest-aircraft answer now leads with the A321XLR); United Express regional context added; hub framing corrected to "8 hubs + Tokyo-Narita gateway"
- Homepage: FAQ + fleet-tab Starlink copy updated (258 → 425+, free for MileagePlus, ~1,000 aircraft targeted by year-end)
- llms.txt / llms-full.txt: Polaris Studio + A321XLR freshness added

### Fixed
- Engine specs corrected to United's actual fits (now surfaced in the visible Specifications section):
  - 787-8 / 787-9: removed "or Rolls-Royce Trent 1000" — United's 787s are all GEnx-1B
  - A319 / A320: narrowed to IAE V2500-A5 (United's selected engine)
  - 777-200 (non-ER): corrected to Pratt & Whitney PW4077 only (removed GE90-77B; Continental never operated non-ER 777s)
  - 777-200ER: corrected to the mixed PW4090 / GE90-94B fleet (was GE90-94B only)
- 767-300ER seat range corrected (167–214 → 167–203; 214 was an obsolete pre-Premium-Plus figure)
- Fleet type pages: added `og:image:width/height` meta (parity with hub pages)
- Removed a phantom "MAX 10" from llms-full.txt (United does not operate the MAX 10) and added the missing 777-200 to the type list

## [1.6.1] - 2026-07-06

### Changed
- Hub pages: full July-2026 content refresh across all 9 hubs, fact-checked against current sources
  - NRT rewritten — Haneda (HND) is United's primary Tokyo gateway; NRT reframed as the Asia-Pacific connecting point (787 SFO + new ORD route from Oct 24, plus the Narita-based 737 MAX 8 network); removed the stale Haneda route list and "15–20 daily flights" claim
  - EWR: new "Newark ATC Crisis & FAA Flight Caps" section (72 ops/hr caps extended through Oct 30, 2027; United's schedule cuts); departures caveated to ~350–400 under caps; Polaris location tightened (C102–C120)
  - ORD: Polaris Lounge corrected to Concourse C near C18 (was a nonexistent "B6"); O'Hare 21 timeline updated (Satellite Concourse 1 ~2028, Global Terminal ~2032, full program ~2034, T2 demolition starts 2026); FAA summer-cap note; departures framed as "up to ~750 at summer peak"
  - DEN: four United Clubs (~100k sq ft, was "two"); B-West/B-East expansion dates corrected (2020/2022, not Oct 2024); Great Hall final phase (end 2027); 180+ destinations
  - IAH: ~480 daily departures (was ~400); terminal model reconciled (B = Express, C = mainline domestic, E = international + Polaris); MLIT recast as complete; added Terminal B Transformation (22-gate North Concourse + world's largest United Club, late 2026)
  - IAD: Concourse E updated from "planned" to opening fall 2026 with new ~40k sq ft United Club
  - LAX: Polaris location corrected (between gates 73–75A, not 71A); APM target updated (Oct 2026); consistent "smallest mainland hub / Pacific gateway" framing
  - GUM: Island Hopper stops corrected (exactly 5 intermediate; Palau/Yap are separate routes); added the 2026 737 MAX 8 + Starlink fleet-renewal story
  - Starlink copy on every hub rewritten around the real rollout: E175 regional jets led (May 2025), first mainline 737-800 (Oct 2025), first widebody 777 transatlantic (Jun 2026), 425+ equipped as of mid-2026, free for MileagePlus members
- Hubs index + llms.txt/llms-full.txt: departure counts, FAA-cap note, NRT reframing, and Starlink counts (258+ → 425+) aligned with the refreshed pages
- Starlink static seed (`public/data/starlink.json`) refreshed from the live snapshot (258 → 428 aircraft)

### Fixed
- Hub page SEO: added `og:image:width/height` meta; removed a dead Place/Airport schema-comment stub in HubLayout

## [1.6.0] - 2026-07-04

### Added
- Schedule: server-side registration ledger — every user now sees tails harvested from live flight tracking (Supabase `reg_sightings`, written from the live-feed function + hourly cron backstop, merged into every board response; provider values never overwritten)
- Schedule: LIVE status overlay — a row still marked "Scheduled" whose aircraft was seen airborne in the last 15 minutes now shows "Departed · LIVE" (departures) or "En Route · LIVE" (arrivals); upgrade-only, never touches canceled/landed/diverted rows, and stat counts stay reconciled with visible rows

## [1.5.27] - 2026-07-04

### Added
- Schedule: blank registrations backfill from live flight tracking (seen-today ledger; provider values never overwritten)

### Fixed
- Schedule: stale-board banner now says "showing the latest data we have" instead of "live updates paused"
- Live Ops: Starlink aircraft render violet (#A78BFA) — glow halo removed
- Delays: IROPS chip shows plain-language severity (Normal/Minor/Significant) instead of a 0–100 score; radar map opens framed to CONUS

## [1.5.26] - 2026-07-03

### Fixed
- **Flight time lookups work again** (`/api/flight-times`): FlightAware's bot-wall returns a parseable-but-empty response, which was treated as "no active flight" for every flight — silently breaking My Flights card statuses ("LOADING..." forever, "() → ()" routes) and the Check-a-Connection tool. An empty parse now falls back to the FR24 Official API (only when the official-API kill switch is on) and then to the schedule snapshot layer, so times survive even with FlightAware blocked and FR24 credits exhausted. Failures now say why.
- **Parked aircraft are no longer shown as "Departed" during delay programs.** The one-hour time-inference grace was systematically wrong under a ground-delay program (162 false "Departed" rows at ORD during the Jul 3 GDP; spot-checked aircraft were physically parked 3-4 hours). Boards now carry the hub's live FAA disruption magnitude, the inference grace stretches with it, and every time-inferred row is labeled "Departed*" with an explanation instead of masquerading as confirmed.
- **"CanceledUncertain" is no longer a hard cancellation** (UA4809 was shown Canceled and flew on time — and the status rendered as the literal string "Canceleduncertain"). It is now its own soft "Likely Canceled" state, amber not red, grouped under the Canceled filter, overridden the moment real times arrive.
- **One takeoff, one row, one OTP entry.** Schedule revisions produced duplicate rows for the same physical departure (counted both On Time and 2h48m Late), operating-carrier clones duplicated United Express flights ("GoJet to London Heathrow"), and foreign airlines leaked onto United boards (a Spirit flight on EWR). Boards now collapse revision and operator-code duplicates and drop foreign rows, with the collapse counts exposed in `meta.dedupe`.
- **The stat strip no longer hides a third of the board.** Canceled flights (70 at ORD on Jul 3) were computed and thrown away; the cards did not sum to the total. There is now a CANCELED card, a presumed-departed chip, and an explicit "uncategorized" remainder — the cards reconcile with the total by construction, with a unit-tested invariant.
- **The header ticker can no longer say "All systems normal" beside a red IROPS wall.** Ticker state now derives from the same hub-health/FAA/IROPS inputs as the Delays tab (ground stop > low OTP > GDP precedence), and the bare IROPS number is labeled ("IROPS 56.7/100") with an explainer.
- **The DELAY column now contains the delay.** Departed/landed rows show the real delta (tabular figures, `+2h20m` formatting) instead of hiding it as fine print in the TIME cell, and AI predictions are labeled as predictions ("RISK: HIGH") instead of reading as facts. Column renamed "Delay / Risk".
- **Today boards anchor at NOW.** A sticky "── NOW · 9:12 PM CDT ──" divider separates flown from upcoming, the board auto-scrolls there on load, yesterday's delayed-overnight rows carry a date chip ("Jul 2") instead of being indistinguishable from tonight's same-numbered flights, and a "Jump to now" pill returns you there.
- **"Unknown" is no longer a passenger-facing status.** Rows the stale pipeline could not refresh (168 in one evening) render as "Scheduled · as of 7:12 PM CDT" instead of "Unknown"; the stale banner states an absolute as-of time and consequence instead of a vague age.
- **OTP has a single writer.** The header hub percentages flapped (DEN 68→100→68) because a client-side recomputation with a 5-flight floor overwrote the server value on every refresh; the server IROPS value is now authoritative, and the client only fills gaps with a 25-flight minimum.
- **Risk badges agree with themselves.** The same flight showed V.HIGH on the Schedule board and LOW on its My Flights card (missing inputs defaulted to LOW); cards now reuse the board's computed score, or say "RISK N/A" — never a fabricated LOW.
- The dead "Delayed" status filter works: the provider's Delayed status now maps to the delayed key instead of disappearing into "Estimated".
- Aircraft registrations are validated (a model string like "B737M9" served in the registration field now renders as "—" instead of passing through).
- Starlink departures board times are hub-local with a timezone label, matching the Schedule tab (they were unlabeled viewer-local — the same flight showed two different wall clocks on one page).
- Schedule search is findable and consistent: a "Find in board" input on the toolbar filters rows live (the only board filter used to hide inside the collapsed Filter drawer), the header search placeholder no longer switches to aircraft-lookup wording on the Schedule tab, and a failed lookup shows inline feedback instead of a blocking modal.
- Watch notifications no longer fire on transitions into "Unknown" ("UA675: Unknown (was: Departed)" was pure noise); only meaningful status changes notify.
- The Check-a-Connection inputs submit on Enter.
- The GATE column is honestly labeled TERMINAL, both OTP tooltips state the same definition ("% of operated departures within 30 min of schedule"), "(412 opr)" reads "(412 operated)", and the mobile first viewport now shows the data-attribution and not-affiliated disclaimer via the ticker rotation.

### Added
- **IROPS-aware cache warming**: when a hub has an active FAA program, its today board jumps the warm-cron queue every run (displacing lower-priority slots, never growing the cron's budget) — attacking the root cause of stale boards during disruptions.

## [1.5.25] - 2026-07-03

### Fixed
- Cold-loading the dashboard can no longer strand it on "NO DATA": the FR24 live feed occasionally 200s with a meta-only body (zero aircraft), which the API cached and the client treated as a valid empty feed — wiping the map and hub boards for over a minute with a "Retrying automatically" banner that never retried. The API now rejects empty feed bodies as a 503 (`no-store`, never cached), and the client treats a zero-flight payload exactly like a failed fetch: it keeps the previously rendered data and retries fast (5s → 10s → 20s → 30s cap), so "Retrying automatically" is now true.
- The NO-DATA message no longer renders clipped behind the fixed header. It was absolutely positioned inside a zero-height container, pinning the one message that explains an empty dashboard to the top edge where the header covered it; it now centers in the viewport below the header at all widths.
- The floating news banner and tip strip no longer cover or intercept board controls (the Schedule "Tomorrow" date pill was unclickable until the banner was dismissed, and Starlink table rows scrolled underneath them). Non-map tabs now reserve a layout band for visible capsules instead of letting them overlap content.
- The header LIVE/STALE freshness chip no longer flaps on every poll. It mirrored the CDN's stale-while-revalidate cache header, flagging 12-second-old data as STALE; it is now keyed to actual payload age (LIVE under 3 minutes since the last good feed). The mobile mixed-signal bug (yellow dot next to "LIVE") is fixed the same way — the failure tint is reset on recovery so dot and label always agree.
- `SCHEDULE_OFFICIAL_FALLBACK_ENABLED=false` now actually disables every FR24 Official API caller. The flag was read only by the targeted same-day rescue, so the general scraping-outage fallback — plus `/api/fr24-flight` and `/api/aircraft-history` — kept calling the paid API (and logging 402s roughly every half hour while credits were exhausted). All official-API paths now gate on one shared helper (`api/_official-fr24.ts`); the two user-facing endpoints return an honest 503 instead of silently failing upstream.
- Restored the `[1.5.17]` changelog entry (including its Security section), which was silently dropped by a June merge-conflict resolution.

### Security
- All cron/webhook endpoints (`sync-starlink`, `refresh-metar`, `refresh-tsa`, `news-notify`) now authenticate through the shared timing-safe, fail-closed helper. Three of them compared the raw header against `Bearer ${CRON_SECRET}` directly — a pattern that authenticates anyone sending `Bearer undefined` if the secret were ever unset (latent only; the secret is set in prod).
- `sql/012` documents the true access contract on `cep_review_comments`: the anon INSERT path is INTENTIONAL and load-bearing — it serves the external krpd design-review site (krpd-cep-site.vercel.app), which submits comments via this database's public anon key. The audit briefly revoked it as a spam vector (finding zero consumers in this repo), which broke krpd comment submission; it was restored the same hour, owner-approved, and the accepted risk plus the check-external-consumers-first lesson are now recorded in the migration itself. Anon UPDATE stays revoked (sql/011); public SELECT stays intentional.
- Upgraded `astro` 6.4.2 → 6.4.8, clearing a high-severity SSRF advisory (GHSA-2pvr-wf23-7pc7) and a moderate XSS advisory (GHSA-jrpj-wcv7-9fh9) — the only vulnerabilities in the dependency tree reachable from production surface.

### Changed
- Added the standard `mobile-web-app-capable` meta tag alongside the deprecated `apple-` variant, silencing the Chrome deprecation warning.

## [1.5.24] - 2026-07-02

### Fixed
- The STARLINK tab no longer raises a false "INTEGRITY ALERT" during the normal sync window. The served fleet comes from a 4-hourly snapshot while the disputed-tails ledger is near-live, so a tail verified minutes ago could look like a pipeline fault for up to 4 hours (observed live for N34131). The alert now fires only when the served snapshot post-dates the verification and still contains the tail — a genuine pipeline problem.
- Schedule status text no longer mixes casings: provider-confirmed rows ("departed", "expected") are capitalized to match the inferred statuses ("Departed", "Landed") in the same column.
- The FR24 official fallback no longer attempts tomorrow-window boards it can never serve — FR24 rejects any window starting tomorrow (UTC) with a validation 400, so each attempt only wasted an upstream call, a circuit-breaker slot, and produced recurring error-log noise (222 occurrences for EWR alone since April).
- Quota-block log lines no longer print nonsense negative durations ("active for -1783016316s") on serverless instances that learned of the block from the Supabase mirror rather than seeing the 402 themselves.

### Changed
- The sync-starlink cron now logs a one-line success summary (aircraft count + sync time), so a silently shrinking fleet or a snapshot write degrading to a no-op is visible in runtime logs instead of hiding behind a bare 200.

## [1.5.23] - 2026-06-29

### Fixed
- The Schedule tab no longer shows flights that have already departed as "Scheduled." The data provider marks many flights "Expected" and never sends an actual-departure time, so a flight that left hours ago kept its "Scheduled" badge indefinitely — and the "Upcoming" count and the Scheduled status filter counted it as still to come. A pilot sorting EWR departures at night saw ~29 "scheduled" flights when over half were already airborne. Now a flight whose departure (or arrival) time is more than an hour past, with no actual time reported, is shown as Departed/Landed, so the Scheduled filter and the Upcoming count reflect what is genuinely still to go. The reclassification is anchored to the schedule server's clock, so a device with a wrong local time can't hide upcoming flights, and a watched flight only fires a "departed/landed" alert on a real provider update, never on this time-based inference.

## [1.5.22] - 2026-06-29

### Changed
- The "Explain Delay Risk" AI analysis now runs through Vercel AI Gateway instead of calling Anthropic directly, so its spend is tracked in one shared dashboard alongside the project's other AI features — at zero markup, with the same Claude Haiku model and prompt caching preserved. Graceful degradation is unchanged: a budget or credit outage (the gateway's `402`, the analog of Anthropic's billing `400`) trips the same circuit breaker and shows the calm "AI delay analysis is temporarily unavailable" message, with the risk score and contributing factors still visible.

## [1.5.21] - 2026-06-19

### Fixed
- Stale schedule boards show a staleness banner again. A complete board served from cache past its fresh window is correctly flagged `stale` but `degraded:false`, and the dashboard banner only checked `partial`/`degraded` — so an hours-old complete board (e.g. an 18h-old arrivals board) rendered with no warning at all. The banner now also fires on `stale`, with amber (1–6h) → red (6h+) age escalation and an honest "Showing complete data from Xh ago" message instead of the misleading "Some flights may be missing."
- The manual connection checker no longer blames the user for a backend outage. While the flight-times feed is unavailable (an HTTP error) it now shows "Flight times are temporarily unavailable" rather than "Could not find one or both flights. Check the flight numbers." — which it displayed for every valid input while the feed was down. A genuine 200-but-not-found still shows the check-the-numbers message.

### Changed
- `/api/aircraft-history` returns HTTP 200 with `success:false` (instead of 502) when the upstream FR24 API declines on billing/auth/rate limits (402/403/429). The frontend degrades identically, but this stops a known-dead upstream from being the site's only 5xx — which polluted the error dashboard and would trip any uptime canary. Genuine upstream 5xx and network faults still return 502.
- The "AeroDataBox daily unit budget exhausted" log warning is throttled to once per instance per UTC day instead of firing on every gated request (previously dozens per hour for ~11h a day), so it no longer buries genuine warnings.

## [1.5.20] - 2026-06-10

### Changed
- Static JS/CSS now caches for an hour (with a day of stale-while-revalidate) instead of being re-downloaded on every page load — repeat visits and reloads are noticeably lighter. The HTML entrypoint stays uncached, so a new deploy is still picked up promptly.
- Hub pages stop polling live flight data when their tab is in the background, and refresh once when you switch back. A backgrounded hub tab was previously making ~2,880 requests a day for data nobody was looking at.
- The TSA wait-times refresh job now runs hourly instead of every 5 minutes. The underlying government feed (MyTSA) has been decommissioned, so the API now reports an honest `feedDown` state instead of stamping an empty response as fresh data, and the page no longer burns ~576 refreshes a day against a dead source.

### Fixed
- The social share image is now exported at its declared 1200×630 size (was a 1.3MB 2588×1540 file), and `/favicon.ico` no longer 404s.

### Removed
- Deleted ~1,900 lines of dead code and ~760KB of stray build artifacts (an orphaned hub-data file, two broken one-off scripts, debug screenshots, an unused web font) that shipped in every deploy.

## [1.5.19] - 2026-06-10

### Fixed
- The site's announcement channel works again: the stale "Data feeds restored" banner (which rendered invisibly behind the fixed header and could never be dismissed) is deleted, and the news banner now renders in the canopy z-765 slot below the header with a reachable, persistent dismiss.
- The schedule footer no longer re-credits Flightradar24 on every render (`updateSchedTzFooter` rewrote the static attribution fix at runtime).

### Security
- `/api/fr24-usage` (paid FR24 billing/credit telemetry) now requires the cron Bearer secret, responds `Cache-Control: private, no-store` so the shared CDN can never serve an authorized response to unauthenticated requests, and the admin dashboard widget that called it was removed (a browser must never hold the spend-capable cron secret). Owner access: `curl -H "Authorization: Bearer $CRON_SECRET" https://theblueboard.co/api/fr24-usage`.
- `sql/010_waitlist_drop_open_policy.sql` drops the original `WITH CHECK (true)` anonymous-INSERT policy on the waitlist (verified still active in prod alongside 006's validated policy — permissive-OR meant the open one won). Apply manually via the Supabase SQL editor.

### Compliance
- Schedule data is now correctly attributed to AeroDataBox everywhere (header micro-attribution, schedule footer, Sources panel, disclaimer modal); Flightradar24 remains credited where it is genuinely the source (live aircraft positions). Misattribution violated AeroDataBox's terms on the exact plan the product pays for.
- Both maps now display OpenStreetMap/CARTO attribution (dark-theme styled control) and the Sources panel lists the basemap — resolving an ODbL license violation that risked basemap revocation.
- Outbound email is CAN-SPAM-aligned: the news digest (Resend broadcast) carries a one-click unsubscribe link, the waitlist welcome (transactional) carries an honest mailto unsubscribe plus a `List-Unsubscribe` header, and both link the new privacy policy and render a postal address once `EMAIL_POSTAL_ADDRESS` is set.
- New `/privacy` page (plain-English, code-verified claims: what's collected, where it lives, how to unsubscribe/delete), linked from the dashboard legal menu, the shared site footer, and every email.

## [1.5.18] - 2026-06-10

### Added
- Operational alerting (supersedes PR #168): when `ALERT_WEBHOOK_URL` is set, the hourly warm cron posts a Discord alert on the signatures that mean the live site is degraded right now — total warm failure, frozen/stale-served boards (the warm didn't actually refetch), 0-flight boards, AeroDataBox spend ≥80% of the daily budget, or the Starlink feed down. Throttled to one alert per 5 minutes; alerting failures never affect the cron itself.
- Post-deploy smoke check (`.github/workflows/post-deploy-smoke.yml`): every push to main waits for the Vercel deploy and curls the homepage, the Starlink API, and a live schedule board with retries — the first automated signal for the merge-equals-deploy pipeline (previously a broken deploy was only discovered by visiting the site).


## [1.5.17] - 2026-06-10

### Fixed
- The site's announcement channel works again: the stale "Data feeds restored" banner (which rendered invisibly behind the fixed header and could never be dismissed) is deleted, and the news banner now renders in the canopy z-765 slot below the header with a reachable, persistent dismiss.
- The schedule footer no longer re-credits Flightradar24 on every render (`updateSchedTzFooter` rewrote the static attribution fix at runtime).

### Security
- `/api/fr24-usage` (paid FR24 billing/credit telemetry) now requires the cron Bearer secret, responds `Cache-Control: private, no-store` so the shared CDN can never serve an authorized response to unauthenticated requests, and the admin dashboard widget that called it was removed (a browser must never hold the spend-capable cron secret). Owner access: `curl -H "Authorization: Bearer $CRON_SECRET" https://theblueboard.co/api/fr24-usage`.
- `sql/010_waitlist_drop_open_policy.sql` drops the original `WITH CHECK (true)` anonymous-INSERT policy on the waitlist (verified still active in prod alongside 006's validated policy — permissive-OR meant the open one won). Apply manually via the Supabase SQL editor.

### Compliance
- Schedule data is now correctly attributed to AeroDataBox everywhere (header micro-attribution, schedule footer, Sources panel, disclaimer modal); Flightradar24 remains credited where it is genuinely the source (live aircraft positions). Misattribution violated AeroDataBox's terms on the exact plan the product pays for.
- Both maps now display OpenStreetMap/CARTO attribution (dark-theme styled control) and the Sources panel lists the basemap — resolving an ODbL license violation that risked basemap revocation.
- Outbound email is CAN-SPAM-aligned: the news digest (Resend broadcast) carries a one-click unsubscribe link, the waitlist welcome (transactional) carries an honest mailto unsubscribe plus a `List-Unsubscribe` header, and both link the new privacy policy and render a postal address once `EMAIL_POSTAL_ADDRESS` is set.
- New `/privacy` page (plain-English, code-verified claims: what's collected, where it lives, how to unsubscribe/delete), linked from the dashboard legal menu, the shared site footer, and every email.

## [1.5.16] - 2026-06-10

### Fixed
- Schedule boards no longer freeze after their first fetch of the day. Every cache-fallback serve path hardcoded `disableProviderFallback`, so a board fetched once (usually the evening before, as "tomorrow") was served stale all day while self-reporting completeness 1.0 — live delays, cancellations, and gate changes never appeared. The warm cron now sends an authenticated `forceRefresh` that actually refetches the board, background refreshes may use the provider once data is older than 3h (one provider refresh per board per hour), and a warm that comes back stale, degraded, CDN-cached, or otherwise un-refetched counts as a FAILED warm instead of a green "ok".
- The warm rotation now refreshes every today board 3×/day (~every 8h) and each tomorrow board once, on an hourly cron — ~288 AeroDataBox units/day, exactly the metered-plan budget that previously went unspent. Warm day-keys are computed with the DST-safe hub-local helper, so pre-6AM slots no longer spend quota on mislabeled yesterday boards.
- The degraded-board banner now shows a humanized data age ("30h ago", not "1775m ago"), escalates teal → amber → red as the board ages past 1h/6h, and no longer promises a refresh that wasn't happening.
- A run of the warm cron that warmed no schedule board returns 503 so Vercel cron monitoring goes red during exactly the frozen-board incident class (the always-green Starlink ping no longer masks it).

### Security
- `/api/schedule` now rejects non-United-hub airport codes and snaps timestamps to the hub-local day start. Previously any 3-4 letter code at 1-second timestamp granularity busted all four cache tiers and fired two metered AeroDataBox calls per unique combination — one IP at the allowed rate could drain the monthly quota in under two hours, recreating the June outage on demand.
- Provider spend now has a cross-instance daily unit budget (default 400, `AERODATABOX_DAILY_UNIT_BUDGET`; `0` is honored as a kill switch) persisted via an atomic Supabase counter (`sql/009_provider_spend.sql` — apply manually in the SQL editor). Authorized cron warms bypass the organic budget (they are ring-bounded) but keep a hydrated 3× absolute ceiling so even a leaked cron secret cannot spend unboundedly.
- Cron authorization is now timing-safe and fails closed when `CRON_SECRET` is unset (the literal string "Bearer undefined" previously authenticated), shared via `api/_cron-auth.ts`.
- Any `forceRefresh`-flavored request responds `Cache-Control: no-store` regardless of authorization, so an unauthenticated probe of the predictable warm URL can no longer pin a 6h CDN object on the cron's own URL key and re-freeze boards behind a green cron.

## [1.5.15] - 2026-06-07

### Changed
- Schedule warming is now today/tomorrow-focused and conservative by default so it fits a metered AeroDataBox plan: `SCHEDULE_WARM_TASKS_PER_RUN` defaults to 2 (was 4), yesterday's historical board is served on-demand instead of warmed every cycle, and a clean today board is cached for 6h at the edge (was 3h). Together these roughly halve the worst-case monthly provider spend.

### Fixed
- Warm-schedule rotation now advances one stride per cron fire (slot aligned to the 2h cron interval), so consecutive runs cover every today/tomorrow window with no gaps. The previous 15-minute slot striding against a 2h cron skipped most windows.
- AeroDataBox 429/503 give-up now logs the response body and remaining-quota header, so monthly-quota exhaustion is visible in the logs instead of silently degrading to empty boards. The warm cron also logs an estimated AeroDataBox unit spend per run.

## [1.5.14] - 2026-05-16

### Fixed
- Same-day schedule requests now have a no-credit live FR24 feed rescue. If the full schedule scrape and paid scraper/provider fallbacks are unavailable, the API returns active United flights for the selected hub/direction instead of a 0-flight board.
- The dashboard now labels live-feed schedule rescue rows as degraded active-flight data and excludes them from on-time percentage calculations because their times are last-seen/ETA values, not true schedule baselines.

## [1.5.13] - 2026-05-16

### Fixed
- Same-day official schedule rescue now covers NRT and GUM too, so every United hub can recover visible rows when direct FR24 schedule scraping fails and paid FR24 credits are available.
- ScrapingBee schedule recovery now defaults to `render_js=false`, reducing scraper credit burn for the FR24 JSON endpoint once the ScrapingBee quota is available.

## [1.5.12] - 2026-05-16

### Added
- Schedule scraping now has a production scraper transport for FR24 blocks. When the direct FR24 schedule JSON scrape hits a Cloudflare/rate-limit block, the API can fetch the same FR24 endpoint through a configured scraping transport, normalize the returned schedule, and keep provider APIs as later fallbacks rather than the primary rescue path.

### Fixed
- Background schedule warming now also disables scraper fallback with `scraperFallback=0`, so paid scraping credits are reserved for users actively loading schedules.
- Empty partial schedule cache entries are bypassed when a scraper transport is configured, so users are not kept on a known-bad 0-flight response while the FR24 scraper can recover rows.

## [1.5.11] - 2026-05-16

### Added
- Schedule recovery now has an optional AeroDataBox airport FIDS fallback. When public FR24 scraping fails on a direct user request, the API can fetch structured scheduled departures/arrivals, normalize them into the existing dashboard flight shape, and persist them through the normal schedule snapshot cache.

### Fixed
- Background schedule warming now also disables provider fallback with `providerFallback=0`, so the free AeroDataBox tier is reserved for users who are actively loading schedules.
- Empty partial schedule cache entries are bypassed when a provider key is available, so users are not kept on a known-bad 0-flight outage response while a structured fallback could recover rows.

## [1.5.10] - 2026-05-16

### Fixed
- Same-day schedules now recover visible rows when public FR24 scraping is challenged and the official FR24 summary API only returns actual takeoff/landing data. The API normalizes those actual-only records into degraded schedule rows with flight number, route, aircraft, registration, status, and time instead of returning 0 flights.
- Actual-only schedule rows are marked as degraded and no longer feed the dashboard on-time calculation as if actual time equaled scheduled time. The banner now explains that same-day actual flight times are being shown because scheduled times are unavailable.
- User-triggered same-day official fallback is enabled by default again, while cron warmers still opt out and `SCHEDULE_OFFICIAL_FALLBACK_ENABLED=0` remains a kill switch.

## [1.5.9] - 2026-05-16

### Fixed
- Schedule outages no longer burn FR24 official API credits from background warming. The cron warmer now requests schedule data with official fallback disabled, so a public FR24 scrape outage cannot silently drain paid credits across every hub and day window.
- Empty partial schedule responses now cache briefly and report as degraded. Users still see the upstream outage state, but Vercel no longer keeps 0% schedule payloads around like healthy data, and cron no longer counts partial empty schedules as successfully warmed.
- Official FR24 fallback now stops immediately on exhausted credits or invalid summary windows instead of retrying. The schedule fallback is opt-in via `SCHEDULE_OFFICIAL_FALLBACK_ENABLED`, limited to same-day windows, and guarded by a 30-minute quota block after a 402.
- The dashboard no longer retries known first-page schedule outages three times in the browser. It still retries partial page/deadline failures, but it does not multiply traffic when the upstream source fails before returning any flights.

## [1.5.8] - 2026-05-03

### Fixed
- Starlink badges no longer waste 10s of function time per request when the upstream is unreachable. `api/predict-flight.ts` now keeps a 60s negative cache: the first connect failure poisons the in-memory flag, and every subsequent call inside that window returns 502 immediately without re-attempting the dead host. Upstream timeout tightened from 10s to 4s. The flag clears on the first successful response, so recovery is automatic.
- ICAO callsigns like `UAL123` now normalize to `UA123` before being forwarded upstream. Previous logic treated `UAL123` as already prefixed and sent it through unchanged, which the upstream rejects. Same fix applied to both `api/predict-flight.ts` and the new `api/check-flight.ts`.
- Dashboard Starlink-badge fetcher now uses local-date formatting (`toLocaleDateString('en-CA')`) instead of UTC. Users west of UTC after roughly 5 PM local were silently sending tomorrow's date and getting no matches every evening.
- Dashboard prediction cache is now keyed on `flight|date`, so leaving the tab open across midnight or revisiting a recurring flight number on consecutive days no longer reuses yesterday's result.

### Added
- `api/check-flight.ts` — a new proxy targeting upstream's documented `/api/check-flight` endpoint (the contract the upstream maintainer has committed to keeping stable). Server-side adapter maps `{hasStarlink, confidence: "verified"|"likely"}` to a probability score so existing badge UI renders without changes. Same defenses as predict-flight: origin gate, per-IP rate limit (20/min), 4s timeout, 30-min positive cache, 60s negative cache.
- Dashboard now calls `/api/check-flight` instead of `/api/predict-flight`. Predict-flight stays in place (with the new defenses) for any external consumers; the dashboard migration moves us off an undocumented upstream endpoint.
- `tests/check-flight.test.js` — 14 tests covering the proxy: 405/400 paths, upstream connection failure, status forwarding, the three adapter cases (verified/likely/no-match), UAL prefix normalization, User-Agent header, both negative-cache behaviors (in-window short-circuit and post-window probe).
- `tests/predict-flight.test.js` — 3 new tests: UAL prefix normalization, in-window negative-cache short-circuit, and post-window upstream probe via `vi.useFakeTimers`.

## [1.5.7] - 2026-05-03

### Fixed
- Flight popups no longer mislabel mainline aircraft as "(not in mainline fleet DB — likely United Express)" when opened during the brief window before the fleet database finishes loading. The fleet DB load was deferred via `requestIdleCallback`, so flights that rendered first could be clicked before `FLEET_BY_REG` populated, causing every `matchAircraft` call to return null. Fleet load now blocks `initApp` so the lookup is always ready by the time popups can open.
- Any popup left open across the (now near-impossible) race window auto-rerenders once fleet data arrives, so users never see stale "Loading aircraft data…" text.
- The fallback popup string is honest: `Loading aircraft data…` while the DB is empty, and `not in mainline fleet DB — likely United Express` only when the lookup actually misses (genuine United Express tails).

### Added
- `tests/fleet-data.test.js` — fleet.json data integrity (1000+ entries, valid N-numbers, unique regs) and a regression test that asserts N66808 resolves to a 737-900ER mainline entry through the same lookup path the dashboard uses.

## [1.5.6] - 2026-04-24

### Security
- Dashboard flight popup no longer renders unescaped gate/terminal strings from FlightAware/FR24. A malicious gate label in upstream data can no longer execute in the browser.
- News digest emails now escape article title and category, and strip control characters from the subject line. Authors can no longer inject HTML into the broadcast or inject SMTP headers via a crafted title.
- Content-Security-Policy `script-src` no longer allows `'unsafe-inline'`. All previously inline scripts and event handlers on the homepage have been moved to external files or delegated event listeners. `style-src 'unsafe-inline'` is retained pending a v1.6 inline-style audit.
- Waitlist writes now require `SUPABASE_SERVICE_ROLE_KEY` in production. The previous anon-key fallback silently sent a welcome email on every re-submission because anon had no SELECT policy on the waitlist table. The new lazy factory throws on first use instead of taking down unrelated API routes.
- Waitlist table now enforces email format, feature-request length, and source enum at the database level (`sql/006_waitlist_checks.sql`). Closes the anon-key end-run where someone could POST directly via `supabase-js` and bypass the API's validation and rate limit.

### Fixed
- News-digest broadcasts are atomic. The previous read → upsert → verify pattern allowed two concurrent calls for the same article to both broadcast. Now a single conditional `UPDATE ... WHERE slug != $new RETURNING *` serializes on the row lock (requires the seed row in `sql/005_news_notifications_seed.sql`).
- Waitlist welcome-email de-duplication now derives from the upsert's `created_at` timestamp within a 10-second window, instead of a pre-upsert SELECT that raced with concurrent first-time signups.
- Dashboard day-label buttons now use a shared hub-timezone helper (`src/lib/hubTz.js`). Previously, NRT/GUM viewed from the Americas could show the wrong day, and Pacific/Mountain/Central viewers would see a ±1 hour drift on DST spring-forward and fall-back days.
- News sitemap `<news:publication_date>` now emits full ISO 8601 (`YYYY-MM-DDT12:00:00Z`). Bare date was silently rejected by Google News.
- Anthropic delay-explain calls now enforce a 12s AbortController timeout. Previously, a slow upstream would keep billing tokens after Vercel killed the Lambda at 15s.
- FR24 flight lookup shares a single deadline across its two sequential calls — worst-case wall time is bounded regardless of how slow the first call runs.
- FlightAware HTML response is bounded to 500kb with a bounded regex capture, preventing catastrophic backtracking on malformed pages.
- `api/predict-flight.ts` rate limit now fires before the cache lookup, shielding upstream from 500+ unique flight-number floods.
- Dashboard refresh timer now chains off `refreshFlights().finally()`, avoiding no-op refresh attempts during in-flight fetches.
- Dashboard weather `IntersectionObserver` is disconnected before each recreate; the waitlist modal Escape listener is tied to an `AbortController` scoped to modal lifecycle.
- Clipboard share fallback now checks `execCommand` return value and prompts the user when the command silently fails, instead of flashing a false "Copied!".
- `news-notify.ts` no longer leaks raw `err.message` in 500 responses — errors are logged server-side and the client gets a generic message.
- Fleet filter no longer crashes on records with missing `r`/`c`/`t` fields.
- Fleet overview build no longer crashes when a fleet-type key is renamed (optional chaining).
- News sitemap `lastmod` is now per-article (uses the article date), improving Google indexing signals.
- `scripts/prewarm-cache.ts` now increments `failed++` for the IROPS/METAR/FAA loop too and exits non-zero on failure, so CI alerts fire on real outages.
- Schedule cron `WARM_TASKS_PER_RUN` capped at 4 (was 8). 8 × 58s would exceed the 300s Lambda limit; 4 × 58s = 232s, safely under.

### Added
- `src/lib/escape.js` — shared `escapeHtml` and `sanitizeHeaderValue`, reused by the dashboard popup and email builders.
- `src/lib/hubTz.js` — DST-safe hub-local date math used by both client and server.
- `tests/escape.test.js`, `tests/hubTz.test.js`, `tests/csp.test.js` — new regression coverage for the classes of bug above.
- `TODOS.md` — v1.6 "Trust Infrastructure" sprint backlog: integration tests for RLS, CI lint for inline scripts, circuit breakers, cost alerting, feature kill-switches, full CSP tightening.

## [1.5.5] - 2026-04-16

### Fixed
- `www.theblueboard.co/` (homepage) now redirects to apex `theblueboard.co/`. The existing `/:path*` rule in `vercel.json` doesn't match the empty root segment, so the homepage on `www` was serving 200 directly and duplicating the canonical URL. All non-root paths (`/fleet`, `/hubs/*`, `/news/*`) were already redirecting correctly. Adds an explicit `/` redirect alongside the catch-all. Caught by the 2026-04-17 canary run.

## [1.5.4] - 2026-04-04

### Added
- ARIA `aria-expanded` on sidebar filters toggle, watch panel, schedule advanced filters, and mobile more menu.
- ARIA `role=marquee` on ticker, `role=status` on stats bar, `aria-sort` on schedule table headers.
- ARIA dialog role on delay explain modal, `role` and `aria-label` on radar map container.
- Hub health tooltip now keyboard accessible.
- `scope=col` on all data table headers (fleet, airborne, starlink).
- `aria-label` on My Flights search, connection search inputs.
- `prefers-reduced-motion` on TSA page pulse animation and standalone Astro pages.
- `text-wrap:balance` on headings across hubs, news, fleet, TSA, and onboarding.
- `focus-visible` states on fleet, hubs, news, TSA, and 404 pages.
- `color-scheme:dark` meta on standalone pages.
- 8 new test suites: aircraft-history (19), delay-explain (14), starlink-data (6), cron endpoints (13), fleet-utils (36), buildMetadata (14), schedule snapshots (19), schedule-filters + flight-popup (expanded).
- 131 new passing tests (total: 495).

### Changed
- `font-display:optional` reverted to `font-display:swap` for JetBrains Mono to prevent permanent fallback on slow connections.
- Design system token migration: replaced 23+ hardcoded status and accent colors with CSS custom properties throughout `main.js`, `style.css`, and Astro pages.
- Border-radius values aligned with DESIGN.md spec (6px cards, 10px modals, 20px pills).
- Typography: `font-weight:600` on h3, heading font-families on breadcrumbs and hub links, `--font-display` on TSA headings.
- `contain:strict` on `.fleet-table-wrap` changed to `contain:content` to prevent 0-height collapse.
- Removed `will-change:transform` from static `body::before` grid overlay (unnecessary GPU promotion).
- Removed incomplete ARIA patterns: `role="listbox"` without `role="option"` children, `role="menu"` without keyboard navigation contract.
- CSS containment added to hub-card, mf-card, and source-item.
- GPU compositor promotion for body::before grid overlay.
- Stat value text contrast improved across dashboard, fleet, and sidebar.

### Fixed
- Schedule snapshot mock path resolved for worktree test environments.
- Fleet-family focus state and tab hover tokenization.
- TSA jump pill hover aligned with DESIGN.md spec.
- Hub card code and 404 page number contrast.
- Highlight box border-left changed from `--ua-blue` to `--ua-amber` per design spec.
- CTA button border-radius fixed to 6px (card scale).
- IROPS bar item border-radius fixed to 20px (pill scale).
- Off-palette `#3b82f6` replaced with design tokens.
- Modal border-radius standardized to 10px per DESIGN.md.
- News h3 weight corrected (700 to 600), fleet FAQ text color tokenized.

## [1.5.3] - 2026-04-04

### Added
- Skip-to-content link for keyboard navigation.
- ARIA tab roles on mobile bottom navigation, map control toolbar, and modals.
- Accessible label on Leaflet map container.
- `prefers-reduced-motion` support for all animations and transitions.
- Focus-visible indicators replacing blanket `outline:none`.
- 4 new test suites: NAS status, TSA wait times, predict-flight proxy, warm-schedules cron (60 new tests).
- Supabase module mock to unblock 26 previously crashing tests.

### Changed
- Parallelized fleet + Starlink data fetches with `Promise.all` for faster dashboard load.
- Upgraded basemap tile CDNs from `dns-prefetch` to `preconnect` for faster LCP.
- Added CSS containment to tab panels and sidebar to reduce layout recalculation.
- Optimized `fetchpriority` hints on CSS and fonts.
- Standardized CSS variables: `--mono` → `--font-mono`, `--bg-card` → `--ua-panel`, `--bg-body` → design system values.
- Standardized all accent colors to `--ua-accent` across 21 components, replacing hardcoded rgba values and off-palette colors.
- Improved contrast on hub health bar labels, watch panel headers, type badges, and small text.
- Replaced `transition:all` with explicit property transitions for performance.
- Standardized CTA hover color to `#0070cc` across all pages.

### Fixed
- Mobile search toggle and sidebar toggle visibility restored.
- Undefined text rendering in UI, fleet event listener leak, and weather interval leak.
- Missing `r.ok` check on FR24 flight lookup fetch.
- Concurrent IROPS rejection, TSA timeout leak, and cron URL handling.
- Origin validation on predict-flight endpoint.
- Undefined `--bg-body` and `--font-body` CSS variables.
- Waitlist modal design inconsistencies.
- Off-palette error status dot and flight marker colors.
- Supabase client fallback uses non-routable `localhost:0` instead of placeholder domain.
- Dead CSS aliases and old accent color remnants removed.

## [1.5.2] - 2026-03-29

### Changed
- **NAS Status panel redesigned as Priority Stack layout.** Items sorted by severity into CRITICAL / ACTIVE / MONITORING tiers with color-coded backgrounds. Most urgent restrictions (ground stops) always appear at the top. Replaces the flat active/planned list.
- Severity badges (GS, GDP, AFP, MIT, CDR, etc.) on every NAS item with color-coded pill matching the restriction type.
- Inline hub tags highlight which UA hubs are affected by each restriction.
- Header shows active/planned/hub counts at a glance.
- Added detection for DSP (Departure Spacing Program) restrictions.
- Hub deduplication prevents duplicate hub tags when the same airport appears in both departsAny and arrivesAny.

## [1.5.1] - 2026-03-28

### Fixed
- **NAS Status panel now visible** in the weather tab. The panel was rendered but hidden inside the radar map container (`overflow:hidden` clipping). Moved to the scrollable detail panel between IROPS bar and hub cards.
- NAS panel styling moved from inline styles to proper CSS classes using design system variables (`--font-mono`, `--font-display`, `--ua-amber`). Padding matches DESIGN.md highlight box spec.
- Added mobile responsive margin for NAS panel (10px to match hub card padding on small screens).
- Fixed CSS cascade bug where desktop `#nas-status-panel` margin rule overrode the mobile media query override (caught by Codex review).

## [Unreleased] - 2026-03-26

### Changed
- **Migrated from npm to Bun** as package manager and script runner (25x faster installs)
- Replaced `package-lock.json` with `bun.lock`
- Updated all `package.json` scripts from `node` to `bun`
- Vitest now runs under Bun via `bunx vitest run` (test files unchanged)
- GitHub Actions CI uses `oven-sh/setup-bun@v2` with pinned Bun 1.3.11
- Vercel build command updated to `bun run build`
- Dev script uses `bunx` instead of `npx` for Astro dev server
- Converted `prewarm-cache.sh` bash script to TypeScript with native `fetch`
- Converted `fix-fleet.cjs` and `rebuild-fleet.cjs` from CommonJS to ESM
- Added `@vercel/speed-insights` v2.0.0 and moved Speed Insights loading to shared Astro wrappers plus the dashboard bundle, replacing the hardcoded homepage script

### Added
- `@types/bun` for TypeScript support of Bun-specific APIs
- `scripts/prewarm-cache.ts` (TypeScript replacement for bash script)
- Regression coverage for the Speed Insights integration points across the dashboard entrypoint and static Astro documents

### Removed
- `scripts/prewarm-cache.sh` (replaced by TypeScript version)
- `fix-fleet.cjs` and `rebuild-fleet.cjs` (replaced by ESM versions)
- `package-lock.json` (replaced by `bun.lock`)

## [1.5.0] - 2026-03-25

**6 weeks, 300+ commits, and 70 merged PRs since launch day.** This is everything that shipped between v1.0 (Feb 12) and v1.5.

### Network & Coverage
- **9 hubs** (was 7) — added Tokyo Narita (NRT) and Guam (GUM) with full schedule, weather, and fleet support
- **Pacific view toggle** — transpacific route visualization with antimeridian-crossing fix
- **SEO-optimized hub pages** for all 9 hubs (`/hubs/ord`, `/hubs/den`, etc.) with structured data and canonical URLs
- **TSA Checkpoint Guide** (`/tsa`) — terminal-by-terminal Pre✓, CLEAR, Priority, and standard lane reference for all 7 domestic hubs

### Intelligence
- **AI-Powered Delay Explanations** — Claude Haiku explains why a flight is delayed in plain language, with inbound aircraft context and weather correlation
- **Delay Risk Engine v3** — 8-signal scoring: phenomena-aware weather, IROPS stress, ETA-based turnaround, historical OTP, hub congestion, equipment age, route complexity, and time-of-day patterns
- **Aircraft Journey Chain Tracking** — see where an aircraft has been and predict downstream delay propagation
- **Ops Impact Assessment** — flags snow, gusts ≥30kt, freezing precip, and thunderstorms even when VFR

### Fleet
- **Fleet Health Dashboard** — live fleet status with health categories, pie chart, and aircraft count by type
- **Fleet tab redesigned** — 3-zone layout with family grouping, fleet stats chips, and Starlink WiFi status
- **19 SEO-optimized fleet type pages** (`/fleet/737-max-9`, `/fleet/a321neo`, etc.) with structured data, full aircraft registry tables, and inter-type navigation
- **Special Aircraft Tracker** — named and special-livery aircraft panel
- **Aircraft Detail Modal** — click any tail number for registration, type, engine, status, live flight, and history
- **Equipment Swap Impact Analysis** — schedule tab highlights equipment changes with seat and amenity impact
- **Live Starlink Data** — replaced static database with live API feed and flight connectivity predictions

### Schedule & Data
- **Schedule Filters** — filter by route type (domestic/international), Starlink-equipped, time range, and delay risk level
- **Scrape-first FR24 routing** with circuit breaker — projected ~96-99% API credit savings vs. official-first
- **Background cache warming** — Vercel cron pre-warms schedule data for faster tab loads
- **Schedule resilience** — partial data instead of 502s, stale-complete fallback, retry with backoff

### News & Content
- **News Hub** (`/news`) — curated United Airlines articles with SEO-optimized pages, NewsArticle structured data, and OG/Twitter previews
- **Google News sitemap** (`/news-sitemap.xml`) and **dynamic RSS feed** (`/feed.xml`)
- **Email news digest** — waitlist subscribers receive a Resend-powered email when new articles are published
- **Rotating news banner** with crossfade animation on the dashboard

### Design & UX
- **Typography and color redesign** — Satoshi + DM Sans typefaces, amber accent palette, self-hosted fonts (zero FOUT)
- **Mobile-first redesign** — map-maximized layout, bottom tab bar, collapsible filters, touch-optimized controls
- **Weather tab** — 60/40 desktop split layout with compact IROPS stats bar
- **SVG plane icons** replace emoji for cross-platform accuracy
- **Onboarding overlay** — first-time welcome with home hub selection
- **Supporter Wall** — dashboard section recognizing project supporters

### Email & Engagement
- **Email signup with smart triggers** — new visitors: 90s / 8 clicks; returning visitors: 5min / 30 clicks; 7-day dismiss persistence
- **Welcome email** via Resend on first waitlist signup with de-duplication
- **Shareable flight links** (`?flight=UA1234`) with push notification watch alerts
- **PWA support** — installable home screen app with service worker

### Infrastructure
- **Astro migration** — hub pages built from shared templates (3,001 lines of duplicated HTML → 1,555 lines of templates)
- **TypeScript migration** — core API modules migrated for type safety
- **CSS extraction** — styles extracted from inline to dedicated stylesheets
- **JS modularization** — monolithic scripts split into focused modules
- **Automated sitemap** with build-time lastmod stamps
- **CI/CD** — `npm test` on all pushes and PRs
- **100+ unit tests** across schedule, fleet, weather, news, popup, and API endpoints

### Security & Performance
- **API rate limiting** — all endpoints protected with per-IP limits
- **XSS hardening** — innerHTML replaced with DOM node construction, all interpolations escaped
- **Supabase RLS** on waitlist table, prompt injection sanitization on AI endpoint
- **CORS hardening**, handler-level API timeouts, Anthropic SDK key isolation
- **Homepage speed** — deferred non-critical scripts, preloaded LCP tile, fixed Core Web Vitals
- **9 critical Codex code review findings** resolved across APIs, dashboard, and CI

## [1.4.0] - 2026-03-19

### Added
- **News Hub** (`/news`) — browse curated United Airlines articles with SEO-optimized pages, NewsArticle structured data, and OG/Twitter previews
- **Individual article pages** (`/news/[slug]`) — each article links to its source, cross-links to related hub and fleet pages, and includes a donation CTA
- **Google News sitemap** (`/news-sitemap.xml`) — makes articles eligible for Google News indexing
- **Dynamic RSS feed** (`/feed.xml`) — now includes news articles with publication dates (replaces the old static feed)
- **"Latest News" banner** on the dashboard — a dismissible banner between header and tab bar highlights the newest article, with per-article persistence via localStorage
- **Email news digest** — waitlist subscribers receive a Resend-powered email when new articles are published, with idempotent delivery tracking
- Dashboard navigation now includes a "News" link

### For contributors
- Shared `Footer.astro` component extracted from hub and fleet layouts
- `DESIGN.md` — formalized design system (color tokens, typography, layout, components, accessibility)
- News data validated at build time (slug format, required fields, duplicate detection, HTTPS-only sources)
- Tag resolver cross-links articles to hub and fleet pages with build-time warnings for unknown tags
- 20 new tests: 11 for news data model + tag resolver, 9 for news-notify endpoint (auth, idempotency, broadcast API)

### Changed
- Sitemap now includes `/news` index and all article pages
- `llms.txt` and `llms-full.txt` updated with news hub documentation
- `vercel.json` adds cache headers for `/news/*` and function config for `news-notify`
- `buildMetadata.js` extended with news lastmod path helpers

### Removed
- Static `public/feed.xml` (replaced by Astro-generated dynamic feed at `src/pages/feed.xml.ts`)

## [1.3.8] - 2026-03-17

### Added
- 19 SEO-optimized fleet type pages (`/fleet/737-max-9`, `/fleet/a321neo`, etc.) with structured data (Product, FAQ, BreadcrumbList schemas), full aircraft registry tables, and inter-type navigation
- Fleet overview index page (`/fleet`) with all 19 types
- Welcome email via Resend on first waitlist signup, with de-duplication for repeat submissions
- Rate limiter test for waitlist API (covers 429 response path)
- `text-wrap: balance` on headings in hub and fleet content pages

### Changed
- Dashboard section headings bumped from 10px to 11px with tighter letter-spacing for readability
- Body line-height set to 1.4 (was browser default ~1.2)
- Hub health bar touch targets enlarged (padding 2px→4px, min-height 28px)
- Header H1 letter-spacing reduced from 1.5px to 1px
- `color-scheme: dark` added to all page templates (dashboard, hub, fleet)

### Fixed
- Security hardening: Supabase service role key for server-side API, RLS on waitlist table, prompt injection sanitization on delay-explain endpoint
- Waitlist API uses upsert with conflict on email (prevents duplicates)
- Dynamic import for Resend to prevent function crash when module unavailable
- Fleet type deep links from dashboard now route correctly to static pages

### Removed
- Legacy `public/fleet.html` (replaced by Astro-generated fleet pages)

## [1.3.7] - 2026-03-15

### Fixed
- Normalized inconsistent WiFi provider names in Fleet tab — "Sat KA"/"Satl Ka"/"Satl KU"/"Satl Ku"/"ViaSatKA" now display as clean labels ("Satellite Ka", "Satellite Ku", "ViaSat Ka")
- Fleet WiFi filter dropdown collapsed from 8 duplicate-ish entries to 6 distinct, properly named options
- WiFi names now consistent across all views: fleet table, aircraft detail panel, flight popups, schedule enrichment, equipment swap comparison, and fleet match info

## [1.3.6] - 2026-03-12

### Changed
- Extracted `tryOfficialFallback()` helper to DRY up two fallback call sites in schedule routing
- Removed cron Phase 2 (tomorrow warming) — stays within Vercel 300s limit; tomorrow data loads on-demand
- Increased cron inter-hub delay (3s→12s) to avoid FR24 rate limiting across consecutive hubs

### Fixed
- Retry-After header now honored in FR24 scraping — releases concurrency slot during wait to avoid starvation
- Fixed potential double-release of FR24 concurrency slot when Retry-After triggers `continue` through `finally` block

### Added
- 2 new schedule tests: rate-limited mid-loop continuation, breaker-tripped partial result
- `fr24-usage.test.js` — 7 tests covering CORS, preflight, proxy, and caching for credit monitoring endpoint

## [1.3.5] - 2026-03-12

### Fixed
- Reduced frequent partial schedule data — lowered batch size (6→3) and increased delays to avoid FR24 rate limiting
- Rate-limited pages no longer abort the entire fetch loop — pauses 2s and continues with remaining pages
- Increased cron warmer inter-hub delay (1s→3s) to reduce FR24 burst pressure

### Changed
- Credit usage widget is now admin-only — visit `?admin` to enable, `?admin=off` to disable

## [1.3.4] - 2026-03-12

### Changed
- Inverted FR24 schedule routing — scraping is now primary, official API is fallback-of-last-resort (projected ~96-99% credit savings)
- Added `SCHEDULE_SOURCE_PRIORITY` env var for one-click rollback (`scrape` default, `official`, `scrape-only`)

### Added
- Circuit breaker on official API fallback — trips after 5 fallbacks in 15 minutes to prevent credit burn during sustained scraping outages
- `/api/fr24-usage` endpoint — proxies FR24 credit consumption data with 5-minute cache
- FR24 credit usage widget in dashboard footer — shows remaining credits with color-coded progress bar (green/yellow/red)
- 6 new schedule tests covering scrape-first routing, fallback, circuit breaker, and scrape-only mode

## [1.3.3] - 2026-03-12

### Fixed
- Hub health bar now shows all 9 hubs — previously only ORD displayed because schedule preload overwrote IROPS-derived data for hubs without loaded schedule data
- Consolidated two competing hub health renderers into a single `renderHubHealthBar()` function, eliminating a race condition between IROPS and schedule data paths

## [1.3.2] - 2026-03-12

### Changed
- Strip `hubFlights` from IROPS API response — reduces payload from ~4.6MB to ~100KB (schedule tab fetches its own data)

### Fixed
- Weather tab layout gap when hub cards are loading — added min-height to `.hub-cards` container

### Added
- CI/CD test workflow — `npm test` runs automatically on pushes to main and pull requests

## [1.3.1] - 2026-03-12

### Fixed
- Onboarding overlay no longer blocks tab interaction — tabs are clickable while the welcome modal is visible
- Alerts ticker no longer shows "0 mainline aircraft" before fleet data loads
- Offline banner no longer flashes briefly on page load for connected users

### Changed
- Search "no results" message now distinguishes flight numbers ("not currently airborne") from tail numbers ("not found in live feed")

## [1.3] - 2026-03-10

### Added
- **AI-Powered Delay Explanations** — Claude Haiku explains why a flight is delayed in plain language, with inbound aircraft context
- **Delay Risk Engine v3** — 8-signal scoring with phenomena-aware weather, IROPS stress, ETA-based turnaround analysis
- **Aircraft Journey Chain Tracking** — see where an aircraft has been and predict downstream delay propagation
- **Schedule Filters** — filter by route type (domestic/international), Starlink-equipped, time range, and delay risk level
- **Live Starlink Data** — replaced static Starlink database with live API feed and flight connectivity predictions
- **Fleet Stats Chips** — at-a-glance fleet statistics in the fleet panel
- **Clickable LIVE STATUS Card** — click to focus the flight on the map
- **"Daily Cockpit" v1.3 Feature Set** — My Flights, Delay Risk, Connection Risk, Home Airport
- **Background Cache Warming** — Vercel cron pre-warms schedule data for faster tab loads

### Changed
- **TypeScript migration** — core modules migrated to TypeScript for type safety
- **CSS extraction** — styles extracted from inline to dedicated stylesheets
- **JS modularization** — monolithic scripts split into focused modules
- **Architecture overhaul** — shared cache layer, hub data split, expanded test coverage
- **Official FR24 API** — schedule data now uses official FlightRadar24 API with scraping fallback
- **Cron interval** — warming interval changed from 5min to 15min to reduce API costs
- **Flight cards redesign** — compact inline row layout with reduced cache banner padding
- **UI/UX polish** — "Risk" renamed to "Delay" for clarity, improved feature discovery
- **SEO, security, and performance** — audited and hardened foundations
- **"View on Map" button** — now switches to LIVE tab first before focusing flight

### Fixed
- FR24 API: datetime format, pagination, field mapping, tomorrow skip, hub closure detection
- FR24 rate-limiting: adaptive handling, concurrency control, retry logic, browser User-Agent
- Schedule resilience: partial data instead of 502, non-fatal batching, stale-complete fallback
- Schedule gate format and hub cache warming
- Flight schedule: broken pagination, missing hub timeouts, restrictive flight regex
- Direction filtering with ICAO/IATA code matching
- Cron auth, IROPS performance, flight-times 404
- Client-side schedule cache: stop caching partial/empty results, stop IROPS from clobbering cache
- ORD international flights: parallel batching to fetch all schedule pages
- In-air flight status detection and watched flight map highlighting
- Flight-times API: prefer in-air flights over future scheduled
- Activity log scanning for in-air flight lookup
- Scroll on international flights (overflow:visible override)
- AI explanation: third-person voice, plain text output, explicit API key passing
- Schedule footer built with DOM nodes instead of innerHTML (XSS hardening)
- Recurring upstream data source failures for schedule data

### Security
- innerHTML replaced with DOM node construction in schedule footer
- Anthropic SDK API key passed explicitly (not leaked via env)

## [1.2] - 2026-03-01

### Added
- **Fleet Health Dashboard** — live fleet status with health categories, pie chart, and aircraft count by type
- **Special Aircraft Tracker** — named and special-livery aircraft panel in Fleet tab
- **Aircraft Detail Modal** — click any tail number for registration, type, engine, status, live flight, and history
- **Equipment Swap Impact Analysis** — schedule tab highlights equipment changes with seat and amenity impact
- **Unit test suite** — tests for API endpoints and operational logic
- **Shared API rate limiting** — all endpoints protected with per-IP rate limits

### Changed
- **Design/UX audit** — typography scale, contrast improvements, interaction polish across the app
- Hub weather cards moved above IROPS monitor in weather tab
- FAA endpoint: fragile regex XML parsing replaced with `fast-xml-parser`
- SEO & LLM discoverability improvements (structured data, meta tags)
- Typography unified: `var(--font-ui)` replaces `var(--mono)` on UI buttons
- Rate limiter prefers `x-real-ip` over `x-forwarded-for`

### Fixed
- Schedule tab loading: timeout, retry with backoff, clear error states on reload
- Ticker scrolling: proper content width measurement, GPU-accelerated animation, JS fallback
- Mobile schedule/fleet tabs hidden behind bottom navigation bar
- iOS Safari table rendering bug (overflow:hidden + sticky header killed tbody paint)
- Mobile ticker not rotating: skip desktop animation path, fix race condition
- Live Fleet Status panel empty on direct `#fleet` hash navigation
- Hash deep links fired data loads before app initialization
- Onboarding overlay logic inverted for first-time visitors
- Tab deep-link selector targeted `.tab-panel` instead of `.tab-content` with wrong display toggle
- Fleet status badge fallback color used CSS variable instead of raw hex
- Aircraft deep-link modal opened over onboarding overlay
- Nested scroll trap on mobile schedule tab

### Security
- Shared rate limiting on all API endpoints with per-IP tracking

## [1.1.1] - 2026-02-23

### Added
- **Astro migration** — hub pages now built from shared templates instead of 9 copy-pasted HTML files
  - `src/layouts/HubLayout.astro` — shared layout (CSS, footer, live script, nav)
  - `src/data/hubs.js` — all hub content and metadata in one file
  - `src/pages/hubs/[hub].astro` — single dynamic route generates all 9 pages
  - Adding a new hub = adding one object to the data file
- Branded 404 page — "Flight not found." with hub links and dashboard CTA
- Ops Impact Assessment — weather intelligence beyond flight categories (snow, gusts, freezing precip flagged even when VFR)
- Hub health cancellation rate detection (shows `100% CX` instead of grey dot when hub is shut down)

### Changed
- Build system: raw static files → Astro static site generator (build time ~600ms)
- 3,001 lines of duplicated hub HTML deleted, replaced by 1,555 lines of templates
- Updated OG image with latest UI screenshot
- README updated with changelog link, PWA, ops impact, mobile redesign, 9 hubs

### Fixed
- XSS: all innerHTML interpolations now escaped (`err.message`, `schedCurrentHub`, aircraft type codes)
- GUM/NRT hub pages: removed duplicate "Active Flights" stat, consolidated live panel layout

### Security
- Defense-in-depth escaping on all remaining innerHTML interpolations

## [1.1] - 2026-02-23

80 commits since launch.

### Added
- Shareable flight links (`?flight=UA1234`) with push notification watch alerts
- Departure & arrival times in flight popup (FlightAware + FR24 fallback)
- Tokyo Narita (NRT) and Guam (GUM) — now 9 hubs
- Pacific view toggle for transpacific route coverage
- Dedicated SEO-optimized hub pages for all 9 hubs (`/hubs/ord`, etc.)
- Ops Impact Assessment — flags snow, gusts ≥30kt, freezing precip, thunderstorms even when VFR
- Hub health cancellation rate detection (shows `100% CX` instead of grey dot)
- Dedicated fleet landing page (`/fleet`)
- PWA support — installable home screen app with service worker
- Engagement-based donation prompts, supporters wall, membership CTA
- `llms.txt` for AI discoverability
- JSON-LD breadcrumbs and Dataset schema markup
- Sitemap with all hub pages

### Changed
- Mobile-first redesign: map-maximized layout, bottom tab bar, collapsible filters
- SVG plane icons replace emoji for cross-platform accuracy
- Service worker rewrite: split caches, no cross-origin interception
- Core Web Vitals: deferred Leaflet, preloaded LCP tile, fixed INP
- IROPS data hydrates schedule cache for instant tab loading
- Hub health: sequential fetching with retries, timezone-aware rollover
- Donation CTA copy refined

### Fixed
- Transpacific routes crossing the antimeridian
- International Date Line flight track rendering
- Plane popover re-click and stale popup state
- OTP calculation: real timestamps required, min 5 flights, stale data clearing
- Hub health uses yesterday's data before 6 AM local
- Schedule API handler-level timeout for Vercel
- FR24 summary fallback when FlightAware blocked
- Schedule race condition and ticker min-width
- Weather summary contradicting actual METAR conditions
- Viewport-constrained layout (no scroll-to-see on mobile)

### Security
- XSS fix and CORS hardening (GUM/NRT rollout)
- 12 Codex code review findings resolved
- `robots.txt` blocks API/data crawling
- Handler-level API timeouts

## [1.0] - 2026-02-12

Initial public launch.

### Added
- Live flight tracking map (30s updates via FlightRadar24)
- Schedule tab with departures & arrivals at 7 United hubs
- Fleet database (1,078+ aircraft, Starlink WiFi status)
- Hub health bar with on-time performance
- IROPS monitor with disruption scoring
- Weather & delays: METAR, FAA monitoring, radar map
- Global search (flights, tails, routes, hubs)
- First-time onboarding overlay
- Buy Me a Coffee integration
- Server-side API proxies (no client-side keys)
- JSON-LD structured data, Open Graph metadata
- Vercel hosting with edge caching

[1.5.0]: https://github.com/jonahberg/the-blue-board/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/jonahberg/the-blue-board/compare/v1.3.8...v1.4.0
[1.3.8]: https://github.com/jonahberg/the-blue-board/compare/v1.3.7...v1.3.8
[1.3.7]: https://github.com/jonahberg/the-blue-board/compare/v1.3.6...v1.3.7
[1.3.6]: https://github.com/jonahberg/the-blue-board/compare/v1.3.5...v1.3.6
[1.3.5]: https://github.com/jonahberg/the-blue-board/compare/v1.3.4...v1.3.5
[1.3.4]: https://github.com/jonahberg/the-blue-board/compare/v1.3.3...v1.3.4
[1.3.3]: https://github.com/jonahberg/the-blue-board/compare/v1.3.2...v1.3.3
[1.3.2]: https://github.com/jonahberg/the-blue-board/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/jonahberg/the-blue-board/compare/v1.3...v1.3.1
[1.3]: https://github.com/jonahberg/the-blue-board/compare/v1.2...v1.3
[1.2]: https://github.com/jonahberg/the-blue-board/compare/v1.1.1...v1.2
[1.1.1]: https://github.com/jonahberg/the-blue-board/compare/v1.1...v1.1.1
[1.1]: https://github.com/jonahberg/the-blue-board/compare/v1.0...v1.1
[1.0]: https://github.com/jonahberg/the-blue-board/releases/tag/v1.0
