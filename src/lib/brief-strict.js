// ═══ OPS BRIEF: THE STRICTER SECOND CHECK ═══
// Today's verifier (src/lib/brief-verify.js) pools everything the facts a sentence cites allow, and
// tests each number, time and name in the sentence against that pool on its own. So a sentence can
// give one airport's figures under another airport's name and pass, as long as it cites both facts.
// This pass reads a sentence airport by airport, for a brief that already passed today's check, and
// says which sentences it flags, each with a short stable code:
//
//   figure_wrong_airport  a number, time or percentage next to an airport's name that a cited fact
//                         about ANOTHER airport allows and no cited fact of this airport's own does
//                         ("Denver is at 58%" citing Denver's and Newark's on-time facts, when 58% is
//                         Newark's).
//   program_kind          "ground stop" next to an airport whose cited facts hold no ground stop, or
//                         "(ground) delay program" next to one whose facts hold no ground delay
//                         program: the two are not interchangeable. A kind said not to be there ("no
//                         ground stop", "neither … nor") is not a claim of one, and "ground stops or
//                         delay programs" needs either. The kind a fact holds is in its statement's own
//                         words: a possible program "a ground stop or ground delay program" holds both;
//                         a count across airports holds, for each, what it says beside that name.
//   program_state         words that say a program is over (OVER_WORDS: "lifted", "ended", "no
//                         longer", "cleared", "resumed", "moving again") next to an airport whose
//                         cited ground stop or ground delay program is in effect. Every such fact
//                         says "in effect": past its listed end at a hub the FAA still lists it, and
//                         the fact keeps it without its "until" time (brief-facts.js faaActiveFact;
//                         ":ended" in `material` only moves the change key). No fact says a program
//                         has ended, so the opposite (a program said to be in effect when its fact
//                         says it has ended) has nothing to be checked against. An end said for later
//                         or on a condition ("expected to be lifted", "until it is lifted") is not one.
//   yesterday_as_now      a hub's on-time figure, or the hub said to be behind, trailing, lowest or
//                         under a figure, where every on-time fact of that hub's own the sentence
//                         cites (otp.<HUB>) is marked `yesterday`, said as now: without "yesterday"
//                         or a past form the facts use (YESTERDAY_WORDS), or tied to now (NOW_WORDS,
//                         or a present "is at 45%", "is running behind"). After "the other hubs" the
//                         others' figure follows the fact's own `othersDay`: in the present tense
//                         only when theirs are today's or span both days. A sentence citing only the
//                         lowest-hub or soft-hubs fact (which carry no day mark) is not read.
//
// How a sentence is read (airportSegments): it is cut into stretches, one per airport named, at the
// last clause break (",", ";", ":", ".", " and ", " but ", " while ") before the next airport's
// name, or at the name itself when there is none; anything before the first airport goes with it.
// Airports in a list (nothing but ", ", " and ", " or ", " (also " between their names) share what
// follows: the figures ("New York JFK and LaGuardia … average 74 and 92 minutes") and the program
// words ("Ground delay programs hold flights into San Francisco and Denver" says one at each). A fact
// is ABOUT an airport when that airport is its own (its `hub`, or the code in its id: otp.EWR,
// cxl.EWR, wx.EWR, faa.active.EWR.gs, faa.planned.EWR) or its values name it. A figure fails when a
// cited fact about another airport allows it and no cited fact of this airport's own does; a fact
// with no airport of its own (a count across the hubs, the flights in the air) never makes a figure
// fail, so its own counts ("one of the seven hubs") may sit beside any airport, but it does not make
// another airport's figure this one's either. A sentence that names no airport is left to today's
// check, and so are the words inside a radio quote (an exact, attributed copy, or today's check would
// have dropped the sentence).
//
// Pure, small and fast: it runs inside the brief cron's time limit, on a handful of sentences. It
// changes nothing by itself: api/cron/brief.ts records what it says in the verifier report and, by
// default, acts on three of its codes in a model brief (brief-strict-act.js).

