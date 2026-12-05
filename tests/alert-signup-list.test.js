// The Resend side of the disruption-email signup (api/_alert-signup-list.ts): a signup that asked
// for the emails is added as a contact in the RESEND_ALERTS_SEGMENT_ID segment, after the response,
// bounded, fail-soft, with one log line that never holds the address. Nothing here sends anything
// to a list. The SDK is mocked: no test makes a Resend call.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const contactsCreate = vi.fn();
const segmentsAdd = vi.fn();
const resendCtor = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn(function (key) {
    resendCtor(key);
    return { contacts: { create: contactsCreate, segments: { add: segmentsAdd } } };
  }),
}));

const background = vi.hoisted(() => ({ tasks: [] }));
vi.mock('@vercel/functions', () => ({
  waitUntil: vi.fn((promise) => {
    background.tasks.push(promise);
  }),
}));

import { waitUntil } from '@vercel/functions';
import { ALERT_LIST_SYNC_BUDGET_MS, addToAlertList, queueAlertListSync } from '../api/_alert-signup-list.js';

const EMAIL = 'flyer.one+ua@example.com';
const SEGMENT = 'seg_0b1d2c3e-alerts';

let log;
let warn;
let error;
function everyLogged() {
  return [...log.mock.calls, ...warn.mock.calls, ...error.mock.calls].map((args) => args.map(String).join(' '));
}

beforeEach(() => {
  vi.clearAllMocks();
  background.tasks.length = 0;
  process.env.RESEND_API_KEY = 're_test_key';
  process.env.RESEND_ALERTS_SEGMENT_ID = SEGMENT;
  contactsCreate.mockResolvedValue({ data: { id: 'ct_1', object: 'contact' }, error: null, headers: null });
  segmentsAdd.mockResolvedValue({ data: { id: SEGMENT }, error: null, headers: null });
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
});

