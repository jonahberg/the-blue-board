/**
 * The deep-use ask chooser: among the asks eligible right now, donate with probability 0.6 and
 * email with 0.4; one eligible → that one; neither → the email strip when its own gate is still
 * open, otherwise no ask; no store → no ask. Plus the email ask's own eligibility rules, and when
 * an ask on screen counts as seen.
 */

import { describe, expect, it, vi } from 'vitest';

import { DEEP_USE_DONATE_WEIGHT, askCanBeSeen, chooseDeepUseAsk } from '../src/lib/deep-use-ask.js';
import { DONATE_PROMPT_STORAGE_KEY, donatePromptRecord } from '../src/lib/donate-prompt.js';
import {
  EMAIL_PROMPT_COOLDOWN_MS,
  EMAIL_PROMPT_STORAGE_KEY,
  emailPromptEligible,
  emailStripSeenRecords,
  parseEmailPromptRecord,
} from '../src/lib/email-prompt.js';
import { shouldShowWaitlistStrip } from '../src/lib/waitlist-gate.js';

const DAY = 24 * 60 * 60 * 1000;
const now = 1_800_000_000_000;
const store = (entries = {}) => ({ getItem: (key) => entries[key] ?? null });
const throwing = { getItem: () => { throw new Error('denied'); } };

/** Donate in its 30-day "Maybe later" quiet. */
const donateQuiet = { [DONATE_PROMPT_STORAGE_KEY]: donatePromptRecord('later', now - 3 * DAY) };
/** A `later:<ms>` record under the email ask's key. */
const emailRecord = (at) => ({ [EMAIL_PROMPT_STORAGE_KEY]: `later:${at}` });
/** Email in its 30-day quiet. */
const emailQuiet = emailRecord(now - 3 * DAY);
/** A "no" to the strip or the dialog, 3 days ago. */
const dismissed = { bb_waitlist_dismissed: String(now - 3 * DAY) };

const dice = (value) => vi.fn(() => value);

describe('parseEmailPromptRecord', () => {
  it('reads a `later:<ms>` record and rejects anything else', () => {
    expect(parseEmailPromptRecord(`later:${now}`)).toEqual({ outcome: 'later', at: now });
    for (const raw of [null, undefined, '', 'later', 'later:', 'donate:123', 'later:0', '1800000000000']) {
      expect(parseEmailPromptRecord(raw)).toBeNull();
    }
  });
});

describe('emailStripSeenRecords', () => {
  it('are the two records a close of the old dialog stored: the email ask and its strip stay away 30 days', () => {
    const records = emailStripSeenRecords(now);
    expect(records).toEqual([
      [EMAIL_PROMPT_STORAGE_KEY, `later:${now}`],
      ['bb_waitlist_dismissed', String(now)],
    ]);
    const after = (days) => store(Object.fromEntries(records));
    expect(emailPromptEligible(after(), now + 29 * DAY)).toBe(false);
    expect(shouldShowWaitlistStrip(after(), { triggered: true, now: now + 29 * DAY })).toBe(false);
    expect(emailPromptEligible(after(), now + 30 * DAY)).toBe(true);
    expect(shouldShowWaitlistStrip(after(), { triggered: true, now: now + 30 * DAY })).toBe(true);
  });

  it('never touch a sign-up', () => {
    expect(emailStripSeenRecords(now).map(([key]) => key)).not.toContain('bb_waitlist_submitted');
  });
});

describe('emailPromptEligible', () => {
  it('is eligible for someone who has never been asked', () => {
    expect(emailPromptEligible(store(), now)).toBe(true);
    expect(emailPromptEligible(store({ [EMAIL_PROMPT_STORAGE_KEY]: 'garbage' }), now)).toBe(true);
  });

  it('a `later:<ms>` record already stored keeps the email ask quiet for its 30 days', () => {
    expect(EMAIL_PROMPT_COOLDOWN_MS).toBe(30 * DAY);
    const at = (daysAgo) => store(emailRecord(now - daysAgo * DAY));
    expect(emailPromptEligible(at(29), now)).toBe(false);
    expect(emailPromptEligible(at(30), now)).toBe(true);
  });

  it('honours a "no" to the strip or a requested dialog (bb_waitlist_dismissed) for 30 days too', () => {
    const at = (daysAgo) => store({ bb_waitlist_dismissed: String(now - daysAgo * DAY) });
    expect(emailPromptEligible(at(1), now)).toBe(false);
    expect(emailPromptEligible(at(29), now)).toBe(false);
    expect(emailPromptEligible(at(31), now)).toBe(true);
  });

  it('never asks a visitor who already gave an email — from storage or from this session', () => {
    expect(emailPromptEligible(store({ bb_waitlist_submitted: 'true' }), now)).toBe(false);
    expect(emailPromptEligible(store(), now, { submitted: true })).toBe(false);
    // Not even 30+ days on.
    const long = store({ bb_waitlist_submitted: 'true', ...emailRecord(now - 400 * DAY) });
    expect(emailPromptEligible(long, now)).toBe(false);
  });

  it('fails CLOSED without a working store (nowhere to remember a no)', () => {
    expect(emailPromptEligible(null, now)).toBe(false);
    expect(emailPromptEligible(undefined, now)).toBe(false);
    expect(emailPromptEligible(throwing, now)).toBe(false);
  });
});

