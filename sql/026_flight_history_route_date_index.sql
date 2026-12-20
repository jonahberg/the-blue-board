-- 026: Nonstop comparisons read a direction and a bounded range of board dates.
-- Limit lock acquisition and execution time on the live flight archive.
-- No row, access-policy or privilege changes.
set local lock_timeout = '300ms';
set local statement_timeout = '3s';
create index if not exists flight_history_route_date_idx
  on public.flight_history (origin, dest, service_date);
