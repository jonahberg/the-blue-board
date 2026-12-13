import { describe, expect, it } from 'vitest';

import { pushFailureKind } from '../src/lib/push-failure.js';

// Failed sends are sorted into gone, cannot-work and passing (api/cron/watch-alerts.ts acts on
// the kind; api/_web-push.ts sendPush reports the facts).
const answered = (statusCode) => ({ ok: false, statusCode, gone: statusCode === 404 || statusCode === 410, stage: 'response' });

describe('pushFailureKind', () => {
  it('is null for a send that went through', () => {
    expect(pushFailureKind({ ok: true, statusCode: 201, gone: false })).toBeNull();
  });

  it.each([404, 410])('HTTP %i is gone: the address no longer exists', (code) => {
    expect(pushFailureKind(answered(code))).toBe('gone');
  });

  it.each([400, 413])('HTTP %i is cannot-work: the message itself was refused', (code) => {
    expect(pushFailureKind(answered(code))).toBe('cannot-work');
  });

  it('a message that could not be built for the stored keys is cannot-work', () => {
    expect(pushFailureKind({ ok: false, statusCode: 0, gone: false, stage: 'message' })).toBe('cannot-work');
  });

  it('an address that is not on the push-service list is cannot-work', () => {
    expect(pushFailureKind({ ok: false, statusCode: 0, gone: false, stage: 'endpoint' })).toBe('cannot-work');
  });

  it.each([429, 500, 502, 503, 504, 401, 403])('HTTP %i is passing', (code) => {
    expect(pushFailureKind(answered(code))).toBe('passing');
  });

  it('a network error or timeout (no answer) is passing', () => {
    expect(pushFailureKind({ ok: false, statusCode: 0, gone: false, stage: 'network' })).toBe('passing');
    // A result without a stage is read by its status code alone.
    expect(pushFailureKind({ ok: false, statusCode: 0, gone: false })).toBe('passing');
    expect(pushFailureKind({ ok: false, statusCode: 503, gone: false })).toBe('passing');
  });

  it('any other answer is passing: retried, never a reason to remove the row', () => {
    for (const code of [302, 402, 405, 408, 422, 451]) expect(pushFailureKind(answered(code))).toBe('passing');
  });

  it('reads the status code, not the gone flag alone', () => {
    expect(pushFailureKind({ ok: false, statusCode: 410, gone: false })).toBe('gone');
  });
});