describe('addToAlertList', () => {
  it('creates the contact inside the segment, with the call shape the v6 SDK declares', async () => {
    const result = await addToAlertList(EMAIL);
    expect(result).toEqual({ outcome: 'added', contact: 'new' });
    expect(resendCtor).toHaveBeenCalledWith('re_test_key');
    expect(contactsCreate).toHaveBeenCalledTimes(1);
    const [payload, options] = contactsCreate.mock.calls[0];
    // segments, not the deprecated audienceId; the global unsubscribed flag is never touched.
    expect(payload).toEqual({ email: EMAIL, segments: [{ id: SEGMENT }] });
    expect(payload).not.toHaveProperty('unsubscribed');
    expect(payload).not.toHaveProperty('audienceId');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(segmentsAdd).not.toHaveBeenCalled();
    expect(everyLogged()).toEqual(['alert-list: added (new contact)']);
  });

  it('trims the segment id it was configured with', async () => {
    process.env.RESEND_ALERTS_SEGMENT_ID = `  ${SEGMENT}\n`;
    await addToAlertList(EMAIL);
    expect(contactsCreate.mock.calls[0][0].segments).toEqual([{ id: SEGMENT }]);
  });

  it('an address Resend already holds: create is refused, so the contact is added to the segment', async () => {
    contactsCreate.mockResolvedValue({
      data: null,
      error: { name: 'validation_error', statusCode: 422, message: `Contact ${EMAIL} already exists` },
      headers: null,
    });
    const result = await addToAlertList(EMAIL);
    expect(result).toEqual({ outcome: 'added', contact: 'existing' });
    expect(segmentsAdd).toHaveBeenCalledWith({ email: EMAIL, segmentId: SEGMENT }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(everyLogged()).toEqual(['alert-list: added (existing contact; create said validation_error 422)']);
  });

  it('percent-encodes an address that would change the segments.add path', async () => {
    contactsCreate.mockResolvedValue({ data: null, error: { name: 'validation_error', statusCode: 422, message: '' }, headers: null });
    await addToAlertList('a/b@example.com');
    expect(segmentsAdd.mock.calls[0][0]).toEqual({ email: 'a%2Fb%40example.com', segmentId: SEGMENT });
  });

  it('both calls refused: one failed line naming both, never the address', async () => {
    contactsCreate.mockResolvedValue({ data: null, error: { name: 'validation_error', statusCode: 422, message: `bad ${EMAIL}` }, headers: null });
    segmentsAdd.mockResolvedValue({ data: null, error: { name: 'not_found', statusCode: 404, message: `/contacts/${EMAIL}/segments/${SEGMENT} not found` }, headers: null });
    const result = await addToAlertList(EMAIL);
    expect(result).toEqual({ outcome: 'failed', reason: 'create: validation_error 422; segments.add: not_found 404' });
    expect(log).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('alert-list: failed (create: validation_error 422; segments.add: not_found 404)');
    for (const line of everyLogged()) expect(line).not.toContain(EMAIL);
  });

  it('a sending-only key is a soft failure with a clear reason, and no second call', async () => {
    contactsCreate.mockResolvedValue({
      data: null,
      error: { name: 'restricted_api_key', statusCode: 401, message: 'This API key is restricted to only send emails' },
      headers: null,
    });
    const result = await addToAlertList(EMAIL);
    expect(result?.outcome).toBe('failed');
    expect(segmentsAdd).not.toHaveBeenCalled();
    expect(everyLogged()).toEqual([
      'alert-list: failed (restricted_api_key 401: this key can only send emails; adding contacts needs a full-access Resend key)',
    ]);
  });

  it('a throw (the SDK or the network) is a failure line with the error class only', async () => {
    contactsCreate.mockRejectedValue(new TypeError(`fetch failed for https://api.resend.com/contacts/${EMAIL}`));
    const result = await addToAlertList(EMAIL);
    expect(result).toEqual({ outcome: 'failed', reason: 'threw: TypeError' });
    expect(everyLogged()).toEqual(['alert-list: failed (threw: TypeError)']);
  });

  it('a hang is abandoned at the budget and its request aborted', async () => {
    vi.useFakeTimers();
    let signal;
    contactsCreate.mockImplementation((_payload, options) => {
      signal = options.signal;
      return new Promise(() => {});
    });
    const pending = addToAlertList(EMAIL);
    await vi.advanceTimersByTimeAsync(ALERT_LIST_SYNC_BUDGET_MS);
    await expect(pending).resolves.toEqual({ outcome: 'failed', reason: `timed out after ${ALERT_LIST_SYNC_BUDGET_MS}ms` });
    expect(signal.aborted).toBe(true);
    expect(everyLogged()).toEqual([`alert-list: failed (timed out after ${ALERT_LIST_SYNC_BUDGET_MS}ms)`]);
  });

  it('the budget covers both calls together', async () => {
    vi.useFakeTimers();
    contactsCreate.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ data: null, error: { name: 'validation_error', statusCode: 422, message: '' }, headers: null }), 3000)),
    );
    segmentsAdd.mockImplementation(() => new Promise(() => {}));
    const pending = addToAlertList(EMAIL);
    await vi.advanceTimersByTimeAsync(ALERT_LIST_SYNC_BUDGET_MS);
    await expect(pending).resolves.toMatchObject({ outcome: 'failed', reason: expect.stringMatching(/^timed out/) });
  });

  it('no RESEND_ALERTS_SEGMENT_ID: nothing at all, not even a log line', async () => {
    delete process.env.RESEND_ALERTS_SEGMENT_ID;
    expect(await addToAlertList(EMAIL)).toBeNull();
    process.env.RESEND_ALERTS_SEGMENT_ID = '   ';
    expect(await addToAlertList(EMAIL)).toBeNull();
    expect(resendCtor).not.toHaveBeenCalled();
    expect(everyLogged()).toEqual([]);
  });

  it('a segment but no RESEND_API_KEY: skipped, said once', async () => {
    delete process.env.RESEND_API_KEY;
    expect(await addToAlertList(EMAIL)).toEqual({ outcome: 'skipped', reason: 'no RESEND_API_KEY' });
    expect(resendCtor).not.toHaveBeenCalled();
    expect(everyLogged()).toEqual(['alert-list: skipped (no RESEND_API_KEY)']);
  });
});

describe('queueAlertListSync', () => {
  it('hands the sync to waitUntil and returns at once', async () => {
    let resolveCreate;
    contactsCreate.mockImplementation(() => new Promise((resolve) => { resolveCreate = resolve; }));
    const task = queueAlertListSync(EMAIL);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(waitUntil.mock.calls[0][0]).toBe(task);
    await vi.waitFor(() => expect(contactsCreate).toHaveBeenCalledTimes(1));
    resolveCreate({ data: { id: 'ct_2' }, error: null, headers: null });
    await expect(task).resolves.toEqual({ outcome: 'added', contact: 'new' });
  });

  it('starts nothing when the segment is not configured', () => {
    delete process.env.RESEND_ALERTS_SEGMENT_ID;
    expect(queueAlertListSync(EMAIL)).toBeNull();
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it('never rejects, whatever the SDK does', async () => {
    contactsCreate.mockImplementation(() => {
      throw new Error(`sync explosion ${EMAIL}`);
    });
    const task = queueAlertListSync(EMAIL);
    await expect(task).resolves.toEqual({ outcome: 'failed', reason: 'threw: Error' });
    for (const line of everyLogged()) expect(line).not.toContain(EMAIL);
  });
});
