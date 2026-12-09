// Confirmed opt-in for disruption emails (Dec 2026):
//   api/_alert-confirm.ts   the token (stored only as a sha-256 hash), the confirmation email, and the
//                           guarded claim-then-send that allows one confirmation per address a day;
//   api/alerts-confirm.ts   POST {token} from the confirm page's button: the press that is the consent.
//                           GET is refused (405), so a scanner or previewer opening the link confirms nothing.
// Supabase and Resend are mocked: no test reaches either.
import { createHash } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockFrom = vi.fn();
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn(() => ({ from: mockFrom })) }));
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
process.env.NODE_ENV = 'test';
delete process.env.VERCEL_ENV;

const emailsSend = vi.fn();
const contactsCreate = vi.fn();
const contactsUpdate = vi.fn();
const segmentsAdd = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn(function () {
    return {
      emails: { send: emailsSend },
      contacts: { create: contactsCreate, update: contactsUpdate, segments: { add: segmentsAdd } },
    };
  }),
}));

import {
  buildConfirmEmail,
  hashConfirmToken,
  newConfirmToken,
  sendAlertConfirmation,
} from '../api/_alert-confirm.js';
import confirmHandler from '../api/alerts-confirm.js';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

// ── A chainable Supabase mock: every query records its calls; results come from `results[kind]`. ──
let calls;
let results;
function kindOf(op, payload) {
  if (op === 'select') return 'lookup';
  if ('disruption_alerts_token_hash' in payload) return 'claim';
  if ('disruption_alerts' in payload) return 'confirm';
  if (payload.disruption_alerts_confirm_sent_at === null) return 'revert';
  return 'other';
}
function builder(op, payload) {
  const kind = kindOf(op, payload);
  const record = { kind, op, payload, filters: [] };
  calls.push(record);
  const b = {
    eq: (col, val) => { record.filters.push(['eq', col, val]); return b; },
    is: (col, val) => { record.filters.push(['is', col, val]); return b; },
    lt: (col, val) => { record.filters.push(['lt', col, val]); return b; },
    select: (cols) => { record.select = cols; return b; },
    maybeSingle: () => { record.maybeSingle = true; return b; },
    then: (resolve, reject) => {
      const r = results[kind];
      return Promise.resolve(typeof r === 'function' ? r(record) : r).then(resolve, reject);
    },
  };
  return b;
}
function installDb() {
  calls = [];
  mockFrom.mockImplementation(() => ({
    update: (payload) => builder('update', payload),
    select: (cols) => {
      const b = builder('select', {});
      calls.at(-1).select = cols;
      return b;
    },
  }));
}

let log;
let warn;
let error;
function everyLogged() {
  return [...log.mock.calls, ...warn.mock.calls, ...error.mock.calls].map((args) => args.map(String).join(' '));
}

beforeEach(() => {
  vi.clearAllMocks();
  installDb();
  results = {
    claim: { data: [{ id: 1 }], error: null },
    revert: { data: null, error: null },
    lookup: { data: null, error: null },
    confirm: { data: [{ id: 1 }], error: null },
  };
  process.env.RESEND_API_KEY = 're_test_key';
  emailsSend.mockResolvedValue({ data: { id: 'em_1' }, error: null, headers: null });
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  log.mockRestore();
  warn.mockRestore();
  error.mockRestore();
  delete process.env.RESEND_API_KEY;
  // Nothing here ever touches a contact.
  expect(contactsCreate).not.toHaveBeenCalled();
  expect(contactsUpdate).not.toHaveBeenCalled();
  expect(segmentsAdd).not.toHaveBeenCalled();
});

