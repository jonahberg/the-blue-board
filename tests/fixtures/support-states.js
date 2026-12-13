/**
 * The support-status states every ask is checked in: one /api/support-status body per state, built by
 * the real allocation (src/lib/cover-a-day.js) from invented payments, for any moment `nowMs`.
 * "Dana R." is invented; every covered day here is hers, so a test can tell whether a surface names a
 * supporter.
 */

import { daysInMonth, supportStatusFromRows, zonedDate, zonedMidnightUtcMs } from '../../src/lib/cover-a-day.js';

export const DONOR = 'Dana R.';

let id = 1;
/** One payment of `days` × $17 at `paidAtMs`, under the invented name. */
function pay(days, paidAtMs) {
  return {
    id: id++,
    amount_cents: 1700 * days,
    currency: 'usd',
    paid_at: new Date(paidAtMs).toISOString(),
    refunded: false,
    amount_refunded_cents: 0,
    display_name: DONOR,
    hidden: false,
  };
}

/**
 * @param {number} nowMs
 * @returns {Array<{name: string, todayCovered: boolean | null, body: object}>} `todayCovered` is null
 *   when the status is unknown
 */
export function supportStates(nowMs) {
  const today = zonedDate(nowMs);
  const monthStart = zonedMidnightUtcMs(today.year, today.month, 1);
  const body = (rows) => supportStatusFromRows(rows, nowMs);
  const states = [
    { name: 'status unknown', todayCovered: null, body: { configured: false } },
    { name: 'today open', todayCovered: false, body: body([]) },
  ];
  // The 1st of the month has no earlier day in it.
  if (today.day > 1) states.push({ name: 'today open, an earlier day covered', todayCovered: false, body: body([pay(1, monthStart)]) });
  states.push(
    { name: 'today covered, tomorrow open', todayCovered: true, body: body([pay(1, nowMs)]) },
    { name: 'today covered, a later day open (3 days)', todayCovered: true, body: body([pay(3, nowMs)]) },
    { name: 'today covered, a later day open (20 days)', todayCovered: true, body: body([pay(20, nowMs)]) },
    { name: 'nothing open within a year', todayCovered: true, body: body([pay(400, nowMs)]) },
    { name: 'month full', todayCovered: true, body: body([pay(daysInMonth(today.year, today.month), monthStart)]) },
  );
  return states;
}
