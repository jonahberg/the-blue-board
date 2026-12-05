import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockEmailSend = vi.fn();

// Mock @supabase/supabase-js so the real getSupabase() in api/_supabase.ts
// returns a mockable client. Env vars below satisfy the production-mode
// assertEnv check. The handler calls supabase.from(...) through the real
// getSupabase(); replacing the client happens via this createClient mock.
const mockFrom = vi.fn();
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ from: mockFrom })),
}));

// Set env BEFORE the handler module loads; getSupabase() reads these lazily
// but some tests trigger module-load paths that assert on them.
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
// Force non-production so the strict env check in api/_supabase.ts doesn't
// trip during tests — the handler still exercises the full flow.
process.env.NODE_ENV = 'test';
delete process.env.VERCEL_ENV;

// The welcome email (and its daily-cap count) run after the response via waitUntil. Capture each
// promise so a test can await the background work before asserting on it; without this mock,
// waitUntil is a silent no-op outside a Vercel request and the send would race the assertions.
const background = vi.hoisted(() => ({ tasks: [] }));
vi.mock('@vercel/functions', () => ({
  waitUntil: vi.fn((promise) => { background.tasks.push(promise); }),
}));
async function flushBackground() {
  while (background.tasks.length) await Promise.all(background.tasks.splice(0));
}

// The contacts API (the disruption-email segment sync, api/_alert-signup-list.ts) is mocked too:
// no test reaches Resend.
const mockContactsCreate = vi.fn();
const mockSegmentsAdd = vi.fn();
const mockContactsUpdate = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn(function () {
    return {
      emails: {
        send: mockEmailSend,
      },
      contacts: {
        create: mockContactsCreate,
        update: mockContactsUpdate,
        segments: { add: mockSegmentsAdd },
      },
    };
  }),
}));

import handler, { WELCOME_EMAIL_DAILY_CAP } from '../api/waitlist.js';
import { waitUntil } from '@vercel/functions';
import { supportUrl } from '../src/lib/support-link.js';
import { buildEmailFooterHtml } from '../api/_email-footer.js';

// Use unique IPs per test to avoid rate limiter collisions
let ipCounter = 100;
function uniqueIp() { return '10.0.0.' + (ipCounter++); }

// Mock upsert().select('created_at').single() chain. Tests adjust createdAt
// to simulate fresh vs returning signups (see NEW_SIGNUP_WINDOW_MS = 10_000
// in api/waitlist.ts).
let upsertResult;
let mockSingle;
let mockUpsertSelect;
let mockUpsert;
// The daily-cap query: from('waitlist').select('*', { count, head }).gte('created_at', since).
let countResult;
let mockCountGte;
let mockCountSelect;
// The alert updates: from('waitlist').update(cols).eq('email', e).eq('disruption_alerts', false).select('id').
let updateResult;
let mockUpdate;
let mockUpdateEqEmail;
let mockUpdateEqGuard;
let mockUpdateSelect;

