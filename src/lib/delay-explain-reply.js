// ═══ AI DELAY EXPLANATION: THE MODEL SETTINGS, AND HOW A REPLY IS READ ═══
// The parts of POST /api/delay-explain's model call that can be tested without the SDK: which model
// it asks, how much it may write, and what counts as a usable answer. The prompt for the fact sheet
// is src/lib/delay-explain-prompt.js; the legacy prompt (for browsers still on an older build)
// stays in api/delay-explain.ts.

import { BRIEF_DEFAULT_MODEL_ID, briefCostUsd } from './brief-prompt.js';

/**
 * Claude Haiku 5.5 by its Claude API id: the one constant the brief also sends, so the
 * two features move to a new model together. The settings below are tuned to
 * this model; when the id moves, re-check them.
 */
export const DELAY_EXPLAIN_MODEL_ID = BRIEF_DEFAULT_MODEL_ID;

/**
 * A backstop, not a target: the prompt asks for at most three sentences and about 50 words. Across
 * about 300 replies to the fact sheet (src/lib/delay-explain-facts.js) measured on Dec 2 2026 the
 * longest was 184 output tokens, close enough to the old cap of 210 that a slightly longer answer
 * would have been cut, so the cap is 260. It was 160 on Haiku 4.5 and 210 on Haiku 5.5 with the old
 * prompt. Thinking is off (see DELAY_EXPLAIN_THINKING), so this is the whole budget.
 */
export const DELAY_EXPLAIN_MAX_TOKENS = 260;

/**
 * Haiku 5.5 thinks by default, and thinking counts against max_tokens: left on, it could spend the
 * whole cap before writing a word and the dialog would show nothing. `disabled` is accepted at
 * effort `high` or below. Four settings were measured on the fact sheet on Dec 2 2026, thinking on
 * and higher effort among them (src/lib/delay-explain-prompt.js); none wrote a better explanation
 * than thinking off at effort low, so that is what the request sends.
 */
export const DELAY_EXPLAIN_THINKING = Object.freeze({ type: 'disabled' });

/** Low: no other setting measured on Dec 2 2026 did better (see DELAY_EXPLAIN_THINKING). */
export const DELAY_EXPLAIN_MODEL_EFFORT = 'low';

/**
 * USD cost of one response's usage, to six decimals. The brief and the delay explanation ask the
 * same model, so they share one price table (BRIEF_PRICE_PER_MTOK in brief-prompt.js).
 * @param {{input_tokens?: number, output_tokens?: number, cache_read_input_tokens?: number|null,
 *   cache_creation_input_tokens?: number|null}|null|undefined} usage
 * @returns {number}
 */
export function delayExplainCostUsd(usage) {
  return briefCostUsd(usage);
}

/**
 * What to book against the daily ceiling when a call may have been billed without reporting usage
 * (a timeout, a dropped connection, a response with no usage), and the headroom checked before a
 * call: the input, estimated at two and a half characters a token, plus every output token the
 * request allows (DELAY_EXPLAIN_MAX_TOKENS). Deliberately high, so the ceiling stays conservative: a
 * real request in Dec 2026 measured three characters a token (7,281 characters, 2,406 input tokens).
 * @param {string} system      the system prompt sent
 * @param {string} userPrompt  the user message sent
 * @returns {number}
 */
export function delayExplainWorstCaseCostUsd(system, userPrompt) {
  const chars = String(system ?? '').length + String(userPrompt ?? '').length;
  return briefCostUsd({ input_tokens: Math.ceil(chars / 2.5) + 50, output_tokens: DELAY_EXPLAIN_MAX_TOKENS });
}

/**
 * The text up to and including its last complete sentence, or '' when there is none. A full stop
 * inside a number ("28.5 kt") is not an ending: an ending is followed by a space or by nothing.
 * @param {string} text
 * @returns {string}
 */
export function trimToLastSentence(text) {
  const source = String(text ?? '');
  const endings = /[.!?]["')\]]*(?=\s|$)/g;
  let end = -1;
  for (let match = endings.exec(source); match; match = endings.exec(source)) {
    end = match.index + match[0].length;
  }
  return end === -1 ? '' : source.slice(0, end).trim();
}

/**
 * Read a Messages API response: why it stopped first (Haiku 5.5 can decline a request with HTTP 200
 * and stop_reason "refusal"), then the text, found by block type because a reply can begin with a
 * block that is not text. A reply cut off at max_tokens keeps only its complete sentences, so the
 * dialog never shows half a sentence.
 * @param {{content?: Array<{type: string, text?: string}>, stop_reason?: string|null}} message
 * @returns {{ok: true, text: string, truncated: boolean} | {ok: false, reason: string}}
 */
export function readDelayExplainReply(message) {
  const stop = message?.stop_reason ?? null;
  if (stop === 'refusal') return { ok: false, reason: 'model_refusal' };
  const text = (message?.content || [])
    .filter((block) => block?.type === 'text')
    .map((block) => block.text || '')
    .join('')
    .trim();
  if (stop !== 'max_tokens') {
    return text ? { ok: true, text, truncated: false } : { ok: false, reason: 'model_empty' };
  }
  const whole = trimToLastSentence(text);
  return whole ? { ok: true, text: whole, truncated: true } : { ok: false, reason: 'model_truncated' };
}

const NUMBER_RE = /\d+(?:\.\d+)?/g;

/**
 * The numbers in a reply that its source does not hold: every run of digits in `text` (with its
 * decimal part, "28.5") that is not also a whole run of digits in `source`, sorted and without
 * repeats. Whole runs only, so "5" is not found in "587". The handler logs these for the fact-sheet
 * path; a number the model worked out itself is where the old request went wrong ("up to about 10
 * hours" from a 43-minute average, Dec 2 2026). Log only: it never changes the reply.
 * @param {string} text
 * @param {string} source
 * @returns {string[]}
 */
export function numbersNotInSource(text, source) {
  const known = new Set(String(source ?? '').match(NUMBER_RE) || []);
  const missing = new Set();
  for (const found of String(text ?? '').match(NUMBER_RE) || []) {
    if (!known.has(found)) missing.add(found);
  }
  return [...missing].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
}
