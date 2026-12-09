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
// The confirmation-count half of the cap: select('*', {count, head}).gte('disruption_alerts_confirm_sent_at', since).
let confirmCountResult;
// The alert updates go through a chainable builder that records every call; `results[kind]` answers:
//   request   update({disruption_alerts_requested_at}).eq('email').select(state)
//   claim     update({token_hash, confirm_sent_at}).eq('email').eq('disruption_alerts', false).is|lt(...).select('id')
//   release   update({confirm_sent_at: null}).eq('email').eq('disruption_alerts_token_hash', hash)
let mockUpdate;
let updates;
let results;
function kindOf(payload) {
  if ('disruption_alerts_requested_at' in payload) return 'request';
  if ('disruption_alerts_token_hash' in payload) return 'claim';
  if (payload.disruption_alerts_confirm_sent_at === null) return 'release';
  return 'other';
}
function updateBuilder(payload) {
  const record = { kind: kindOf(payload), payload, filters: [] };
  updates.push(record);
  const b = {
    eq: (col, val) => { record.filters.push(['eq', col, val]); return b; },
    is: (col, val) => { record.filters.push(['is', col, val]); return b; },
    lt: (col, val) => { record.filters.push(['lt', col, val]); return b; },
    select: (cols) => { record.select = cols; return b; },
    then: (resolve, reject) => {
      const r = results[record.kind];
      return (typeof r === 'function' ? r(record) : Promise.resolve(r)).then(resolve, reject);
    },
  };
  return b;
}
const pending = () => new Promise(() => {});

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
    confirmCountResult = { count: 0, error: null };
    mockCountGte = vi.fn((column) => Promise.resolve(column === 'created_at' ? countResult : confirmCountResult));
    mockCountSelect = vi.fn(() => ({ gte: mockCountGte }));
    updates = [];
    results = {
      request: { data: [{ disruption_alerts: false, disruption_alerts_confirm_sent_at: null }], error: null },
      claim: { data: [{ id: 1 }], error: null },
      release: { data: null, error: null },
      other: { data: null, error: null },
    };
    mockUpdate = vi.fn((payload) => updateBuilder(payload));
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

  it('leaves feature_request out of the row when the body has none, so a re-sign-up keeps the stored one', async () => {
    // A conflict (an address already on the list) then leaves the stored value alone; an insert
    // takes the column default. The form stopped sending one in Dec 2026.
    for (const row of [
      { data: { created_at: new Date(Date.now() - 86_400_000).toISOString(), id: 7 }, error: null },
      { data: { created_at: new Date().toISOString(), id: 1 }, error: null },
    ]) {
      upsertResult = row;
      mockUpsert.mockClear();
      const res = makeRes();
      await handler(makeReq({ body: { email: 'old@example.com', source: 'dashboard', alerts: true } }), res);
      expect(res._status).toBe(200);
      expect(mockUpsert.mock.calls[0][0]).toEqual({ email: 'old@example.com', source: 'dashboard' });
      expect(mockUpsert.mock.calls[0][0]).not.toHaveProperty('feature_request');
    }
  });

  it('a body that carries a feature request still writes it', async () => {
    const res = makeRes();
    await handler(makeReq({ body: { email: 'a@b.com', featureRequest: 'Dark mode' } }), res);
    expect(mockUpsert.mock.calls[0][0]).toEqual({ email: 'a@b.com', source: 'popup', feature_request: 'Dark mode' });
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

  // ── Dec 2026: "Email me when United has a major disruption", CONFIRMED opt-in ──
  // The form records a request and sends a confirmation email; the click on its link
  // (api/alerts-confirm.ts) is the consent. Nothing here ever sets disruption_alerts.

  const PGRST204 = {
    data: null,
    error: { code: 'PGRST204', message: "Could not find the 'disruption_alerts_requested_at' column of 'waitlist' in the schema cache" },
  };
  const existingRow = () => ({ data: { created_at: new Date(Date.now() - 86_400_000).toISOString(), id: 7 }, error: null });
  const newRow = () => ({ data: { created_at: new Date().toISOString(), id: 1 }, error: null });
  const CONFIRM_SUBJECT = 'Confirm: email me when United has a major disruption';
  const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();
  const kinds = () => updates.map((u) => u.kind);

  async function signup(body, row = newRow()) {
    upsertResult = row;
    const res = makeRes();
    await handler(makeReq({ body }), res);
    await flushBackground();
    return res;
  }

  describe('disruption emails: the form records a request, never consent', () => {
    beforeEach(() => {
      process.env.RESEND_API_KEY = 're_test_key';
    });

    it('the upsert never names an alert column, with or without the flag', async () => {
      for (const alerts of [true, undefined]) {
        mockUpsert.mockClear();
        const res = await signup({ email: 'Flyer@Example.com', source: 'deep-use', alerts });
        expect(res._status).toBe(200);
        expect(mockUpsert.mock.calls[0]).toEqual([
          { email: 'flyer@example.com', source: 'deep-use' },
          { onConflict: 'email' },
        ]);
      }
    });

    it('the form alone never sets disruption_alerts, for a new or an existing address', async () => {
      for (const row of [newRow(), existingRow()]) {
        await signup({ email: 'a@b.com', alerts: true }, row);
      }
      expect(updates.length).toBeGreaterThan(0);
      for (const { payload } of updates) {
        expect(payload).not.toHaveProperty('disruption_alerts');
        expect(payload).not.toHaveProperty('disruption_alerts_at');
      }
    });

    it('a flagged NEW signup: the request is stamped and only the confirmation email goes out, not a welcome', async () => {
      const before = Date.now();
      const res = await signup({ email: 'Flyer@Example.com', alerts: true });
      expect(res._status).toBe(200);
      expect(kinds()).toEqual(['request', 'claim']);
      const [request, claim] = updates;
      expect(Object.keys(request.payload)).toEqual(['disruption_alerts_requested_at']);
      expect(Date.parse(request.payload.disruption_alerts_requested_at)).toBeGreaterThanOrEqual(before);
      expect(request.filters).toEqual([['eq', 'email', 'flyer@example.com']]);
      expect(request.select).toBe('disruption_alerts, disruption_alerts_confirm_sent_at');
      expect(claim.filters).toEqual([
        ['eq', 'email', 'flyer@example.com'],
        ['eq', 'disruption_alerts', false],
        ['is', 'disruption_alerts_confirm_sent_at', null],
      ]);
      expect(mockEmailSend).toHaveBeenCalledTimes(1);
      expect(mockEmailSend.mock.calls[0][0]).toMatchObject({ to: 'flyer@example.com', subject: CONFIRM_SUBJECT });
    });

    it('a flagged EXISTING address takes the same path and gets the same confirmation', async () => {
      await signup({ email: 'old@example.com', alerts: true }, existingRow());
      expect(kinds()).toEqual(['request', 'claim']);
      expect(mockEmailSend).toHaveBeenCalledTimes(1);
      expect(mockEmailSend.mock.calls[0][0].subject).toBe(CONFIRM_SUBJECT);
    });

    it('the token is stored only as its hash', async () => {
      await signup({ email: 'a@b.com', alerts: true });
      const hash = updates.find((u) => u.kind === 'claim').payload.disruption_alerts_token_hash;
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      const token = mockEmailSend.mock.calls[0][0].text.match(/alerts\/confirm\?t=([A-Za-z0-9_-]{43})/)[1];
      expect(JSON.stringify(updates)).not.toContain(token);
      expect(JSON.stringify(mockUpsert.mock.calls)).not.toContain(token);
    });

    it('already confirmed: the request is stamped, nothing more', async () => {
      results.request = { data: [{ disruption_alerts: true, disruption_alerts_confirm_sent_at: hoursAgo(500) }], error: null };
      await signup({ email: 'a@b.com', alerts: true }, existingRow());
      expect(kinds()).toEqual(['request']);
      expect(mockEmailSend).not.toHaveBeenCalled();
      expect(mockCountSelect).not.toHaveBeenCalled();
    });

    it('one confirmation per address per 24 hours', async () => {
      results.request = { data: [{ disruption_alerts: false, disruption_alerts_confirm_sent_at: hoursAgo(2) }], error: null };
      await signup({ email: 'a@b.com', alerts: true }, existingRow());
      expect(kinds()).toEqual(['request']);
      expect(mockEmailSend).not.toHaveBeenCalled();

      // After 24 hours a new one may go, claimed only while the old send time is still older than a day.
      updates.length = 0;
      results.request = { data: [{ disruption_alerts: false, disruption_alerts_confirm_sent_at: hoursAgo(25) }], error: null };
      await signup({ email: 'a@b.com', alerts: true }, existingRow());
      expect(kinds()).toEqual(['request', 'claim']);
      const lt = updates[1].filters.find(([op]) => op === 'lt');
      expect(lt[1]).toBe('disruption_alerts_confirm_sent_at');
      expect(Date.now() - Date.parse(lt[2])).toBeGreaterThanOrEqual(24 * 3600_000 - 5000);
      expect(mockEmailSend).toHaveBeenCalledTimes(1);
    });

    it('two requests racing for one address: only the one whose claim matches sends', async () => {
      results.claim = { data: [], error: null };
      await signup({ email: 'a@b.com', alerts: true });
      expect(kinds()).toEqual(['request', 'claim']);
      expect(mockEmailSend).not.toHaveBeenCalled();
    });

    it('over the daily email cap (signups plus confirmations): deferred, nothing claimed, so the hourly job sends it', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      countResult = { count: 30, error: null };
      confirmCountResult = { count: WELCOME_EMAIL_DAILY_CAP - 30, error: null };
      const res = await signup({ email: 'a@b.com', alerts: true });
      expect(res._status).toBe(200);
      expect(kinds()).toEqual(['request']);
      expect(mockEmailSend).not.toHaveBeenCalled();
      expect(mockCountGte.mock.calls.map(([column]) => column)).toEqual(['created_at', 'disruption_alerts_confirm_sent_at']);
      expect(warn).toHaveBeenCalledWith('alert-confirm: deferred (daily email cap); the hourly job sends it');
      warn.mockRestore();
    });

    it('a cap count that cannot be read defers too (fails closed)', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      confirmCountResult = { count: null, error: { message: 'timeout' } };
      await signup({ email: 'a@b.com', alerts: true });
      expect(kinds()).toEqual(['request']);
      expect(mockEmailSend).not.toHaveBeenCalled();
      errorSpy.mockRestore();
      warn.mockRestore();
    });

    it('no RESEND_API_KEY: the request is stamped, the confirmation stays owed', async () => {
      delete process.env.RESEND_API_KEY;
      await signup({ email: 'a@b.com', alerts: true });
      expect(kinds()).toEqual(['request']);
      expect(mockCountSelect).not.toHaveBeenCalled();
    });

    it('a failed send gives the slot back so the hourly job retries it', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockEmailSend.mockResolvedValue({ data: null, error: { name: 'application_error', statusCode: 500, message: 'a@b.com failed' }, headers: null });
      await signup({ email: 'a@b.com', alerts: true });
      expect(kinds()).toEqual(['request', 'claim', 'release']);
      expect(updates[2].payload).toEqual({ disruption_alerts_confirm_sent_at: null });
      expect(warn).toHaveBeenCalledWith('alert-confirm: failed (send: application_error 500); the hourly job retries');
      warn.mockRestore();
    });

    it('before sql/027: one warning naming the migration, the signup kept, nothing sent', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      results.request = PGRST204;
      const res = await signup({ email: 'a@b.com', alerts: true });
      expect(res._status).toBe(200);
      expect(res._json).toEqual({ success: true });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/sql\/027_waitlist_disruption_alerts\.sql/);
      expect(mockEmailSend).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it('anything but a strict true: no alert update, and a new address gets the welcome as before', async () => {
      for (const alerts of [undefined, false, 'true', 1, 'yes', null, {}, [true]]) {
        updates.length = 0;
        mockEmailSend.mockClear();
        const res = await signup({ email: 'a@b.com', alerts });
        expect(res._status, JSON.stringify(alerts)).toBe(200);
        expect(updates, JSON.stringify(alerts)).toEqual([]);
        expect(mockEmailSend.mock.calls.map(([p]) => p.subject), JSON.stringify(alerts)).toEqual(['Welcome aboard ✈️']);
      }
    });

    it('without the flag an existing address gets nothing, exactly as before', async () => {
      await signup({ email: 'old@example.com' }, existingRow());
      expect(updates).toEqual([]);
      expect(waitUntil).not.toHaveBeenCalled();
      expect(mockEmailSend).not.toHaveBeenCalled();
    });

    it('the answer is identical for a new and an existing address, and waits for nothing after the upsert', async () => {
      vi.useFakeTimers();
      try {
        results.request = () => pending();
        mockCountGte.mockImplementation(() => pending());
        const answer = async (row, alerts) => {
          upsertResult = row;
          const res = makeRes();
          await handler(makeReq({ body: { email: 'someone@example.com', source: 'dashboard', alerts } }), res);
          return { status: res._status, body: res._json, headers: res._headers };
        };
        for (const alerts of [true, undefined]) {
          const fresh = await answer(newRow(), alerts);
          const existing = await answer(existingRow(), alerts);
          expect(fresh, String(alerts)).toEqual(existing);
          expect(JSON.stringify(fresh.body)).toBe(JSON.stringify({ success: true }));
        }
      } finally {
        background.tasks.length = 0; // the hung tasks are abandoned, as the platform would
        vi.useRealTimers();
      }
    });

    it('no log line ever holds the address', async () => {
      const email = 'secret.flyer@example.com';
      const spies = ['log', 'warn', 'error', 'info'].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
      mockEmailSend.mockResolvedValueOnce({ data: null, error: { name: 'validation_error', statusCode: 422, message: `${email} rejected` }, headers: null });
      await signup({ email, alerts: true });
      results.request = { data: null, error: { code: '57014', message: `timeout for ${email}` } };
      await signup({ email, alerts: true }, existingRow());
      results.request = PGRST204;
      await signup({ email, alerts: true });
      const lines = spies.flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(' ')));
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(line).not.toContain(email);
      spies.forEach((spy) => spy.mockRestore());
    });

    it('the handler never touches the Resend contacts API, in any case', async () => {
      process.env.RESEND_ALERTS_SEGMENT_ID = 'seg_alerts';
      const quiet = ['log', 'warn', 'error'].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
      for (const [row, alerts] of [[newRow(), true], [newRow(), undefined], [existingRow(), true], [existingRow(), undefined]]) {
        await signup({ email: 'a@b.com', alerts }, row);
      }
      results.request = { data: [{ disruption_alerts: true, disruption_alerts_confirm_sent_at: hoursAgo(1) }], error: null };
      await signup({ email: 'a@b.com', alerts: true }, existingRow());
      expect(mockSegmentsAdd).not.toHaveBeenCalled();
      expect(mockContactsCreate).not.toHaveBeenCalled();
      expect(mockContactsUpdate).not.toHaveBeenCalled();
      quiet.forEach((spy) => spy.mockRestore());
    });
  });

  describe('the welcome email (no flag) is today\'s, word for word', () => {
    it('subject, body and the default footer', async () => {
      process.env.RESEND_API_KEY = 're_test_key';
      await signup({ email: 'a@b.com' });
      expect(mockEmailSend).toHaveBeenCalledTimes(1);
      const sent = mockEmailSend.mock.calls[0][0];
      expect(sent.subject).toBe('Welcome aboard ✈️');
      expect(sent.html).toContain('Here\'s what\'s live right now:');
      expect(sent.html).toContain('You can shape what gets built next.');
      expect(sent.html).toContain(buildEmailFooterHtml('transactional'));
      expect(sent.html).toContain("Ignore this email and you won't hear from us again");
    });
  });
});