import { allowanceFromValues, claimFailure, emptyAllowance, normalizeText, scanClaims } from './brief-claims.js';
import { ON_TIME_GRACE_MIN } from './hub-health.js';

/** Where a stretch about one airport may end: the last of these before the next airport's name. */
const CLAUSE_BREAK_RE = /[,;:.!?](?=\s|$)|\s(?:and|but|while|whereas)\s/g;
/** Nothing but a list joiner between two airports' names: ", ", " and ", ", and ", " or ", " (also ". */
const LIST_JOINER_RE = /^\s*(?:,\s*)?(?:(?:and|or|&)\s+)?(?:\(\s*(?:also\s+)?)?$/i;
/** The claims this pass ties to an airport: numbers, percentages and clock times. */
const FIGURE_TYPES = new Set(['number', 'percent', 'time']);
/** Words naming the kind of an FAA program. "Delay program" alone is a ground delay program. */
const PROGRAM_KIND_WORDS = Object.freeze({
  ground_stop: /\bground[-\s]+stops?\b/gi,
  ground_delay_program: /\b(?:ground\s+)?delay\s+programs?\b/gi,
});
/** "Ground stops or delay programs": either kind, said together, is satisfied by either. */
const EITHER_KIND_RE = /\bground[-\s]+stops?\s+or\s+(?:ground\s+)?delay\s+programs?\b|\b(?:ground\s+)?delay\s+programs?\s+or\s+ground[-\s]+stops?\b/gi;
/** Words that say a program is over. */
const OVER_WORDS_RE = /\b(?:lifted|ended|no\s+longer|cleared|resumed|moving\s+again)\b/gi;
/** A ground stop or ground delay program in effect at the airport in its id (every such fact is in effect). */
const PROGRAM_IN_EFFECT_ID_RE = /^faa\.active\.([A-Z]{3})\.(?:gs|gdp)$/;
/** "Yesterday", and the past forms the on-time facts and the template use for a figure from yesterday's board. */
const YESTERDAY_WORDS_RE = /\b(?:yesterday|was|were|had|left|ran|trailed)\b/i;
/** Words that tie a figure to now. */
const NOW_WORDS_RE = /\b(?:so\s+far\s+today|right\s+now|currently|this\s+(?:morning|afternoon|evening)|at\s+the\s+moment)\b/i;
/** A hub's on-time standing in the present tense: "is at 45%", "is running behind", "is the lowest", "trails". */
const PRESENT_STANDING_RE = /\b(?:is|are)\s+(?:now\s+)?(?:at\s+\d|running\s+(?:behind|late|at)|trailing|lagging|behind|(?:under|below)\s+\d|(?:the\s+)?lowest)|\b(?:trails|lags)\b/i;
/** A hub said to be behind: behind, trailing, lagging, the lowest, under or below a figure. */
const BEHIND_WORDS_RE = /\b(?:behind|trail(?:s|ed|ing)?|lag(?:s|ged|ging)?|lowest)\b|\b(?:under|below)\s+\d/i;
/** Where a sentence turns to the other hubs as a group ("…, behind the other hubs, which ran normally"). */
const OTHER_HUBS_RE = /\b(?:the\s+)?(?:other|remaining)\s+(?:United\s+)?hubs\b/i;
/** The other hubs' figure or condition in the present tense. */
const OTHERS_PRESENT_RE = /\b(?:is|are)\s+(?:now\s+)?(?:at\s+\d|(?:running|normal|operating)\b)/i;
/** Words that put an end later or make it conditional ("expected to be lifted", "until it is lifted", "once"). */
const LATER_WORDS_RE = /\b(?:expect(?:s|ed)?|could|may|might|will|would|should|likely|once|until|when|if|after|before)\b/i;
/** Words that say something is not there: a program word after one, in its clause, is not a claim. */
const NEGATION_RE = /\b(?:no|not|none|neither|nor|without)\b|n't\b/i;
/** The airport code in the id of a fact about one airport. */
const OWN_AIRPORT_ID_RE = /^(?:faa\.(?:active|planned)|otp|cxl|wx)\.([A-Z]{3})(?:\.|$)/;

/**
 * @typedef {import('./brief-claims.js').Claim & {index: number}} PlacedClaim
 * @typedef {{codes: string[], names: PlacedClaim[]}} Place  an airport as a sentence names it
 * @typedef {Place & {start: number, text: string, members: Place[]}} Group  airports listed together, this one last
 * @typedef {Place & {start: number, end: number, text: string, figures: PlacedClaim[], group: Group}} Segment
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
  /** @type {Array<Omit<Segment, 'text'|'figures'|'group'> & {nameEnd: number, joined: boolean}>} */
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
    // Listed with the airport before it: nothing but a list joiner between the two names.
    const joined = Boolean(cur) && LIST_JOINER_RE.test(t.slice(cur?.nameEnd ?? 0, claim.index));
    open.push({ codes: [...claim.codes], names: [claim], start, end: t.length, nameEnd: claim.index + claim.raw.length, joined });
  }
  /** @type {Segment[]} */
  const segments = [];
  /** @type {Segment[]} airports listed just before this one, with no figure of their own */
  let listed = [];
  for (const { nameEnd, joined, ...s } of open) {
    if (!joined) listed = [];
    const figures = claims.filter((c) => FIGURE_TYPES.has(c.type) && c.index >= s.start && c.index < s.end);
    const members = [...listed, s].map((m) => ({ codes: m.codes, names: m.names }));
    const start = listed.length ? listed[0].start : s.start;
    const group = { start, text: t.slice(start, s.end), codes: members.flatMap((m) => m.codes), names: members.flatMap((m) => m.names), members };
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
 * Why the stricter check flags this sentence: the codes of the rules it fails, each once, in
 * the order above. Empty when it passes. Only for a sentence today's check passed with these facts.
 * @param {string} text
 * @param {string[]} factIds
 * @param {Map<string, any>} factIndex
 * @returns {string[]}
 */
export function strictSentenceReasons(text, factIds, factIndex) {
  const cited = [...new Set(Array.isArray(factIds) ? factIds : [])].map((id) => factIndex.get(id)).filter(Boolean);
  // A sentence citing a radio fact passed today's check only with its quotes exact copies of what was
  // heard, attributed: the words heard are reported, not claimed, so they are not read here either.
  let read = normalizeText(text);
  if (cited.some((f) => f.kind === 'radio')) read = read.replace(/"[^"]*"/g, (m) => ' '.repeat(m.length));
  const codes = new Set();
  for (const segment of airportSegments(read)) {
    if (figureWrongAirport(segment, cited)) codes.add('figure_wrong_airport');
    if (programKindUnsupported(segment, cited)) codes.add('program_kind');
    if (programSaidOver(segment, cited)) codes.add('program_state');
    if (yesterdayAsNow(segment, cited)) codes.add('yesterday_as_now');
  }
  return [...codes];
}

/** The clause a word at `index` sits in, up to the word: from the last clause break before it. */
function clauseBefore(text, index) {
  const before = text.slice(0, index);
  let from = 0;
  for (const m of before.matchAll(CLAUSE_BREAK_RE)) from = (m.index ?? 0) + m[0].length;
  return before.slice(from);
}

/**
 * The program kinds a fact holds for this airport, in its statement's words (FAA facts only). A fact
 * with no airport of its own ("2 FAA programs affect United hubs: a ground delay program for flights
 * into San Francisco and a ground stop for flights into Newark.") holds for each airport only what its
 * statement says beside that airport's name.
 * @param {any} fact
 * @param {Place} place
 */
function programKindsOf(fact, place) {
  if (fact.kind !== 'faa' && fact.kind !== 'faa_planned') return [];
  let statement = normalizeText(fact.statement || '');
  if (ownAirport(fact) === null) {
    statement = airportSegments(statement).filter((s) => s.codes.some((c) => place.codes.includes(c))).map((s) => s.group.text).join(' ');
  }
  return Object.entries(PROGRAM_KIND_WORDS).filter(([, re]) => new RegExp(re.source, 'i').test(statement)).map(([kind]) => kind);
}

/** Words saying a program is over (not denied) in a stretch whose airport has a cited program in effect. */
function programSaidOver(segment, cited) {
  const inEffect = cited.some((f) => segment.codes.includes(String(f.id).match(PROGRAM_IN_EFFECT_ID_RE)?.[1] ?? ''));
  return inEffect && [...segment.text.matchAll(OVER_WORDS_RE)].some((m) => {
    const clause = clauseBefore(segment.text, m.index ?? 0);
    return !NEGATION_RE.test(clause) && !LATER_WORDS_RE.test(clause);
  });
}

/** A hub's on-time figure or standing from yesterday's board, said as now (see the header). */
function yesterdayAsNow(segment, cited) {
  const onTime = cited.filter((f) => f.kind === 'otp' && typeof f.hub === 'string' && f.id === `otp.${f.hub}` && segment.codes.includes(f.hub));
  if (onTime.length === 0 || !onTime.every((f) => f.yesterday === true)) return false;
  const turn = segment.text.search(OTHER_HUBS_RE);
  const own = turn >= 0 ? segment.text.slice(0, turn) : segment.text;
  const others = turn >= 0 ? segment.text.slice(turn) : '';
  const ownEnd = segment.start + own.length;
  const allowed = emptyAllowance();
  for (const f of onTime) allowanceFromValues(f.values || [], allowed);
  const givesFigure = segment.figures.some((c) => c.type === 'percent' && c.index < ownEnd && allowed.percents.has(c.value));
  if (!givesFigure && !BEHIND_WORDS_RE.test(own)) return false;
  if (!YESTERDAY_WORDS_RE.test(segment.text) || NOW_WORDS_RE.test(own) || PRESENT_STANDING_RE.test(own)) return true;
  return onTime.some((f) => f.othersDay === 'yesterday') && (NOW_WORDS_RE.test(others) || OTHERS_PRESENT_RE.test(others));
}

/**
 * A program kind said (not denied) in this stretch that no cited fact about its airport holds; for
 * airports in a list, a kind said over the list that one of them does not hold.
 */
function programKindUnsupported(segment, cited) {
  const said = (text, re) => [...text.matchAll(re)].some((m) => !NEGATION_RE.test(clauseBefore(text, m.index ?? 0)));
  const unsupported = (text, place) => {
    const held = new Set(cited.filter((f) => isAbout(f, place)).flatMap((f) => programKindsOf(f, place)));
    // "Ground stops or delay programs" (the plan's own "a ground stop or ground delay program") needs
    // either kind; the words in it are not read again on their own.
    if (said(text, EITHER_KIND_RE) && held.size === 0) return true;
    const rest = text.replace(EITHER_KIND_RE, (m) => ' '.repeat(m.length));
    return Object.entries(PROGRAM_KIND_WORDS).some(([kind, re]) => !held.has(kind) && said(rest, re));
  };
  if (unsupported(segment.text, segment)) return true;
  return segment.group.members.length > 1 && segment.group.members.some((member) => unsupported(segment.group.text, member));
}

/** A figure in this stretch that a fact about another airport allows and no fact of this airport's own does. */
function figureWrongAirport(segment, cited) {
  if (segment.figures.length === 0) return false;
  // Facts about another airport, and not about this one (nor one listed with it): their figures are not this airport's.
  const elsewhere = cited.filter((f) => ownAirport(f) !== null && !isAbout(f, segment.group));
  if (elsewhere.length === 0) return false;
  const here = emptyAllowance();
  for (const f of cited) if (ownAirport(f) !== null && !elsewhere.includes(f)) factAllowance(f, here);
  const there = emptyAllowance();
  for (const f of elsewhere) factAllowance(f, there);
  return segment.figures.some((claim) => claimFailure(claim, here) !== null && claimFailure(claim, there) === null);
}

/**
 * The stricter check over a brief that today's check passed (as it will be published): the headline
 * against every fact the brief cites (as today's headline check reads it), each item and the traveler
 * note against their own facts. `wouldDrop` is how many sentences it flags (the name the stored
 * record keeps); nothing is dropped here (brief-strict-act.js acts on what it says).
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
