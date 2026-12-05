-- 027: record who asked for an email when United has a major disruption (Dec 2026).
--
-- NOT APPLIED. Apply it in the Supabase SQL editor (this repo keeps migrations in sql/, not
-- supabase/migrations/), ideally BEFORE deploying the release whose dashboard sends
-- `alerts: true`. Until it is applied, api/waitlist.ts finds the columns missing (PostgREST
-- PGRST204), saves the signup without the alert opt-in, and logs one warning naming this file;
-- those signups' yes is not recorded, so they get the ordinary welcome and are not added to the
-- Resend alerts segment.
--
-- WHY: every email ask now makes one promise, "Email me when United has a major disruption". The
-- signup's answer is a consent record, kept here as the source of truth (the Resend segment named
-- by RESEND_ALERTS_SEGMENT_ID is a copy of it):
--   disruption_alerts     true once the address asked for disruption emails. Default false:
--                         nobody already on the list is enrolled, and there is no backfill.
--   disruption_alerts_at  when that yes was last given (a repeat yes moves it to the new time);
--                         null for anyone who never said yes.
-- The API writes both only for a strict `alerts: true`; a request without the flag (a client
-- cached from before the change) leaves both as they are, so it can never turn a yes back to no.
--
-- Adds two columns, touches no rows' other values, changes no constraint, index or policy (the
-- table has no anon access since sql/020; the service role writes through the API).
-- Idempotent: safe to re-run.
--
-- Check after applying (expect the two rows; the boolean NOT NULL with default false):
--   select column_name, data_type, is_nullable, column_default
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'waitlist' and column_name like 'disruption_alerts%';
--
-- UNDO (drops the recorded answers):
--   alter table public.waitlist drop column if exists disruption_alerts_at;
--   alter table public.waitlist drop column if exists disruption_alerts;

alter table public.waitlist
  add column if not exists disruption_alerts boolean not null default false;

alter table public.waitlist
  add column if not exists disruption_alerts_at timestamptz;
