// api/_alert-signup-list.ts: one enrolled address added to the RESEND_ALERTS_SEGMENT_ID segment for
// the hourly catch-up job, bounded, fail-soft, logging nothing (the job writes one line per run), and
// WITHOUT ever changing a contact's subscription state: the address goes to contacts.segments.add
// first, and a contact is created only when Resend says it holds none. Nothing here sends anything
// to a list. The SDK is mocked: no test makes a Resend call.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const contactsCreate = vi.fn();
const contactsUpdate = vi.fn();
const segmentsAdd = vi.fn();
const resendCtor = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn(function (key) {
    resendCtor(key);
    return { contacts: { create: contactsCreate, update: contactsUpdate, segments: { add: segmentsAdd } } };
  }),
}));

import { ALERT_LIST_SYNC_BUDGET_MS, addToAlertList } from '../api/_alert-signup-list.js';

const EMAIL = 'flyer.one+ua@example.com';
const SEGMENT = 'seg_0b1d2c3e-alerts';
const NO_CONTACT = { data: null, error: { name: 'not_found', statusCode: 404, message: 'Contact not found' }, headers: null };

let log;
let warn;
let error;
function everyLogged() {
  return [...log.mock.calls, ...warn.mock.calls, ...error.mock.calls].map((args) => args.map(String).join(' '));
}
function everyPayload() {
  return [...segmentsAdd.mock.calls, ...contactsCreate.mock.calls].map(([payload]) => payload);
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.RESEND_API_KEY = 're_test_key';
  process.env.RESEND_ALERTS_SEGMENT_ID = SEGMENT;
  segmentsAdd.mockResolvedValue({ data: { id: SEGMENT }, error: null, headers: null });
  contactsCreate.mockResolvedValue({ data: { id: 'ct_1', object: 'contact' }, error: null, headers: null });
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  log.mockRestore();
  warn.mockRestore();
  error.mockRestore();
  delete process.env.RESEND_API_KEY;
  delete process.env.RESEND_ALERTS_SEGMENT_ID;
  // Whatever happened, the subscription state was never sent and never updated, and nothing logged.
  for (const payload of everyPayload()) expect(payload).not.toHaveProperty('unsubscribed');
  expect(contactsUpdate).not.toHaveBeenCalled();
  expect(everyLogged()).toEqual([]);
});

