// api/_model-errors.ts: reading a thrown model-call error without importing the SDK. With
// @anthropic-ai/sdk 0.100 a thrown API error carries `.status` and `.error`, the parsed JSON body
// `{ type: 'error', error: { type, message, details? } }`. Every helper takes any thrown value and
// never throws.
import { describe, expect, it } from 'vitest';

import { isBillingMessage, isCredentialMissingError, isCreditBalanceError, isOwnSpendLimitError, isSpendLimitError, mayHaveBeenBilled, modelErrorCode } from '../api/_model-errors.js';

/** A thrown API error shaped like the SDK's: the message is the SDK's, the body is the API's. */
function apiError(status, type, message, details) {
  const body = { type: 'error', error: { type, message, ...(details ? { details } : {}) } };
  return Object.assign(new Error(`${status} ${JSON.stringify(body)}`), { status, error: body });
}

const SPEND_LIMIT_429 = apiError(429, 'rate_limit_error', 'Your organization has reached its monthly spend limit.', { error_code: 'enforced_spend_limit_reached' });
const OWN_LIMIT_400 = apiError(400, 'invalid_request_error', 'You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.');
const OWN_WORKSPACE_LIMIT_400 = apiError(400, 'invalid_request_error', 'You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.');
const PLAIN_429 = apiError(429, 'rate_limit_error', 'Number of request tokens has exceeded your per-minute rate limit');
const PLAIN_400 = apiError(400, 'invalid_request_error', 'max_tokens: must be greater than or equal to 1');

/** Values a catch block can receive that are not errors at all, or are hostile to read. */
const ODD_VALUES = [
  null,
  undefined,
  'a string',
  42,
  {},
  { error: null },
  { status: null },
  { get status() { throw new Error('getter'); }, get error() { throw new Error('getter'); }, get message() { throw new Error('getter'); }, get name() { throw new Error('getter'); } },
];

describe('modelErrorCode', () => {
  it('reads error.details.error_code from the SDK-parsed body', () => {
    expect(modelErrorCode(SPEND_LIMIT_429)).toBe('enforced_spend_limit_reached');
  });

  it('also accepts the body itself, and an errorCode property', () => {
    expect(modelErrorCode({ error: { details: { error_code: 'from_body' } } })).toBe('from_body');
    expect(modelErrorCode({ errorCode: 'from_property' })).toBe('from_property');
  });

  it('is null when there is no string code, and never throws', () => {
    expect(modelErrorCode(PLAIN_429)).toBeNull();
    expect(modelErrorCode({ error: { error: { details: { error_code: 7 } } } })).toBeNull();
    expect(modelErrorCode({ error: { error: { details: { error_code: '' } } } })).toBeNull();
    for (const value of ODD_VALUES) expect(modelErrorCode(value)).toBeNull();
  });
});

describe('isSpendLimitError (the monthly spend limit, not a rate limit)', () => {
  it('is a 429 carrying enforced_spend_limit_reached', () => {
    expect(isSpendLimitError(SPEND_LIMIT_429)).toBe(true);
    expect(isSpendLimitError({ status: 429, errorCode: 'enforced_spend_limit_reached' })).toBe(true);
  });

  it('is not a plain 429, the code under another status, or the code with no status', () => {
    expect(isSpendLimitError(PLAIN_429)).toBe(false);
    expect(isSpendLimitError({ status: 400, errorCode: 'enforced_spend_limit_reached' })).toBe(false);
    expect(isSpendLimitError({ errorCode: 'enforced_spend_limit_reached' })).toBe(false);
    for (const value of ODD_VALUES) expect(isSpendLimitError(value)).toBe(false);
  });
});