describe('chooseDeepUseAsk', () => {
  it('weights the two-way choice 60/40 towards donate', () => {
    expect(DEEP_USE_DONATE_WEIGHT).toBe(0.6);
    expect(chooseDeepUseAsk(store(), now, { random: dice(0.59) })).toBe('donate');
    expect(chooseDeepUseAsk(store(), now, { random: dice(0.61) })).toBe('email');
    // The boundary belongs to email: random() < weight is donate.
    expect(chooseDeepUseAsk(store(), now, { random: dice(0.6) })).toBe('email');
    expect(chooseDeepUseAsk(store(), now, { random: dice(0) })).toBe('donate');
  });

  it('a uniform spread of rolls lands 60/40', () => {
    const counts = { donate: 0, email: 0 };
    for (let i = 0; i < 1000; i += 1) {
      counts[chooseDeepUseAsk(store(), now, { random: () => (i + 0.5) / 1000 })] += 1;
    }
    expect(counts).toEqual({ donate: 600, email: 400 });
  });

  it('defaults to Math.random', () => {
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    expect(chooseDeepUseAsk(store(), now)).toBe('email');
    spy.mockReturnValue(0.01);
    expect(chooseDeepUseAsk(store(), now)).toBe('donate');
    spy.mockRestore();
  });

  it('only donate eligible → donate, without rolling', () => {
    const random = dice(0.99);
    expect(chooseDeepUseAsk(store(emailQuiet), now, { random })).toBe('donate');
    expect(chooseDeepUseAsk(store({ bb_waitlist_submitted: 'true' }), now, { random })).toBe('donate');
    expect(chooseDeepUseAsk(store(), now, { random, submitted: true })).toBe('donate');
    expect(random).not.toHaveBeenCalled();
  });

  it('only email eligible → email, without rolling', () => {
    const random = dice(0);
    expect(chooseDeepUseAsk(store(donateQuiet), now, { random })).toBe('email');
    const tapped = { [DONATE_PROMPT_STORAGE_KEY]: donatePromptRecord('donate', now - 60 * DAY) };
    expect(chooseDeepUseAsk(store(tapped), now, { random })).toBe('email');
    expect(random).not.toHaveBeenCalled();
  });

  it('neither eligible → the email strip while its own gate is open, otherwise no ask', () => {
    const random = dice(0.5);
    // An email-ask record with no "no" and no sign-up: the strip's own gate is still open.
    expect(chooseDeepUseAsk(store({ ...donateQuiet, ...emailQuiet }), now, { random })).toBe('email');
    expect(chooseDeepUseAsk(store({ ...donateQuiet, ...emailQuiet, ...dismissed }), now, { random })).toBeNull();
    expect(chooseDeepUseAsk(store({ ...donateQuiet, ...dismissed }), now, { random })).toBeNull();
    expect(chooseDeepUseAsk(store({ ...donateQuiet, bb_waitlist_submitted: 'true' }), now, { random })).toBeNull();
    expect(chooseDeepUseAsk(store({ ...donateQuiet, ...emailQuiet }), now, { random, submitted: true })).toBeNull();
    expect(random).not.toHaveBeenCalled();
  });

  it('a store that throws on read fails both asks closed: no ask', () => {
    expect(chooseDeepUseAsk(throwing, now, { random: dice(0) })).toBeNull();
  });

  it('asks nothing without a store', () => {
    expect(chooseDeepUseAsk(null, now, { random: dice(0) })).toBeNull();
  });
});

describe('askCanBeSeen', () => {
  it('only in a visible tab with no dialog or sheet open', () => {
    expect(askCanBeSeen({ hidden: false, dialogOpen: false })).toBe(true);
    expect(askCanBeSeen({ hidden: true, dialogOpen: false })).toBe(false);
    expect(askCanBeSeen({ hidden: false, dialogOpen: true })).toBe(false);
    expect(askCanBeSeen({ hidden: true, dialogOpen: true })).toBe(false);
  });
});
