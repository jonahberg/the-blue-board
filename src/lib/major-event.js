/**
 * Major United disruptions: the rule that decides when a published ops brief is worth an email to
 * the owner (api/_major-event.ts), so he can post about it while it is happening.
 *
 * WHY SO NARROW. The site's traffic jumps only on a big, widely felt United disruption that the
 * owner posts about quickly. An ordinary "Disrupted" day (one hub under a ground stop or a ground
 * delay program) does not bring a crowd, so it must not fire. Two shapes do:
 *
 *   nationwide  the brief's `air.normal` fact carries a "disrupted" tone floor: far fewer United
 *               flights in the air than the day's schedule leads one to expect
 *               (src/lib/brief-facts.js BRIEF_AIRBORNE_DISRUPTED_PCT). A light-schedule or holiday
 *               reading has a calm or watch floor and never fires.
 *   multi-hub   the FAA has ground stops in effect at two or more distinct United hubs at once.
 *               Ground stops only: ground delay programs and departure delays never count, and a
 *               stop at an airport that is not a hub (its fact has no `hub`) never counts.
 *
 * Both require the brief's tone to be "disrupted". Nationwide outranks multi-hub.
 *
 * VALIDATION. Backtested on the stored production briefs from Nov 11 to Dec 5 2026. ONE real event
 * validates this rule: the FAA's nationwide ground stop of Nov 13 2026. The nationwide rule matched
 * 20 briefs on Nov 13 and 5 on Nov 14 and no other day; the multi-hub rule matched 3 briefs on
 * Nov 12 and 3 on Nov 13. Single-hub disrupted days (Nov 23 O'Hare, Nov 29 San Francisco) and the
 * Thanksgiving holiday (Nov 26, `air.normal` at watch) matched nothing. Treat the thresholds as a
 * first cut from one event, not as tuned.
 *
 * INPUT. The facts as buildBriefFacts makes them or as ops_briefs stores them (jsonb: a non-hub
 * fact's `hub` is missing, or null in some readers). It needs `toneFloor`, which the public
 * /api/brief response leaves out (publicFact), so detection runs on the stored row, never on the
 * public payload. Pure and DOM-free.
 */

import { BRIEF_AIRBORNE_DISRUPTED_PCT, isAirborneShortfallFact, isHubProgramFact } from './brief-facts.js';
import { airportDisplayName } from './brief-claims.js';

/** The levels, least to most severe. */
export const MAJOR_EVENT_LEVELS = /** @type {const} */ (['multi-hub', 'nationwide']);

/** How many distinct hubs under a ground stop at once make a multi-hub event. */
export const MULTI_HUB_MIN_STOPS = 2;

/**
 * 0 for anything that is not a level, then 1, 2 in MAJOR_EVENT_LEVELS order.
 * @param {unknown} level
 */
export function majorEventRank(level) {
  return MAJOR_EVENT_LEVELS.indexOf(/** @type {any} */ (level)) + 1;
}

/**
 * The more severe of two levels, or null when neither is one.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {'multi-hub'|'nationwide'|null}
 */
export function higherMajorEventLevel(a, b) {
  const best = majorEventRank(a) >= majorEventRank(b) ? a : b;
  return majorEventRank(best) > 0 ? /** @type {'multi-hub'|'nationwide'} */ (best) : null;
}

/**
 * The airborne shortfall fact at its most severe floor: far fewer United flights in the air than
 * usual, enough to make the brief "disrupted" on its own.
 * @param {any} fact
 */
export function isNationwideShortfall(fact) {
  return isAirborneShortfallFact(fact) && fact.toneFloor === 'disrupted';
}

/**
 * The United hubs under an FAA ground stop now, one entry per hub, sorted by hub code. Only
 * `faa.active.<HUB>.gs` facts that carry a hub (brief-facts.js isHubProgramFact, which also matches
 * delay programs, hence the suffix check).
 * @param {any[]} facts
 * @returns {Array<{hub: string, factId: string}>}
 */
export function hubGroundStops(facts) {
  /** @type {Map<string, string>} */
  const byHub = new Map();
  for (const fact of Array.isArray(facts) ? facts : []) {
    if (!fact || typeof fact !== 'object') continue;
    if (!isHubProgramFact(fact) || !String(fact.id).endsWith('.gs')) continue;
    if (!byHub.has(fact.hub)) byHub.set(fact.hub, fact.id);
  }
  return [...byHub.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([hub, factId]) => ({ hub, factId }));
}

/** "Newark (EWR)". */
function hubName(code) {
  const name = airportDisplayName(code);
  return name && name !== code ? `${name} (${code})` : code;
}

/** "A", "A and B", "A, B and C". */
function joinList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * @typedef {{ rule: 'nationwide'|'multi-hub', factIds: string[], text: string }} MajorEventReason
 * @typedef {{ level: 'multi-hub'|'nationwide', reasons: MajorEventReason[], hubs: string[] }} MajorEvent
 */

/**
 * Whether a published brief is a major event, and why. Null for every ordinary day.
 * @param {{ tone?: unknown, facts?: unknown } | null | undefined} brief  the brief's stored tone and facts
 * @returns {MajorEvent | null}
 */
export function detectMajorEvent(brief) {
  if (!brief || brief.tone !== 'disrupted' || !Array.isArray(brief.facts)) return null;
  const facts = brief.facts.filter((f) => f && typeof f === 'object');

  /** @type {MajorEventReason[]} */
  const reasons = [];
  const shortfall = facts.find(isNationwideShortfall);
  if (shortfall) {
    reasons.push({
      rule: 'nationwide',
      factIds: [String(shortfall.id)],
      text: `Far fewer United flights are in the air than usual for this time of day: ${BRIEF_AIRBORNE_DISRUPTED_PCT}% or more short of the expected count.`,
    });
  }
  const stops = hubGroundStops(facts);
  if (stops.length >= MULTI_HUB_MIN_STOPS) {
    reasons.push({
      rule: 'multi-hub',
      factIds: stops.map((s) => s.factId),
      text: `The FAA has ground stops in effect at ${stops.length} United hubs at once: ${joinList(stops.map((s) => hubName(s.hub)))}.`,
    });
  }
  if (!reasons.length) return null;
  return { level: shortfall ? 'nationwide' : 'multi-hub', reasons, hubs: stops.map((s) => s.hub) };
}