describe('isBillingMessage (moved verbatim from api/delay-explain.ts)', () => {
  it('matches the credit and billing wording, from the body or the message', () => {
    expect(isBillingMessage(apiError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'))).toBe(true);
    expect(isBillingMessage(new Error('Your credit balance is too low to access the Anthropic API'))).toBe(true);
    for (const word of ['billing', 'payment', 'insufficient', 'quota', 'upgrade', 'plan']) {
      expect(isBillingMessage({ message: `something about ${word}` }), word).toBe(true);
    }
  });

  it('does not match an ordinary rejection, nor a spend limit the owner set', () => {
    expect(isBillingMessage(PLAIN_400)).toBe(false);
    expect(isBillingMessage(new Error('invalid request: bad field'))).toBe(false);
    // Why isOwnSpendLimitError exists: this wording is not billing wording.
    expect(isBillingMessage(OWN_LIMIT_400)).toBe(false);
    expect(isBillingMessage(OWN_WORKSPACE_LIMIT_400)).toBe(false);
    for (const value of ODD_VALUES) expect(isBillingMessage(value)).toBe(false);
  });
});

describe('isCreditBalanceError (the brief\'s narrow matcher: a 400 naming the credit balance)', () => {
  it('matches the Claude API\'s low-credit wording on a 400', () => {
    expect(isCreditBalanceError(apiError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.'))).toBe(true);
    expect(isCreditBalanceError({ status: 400, message: 'Your credit balance is too low' })).toBe(true);
  });

  it('is not a 400 that only happens to contain a word the wide matcher accepts', () => {
    // isBillingMessage matches the bare `plan` inside these; a brief labelled as a billing problem
    // would send its reader to the wrong place.
    expect(isCreditBalanceError(apiError(400, 'invalid_request_error', 'messages.0.content: explanation text is too long'))).toBe(false);
    expect(isCreditBalanceError(apiError(400, 'invalid_request_error', 'output_config.format.schema: unsupported keyword in flight plan'))).toBe(false);
    expect(isCreditBalanceError(apiError(402, 'billing_error', 'Your credit balance is too low'))).toBe(false);
    expect(isCreditBalanceError(null)).toBe(false);
  });
});

describe('isOwnSpendLimitError (a spend limit the account owner set: a 400)', () => {
  it('matches the organization and workspace wording on a 400', () => {
    expect(isOwnSpendLimitError(OWN_LIMIT_400)).toBe(true);
    expect(isOwnSpendLimitError(OWN_WORKSPACE_LIMIT_400)).toBe(true);
    expect(isOwnSpendLimitError(Object.assign(new Error('You have reached your specified API usage limits.'), { status: 400 }))).toBe(true);
  });

  it('is not an unrelated 400, nor the same wording under another status', () => {
    expect(isOwnSpendLimitError(PLAIN_400)).toBe(false);
    expect(isOwnSpendLimitError({ ...OWN_LIMIT_400, status: 429, error: OWN_LIMIT_400.error, message: OWN_LIMIT_400.message })).toBe(false);
    expect(isOwnSpendLimitError(new Error('You have reached your specified API usage limits.'))).toBe(false);
    for (const value of ODD_VALUES) expect(isOwnSpendLimitError(value)).toBe(false);
  });
});

describe('isCredentialMissingError (the SDK had no usable credential and sent nothing)', () => {
  const NOT_RESOLVED = new Error('Could not resolve authentication method. Expected one of apiKey, authToken, credentials, config, or profile to be set.');

  it("matches the SDK's own refusal, which has no HTTP status", () => {
    expect(isCredentialMissingError(NOT_RESOLVED)).toBe(true);
  });

  it('is not an answer from the API, nor any other failure without a status', () => {
    expect(isCredentialMissingError(Object.assign(new Error('Could not resolve authentication method'), { status: 401 }))).toBe(false);
    expect(isCredentialMissingError(new TypeError('fetch failed'))).toBe(false);
    for (const value of ODD_VALUES) expect(isCredentialMissingError(value)).toBe(false);
  });

  it('was never sent, so it cannot have been billed', () => {
    expect(mayHaveBeenBilled(NOT_RESOLVED)).toBe(false);
  });
});

describe('mayHaveBeenBilled', () => {
  it('is true for an abort or a timeout', () => {
    expect(mayHaveBeenBilled(Object.assign(new Error('Request was aborted.'), { name: 'AbortError' }))).toBe(true);
    expect(mayHaveBeenBilled(new Error('Request was aborted.'))).toBe(true);
    expect(mayHaveBeenBilled(new Error('Request timed out.'))).toBe(true);
    expect(mayHaveBeenBilled(new Error('timeout'))).toBe(true);
  });

  it('is false when the API answered with an HTTP status', () => {
    for (const status of [400, 401, 402, 403, 404, 413, 429, 500, 503, 529, '529']) {
      expect(mayHaveBeenBilled({ status, message: 'answered' }), String(status)).toBe(false);
    }
    expect(mayHaveBeenBilled(SPEND_LIMIT_429)).toBe(false);
    expect(mayHaveBeenBilled(PLAIN_400)).toBe(false);
  });

  it('is true when there is no status: a dropped connection may have run', () => {
    expect(mayHaveBeenBilled(new TypeError('fetch failed'))).toBe(true);
    expect(mayHaveBeenBilled({ status: null })).toBe(true);
    expect(mayHaveBeenBilled({ status: undefined })).toBe(true);
    expect(mayHaveBeenBilled({ status: 'not a number' })).toBe(true);
    expect(mayHaveBeenBilled({ status: 0 })).toBe(true);
    for (const value of ODD_VALUES) expect(mayHaveBeenBilled(value)).toBe(true);
  });
});
