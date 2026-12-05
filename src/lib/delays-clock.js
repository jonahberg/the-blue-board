// ═══ /delays — CLOCKS ═══
// The two things the /delays page needs on BOTH sides: the server writes its times on one named
// clock (src/lib/delays-page.js), and the page script (src/scripts/delays-page.ts) rewrites them
// onto the reader's own and re-judges the brief's age by the reader's clock, as the dashboard does
// (src/lib/brief-view.js). Kept apart from delays-page.js so the page script does not bundle the
// renderer and the brief's chip rules.
//
// DOM-free; tested in tests/delays-page.test.js.

import { BRIEF_STALE_AFTER_MS } from './brief-view.js';

/**
 * "4:35 PM EST", or with `withDate` "Nov 10, 4:35 PM EST": always with its zone, never a bare clock
 * (src/lib/time-format.js). The reader's zone unless `timeZone` names one. '' when it cannot be
 * formatted. Intl's narrow no-break space before AM/PM becomes a plain space; the page keeps a
 * time on one line with `whitespace-nowrap`.
 *
 * @param {number} atMs
 * @param {{timeZone?: string, withDate?: boolean}} [options]
 * @returns {string}
 */
export function formatDelaysClock(atMs, { timeZone, withDate = false } = {}) {
  if (!Number.isFinite(atMs)) return '';
  try {
    const zone = timeZone ? { timeZone } : {};
    const at = new Date(atMs);
    const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short', ...zone })
      .format(at)
      .replace(/[  ]/g, ' ');
    if (!withDate) return clock;
    // Joined by hand: ICU versions disagree on the joint ("Nov 10, 4:35 PM" vs "Nov 10 at 4:35 PM").
    return `${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...zone }).format(at)}, ${clock}`;
  } catch {
    return '';
  }
}

/**
 * True once a brief last checked at `checkedAtMs` is past the 30-minute rule at `nowMs`: the rule
 * api/brief.ts serves `stale` by and the dashboard re-applies on the visitor's clock. An unknown
 * time is not judged (false): the page only ever downgrades a time it printed.
 *
 * @param {number} checkedAtMs
 * @param {number} nowMs
 */
export function briefIsStaleAt(checkedAtMs, nowMs) {
  if (!Number.isFinite(checkedAtMs) || !Number.isFinite(nowMs)) return false;
  return nowMs - checkedAtMs > BRIEF_STALE_AFTER_MS;
}
