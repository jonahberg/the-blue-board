import { describe, it, expect } from 'vitest';

import { BRIEF_DEFAULT_MODEL_ID, BRIEF_PRICE_PER_MTOK, briefCostUsd } from '../src/lib/brief-prompt.js';
import {
  DELAY_EXPLAIN_MAX_TOKENS,
  DELAY_EXPLAIN_MODEL_EFFORT,
  DELAY_EXPLAIN_MODEL_ID,
  DELAY_EXPLAIN_THINKING,
  delayExplainCostUsd,
  delayExplainWorstCaseCostUsd,
  numbersNotInSource,
  readDelayExplainReply,
  trimToLastSentence,
} from '../src/lib/delay-explain-reply.js';

describe('delay-explain model settings', () => {
  it('asks the same model as the brief: Claude Haiku 5.5 by its Claude API id', () => {
    expect(DELAY_EXPLAIN_MODEL_ID).toBe('claude-haiku-5-5');
    expect(DELAY_EXPLAIN_MODEL_ID).toBe(BRIEF_DEFAULT_MODEL_ID);
  });

  it('prices Claude Haiku 5.5 at the list price for prompts up to 100K tokens (unchanged)', () => {
    expect(BRIEF_PRICE_PER_MTOK).toEqual({ input: 0.10, output: 0.50, cacheRead: 0.01, cacheWrite: 0.125 });
  });

  it('keeps thinking off at an effort level that allows it', () => {
    // Haiku 5.5 thinks by default and thinking counts against max_tokens; with it on, the whole
    // cap can be spent before any text is written. `disabled` is a 400 at effort xhigh or max.
    expect(DELAY_EXPLAIN_THINKING).toEqual({ type: 'disabled' });
    expect(['low', 'medium', 'high']).toContain(DELAY_EXPLAIN_MODEL_EFFORT);
  });

  it('caps output as a backstop: three full sentences fit', () => {
    // ~70 words is the longest answer the contract allows: about 130 Haiku 5.5 tokens.
    expect(DELAY_EXPLAIN_MAX_TOKENS).toBeGreaterThanOrEqual(160);
    expect(DELAY_EXPLAIN_MAX_TOKENS).toBeLessThanOrEqual(260);
  });

  it('leaves room above the longest reply measured on the fact sheet (184 tokens, Dec 2 2026)', () => {
    expect(DELAY_EXPLAIN_MAX_TOKENS).toBe(260);
    expect(DELAY_EXPLAIN_MAX_TOKENS).toBeGreaterThan(184);
  });
});

describe('what a delay explanation costs', () => {
  it('prices a response from its usage, at the brief’s rates (one model, one price table)', () => {
    expect(delayExplainCostUsd({ input_tokens: 812, output_tokens: 41 })).toBe(0.000102);
    const usage = { input_tokens: 900, output_tokens: 120, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 };
    expect(delayExplainCostUsd(usage)).toBe(briefCostUsd(usage));
    expect(delayExplainCostUsd(null)).toBe(0);
    expect(delayExplainCostUsd(undefined)).toBe(0);
  });

  it('the worst case is the prompt at two and a half characters a token plus 50, and every output token allowed', () => {
    // 4,396 characters → 1,099 + 50 = 1,149 input tokens; 260 output tokens.
    const system = 's'.repeat(4000);
    const user = 'u'.repeat(396);
    // 4,396 characters at two and a half a token is 1,759 tokens, plus 50 for the message framing.
    expect(delayExplainWorstCaseCostUsd(system, user)).toBe(briefCostUsd({ input_tokens: 1809, output_tokens: DELAY_EXPLAIN_MAX_TOKENS }));
    expect(delayExplainWorstCaseCostUsd(system, user)).toBe(0.000311);
    // An empty prompt still books the output allowance.
    expect(delayExplainWorstCaseCostUsd('', '')).toBe(briefCostUsd({ input_tokens: 50, output_tokens: DELAY_EXPLAIN_MAX_TOKENS }));
  });

  it('the worst case is never below what a real reply to the same prompt can cost', () => {
    const system = 'x'.repeat(3000);
    const user = 'y'.repeat(1200);
    // Three characters a token is what a real request measured (below); four undercounts it.
    const inputTokens = Math.ceil((system.length + user.length) / 3);
    expect(delayExplainWorstCaseCostUsd(system, user))
      .toBeGreaterThanOrEqual(delayExplainCostUsd({ input_tokens: inputTokens, output_tokens: DELAY_EXPLAIN_MAX_TOKENS }));
  });
});

describe('the worst case against a measured request', () => {
  it('covers a real Dec 2026 request (7,281 characters were 2,406 input tokens) at the full output allowance', () => {
    const worst = delayExplainWorstCaseCostUsd('s'.repeat(5583), 'u'.repeat(1698));
    expect(worst).toBeGreaterThanOrEqual(delayExplainCostUsd({ input_tokens: 2406, output_tokens: DELAY_EXPLAIN_MAX_TOKENS }));
    expect(worst).toBe(0.000426);
  });
});

