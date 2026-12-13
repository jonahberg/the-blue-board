// ═══ OPS BRIEF: THE STRICTER SECOND CHECK ═══
// Today's verifier (src/lib/brief-verify.js) pools everything the facts a sentence cites allow, and
// tests each number, time and name in the sentence against that pool on its own. So a sentence can
// give one airport's figures under another airport's name and pass, as long as it cites both facts.
// This pass reads a sentence airport by airport, for a brief that already passed today's check, and
// says which sentences it would also drop, each with a short stable code:
//
//   figure_wrong_airport  a number, time or percentage next to an airport's name is allowed only by
//                         facts about OTHER airports ("Denver is at 58%" citing Denver's and Newark's
//                         on-time facts, when 58% is Newark's).
//
// How a sentence is read (airportSegments): it is cut into stretches, one per airport named, at the
// last clause break (",", ";", ":", ".", " and ", " but ", " while ") before the next airport's
// name, or at the name itself when there is none; anything before the first airport goes with it. An
// airport listed with no figure of its own ("New York JFK and LaGuardia … average 74 and 92 minutes")
// shares the figures that follow. A fact is ABOUT an airport when that airport is its own (its `hub`,
// or the code in its id: otp.EWR, cxl.EWR, wx.EWR, faa.active.EWR.gs, faa.planned.EWR) or its values
// name it; a fact with no airport of its own (a count across the hubs, the flights in the air) is
// about none, and its figures may sit beside any airport. A sentence that names no airport is left
// to today's check.
//
// Pure, small and fast: it runs inside the brief cron's time limit, on a handful of sentences. It
// changes nothing by itself: api/cron/brief.ts records what it says in the verifier report.

import { allowanceFromValues, claimFailure, emptyAllowance, normalizeText, scanClaims } from './brief-claims.js';
import { ON_TIME_GRACE_MIN } from './hub-health.js';

/** Where a stretch about one airport may end: the last of these before the next airport's name. */
const CLAUSE_BREAK_RE = /[,;:.!?](?=\s|$)|\s(?:and|but|while|whereas)\s/g;
/** The claims this pass ties to an airport: numbers, percentages and clock times. */
const FIGURE_TYPES = new Set(['number', 'percent', 'time']);
/** The airport code in the id of a fact about one airport. */
const OWN_AIRPORT_ID_RE = /^(?:faa\.(?:active|planned)|otp|cxl|wx)\.([A-Z]{3})(?:\.|$)/;

/**
 * @typedef {import('./brief-claims.js').Claim & {index: number}} PlacedClaim
 * @typedef {{codes: string[], names: PlacedClaim[]}} Place  an airport as a sentence names it
 * @typedef {Place & {start: number, end: number, text: string, figures: PlacedClaim[], group: Place}} Segment
 */

/**
 * The airport a fact is about by its own fields: its `hub`, else the code in its id. Null for a fact
 * about no single airport (otp.floor, otp.soft, faa.active.count, air.*, net.*).
 * @param {{id?: string, hub?: string}} fact
 * @returns {string|null}
 */
export function ownAirport(fact) {
  if (typeof fact?.hub === 'string' && fact.hub) return fact.hub;
  const m = String(fact?.id ?? '').match(OWN_AIRPORT_ID_RE);
  return m ? m[1] : null;
}

/** True when this fact is about the place: its own airport is one the place can mean, or its values name it. */
function isAbout(fact, place) {
  const own = ownAirport(fact);
  if (own && place.codes.includes(own)) return true;
  const allowed = allowanceFromValues(fact.values || []);
  return place.names.some((name) => claimFailure(name, allowed) === null);
}

/**
 * A sentence cut into stretches, one per airport it names, in order (see the header).
 * @param {string} text
 * @returns {Segment[]}
 */
