import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock @supabase/supabase-js so the real getSupabase() returns a mockable client.
const mockFrom = vi.fn();
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ from: mockFrom })),
}));

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
process.env.NODE_ENV = 'test';
delete process.env.VERCEL_ENV;

import handler from '../api/push-subscribe.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';

let ipCounter = 100;
function uniqueIp() { return '10.0.1.' + (ipCounter++); }

function makeReq(overrides = {}) {
  return {
    method: 'POST',
    headers: { origin: 'https://theblueboard.co', 'x-real-ip': uniqueIp() },
    body: {},
    query: {},
    ...overrides,
  };
}

function makeRes() {
  const res = {
    _status: 0,
    _json: null,
    _headers: {},
    status(code) { res._status = code; return res; },
    json(data) { res._json = data; return res; },
    end() { return res; },
    setHeader(k, v) { res._headers[k] = v; return res; },
  };
  return res;
}

// Keys as a browser's PushSubscription.toJSON() gives them (base64url, no padding): p256dh an
// uncompressed P-256 public key (65 bytes, 0x04 first), auth a 16-byte secret.
const VALID_SUB = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
  keys: {
    p256dh: 'BMWcF7k1arE71wezaMtqjheBnFOxQ_YiCDyt9CqZRUFH16079LpZceZAugI4hCnUg3obKMyDKR3GshIlBecZL44',
    auth: 'GprpD0yhqVknedteClnKOA',
  },
};

function setVapid() {
  process.env.WEB_PUSH_VAPID_PUBLIC_KEY = 'BPublicKey';
  process.env.WEB_PUSH_VAPID_PRIVATE_KEY = 'PrivateKey';
  process.env.WEB_PUSH_CONTACT = 'mailto:test@example.com';
}
function clearVapid() {
  delete process.env.WEB_PUSH_VAPID_PUBLIC_KEY;
  delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
  delete process.env.WEB_PUSH_CONTACT;
}

