-- One dated comparison for the public route guides. Read-only. Times in flight_history are UTC minutes.
-- Use the departure airport's local date, since some legs were filed by arrival day.
-- Replace the end date with the last complete service day for the next edition.
with bounds as (select date '2026-12-19' as last_day),
zones (code, zone) as (values
  ('DEN', 'America/Denver'),
  ('COS', 'America/Denver'),
  ('IAH', 'America/Chicago'),
  ('AUS', 'America/Chicago'),
  ('MKE', 'America/Chicago'),
  ('ORD', 'America/Chicago'),
  ('LGA', 'America/New_York'),
  ('IAD', 'America/New_York'),
  ('DCA', 'America/New_York'),
  ('EWR', 'America/New_York'),
  ('MCO', 'America/New_York'),
  ('BOS', 'America/New_York'),
  ('SAN', 'America/Los_Angeles'),
  ('LAS', 'America/Los_Angeles'),
  ('SFO', 'America/Los_Angeles'),
  ('LAX', 'America/Los_Angeles'),
  ('LHR', 'Europe/London'),
  ('GUM', 'Pacific/Guam'),
  ('NRT', 'Asia/Tokyo')),
ranked as (
  select origin, dest, flight_no, sched_dep, dep_at, dep_basis, outcome, aircraft_code,
         (to_timestamp(sched_dep::bigint * 60) at time zone zone) as local_dep,
         row_number() over (partition by origin,dest,flight_no,(to_timestamp(sched_dep::bigint * 60) at time zone zone)::date
                            order by last_seen desc, service_date desc) as copy
  from public.flight_history join zones on code = origin cross join bounds
  where service_date between last_day-29 and last_day+2 and sched_dep > 0
    and least(origin,dest) || greatest(origin,dest) in ('LGAORD', 'EWRORD', 'EWRMCO', 'DCAORD', 'LAXSFO', 'COSDEN', 'ORDSFO', 'IAHSFO', 'EWRSFO', 'IAHORD', 'DENORD', 'DENIAH', 'DENSFO', 'LAXORD', 'EWRLAX', 'EWRIAH', 'MKEORD', 'IAHLAX', 'DENLAX', 'BOSEWR', 'IADSFO', 'DENEWR', 'GUMNRT', 'NRTSFO', 'EWRLHR', 'SANSFO', 'LASSFO', 'AUSIAH')
    and flight_no ~ '^UA[1-9][0-9]{0,3}$'
), legs as (
  select origin,dest,local_dep,aircraft_code,
         outcome='canceled' as canceled, outcome='diverted' as diverted,
         case when outcome not in ('canceled','diverted') and dep_basis in ('gate','actual','runway') and dep_at > 0
              then dep_at-sched_dep end as delay,
         case when local_dep::time < time '09:00' then 0 when local_dep::time < time '12:00' then 1
              when local_dep::time < time '16:00' then 2 when local_dep::time < time '20:00' then 3 else 4 end as period,
         count(*) filter (where outcome not in ('canceled','canceled_unconfirmed','diverted'))
            over (partition by origin,dest,local_dep::date order by sched_dep
                  range between 90 following and unbounded following) as backups
  from ranked cross join bounds where copy=1 and local_dep::date between last_day-27 and last_day
), summary as (
  select origin,dest,period,count(*) n,count(delay) measured,
         count(*) filter (where delay <= 30) prompt,count(*) filter (where canceled) canceled,
         count(*) filter (where diverted) diverted, percentile_disc(0.5) within group(order by backups) later,
         count(*) filter(where backups=0) no_backup,
         count(distinct local_dep::date) days
    from legs group by origin,dest,period
)
select origin as f,dest as t, json_agg(array[period,n,measured,prompt,canceled,diverted,later,no_backup,days] order by period) as stats
from summary group by origin,dest order by origin,dest;