export function airportSegments(text) {
  const t = normalizeText(text);
  const claims = scanClaims(t).sort((a, b) => a.index - b.index);
  /** @type {Array<Omit<Segment, 'text'|'figures'|'group'> & {nameEnd: number}>} */
  const open = [];
  for (const claim of claims) {
    if (claim.type !== 'airport') continue;
    const cur = open[open.length - 1];
    // The same airport again, or a narrower name for it ("Houston (IAH)"): one stretch.
    if (cur && claim.codes.every((c) => cur.codes.includes(c))) {
      cur.codes = [...claim.codes];
      cur.names.push(claim);
      cur.nameEnd = claim.index + claim.raw.length;
      continue;
    }
    let start = 0;
    if (cur) {
      start = claim.index;
      for (const m of t.slice(cur.nameEnd, claim.index).matchAll(CLAUSE_BREAK_RE)) start = cur.nameEnd + (m.index ?? 0);
      cur.end = start;
    }
    open.push({ codes: [...claim.codes], names: [claim], start, end: t.length, nameEnd: claim.index + claim.raw.length });
  }
  /** @type {Segment[]} */
  const segments = [];
  /** @type {Segment[]} airports listed just before, with no figure of their own */
  let listed = [];
  for (const { nameEnd, ...s } of open) {
    const figures = claims.filter((c) => FIGURE_TYPES.has(c.type) && c.index >= s.start && c.index < s.end);
    const group = { codes: [...listed.flatMap((l) => l.codes), ...s.codes], names: [...listed.flatMap((l) => l.names), ...s.names] };
    const segment = { ...s, text: t.slice(s.start, s.end), figures, group };
    segments.push(segment);
    listed = figures.length ? [] : [...listed, segment];
  }
  return segments;
}

/** What one fact allows, as today's check reads it (an on-time fact also allows its definition). */
function factAllowance(fact, into) {
  allowanceFromValues(fact.values || [], into);
  if (fact.kind === 'otp') allowanceFromValues([`${ON_TIME_GRACE_MIN} minutes`], into);
  return into;
}

/**
 * Why the stricter check would drop this sentence: the codes of the rules it fails, each once, in
 * the order above. Empty when it passes. Only for a sentence today's check passed with these facts.
 * @param {string} text
 * @param {string[]} factIds
 * @param {Map<string, any>} factIndex
 * @returns {string[]}
 */
export function strictSentenceReasons(text, factIds, factIndex) {
  const cited = [...new Set(Array.isArray(factIds) ? factIds : [])].map((id) => factIndex.get(id)).filter(Boolean);
  const codes = new Set();
  for (const segment of airportSegments(text)) {
    if (figureWrongAirport(segment, cited)) codes.add('figure_wrong_airport');
  }
  return [...codes];
}

/** A figure in this stretch that only facts about other airports allow. */
function figureWrongAirport(segment, cited) {
  if (segment.figures.length === 0) return false;
  // Facts about another airport, and not about this one (nor one listed with it): their figures are not this airport's.
  const elsewhere = cited.filter((f) => ownAirport(f) !== null && !isAbout(f, segment.group));
  if (elsewhere.length === 0) return false;
  const allowed = emptyAllowance();
  for (const f of cited) if (!elsewhere.includes(f)) factAllowance(f, allowed);
  return segment.figures.some((claim) => claimFailure(claim, allowed) !== null);
}

/**
 * The stricter check over a brief that today's check passed (as it will be published): the headline
 * against every fact the brief cites (as today's headline check reads it), each item and the traveler
 * note against their own facts.
 * @param {{headline?: string, headline_fact_ids?: string[], items?: Array<{text: string, fact_ids: string[]}>,
 *   traveler_note?: {text: string, fact_ids: string[]}|null}} brief
 * @param {Array<any>} facts
 * @returns {{wouldDrop: number, reasons: Array<{where: string, code: string}>}}
 */
export function strictCheckBrief(brief, facts) {
  const factIndex = new Map((Array.isArray(facts) ? facts : []).map((f) => [f.id, f]));
  const items = Array.isArray(brief?.items) ? brief.items : [];
  const union = [...new Set([...items.flatMap((i) => i.fact_ids || []), ...(brief?.headline_fact_ids || [])])];
  /** @type {Array<[string, string, string[]]>} */
  const sentences = [
    ['headline', String(brief?.headline ?? ''), union],
    ...items.map((item, i) => /** @type {[string, string, string[]]} */ ([`items[${i}]`, item.text, item.fact_ids])),
    ...(brief?.traveler_note ? [/** @type {[string, string, string[]]} */ (['traveler_note', brief.traveler_note.text, brief.traveler_note.fact_ids])] : []),
  ];
  const reasons = [];
  let wouldDrop = 0;
  for (const [where, text, ids] of sentences) {
    const codes = strictSentenceReasons(text, ids, factIndex);
    if (codes.length) wouldDrop += 1;
    for (const code of codes) reasons.push({ where, code });
  }
  return { wouldDrop, reasons };
}
