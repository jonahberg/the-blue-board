// ═══ OPS BRIEF: THE VERIFIER ═══
// Deterministic. Nothing the model writes reaches a visitor until this has checked it against the
// facts it was given:
//
//   1. Shape. The JSON must be exactly { headline, tone, items, traveler_note } with the right types.
//      Anything else is not a brief, and the template is published instead.
//   2. Every item cites at least one fact, and every id it cites exists.
//   3. Every claim in an item's text — clock time, percentage, number (digits or words), flight
//      number, runway, airport code or name, cause — must appear in the `values` of the facts THAT
//      ITEM cites (src/lib/brief-claims.js measures both sides with one extractor). An item that
//      fails any check is dropped, and the report says why.
//   4. Items may not speak as United ("we", "our"), and an item citing a PLANNED or POSSIBLE FAA
//      program must say so ("possible", "not in effect", "could"…): prompt rule 2, made checkable.
//      An item citing a "radio" fact must attribute it to what was heard ("tower", "controllers",
//      "on frequency"…): prompt rule 7, made checkable. A radio observation's own words are
//      untrusted and never in `values`: they may appear only as an EXACT double-quoted copy of the
//      fact's sanitized `quote`, preceded in the same clause by a radio attribution ("tower",
//      "approach", "ATC", "heard on frequency"…). Any other quoted text in a radio item, a partial
//      or altered quote, or an unattributed one drops the item. Markup or a URL drops any item.
//   5. The headline is checked against the union of the SURVIVING items' facts. A headline that
//      fails (or runs past 14 words, or says the operation is calm, smooth, quiet or "running
//      normally" while the computed tone is not calm, or on a calm day with one hub impaired does
//      not name that hub, or calls the operation calm before naming it) is replaced with the
//      template headline, never published. Past 12 words (prompt rule 3) it is kept with a warning.
//   6. The traveler note is checked like an item, and only survives when an FAA ground stop or
//      ground delay program is in effect at a United hub, or the final tone is "disrupted"
//      (travelerNoteAllowed).
//   7. Tone is computed from the facts (computeTone) and overrides the model's when they differ.
//
// If no item survives, the result is not ok and the caller publishes the template brief.

import { BRIEF_HUBS, airportForms, allowanceFromValues, claimFailure, emptyAllowance, extractClaims, normalizeText } from './brief-claims.js';
import {
  allHubsHealthy, computeTone, hubsWithProblems, impairedHubs, isAirborneShortfallFact, isNonHubProgramFact, programAirport,
  travelerNoteAllowed,
} from './brief-facts.js';
import { ON_TIME_GRACE_MIN } from './hub-health.js';
import { buildTemplateBrief, templateHeadline } from './brief-template.js';
import { readBriefResponse } from './brief-prompt.js';

export const BRIEF_MAX_ITEMS = 4;
const MAX_TEXT_CHARS = 400;
const MAX_HEADLINE_CHARS = 160;
const MAX_HEADLINE_WORDS = 14;
const SOFT_HEADLINE_WORDS = 12;
const MAX_FACT_IDS = 8;
const TONES = new Set(['calm', 'watch', 'disrupted']);