describe('numbersNotInSource (the log-only number check)', () => {
  const SHEET = 'Ground delay program; the average hold is 43 min, the longest 9 h 47 min. Scheduled to leave at 4:20 PM Denver time. 94% on time; 2.5 inches.';

  it('lists the numbers in a reply that the sheet does not hold, sorted, without repeats', () => {
    expect(numbersNotInSource('Expect about 50 minutes, maybe 10 hours, maybe 50.', SHEET)).toEqual(['10', '50']);
    expect(numbersNotInSource('Holds average 43 min; 94% on time; leaves 4:20 PM.', SHEET)).toEqual([]);
  });

  it('compares whole digit runs: "5" is not found inside "587", nor "58" inside "587"', () => {
    expect(numbersNotInSource('5 and 58 and 587', 'up to 587m')).toEqual(['5', '58']);
  });

  it('keeps a decimal whole', () => {
    expect(numbersNotInSource('2.5 inches', SHEET)).toEqual([]);
    expect(numbersNotInSource('1.5 hours', SHEET)).toEqual(['1.5']);
    // A full stop at the end of a sentence is not a decimal point.
    expect(numbersNotInSource('It leaves at 4.', 'leaves 4:20')).toEqual([]);
  });

  it('is empty for a reply with no numbers, and survives missing input', () => {
    expect(numbersNotInSource('Likely on time.', SHEET)).toEqual([]);
    expect(numbersNotInSource(undefined, undefined)).toEqual([]);
    expect(numbersNotInSource('12', null)).toEqual(['12']);
  });
});

describe('trimToLastSentence', () => {
  it('keeps the complete sentences and drops the unfinished one', () => {
    expect(trimToLastSentence('Low risk tonight. Winds at ORD are gusting to 28 kt and the'))
      .toBe('Low risk tonight.');
  });

  it('leaves a text that already ends on a sentence alone', () => {
    expect(trimToLastSentence('Low risk tonight. Nothing notable.')).toBe('Low risk tonight. Nothing notable.');
    expect(trimToLastSentence('Is it late? Yes!')).toBe('Is it late? Yes!');
  });

  it('does not treat a full stop inside a number as an ending', () => {
    expect(trimToLastSentence('Moderate risk. Visibility is 2.5 miles with winds at 28.5')).toBe('Moderate risk.');
    expect(trimToLastSentence('Visibility is 2.5 miles with winds at 28.5')).toBe('');
  });

  it('keeps a closing quote or bracket with its sentence', () => {
    expect(trimToLastSentence('The FAA lists a "ground delay program." Arrivals are metered and'))
      .toBe('The FAA lists a "ground delay program."');
    expect(trimToLastSentence('Delays average 45 minutes (per the FAA). The inbound')).toBe('Delays average 45 minutes (per the FAA).');
  });

  it('returns an empty string when there is no complete sentence, or no text', () => {
    expect(trimToLastSentence('Winds at ORD are gusting to 28 kt and the')).toBe('');
    expect(trimToLastSentence('')).toBe('');
    expect(trimToLastSentence(undefined)).toBe('');
  });
});

describe('readDelayExplainReply', () => {
  it('reads a plain text reply', () => {
    expect(readDelayExplainReply({ stop_reason: 'end_turn', content: [{ type: 'text', text: '  Low risk tonight.  ' }] }))
      .toEqual({ ok: true, text: 'Low risk tonight.', truncated: false });
  });

  it('finds the text by block type, not by position', () => {
    // On Haiku 5.5 a reply can begin with a thinking block; reading content[0] showed nothing.
    const message = {
      stop_reason: 'end_turn',
      content: [
        { type: 'thinking', thinking: '', signature: 'sig' },
        { type: 'text', text: 'Moderate risk: a ground delay at EWR.' },
      ],
    };
    expect(readDelayExplainReply(message)).toEqual({ ok: true, text: 'Moderate risk: a ground delay at EWR.', truncated: false });
  });

  it('joins several text blocks', () => {
    const message = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Low risk. ' }, { type: 'text', text: 'Nothing notable.' }] };
    expect(readDelayExplainReply(message)).toEqual({ ok: true, text: 'Low risk. Nothing notable.', truncated: false });
  });

  it('reads a reply with no stop_reason at all (older fixtures and stand-ins)', () => {
    expect(readDelayExplainReply({ content: [{ type: 'text', text: 'Low risk.' }] }))
      .toEqual({ ok: true, text: 'Low risk.', truncated: false });
  });

  it('treats a refusal as no answer, whatever text came with it', () => {
    expect(readDelayExplainReply({ stop_reason: 'refusal', content: [] })).toEqual({ ok: false, reason: 'model_refusal' });
    expect(readDelayExplainReply({ stop_reason: 'refusal', content: [{ type: 'text', text: 'I cannot help with that.' }] }))
      .toEqual({ ok: false, reason: 'model_refusal' });
  });

  it('treats a reply with no text as no answer', () => {
    expect(readDelayExplainReply({ stop_reason: 'end_turn', content: [] })).toEqual({ ok: false, reason: 'model_empty' });
    expect(readDelayExplainReply({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 'sig' }] }))
      .toEqual({ ok: false, reason: 'model_empty' });
    expect(readDelayExplainReply({ stop_reason: 'end_turn', content: [{ type: 'text', text: '   ' }] }))
      .toEqual({ ok: false, reason: 'model_empty' });
    expect(readDelayExplainReply(undefined)).toEqual({ ok: false, reason: 'model_empty' });
  });

  it('keeps only the complete sentences of a reply cut off at max_tokens', () => {
    const message = { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'High risk. The inbound aircraft is 50 minutes late and' }] };
    expect(readDelayExplainReply(message)).toEqual({ ok: true, text: 'High risk.', truncated: true });
  });

  it('treats a cut-off reply with no complete sentence as no answer', () => {
    expect(readDelayExplainReply({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'The inbound aircraft is 50 minutes late and' }] }))
      .toEqual({ ok: false, reason: 'model_truncated' });
    // Thinking spent the whole budget: a thinking block and nothing else.
    expect(readDelayExplainReply({ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '', signature: 'sig' }] }))
      .toEqual({ ok: false, reason: 'model_truncated' });
  });
});
