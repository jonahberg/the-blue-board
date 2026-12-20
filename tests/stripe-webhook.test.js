/**
 * POST /api/stripe-webhook (Nov 2026, "cover a day").
 *
 *  1. The Stripe-Signature check: HMAC-SHA256 over `<t>.<raw body>`, every v1, constant time,
 *     5-minute tolerance. Signatures here are computed in the test with the real algorithm.
 *  2. The raw body: read from the request stream, never from `req.body`, and proven on a real
 *     HTTP request both bare and after the INSTALLED @vercel/node helpers have read and restored
 *     it (their `readBody`/`restoreBody` source is lifted from node_modules at test time, so a
 *     change there fails here). The body is pretty-printed and carries a é escape, so a
 *     parsed-and-re-serialized body would not verify.
 *  3. What is stored (an allowlist: no email, no customer, no card), what is refused, and that
 *     it is idempotent on redelivery and monotonic on refunds — against an in-memory table.
 *  4. The owner's payment alert (Dec 2026, api/_payment-alert.ts): when it goes out, that it
 *     never changes the store or the response, and that it carries none of the payer's details.
 *     Resend is mocked and waitUntil's tasks are captured, so nothing reaches the network.
 */

import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { supportUrl } from '../src/lib/support-link.js';

const db = vi.hoisted(() => ({ rows: [], fail: null, calls: [] }));

vi.mock('../api/_supabase.js', () => ({
  getSupabase: () => ({
    from: (table) => ({
      async upsert(row, opts) {
        db.calls.push({ op: 'upsert', table, row, opts });
        if (db.fail) return { error: db.fail };
        if (db.rows.some((r) => r.session_id === row.session_id)) return { error: null };
        db.rows.push({ ...row, refunded: false, amount_refunded_cents: 0, hidden: false });
        return { error: null };
      },
      update(values) {
        const filters = [];
        const chain = {
          eq(col, val) {
            filters.push((r) => r[col] === val);
            return chain;
          },
          lt(col, val) {
            filters.push((r) => r[col] < val);
            return chain;
          },
          async select() {
            db.calls.push({ op: 'update', table, values });
            if (db.fail) return { data: null, error: db.fail };
            const hit = db.rows.filter((r) => filters.every((f) => f(r)));
            for (const r of hit) Object.assign(r, values);
            return { data: hit.map((r) => ({ id: r.session_id })), error: null };
          },
        };
        return chain;
      },
    }),
  }),
}));

// The payment alert runs after the response via waitUntil: capture each task so a test can await it.
const background = vi.hoisted(() => ({ tasks: [] }));
vi.mock('@vercel/functions', () => ({
  waitUntil: vi.fn((promise) => {
    background.tasks.push(promise);
  }),
}));
async function flushBackground() {
  while (background.tasks.length) await Promise.all(background.tasks.splice(0));
}

const resend = vi.hoisted(() => {
  const send = vi.fn();
  const ctor = vi.fn(function () {
    return { emails: { send } };
  });
  return { send, ctor };
});
vi.mock('resend', () => ({ Resend: resend.ctor }));

const { waitUntil } = await import('@vercel/functions');

const {
  default: handler,
  BodyError,
  DEFAULT_NAME_FIELD_KEY,
  FUNCTION_DEADLINE_MS,
  SIGNATURE_TOLERANCE_SEC,
  displayNameFromSession,
  handleStripeEvent,
  parseSignatureHeader,
  placementFromSession,
  readRawBody,
  verifyStripeSignature,
} = await import('../api/stripe-webhook.js');

const SECRET = 'whsec_test_cover_a_day';
const nowSec = () => Math.floor(Date.now() / 1000);