const JARGON_RE = /\b(GDP|GS|IFR|LIFR|MVFR|VFR|IMC|VMC|TMI|AFP|EDCT|MIT|SWAP|IROPS|OTP|ATCSCC)\b/;
const FIRST_PERSON_RE = /\b(?:[Ww]e|[Ww]e're|[Ww]e've|[Oo]ur|[Oo]urs|us)\b/;
const EMOJI_RE = /\p{Extended_Pictographic}/u;
/** Words that attribute a claim to air traffic control audio rather than to the FAA. */
const RADIO_ATTRIBUTION_RE = /\b(?:heard|radio|frequenc(?:y|ies)|tower|controllers?|pilots?|crews?|approach\s+control|ground\s+control|air\s+traffic\s+control|ATC|Enhanced\s+Radar|transmissions?)\b/i;
/** The stricter attribution a radio QUOTE must follow, in its own clause. */
const QUOTE_ATTRIBUTION_RE = /\b(?:heard|radio|frequenc(?:y|ies)|tower|controllers?|approach(?:\s+control)?|ground\s+control|air\s+traffic\s+control|ATC|transmissions?)\b/i;
/** Markup or a link in model text: never published. */
const MARKUP_RE = /<[^>]{0,200}>|<\/?[a-z]|[a-z][a-z0-9+.-]*:\/\/|\bwww\./i;
/** A headline saying the operation is calm: replaced whenever the computed tone is not calm. */
const CALM_HEADLINE_RE = /\b(?:calm|calmly|smooth|smoothly|quiet|quietly)\b|\b(?:running|run|runs|operating|operate|operates)\s+normally\b|\bhubs?,?\s+(?:which\s+)?(?:are|is|look|looks|remain|remains|stay|stays|seem|seems)\s+(?:running\s+|operating\s+)?(?:steady|fine|normal|ok|okay|on\s+track)\b/i;
/** "the other hubs are running normally": the rest of the hubs, after the problem has been named. */
const OTHER_HUBS_NORMAL_RE = /\b(?:the\s+)?(?:other|remaining)\s+(?:United\s+)?hubs,?\s+(?:which\s+)?(?:are|look|remain|stay|run|seem)\s+(?:running\s+|operating\s+)?(?:normally|normal|smoothly|calm|steady|fine)\b/gi;
/** True when the text names this airport by any of its forms. */
function namesAirport(text, code) {
  return extractClaims(text).some((c) => c.type === 'airport' && c.codes.includes(code));
}
/** Words that say how United's operation is doing, which a headline must lead with (see below). */
const CONDITION_RE = /\b(?:United|United's|hubs?|calm|calmly|smooth|smoothly|quiet|quietly|normal|normally)\b/i;
/**
 * Words naming a ground stop or delay program. On a calm day with no hub problem none is at a hub;
 * since Nov 22 2026 one hub's delay program can be in effect on a calm day (computeTone), so then
 * only the airports away from the hubs count (nonHubLeadReason).
 */
const PROGRAM_WORDS_RE = /\b(?:ground\s+stops?|ground\s+delays?|delay\s+programs?|FAA\s+programs?|programs?|delays?|holding|held)\b/i;

/** Words that put a headline in the future: a possible program, tomorrow. */
const LATER_WORDS_RE = /\b(?:tomorrow|possible|possibly|may|might|could|planned|plans?|expects?|expected|likely)\b/i;

/**
 * Why a calm headline leads with something only possible tomorrow, or null (Nov 12 2026: "FAA
 * action is possible at Newark tomorrow; none is in effect." on a night nothing was wrong). It does
 * when a future word, or an airport only tomorrow's possible programs name, comes before anything
 * about now: United's condition, or an airport a present fact names.
 * @param {string} headline  normalized
 * @param {'calm'|'watch'|'disrupted'} tone
 * @param {Array<import('./brief-facts.js').BriefFact>} facts
 * @returns {string|null}
 */
export function tomorrowLeadReason(headline, tone, facts) {
  if (tone !== 'calm') return null;
  const later = facts.filter((f) => f.later === true);
  if (later.length === 0) return null;
  const present = facts.filter((f) => f.kind !== 'faa_planned');
  const presentCodes = new Set(present.flatMap((f) => (f.values || []).flatMap((v) => extractClaims(String(v)).filter((c) => c.type === 'airport').flatMap((c) => c.codes))));
  let laterAt = Infinity;
  let nowAt = Infinity;
  const first = (re) => { const m = headline.match(re); return m && m.index !== undefined ? m.index : Infinity; };
  laterAt = first(LATER_WORDS_RE);
  nowAt = first(CONDITION_RE);
  // Airports, by position: one a present fact names is "now"; one only tomorrow's names is not.
  const state = { work: headline };
  for (const claim of extractClaims(headline)) {
    if (claim.type !== 'airport') continue;
    const at = state.work.indexOf(claim.raw);
    if (at < 0) continue;
    if (claim.codes.some((c) => presentCodes.has(c))) nowAt = Math.min(nowAt, at);
    else laterAt = Math.min(laterAt, at);
  }
  return laterAt < nowAt ? 'headline:leads_with_tomorrow' : null;
}

/** A sentence saying whether an airport is a United hub (prompt rule 9). Ours, "…in effect at any United hub", is not one. */
const HUB_STATUS_RE = /\b(?:(?:is|are)\s+not\s+(?:counted\s+)?(?:among\s+(?:the\s+)?|one\s+of\s+)?(?:a\s+)?(?:United(?:'s)?\s+hubs?|hubs?\s+for\s+United)|none\s+(?:of\s+(?:them|these|those)\s+)?(?:is|are)\s+(?:at\s+)?(?:a|any)\s+United\s+hubs?|not\s+(?:a\s+)?United\s+hubs?)\b/i;
/** The same as an aside: ", which is not a United hub," / "(not a United hub)". */
const HUB_STATUS_ASIDE_RE = /\s*(?:,\s*(?:which\s+(?:is|are)\s+)?not\s+(?:a\s+)?United\s+hubs?\s*,|\(\s*(?:which\s+(?:is|are)\s+)?not\s+(?:a\s+)?United\s+hubs?\s*\))/gi;

/**
 * A sentence with its "X is not a United hub" taken out, when the rest stands on its own; null when
 * the statement cannot be cut out cleanly (the item is dropped); the text unchanged when there is
 * none. Only whole clauses go (split at sentence ends and semicolons), and only ones that claim
 * nothing else (at most the airport they are about).
 * @param {string} text
 * @returns {string|null}
 */
export function withoutHubStatus(text) {
  let out = String(text).replace(HUB_STATUS_ASIDE_RE, '');
  if (!HUB_STATUS_RE.test(out)) return out;
  const parts = out.split(/(;\s*|(?<=[.!?])\s+)/);
  const keep = [];
  for (let i = 0; i < parts.length; i += 2) {
    const clause = parts[i];
    if (!HUB_STATUS_RE.test(clause)) { keep.push(clause); continue; }
    const rest = extractClaims(clause.replace(HUB_STATUS_RE, ' '));
    if (rest.some((c) => c.type !== 'airport') || rest.length > 1) return null;
  }
  out = keep.join('; ').replace(/;\s*(?=[A-Z])/g, (m, offset, str) => (/[.!?]$/.test(str.slice(0, offset).trim()) ? ' ' : m)).trim();
  if (!out) return null;
  return /[.!?]$/.test(out) ? out : `${out.replace(/[;,]\s*$/, '')}.`;
}

/** A note sending travelers OUT of an airport, or both ways: wrong for a stop or delay program. */
const NOTE_WRONG_DIRECTION_RE = /\b(?:out\s+of|to\s+or\s+from|into\s+or\s+out\s+of|in\s+or\s+out\s+of|(?:flying|fly|flies|flights?|departing|leaving|traveling|travelling)\s+from)\b/i;

/**
 * Why a headline leads with a stop or delay program at an airport that is not a United hub, or null
 * (Nov 2026: "Ground delays are holding flights into Seattle; hubs look normal." on a day the
 * header read "Smooth Ops"). It leads with one when the program's airport, or on a calm day with
 * no hub FAA program and no hub impaired any program wording, comes before anything about United's
 * own condition: "United", the hubs, a calm word or a hub's name. The mirror of
 * headline:calm_when_not_calm. On a calm day with one hub's delay program, FAA delays or another
 * impairment (Nov 22 2026) a program word may be about that hub, so only the names of the airports
 * away from the hubs count.
 * @param {string} headline  normalized
 * @param {'calm'|'watch'|'disrupted'} tone
 * @param {Array<import('./brief-facts.js').BriefFact>} facts
 * @returns {string|null}
 */
export function nonHubLeadReason(headline, tone, facts) {
  const away = facts.filter(isNonHubProgramFact);
  if (away.length === 0) return null;
  const firstIndex = (re) => { const m = headline.match(re); return m && m.index !== undefined ? m.index : Infinity; };
  const nameRe = (names) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map((n) => normalizeText(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'u');
  const awayNames = [...new Set(away.flatMap((f) => airportForms(programAirport(f))))];
  const hubNames = [...new Set(BRIEF_HUBS.flatMap((h) => airportForms(h)))];
  // Program words count on a calm day only while no hub has an FAA program or delays in effect and
  // none is impaired: then a word like "delays" may be about that hub.
  const hubTrouble = impairedHubs(facts).length > 0 || facts.some((f) => f.hub && /^faa\.active\.[A-Z]{3}\./.test(f.id));
  const wordsCount = tone === 'calm' && !hubTrouble;
  const programAt = Math.min(firstIndex(nameRe(awayNames)), wordsCount ? firstIndex(PROGRAM_WORDS_RE) : Infinity);
  if (programAt === Infinity) return null;
  const conditionAt = Math.min(firstIndex(CONDITION_RE), firstIndex(nameRe(hubNames)));
  return programAt < conditionAt ? 'headline:leads_with_non_hub_program' : null;
}

/**
 * Why a calm headline misses the one impaired hub, or null (Nov 22 2026). With one hub impaired (a
 * delay program, under 70% on time today, FAA delays of 45 minutes or more, 10% of today's
 * departures canceled) the brief is calm, and its headline must name that hub
 * (`headline:misses_impaired_hub`) and must not call United or the hubs calm, smooth or "running
 * normally" before it does (`headline:calm_before_impaired_hub`), nor say "the other hubs are running
 * normally" while another hub with something to name goes unnamed (`headline:other_hubs_not_normal`,
 * hubsWithProblems): after naming it, that is the shape the owner liked ("Newark is lagging under low clouds; the
 * other hubs are running normally."). A calm brief is never forced into "United is running normally"
 * while Newark has a 105-minute delay program.
 * @param {string} headline  normalized
 * @param {'calm'|'watch'|'disrupted'} tone
 * @param {Array<import('./brief-facts.js').BriefFact>} facts
 * @returns {string|null}
 */
export function impairedHubLeadReason(headline, tone, facts) {
  if (tone !== 'calm') return null;
  const [hub] = impairedHubs(facts);
  if (!hub) return null;
  if (!namesAirport(headline, hub)) return 'headline:misses_impaired_hub';
  // "the other hubs are running normally" holds only once every hub with something to name (an
  // impaired hub, a hub under 80%, FAA delays, warning weather, cancellations at 5%) is named first.
  const problems = [...new Set([hub, ...hubsWithProblems(facts)])];
  const calmRead = headline.replace(OTHER_HUBS_NORMAL_RE, (m, offset) => (
    offset > 0 && problems.every((h) => namesAirport(headline.slice(0, offset), h)) ? '' : m));
  if (!CALM_HEADLINE_RE.test(calmRead)) return null;
  // The only calm wording is "the other hubs…", and another hub with a problem goes unnamed.
  const withoutOthers = headline.replace(OTHER_HUBS_NORMAL_RE, '');
  return CALM_HEADLINE_RE.test(withoutOthers) ? 'headline:calm_before_impaired_hub' : 'headline:other_hubs_not_normal';
}

/**
 * True when an item gives a single hub's on-time percentage on a day every hub is healthy, which the
 * on-time summary covers (Nov 2026: "…at 84% or better, and Newark is at 96%.", citing otp.floor
 * and otp.EWR): it cites an on-time fact (one that was sent, or a hub's on-time id that was not),
 * states a percentage, and names a hub whose own on-time fact was not sent (only a hub with an FAA
 * program in effect keeps one on such a day, brief-facts.js).
 * @param {string} text
 * @param {string[]} ids
 * @param {Map<string, any>} factIndex
 */
function givesHealthyHubOnTime(text, ids, factIndex) {
  const citesOnTime = ids.some((id) => factIndex.get(id)?.kind === 'otp' || (/^otp\.[A-Z]{3}$/.test(id) && !factIndex.has(id)));
  if (!citesOnTime) return false;
  // The percentage and the hub must share a clause: "…84% or better, and Newark is at 96%" gives
  // Newark a figure; "…84% or better. A program is possible at Newark tomorrow." does not.
  const clauses = normalizeText(text).split(/[.;:!?](?:\s+|$)|,\s+(?:and|but|while|with)\s+/);
  return clauses.some((clause) => {
    const claims = extractClaims(clause);
    return claims.some((c) => c.type === 'percent')
      && claims.some((c) => c.type === 'airport' && c.codes.some((code) => BRIEF_HUBS.includes(code) && !factIndex.has(`otp.${code}`)));
  });
}

/** Words that mark an FAA program as not (yet) in effect. */
const HEDGE_RE = /\b(?:possible|possibly|could|may|might|planned|plans?|expects?|expected|watch(?:ing)?|later|if|not\s+(?:yet\s+)?in\s+effect|isn't\s+in\s+effect|neither\s+is\s+in\s+effect|none\s+(?:of\s+them\s+)?(?:is|are)\s+in\s+effect)\b/i;

/**
 * Strict shape check of the model's JSON.
 * @param {unknown} json
 * @returns {{ok: true, value: {headline: string, tone: string, items: Array<{text: string, fact_ids: string[]}>, traveler_note: {text: string, fact_ids: string[]}|null}}
 *   | {ok: false, errors: string[]}}
 */
export function validateBriefShape(json) {
  const errors = [];
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, errors: ['not_an_object'] };
  const obj = /** @type {Record<string, unknown>} */ (json);
  const allowed = new Set(['headline', 'tone', 'items', 'traveler_note']);
  for (const key of Object.keys(obj)) if (!allowed.has(key)) errors.push(`unexpected_key:${key}`);

  if (typeof obj.headline !== 'string' || !obj.headline.trim()) errors.push('headline_missing');
  else if (obj.headline.length > MAX_HEADLINE_CHARS * 2) errors.push('headline_too_long');
  if (typeof obj.tone !== 'string' || !TONES.has(obj.tone)) errors.push('tone_invalid');

  const itemOk = (item, where) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push(`${where}_not_an_object`); return; }
    const keys = Object.keys(item);
    for (const k of keys) if (k !== 'text' && k !== 'fact_ids') errors.push(`${where}_unexpected_key:${k}`);
    if (typeof item.text !== 'string' || !item.text.trim()) errors.push(`${where}_text_missing`);
    else if (item.text.length > MAX_TEXT_CHARS * 2) errors.push(`${where}_text_too_long`);
    if (!Array.isArray(item.fact_ids) || item.fact_ids.some((id) => typeof id !== 'string')) errors.push(`${where}_fact_ids_invalid`);
  };

  if (!Array.isArray(obj.items)) errors.push('items_not_an_array');
  else if (obj.items.length === 0) errors.push('items_empty');
  else obj.items.forEach((item, i) => itemOk(item, `items[${i}]`));

  if (!('traveler_note' in obj)) errors.push('traveler_note_missing');
  else if (obj.traveler_note !== null) itemOk(obj.traveler_note, 'traveler_note');

  if (errors.length) return { ok: false, errors };
  return { ok: true, value: /** @type {any} */ (obj) };
}

/**
 * Check one sentence against the facts it cites.
 * @param {string} text
 * @param {string[]} factIds
 * @param {Map<string, {values: string[], kind?: string}>} factIndex
 * @param {{itemRules?: boolean}} [options]  itemRules (default true): the planned-hedge and radio-
 *   attribution rules, which apply to an item or the traveler note. A headline is checked for its
 *   claims only: it rests on the union of the items' facts and need not repeat their hedges.
 * @returns {string[]} reasons it fails; empty when it passes.
 */
export function checkSentence(text, factIds, factIndex, { itemRules = true } = {}) {
  const reasons = [];
  const ids = Array.isArray(factIds) ? [...new Set(factIds)] : [];
  if (ids.length === 0) reasons.push('no_fact_ids');
  if (ids.length > MAX_FACT_IDS) reasons.push('too_many_fact_ids');
  const allowance = emptyAllowance();
  let citesPlanned = false;
  let citesRadio = false;
  for (const id of ids) {
    const fact = factIndex.get(id);
    if (!fact) reasons.push(`unknown_fact_id:${id}`);
    else {
      allowanceFromValues(fact.values, allowance);
      // Every on-time figure means "within 30 minutes of schedule": an item citing one may say so
      // (prompt rule 4 asks for the definition once, often beside the summary, whose values carry
      // no "30 minutes").
      if (/** @type {any} */ (fact).kind === 'otp') allowanceFromValues([`${ON_TIME_GRACE_MIN} minutes`], allowance);
      if (/** @type {any} */ (fact).kind === 'faa_planned') citesPlanned = true;
      if (/** @type {any} */ (fact).kind === 'radio') citesRadio = true;
    }
  }
  if (itemRules && citesPlanned && !HEDGE_RE.test(normalizeText(text))) reasons.push('planned_not_hedged');
  if (itemRules && citesRadio && !RADIO_ATTRIBUTION_RE.test(normalizeText(text))) reasons.push('radio_not_attributed');
  if (String(text).length > MAX_TEXT_CHARS) reasons.push('text_too_long');
  if (FIRST_PERSON_RE.test(normalizeText(text))) reasons.push('first_person');
  if (MARKUP_RE.test(normalizeText(text))) reasons.push('markup_or_url');

  // Radio quotes: an exact, attributed copy of a cited radio fact's sanitized quote is the ONLY way
  // an observation's words reach a visitor, and the only text exempt from the claim check below.
  let claimText = normalizeText(text);
  if (itemRules && citesRadio) {
    const cited = ids.map((id) => /** @type {any} */ (factIndex.get(id))).filter(Boolean);
    const quotes = new Set(cited.filter((f) => f.kind === 'radio' && f.quote).map((f) => normalizeText(f.quote).trim()));
    const statements = cited.filter((f) => f.kind !== 'radio').map((f) => normalizeText(f.statement || ''));
    for (const m of [...claimText.matchAll(/"([^"]*)"/g)]) {
      const inner = m[1].trim();
      if (quotes.has(inner)) {
        if (!quoteIsAttributed(claimText, m.index ?? 0)) reasons.push('radio_quote_unattributed');
        else claimText = claimText.slice(0, m.index) + ' '.repeat(m[0].length) + claimText.slice((m.index ?? 0) + m[0].length);
      } else if (!statements.some((st) => inner && st.includes(inner))) {
        reasons.push(`radio_quote_mismatch:${inner.slice(0, 40)}`);
      }
    }
    if ((claimText.match(/"/g) || []).length % 2 === 1) reasons.push('radio_quote_unbalanced');
  }

  const claims = extractClaims(claimText);
  for (const claim of claims) {
    const why = claimFailure(claim, allowance);
    if (why) reasons.push(why);
  }
  // A time whose fact gives its day ("tomorrow 10:00 AM ET": not later today on that airport's
  // clock) may only be used with that day: "after 10:00 AM ET" said at 8 PM reads as past.
  for (const { day, minutes, zone, raw } of dayBoundTimes(ids, factIndex)) {
    const used = claims.some((c) => c.type === 'time' && c.minutes === minutes && (!c.zone || !zone || c.zone === zone));
    if (used && !new RegExp(`\\b${day}\\b`, 'i').test(claimText)) reasons.push(`time_without_day:${raw}`);
  }
  return reasons;
}

/** The day-qualified times ("tomorrow 10:00 AM ET", "on Friday 2:00 PM CT") the cited facts carry. */
function dayBoundTimes(ids, factIndex) {
  const out = [];
  for (const id of ids) {
    for (const value of factIndex.get(id)?.values || []) {
      const m = String(value).match(/^(tomorrow|on\s+[A-Z][a-z]+day)\s+(.+)$/);
      if (!m) continue;
      const time = extractClaims(m[2]).find((c) => c.type === 'time');
      if (time && time.type === 'time') out.push({ day: m[1].replace(/^on\s+/, ''), minutes: time.minutes, zone: time.zone, raw: String(value) });
    }
  }
  return out;
}

/** How many different airports a sentence names (a shared name like "New York" counts once). */
function noteAirportCount(text) {
  const seen = new Set();
  for (const c of extractClaims(text)) if (c.type === 'airport') seen.add([...c.codes].sort().join('/'));
  return seen.size;
}

const CLOCK = '\\d{1,2}:\\d{2}\\s?[AP]M(?:\\s(?:ET|CT|MT|PT|MST|AKT|HT|ChST|JST))?';
/**
 * "after tomorrow 1:00 PM ET" → "tomorrow after 1:00 PM ET"; "until tomorrow 2:00 PM ET" → "until
 * 2:00 PM ET tomorrow". Only word order changes, so every claim was already checked.
 * @param {string} text
 */
export function fixDayWordOrder(text) {
  return String(text)
    .replace(new RegExp(`\\b(after|since|before)\\s+tomorrow\\s+(${CLOCK})`, 'gi'), (m, w, clock) => `tomorrow ${w.toLowerCase()} ${clock}`)
    .replace(new RegExp(`\\b(until|by)\\s+tomorrow\\s+(${CLOCK})`, 'gi'), (m, w, clock) => `${w.toLowerCase()} ${clock} tomorrow`);
}

/** The on-time definition as the facts state it ("within 30 minutes of schedule"). */
const ON_TIME_DEFINITION_RE = new RegExp(`\\bwithin\\s+${ON_TIME_GRACE_MIN}\\s+minutes\\s+of\\s+(?:their\\s+)?schedule(?:d\\s+times?)?\\b`, 'i');

/**
 * Prompt rule 4's "state the on-time definition once", as a trim: in every item after the first that
 * states it, the definition becomes "on time" ("at 89% or better on departures within 30 minutes of
 * schedule" → "at 89% or better on time"). Only those words change, so every claim left was already
 * checked. Null when there is nothing to trim or the result would not read cleanly.
 * @param {string} text
 * @returns {string|null}
 */
export function trimOnTimeDefinition(text) {
  if (!ON_TIME_DEFINITION_RE.test(text)) return null;
  const def = ON_TIME_DEFINITION_RE.source.replace(/^\\b/, '');
  const out = text
    // "on departures within 30 minutes of schedule" → "on time"
    .replace(new RegExp(`\\bon\\s+departures\\s+(?:leaving\\s+|that\\s+left\\s+|left\\s+)?${def}`, 'gi'), 'on time')
    // "of departures leaving within 30 minutes of schedule" → "of departures on time"
    .replace(new RegExp(`\\b(?:leaving|that\\s+left|left|departing|leave)\\s+${def}`, 'gi'), 'on time')
    // anything else: the bare definition
    .replace(new RegExp(`\\b${def}`, 'gi'), 'on time')
    .replace(/\bon time,?\s+on time\b/gi, 'on time')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return out === text || ON_TIME_DEFINITION_RE.test(out) ? null : out;
}

/**
 * True when the clause holding the quote at `index` attributes it to radio before the quote opens.
 * The clause runs back to the last sentence or clause break (". ", "; ", "! ", "? "); the dots of
 * "a.m."/"p.m." are not breaks.
 */
function quoteIsAttributed(text, index) {
  const before = text.slice(0, index).replace(/\b([ap])\.m\./gi, '$1m');
  const breaks = [...before.matchAll(/[.;!?]\s/g)].map((m) => (m.index ?? 0) + 1);
  const clause = before.slice(breaks.length ? breaks[breaks.length - 1] : 0);
  return QUOTE_ATTRIBUTION_RE.test(clause);
}

function styleWarnings(text, where) {
  const t = normalizeText(text);
  const warnings = [];
  const jargon = t.match(JARGON_RE);
  if (jargon) warnings.push(`${where}:jargon:${jargon[1]}`);
  if (t.includes('!')) warnings.push(`${where}:exclamation`);
  if (EMOJI_RE.test(t)) warnings.push(`${where}:emoji`);
  return warnings;
}

const wordCount = (s) => normalizeText(s).trim().split(/\s+/).filter(Boolean).length;

/**
 * @typedef {Object} VerifierReport
 * @property {number} itemsIn
 * @property {number} itemsKept
 * @property {Array<{index: number, text: string, fact_ids: string[], reasons: string[]}>} dropped
 * @property {{status: 'kept'|'replaced', reasons: string[], original?: string}} headline
 * @property {{status: 'none'|'kept'|'dropped', reasons: string[]}} travelerNote
 * @property {{model: string|null, computed: string, final: string, overridden: boolean}} tone
 * @property {string[]} warnings
 * @property {number} healthyHubOnTime  items that gave a single hub's on-time percentage on a day
 *   every hub is healthy (dropped, reason hub_on_time_on_healthy_day)
 * @property {boolean} summaryInserted  the on-time summary took the first such item's place
 * @property {boolean} [shortfallLed]  far fewer flights were in the air than usual and the model did
 *   not open with it: the fact's own statement was put first, or the item citing it moved there
 * @property {Array<{item: number|string, from: string, to: string, reason: string}>} trimmed  every
 *   rewrite the published text went through (finalizeSentence): a cut "is not a United hub" clause,
 *   "after tomorrow 1:00 PM" word order, the on-time definition repeated, a note naming three or
 *   more airports, a note pointing the wrong way replaced by the template's
 * @property {number} rewritesRejected  sentences (or a summary, a note, a replacement headline) whose
 *   text after a rewrite failed the checks, so it was not published
 * @property {string[]} [shapeErrors]
 */

/** Fewest words a published item or note may have, whatever produced it. */
const MIN_PUBLISHED_WORDS = 3;
/** A clause left hanging by a cut: "… and.", "; .", a trailing comma, a sentence opening on punctuation. */
const DANGLING_RE = /\b(?:and|or|but|with|while|because|plus)\s*(?:[.;:!?]|$)|[;,:]\s*(?:[.;!?]|$)|^\s*[;,.:]/i;

/** The shape every published sentence must have. */
function shapeReasons(text) {
  const reasons = [];
  if (wordCount(text) < MIN_PUBLISHED_WORDS) reasons.push('too_short');
  if (DANGLING_RE.test(text)) reasons.push('dangling');
  return reasons;
}

/**
 * THE path from a sentence the model sent (or one the verifier substitutes: the on-time summary, the
 * template's traveler note) to published text. The rewrites run first, in order, then the FINAL text
 * alone is validated: its claims against the facts it cites, voice, markup, radio quotes, the
 * planned-hedge and day-word rules (checkSentence), its shape, and the caller's extra checks.
 * Nothing reaches a brief without passing through here, so no rewrite can publish text the checks
 * would have refused. Markup anywhere in the original still drops the sentence even when a cut
 * removed it.
 * @param {string} original
 * @param {string[]} ids
 * @param {Map<string, any>} factIndex
 * @param {{rewrites?: Array<{reason: string, apply: (t: string) => string|null}>,
 *   extra?: (text: string) => string[], itemRules?: boolean}} [options]  a rewrite returning null
 *   cannot be made cleanly, and the sentence is dropped with that rewrite's reason
 * @returns {{text: string, reasons: string[], rewrites: Array<{from: string, to: string, reason: string}>}}
 */
export function finalizeSentence(original, ids, factIndex, { rewrites = [], extra = () => [], itemRules = true } = {}) {
  let text = normalizeText(original).trim();
  const done = [];
  for (const { reason, apply } of rewrites) {
    const next = apply(text);
    if (next === null) return { text, reasons: [reason], rewrites: done };
    if (next !== text) { done.push({ from: text, to: next, reason }); text = next; }
  }
  const reasons = [...checkSentence(text, ids, factIndex, { itemRules }), ...shapeReasons(text), ...extra(text)];
  if (MARKUP_RE.test(normalizeText(original)) && !reasons.includes('markup_or_url')) reasons.push('markup_or_url');
  return { text, reasons, rewrites: done };
}

/** A headline about how many flights are flying: required when far fewer are in the air than usual. */
const NETWORK_SHORTFALL_HEADLINE_RE = /\b(?:in the air|airborne|aloft|flying|fewer|grounded)\b/i;
/**
 * A headline saying fewer flights are flying: not allowed when the count is in line with a lighter
 * schedule, nor on the holiday fallback (air.normal `lightScheduleDay`).
 */
const FEWER_FLYING_HEADLINE_RE = /\bfewer\b.*\b(?:flights?|in the air|airborne|aloft|flying)\b|\bgrounded\b/i;
/**
 * "Far fewer" is the disrupted headline, and only that (Nov 26 2026: published five times on
 * Thanksgiving at a calm or watch tone, with the count explained by the holiday).
 */
const FAR_FEWER_HEADLINE_RE = /\bfar\s+fewer\b/i;

/**
 * Headlines that claim nothing, for when even the template's headline fails its checks. "Watch" is
 * network-wide (Nov 22 2026), so its line no longer says "mostly normal"; a calm day with one hub
 * impaired gets a line that does not call the whole operation smooth.
 */
const FALLBACK_HEADLINE = Object.freeze({
  calm: 'United is running smoothly right now.',
  calmImpaired: 'Most United hubs are running normally right now.',
  watch: "Delays are up across United's network right now.",
  disrupted: "United's operation is disrupted right now.",
});

/**
 * Verify the model's brief against the facts.
 * @param {unknown} candidate  the parsed JSON from the model
 * @param {Array<import('./brief-facts.js').BriefFact>} facts
 * @returns {{ok: boolean, brief: import('./brief-template.js').Brief|null, report: VerifierReport}}
 */
export function verifyBrief(candidate, facts) {
  const factList = Array.isArray(facts) ? facts : [];
  const factIndex = new Map(factList.map((f) => [f.id, f]));
  const computed = computeTone(factList);
  /** @type {VerifierReport} */
  const report = {
    itemsIn: 0,
    itemsKept: 0,
    dropped: [],
    headline: { status: 'kept', reasons: [] },
    travelerNote: { status: 'none', reasons: [] },
    tone: { model: null, computed, final: computed, overridden: false },
    warnings: [],
    healthyHubOnTime: 0,
    summaryInserted: false,
    trimmed: [],
    rewritesRejected: 0,
  };

  const shape = validateBriefShape(candidate);
  if (!shape.ok) {
    report.shapeErrors = shape.errors;
    return { ok: false, brief: null, report };
  }
  const input = shape.value;
  report.itemsIn = input.items.length;
  report.tone.model = input.tone;
  report.tone.overridden = input.tone !== computed;
  const tone = computed;

  const kept = [];
  // On a day every hub is healthy, a single hub's on-time percentage is padding: the item is
  // replaced by the on-time summary when no other item carries it, else dropped (Nov 2026).
  const healthyDay = allHubsHealthy(factList);
  const summary = factIndex.get('otp.floor');
  /** @type {number[]} positions in `kept` where the summary may stand in for a dropped item */
  const summarySlots = [];
  // The on-time definition is stated once, in the first kept item that states it (prompt rule 4).
  let definitionSeen = false;
  input.items.forEach((item, index) => {
    const ids = [...new Set(item.fact_ids)];
    if (index >= BRIEF_MAX_ITEMS) {
      report.dropped.push({ index, text: item.text, fact_ids: ids, reasons: ['over_item_limit'] });
      return;
    }
    const result = finalizeSentence(item.text, ids, factIndex, {
      rewrites: [
        // Prompt rule 9: whether an airport is a United hub is not the brief's to say.
        { reason: 'says_whether_hub', apply: withoutHubStatus },
        // "after tomorrow 1:00 PM ET" reads as the day after tomorrow.
        { reason: 'day_word_order', apply: fixDayWordOrder },
        ...(definitionSeen ? [{ reason: 'on_time_definition_repeated', apply: (t) => trimOnTimeDefinition(t) ?? t }] : []),
      ],
    });
    const reasons = result.reasons;
    // Only a sentence that otherwise passes, or one whose only trouble is citing a hub's on-time
    // fact that was not sent (the specimen: otp.floor + otp.EWR, "and Newark is at 96%").
    const citesUnsentOnTime = reasons.some((r) => /^unknown_fact_id:otp\.[A-Z]{3}$/.test(r));
    if (healthyDay && (reasons.length === 0 || citesUnsentOnTime) && givesHealthyHubOnTime(result.text, ids, factIndex)) {
      reasons.push('hub_on_time_on_healthy_day');
      report.healthyHubOnTime += 1;
      summarySlots.push(kept.length);
    }
    if (reasons.length) {
      if (result.rewrites.length) report.rewritesRejected += 1;
      report.dropped.push({ index, text: item.text, fact_ids: ids, reasons });
      return;
    }
    for (const r of result.rewrites) report.trimmed.push({ item: kept.length, ...r });
    report.warnings.push(...styleWarnings(result.text, `items[${index}]`));
    kept.push({ text: result.text, fact_ids: ids });
    if (ON_TIME_DEFINITION_RE.test(result.text)) definitionSeen = true;
  });
  if (summary && summarySlots.length && !kept.some((i) => i.fact_ids.includes('otp.floor'))) {
    // The summary goes through the same path as any sentence.
    const s = finalizeSentence(summary.statement, ['otp.floor'], factIndex);
    if (s.reasons.length) report.rewritesRejected += 1;
    else {
      kept.splice(summarySlots[0], 0, { text: s.text, fact_ids: ['otp.floor'] });
      report.summaryInserted = true;
    }
  }
  // Far fewer United flights in the air than usual (a "disrupted" shortfall) opens the brief
  // whatever the model chose: it is the whole network, and on Nov 13 2026 a model-written brief
  // at 47% fewer led with one airport's ground stop and never said it. An item already citing the
  // fact moves to the front; otherwise the fact's statement goes there, taking the last item's
  // place at the limit.
  const shortfall = factList.find((f) => isAirborneShortfallFact(f) && f.toneFloor === 'disrupted');
  if (shortfall) {
    const at = kept.findIndex((i) => i.fact_ids.includes(shortfall.id));
    if (at > 0) {
      kept.unshift(...kept.splice(at, 1));
      report.shortfallLed = true;
    } else if (at < 0) {
      const s = finalizeSentence(shortfall.statement, [shortfall.id], factIndex);
      if (s.reasons.length) report.rewritesRejected += 1;
      else {
        if (kept.length >= BRIEF_MAX_ITEMS) {
          const cut = kept.pop();
          report.dropped.push({ index: kept.length, text: cut.text, fact_ids: cut.fact_ids, reasons: ['displaced_by_network_shortfall'] });
        }
        kept.unshift({ text: s.text, fact_ids: [shortfall.id] });
        report.shortfallLed = true;
      }
    }
  }
  report.itemsKept = kept.length;
  // Fewer flights flying than usual, in line with a lighter schedule today (brief-facts.js air.normal,
  // src/lib/brief-schedule.js): not a problem, so not the headline (prompt rule 2).
  const inLineWithSchedule = factList.find((f) => f.id === 'air.normal' && f.inLineWithSchedule === true);
  // At watch, a lighter schedule explains part of the shortfall: the raw figure can pass the 45% the
  // prompt names for "Far fewer" while the count against the schedule does not.
  const lighterAtWatch = factList.find((f) => f.id === 'air.normal' && f.lighterSchedule === true && f.toneFloor === 'watch');
  // On the holiday fallback the fact says United schedules far fewer flights for the day (Nov 26
  // 2026): the count is explained, so it is not the headline, as with "in line" above.
  const lightScheduleDay = factList.find((f) => f.id === 'air.normal' && f.lightScheduleDay === true);

  if (kept.length === 0) return { ok: false, brief: null, report };

  // Headline: grounded in the surviving items' facts, and short. A replacement is checked the same way.
  const union = [...new Set(kept.flatMap((i) => i.fact_ids))];
  const problemHubs = hubsWithProblems(factList);
  const headlineReasons = (text, ids) => {
    const reasons = checkSentence(text, ids, factIndex, { itemRules: false }).filter((r) => r !== 'too_many_fact_ids');
    if (text.length > MAX_HEADLINE_CHARS || wordCount(text) > MAX_HEADLINE_WORDS) reasons.push('headline_too_long');
    if (DANGLING_RE.test(text)) reasons.push('dangling');
    // "Operations look calm" under a computed "watch" contradicts the tone word beside it. "The other
    // hubs are running normally" does not call the operation calm when every hub with a problem is
    // named before it (Nov 2026: "Chicago O'Hare is running behind; the other hubs are running
    // normally.", the shape the owner liked), so that clause is not read then.
    const calmRead = text.replace(OTHER_HUBS_NORMAL_RE, (m, offset) => (
      offset > 0 && problemHubs.length > 0 && problemHubs.every((h) => namesAirport(text.slice(0, offset), h)) ? '' : m));
    if (tone !== 'calm' && CALM_HEADLINE_RE.test(calmRead)) reasons.push('headline:calm_when_not_calm');
    // Its mirror: United's condition comes first, never a program at an airport that is not a hub.
    const awayLead = nonHubLeadReason(text, tone, factList);
    if (awayLead) reasons.push(awayLead);
    // Nor, on a calm night, something only possible tomorrow (Nov 12 2026).
    const laterLead = tomorrowLeadReason(text, tone, factList);
    if (laterLead) reasons.push(laterLead);
    // On a calm day with one hub impaired, that hub is named, and nothing calls the day calm first.
    const impairedLead = impairedHubLeadReason(text, tone, factList);
    if (impairedLead) reasons.push(impairedLead);
    // With far fewer flights in the air than usual, the headline is about that, not one airport.
    if (shortfall && !NETWORK_SHORTFALL_HEADLINE_RE.test(text)) reasons.push('headline:misses_network_shortfall');
    if (inLineWithSchedule && FEWER_FLYING_HEADLINE_RE.test(text)) reasons.push('headline:fewer_in_line_with_schedule');
    if (lightScheduleDay && FEWER_FLYING_HEADLINE_RE.test(text)) reasons.push('headline:fewer_on_light_schedule_day');
    // "Far fewer" stands only beside a disrupted shortfall. One reason per headline: the rules above
    // already name an explained count, and a lighter schedule at watch keeps its own reason, so the
    // reasons stored before this rule (Nov 27 2026) mean what they meant.
    const fewerRuled = reasons.some((r) => r === 'headline:fewer_in_line_with_schedule' || r === 'headline:fewer_on_light_schedule_day');
    if (!shortfall && !fewerRuled && FAR_FEWER_HEADLINE_RE.test(text)) {
      reasons.push(lighterAtWatch ? 'headline:far_fewer_with_lighter_schedule' : 'headline:far_fewer_without_shortfall');
    }
    if (MARKUP_RE.test(text)) reasons.push('markup_or_url');
    return reasons;
  };
  let headline = normalizeText(input.headline).trim();
  let headlineFactIds = [];
  const reasonsNow = headlineReasons(headline, union);
  if (reasonsNow.length) {
    report.headline = { status: 'replaced', reasons: reasonsNow, original: headline };
    const replacement = templateHeadline(factList, tone);
    const replacementReasons = headlineReasons(replacement.headline, [...new Set([...union, ...replacement.fact_ids])]);
    if (replacementReasons.length) {
      report.headline.fallback = replacementReasons;
      report.rewritesRejected += 1;
      headline = tone === 'calm' && impairedHubs(factList).length ? FALLBACK_HEADLINE.calmImpaired : FALLBACK_HEADLINE[tone];
    } else {
      headline = replacement.headline;
      headlineFactIds = replacement.fact_ids;
    }
  } else {
    if (wordCount(headline) > SOFT_HEADLINE_WORDS) report.warnings.push(`headline:over_${SOFT_HEADLINE_WORDS}_words`);
    report.warnings.push(...styleWarnings(headline, 'headline'));
  }

  // Traveler note: the same path as an item, plus who may get one (travelerNoteAllowed) and which
  // way it points. A stop or delay program holds flights INTO the airport: a note sending
  // travelers out of it, or both ways, is replaced by the template's note, which takes the same path.
  let traveler_note = null;
  if (input.traveler_note) {
    const finalizeNote = (text, ids) => {
      const cited = ids.map((id) => factIndex.get(id)).filter(Boolean);
      const closure = cited.some((f) => /\.closure$/.test(f.id));
      const program = cited.some((f) => /^faa\.active\.[A-Z]{3}\.(gs|gdp)$/.test(f.id));
      return finalizeSentence(text, ids, factIndex, {
        rewrites: [
          { reason: 'says_whether_hub', apply: withoutHubStatus },
          { reason: 'day_word_order', apply: fixDayWordOrder },
          // Three or more airports are "one of those airports" (the items name them), as the
          // template writes it; the citations stay.
          { reason: 'note_three_or_more_airports', apply: (t) => (noteAirportCount(t) >= 3
            ? `If you are ${closure ? 'flying to or from' : 'flying to'} one of those airports, check your flight status before leaving for the airport.`
            : t) },
        ],
        extra: (t) => [
          ...(travelerNoteAllowed(tone, factList) ? [] : [`tone_is_${tone}`]),
          ...(program && !closure && NOTE_WRONG_DIRECTION_RE.test(t) ? ['note_direction'] : []),
        ],
      });
    };
    const ids = [...new Set(input.traveler_note.fact_ids)];
    let note = finalizeNote(input.traveler_note.text, ids);
    let noteIds = ids;
    if (note.reasons.length === 1 && note.reasons[0] === 'note_direction') {
      const template = buildTemplateBrief(factList).traveler_note;
      const replaced = template ? finalizeNote(template.text, template.fact_ids) : null;
      if (replaced && !replaced.reasons.length) {
        replaced.rewrites.unshift({ from: note.text, to: replaced.text, reason: 'note_direction' });
        note = replaced;
        noteIds = template.fact_ids;
      } else if (replaced) report.rewritesRejected += 1;
    }
    if (note.reasons.length) {
      if (note.rewrites.length) report.rewritesRejected += 1;
      report.travelerNote = { status: 'dropped', reasons: note.reasons };
    } else {
      report.travelerNote = { status: 'kept', reasons: [] };
      for (const r of note.rewrites) report.trimmed.push({ item: 'traveler_note', ...r });
      traveler_note = { text: note.text, fact_ids: noteIds };
    }
  }

  // Far fewer flights flying than usual touches every traveler, so the template's note for that
  // day stands in for one that names only the airports with a program, or for none (Nov 13 2026:
  // all three Haiku samples led with the shortfall and then addressed four airports).
  if (shortfall) {
    const template = buildTemplateBrief(factList).traveler_note;
    if (template && template.text !== traveler_note?.text) {
      const s = finalizeSentence(template.text, template.fact_ids, factIndex);
      if (s.reasons.length) report.rewritesRejected += 1;
      else {
        if (traveler_note) report.trimmed.push({ item: 'traveler_note', from: traveler_note.text, to: s.text, reason: 'note_for_every_traveler' });
        traveler_note = { text: s.text, fact_ids: template.fact_ids };
        report.travelerNote = { status: 'kept', reasons: [] };
      }
    }
  }

  return {
    ok: true,
    brief: { headline, headline_fact_ids: headlineFactIds, tone, items: kept, traveler_note },
    report,
  };
}

/**
 * What the cron would publish for one saved model response, offline (the eval harness's --check;
 * the cron itself does not call this). The same steps as production: read the response as
 * api/_brief-model.ts does (readBriefResponse: stop reason, the text block, JSON), verify it, and
 * otherwise publish the template with api/cron/brief.ts's reason. It stops before the stricter
 * second check, which the cron then runs and by default acts on (brief-strict-act.js).
 * @param {string} raw  a Messages API response body ({ content, stop_reason }), or the brief JSON
 *   itself, which is read as the text of an end_turn response
 * @param {Array<import('./brief-facts.js').BriefFact>} facts
 * @returns {{read: ReturnType<typeof readBriefResponse>, report: VerifierReport|null,
 *   source: 'model'|'template', templateReason: string|null, brief: import('./brief-template.js').Brief}}
 */
export function briefFromSavedResponse(raw, facts) {
  let parsed = null;
  try { parsed = JSON.parse(String(raw)); } catch { /* not JSON: the read reports invalid_json */ }
  const message = parsed && typeof parsed === 'object' && Array.isArray(parsed.content)
    ? parsed
    : { content: [{ type: 'text', text: String(raw) }], stop_reason: 'end_turn' };
  const read = readBriefResponse(message);
  const verified = read.ok ? verifyBrief(read.json, facts) : null;
  const templateReason = !read.ok ? read.reason
    : !verified?.ok ? (verified?.report.shapeErrors ? 'invalid_shape' : 'no_items_survived') : null;
  return {
    read,
    report: verified ? verified.report : null,
    source: templateReason ? 'template' : 'model',
    templateReason,
    brief: templateReason || !verified?.brief ? buildTemplateBrief(facts) : verified.brief,
  };
}

/**
 * The fact ids a published brief cites anywhere: items, headline, traveler note. The read endpoint
 * serves exactly these facts.
 * @param {{items?: Array<{fact_ids: string[]}>, headline_fact_ids?: string[], traveler_note?: {fact_ids: string[]}|null}} brief
 * @returns {string[]}
 */
export function citedFactIds(brief) {
  const ids = [
    ...(brief?.items || []).flatMap((i) => i.fact_ids || []),
    ...(brief?.headline_fact_ids || []),
    ...(brief?.traveler_note?.fact_ids || []),
  ];
  return [...new Set(ids)];
}