function makeReq(overrides = {}) {
  return {
    method: 'POST',
    headers: { origin: 'https://theblueboard.co', 'x-real-ip': uniqueIp() },
    body: { email: 'test@example.com' },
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

describe('waitlist API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: simulate a fresh signup — created_at right now. Tests that need
    // a "returning visitor" override createdAt to be older than 10 seconds ago.
    upsertResult = { data: { created_at: new Date().toISOString(), id: 1 }, error: null };
    mockEmailSend.mockResolvedValue({ data: { id: 'email_123' }, error: null });

    mockSingle = vi.fn(() => Promise.resolve(upsertResult));
    mockUpsertSelect = vi.fn(() => ({ single: mockSingle }));
    mockUpsert = vi.fn(() => ({ select: mockUpsertSelect }));
    countResult = { count: 1, error: null };
    mockCountGte = vi.fn(() => Promise.resolve(countResult));
    mockCountSelect = vi.fn(() => ({ gte: mockCountGte }));
    updateResult = { data: [{ id: 1 }], error: null };
    mockUpdateSelect = vi.fn(() => Promise.resolve(updateResult));
    mockUpdateEqGuard = vi.fn(() => ({ select: mockUpdateSelect }));
    mockUpdateEqEmail = vi.fn(() => ({ eq: mockUpdateEqGuard }));
    mockUpdate = vi.fn(() => ({ eq: mockUpdateEqEmail }));
    mockFrom.mockReturnValue({ upsert: mockUpsert, select: mockCountSelect, update: mockUpdate });
    background.tasks.length = 0;
    mockContactsCreate.mockResolvedValue({ data: { id: 'ct_1', object: 'contact' }, error: null, headers: null });
    mockSegmentsAdd.mockResolvedValue({ data: { id: 'seg_alerts' }, error: null, headers: null });

    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_ALERTS_SEGMENT_ID;
  });

  afterEach(async () => {
    await flushBackground();
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_ALERTS_SEGMENT_ID;
    delete process.env.EMAIL_POSTAL_ADDRESS;
  });

  it('rejects non-POST methods', async () => {
    const res = makeRes();
    await handler(makeReq({ method: 'GET' }), res);
    expect(res._status).toBe(405);
  });

  it('returns 400 for missing email', async () => {
    const res = makeRes();
    await handler(makeReq({ body: {} }), res);
    expect(res._status).toBe(400);
  });

  it('returns 400 for invalid email', async () => {
    const res = makeRes();
    await handler(makeReq({ body: { email: 'not-an-email' } }), res);
    expect(res._status).toBe(400);
  });

  it('returns 400 for empty email', async () => {
    const res = makeRes();
    await handler(makeReq({ body: { email: '' } }), res);
    expect(res._status).toBe(400);
  });

  it('returns success for valid email', async () => {
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res._status).toBe(200);
    expect(res._json).toEqual({ success: true });
  });

  it('upserts with correct data and normalizes email', async () => {
    const res = makeRes();
    await handler(makeReq({ body: { email: 'Test@Example.com', source: 'footer', featureRequest: 'Dark mode' } }), res);

    expect(mockFrom).toHaveBeenCalledWith('waitlist');
    expect(mockUpsert).toHaveBeenCalledWith(
      { email: 'test@example.com', source: 'footer', feature_request: 'Dark mode' },
      { onConflict: 'email' }
    );
    // Handler uses the returning-row's created_at to classify as new vs repeat.
    expect(mockUpsertSelect).toHaveBeenCalledWith('created_at');
    expect(res._status).toBe(200);
  });

  it('returns 500 on Supabase error', async () => {
    upsertResult = { data: null, error: { message: 'db error' } };

    const res = makeRes();
    await handler(makeReq(), res);
    expect(res._status).toBe(500);
  });

  it('handles OPTIONS preflight', async () => {
    const res = makeRes();
    await handler(makeReq({ method: 'OPTIONS' }), res);
    expect(res._status).toBe(204);
  });

  it('rejects forbidden origins', async () => {
    const res = makeRes();
    await handler(makeReq({ headers: { origin: 'https://evil.com', 'x-real-ip': uniqueIp() } }), res);
    expect(res._status).toBe(403);
  });

  it('whitelists source and falls back to popup for out-of-enum values', async () => {
    // With the DB CHECK constraint in sql/006_waitlist_checks.sql, only values
    // from VALID_SOURCES are allowed. Out-of-enum values fall back to 'popup'
    // instead of being passed through and tripping a constraint error.
    const res = makeRes();
    await handler(makeReq({
      body: {
        email: 'a@b.com',
        source: 'x'.repeat(100),
        featureRequest: 'y'.repeat(1000),
      },
    }), res);

    const upsertArg = mockUpsert.mock.calls[0][0];
    expect(upsertArg.source).toBe('popup');
    expect(upsertArg.feature_request.length).toBe(500);
  });

  it('passes every dashboard source through, including the deep-use email ask (Oct 28 2026)', async () => {
    for (const source of ['popup', 'dashboard', 'deep-use']) {
      mockUpsert.mockClear();
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', source } }), res);
      expect(res._status).toBe(200);
      expect(mockUpsert).toHaveBeenCalledTimes(1);
      expect(mockUpsert.mock.calls[0][0].source).toBe(source);
    }
  });

  it('keeps the signup when the table has not been migrated for a source yet (sql/019): retried once as popup', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const violation = {
      data: null,
      error: { code: '23514', message: 'new row for relation "waitlist" violates check constraint "waitlist_source_enum"' },
    };
    const ok = { data: { created_at: new Date().toISOString(), id: 1 }, error: null };
    mockSingle.mockReturnValueOnce(Promise.resolve(violation)).mockReturnValueOnce(Promise.resolve(ok));

    const res = makeRes();
    await handler(makeReq({ body: { email: 'a@b.com', source: 'deep-use' } }), res);

    expect(res._status).toBe(200);
    expect(mockUpsert.mock.calls.map((call) => call[0].source)).toEqual(['deep-use', 'popup']);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/deep-use.*waitlist_source_enum/));
    warn.mockRestore();
  });

  it('does not retry other constraint failures', async () => {
    upsertResult = {
      data: null,
      error: { code: '23514', message: 'new row for relation "waitlist" violates check constraint "waitlist_email_format"' },
    };
    const res = makeRes();
    await handler(makeReq({ body: { email: 'a@b.com', source: 'deep-use' } }), res);
    expect(res._status).toBe(500);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
  });

  it('sends a welcome email for first-time signups when Resend is configured', async () => {
    process.env.RESEND_API_KEY = 're_test_key';

    const res = makeRes();
    await handler(makeReq(), res);
    await flushBackground();

    expect(mockEmailSend).toHaveBeenCalledTimes(1);
    expect(mockEmailSend).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Jonah @ The Blue Board <hello@theblueboard.co>',
        replyTo: 'hello@theblueboard.co',
        to: 'test@example.com',
        subject: 'Welcome aboard ✈️',
      })
    );
    expect(res._status).toBe(200);
  });

  it('skips the welcome email for repeat signups (created_at older than the new-signup window)', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    // Simulate a returning visitor — created_at is well outside the 10s window.
    upsertResult = {
      data: { created_at: new Date(Date.now() - 60_000).toISOString(), id: 1 },
      error: null,
    };

    const res = makeRes();
    await handler(makeReq(), res);
    await flushBackground();

    expect(mockEmailSend).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
    expect(mockCountSelect).not.toHaveBeenCalled();
    expect(res._status).toBe(200);
  });

  it('answers without waiting for Resend: the send is handed to waitUntil (Oct 28 2026)', async () => {
    // Awaiting the send only for NEW addresses made the response time say whether an address
    // was already on the list. Now both answer after the upsert alone.
    process.env.RESEND_API_KEY = 're_test_key';

    let resolveSend;
    mockEmailSend.mockImplementation(() => new Promise((resolve) => {
      resolveSend = resolve;
    }));

    const res = makeRes();
    await handler(makeReq(), res);

    expect(res._status).toBe(200);
    expect(res._json).toEqual({ success: true });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(typeof waitUntil.mock.calls[0][0]?.then).toBe('function');

    await vi.waitFor(() => expect(mockEmailSend).toHaveBeenCalledTimes(1));
    resolveSend({ data: { id: 'email_456' }, error: null });
    await flushBackground();
  });

  it('runs the daily-cap count after the response too, so a new address waits only for the upsert', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    let resolveCount;
    mockCountGte.mockImplementation(() => new Promise((resolve) => { resolveCount = resolve; }));

    const res = makeRes();
    await handler(makeReq(), res);

    // Answered while the count query is still outstanding.
    expect(res._status).toBe(200);
    expect(mockEmailSend).not.toHaveBeenCalled();

    resolveCount({ count: 1, error: null });
    await flushBackground();
    expect(mockEmailSend).toHaveBeenCalledTimes(1);
  });

  it('still succeeds when Resend returns an error', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockEmailSend.mockResolvedValue({ data: null, error: { message: 'send failed' } });

    const res = makeRes();
    await handler(makeReq(), res);
    await flushBackground();

    expect(res._status).toBe(200);
    expect(errorSpy).toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  // ── CAN-SPAM compliance footer ──────────────────────────────────────────
  // The welcome email is a TRANSACTIONAL Resend send (resend.emails.send), so
  // the {{{RESEND_UNSUBSCRIBE_URL}}} broadcast placeholder would NOT substitute.
  // It must use the honest mailto unsubscribe line + List-Unsubscribe headers.

  it('welcome email html contains the unsubscribe line and privacy policy link', async () => {
    process.env.RESEND_API_KEY = 're_test_key';

    const res = makeRes();
    await handler(makeReq(), res);
    await flushBackground();

    expect(mockEmailSend).toHaveBeenCalledTimes(1);
    const sent = mockEmailSend.mock.calls[0][0];
    expect(sent.html).toContain('Unsubscribe anytime');
    expect(sent.html).toContain('hello@theblueboard.co');
    expect(sent.html).toContain('https://theblueboard.co/privacy');
    // Broadcast-only placeholder must never appear in a transactional send —
    // Resend would deliver it as literal text.
    expect(sent.html).not.toContain('RESEND_UNSUBSCRIBE_URL');
  });

  it('welcome email "Help cover a day" button goes to the Stripe link, tagged as the welcome email', async () => {
    process.env.RESEND_API_KEY = 're_test_key';

    const res = makeRes();
    await handler(makeReq(), res);
    await flushBackground();

    const sent = mockEmailSend.mock.calls[0][0];
    // The href sits in raw HTML, so its "&" separators are escaped.
    const href = supportUrl('welcome-email', { medium: 'email' }).replaceAll('&', '&amp;');
    expect(sent.html).toContain(`href="${href}"`);
    expect(href).toContain('utm_medium=email');
    expect(sent.html).not.toContain('buymeacoffee');
    // The site's one voice (src/lib/cover-a-day.js): the core line, $17 a day, "Help cover a day".
    expect(sent.html).toContain('The Blue Board is free because flyers cover it, one day at a time. $17 pays for one day of live flight data, schedules and servers.');
    expect(sent.html).toContain('It takes about 30 people a month, one for each day. Any amount counts toward a day.');
    expect(sent.html).toMatch(/>\s*Help cover a day\s*<\/a>/);
    expect(sent.html).not.toMatch(/Donate|donation|\$5 /);
  });

  it('welcome email send carries List-Unsubscribe headers (Gmail/Yahoo bulk-sender rules)', async () => {
    process.env.RESEND_API_KEY = 're_test_key';

    const res = makeRes();
    await handler(makeReq(), res);
    await flushBackground();

    const sent = mockEmailSend.mock.calls[0][0];
    expect(sent.headers).toBeDefined();
    expect(sent.headers['List-Unsubscribe']).toContain('mailto:hello@theblueboard.co');
    // No List-Unsubscribe-Post: RFC 8058 requires an HTTPS URI for one-click; mailto-only
    // with a stray -Post header is malformed and some filters flag it.
    expect(sent.headers['List-Unsubscribe-Post']).toBeUndefined();
  });

  it('welcome email includes the postal address when EMAIL_POSTAL_ADDRESS is set', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_POSTAL_ADDRESS = 'The Blue Board, PO Box 12345, Chicago, IL 60601';

    const res = makeRes();
    await handler(makeReq(), res);
    await flushBackground();

    const sent = mockEmailSend.mock.calls[0][0];
    expect(sent.html).toContain('The Blue Board, PO Box 12345, Chicago, IL 60601');
  });

  it('welcome email omits the postal address line when EMAIL_POSTAL_ADDRESS is unset', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    delete process.env.EMAIL_POSTAL_ADDRESS;

    const res = makeRes();
    await handler(makeReq(), res);
    await flushBackground();

    const sent = mockEmailSend.mock.calls[0][0];
    expect(sent.html).not.toContain('PO Box 12345');
    // Still has the rest of the compliance footer.
    expect(sent.html).toContain('Unsubscribe anytime');
  });

  it('returns 429 when rate limited (6th request from same IP)', async () => {
    const fixedIp = '10.99.99.99';
    for (let i = 0; i < 5; i++) {
      const res = makeRes();
      await handler(makeReq({ headers: { origin: 'https://theblueboard.co', 'x-real-ip': fixedIp } }), res);
      expect(res._status).toBe(200);
    }
    const res = makeRes();
    await handler(makeReq({ headers: { origin: 'https://theblueboard.co', 'x-real-ip': fixedIp } }), res);
    expect(res._status).toBe(429);
    expect(res._json.error).toMatch(/too many/i);
  });

  it('enforces an HOURLY signup window — 5 submissions stay blocked long after 60s', async () => {
    // The stated intent is 5 signups per IP per hour. A per-minute (60s) window would reset here
    // and let a 6th welcome email fire minutes later; the hourly window must keep it blocked.
    vi.useFakeTimers();
    try {
      const ip = '10.55.55.55';
      const req = () => makeReq({ headers: { origin: 'https://theblueboard.co', 'x-real-ip': ip } });
      for (let i = 0; i < 5; i++) {
        const res = makeRes();
        await handler(req(), res);
        expect(res._status).toBe(200);
      }
      vi.advanceTimersByTime(5 * 60 * 1000); // 5 min — well past any per-minute window
      const res = makeRes();
      await handler(req(), res);
      expect(res._status).toBe(429); // still blocked inside the hour
    } finally {
      vi.useRealTimers();
    }
  });

  // ── Oct 28 2026 hardening ───────────────────────────────────────────────

  describe('email length', () => {
    // local@domain with the domain padded so the whole address is exactly n characters.
    function emailOfLength(n) {
      const local = 'a';
      const tld = '.com';
      return local + '@' + 'b'.repeat(n - local.length - 1 - tld.length) + tld;
    }

    it('accepts a 254-character address', async () => {
      const email = emailOfLength(254);
      expect(email).toHaveLength(254);
      const res = makeRes();
      await handler(makeReq({ body: { email } }), res);
      expect(res._status).toBe(200);
      expect(mockUpsert.mock.calls[0][0].email).toBe(email);
    });

    it('rejects a 255-character address with the usual 400, before touching the table', async () => {
      const email = emailOfLength(255);
      expect(email).toHaveLength(255);
      const res = makeRes();
      await handler(makeReq({ body: { email } }), res);
      expect(res._status).toBe(400);
      expect(res._json).toEqual({ error: 'Invalid or missing email address' });
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it('measures the trimmed address (surrounding whitespace is not counted)', async () => {
      const res = makeRes();
      await handler(makeReq({ body: { email: '   ' + emailOfLength(254) + '   ' } }), res);
      expect(res._status).toBe(200);
    });

    it('rejects a 100k-character string without saving it', async () => {
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@' + 'b.'.repeat(50_000) + ' ' } }), res);
      expect(res._status).toBe(400);
      expect(mockUpsert).not.toHaveBeenCalled();
    });
  });

  describe('Origin is required', () => {
    it('refuses a POST with no Origin header', async () => {
      const res = makeRes();
      await handler(makeReq({ headers: { 'x-real-ip': uniqueIp() } }), res);
      expect(res._status).toBe(403);
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it('refuses an empty Origin header', async () => {
      const res = makeRes();
      await handler(makeReq({ headers: { origin: '', 'x-real-ip': uniqueIp() } }), res);
      expect(res._status).toBe(403);
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it('refuses a request with no headers at all', async () => {
      const res = makeRes();
      await handler(makeReq({ headers: undefined }), res);
      expect(res._status).toBe(403);
    });

    it('refuses look-alike origins', async () => {
      for (const origin of [
        'http://theblueboard.co',
        'https://theblueboard.co.evil.com',
        'https://www.theblueboard.co',
        'https://theblueboard.co:8443',
        'http://localhost.evil.com',
        'null',
      ]) {
        const res = makeRes();
        await handler(makeReq({ headers: { origin, 'x-real-ip': uniqueIp() } }), res);
        expect(res._status, origin).toBe(403);
      }
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it('accepts the site and localhost, echoing the origin back', async () => {
      for (const origin of ['https://theblueboard.co', 'http://localhost', 'http://localhost:4321']) {
        const res = makeRes();
        await handler(makeReq({ headers: { origin, 'x-real-ip': uniqueIp() } }), res);
        expect(res._status, origin).toBe(200);
        expect(res._headers['Access-Control-Allow-Origin']).toBe(origin);
      }
    });
  });

  describe('daily welcome-email cap', () => {
    beforeEach(() => {
      process.env.RESEND_API_KEY = 're_test_key';
    });

    it(`counts the last 24 h of signups before sending (cap ${WELCOME_EMAIL_DAILY_CAP})`, async () => {
      expect(WELCOME_EMAIL_DAILY_CAP).toBe(50);
      const before = Date.now();
      const res = makeRes();
      await handler(makeReq(), res);
      await flushBackground();

      expect(mockCountSelect).toHaveBeenCalledWith('*', { count: 'exact', head: true });
      const [column, since] = mockCountGte.mock.calls[0];
      expect(column).toBe('created_at');
      const sinceMs = Date.parse(since);
      expect(before - sinceMs).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 1000);
      expect(before - sinceMs).toBeLessThanOrEqual(24 * 60 * 60 * 1000 + 1000);
      expect(mockEmailSend).toHaveBeenCalledTimes(1);
    });

    it('sends when the count is exactly at the cap (the new row is included in the count)', async () => {
      countResult = { count: WELCOME_EMAIL_DAILY_CAP, error: null };
      const res = makeRes();
      await handler(makeReq(), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockEmailSend).toHaveBeenCalledTimes(1);
    });

    it('over the cap: saves the signup, skips the email, logs a warning', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      countResult = { count: WELCOME_EMAIL_DAILY_CAP + 1, error: null };
      const res = makeRes();
      await handler(makeReq(), res);
      await flushBackground();

      expect(res._status).toBe(200);
      expect(res._json).toEqual({ success: true });
      expect(mockUpsert).toHaveBeenCalledTimes(1);
      expect(mockEmailSend).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/daily cap of 50/));
      warn.mockRestore();
    });

    it('count query error: signup succeeds (fails open), email is skipped (fails closed)', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      countResult = { count: null, error: { message: 'statement timeout' } };
      const res = makeRes();
      await handler(makeReq(), res);
      await flushBackground();

      expect(res._status).toBe(200);
      expect(mockUpsert).toHaveBeenCalledTimes(1);
      expect(mockEmailSend).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/count failed/), 'statement timeout');
      errorSpy.mockRestore();
    });

    it('count query throws: signup succeeds, email is skipped, nothing rejects', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockCountGte.mockImplementation(() => Promise.reject(new Error('socket hang up')));
      const res = makeRes();
      await handler(makeReq(), res);
      await expect(flushBackground()).resolves.toBeUndefined();

      expect(res._status).toBe(200);
      expect(mockEmailSend).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('a missing count (null without an error) also skips the email', async () => {
      countResult = { count: null, error: null };
      const res = makeRes();
      await handler(makeReq(), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockEmailSend).not.toHaveBeenCalled();
    });

    it('does not run the count query when Resend is not configured', async () => {
      delete process.env.RESEND_API_KEY;
      const res = makeRes();
      await handler(makeReq(), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockCountSelect).not.toHaveBeenCalled();
      expect(mockEmailSend).not.toHaveBeenCalled();
    });
  });

  // ── Dec 2026: "Email me when United has a major disruption" ─────────────
  // The dialog sends `alerts: true`. The endpoint is public, so only a BRAND-NEW signup is
  // enrolled (a separate guarded update after the response); an address already on the list is
  // never changed, only its pending request stamped. Columns from sql/027. Resend's alerts segment
  // is a copy of the enrolled rows, synced only under the welcome email's daily cap.

  const PGRST204 = {
    data: null,
    error: { code: 'PGRST204', message: "Could not find the 'disruption_alerts' column of 'waitlist' in the schema cache" },
  };
  const existingRow = () => ({ data: { created_at: new Date(Date.now() - 86_400_000).toISOString(), id: 7 }, error: null });

  describe('disruption-alert consent', () => {
    it('the upsert never names an alert column, with or without the flag', async () => {
      for (const alerts of [true, undefined]) {
        mockUpsert.mockClear();
        const res = makeRes();
        await handler(makeReq({ body: { email: 'Flyer@Example.com', source: 'deep-use', alerts } }), res);
        expect(res._status).toBe(200);
        expect(mockUpsert).toHaveBeenCalledTimes(1);
        expect(mockUpsert.mock.calls[0]).toEqual([
          { email: 'flyer@example.com', source: 'deep-use', feature_request: null },
          { onConflict: 'email' },
        ]);
      }
    });

    it('a brand-new signup with alerts: true is enrolled by a separate update, guarded, after the response', async () => {
      const before = Date.now();
      const res = makeRes();
      await handler(makeReq({ body: { email: 'Flyer@Example.com', alerts: true } }), res);
      await flushBackground();

      expect(res._status).toBe(200);
      expect(mockUpdate).toHaveBeenCalledTimes(1);
      const [columns] = mockUpdate.mock.calls[0];
      expect(columns).toEqual({ disruption_alerts: true, disruption_alerts_at: expect.any(String) });
      const at = Date.parse(columns.disruption_alerts_at);
      expect(at).toBeGreaterThanOrEqual(before);
      expect(at).toBeLessThanOrEqual(Date.now());
      expect(mockUpdateEqEmail).toHaveBeenCalledWith('email', 'flyer@example.com');
      expect(mockUpdateEqGuard).toHaveBeenCalledWith('disruption_alerts', false);
    });

    it('no flag, or anything but a strict true: no alert update at all', async () => {
      for (const alerts of [undefined, false, 'true', 1, 'yes', null, {}, [true]]) {
        mockUpdate.mockClear();
        const res = makeRes();
        await handler(makeReq({ body: { email: 'a@b.com', alerts } }), res);
        await flushBackground();
        expect(res._status, JSON.stringify(alerts)).toBe(200);
        expect(mockUpdate, JSON.stringify(alerts)).not.toHaveBeenCalled();
      }
    });

    it('an address already on the list is never enrolled: only the pending request is stamped', async () => {
      process.env.RESEND_API_KEY = 're_test_key';
      process.env.RESEND_ALERTS_SEGMENT_ID = 'seg_alerts';
      upsertResult = existingRow();
      const before = Date.now();
      const res = makeRes();
      await handler(makeReq({ body: { email: 'Old@Example.com', alerts: true } }), res);
      await flushBackground();

      expect(res._status).toBe(200);
      expect(mockUpdate).toHaveBeenCalledTimes(1);
      const [columns] = mockUpdate.mock.calls[0];
      expect(columns).toEqual({ disruption_alerts_requested_at: expect.any(String) });
      expect(columns).not.toHaveProperty('disruption_alerts');
      expect(columns).not.toHaveProperty('disruption_alerts_at');
      expect(Date.parse(columns.disruption_alerts_requested_at)).toBeGreaterThanOrEqual(before);
      expect(mockUpdateEqEmail).toHaveBeenCalledWith('email', 'old@example.com');
      expect(mockUpdateEqGuard).toHaveBeenCalledWith('disruption_alerts', false);
      // Never mailed, never synced, not even counted.
      expect(mockEmailSend).not.toHaveBeenCalled();
      expect(mockCountSelect).not.toHaveBeenCalled();
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      expect(mockContactsCreate).not.toHaveBeenCalled();
    });

    it('an address already on the list, without the flag: nothing after the upsert', async () => {
      upsertResult = existingRow();
      const res = makeRes();
      await handler(makeReq({ body: { email: 'old@example.com' } }), res);
      await flushBackground();
      expect(mockUpdate).not.toHaveBeenCalled();
      expect(waitUntil).not.toHaveBeenCalled();
    });

    it('the answer is identical for a new and an existing address, and waits for nothing after the upsert', async () => {
      process.env.RESEND_API_KEY = 're_test_key';
      // Fake timers: the alert update's 3 s bound is never left running into later tests.
      vi.useFakeTimers();
      // Every alert update and the cap count hang forever: the handler must answer anyway.
      mockUpdateSelect.mockImplementation(() => new Promise(() => {}));
      mockCountGte.mockImplementation(() => new Promise(() => {}));

      const answer = async (row) => {
        upsertResult = row;
        const res = makeRes();
        await handler(makeReq({ body: { email: 'someone@example.com', source: 'dashboard', alerts: true } }), res);
        return { status: res._status, body: res._json, headers: res._headers };
      };
      const fresh = await answer({ data: { created_at: new Date().toISOString(), id: 1 }, error: null });
      const existing = await answer(existingRow());

      expect(fresh).toEqual(existing);
      expect(fresh.status).toBe(200);
      expect(JSON.stringify(fresh.body)).toBe(JSON.stringify({ success: true }));
      // Both started their background work, neither waited for it.
      expect(waitUntil).toHaveBeenCalledTimes(2);
      background.tasks.length = 0; // the hung tasks are abandoned, as the platform would
      vi.useRealTimers();
    });

    it('before sql/027: the enrolment fails on the missing columns, one warning naming the migration, signup kept', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      updateResult = PGRST204;
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', source: 'dashboard', alerts: true } }), res);
      await flushBackground();

      expect(res._status).toBe(200);
      expect(res._json).toEqual({ success: true });
      expect(mockUpsert).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/sql\/027_waitlist_disruption_alerts\.sql/);
      expect(warn.mock.calls[0].join(' ')).not.toContain('a@b.com');
      warn.mockRestore();
    });

    it("before sql/027: Postgres's undefined_column on the guard is the same migration owed", async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      updateResult = { data: null, error: { code: '42703', message: 'column waitlist.disruption_alerts does not exist' } };
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/sql\/027/));
      warn.mockRestore();
    });

    it('before sql/027: the pending-request stamp fails the same quiet way', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      upsertResult = existingRow();
      updateResult = { data: null, error: { code: 'PGRST204', message: "Could not find the 'disruption_alerts_requested_at' column of 'waitlist' in the schema cache" } };
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await expect(flushBackground()).resolves.toBeUndefined();
      expect(res._status).toBe(200);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/sql\/027/);
      warn.mockRestore();
    });

    it('any other enrolment failure is logged, never rejects, and leaves the signup unenrolled', async () => {
      process.env.RESEND_API_KEY = 're_test_key';
      process.env.RESEND_ALERTS_SEGMENT_ID = 'seg_alerts';
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      updateResult = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await expect(flushBackground()).resolves.toBeUndefined();
      expect(res._status).toBe(200);
      expect(errorSpy).toHaveBeenCalledWith('Waitlist alert enrolment failed:', '57014', 'canceling statement due to statement timeout');
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      expect(mockEmailSend.mock.calls[0][0].subject).toBe('Welcome aboard ✈️');
      errorSpy.mockRestore();
    });

    it('the existing source fallback still composes: the upsert is retried as popup, then the enrolment runs', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockSingle
        .mockReturnValueOnce(Promise.resolve({ data: null, error: { code: '23514', message: 'new row for relation "waitlist" violates check constraint "waitlist_source_enum"' } }))
        .mockReturnValueOnce(Promise.resolve({ data: { created_at: new Date().toISOString(), id: 1 }, error: null }));
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', source: 'deep-use', alerts: true } }), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockUpsert.mock.calls.map(([row]) => row.source)).toEqual(['deep-use', 'popup']);
      expect(mockUpdate.mock.calls[0][0]).toHaveProperty('disruption_alerts', true);
      warn.mockRestore();
    });
  });

  describe('the Resend alerts segment', () => {
    beforeEach(() => {
      process.env.RESEND_API_KEY = 're_test_key';
      process.env.RESEND_ALERTS_SEGMENT_ID = 'seg_alerts';
    });

    function everyContactsPayload() {
      return [...mockSegmentsAdd.mock.calls, ...mockContactsCreate.mock.calls].map(([payload]) => payload);
    }

    it('an enrolled new signup is added to the segment after the response; never with `unsubscribed`', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      let resolveAdd;
      mockSegmentsAdd.mockImplementation(() => new Promise((resolve) => { resolveAdd = resolve; }));

      const res = makeRes();
      await handler(makeReq({ body: { email: 'Flyer@Example.com', alerts: true } }), res);

      // Answered while the contacts call is still outstanding.
      expect(res._status).toBe(200);
      await vi.waitFor(() => expect(mockSegmentsAdd).toHaveBeenCalledTimes(1));
      expect(mockSegmentsAdd.mock.calls[0][0]).toEqual({ email: 'flyer@example.com', segmentId: 'seg_alerts' });
      resolveAdd({ data: { id: 'seg_alerts' }, error: null, headers: null });
      await flushBackground();
      expect(mockContactsCreate).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith('alert-list: added (existing contact)');
      log.mockRestore();
    });

    it('Resend holds no such contact: it is created inside the segment, still without `unsubscribed`', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      mockSegmentsAdd.mockResolvedValue({ data: null, error: { name: 'not_found', statusCode: 404, message: 'Contact not found' }, headers: null });
      const res = makeRes();
      await handler(makeReq({ body: { email: 'new@example.com', alerts: true } }), res);
      await flushBackground();
      expect(mockContactsCreate).toHaveBeenCalledTimes(1);
      expect(mockContactsCreate.mock.calls[0][0]).toEqual({ email: 'new@example.com', segments: [{ id: 'seg_alerts' }] });
      for (const payload of everyContactsPayload()) expect(payload).not.toHaveProperty('unsubscribed');
      expect(mockContactsUpdate).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith('alert-list: added (new contact)');
      log.mockRestore();
    });

    it('a contact Resend already holds is only added to the segment: create never runs, so an unsubscribe stands', async () => {
      // Whatever segments.add says short of "no such contact", the sync stops: create (which could
      // touch an existing contact) is never sent, and contacts.update is never called.
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      for (const error of [
        { name: 'validation_error', statusCode: 422, message: 'Contact is unsubscribed' },
        { name: 'not_found', statusCode: 404, message: 'Segment not found' },
        { name: 'application_error', statusCode: 500, message: 'Internal server error' },
      ]) {
        mockSegmentsAdd.mockResolvedValueOnce({ data: null, error, headers: null });
        const res = makeRes();
        await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
        await flushBackground();
        expect(res._status).toBe(200);
      }
      expect(mockSegmentsAdd).toHaveBeenCalledTimes(3);
      expect(mockContactsCreate).not.toHaveBeenCalled();
      expect(mockContactsUpdate).not.toHaveBeenCalled();
      for (const payload of everyContactsPayload()) expect(payload).not.toHaveProperty('unsubscribed');
      expect(warn).toHaveBeenCalledWith('alert-list: failed (segments.add: validation_error 422)');
      warn.mockRestore();
    });

    it('an address already on the list is synced nowhere, even with the flag', async () => {
      upsertResult = existingRow();
      const res = makeRes();
      await handler(makeReq({ body: { email: 'old@example.com', alerts: true } }), res);
      await flushBackground();
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      expect(mockContactsCreate).not.toHaveBeenCalled();
    });

    it('no flag: no contacts call', async () => {
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com' } }), res);
      await flushBackground();
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      expect(mockContactsCreate).not.toHaveBeenCalled();
    });

    it('no RESEND_ALERTS_SEGMENT_ID: enrolled, but no contacts call and no alert-list log line', async () => {
      delete process.env.RESEND_ALERTS_SEGMENT_ID;
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockUpdate).toHaveBeenCalledTimes(1);
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      const lines = [...log.mock.calls, ...warn.mock.calls].map((args) => args.join(' '));
      expect(lines.filter((line) => line.includes('alert-list'))).toEqual([]);
      log.mockRestore();
      warn.mockRestore();
    });

    it('over the daily cap: the consent stays stored, nothing is synced or sent', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      countResult = { count: WELCOME_EMAIL_DAILY_CAP + 1, error: null };
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockUpdate.mock.calls[0][0]).toHaveProperty('disruption_alerts', true);
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      expect(mockEmailSend).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/daily cap of 50 \(alert-list sync skipped too; the stored consent stays\)/));
      warn.mockRestore();
    });

    it('the cap count cannot be read: fails closed, no sync and no welcome', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      countResult = { count: null, error: { message: 'statement timeout' } };
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      expect(mockEmailSend).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('the welcome and the sync share ONE cap count', async () => {
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await flushBackground();
      expect(mockCountSelect).toHaveBeenCalledTimes(1);
      expect(mockEmailSend).toHaveBeenCalledTimes(1);
      expect(mockSegmentsAdd).toHaveBeenCalledTimes(1);
    });

    it('before sql/027 the consent was not stored, so nothing goes to the segment', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      updateResult = PGRST204;
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      expect(mockContactsCreate).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it('the guarded update changed no row: not enrolled, not synced', async () => {
      updateResult = { data: [], error: null };
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await flushBackground();
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      expect(mockEmailSend.mock.calls[0][0].subject).toBe('Welcome aboard ✈️');
    });

    it('a failed upsert syncs nothing and updates nothing', async () => {
      upsertResult = { data: null, error: { message: 'db error' } };
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await flushBackground();
      expect(res._status).toBe(500);
      expect(mockUpdate).not.toHaveBeenCalled();
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('a sync failure never fails the signup, and no log line holds the address', async () => {
      const email = 'secret.flyer@example.com';
      const spies = ['log', 'warn', 'error', 'info'].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
      mockSegmentsAdd.mockResolvedValue({ data: null, error: { name: 'not_found', statusCode: 404, message: `Contact ${email} not found` }, headers: null });
      mockContactsCreate.mockRejectedValue(new Error(`fetch failed: https://api.resend.com/contacts (${email})`));

      const res = makeRes();
      await handler(makeReq({ body: { email, alerts: true } }), res);
      await expect(flushBackground()).resolves.toBeUndefined();

      expect(res._status).toBe(200);
      expect(res._json).toEqual({ success: true });
      expect(mockContactsCreate).toHaveBeenCalledTimes(1);
      const lines = spies.flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(' ')));
      expect(lines).toContain('alert-list: failed (threw: Error)');
      for (const line of lines) expect(line).not.toContain(email);
      spies.forEach((spy) => spy.mockRestore());
    });

    it('a sending-only key: the signup succeeds, the log says why the segment was not updated', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockSegmentsAdd.mockResolvedValue({ data: null, error: { name: 'restricted_api_key', statusCode: 401, message: 'This API key is restricted to only send emails' }, headers: null });
      const res = makeRes();
      await handler(makeReq({ body: { email: 'a@b.com', alerts: true } }), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockContactsCreate).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^alert-list: failed \(segments\.add: restricted_api_key 401: .*full-access/));
      warn.mockRestore();
    });
  });

  describe('the two welcome emails', () => {
    beforeEach(() => {
      process.env.RESEND_API_KEY = 're_test_key';
    });

    async function welcomeFor(body) {
      const res = makeRes();
      await handler(makeReq({ body }), res);
      await flushBackground();
      expect(res._status).toBe(200);
      expect(mockEmailSend).toHaveBeenCalledTimes(1);
      return mockEmailSend.mock.calls[0][0];
    }

    it('an enrolled new signup gets a welcome that says exactly what was asked for', async () => {
      const sent = await welcomeFor({ email: 'a@b.com', alerts: true });
      expect(sent.subject).toBe('Signed up: an email when United has a major disruption');
      expect(sent.from).toBe('Jonah @ The Blue Board <hello@theblueboard.co>');
      expect(sent.replyTo).toBe('hello@theblueboard.co');
      expect(sent.to).toBe('a@b.com');
      // What they asked for, what counts, that it is rare, and how to stop.
      expect(sent.html).toContain('You asked for an email when United has a major disruption');
      expect(sent.html).toContain('like a nationwide ground stop or several hubs down at once');
      expect(sent.html).toContain('These are rare');
      expect(sent.html).toContain('On ordinary days you won&#39;t hear from me');
      expect(sent.html).toContain('Changed your mind? Reply &quot;unsubscribe&quot;');
      // None of the old welcome's promises.
      expect(sent.html).not.toMatch(/launch|new-feature|Stay in the loop|what gets built next|Here&#39;s what&#39;s live|Here's what's live/i);
      // No number or frequency of emails (above the cover-a-day block, whose "30 people a month"
      // is about days covered, not emails).
      const promise = sent.html.slice(0, sent.html.indexOf('Keep The Blue Board in the air.'));
      expect(promise.length).toBeGreaterThan(0);
      expect(promise).not.toMatch(/\b(one email|a few|twice|per (week|month|year)|a (week|month|year)|at most)\b/i);
    });

    it('the alerts welcome keeps the headers, the cover-a-day block and the shared footer', async () => {
      const sent = await welcomeFor({ email: 'a@b.com', alerts: true });
      expect(sent.headers['List-Unsubscribe']).toContain('mailto:hello@theblueboard.co');
      expect(sent.headers['List-Unsubscribe-Post']).toBeUndefined();
      expect(sent.html).toContain('Unsubscribe anytime');
      expect(sent.html).toContain('https://theblueboard.co/privacy');
      expect(sent.html).not.toContain('RESEND_UNSUBSCRIBE_URL');
      expect(sent.html).toMatch(/>\s*Help cover a day\s*<\/a>/);
      expect(sent.html).toContain(`href="${supportUrl('welcome-email', { medium: 'email' }).replaceAll('&', '&amp;')}"`);
      // Ignoring this email does NOT stop the alerts, so the footer must not say it does; its
      // "Didn't sign up?" line is the way out for an address typed in by someone else.
      expect(sent.html).not.toContain('Ignore this email');
      expect(sent.html).toContain(buildEmailFooterHtml('transactional', { sendsAgain: true }));
    });

    it('no flag keeps today\'s welcome, word for word', async () => {
      const sent = await welcomeFor({ email: 'a@b.com' });
      expect(sent.subject).toBe('Welcome aboard ✈️');
      expect(sent.html).toContain('Welcome aboard ✈️');
      expect(sent.html).toContain('Here\'s what\'s live right now:');
      expect(sent.html).toContain('You can shape what gets built next.');
      expect(sent.html).toContain(buildEmailFooterHtml('transactional'));
      expect(sent.html).not.toContain('major disruption');
    });

    it('before sql/027 the welcome follows what was stored: today\'s welcome', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      updateResult = PGRST204;
      const sent = await welcomeFor({ email: 'a@b.com', alerts: true });
      expect(sent.subject).toBe('Welcome aboard ✈️');
      warn.mockRestore();
    });

    it('an address already on the list gets no email of any kind', async () => {
      upsertResult = existingRow();
      for (const alerts of [true, undefined]) {
        const res = makeRes();
        await handler(makeReq({ body: { email: 'old@example.com', alerts } }), res);
        await flushBackground();
      }
      expect(mockEmailSend).not.toHaveBeenCalled();
    });
  });

  describe('the shared footer\'s "didn\'t sign up?" line', () => {
    it('is unchanged by default, in both modes', () => {
      expect(buildEmailFooterHtml('transactional')).toContain("Didn't sign up? Ignore this email and you won't hear from us again — or <a href=\"mailto:hello@theblueboard.co?subject=unsubscribe\"");
      expect(buildEmailFooterHtml('broadcast')).toContain("Didn't sign up? Ignore this email and you won't hear from us again — or <a href=\"{{{RESEND_UNSUBSCRIBE_URL}}}\"");
    });

    it('for a list that will send again, it asks for the unsubscribe instead of promising silence', () => {
      const transactional = buildEmailFooterHtml('transactional', { sendsAgain: true });
      expect(transactional).not.toContain('Ignore this email');
      expect(transactional).toMatch(/Didn't sign up\? Please <a href="mailto:hello@theblueboard\.co\?subject=unsubscribe"[^>]*>unsubscribe here<\/a> and you won't hear from us again\./);
      const broadcast = buildEmailFooterHtml('broadcast', { sendsAgain: true });
      expect(broadcast).toMatch(/Didn't sign up\? Please <a href="\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}"[^>]*>unsubscribe here<\/a> and you won't hear from us again\./);
      // The rest of the footer is the same.
      expect(transactional).toContain('Unsubscribe anytime');
      expect(transactional).toContain('https://theblueboard.co/privacy');
    });
  });
});
