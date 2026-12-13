// ═══ ARE A SUBSCRIPTION'S KEYS USABLE? ═══
// api/push-subscribe.ts stores a browser's push keys only when a message can be encrypted to them
// (RFC 8291, the checks web-push makes before every send): `p256dh` is the browser's P-256 public
// key, uncompressed, so 65 bytes beginning 0x04; `auth` is a secret of at least 16 bytes. A browser
// sends both base64url without padding (PushSubscription.toJSON, posted by src/app/state/watch.tsx);
// padding and the standard base64 alphabet are accepted too, as web-push reads them.
//
// DOM-free (atob is in every browser and in Node); tested in tests/push-keys.test.js.

const BASE64_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;

/** The decoded bytes as a binary string, or null when the text is not base64. */
function decode(text) {
  if (typeof text !== 'string' || !BASE64_RE.test(text)) return null;
  try {
    return atob(text.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return null;
  }
}

/**
 * @param {unknown} p256dh
 * @param {unknown} auth
 * @returns {boolean}
 */
export function pushKeysUsable(p256dh, auth) {
  const key = decode(p256dh);
  const secret = decode(auth);
  return key !== null && key.length === 65 && key.charCodeAt(0) === 0x04 && secret !== null && secret.length >= 16;
}