function sign(body, { t = nowSec(), secret = SECRET } = {}) {
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

let seq = 0;
function sessionEvent({ type = 'checkout.session.completed', livemode = true, id, sessionId = 'cs_live_a1B2c3', ...session } = {}) {
  seq += 1;
  return {
    id: id ?? `evt_1Cover${seq}`,
    object: 'event',
    type,
    livemode,
    created: 1_794_250_000,
    data: {
      object: {
        id: sessionId,
        object: 'checkout.session',
        mode: 'payment',
        payment_status: 'paid',
        amount_total: 1700,
        currency: 'usd',
        payment_intent: 'pi_3Cover',
        payment_link: 'plink_1Support',
        // supportUrl() puts the placement label here (src/lib/support-link.js).
        client_reference_id: 'deep-use-prompt',
        metadata: {},
        customer: 'cus_Secret',
        customer_email: 'dana@example.com',
        customer_details: { email: 'dana@example.com', name: 'Dana Realname', address: { postal_code: '60601' } },
        custom_fields: [
          { key: 'displayname', type: 'text', label: { type: 'custom', custom: 'Name to show' }, optional: true, text: { value: '  Dana   R. ' } },
        ],
        ...session,
      },
    },
  };
}

function refundEvent({ amountRefunded, refunded, livemode = true, paymentIntent = 'pi_3Cover' }) {
  seq += 1;
  return {
    id: `evt_1Refund${seq}`,
    object: 'event',
    type: 'charge.refunded',
    livemode,
    created: 1_794_260_000,
    data: { object: { id: 'ch_1', object: 'charge', payment_intent: paymentIntent, amount: 5000, amount_refunded: amountRefunded, refunded, billing_details: { email: 'dana@example.com' } } },
  };
}

/** Stripe-style bytes: pretty-printed, plus a field with a é escape re-serializing would drop. */
function rawBodyOf(event) {
  return JSON.stringify(event, null, 2).replace('"object": "event",', '"object": "event",\n  "note": "caf\\u00e9",');
}

function makeReq(body, headers = {}, method = 'POST') {
  const req = new PassThrough();
  req.method = method;
  req.headers = { 'content-type': 'application/json; charset=utf-8', ...headers };
  req.end(body);
  return req;
}

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

async function post(event, { headers, raw = rawBodyOf(event) } = {}) {
  const res = createRes();
  await handler(makeReq(raw, { 'stripe-signature': sign(raw), ...headers }), res);
  return res;
}

beforeEach(() => {
  db.rows.length = 0;
  db.calls.length = 0;
  db.fail = null;
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('STRIPE_NAME_FIELD_KEY', '');
  // No Resend key by default: the alert skips, and nothing could reach the network anyway.
  vi.stubEnv('RESEND_API_KEY', '');
  vi.stubEnv('SUPPORT_ALERT', '');
  vi.stubEnv('SUPPORT_ALERT_TO', '');
  background.tasks.length = 0;
  waitUntil.mockClear();
  resend.ctor.mockClear();
  resend.send.mockReset();
  resend.send.mockResolvedValue({ data: { id: 're_msg_1' }, error: null, headers: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('verifyStripeSignature', () => {
  const body = Buffer.from('{"id":"evt_1","type":"ping"}');

  it('accepts Stripe\'s v1 HMAC-SHA256 over `<t>.<body>`', () => {
    expect(verifyStripeSignature(body, sign(body), SECRET)).toEqual({ ok: true, timestamp: expect.any(Number) });
  });

  it('rejects a different secret, a changed body, a missing header, and a header with no v1', () => {
    expect(verifyStripeSignature(body, sign(body, { secret: 'whsec_other' }), SECRET).ok).toBe(false);
    expect(verifyStripeSignature(Buffer.from(`${body} `), sign(body), SECRET).ok).toBe(false);
    expect(verifyStripeSignature(body, undefined, SECRET).ok).toBe(false);
    const t = nowSec();
    const v0 = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex');
    expect(verifyStripeSignature(body, `t=${t},v0=${v0}`, SECRET)).toEqual({ ok: false, reason: 'no v1 signature' });
    expect(verifyStripeSignature(body, sign(body), '').ok).toBe(false);
    expect(verifyStripeSignature(Buffer.alloc(0), sign(''), SECRET)).toEqual({ ok: false, reason: 'empty body' });
  });

  it('holds a 5-minute tolerance either side of now (replays and clock games)', () => {
    expect(SIGNATURE_TOLERANCE_SEC).toBe(300);
    const now = 1_800_000_000;
    const at = (t) => verifyStripeSignature(body, sign(body, { t }), SECRET, { nowSec: now }).ok;
    expect(at(now - 299)).toBe(true);
    expect(at(now - 300)).toBe(true);
    expect(at(now - 301)).toBe(false);
    expect(at(now + 301)).toBe(false);
  });

  it('accepts any matching v1 (secret rotation sends two) and skips malformed ones safely', () => {
    const t = nowSec();
    const good = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex');
    expect(verifyStripeSignature(body, `t=${t},v1=${'0'.repeat(64)},v1=${good}`, SECRET).ok).toBe(true);
    // A short or non-hex v1 never reaches timingSafeEqual (which throws on a length mismatch).
    expect(verifyStripeSignature(body, `t=${t},v1=abc,v1=${'z'.repeat(64)}`, SECRET).ok).toBe(false);
  });

  it('parses the header shape loosely but only trusts digits for t', () => {
    expect(parseSignatureHeader('t=123, v1=aa ,v1=bb,v0=cc')).toEqual({ t: 123, v1: ['aa', 'bb'] });
    expect(parseSignatureHeader('t=12x,v1=aa')).toEqual({ t: null, v1: ['aa'] });
    expect(parseSignatureHeader(['t=5,v1=a'])).toEqual({ t: 5, v1: ['a'] });
    expect(parseSignatureHeader(null)).toEqual({ t: null, v1: [] });
  });
});

describe('the raw body', () => {
  it('a re-serialized body would NOT verify (so these tests discriminate)', () => {
    const raw = rawBodyOf(sessionEvent());
    expect(JSON.stringify(JSON.parse(raw))).not.toBe(raw);
    const header = sign(raw);
    expect(verifyStripeSignature(Buffer.from(raw), header, SECRET).ok).toBe(true);
    expect(verifyStripeSignature(Buffer.from(JSON.stringify(JSON.parse(raw))), header, SECRET).ok).toBe(false);
  });

  // The installed @vercel/node helpers, lifted from its dist so this follows the package.
  const devServer = readFileSync(join(process.cwd(), 'node_modules/@vercel/node/dist/dev-server.mjs'), 'utf8');
  const lift = (name) => {
    const m = devServer.match(new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`));
    if (!m) throw new Error(`@vercel/node no longer defines ${name}() — re-check how the raw body is read`);
    return m[0];
  };

  it('finds @vercel/node\'s read-then-restore helpers in the installed package', () => {
    expect(lift('restoreBody')).toMatch(/name === "data" \|\| name === "end"/);
    expect(lift('addHelpers')).toMatch(/await readBody\(req\)/);
  });

  async function serveOnce(prepare) {
    const server = http.createServer(async (req, res) => {
      await prepare(req);
      res.status = (code) => {
        res.statusCode = code;
        return res;
      };
      res.json = (payload) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(payload));
        return res;
      };
      await handler(req, res);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return server;
  }

  async function postTo(server, raw, signature) {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/stripe-webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', 'stripe-signature': signature },
      body: raw,
    });
    return { status: response.status, body: await response.json() };
  }

  it('verifies on a real HTTP request with no helpers', async () => {
    const server = await serveOnce(async () => {});
    try {
      const event = sessionEvent();
      const raw = rawBodyOf(event);
      expect(await postTo(server, raw, sign(raw))).toEqual({ status: 200, body: { received: true, stored: true } });
      expect(db.rows).toHaveLength(1);
    } finally {
      server.close();
    }
  });

  it('verifies on a real HTTP request AFTER @vercel/node has read and restored the body, ignoring the parsed req.body', async () => {
    const { streamToBuffer } = await import('@vercel/build-utils');
    // Test-only: evaluates the helper source shipped in node_modules (trusted, local), so the
    // proof runs the package's own code rather than a copy that could drift from it.
    const readBody = new Function(
      'PassThrough',
      'streamToBuffer',
      `${lift('serializeBody')}\n${lift('restoreBody')}\n${lift('readBody')}\nreturn readBody;`,
    )(PassThrough, streamToBuffer);

    let consumedByHelpers = null;
    const server = await serveOnce(async (req) => {
      // What addHelpers does for a request with a content-type: read it all, restore it, and
      // back a lazy `req.body` with the parsed JSON.
      const body = await readBody(req);
      consumedByHelpers = body.toString('utf8');
      Object.defineProperty(req, 'body', { value: JSON.parse(body.toString('utf8')), configurable: true });
    });
    try {
      const raw = rawBodyOf(sessionEvent());
      expect(await postTo(server, raw, sign(raw))).toEqual({ status: 200, body: { received: true, stored: true } });
      expect(consumedByHelpers).toBe(raw);
      expect(db.rows).toHaveLength(1);
      // A wrong signature is still refused on this path.
      expect((await postTo(server, raw, sign(raw, { secret: 'whsec_other' }))).status).toBe(400);
    } finally {
      server.close();
    }
  });

  it('fails closed: a stalled stream times out, a huge one is refused, a missing stream is refused', async () => {
    const stalled = new PassThrough();
    await expect(readRawBody(stalled, { timeoutMs: 20 })).rejects.toMatchObject({ status: 408 });
    const huge = new PassThrough();
    huge.end(Buffer.alloc(2048));
    await expect(readRawBody(huge, { limit: 1024 })).rejects.toMatchObject({ status: 413 });
    await expect(readRawBody({})).rejects.toBeInstanceOf(BodyError);

    const res = createRes();
    await handler(makeReq(Buffer.alloc(300 * 1024, 32), { 'stripe-signature': 't=1,v1=00' }), res);
    expect(res.statusCode).toBe(413);
  });
});

describe('the handler', () => {
  it('answers 405 to anything but POST, and is never cached', async () => {
    const res = createRes();
    await handler(makeReq('', {}, 'GET'), res);
    expect(res.statusCode).toBe(405);
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('refuses every event with 503 while STRIPE_WEBHOOK_SECRET is unset', async () => {
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
    const res = await post(sessionEvent());
    expect(res.statusCode).toBe(503);
    expect(db.rows).toHaveLength(0);
  });

  it('refuses a bad signature with 400 and stores nothing', async () => {
    const event = sessionEvent();
    const raw = rawBodyOf(event);
    const res = createRes();
    await handler(makeReq(raw, { 'stripe-signature': sign(raw, { secret: 'whsec_nope' }) }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid signature' });
    expect(db.calls).toHaveLength(0);

    const stale = createRes();
    await handler(makeReq(raw, { 'stripe-signature': sign(raw, { t: nowSec() - 301 }) }), stale);
    expect(stale.statusCode).toBe(400);
  });

  it('refuses signed bytes that are not JSON, and JSON that is not an event', async () => {
    expect((await post(null, { raw: 'not json' })).statusCode).toBe(400);
    expect((await post(null, { raw: '{"hello":"world"}' })).statusCode).toBe(400);
  });

  it('stores a paid Payment Link session field by field: no email, customer or address', async () => {
    const res = await post(sessionEvent());
    expect(res.statusCode).toBe(200);
    expect(db.rows).toHaveLength(1);
    const [row] = db.rows;
    expect(row).toMatchObject({
      session_id: 'cs_live_a1B2c3',
      payment_intent_id: 'pi_3Cover',
      payment_link_id: 'plink_1Support',
      amount_cents: 1700,
      currency: 'usd',
      paid_at: new Date(1_794_250_000 * 1000).toISOString(),
      livemode: true,
      placement: 'deep-use-prompt',
      recurring: false,
      display_name: 'Dana R.',
    });
    expect(Object.keys(db.calls[0].row).sort()).toEqual(
      ['amount_cents', 'currency', 'display_name', 'event_id', 'livemode', 'paid_at', 'payment_intent_id', 'payment_link_id', 'placement', 'recurring', 'session_id'].sort(),
    );
    const stored = JSON.stringify(db.calls[0].row);
    for (const secret of ['dana@example.com', 'Dana Realname', 'cus_Secret', '60601']) expect(stored).not.toContain(secret);
    expect(db.calls[0].opts).toEqual({ onConflict: 'session_id', ignoreDuplicates: true });
  });

  it('logs nothing from the payload', async () => {
    db.fail = { code: 'XX000', message: 'Invalid value Dana <dana@example.com>' };
    await post(sessionEvent());
    const logged = JSON.stringify([...console.error.mock.calls, ...console.warn.mock.calls, ...console.log.mock.calls]);
    expect(logged).not.toContain('dana@example.com');
    expect(logged).not.toContain('Dana');
  });

  it('is idempotent: a redelivered event, or a second event for the same session, adds nothing', async () => {
    const event = sessionEvent();
    await post(event);
    await post(event);
    await post(sessionEvent({ type: 'checkout.session.async_payment_succeeded' }));
    expect(db.rows).toHaveLength(1);
  });

  it('stores a delayed-method session when it succeeds, not when it completes unpaid', async () => {
    expect((await post(sessionEvent({ payment_status: 'unpaid' }))).body).toEqual({ received: true, ignored: 'unpaid' });
    expect(db.rows).toHaveLength(0);
    await post(sessionEvent({ type: 'checkout.session.async_payment_succeeded' }));
    expect(db.rows).toHaveLength(1);
  });

  it('ignores sessions that are not from a Payment Link, and event types it does not use', async () => {
    expect((await post(sessionEvent({ payment_link: null }))).body.ignored).toBe('not-a-payment-link');
    expect((await post({ ...sessionEvent(), type: 'customer.created' })).body.ignored).toBe('event-type');
    expect(db.rows).toHaveLength(0);
  });

  it('ignores test-mode events in production, and keeps them (marked) elsewhere', async () => {
    expect((await post(sessionEvent({ livemode: false }))).body).toEqual({ received: true, ignored: 'test-mode' });
    expect(db.rows).toHaveLength(0);
    vi.stubEnv('VERCEL_ENV', 'preview');
    await post(sessionEvent({ livemode: false, sessionId: 'cs_test_x9' }));
    expect(db.rows).toEqual([expect.objectContaining({ session_id: 'cs_test_x9', livemode: false })]);
  });

  it('marks subscriptions recurring and keeps non-USD rows (the reader counts USD only)', async () => {
    await post(sessionEvent({ mode: 'subscription', payment_intent: null, currency: 'EUR', sessionId: 'cs_live_sub' }));
    expect(db.rows[0]).toMatchObject({ recurring: true, currency: 'eur', payment_intent_id: null });
  });

  it('answers 500 when the write fails, so Stripe retries (also before sql/023 is applied)', async () => {
    db.fail = { code: '42P01', message: 'relation "supporter_payments" does not exist' };
    expect((await post(sessionEvent())).statusCode).toBe(500);
    db.fail = { code: '23505', message: 'duplicate key value violates unique constraint' };
    expect((await post(sessionEvent())).statusCode).toBe(200);
  });

  it('refunds only ever raise the refunded amount, matched on the payment intent', async () => {
    await post(sessionEvent({ amount_total: 5000 }));
    await post(refundEvent({ amountRefunded: 2000, refunded: false }));
    expect(db.rows[0]).toMatchObject({ amount_refunded_cents: 2000, refunded: false });
    await post(refundEvent({ amountRefunded: 5000, refunded: true }));
    expect(db.rows[0]).toMatchObject({ amount_refunded_cents: 5000, refunded: true });
    // A late, smaller partial refund arriving after the full one changes nothing.
    const late = await post(refundEvent({ amountRefunded: 2000, refunded: false }));
    expect(late.body).toEqual({ received: true, refunded: 0 });
    expect(db.rows[0]).toMatchObject({ amount_refunded_cents: 5000, refunded: true });
  });

  it('acknowledges a refund for a payment it never stored, and ignores test-mode refunds in production', async () => {
    expect((await post(refundEvent({ amountRefunded: 100, refunded: false, paymentIntent: 'pi_Unknown' }))).body).toEqual({ received: true, refunded: 0 });
    expect((await post(refundEvent({ amountRefunded: 100, refunded: false, livemode: false }))).body.ignored).toBe('test-mode');
  });
});

describe('the payment alert', () => {
  const sends = () => resend.send.mock.calls;
  const lines = () => [...console.log.mock.calls, ...console.warn.mock.calls, ...console.error.mock.calls].map((args) => args.join(' '));
  const alertLines = () => lines().filter((line) => line.startsWith('payment-alert:'));
  const STORED = { received: true, stored: true };

  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
  });

  it('a paid session: the same 200, then exactly one email with the session\'s idempotency key', async () => {
    const res = await post(sessionEvent());
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(STORED);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flushBackground();
    expect(resend.ctor).toHaveBeenCalledWith('re_test_key');
    expect(resend.send).toHaveBeenCalledTimes(1);
    const [payload, options] = sends()[0];
    expect(payload.from).toBe('The Blue Board payments <payments@theblueboard.co>');
    expect(payload.to).toEqual(['hello@theblueboard.co']);
    expect(payload.subject).toBe('The Blue Board: $17.00 received (deep use prompt)');
    expect(payload.text).toBe(
      [
        '$17.00 USD received through Stripe.',
        '',
        'Where: deep-use-prompt (the support strip)',
        'Monthly: no (one-time)',
        'Name to show: "Dana R."',
        'Paid: Nov 9, 10:46 AM PT',
        '',
        'Open it in Stripe: https://dashboard.stripe.com/payments/pi_3Cover',
      ].join('\n'),
    );
    expect(payload.html).toContain('<a href="https://dashboard.stripe.com/payments/pi_3Cover">Open it in Stripe</a>');
    expect(options.idempotencyKey).toBe('supporter-payment/cs_live_a1B2c3');
    expect(alertLines()).toEqual(['payment-alert: sent session=cs_live_a1B2c3 amount=1700 usd placement=deep-use-prompt resend_id=re_msg_1']);
  });

  it('a redelivered event: one row, and the alert again with the SAME key and content (Resend sends it once)', async () => {
    const event = sessionEvent();
    await post(event);
    const again = await post(event);
    expect(again.statusCode).toBe(200);
    expect(again.body).toEqual(STORED);
    await flushBackground();
    expect(db.rows).toHaveLength(1);
    expect(resend.send).toHaveBeenCalledTimes(2);
    expect(sends()[1][0]).toEqual(sends()[0][0]);
    expect(sends()[1][1].idempotencyKey).toBe(sends()[0][1].idempotencyKey);
  });

  it('a duplicate the database reports as 23505 is accepted, so it alerts too', async () => {
    db.fail = { code: '23505', message: 'duplicate key value violates unique constraint' };
    expect((await post(sessionEvent())).body).toEqual(STORED);
    await flushBackground();
    expect(sends()[0][1].idempotencyKey).toBe('supporter-payment/cs_live_a1B2c3');
  });

  it('never for an unpaid session, a skipped event, a refund, a test-mode event in production, a failed store or a bad signature', async () => {
    db.rows.push({ session_id: 'cs_live_old', payment_intent_id: 'pi_3Cover', refunded: false, amount_refunded_cents: 0 });
    expect((await post(sessionEvent({ payment_status: 'unpaid' }))).body.ignored).toBe('unpaid');
    expect((await post(sessionEvent({ payment_link: null }))).body.ignored).toBe('not-a-payment-link');
    expect((await post({ ...sessionEvent(), type: 'customer.created' })).body.ignored).toBe('event-type');
    expect((await post(sessionEvent({ livemode: false }))).body.ignored).toBe('test-mode');
    expect((await post(refundEvent({ amountRefunded: 1700, refunded: true }))).body).toEqual({ received: true, refunded: 1 });
    const raw = rawBodyOf(sessionEvent());
    const forged = createRes();
    await handler(makeReq(raw, { 'stripe-signature': sign(raw, { secret: 'whsec_nope' }) }), forged);
    expect(forged.statusCode).toBe(400);
    db.fail = { code: '42P01', message: 'relation "supporter_payments" does not exist' };
    expect((await post(sessionEvent())).statusCode).toBe(500);
    await flushBackground();
    expect(waitUntil).not.toHaveBeenCalled();
    expect(resend.send).not.toHaveBeenCalled();
    expect(alertLines()).toEqual([]);
  });

  it('without RESEND_API_KEY: a skipped line and the same 200', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    const res = await post(sessionEvent());
    await flushBackground();
    expect([res.statusCode, res.body]).toEqual([200, STORED]);
    expect(db.rows).toHaveLength(1);
    expect(resend.ctor).not.toHaveBeenCalled();
    expect(alertLines()).toEqual(['payment-alert: skipped (no RESEND_API_KEY) session=cs_live_a1B2c3']);
  });

  it('SUPPORT_ALERT=0: a skipped line, nothing sent', async () => {
    vi.stubEnv('SUPPORT_ALERT', '0');
    const res = await post(sessionEvent());
    await flushBackground();
    expect([res.statusCode, res.body]).toEqual([200, STORED]);
    expect(resend.send).not.toHaveBeenCalled();
    expect(alertLines()).toEqual(['payment-alert: skipped (SUPPORT_ALERT is off) session=cs_live_a1B2c3']);
  });

  it('SUPPORT_ALERT_TO overrides the recipient', async () => {
    vi.stubEnv('SUPPORT_ALERT_TO', 'owner@example.test');
    await post(sessionEvent());
    await flushBackground();
    expect(sends()[0][0].to).toEqual(['owner@example.test']);
  });

  it('a Resend error: a failed line (a warning, not an error), the row stored, the same 200', async () => {
    resend.send.mockResolvedValue({ data: null, error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'Too many requests' }, headers: null });
    const res = await post(sessionEvent());
    await flushBackground();
    expect([res.statusCode, res.body]).toEqual([200, STORED]);
    expect(db.rows).toHaveLength(1);
    expect(console.warn.mock.calls.map((args) => args.join(' '))).toEqual([
      'payment-alert: failed (rate_limit_exceeded 429) session=cs_live_a1B2c3',
    ]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('a throwing send, a throwing Resend constructor, a throwing waitUntil: the same 200 every time', async () => {
    resend.send.mockRejectedValueOnce(new Error('socket hang up'));
    const first = await post(sessionEvent({ sessionId: 'cs_live_one' }));
    await flushBackground();
    resend.ctor.mockImplementationOnce(function () {
      throw new Error('constructor blew up');
    });
    const second = await post(sessionEvent({ sessionId: 'cs_live_two' }));
    await flushBackground();
    waitUntil.mockImplementationOnce(() => {
      throw new Error('no request context');
    });
    const third = await post(sessionEvent({ sessionId: 'cs_live_three' }));
    // waitUntil threw, so nothing captured the task: it runs on in-process and still sends.
    await vi.waitFor(() => expect(resend.send).toHaveBeenCalledTimes(2));
    for (const res of [first, second, third]) expect([res.statusCode, res.body]).toEqual([200, STORED]);
    expect(db.rows).toHaveLength(3);
    await vi.waitFor(() => expect(alertLines()).toHaveLength(3));
    expect(alertLines().sort()).toEqual(
      [
        'payment-alert: failed (threw: provider error) session=cs_live_one',
        'payment-alert: failed (threw: provider error) session=cs_live_two',
        'payment-alert: sent session=cs_live_three amount=1700 usd placement=deep-use-prompt resend_id=re_msg_1',
      ].sort(),
    );
  });

  it('a send that never answers: the handler answers 200 at once, and the alert gives up at 4 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    resend.send.mockImplementation(() => new Promise(() => {}));
    const res = await post(sessionEvent());
    // Answered without advancing the clock: the response never waits for the send.
    expect([res.statusCode, res.body]).toEqual([200, STORED]);
    expect(background.tasks).toHaveLength(1);
    let outcome = null;
    const task = background.tasks[0].then((result) => {
      outcome = result;
    });
    await vi.advanceTimersByTimeAsync(3999);
    expect(outcome).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await task;
    expect(outcome).toEqual({ outcome: 'failed', reason: 'timed out after 4000ms' });
    expect(alertLines()).toEqual(['payment-alert: failed (timed out after 4000ms) session=cs_live_a1B2c3']);
  });

  it('PRIVACY: none of the payer\'s email, billing name, address, phone or card reaches the email or a log line', async () => {
    const event = sessionEvent({
      customer: 'cus_Secret',
      customer_email: 'payer.private@example.com',
      customer_details: {
        email: 'payer.private@example.com',
        name: 'Dana Realname',
        phone: '+15550100777',
        address: { line1: '1 Hidden Lane', city: 'Secretville', postal_code: '60601', country: 'US' },
      },
      payment_method_details: { card: { brand: 'visa', last4: '4979', fingerprint: 'fpSecretPrint', exp_month: 7, exp_year: 2031 } },
      collected_information: { shipping_details: { name: 'Shipping Realname', address: { line1: '9 Covert Road' } } },
    });
    await post(event);
    await flushBackground();
    const [payload] = sends()[0];
    const email = [payload.subject, payload.text, payload.html].join('\n');
    const logged = lines().join('\n');
    const secrets = [
      'payer.private@example.com', 'Dana Realname', '+15550100777', '1 Hidden Lane', 'Secretville', '60601',
      'cus_Secret', '4979', 'fpSecretPrint', 'Shipping Realname', '9 Covert Road', 'checkout.session', 'plink_1Support', event.id,
    ];
    for (const secret of secrets) {
      expect(email, secret).not.toContain(secret);
      expect(logged, secret).not.toContain(secret);
    }
    // The name they asked to show is in the email; no name of any kind is in the logs, nor the recipient.
    expect(email).toContain('Name to show: "Dana R."');
    expect(logged).not.toContain('Dana');
    expect(logged).not.toContain('hello@theblueboard.co');
  });

  it('escapes HTML in the display name in the html part', async () => {
    await post(sessionEvent({ custom_fields: [{ key: 'displayname', type: 'text', text: { value: '<script>x</script> & Co' } }] }));
    await flushBackground();
    const [payload] = sends()[0];
    expect(payload.html).toContain('Name to show: &quot;&lt;script&gt;x&lt;/script&gt; &amp; Co&quot;');
    expect(payload.html).not.toContain('<script>');
    expect(payload.text).toContain('Name to show: "<script>x</script> & Co"');
  });

  it('bounds the send inside this function\'s maxDuration in vercel.json', () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8'));
    expect(config.functions['api/stripe-webhook.ts'].maxDuration * 1000).toBe(FUNCTION_DEADLINE_MS);
  });
});

describe('fields read defensively', () => {
  it('reads the display name from the configured custom field key, default `displayname`', () => {
    expect(DEFAULT_NAME_FIELD_KEY).toBe('displayname');
    const session = sessionEvent().data.object;
    expect(displayNameFromSession(session)).toBe('Dana R.');
    vi.stubEnv('STRIPE_NAME_FIELD_KEY', 'nameonsite');
    expect(displayNameFromSession(session)).toBeNull();
    const renamed = { custom_fields: [{ key: 'nameonsite', type: 'text', text: { value: 'Lee' } }] };
    expect(displayNameFromSession(renamed)).toBe('Lee');
  });

  it('survives odd shapes and caps a long name at 100 characters', () => {
    expect(displayNameFromSession({})).toBeNull();
    expect(displayNameFromSession({ custom_fields: 'nope' })).toBeNull();
    expect(displayNameFromSession({ custom_fields: [{ key: 'displayname', type: 'dropdown', dropdown: { value: 'x' } }] })).toBeNull();
    expect(displayNameFromSession({ custom_fields: [{ key: 'displayname', type: 'text', text: { value: 42 } }] })).toBeNull();
    expect(displayNameFromSession({ custom_fields: [{ key: 'displayname', type: 'text', text: { value: 'é'.repeat(150) } }] })).toHaveLength(100);
  });

  it('stores the client_reference_id supportUrl() sets as the placement, only if it passes the helper\'s rule', () => {
    expect(placementFromSession({ client_reference_id: 'deep-use-prompt' })).toBe('deep-use-prompt');
    const fromLink = new URL(supportUrl('landed-toast')).searchParams.get('client_reference_id');
    expect(placementFromSession({ client_reference_id: fromLink })).toBe('landed-toast');
    for (const bad of ['has spaces', '<b>', 'x'.repeat(41), '', 42, null]) {
      expect(placementFromSession({ client_reference_id: bad })).toBeNull();
    }
    // UTM codes are not on the session; nothing else is read.
    expect(placementFromSession({ metadata: { utm_content: 'about' } })).toBeNull();
    expect(placementFromSession({})).toBeNull();
  });

  it('handleStripeEvent refuses a non-event outright', async () => {
    expect((await handleStripeEvent(null)).status).toBe(400);
    expect((await handleStripeEvent({ id: 'nope', type: 'x' })).status).toBe(400);
  });
});
