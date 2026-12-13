import { describe, expect, it } from 'vitest';

import { pushKeysUsable } from '../src/lib/push-keys.js';

// The keys a browser's PushSubscription.toJSON() hands over (src/app/state/watch.tsx posts them):
// p256dh is an uncompressed P-256 public key, 65 bytes starting 0x04; auth is a 16-byte secret.
// Both base64url, no padding. These two were made the way a browser makes them.
const P256DH = 'BMWcF7k1arE71wezaMtqjheBnFOxQ_YiCDyt9CqZRUFH16079LpZceZAugI4hCnUg3obKMyDKR3GshIlBecZL44';
const AUTH = 'GprpD0yhqVknedteClnKOA';

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

describe('pushKeysUsable', () => {
  it('accepts the keys a browser sends', () => {
    expect(pushKeysUsable(P256DH, AUTH)).toBe(true);
  });

  it('accepts them padded, or in the standard base64 alphabet', () => {
    const key = Buffer.from(P256DH, 'base64url');
    const secret = Buffer.from(AUTH, 'base64url');
    expect(pushKeysUsable(key.toString('base64'), secret.toString('base64'))).toBe(true);
    expect(pushKeysUsable(`${P256DH}=`, `${AUTH}==`)).toBe(true);
  });

  it('accepts a longer auth secret (at least 16 bytes)', () => {
    expect(pushKeysUsable(P256DH, b64url(new Uint8Array(32).fill(9)))).toBe(true);
  });

  it('refuses a p256dh that is not 65 bytes', () => {
    expect(pushKeysUsable(b64url([4, ...new Uint8Array(63)]), AUTH)).toBe(false);
    expect(pushKeysUsable(b64url([4, ...new Uint8Array(65)]), AUTH)).toBe(false);
  });

  it('refuses a 65-byte p256dh that does not begin with 0x04 (not an uncompressed key)', () => {
    expect(pushKeysUsable(b64url([2, ...new Uint8Array(64)]), AUTH)).toBe(false);
  });

  it('refuses an auth secret under 16 bytes', () => {
    expect(pushKeysUsable(P256DH, b64url(new Uint8Array(15)))).toBe(false);
  });

  it('refuses text that is not base64 at all, and anything that is not a string', () => {
    expect(pushKeysUsable('p256dh-key', 'auth-key')).toBe(false);
    expect(pushKeysUsable(`${P256DH.slice(0, 40)} ${P256DH.slice(40)}`, AUTH)).toBe(false);
    expect(pushKeysUsable(`${P256DH}!`, AUTH)).toBe(false);
    expect(pushKeysUsable(P256DH, `${AUTH}===`)).toBe(false);
    expect(pushKeysUsable('', AUTH)).toBe(false);
    expect(pushKeysUsable(undefined, AUTH)).toBe(false);
    expect(pushKeysUsable(P256DH, null)).toBe(false);
    expect(pushKeysUsable(123, AUTH)).toBe(false);
  });
});