describe('push-subscribe API', () => {
  let mockUpsert, mockDelete, deleteEq;

  beforeEach(() => {
    vi.clearAllMocks();
    __resetRateLimitersForTests();
    setVapid();
    mockUpsert = vi.fn(() => ({ select: async () => ({ data: [{ id: '1' }], error: null }) }));
    deleteEq = vi.fn(() => Promise.resolve({ error: null }));
    mockDelete = vi.fn(() => ({ eq: deleteEq }));
    mockFrom.mockReturnValue({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      upsert: mockUpsert, delete: mockDelete,
    });
  });

  afterEach(() => { clearVapid(); });

  it('GET returns configured:true + public key when VAPID env present', async () => {
    const res = makeRes();
    await handler(makeReq({ method: 'GET' }), res);
    expect(res._status).toBe(200);
    expect(res._json.configured).toBe(true);
    expect(res._json.vapidPublicKey).toBe('BPublicKey');
  });

  it('GET reports configured:false when VAPID env absent', async () => {
    clearVapid();
    const res = makeRes();
    await handler(makeReq({ method: 'GET' }), res);
    expect(res._status).toBe(200);
    expect(res._json.configured).toBe(false);
  });

  it('POST returns configured:false (200) when unconfigured — client falls back to in-tab', async () => {
    clearVapid();
    const res = makeRes();
    await handler(makeReq({ body: { subscription: VALID_SUB, watches: [{ flight: 'UA123' }] } }), res);
    expect(res._status).toBe(200);
    expect(res._json.configured).toBe(false);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('keeps the endpoint and subscription keys out of database error logs', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mockUpsert.mockReturnValueOnce({ select: async () => ({ error: { code: '23505', message: JSON.stringify(VALID_SUB) } }) });
      const res = makeRes();
      await handler(makeReq({ body: { subscription: VALID_SUB, watches: [{ flight: 'UA123' }] } }), res);
      expect(res._status).toBe(500);
      expect(log.mock.calls).toEqual([['push-subscribe upsert error:', '23505']]);
    } finally {
      log.mockRestore();
    }
  });

  it('POST upserts a subscription by endpoint with sanitized watches', async () => {
    const res = makeRes();
    await handler(makeReq({
      body: { subscription: VALID_SUB, watches: [{ flight: 'ua123' }, { flight: 'UA456', date: '2026-07-08' }] },
    }), res);
    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
    const [row, opts] = mockUpsert.mock.calls[0];
    expect(opts).toEqual({ onConflict: 'endpoint', ignoreDuplicates: true });
    expect(row.endpoint).toBe(VALID_SUB.endpoint);
    expect(row.watches.map((w) => w.flight)).toEqual(['UA123', 'UA456']);
    expect(row.watches[1].date).toBe('2026-07-08');
    expect(row.failed_count).toBe(0);
  });

  it('POST normalizes UAL-prefix / bare-number flights, dedupes, and drops bad dates', async () => {
    const res = makeRes();
    await handler(makeReq({
      body: {
        subscription: VALID_SUB,
        watches: [
          { flight: 'UAL789' },              // UAL → UA789
          { flight: '123' },                 // bare → UA123
          { flight: 'UA1' },
          { flight: 'UA1' },                 // exact duplicate → collapsed
          { flight: 'UA5', date: 'not-a-date' }, // bad date → dropped, watch kept
        ],
      },
    }), res);
    expect(res._status).toBe(200);
    const [row] = mockUpsert.mock.calls[0];
    expect(row.watches.map((w) => w.flight)).toEqual(['UA789', 'UA123', 'UA1', 'UA5']);
    const ua5 = row.watches.find((w) => w.flight === 'UA5');
    expect(ua5.date).toBeUndefined();
  });

  it('POST drops flight numbers that cannot exist (UA1 to UA9999 only)', async () => {
    const res = makeRes();
    await handler(makeReq({
      body: { subscription: VALID_SUB, watches: [{ flight: 'UA0000' }, { flight: 'UA0' }, { flight: '0' }, { flight: 'UA1' }, { flight: 'UA9999' }] },
    }), res);
    expect(res._status).toBe(200);
    const [row] = mockUpsert.mock.calls[0];
    expect(row.watches.map((w) => w.flight)).toEqual(['UA1', 'UA9999']);
  });

  it('POST reads a leading zero as the same flight (UA0929 is UA929), so a list saved that way keeps working', async () => {
    const res = makeRes();
    await handler(makeReq({ body: { subscription: VALID_SUB, watches: [{ flight: 'UA0929' }, { flight: '0012' }, { flight: 'UAL0007' }] } }), res);
    const [row] = mockUpsert.mock.calls[0];
    expect(row.watches.map((w) => w.flight)).toEqual(['UA929', 'UA12', 'UA7']);
  });

  it('POST rejects an invalid (non-https) endpoint', async () => {
    const res = makeRes();
    await handler(makeReq({
      body: { subscription: { endpoint: 'ftp://nope', keys: VALID_SUB.keys }, watches: [{ flight: 'UA1' }] },
    }), res);
    expect(res._status).toBe(400);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  describe('push-service allowlist (Oct 28 2026)', () => {
    // The watch-alerts cron POSTs to the stored endpoint, so only a browser vendor's push service
    // may be stored. Full matrix in tests/push-endpoint.test.js; this checks the handler wiring.
    const subscribe = (endpoint) =>
      makeReq({ body: { subscription: { endpoint, keys: VALID_SUB.keys }, watches: [{ flight: 'UA1' }] } });

    it.each([
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://web.push.apple.com/QGuQyavXutnMH8Zq',
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
      'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAD',
    ])('stores %s', async (endpoint) => {
      const res = makeRes();
      await handler(subscribe(endpoint), res);
      expect(res._status).toBe(200);
      expect(mockUpsert).toHaveBeenCalledTimes(1);
      expect(mockUpsert.mock.calls[0][0].endpoint).toBe(endpoint);
    });

    it.each([
      ['an arbitrary https host', 'https://example.com/push'],
      ['a look-alike host', 'https://evil-fcm.googleapis.com.attacker.com/x'],
      ['a suffix appended to a real host', 'https://fcm.googleapis.com.attacker.com/x'],
      ['plain http', 'http://fcm.googleapis.com/fcm/send/abc'],
      ['an IPv4 literal', 'https://169.254.169.254/latest/meta-data'],
      ['an IPv6 literal', 'https://[::1]/x'],
      ['a non-default port', 'https://fcm.googleapis.com:8443/x'],
      ['userinfo', 'https://fcm.googleapis.com@evil.com/x'],
    ])('refuses to store %s (400, no write)', async (_name, endpoint) => {
      const res = makeRes();
      await handler(subscribe(endpoint), res);
      expect(res._status).toBe(400);
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it('still lets the owner of an older, non-allowlisted row unsubscribe (delete by endpoint is harmless)', async () => {
      const endpoint = 'https://push.example.net/legacy-sub';
      const res = makeRes();
      await handler(makeReq({ body: { action: 'unsubscribe', subscription: { endpoint } } }), res);
      expect(res._status).toBe(200);
      expect(deleteEq).toHaveBeenCalledWith('endpoint', endpoint);
      expect(mockUpsert).not.toHaveBeenCalled();
    });
  });

  describe('subscription key input checks', () => {
    const subscribeWith = (keys, watches = [{ flight: 'UA1' }]) =>
      makeReq({ body: { subscription: { endpoint: VALID_SUB.endpoint, keys }, watches } });

    it.each([
      ['p256dh that is not base64', { p256dh: 'p256dh-key', auth: VALID_SUB.keys.auth }],
      ['p256dh of the wrong length', { p256dh: VALID_SUB.keys.p256dh.slice(0, 80), auth: VALID_SUB.keys.auth }],
      ['p256dh that is not an uncompressed key', { p256dh: `A${VALID_SUB.keys.p256dh.slice(1)}`, auth: VALID_SUB.keys.auth }],
      ['auth under 16 bytes', { p256dh: VALID_SUB.keys.p256dh, auth: VALID_SUB.keys.auth.slice(0, 18) }],
    ])('refuses %s (400, no write)', async (_name, keys) => {
      const res = makeRes();
      await handler(subscribeWith(keys), res);
      expect(res._status).toBe(400);
      expect(res._json.error).toBe('Invalid subscription keys');
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it('still removes the row for an empty list, which stores nothing', async () => {
      const res = makeRes();
      await handler(subscribeWith({ p256dh: 'p256dh-key', auth: 'auth-key' }, []), res);
      expect(res._status).toBe(200);
      expect(res._json.removed).toBe(true);
      expect(deleteEq).toHaveBeenCalledWith('endpoint', VALID_SUB.endpoint);
    });
  });

  it('POST drops invalid flight numbers and caps at 10 watches', async () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ flight: 'UA' + (i + 1) }));
    many.push({ flight: 'DL999' }); // wrong airline — dropped
    const res = makeRes();
    await handler(makeReq({ body: { subscription: VALID_SUB, watches: many } }), res);
    const [row] = mockUpsert.mock.calls[0];
    expect(row.watches.length).toBe(10);
    expect(row.watches.every((w) => /^UA\d{1,4}$/.test(w.flight))).toBe(true);
  });

  it('POST with an empty watch list deletes the subscription row', async () => {
    const res = makeRes();
    await handler(makeReq({ body: { subscription: VALID_SUB, watches: [] } }), res);
    expect(res._status).toBe(200);
    expect(res._json.removed).toBe(true);
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(deleteEq).toHaveBeenCalledWith('endpoint', VALID_SUB.endpoint);
  });

  it('POST action:unsubscribe deletes by endpoint', async () => {
    const res = makeRes();
    await handler(makeReq({ body: { action: 'unsubscribe', subscription: { endpoint: VALID_SUB.endpoint } } }), res);
    expect(res._status).toBe(200);
    expect(res._json.success).toBe(true);
    expect(deleteEq).toHaveBeenCalledWith('endpoint', VALID_SUB.endpoint);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('DELETE removes the subscription by endpoint', async () => {
    const res = makeRes();
    await handler(makeReq({ method: 'DELETE', body: { subscription: { endpoint: VALID_SUB.endpoint } } }), res);
    expect(res._status).toBe(200);
    expect(deleteEq).toHaveBeenCalledWith('endpoint', VALID_SUB.endpoint);
  });

  it('rejects unsupported methods', async () => {
    const res = makeRes();
    await handler(makeReq({ method: 'PUT' }), res);
    expect(res._status).toBe(405);
  });
});
