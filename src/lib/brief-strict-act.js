// ═══ OPS BRIEF: ACTING ON THE STRICTER SECOND CHECK ═══
// The stricter second check (brief-strict.js) flags sentences in a model brief today's verifier
// passed. With BRIEF_STRICT_CHECK unset, or any value but `shadow` and `off` (api/cron/brief.ts step
// 5a), the brief cron acts on what the codes in STRICT_ACTING_CODES flag, in a MODEL brief only
// (a template brief is never changed):
//   - a flagged item is removed;
//   - a flagged traveler note is removed (no note, as when the verifier drops one);
//   - a flagged headline becomes the headline buildTemplateBrief gives for the same facts, with the
//     facts it rests on; the items stay the model's, the source stays `model`. Its tone is the brief's
//     own: today's verifier sets a model brief's tone to computeTone(facts), the template's tone, so the
//     two never differ;
//   - with no item left, the template brief is published (`no_items_survived`, as when no item survives
//     today's check);
//   - then both checks run again on the brief that would be published. If today's verifier refuses it
//     or would publish anything different (a headline that rested on a removed item is one), or an
//     acting code still flags a sentence, the template brief is published (`strict_recheck_failed`).
// `program_state` is not in the list: the tests pin known wrong flags of that rule on true sentences
// (tests/brief-strict.test.js), so it only records.
//
// Pure: no model, database or network call, a handful of sentences read twice at most. The cron
// stores what was flagged before acting (`verifier.strict.reasons`) and what was done (`acted`).

import { strictCheckBrief } from './brief-strict.js';
import { buildTemplateBrief } from './brief-template.js';
import { verifyBrief } from './brief-verify.js';

/** The codes that act. Any other code the check raises (`program_state`) is only recorded. */
export const STRICT_ACTING_CODES = Object.freeze(['yesterday_as_now', 'figure_wrong_airport', 'program_kind']);

/** Why a brief that was acted on is not published: the template brief is, with this template reason. */
export const STRICT_RECHECK_FAILED = 'strict_recheck_failed';

/**
 * @typedef {import('./brief-template.js').Brief} Brief
 * @typedef {{headline: 'template'|null, items: number[], note: boolean, fellBack: boolean}} StrictActed
 * @typedef {{index: number, text: string, fact_ids: string[], reasons: string[]}} StrictDrop
 * @typedef {{
 *   check: {wouldDrop: number, reasons: Array<{where: string, code: string}>},
 *   acted: StrictActed,
 *   fallback: null|'no_items_survived'|'strict_recheck_failed',
 *   brief: Brief,
 *   dropped: StrictDrop[],
 *   headline: {reasons: string[], original: string}|null,
 *   note: string[]|null,
 * }} StrictActing
 */

/** What a visitor reads of a brief, for "would today's verifier publish anything different". */
const publishedText = (b) => JSON.stringify([b.headline, b.tone, b.items, b.traveler_note]);
const actingFlags = (reasons) => reasons.filter((r) => STRICT_ACTING_CODES.includes(r.code));

/**
 * The stricter check over a verified model brief, and what acting on it makes of it.
 * `brief` is the brief to publish when `fallback` is null (the one given, untouched, when nothing an
 * acting code flags); with a `fallback` the template brief is published instead. `dropped` lists the
 * items that are not published, by their place in the brief given: each flagged one with its codes
 * (`strict:<code>`), and on a failed second pass the rest with `strict_recheck_failed`.
 * @param {Brief} brief  a model brief verifyBrief passed, as it would be published
 * @param {Array<any>} facts
 * @returns {StrictActing}
 */
export function actOnStrictCheck(brief, facts) {
  const check = strictCheckBrief(brief, facts);
  const flags = actingFlags(check.reasons);
  const codesAt = (where) => flags.filter((r) => r.where === where).map((r) => `strict:${r.code}`);
  /** @type {StrictDrop[]} */
  const removed = [];
  brief.items.forEach((item, index) => {
    const reasons = codesAt(`items[${index}]`);
    if (reasons.length) removed.push({ index, text: item.text, fact_ids: item.fact_ids, reasons });
  });
  const headlineReasons = codesAt('headline');
  const noteReasons = brief.traveler_note ? codesAt('traveler_note') : [];
  /** @type {StrictActed} */
  const acted = { headline: headlineReasons.length ? 'template' : null, items: removed.map((d) => d.index), note: noteReasons.length > 0, fellBack: false };
  /** @type {StrictActing} */
  const out = {
    check, acted, fallback: null, brief, dropped: removed,
    headline: headlineReasons.length ? { reasons: headlineReasons, original: brief.headline } : null,
    note: noteReasons.length ? noteReasons : null,
  };
  if (flags.length === 0) return out;

  const items = brief.items.filter((_, i) => !acted.items.includes(i));
  if (items.length === 0) return { ...out, acted: { ...acted, fellBack: true }, fallback: 'no_items_survived' };

  const template = acted.headline ? buildTemplateBrief(facts) : null;
  /** @type {Brief} */
  const next = {
    headline: template ? template.headline : brief.headline,
    headline_fact_ids: template ? template.headline_fact_ids : brief.headline_fact_ids,
    tone: brief.tone,
    items,
    traveler_note: acted.note ? null : brief.traveler_note,
  };
  // Both checks again, on the brief that would be published.
  const again = verifyBrief({ headline: next.headline, tone: next.tone, items: next.items, traveler_note: next.traveler_note }, facts);
  const verified = again.ok && again.brief !== null && publishedText(again.brief) === publishedText(next);
  if (verified && actingFlags(strictCheckBrief(next, facts).reasons).length === 0) return { ...out, brief: next };
  const rest = items.map((item) => ({ index: brief.items.indexOf(item), text: item.text, fact_ids: item.fact_ids, reasons: [STRICT_RECHECK_FAILED] }));
  return {
    ...out,
    acted: { ...acted, fellBack: true },
    fallback: STRICT_RECHECK_FAILED,
    dropped: [...removed, ...rest].sort((a, b) => a.index - b.index),
  };
}

/**
 * The verifier report for what is published after acting (a new object): `itemsKept` and `dropped`
 * count the brief as published (the strict removals listed with their codes; with a fallback no item
 * of the model's is kept), and a swapped headline or removed note says so. The report as it was when
 * nothing acted.
 * @param {Record<string, any>} report  verifyBrief's report for the brief given to actOnStrictCheck
 * @param {StrictActing} acting
 * @returns {Record<string, any>}
 */
export function reportAfterActing(report, acting) {
  const { acted } = acting;
  if (!acted.headline && !acted.note && acted.items.length === 0 && !acted.fellBack) return report;
  return {
    ...report,
    itemsKept: acting.fallback ? 0 : acting.brief.items.length,
    dropped: [...report.dropped, ...acting.dropped],
    ...(acting.headline ? { headline: { status: 'replaced', reasons: acting.headline.reasons, original: acting.headline.original } } : {}),
    ...(acting.note ? { travelerNote: { status: 'dropped', reasons: acting.note } } : {}),
  };
}
