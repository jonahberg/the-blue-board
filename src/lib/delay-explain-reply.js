// ═══ AI DELAY EXPLANATION: THE MODEL SETTINGS, AND HOW A REPLY IS READ ═══
// The parts of POST /api/delay-explain's model call that can be tested without the SDK: which model
// it asks, how much it may write, and what counts as a usable answer. The prompt itself stays in
// api/delay-explain.ts.

import { BRIEF_DEFAULT_MODEL_ID } from './brief-prompt.js';

/**
 * Claude Haiku 5.5 by its AI Gateway catalog id: the one constant the brief and "Ask the board"
 * also send, so the three features move to a new model together. The settings below are tuned to
 * this model; when the id moves, re-check them.
 */
export const DELAY_EXPLAIN_MODEL_ID = BRIEF_DEFAULT_MODEL_ID;

/**
 * Output contract (Nov 2026): a verdict sentence, then at most two sentences of evidence. A LOW
 * flight is one ~25-word sentence, so ~70 words is the longest answer the contract allows: about
 * 100 tokens as Haiku 4.5 counted them and about 130 as Haiku 5.5 does (its tokenizer counts the
 * same text as roughly 30% more tokens). 210 is a backstop with room for three full sentences. It
 * was 160 on Haiku 4.5. Thinking is off (see DELAY_EXPLAIN_THINKING), so this is the whole budget.
 */
export const DELAY_EXPLAIN_MAX_TOKENS = 210;

/**
 * Haiku 5.5 thinks by default, and thinking counts against max_tokens: left on, it could spend the
 * whole cap before writing a word and the dialog would show nothing. This is a short single-shot
 * rewrite of facts already in the prompt, and it ran without thinking on Haiku 4.5, so thinking
 * stays off, as in "Ask the board" (ask-prompt.js). `disabled` is accepted at effort `high` or
 * below.
 */
export const DELAY_EXPLAIN_THINKING = Object.freeze({ type: 'disabled' });

/** The level the brief and "Ask the board" run at. Not measured for this prompt on its own. */
export const DELAY_EXPLAIN_MODEL_EFFORT = 'low';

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