describe('addToAlertList', () => {
  it('first adds the address to the segment, with the call shape the v6 SDK declares', async () => {
    const result = await addToAlertList(EMAIL);
    expect(result).toEqual({ outcome: 'added', contact: 'existing' });
    expect(resendCtor).toHaveBeenCalledWith('re_test_key');
    expect(segmentsAdd).toHaveBeenCalledTimes(1);
    const [payload, options] = segmentsAdd.mock.calls[0];
    expect(payload).toEqual({ email: EMAIL, segmentId: SEGMENT });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    // A contact Resend already holds is never sent to create.
    expect(contactsCreate).not.toHaveBeenCalled();
  });

  it('Resend holds no such contact: creates it inside the segment (segments, not audienceId; no unsubscribed)', async () => {
    segmentsAdd.mockResolvedValue(NO_CONTACT);
    const result = await addToAlertList(EMAIL);
    expect(result).toEqual({ outcome: 'added', contact: 'new' });
    expect(contactsCreate).toHaveBeenCalledTimes(1);
    const [payload, options] = contactsCreate.mock.calls[0];
    expect(payload).toEqual({ email: EMAIL, segments: [{ id: SEGMENT }] });
    expect(payload).not.toHaveProperty('audienceId');
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('any other refusal is a soft failure and create never runs (an unsubscribed contact stays unsubscribed)', async () => {
    const reasons = [];
    for (const refusal of [
      { name: 'validation_error', statusCode: 422, message: 'Contact is unsubscribed' },
      { name: 'not_found', statusCode: 404, message: 'Segment not found' },
      { name: 'rate_limit_exceeded', statusCode: 429, message: 'Too many requests' },
      { name: 'application_error', statusCode: 500, message: 'Internal server error' },
    ]) {
      segmentsAdd.mockResolvedValueOnce({ data: null, error: refusal, headers: null });
      const result = await addToAlertList(EMAIL);
      expect(result?.outcome, refusal.name).toBe('failed');
      reasons.push(result.reason);
    }
    expect(reasons).toEqual([
      'segments.add: validation_error 422',
      'segments.add: not_found 404',
      'segments.add: rate_limit_exceeded 429',
      'segments.add: application_error 500',
    ]);
    expect(contactsCreate).not.toHaveBeenCalled();
  });

  it('trims the segment id it was configured with', async () => {
    process.env.RESEND_ALERTS_SEGMENT_ID = `  ${SEGMENT}\n`;
    await addToAlertList(EMAIL);
    expect(segmentsAdd.mock.calls[0][0].segmentId).toBe(SEGMENT);
  });

  it('percent-encodes an address that would change the segments.add path (create gets it as typed)', async () => {
    segmentsAdd.mockResolvedValue(NO_CONTACT);
    await addToAlertList('a/b@example.com');
    expect(segmentsAdd.mock.calls[0][0]).toEqual({ email: 'a%2Fb%40example.com', segmentId: SEGMENT });
    expect(contactsCreate.mock.calls[0][0].email).toBe('a/b@example.com');
  });

  it('create refused too: a failure whose reason never holds the address', async () => {
    segmentsAdd.mockResolvedValue({ data: null, error: { name: 'not_found', statusCode: 404, message: `Contact ${EMAIL} not found` }, headers: null });
    contactsCreate.mockResolvedValue({ data: null, error: { name: 'validation_error', statusCode: 422, message: `bad ${EMAIL}` }, headers: null });
    const result = await addToAlertList(EMAIL);
    expect(result).toEqual({ outcome: 'failed', reason: 'create: validation_error 422' });
    expect(result.reason).not.toContain(EMAIL);
  });

  it('a sending-only key is a soft failure with a clear reason, and no second call', async () => {
    segmentsAdd.mockResolvedValue({
      data: null,
      error: { name: 'restricted_api_key', statusCode: 401, message: 'This API key is restricted to only send emails' },
      headers: null,
    });
    const result = await addToAlertList(EMAIL);
    expect(result).toEqual({
      outcome: 'failed',
      reason: 'segments.add: restricted_api_key 401: this key can only send emails; adding contacts needs a full-access Resend key',
    });
    expect(contactsCreate).not.toHaveBeenCalled();
  });

  it('a throw (the SDK or the network) is a failure with the error class only', async () => {
    segmentsAdd.mockRejectedValue(new TypeError(`fetch failed for https://api.resend.com/contacts/${EMAIL}/segments/${SEGMENT}`));
    const result = await addToAlertList(EMAIL);
    expect(result).toEqual({ outcome: 'failed', reason: 'threw: TypeError' });
  });

  it('a synchronous throw inside the SDK never rejects', async () => {
    segmentsAdd.mockImplementation(() => {
      throw new Error(`sync explosion ${EMAIL}`);
    });
    await expect(addToAlertList(EMAIL)).resolves.toEqual({ outcome: 'failed', reason: 'threw: Error' });
  });

  it('a hang is abandoned at the budget and its request aborted', async () => {
    vi.useFakeTimers();
    let signal;
    segmentsAdd.mockImplementation((_payload, options) => {
      signal = options.signal;
      return new Promise(() => {});
    });
    const pending = addToAlertList(EMAIL);
    await vi.advanceTimersByTimeAsync(ALERT_LIST_SYNC_BUDGET_MS);
    await expect(pending).resolves.toEqual({ outcome: 'failed', reason: `timed out after ${ALERT_LIST_SYNC_BUDGET_MS}ms` });
    expect(signal.aborted).toBe(true);
  });

  it('the budget covers both calls together', async () => {
    vi.useFakeTimers();
    segmentsAdd.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(NO_CONTACT), 3000)));
    contactsCreate.mockImplementation(() => new Promise(() => {}));
    const pending = addToAlertList(EMAIL);
    await vi.advanceTimersByTimeAsync(ALERT_LIST_SYNC_BUDGET_MS);
    await expect(pending).resolves.toMatchObject({ outcome: 'failed', reason: expect.stringMatching(/^timed out/) });
  });

  it('no RESEND_ALERTS_SEGMENT_ID: nothing at all', async () => {
    delete process.env.RESEND_ALERTS_SEGMENT_ID;
    expect(await addToAlertList(EMAIL)).toBeNull();
    process.env.RESEND_ALERTS_SEGMENT_ID = '   ';
    expect(await addToAlertList(EMAIL)).toBeNull();
    expect(resendCtor).not.toHaveBeenCalled();
    expect(everyLogged()).toEqual([]);
  });

  it('a segment but no RESEND_API_KEY: skipped, no call', async () => {
    delete process.env.RESEND_API_KEY;
    expect(await addToAlertList(EMAIL)).toEqual({ outcome: 'skipped', reason: 'no RESEND_API_KEY' });
    expect(resendCtor).not.toHaveBeenCalled();
  });
});
