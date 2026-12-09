-- 027: confirmed opt-in for "Email me when United has a major disruption" (Dec 2026).
--
-- APPLIED to production Dec 9 2026 (owner's approval Dec 9), before the release whose dashboard
-- sends `alerts: true` was deployed: seven columns and the index exist, and none of the 213 rows
-- then on the list was enrolled. To apply it anywhere else, use the Supabase SQL editor (this repo
-- keeps migrations in sql/, not supabase/migrations/). Where it is not applied, api/waitlist.ts
-- still saves every signup (its upsert names none of these columns); the request's follow-up update
-- fails on them (PostgREST PGRST204, or Postgres 42703) and logs one warning naming this file, so no
-- confirmation is sent; the hourly job
-- api/cron/sync-alert-list.ts says the same and does nothing.
--
-- THE MODEL. The public form never enrols anyone. A signup that asks (`alerts: true`) records the
-- request and is sent a confirmation email (at most one a day per address, within the site's daily
-- email cap; deferred to the hourly job when over it). Its link opens a page (/alerts/confirm) whose
-- button, a POST to api/alerts-confirm.ts, is the consent; opening the link alone confirms nothing. Only confirmed rows are copied to the Resend segment RESEND_ALERTS_SEGMENT_ID.
--
--   disruption_alerts                  CONFIRMED. true only once the button on the confirm page was
--                                      pressed within 14 days of the email being sent. Default false: nobody already on
--                                      the list is enrolled, and there is no backfill.
--   disruption_alerts_at               when it was confirmed.
--   disruption_alerts_requested_at     the last time the form asked for this address. It is a
--                                      request, not consent: anyone can type any address into the
--                                      form, so this enrols nothing and syncs nothing.
--   disruption_alerts_token_hash       the sha-256 (hex) of the newest confirmation token. The token
--                                      itself is only ever in the email. A newer confirmation replaces
--                                      it, so only the newest link works. Kept after confirming, so a
--                                      second press still answers "confirmed". Unique.
--   disruption_alerts_confirm_sent_at  when that confirmation email went out. Null with a recent
--                                      request means it is owed (over the daily cap, or the send
--                                      failed): the hourly job sends it.
--   disruption_alerts_synced_at        when the hourly job added the confirmed address to the Resend
--                                      segment. Null means not yet; the job retries every hour.
--   disruption_alerts_attempted_at     when the hourly job last tried this row and failed (a
--                                      confirmation send or a segment add); used only to order its
--                                      queues, so a row that keeps failing goes to the back.
-- A request without the flag (a client cached from before the change) writes none of them.
--
-- Adds seven columns and one unique partial index; touches no rows' other values, changes no
-- constraint or policy (the table has no anon access since sql/020; the service role writes through
-- the API). Idempotent: safe to re-run.
--
-- Check after applying (expect seven rows; the boolean NOT NULL with default false; and the index):
--   select column_name, data_type, is_nullable, column_default
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'waitlist' and column_name like 'disruption_alerts%';
--   select indexname, indexdef from pg_indexes
--    where schemaname = 'public' and tablename = 'waitlist' and indexname like '%token_hash%';
--
-- UNDO (drops the recorded requests and confirmations):
--   drop index if exists public.waitlist_disruption_alerts_token_hash_key;
--   alter table public.waitlist drop column if exists disruption_alerts_attempted_at;
--   alter table public.waitlist drop column if exists disruption_alerts_synced_at;
--   alter table public.waitlist drop column if exists disruption_alerts_confirm_sent_at;
--   alter table public.waitlist drop column if exists disruption_alerts_token_hash;
--   alter table public.waitlist drop column if exists disruption_alerts_requested_at;
--   alter table public.waitlist drop column if exists disruption_alerts_at;
--   alter table public.waitlist drop column if exists disruption_alerts;

alter table public.waitlist
  add column if not exists disruption_alerts boolean not null default false;

alter table public.waitlist
  add column if not exists disruption_alerts_at timestamptz;

alter table public.waitlist
  add column if not exists disruption_alerts_requested_at timestamptz;

alter table public.waitlist
  add column if not exists disruption_alerts_token_hash text;

alter table public.waitlist
  add column if not exists disruption_alerts_confirm_sent_at timestamptz;

alter table public.waitlist
  add column if not exists disruption_alerts_synced_at timestamptz;

alter table public.waitlist
  add column if not exists disruption_alerts_attempted_at timestamptz;

create unique index if not exists waitlist_disruption_alerts_token_hash_key
  on public.waitlist (disruption_alerts_token_hash)
  where disruption_alerts_token_hash is not null;
