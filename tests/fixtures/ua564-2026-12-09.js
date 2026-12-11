// UA564, a two-leg flight number (ORD → IAH, then IAH → YYC), as the site's own public endpoints
// answered on Dec 9-10 2026. The first-time user test that found "the flight I clicked is not the
// flight I got" was run at 9:50 PM Pacific on Dec 9 (NOW_SEC): the Schedule tab's ORD departures
// for Thursday Dec 10 listed UA564 ORD → IAH at 05:45, and /flight/UA564 showed Wednesday's
// Houston → Calgary leg on aircraft N76523 instead.
//
// Sources (fetched 2026-12-10 06:08-06:12 UTC, plain GETs):
//   - ORD_IAH_DEC10_BOARD_ROW: GET /api/flight?ident=UA564 → leg.row (the ORD departures board row).
//   - archive rows: the same payload's history.rows (ORD → IAH: service_date, sched_dep, dep_at,
//     dep_basis, outcome, final) and tail.rows for N76523 (the IAH → YYC Dec 9 row, all fields);
//     arrival times, tails and the Dec 10 IAH → YYC schedule from
//     GET /api/flight-times?flight=UA564&from=ORD&dep=1796816700&officialFallback=0 and
//     GET /api/flight-times?flight=UA564&from=IAH&date=2026-12-10&officialFallback=0.
//   - UA564_SIGHTING: the live feed's last sighting of the number, shaped as reg_sightings stores
//     it. Its tail and route are N76523 IAH → YYC (the tail's archived leg); the times are that
//     leg's archived departure and arrival.
// Times in the archive are minutes since the epoch (sql/021); board times are seconds.

/** 2026-12-10T05:50:00Z: Dec 9, 9:50 PM Pacific, 11:50 PM in Chicago and Houston. */
export const NOW_SEC = 1796881800;

const archive = (r) => ({
  flight_no: 'UA564',
  status: null,
  airborne_at: null,
  aircraft_code: null,
  operator: null,
  last_seen: 0,
  ...r,
});

/** flight_history rows for UA564, newest first (the order /api/flight reads them in). */
export const UA564_HISTORY = Object.freeze([
  // Thursday's first leg: on the ORD board, not flown yet.
  archive({ service_date: '2026-12-10', origin: 'ORD', dest: 'IAH', sched_dep: 29948385, sched_arr: 29948561, dep_at: null, dep_basis: null, arr_at: null, arr_basis: null, outcome: 'unknown', final: false, registration: null }),
  // Thursday's second leg.
  archive({ service_date: '2026-12-10', origin: 'IAH', dest: 'YYC', sched_dep: 29948613, sched_arr: 29948883, dep_at: null, dep_basis: null, arr_at: null, arr_basis: null, outcome: 'unknown', final: false, registration: 'N77530' }),
  // Wednesday's legs, both flown.
  archive({ service_date: '2026-12-09', origin: 'IAH', dest: 'YYC', sched_dep: 29947173, sched_arr: 29947443, dep_at: 29947192, dep_basis: 'runway', arr_at: 29947438, arr_basis: 'estimate', outcome: 'operated', final: true, registration: 'N76523' }),
  archive({ service_date: '2026-12-09', origin: 'ORD', dest: 'IAH', sched_dep: 29946945, sched_arr: 29947121, dep_at: 29946947, dep_basis: 'gate', arr_at: 29947112, arr_basis: 'gate', outcome: 'operated', final: true, registration: 'N14524' }),
]);

/** The ORD departures board's row for Thursday's UA564 (no tail assigned yet; an A320 scheduled). */
export const ORD_IAH_DEC10_BOARD_ROW = Object.freeze({
  identification: { number: { default: 'UA564' } },
  status: { text: 'expected', live: false, generic: { status: { text: 'scheduled', diverted: false } } },
  time: { scheduled: { departure: 1796903100, arrival: 1796913660 }, real: {}, estimated: { arrival: 1796913120 } },
  airport: {
    origin: { code: { iata: 'ORD' }, name: 'ORD', info: { terminal: '1', gate: '' } },
    destination: { code: { iata: 'IAH' }, name: 'Houston', info: { terminal: 'C', gate: '' } },
  },
  aircraft: { model: { code: 'A320', text: 'Airbus A320' } },
  _source: { timeSource: { hasGateArr: true, hasGateDep: false, hasRunwayArr: true, hasRunwayDep: false, gateDistinctArr: false, gateDistinctDep: false } },
});

/** reg_sightings' record for UA564: Wednesday's Houston → Calgary aircraft. */
export const UA564_SIGHTING = Object.freeze({
  reg: 'N76523',
  origin: 'IAH',
  dest: 'YYC',
  airborneAtMs: 29947192 * 60000,
  seenAtMs: 29947438 * 60000,
  onGround: true,
});

/** The ORD departures board for Thursday Dec 10 (its hub day starts at midnight Chicago time). */
export const ORD_DEC10_DAY_START = 1796882400;
