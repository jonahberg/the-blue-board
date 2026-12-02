import { describe, it, expect } from 'vitest';

import { ASK_DEFAULT_MODEL_ID } from '../src/lib/ask-prompt.js';
import { BRIEF_DEFAULT_MODEL_ID } from '../src/lib/brief-prompt.js';
import {
  DELAY_EXPLAIN_MAX_TOKENS,
  DELAY_EXPLAIN_MODEL_EFFORT,
  DELAY_EXPLAIN_MODEL_ID,
  DELAY_EXPLAIN_THINKING,
  readDelayExplainReply,
  trimToLastSentence,
} from '../src/lib/delay-explain-reply.js';

describe('delay-explain model settings', () => {
  it('asks the same model as the brief and "Ask the board": Claude Haiku 5.5 by its gateway catalog id', () => {
    expect(DELAY_EXPLAIN_MODEL_ID).toBe('anthropic/claude-haiku-5.5');
    expect(DELAY_EXPLAIN_MODEL_ID).toBe(BRIEF_DEFAULT_MODEL_ID);
    expect(DELAY_EXPLAIN_MODEL_ID).toBe(ASK_DEFAULT_MODEL_ID);
  });

  it('keeps thinking off at an effort level that allows it', () => {
    // Haiku 5.5 thinks by default and thinking counts against max_tokens; with it on, a 210-token
    // cap can be spent before any text is written. `disabled` is a 400 at effort xhigh or max.
    expect(DELAY_EXPLAIN_THINKING).toEqual({ type: 'disabled' });
    expect(['low', 'medium', 'high']).toContain(DELAY_EXPLAIN_MODEL_EFFORT);
  });

  it('caps output as a backstop: three full sentences fit', () => {
    // ~70 words is the longest answer the contract allows: about 130 Haiku 5.5 tokens.
    expect(DELAY_EXPLAIN_MAX_TOKENS).toBeGreaterThanOrEqual(160);
    expect(DELAY_EXPLAIN_MAX_TOKENS).toBeLessThanOrEqual(260);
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
