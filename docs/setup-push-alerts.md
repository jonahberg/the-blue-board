# Owner setup: background push alerts

> **STATUS: COMPLETED 2026-07-09.** All steps below were performed and verified live: VAPID keys
> generated and set in Vercel Production (`WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`,
> `WEB_PUSH_CONTACT=mailto:hello@theblueboard.co`), `sql/014` applied with RLS verified default-deny,
> and `GET /api/push-subscribe` returns `configured:true` in production. This document is retained as
> the runbook for key rotation or re-setup on a new deployment — do not re-run it as if pending.

Background flight-watch alerts let The Blue Board notify a user about a watched flight's status,
gate, or equipment change **even after they close the tab**. This rides on the Web Push standard
(VAPID + `web-push`), a Supabase table of subscriptions, and a 5-minute diff cron.

Until the three env vars and the table below exist, the feature **degrades gracefully**: the
dashboard keeps doing today's in-tab notifications and shows the honest copy *"Background alerts:
not yet enabled on this deployment."* Nothing errors. These are one-time owner actions.

## Checklist

1. **Generate a VAPID key pair** (local, one-time):

   ```sh
   bunx web-push generate-vapid-keys
   ```

   It prints a `Public Key` and a `Private Key`.

2. **Set three env vars in Vercel** (Project → Settings → Environment Variables, Production):

   | Variable | Value |
   |----------|-------|
   | `WEB_PUSH_VAPID_PUBLIC_KEY` | the generated Public Key |
   | `WEB_PUSH_VAPID_PRIVATE_KEY` | the generated Private Key |
   | `WEB_PUSH_CONTACT` | a contact URL the push services can reach you at, e.g. `mailto:hello@theblueboard.co` |

   (Supabase must also already be configured — `NEXT_PUBLIC_SUPABASE_URL` +
   `SUPABASE_SERVICE_ROLE_KEY` — which it is for the schedule/waitlist features.)

3. **Run the migration** `sql/014_watch_subscriptions.sql` in the Supabase SQL editor (or via the
   Supabase MCP). It creates the `watch_subscriptions` table with RLS enabled and a single
   service-role policy — no anon access. The file's trailing comment has the verification queries.

4. **Confirm the cron is wired** — `vercel.json` already contains:

   ```json
   { "path": "/api/cron/watch-alerts", "schedule": "2,7,12,17,22,27,32,37,42,47,52,57 * * * *" }
   ```

   (Added with this feature; no action needed beyond confirming it survived the deploy.)

5. **Redeploy.** On the next deploy the dashboard's `GET /api/push-subscribe` starts returning
   `configured: true` with the public key, the client begins registering push subscriptions when
   users watch flights with notifications granted, and the cron begins delivering alerts.

## Privacy note

The `watch_subscriptions` table stores only the browser's push endpoint, the two client encryption
keys the push service requires, and the watched flight numbers. No emails, no user identifiers.
A subscription is deleted on unsubscribe (removing the last watched flight, or Clear all; the browser
ends its own subscription at once and, until the server settles the request, sends it again on each
visit for up to 30 days: src/lib/push-delete.js), when the push service says its address no longer exists,
or when its count of failed sends reaches 3 on a send that cannot work for it
(src/lib/push-failure.js, api/cron/watch-alerts.ts). A send that cannot work adds 1 to the count.
A failure that passes, such as a busy push service, sets the count to 1 if it was 0 and otherwise
neither adds to it nor resets it, and never deletes the subscription. The count goes back to 0 on
any run that stores a change for the subscription without a failed send (a delivered alert
included), and whenever the browser sends its watch list again (it does on every add or remove).
So it takes three sends that cannot work with no such reset between them, or two after a failure
that passes; a subscription the earlier version had already counted two or more failures against
goes on the first. Alerts are and stay **free** — there is no paywall on this path.
