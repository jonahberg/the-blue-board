# Major-event alerts

When United has a big, widely felt disruption, the site emails **the owner** a ready-to-paste post
built from the live ops brief, so he can post about it within minutes. The site's traffic jumps on
those days only when someone posts quickly. Nothing in this feature emails the public: the most it
does for subscribers is leave a **draft** in Resend that the owner reviews and sends himself.

| Piece | File |
|-------|------|
| The rule | `src/lib/major-event.js` |
| The posts (Reddit, short, forum) | `src/lib/event-post.js` |
| The owner email and the subscriber draft, as words | `src/lib/event-alert.js` |
| Detect, record, email | `api/_major-event.ts`, queued by `api/cron/brief.ts` |
| Manual test and draft | `POST /api/event-post` (`api/event-post.ts`) |
| Posts on any day | `scripts/event-post.mjs` |
| Table | `sql/026_major_events.sql` |

## What fires

The check runs on each **newly published** brief (the 10-minute brief cron; a brief that is only
re-confirmed does not run it). Both rules need the brief's tone to be **disrupted**.

- **Nationwide**: the brief's `air.normal` fact has a *disrupted* tone floor. Far fewer United
  flights are in the air than usual for the time of day: 45% or more short of what the day's
  schedule leads one to expect. A light-schedule or holiday reading has a calm or watch floor and
  never fires.
- **Multi-hub**: FAA **ground stops** in effect at **two or more distinct United hubs** at once.
  Ground delay programs and departure delays never count. A ground stop at an airport that is not a
  United hub never counts.

Nationwide outranks multi-hub. An ordinary "Disrupted" day (one hub under a ground stop or a ground
delay program) does not fire.