describe('the token', () => {
  it('is 32 random bytes as base64url, stored only as its sha-256 hex', () => {
    const a = newConfirmToken();
    const b = newConfirmToken();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(sha256(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashConfirmToken(a.token)).toBe(a.hash);
  });
});

describe('the confirmation email', () => {
  const token = 'T'.repeat(43);
  const email = buildConfirmEmail(token);

  it('one button to the link, one sentence on what and that it is rare, the do-nothing line', () => {
    expect(email.subject).toBe('Confirm: email me when United has a major disruption');
    // The button goes to the confirm PAGE, not to the API: opening the link confirms nothing.
    const link = `https://theblueboard.co/alerts/confirm?t=${token}`;
    expect(email.html).not.toContain('/api/alerts-confirm');
    expect(email.html.match(/<a /g)?.length).toBeGreaterThanOrEqual(1);
    expect(email.html).toMatch(new RegExp(`<a href="${link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>\\s*Yes, email me\\s*</a>`));
    expect(email.html).toContain('Click below and I’ll email you when United has a major disruption');
    expect(email.html).toContain('these are rare, and there is nothing on ordinary days.');
    expect(email.html).toContain('If you did not ask for this, do nothing. You will not be added and will not hear from us again.');
    expect(email.html).toContain('The link works for 14 days.');
    // The plain-text part carries the same link and words.
    expect(email.text).toContain(link);
    expect(email.text).toContain('If you did not ask for this, do nothing. You will not be added and will not hear from us again.');
  });

  it('the transactional footer, and no welcome or launch-update language', () => {
    expect(email.html).toContain('Unsubscribe anytime');
    expect(email.html).toContain('https://theblueboard.co/privacy');
    expect(email.html).not.toContain('RESEND_UNSUBSCRIBE_URL');
    expect(email.html).not.toMatch(/launch|welcome aboard|what&#39;s live|Here's what's live/i);
  });
});

describe('sendAlertConfirmation: claim, then send', () => {
  const email = 'flyer@example.com';
  const now = Date.parse('2026-12-05T18:00:00.000Z');

  it('claims the address (guarded), stores only the hash, sends one email with an idempotency key', async () => {
    const result = await sendAlertConfirmation(email, null, { nowMs: () => now });
    expect(result).toEqual({ outcome: 'sent' });

    const claim = calls.find((c) => c.kind === 'claim');
    expect(Object.keys(claim.payload).sort()).toEqual(['disruption_alerts_confirm_sent_at', 'disruption_alerts_token_hash']);
    expect(claim.payload.disruption_alerts_confirm_sent_at).toBe('2026-12-05T18:00:00.000Z');
    const hash = claim.payload.disruption_alerts_token_hash;
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    // Never sent before: guarded on "still never sent" and "not confirmed".
    expect(claim.filters).toEqual([
      ['eq', 'email', email],
      ['eq', 'disruption_alerts', false],
      ['is', 'disruption_alerts_confirm_sent_at', null],
    ]);

    expect(emailsSend).toHaveBeenCalledTimes(1);
    const [payload, options] = emailsSend.mock.calls[0];
    expect(payload).toMatchObject({
      from: 'Jonah @ The Blue Board <hello@theblueboard.co>',
      replyTo: 'hello@theblueboard.co',
      to: email,
      subject: 'Confirm: email me when United has a major disruption',
    });
    expect(payload.headers['List-Unsubscribe']).toContain('mailto:hello@theblueboard.co');
    expect(options.idempotencyKey).toBe(`alert-confirm/${hash.slice(0, 40)}`);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    // The token is in the email, its hash in the table, and they match.
    const token = payload.text.match(/alerts\/confirm\?t=([A-Za-z0-9_-]{43})/)[1];
    expect(sha256(token)).toBe(hash);
    expect(JSON.stringify(calls)).not.toContain(token);
  });

  it('sent before (over 24 h ago): guarded on that older time instead', async () => {
    const before = '2026-12-03T10:00:00.000Z';
    await sendAlertConfirmation(email, before, { nowMs: () => now });
    const claim = calls.find((c) => c.kind === 'claim');
    expect(claim.filters).toEqual([
      ['eq', 'email', email],
      ['eq', 'disruption_alerts', false],
      ['lt', 'disruption_alerts_confirm_sent_at', '2026-12-04T18:00:00.000Z'],
    ]);
  });

  it('another request claimed it first: no email', async () => {
    results.claim = { data: [], error: null };
    const result = await sendAlertConfirmation(email, null, { nowMs: () => now });
    expect(result).toEqual({ outcome: 'skipped', reason: 'already claimed' });
    expect(emailsSend).not.toHaveBeenCalled();
  });

  it('a failed send gives the slot back (confirm_sent_at null), so the hourly job sends it later', async () => {
    emailsSend.mockResolvedValue({ data: null, error: { name: 'application_error', statusCode: 500, message: `bad ${email}` }, headers: null });
    const result = await sendAlertConfirmation(email, null, { nowMs: () => now });
    expect(result).toEqual({ outcome: 'failed', reason: 'send: application_error 500' });
    const claim = calls.find((c) => c.kind === 'claim');
    const revert = calls.find((c) => c.kind === 'revert');
    expect(revert.payload).toEqual({ disruption_alerts_confirm_sent_at: null });
    expect(revert.filters).toEqual([
      ['eq', 'email', email],
      ['eq', 'disruption_alerts_token_hash', claim.payload.disruption_alerts_token_hash],
    ]);
  });

  it('a send that throws or hangs gives the slot back too, and never rejects', async () => {
    emailsSend.mockRejectedValue(new Error(`socket closed for ${email}`));
    await expect(sendAlertConfirmation(email, null, { nowMs: () => now })).resolves.toEqual({ outcome: 'failed', reason: 'send: threw Error' });
    expect(calls.some((c) => c.kind === 'revert')).toBe(true);

    vi.useFakeTimers();
    try {
      installDb();
      emailsSend.mockImplementation(() => new Promise(() => {}));
      const pending = sendAlertConfirmation(email, null, { nowMs: () => now });
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(pending).resolves.toMatchObject({ outcome: 'failed', reason: expect.stringMatching(/^send: timed out/) });
      expect(calls.some((c) => c.kind === 'revert')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('before sql/027: says so, sends nothing', async () => {
    results.claim = { data: null, error: { code: 'PGRST204', message: "Could not find the 'disruption_alerts_token_hash' column of 'waitlist' in the schema cache" } };
    const result = await sendAlertConfirmation(email, null, { nowMs: () => now });
    expect(result).toEqual({ outcome: 'failed', reason: 'sql/027_waitlist_disruption_alerts.sql is not applied' });
    expect(emailsSend).not.toHaveBeenCalled();
  });

  it('no RESEND_API_KEY: nothing claimed, nothing sent', async () => {
    delete process.env.RESEND_API_KEY;
    const result = await sendAlertConfirmation(email, null, { nowMs: () => now });
    expect(result).toEqual({ outcome: 'skipped', reason: 'no RESEND_API_KEY' });
    expect(calls).toEqual([]);
  });

  it('logs nothing itself, and its reasons never hold the address', async () => {
    emailsSend.mockResolvedValue({ data: null, error: { name: 'validation_error', statusCode: 422, message: `${email} is invalid` }, headers: null });
    const result = await sendAlertConfirmation(email, null, { nowMs: () => now });
    expect(result.reason).not.toContain(email);
    expect(everyLogged()).toEqual([]);
  });
});

// ── POST /api/alerts-confirm ──

let ipCounter = 1;
function makeReq({ token, body, method = 'POST', origin = 'https://theblueboard.co', ip } = {}) {
  const headers = { 'x-real-ip': ip ?? `10.9.0.${ipCounter++}` };
  if (origin !== null) headers.origin = origin;
  return { method, headers, body: body !== undefined ? body : token === undefined ? {} : { token } };
}
function makeRes() {
  const res = {
    _status: 0,
    _headers: {},
    _body: undefined,
    status(code) { res._status = code; return res; },
    setHeader(k, v) { res._headers[k.toLowerCase()] = v; return res; },
    json(data) { res._body = data; return res; },
    send(data) { res._body = data; return res; },
    end(data) { if (data !== undefined) res._body = data; return res; },
  };
  return res;
}

describe('POST /api/alerts-confirm (the confirm page\'s button)', () => {
  const token = 'Q'.repeat(43);
  const hash = sha256(token);
  const now = Date.now();
  const sentDaysAgo = (d) => new Date(now - d * 86_400_000).toISOString();

  async function press(opts = {}) {
    const res = makeRes();
    await confirmHandler(makeReq({ token, ...opts }), res);
    return res;
  }

  it('GET never changes a row: 405, whatever it carries', async () => {
    results.lookup = { data: { disruption_alerts: false, disruption_alerts_confirm_sent_at: sentDaysAgo(1) }, error: null };
    for (const method of ['GET', 'HEAD', 'PUT', 'DELETE']) {
      const res = makeRes();
      await confirmHandler({ method, url: `/api/alerts-confirm?t=${token}`, headers: { origin: 'https://theblueboard.co', 'x-real-ip': '10.5.5.5' }, query: { t: token } }, res);
      expect(res._status, method).toBe(405);
      expect(res._headers.allow).toBe('POST, OPTIONS');
      expect(res._headers['cache-control']).toBe('no-store');
    }
    expect(calls).toEqual([]);
  });

  it('a preflight from the site is answered; one from elsewhere is refused', async () => {
    const ok = await press({ method: 'OPTIONS' });
    expect(ok._status).toBe(204);
    expect(ok._headers['access-control-allow-origin']).toBe('https://theblueboard.co');
    expect((await press({ method: 'OPTIONS', origin: 'https://evil.example' }))._status).toBe(403);
  });

  it('a cross-origin POST, or one with no Origin, is refused before anything is read', async () => {
    for (const origin of ['https://evil.example', 'https://theblueboard.co.evil.com', 'http://theblueboard.co', 'null', '', null]) {
      const res = await press({ origin });
      expect(res._status, String(origin)).toBe(403);
    }
    expect(calls).toEqual([]);
  });

  it('a good token confirms once: guarded update, JSON confirmed, no-store', async () => {
    results.lookup = { data: { disruption_alerts: false, disruption_alerts_confirm_sent_at: sentDaysAgo(1) }, error: null };
    const res = await press();
    expect(res._status).toBe(200);
    expect(res._body).toEqual({ status: 'confirmed' });
    expect(res._headers['cache-control']).toBe('no-store');
    expect(res._headers['access-control-allow-origin']).toBe('https://theblueboard.co');

    const lookup = calls.find((c) => c.kind === 'lookup');
    expect(lookup.filters).toEqual([['eq', 'disruption_alerts_token_hash', hash]]);
    const confirm = calls.find((c) => c.kind === 'confirm');
    expect(confirm.payload).toEqual({ disruption_alerts: true, disruption_alerts_at: expect.any(String) });
    expect(confirm.filters).toEqual([
      ['eq', 'disruption_alerts_token_hash', hash],
      ['eq', 'disruption_alerts', false],
    ]);
    expect(confirm.payload).not.toHaveProperty('disruption_alerts_token_hash');
    expect(everyLogged()).toEqual(['alerts-confirm: confirmed']);
  });

  it('localhost may press too (the dev server)', async () => {
    results.lookup = { data: { disruption_alerts: false, disruption_alerts_confirm_sent_at: sentDaysAgo(1) }, error: null };
    expect((await press({ origin: 'http://localhost:4321' }))._body).toEqual({ status: 'confirmed' });
  });

  it('a repeat press answers confirmed and writes nothing', async () => {
    results.lookup = { data: { disruption_alerts: true, disruption_alerts_confirm_sent_at: sentDaysAgo(1) }, error: null };
    const res = await press();
    expect(res._body).toEqual({ status: 'confirmed' });
    expect(calls.some((c) => c.kind === 'confirm')).toBe(false);
    expect(everyLogged()).toEqual(['alerts-confirm: already confirmed']);
  });

  it('an already-confirmed address still answers confirmed after the link is old', async () => {
    results.lookup = { data: { disruption_alerts: true, disruption_alerts_confirm_sent_at: sentDaysAgo(40) }, error: null };
    expect((await press())._body).toEqual({ status: 'confirmed' });
  });

  it('an expired token (14 days or more): expired, nothing written', async () => {
    results.lookup = { data: { disruption_alerts: false, disruption_alerts_confirm_sent_at: sentDaysAgo(14) }, error: null };
    const res = await press();
    expect(res._status).toBe(200);
    expect(res._body).toEqual({ status: 'expired' });
    expect(calls.some((c) => c.kind === 'confirm')).toBe(false);
    expect(everyLogged()).toEqual(['alerts-confirm: expired']);
  });

  it('a token whose send was given back (confirm_sent_at null) is expired', async () => {
    results.lookup = { data: { disruption_alerts: false, disruption_alerts_confirm_sent_at: null }, error: null };
    expect((await press())._body).toEqual({ status: 'expired' });
  });

  it('an unknown token: expired', async () => {
    results.lookup = { data: null, error: null };
    const res = await press();
    expect(res._body).toEqual({ status: 'expired' });
    expect(everyLogged()).toEqual(['alerts-confirm: unknown']);
  });

  it('a malformed, missing or non-string token never reaches the database', async () => {
    for (const body of [{}, { token: '' }, { token: 'short' }, { token: 'Q'.repeat(44) }, { token: 'Q'.repeat(42) + '=' }, { token: ['Q'.repeat(43)] }, { t: token }, null, 'not json', '{"token": 5}']) {
      const res = makeRes();
      await confirmHandler(makeReq({ body }), res);
      expect(res._status, JSON.stringify(body)).toBe(200);
      expect(res._body, JSON.stringify(body)).toEqual({ status: 'expired' });
    }
    expect(calls).toEqual([]);
  });

  it('a JSON body that arrives as a string is read the same way', async () => {
    results.lookup = { data: { disruption_alerts: false, disruption_alerts_confirm_sent_at: sentDaysAgo(1) }, error: null };
    const res = makeRes();
    await confirmHandler(makeReq({ body: JSON.stringify({ token }) }), res);
    expect(res._body).toEqual({ status: 'confirmed' });
  });

  it('a database failure is a 503 that says nothing about the address or the token', async () => {
    results.lookup = { data: null, error: { code: '57014', message: 'timeout' } };
    const res = await press();
    expect(res._status).toBe(503);
    expect(res._body).toEqual({ status: 'error' });
    expect(res._headers['cache-control']).toBe('no-store');
    expect(everyLogged()).toEqual(['alerts-confirm: failed (lookup: 57014)']);

    results.lookup = { data: { disruption_alerts: false, disruption_alerts_confirm_sent_at: sentDaysAgo(1) }, error: null };
    results.confirm = { data: null, error: { code: '57014', message: 'timeout' } };
    expect((await press())._status).toBe(503);
  });

  it('is rate limited per IP', async () => {
    results.lookup = { data: null, error: null };
    const ip = '10.77.77.77';
    let last;
    for (let i = 0; i < 31; i++) last = await press({ ip });
    expect(last._status).toBe(429);
    expect(last._body).toEqual({ status: 'error' });
    expect(last._headers['cache-control']).toBe('no-store');
  });

  it('no log line or answer ever holds the token or its hash', async () => {
    results.lookup = { data: { disruption_alerts: false, disruption_alerts_confirm_sent_at: sentDaysAgo(1) }, error: null };
    const res = await press();
    for (const line of everyLogged()) {
      expect(line).not.toContain(token);
      expect(line).not.toContain(hash);
    }
    expect(JSON.stringify(res._body)).not.toContain(token);
  });
});
