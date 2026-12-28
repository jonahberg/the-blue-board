-- No visitor table. One counter per 15 minutes and finite category.
-- Public identifiers (flight number or registration) only for suspected automation.
create table public.board_traffic (
  bucket timestamptz not null,
  surface text not null check (length(surface) between 1 and 28),
  audience text not null check (length(audience) between 1 and 24),
  signal text not null check (length(signal) between 1 and 32),
  subject text not null default '' check (subject = '' or subject ~ '^(UA[0-9]{1,4}|N[0-9][A-Z0-9]{0,4})$'),
  hits bigint not null default 1,
  credits bigint not null default 0,
  primary key(bucket, surface, audience, signal, subject)
);
alter table public.board_traffic enable row level security;
revoke all on public.board_traffic from public, anon, authenticated;
grant select, insert, update, delete on public.board_traffic to service_role;

create function public.record_board_traffic(p_surface text, p_audience text, p_signal text,
  p_subject text default '', p_credits integer default 0)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.board_traffic as b(bucket, surface, audience, signal, subject, credits)
  values (date_bin('15 minutes', now(), timestamptz '2000-01-01 UTC'),
          p_surface, p_audience, p_signal, p_subject, greatest(p_credits,0))
  on conflict (bucket, surface, audience, signal, subject)
  do update set hits = b.hits + 1, credits = b.credits + excluded.credits;
  -- Bound cleanup work even after a long absence. No dependency on pg_cron.
  if random() < 0.01 then
    delete from public.board_traffic where ctid in (
      select ctid from public.board_traffic where bucket < now() - interval '7 days'
      order by bucket limit 500 for update skip locked
    );
  end if;
end;
$$;

-- Return one object, avoiding PostgREST's row cap. Limit the ranking separately.
create function public.board_traffic_report(p_hours integer default 48)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with recent as materialized (
    select * from public.board_traffic
    where bucket >= date_bin('15 minutes', now(), timestamptz '2000-01-01 UTC')
      - make_interval(hours => greatest(1, least(168,p_hours))) + interval '15 minutes'
  ), counters as (
    select bucket, surface, audience, signal, sum(hits) n, sum(credits) credits
    from recent group by 1,2,3,4
  ), ranked as (
    select subject, sum(hits) n, row_number() over (
      partition by left(subject,1) order by sum(hits) desc, subject
    ) pos from recent where subject <> '' group by subject
  )
  select jsonb_build_object(
    'counts', coalesce((select jsonb_agg(c) from counters c),'[]'::jsonb),
    'top', coalesce((select jsonb_agg(r order by pos) from ranked r where pos <= 8),'[]'::jsonb),
    'costs', coalesce((select jsonb_agg(jsonb_build_object('feature', feature,'usd', usd,'calls', calls))
       from public.feature_spend_daily where day = (now() at time zone 'utc')::date),'[]'::jsonb),
    'units', (select units from public.schedule_provider_spend where day = (now() at time zone 'utc')::date)
  );
$$;
revoke execute on function public.record_board_traffic(text,text,text,text,integer), public.board_traffic_report(integer)
  from public, anon, authenticated;
grant execute on function public.record_board_traffic(text,text,text,text,integer), public.board_traffic_report(integer)
  to service_role;