**One real event validates this rule.** On the stored production briefs from Nov 11 to Dec 5 2026,
the nationwide rule matched 20 briefs on Nov 13 and 5 on Nov 14 (the FAA's nationwide ground stop)
and no other day. The multi-hub rule matched 3 briefs on Nov 12 and 3 on Nov 13. The single-hub days
(Nov 23 O'Hare, Nov 29 San Francisco) and Thanksgiving (Nov 26) matched nothing. Treat the rule as a
first cut.

## The 36-hour rule and levels

A matching brief joins the event that **started within the last 36 hours**, or starts a new one.

- The owner is emailed **once per event**, at its level.
- If the level **rises** (multi-hub, then nationwide), he gets **exactly one more** email. A lower
  level later in the same event sends nothing.
- A **failed** send leaves the event unmarked, so the next matching brief (10 minutes later) tries
  again under the same Resend idempotency key (`major-event/<event id>/<level>`).
- A disruption still matching **36 hours after it started** counts as a new event and emails again.

## The email

Plain text and HTML, from `alerts@theblueboard.co`:

- what fired and why, in one or two sentences, and when the brief was published (Pacific Time);
- one line of advice: *Post while it is happening, then stay in the comments.*;
- the three posts in plain blocks that paste cleanly: a Reddit title and body, a short post of at
  most 280 characters, and a plain forum post. They are in the first person, say he built the site
  and that it is independent and not affiliated with United, quote the brief's own sentences
  without rewording them, and end with one link, `https://theblueboard.co/`;
- what happened to the subscriber draft.

It holds no traffic, donor or revenue figures.

**Recipients:** `EVENT_ALERT_TO` (comma-separated), else `SUPPORT_ALERT_TO`, else
`hello@theblueboard.co`.

## The subscriber draft

Only when **both** `RESEND_ALERTS_SEGMENT_ID` and `EMAIL_POSTAL_ADDRESS` are set, the check calls
Resend's broadcast **create** once per event: a **draft** (`send: false`) to that segment, built
from the brief, with the broadcast compliance footer (one-click unsubscribe, privacy link, postal
address). Its id is stored on the event and named in the owner email. **No code path sends it.**
A test fails if a send call for broadcasts appears in these files. To send it, open Resend →
Broadcasts, review the draft, and send it yourself. If either setting is unset, no draft is made and
the email says which one is missing.

## How subscribers reach the Resend segment

**Confirmed opt-in.** The sign-up form never adds anyone. A sign-up is added only after the person
presses "Yes, email me" on the page the confirmation email links to, and only confirmed addresses
reach the segment named by
`RESEND_ALERTS_SEGMENT_ID`, which is a copy of the consent stored in Supabase.

1. **The form** (`api/waitlist.ts`, "Email me when United has a major disruption"): for a new or an
   existing address alike, with an identical answer, it stamps `disruption_alerts_requested_at` and,
   unless the address already confirmed or got a confirmation in the last 24 hours, sends the
   confirmation email (`api/_alert-confirm.ts`) within the site's daily email cap. Over the cap or on
   a failed send, the confirmation stays owed. A flagged new sign-up gets only this email, not the
   welcome. The form makes no Resend contact call.
2. **The press** (`/alerts/confirm?t=…`, then `POST /api/alerts-confirm`): the email's link opens a
   static page that confirms nothing by itself, so a mail scanner or link previewer that opens it
   changes nothing (a GET to the API is refused). Its script takes the token out of the address bar,
   and its one button POSTs it; within 14 days of the email that sets `disruption_alerts = true` and
   `disruption_alerts_at` and goes to `/alerts/confirmed`. An old or unknown token goes to
   `/alerts/expired`. Confirming needs JavaScript (the page says so otherwise). Only the token's
   sha-256 is stored, and a newer confirmation replaces the older link.
3. **Hourly at :17** (`api/cron/sync-alert-list.ts`), two bounded parts:
   - **A.** sends owed confirmations (requested in the last 7 days, not confirmed, never sent), a few
     a run, within the same daily cap. Needs `RESEND_API_KEY`.
   - **B.** adds confirmed, unsynced rows to the segment, up to 20 a run, one a second (an existing
     Resend contact is only added; a contact is created only when Resend holds none; `unsubscribed`
     is never sent, so an unsubscribe in Resend stands). Success stamps `disruption_alerts_synced_at`;
     a failure is retried next hour; three in a row end the part.
   - In both parts a failure stamps `disruption_alerts_attempted_at`, and both read rows by it first
     (never tried first), so rows that keep failing go to the back instead of blocking the queue. Needs `RESEND_ALERTS_SEGMENT_ID`
     and a **full-access** `RESEND_API_KEY` (a sending-only key is refused by the contacts API).

Needs `sql/027_waitlist_disruption_alerts.sql` applied; until then the form saves sign-ups and sends
no confirmation, and the job answers `unconfigured`. `ALERT_LIST_SYNC=off` turns the job off. One log
line per run (`vercel logs`, search `alert-list-sync:`), counts only, never an address:

```
alert-list-sync: confirm sent=… failed=… waiting=… [deferred=…]; segment synced=… failed=… remaining=… [stopped=…]
alert-list-sync: skipped (reason)          off, no RESEND_API_KEY, or sql/027 not applied
```

The form logs `alert-confirm: sent | skipped | deferred | failed`, and the press
`alerts-confirm: confirmed | already confirmed | expired | unknown | failed`, never an address or token.

## Setup

1. **Apply the migration** `sql/026_major_events.sql` in the Supabase SQL editor. Until it is
   applied, the brief cron publishes as before, and a matching brief sends nothing and logs one line
   saying `sql/026` is not applied.
2. **Environment** (Vercel → Project → Settings → Environment Variables, Production):

   | Variable | Needed? | Meaning |
   |----------|---------|---------|
   | `RESEND_API_KEY` | already set | Without it the check is skipped. |
   | `EVENT_ALERT` | no | `0`, `off`, `false` or `no` turns the whole feature off. |
   | `EVENT_ALERT_TO` | no | Recipients (comma-separated). Falls back to `SUPPORT_ALERT_TO`, then `hello@theblueboard.co`. |
   | `RESEND_ALERTS_SEGMENT_ID` | for the draft and the subscriber sync | The Resend segment the subscriber draft is addressed to, which the hourly job fills with confirmed addresses (see above; documented in `.env.example`). |
   | `EMAIL_POSTAL_ADDRESS` | for the draft only | The postal address the compliance footer must show. |

3. **Deploy**, then prove delivery with the test below.

## Test after deploy

The test emails the owner a clearly labelled **TEST** built from the latest stored brief, whatever
its tone. It writes no event row and makes no draft. Each call sends a new email.

```sh
curl -sS -X POST "https://theblueboard.co/api/event-post?mode=test" \
  -H "Authorization: Bearer $CRON_SECRET"
# → {"status":"sent","mode":"test","briefId":…,"resendId":"…"}
```

To see the posts as JSON without emailing anyone, and whether the latest brief matches the rule:

```sh
curl -sS -X POST "https://theblueboard.co/api/event-post?mode=draft" \
  -H "Authorization: Bearer $CRON_SECRET"
```

`status` is `sent`, `ok`, `skipped` (switch off or no Resend key, with the reason), `no_brief`,
`unavailable` (503) or `failed` (502; the reason is in the function log, never in the response).

## Posts on any day

```sh
bun scripts/event-post.mjs                    # reads https://theblueboard.co/api/brief
bun scripts/event-post.mjs <url of an /api/brief>
```

It needs no secrets and prints the same three posts. If no brief is published it says so and exits 1.
If the brief is stale (not re-confirmed for 30 minutes) it says so first.

## Logs

One line per checked brief (`vercel logs`, search `major-event:`). Calm and watch briefs log nothing.

```
major-event: none brief=… tone=disrupted                       a disrupted brief that is not a major event
major-event: sent event=… level=… brief=… resend_id=… draft=…  emailed (draft: created, exists, missing, failed)
major-event: seen event=… level=… brief=… (emailed at …)       already emailed at this level
major-event: skipped (reason) …                                switch off, no key, no Supabase, a key in flight
major-event: skipped (sql/026_major_events.sql is not applied…) the migration is missing
major-event: failed (reason) …                                 retried on the next matching brief
```

The test endpoint logs `event-post: test sent …` or `event-post: test failed (reason) …`.

## Never in the way

The cron hands each new brief (a copy) to the check and does not wait for it: `waitUntil`, one
20-second budget for the whole chain, every Supabase query and Resend call bounded, cut to end
before the cron's 120-second deadline. A check that throws, rejects or hangs cannot delay, change or
fail the brief (tests in `tests/brief-cron.test.js`).

## Known limits

- One real event validates the thresholds.
- **A second copy is possible, a missed email is not.** Each attempt's Resend key names the event,
  the level and the brief, and only a confirmed send is recorded. If a send is accepted but the
  record of it cannot be written, the next matching brief sends again under its own key.
- The 36 hours count from the event's start, not from its last matching brief. A disruption that
  runs on matching briefs for more than 36 hours emails again as a new event.
- Two cron runs racing on the first matching brief could start two events. The cron runs every
  10 minutes, one run at a time in practice.
- Resend's broadcast create takes no idempotency key. If the draft is created but storing its id
  fails, a later email for the same event could create a second draft. The owner email names every
  draft id it creates.

## Turn it off or undo

- Off: set `EVENT_ALERT=off` and redeploy (or let the next deploy pick it up).
- Undo the table: `drop table if exists public.major_events;` (the next matching brief would email
  again).
