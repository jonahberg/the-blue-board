-- 027: record who asked for an email when United has a major disruption (Dec 2026).
--
-- NOT APPLIED. Apply it in the Supabase SQL editor (this repo keeps migrations in sql/, not
-- supabase/migrations/), ideally BEFORE deploying the release whose dashboard sends
-- `alerts: true`. Until it is applied, api/waitlist.ts still saves every signup (its upsert does
-- not name these columns); the follow-up alert update fails on them (PostgREST PGRST204, or
-- Postgres 42703), logs one warning naming this file, and that signup's yes is not recorded, so it
-- gets the ordinary welcome. The hourly job api/cron/sync-alert-list.ts answers 'unconfigured' and
-- logs one line naming this file.
--
-- WHY: every email ask now makes one promise, "Email me when United has a major disruption". The
-- signup endpoint is public, so it may only ENROL a brand-new address; it never changes an address
-- that was already on the list. Kept here as the source of truth (the Resend segment named by
-- RESEND_ALERTS_SEGMENT_ID is a copy of the enrolled rows, filled by the hourly job):
--   disruption_alerts               consent. true once a brand-new signup asked for disruption
--                                   emails (set by a separate update guarded by
--                                   disruption_alerts = false). Default false: nobody already on
--                                   the list is enrolled, and there is no backfill.
--   disruption_alerts_at            when that consent was given; null for everyone else.
--   disruption_alerts_requested_at  a PENDING, UNVERIFIED request, NOT CONSENT: an address that
--                                   was already on the list was submitted again with the flag
--                                   while disruption_alerts was false. Anyone can type anyone's
--                                   address into the form, so this never enrols the address, sends
--                                   it nothing and is not synced to Resend. It only records that
--                                   the request was made (the latest time), for the owner to act
--                                   on with a confirmation step if one is ever built.
--   disruption_alerts_synced_at     when api/cron/sync-alert-list.ts added this enrolled address to
--                                   the Resend alerts segment. Null means not yet: the job retries
--                                   it every hour until it succeeds.
-- A request without the flag (a client cached from before the change) writes none of them.
--
-- Adds four columns, touches no rows' other values, changes no constraint, index or policy (the
-- table has no anon access since sql/020; the service role writes through the API).
-- Idempotent: safe to re-run.
--
-- Check after applying (expect four rows; the boolean NOT NULL with default false):
--   select column_name, data_type, is_nullable, column_default
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'waitlist' and column_name like 'disruption_alerts%';
--
-- UNDO (drops the recorded answers):
--   alter table public.waitlist drop column if exists disruption_alerts_synced_at;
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
  add column if not exists disruption_alerts_synced_at timestamptz;
