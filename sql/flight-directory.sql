-- Dated editorial sample. Each number must have operated on the route on at least
-- seven days in the past fortnight, including four with measured departure times.
-- Join the modal registration to public/data/fleet.json at build time. A model
-- code alone cannot distinguish e.g. a 777-200 from a 777-200ER.
with eligible as (
 select flight_no,origin,dest,mode() within group (order by registration) as code, count(*) as n,
 count(*) filter (where dep_basis in ('actual','gate') and sched_dep is not null) as timed
 from public.flight_history where service_date between current_date - 14 and current_date-1 and flight_no ~ '^UA[1-9][0-9]{0,3}$'
 and outcome='operated' and origin ~ '^[A-Z]{3}$' and dest ~ '^[A-Z]{3}$'
 group by 1,2,3 having count(*)>=7 and max(service_date)>=current_date-2
), ranked as (
 select *,row_number() over(partition by origin,dest order by timed desc,n desc,flight_no) as route_rank,
 row_number() over(partition by code order by timed desc,n desc,flight_no) as type_rank,
 row_number() over(partition by flight_no order by n desc,timed desc,origin,dest) as leg from eligible where timed>=4)
 select string_agg(flight_no||','||origin||','||dest||','||coalesce(code,''),';') as flights from (select * from ranked where leg=1 order by case when flight_no in ('UA1','UA929','UA310','UA5103') then 0 when type_rank<=6 or (route_rank<=3 and origin in ('ORD','DEN','EWR','IAH','LAX','SFO','IAD','NRT','GUM') and dest in ('ORD','DEN','EWR','IAH','LAX','SFO','IAD','NRT','GUM','LHR','BOS','AUS','COS','DCA','LAS','LGA','MCO')) then 1 else 2 end,route_rank,n desc,timed desc,flight_no limit 450) v;
