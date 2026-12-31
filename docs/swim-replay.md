# Testing United route plans and arrival estimates

This is an offline comparison. It adds no runtime dependency to the dashboard, runs no cron and sends no alerts. It uses the public, filtered [swimdump archive](https://github.com/kylemcdonald/swimdump) of TFMS R14 messages. The archive is independent of the FAA and unsuitable for operational decisions. Only aggregates belong in a report. Keep all raw deliveries, flight history and per-flight data outside the repository.

## Reproduce a window

Use Bash on Linux or macOS, Python 3.8+, Node 24 and the project's locked dependencies. Build [swimpack v1.0.0](https://github.com/kylemcdonald/swimpack/tree/v1.0.0) or verify its release checksum and put the executable on PATH. There is no SWIFT account requirement for the historical archive.

```bash
set -euo pipefail
bun install --frozen-lockfile
python3 scripts/swim-archive.py 2026-12-30T19:30Z 12 | node scripts/replay-swim.mjs -
```

The second argument counts UTC half-hours (1–48). Each frame can represent several GB uncompressed. The downloader checks the current monthly index, rejects declared gaps, verifies both byte counts, digests and the delivery count, then streams candidate batches from temporary storage. Rerun with a fresh index after a privacy-list update. A nonzero exit at either stage invalidates the entire window, even if a partial summary printed. For local decoded JSONL, pass file paths in receipt order instead of the dash. Each row is an array of receipt time in milliseconds, message properties and XML.

## What the counts mean

- The unit is a TFMS flight reference with a position. Only UAL operating callsigns qualify. United Express, ambiguous callsigns, conflicting airports, conflicting global flight identifiers and conflicting initial gate departure times are excluded from the tracked cohort. Identity conflicts are checked over the whole sample. This is retrospective selection.
- Geometry is an ordered modeled trajectory, separate from route text. The report distinguishes availability at the first observed position and by the last. Neither proves coverage before departure or a cleared route. A fresh process can miss a plan sent before the replay starts.
- A plan amendment can be a timing, altitude or other update. Compare consecutive geometries only on their common path to the same endpoint. Flag a candidate at 50 NM lateral separation, or 15 NM separation with at least 30 NM change in length. These are trial thresholds. A plan may include segments already flown. A flag alone establishes neither a reroute nor a cause.
- The seven mainland hubs are DEN, EWR, IAD, IAH, LAX, ORD and SFO. Use a position and source timestamp no older than two minutes, received by the prediction cutoff. The baseline reproduces the inbound distance/speed calculation in delay-risk.js with a 15-minute allowance. Both methods use archived positions, so this does not test the live FR24 feed or the full delay score.
- Compare the track landing estimate plus the airport's recent taxi-in time against that baseline. Use the first completed observation per reference, available by the cutoff, from the preceding two hours. Use the lower median of five or more observations, otherwise ten minutes. A control uses the same landing estimate plus 15 minutes. An absent or expired estimate, or one differing from direct travel time by more than 90 minutes, falls back to baseline. The last guard was added after finding a 14-hour outlier on a short flight.
- The landing-relative comparison uses explicit runwayArrival and gateArrival events. The arrival time used to define the cutoff is known only in hindsight. Each lead time has its own denominator. No test here measures whether an alert reached a passenger earlier than United.

## Compare against the board's history

Optionally pass `--history /private/path/history.json` before the input paths. Export the single JSON array from this read-only query. Change the starting instant for a different six-hour window. The additional 90 minutes admit flights scheduled late in the sample that reached the gate afterward. Data for recent flights can still be incomplete.

```sql
with params as (
  select (extract(epoch from timestamptz '2026-12-30 19:30Z') / 60)::int as first_min
)
select json_agg(json_build_array(flight_no, origin, dest, sched_dep, sched_arr, arr_at)
                order by arr_at, flight_no) as legs
from public.flight_history, params
where service_date between (to_timestamp(first_min * 60) at time zone 'UTC')::date - 2
                       and (to_timestamp(first_min * 60) at time zone 'UTC')::date + 1
  and arr_at between first_min and first_min + 449
  and operator = 'UAL' and flight_no ~ '^UA[0-9]{1,4}$'
  and outcome = 'operated' and arr_basis = 'gate'
  and sched_dep is not null and sched_arr is not null
  and dest in ('ORD','DEN','EWR','LAX','SFO','IAH','IAD');
```

Match the operating number and both airports with initial gate departure within 15 minutes of scheduled departure. Reject duplicate pairings in either direction. Evaluate at 60, 30 and 15 minutes before scheduled gate arrival when still airborne with fresh observations. A late arrival means at least 15 minutes past schedule. Track false alarms as well as detections. The cross-check scores the same predictions against an explicit TFMS gate event where available. The two sources can disagree substantially.

## Before a public release

Use the [private subscription check](swim-sample.md) to measure cold-start delivery and route availability separately from the historical replay.

1. Use an authorized [SWIFT subscription](https://portal.swim.faa.gov/) and a long-running compressed consumer. Verify the available public fields, receipt lag and behavior after an outage. Follow [SCDS usage and outage notices](https://www.faa.gov/sites/faa.gov/files/air_traffic/technology/swim/governance/SCDS-Guideline-Document_v1.1_09.11.2024) and enforce the [current LADD list](https://www.faa.gov/pilots/ladd) server-side before any display. This experiment is not a redistribution service.
2. Compare a selected flight's planned line and actual track separately. Use a clearly labeled fallback on missing, stale, conflicting or incomplete plans. No public map changes are wired here.
3. Validate arrivals across more days and weather conditions. Audit by airport, resolve gate-time disagreements and count changes that reverse within minutes. Keep forecasts separate from official gate times, boarding timers and notification triggers.
