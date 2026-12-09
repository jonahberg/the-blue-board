-- 026: major_events — the rare, widely felt United disruptions the owner is emailed about, so he
-- can post about them while they are happening (docs/major-event-alerts.md).
--
-- APPLIED to production Dec 9 2026 (owner's approval Dec 9): the table exists with 0 rows, row level
-- security on, no policies and no anon or authenticated grants. To apply it anywhere else, use the
-- Supabase dashboard SQL editor (this repo keeps migrations in sql/, not supabase/migrations/).
-- Additive only: one new table, nothing that exists changes. Idempotent: safe
-- to re-run. The code deploys safely before this file is applied: the brief cron publishes as
-- before, and the major-event check sends nothing and logs one line saying sql/026 is not applied.
--
-- WRITER and READER: api/_major-event.ts (service role), queued by api/cron/brief.ts after each
-- newly published brief. When the brief matches the rule in src/lib/major-event.js (nationwide: far
-- fewer United flights in the air than usual; multi-hub: FAA ground stops at two or more United
-- hubs at once), the event that started within the last 36 hours is updated, or a new one is
-- inserted. The owner is emailed once per event, and once more if its level rises (multi-hub to
-- nationwide). A failed send leaves emailed_level null, so the next matching brief retries.
--
-- NO FOREIGN KEY to ops_briefs on purpose: the brief cron deletes briefs older than 90 days by id
-- (api/_brief-store.ts cleanupOldBriefs), and a reference here would make those deletes fail. The
-- brief ids are kept as plain numbers of the same type as ops_briefs.id.
--
-- RETENTION: keep everything (a handful of rows a year).
--
-- Posture (sql/017, sql/018, sql/022, sql/023): RLS on with NO policies, no anon/authenticated
-- grants. Only the service-role API reads or writes.
--
-- Verify after applying:
--   select count(*) from public.major_events;   -- returns 0
--
-- UNDO (forgets which events were emailed; the next matching brief would email again):
--   drop table if exists public.major_events;

create table if not exists public.major_events (
  id                 bigint generated always as identity primary key,
  -- When the first matching brief was published. An event is "open" for 36 hours from here: a
  -- matching brief after that starts a new event (and a new email).
  started_at         timestamptz not null,
  -- The latest matching brief's publish time.
  last_seen_at       timestamptz not null,
  -- The most severe level seen so far (src/lib/major-event.js MAJOR_EVENT_LEVELS).
  level              text not null check (level in ('multi-hub', 'nationwide')),
  -- ops_briefs.id of the brief that started the event (unique: one brief starts at most one event),
  -- and of the latest matching brief. Null only if the brief's id was not returned on insert.
  first_brief_id     bigint unique,
  last_brief_id      bigint,
  -- Why the level was reached: [{ rule, factIds, text }] (detectMajorEvent's reasons).
  reasons            jsonb not null default '[]'::jsonb check (jsonb_typeof(reasons) = 'array'),
  -- The level the owner was last emailed at, and when; null until a send succeeds.
  emailed_level      text check (emailed_level is null or emailed_level in ('multi-hub', 'nationwide')),
  emailed_at         timestamptz,
  -- Resend's id for the last owner email (null when Resend reported the key already used).
  resend_id          text check (resend_id is null or length(resend_id) <= 100),
  -- The subscriber alert DRAFT made for this event (Resend broadcast id), at most one per event.
  -- Never sent by code: the owner reviews and sends it in Resend.
  broadcast_draft_id text check (broadcast_draft_id is null or length(broadcast_draft_id) <= 100),
  created_at         timestamptz not null default now()
);

create index if not exists major_events_started_at_idx on public.major_events (started_at desc);

alter table public.major_events enable row level security;

-- Supabase's default privileges grant new public tables to anon/authenticated; RLS without a policy
-- already denies them every row, and this takes the grant away too (belt and braces).
revoke all on table public.major_events from public, anon, authenticated;

comment on table public.major_events is
  'Major United disruptions (src/lib/major-event.js) the owner is emailed about (api/_major-event.ts). One row per event; an event is open 36 hours from started_at.';
comment on column public.major_events.emailed_level is
  'Level of the last successful owner email. Null = not emailed yet (a failed send leaves it null so the next matching brief retries).';
comment on column public.major_events.broadcast_draft_id is
  'Resend broadcast id of the subscriber alert draft. Created at most once per event, never sent by code.';
