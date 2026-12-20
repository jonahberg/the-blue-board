/**
 * The owner's payment alert (Dec 2026): the words (src/lib/payment-alert.js) and the bounded,
 * never-throwing send (api/_payment-alert.ts). The webhook side, including the privacy check on a
 * full Stripe event, is in tests/stripe-webhook.test.js.
 *
 * Resend is mocked; nothing here reaches the network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const resend = vi.hoisted(() => {
  const send = vi.fn();
  const ctor = vi.fn(function () {
    return { emails: { send } };
  });
  return { send, ctor };
});

vi.mock('resend', () => ({ Resend: resend.ctor }));

import {
  buildPaymentAlert,
  formatMoney,
  formatPacificTime,
  minorUnitDigits,
  paymentAlertIdempotencyKey,
  placementLine,
  placementPhrase,
  stripePaymentUrl,
  subjectPlacement,
} from '../src/lib/payment-alert.js';
import { supportLadder, supportSheetCopy } from '../src/lib/cover-a-day.js';
import {
  ALERT_FROM,
  ALERT_SEND_BUDGET_MS,
  DEFAULT_ALERT_TO,
  alertRecipients,
  alertSwitchedOff,
  queuePaymentAlert,
  sendPaymentAlert,
} from '../api/_payment-alert.js';

/** A stored row as api/stripe-webhook.ts builds it: $17 from the landed toast, no name. */
function row(overrides = {}) {
  return {
    event_id: 'evt_1Alert',
    session_id: 'cs_live_a1B2c3',
    payment_intent_id: 'pi_3Cover',
    payment_link_id: 'plink_1Support',
    amount_cents: 1700,
    currency: 'usd',
    paid_at: '2026-12-02T23:37:00.000Z',
    livemode: true,
    placement: 'landed-toast',
    recurring: false,
    display_name: null,
    ...overrides,
  };
}

const logLines = () => [...console.log.mock.calls, ...console.warn.mock.calls, ...console.error.mock.calls].map((args) => args.join(' '));

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test_key');
  vi.stubEnv('SUPPORT_ALERT', '');
  vi.stubEnv('SUPPORT_ALERT_TO', '');
  resend.ctor.mockClear();
  resend.send.mockReset();
  resend.send.mockResolvedValue({ data: { id: 're_msg_1' }, error: null, headers: null });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('money', () => {
  it('formats USD cents as dollars', () => {
    expect(formatMoney(1700, 'usd')).toBe('$17.00');
    expect(formatMoney(5, 'usd')).toBe('$0.05');
    expect(formatMoney(123456789, 'USD')).toBe('$1,234,567.89');
  });

  it('puts the code first for any other currency, with Stripe\'s decimals for it', () => {
    expect(formatMoney(1700, 'eur')).toBe('EUR 17.00');
    expect(formatMoney(1700, 'jpy')).toBe('JPY 1,700');
    expect(formatMoney(12345, 'kwd')).toBe('KWD 12.345');
    // Stripe's special cases: ISK and UGX travel as two-decimal amounts although ISO 4217 gives them none.
    expect(formatMoney(50000, 'isk')).toBe('ISK 500.00');
    expect(formatMoney(50000, 'ugx')).toBe('UGX 500.00');
    expect([minorUnitDigits('usd'), minorUnitDigits('JPY'), minorUnitDigits('bhd')]).toEqual([2, 0, 3]);
  });

  it('uses plain spaces only (Intl can emit non-breaking ones)', () => {
    for (const s of [formatMoney(1700, 'eur'), formatMoney(1700, 'jpy')]) expect(s).not.toMatch(/[  ]/);
  });
});

describe('Pacific time', () => {
  it('formats an instant as "Dec 2, 3:37 PM PT" with a plain space before PM', () => {
    expect(formatPacificTime('2026-12-02T23:37:00Z')).toBe('Dec 2, 3:37 PM PT'); // PST, UTC-8
    expect(formatPacificTime('2026-07-04T22:37:00Z')).toBe('Jul 4, 3:37 PM PT'); // PDT, UTC-7
    expect(formatPacificTime('2026-12-03T08:00:00Z')).toBe('Dec 3, 12:00 AM PT');
    expect(formatPacificTime('2026-12-02T23:37:00Z')).not.toMatch(/[  ]/);
  });

  it('is right on both sides of the spring-forward change (Mar 8 2026)', () => {
    expect(formatPacificTime('2026-03-08T09:59:00Z')).toBe('Mar 8, 1:59 AM PT'); // last PST minute
    expect(formatPacificTime('2026-03-08T10:00:00Z')).toBe('Mar 8, 3:00 AM PT'); // first PDT minute
  });

  it('is right on both sides of the fall-back change (Nov 1 2026)', () => {
    expect(formatPacificTime('2026-11-01T08:30:00Z')).toBe('Nov 1, 1:30 AM PT'); // 1:30 PDT
    expect(formatPacificTime('2026-11-01T09:30:00Z')).toBe('Nov 1, 1:30 AM PT'); // 1:30 PST, an hour later
    expect(formatPacificTime('2026-11-01T10:30:00Z')).toBe('Nov 1, 2:30 AM PT');
  });

  it('answers null for anything that is not a time', () => {
    for (const bad of [null, undefined, '', 'not a date']) expect(formatPacificTime(bad)).toBeNull();
  });
});

describe('where the click came from', () => {
  it('names every placement label the site puts on a donate link', () => {
    const live = [
      'deep-use-prompt', 'landed-toast', 'desktop-header', 'desktop-header-17', 'about', 'about-17', 'about-other',
      'about-wall', 'about-monthly', 'about-membership', 'fleet-top', 'fleet-end-17', 'fleet-index-top', 'hub-end-5',
      'hubs-index-end', 'news-article', 'footer', 'flight-page', 'legal-menu', 'welcome-email',
    ];
    // The labels the ladders actually build, so a new surface without a phrase fails here.
    for (const placement of ['mobile-header', 'mobile-more']) {
      const copy = supportSheetCopy(null, placement, { links: { 5: 'https://buy.stripe.com/t5', 17: 'https://buy.stripe.com/t17' } });
      live.push(...copy.ladder.amounts.map((step) => step.placement), copy.ladder.other.placement);
    }
    for (const placement of ['fleet-end', 'hub-end', 'about']) {
      const ladder = supportLadder(placement, { links: { 10: 'https://buy.stripe.com/t10' } });
      live.push(...ladder.amounts.map((step) => step.placement), ladder.other.placement);
    }
    for (const label of live) expect(placementPhrase(label), label).toEqual(expect.any(String));
  });

  it('reads the known ones in words', () => {
    expect(placementLine('deep-use-prompt')).toBe('deep-use-prompt (the support strip)');
    expect(placementLine('landed-toast')).toBe('landed-toast (the "Glad you landed" toast)');
    expect(placementLine('mobile-header-17')).toBe('mobile-header-17 (the phone amounts sheet, opened from the header)');
    expect(placementLine('mobile-more-other')).toBe('mobile-more-other (the phone amounts sheet, opened from More)');
    expect(placementLine('desktop-header-100')).toBe('desktop-header-100 (the desktop header panel)');
    expect(placementLine('about-other')).toBe('about-other (the About section)');
    expect(placementLine('fleet-end-17')).toBe('fleet-end-17 (a fleet page)');
    expect(placementLine('hubs-index-top')).toBe('hubs-index-top (the hubs index page)');
    expect(placementLine('hub-top')).toBe('hub-top (a hub page)');
  });

  it('shows an unknown label as it is, matches whole words only, and says when there is none', () => {
    expect(placementLine('mystery-spot')).toBe('mystery-spot');
    expect(placementPhrase('aboutface')).toBeNull();
    expect(placementPhrase('footers')).toBeNull();
    expect(placementLine(null)).toBe('not recorded (the link carried no placement label)');
    expect(subjectPlacement('landed-toast')).toBe('landed toast');
    expect(subjectPlacement(null)).toBe('no placement');
  });
});

describe('the email', () => {
  it('a $17 one-time payment from the landed toast with no name', () => {
    const { subject, text, html } = buildPaymentAlert(row());
    expect(subject).toBe('The Blue Board: $17.00 received (landed toast)');
    expect(text).toBe(
      [
        '$17.00 USD received through Stripe.',
        '',
        'Where: landed-toast (the "Glad you landed" toast)',
        'Monthly: no (one-time)',
        'Name to show: left blank',
        'Paid: Dec 2, 3:37 PM PT',
        '',
        'Open it in Stripe: https://dashboard.stripe.com/payments/pi_3Cover',
      ].join('\n'),
    );
    expect(html).toContain('<strong>$17.00 USD</strong> received through Stripe.');
    expect(html).toContain('Where: landed-toast (the &quot;Glad you landed&quot; toast)');
    expect(html).toContain('<a href="https://dashboard.stripe.com/payments/pi_3Cover">Open it in Stripe</a>');
    expect(html).not.toMatch(/unsubscribe/i);
  });

  it('says monthly, shows the name asked for, and a non-USD amount with its code', () => {
    const { subject, text } = buildPaymentAlert(row({ recurring: true, display_name: 'Dana R.', currency: 'eur', placement: 'about-17' }));
    expect(subject).toBe('The Blue Board: EUR 17.00 received (about 17)');
    expect(text).toContain('EUR 17.00 received through Stripe.');
    expect(text).toContain('Monthly: yes');
    expect(text).toContain('Name to show: "Dana R."');
    expect(text).toContain('Where: about-17 (the About section)');
  });

  it('escapes the display name (typed by a stranger) in the html part', () => {
    const name = '<img src=x onerror=alert(1)> & "Co"';
    const { text, html, subject } = buildPaymentAlert(row({ display_name: name }));
    expect(html).toContain('Name to show: &quot;&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Co&quot;&quot;');
    expect(html).not.toContain('<img');
    expect(text).toContain(`Name to show: "${name}"`);
    expect(subject).not.toContain('img');
  });

  it('omits the dashboard link without a payment intent, and names the session instead', () => {
    const { text, html } = buildPaymentAlert(row({ payment_intent_id: null, recurring: true }));
    expect(text).not.toContain('dashboard.stripe.com');
    expect(html).not.toContain('<a ');
    expect(text).toContain('Find it in Stripe by its checkout session: cs_live_a1B2c3');
    expect(stripePaymentUrl('pi_x"><script>', true)).toBeNull();
  });

  it('marks a test-mode payment (a preview deployment keeps them) and links to Stripe\'s test view', () => {
    const { subject, text } = buildPaymentAlert(row({ livemode: false }));
    expect(subject).toBe('[TEST] The Blue Board: $17.00 received (landed toast)');
    expect(text.split('\n')[0]).toBe('TEST MODE: a Stripe test payment, no real money moved.');
    expect(text).toContain('https://dashboard.stripe.com/test/payments/pi_3Cover');
  });

  it('is a pure function of the row (Resend\'s idempotency needs the same payload on a redelivery)', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T23:40:00Z'));
    const first = buildPaymentAlert(row());
    vi.setSystemTime(new Date('2026-12-05T08:00:00Z'));
    expect(buildPaymentAlert(row())).toEqual(first);
    expect(buildPaymentAlert(row({ event_id: 'evt_other' }))).toEqual(first);
    expect(paymentAlertIdempotencyKey('cs_live_a1B2c3')).toBe('supporter-payment/cs_live_a1B2c3');
  });
});

describe('sendPaymentAlert', () => {
  it('sends once through Resend, to the public contact address, with the session\'s idempotency key', async () => {
    const result = await sendPaymentAlert(row());
    expect(result).toEqual({ outcome: 'sent', id: 're_msg_1' });
    expect(resend.ctor).toHaveBeenCalledWith('re_test_key');
    expect(resend.send).toHaveBeenCalledTimes(1);
    const [payload, options] = resend.send.mock.calls[0];
    expect(payload).toEqual({ from: ALERT_FROM, to: [DEFAULT_ALERT_TO], ...buildPaymentAlert(row()) });
    expect(ALERT_FROM).toBe('The Blue Board payments <payments@theblueboard.co>');
    expect(DEFAULT_ALERT_TO).toBe('hello@theblueboard.co');
    expect(options.idempotencyKey).toBe('supporter-payment/cs_live_a1B2c3');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(logLines()).toEqual(['payment-alert: sent session=cs_live_a1B2c3 amount=1700 usd placement=landed-toast resend_id=re_msg_1']);
  });

  it('SUPPORT_ALERT_TO overrides the recipient (one address or a comma-separated list)', async () => {
    vi.stubEnv('SUPPORT_ALERT_TO', ' owner@example.test ');
    await sendPaymentAlert(row());
    expect(resend.send.mock.calls[0][0].to).toEqual(['owner@example.test']);
    vi.stubEnv('SUPPORT_ALERT_TO', 'a@example.test, b@example.test,');
    expect(alertRecipients()).toEqual(['a@example.test', 'b@example.test']);
    vi.stubEnv('SUPPORT_ALERT_TO', ' , ');
    expect(alertRecipients()).toEqual([DEFAULT_ALERT_TO]);
  });

  it('skips quietly without RESEND_API_KEY, and when SUPPORT_ALERT is 0 or off', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    expect(await sendPaymentAlert(row())).toEqual({ outcome: 'skipped', reason: 'no RESEND_API_KEY' });
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    vi.stubEnv('SUPPORT_ALERT', '0');
    expect(await sendPaymentAlert(row())).toEqual({ outcome: 'skipped', reason: 'SUPPORT_ALERT is off' });
    vi.stubEnv('SUPPORT_ALERT', 'OFF');
    expect(alertSwitchedOff()).toBe(true);
    vi.stubEnv('SUPPORT_ALERT', '1');
    expect(alertSwitchedOff()).toBe(false);
    expect(resend.ctor).not.toHaveBeenCalled();
    expect(resend.send).not.toHaveBeenCalled();
    expect(logLines()).toEqual([
      'payment-alert: skipped (no RESEND_API_KEY) session=cs_live_a1B2c3',
      'payment-alert: skipped (SUPPORT_ALERT is off) session=cs_live_a1B2c3',
    ]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('logs a Resend error as failed (warn, not error), with its name and status, withholding the message', async () => {
    resend.send.mockResolvedValue({ data: null, error: { name: 'validation_error', statusCode: 422, message: 'Invalid `from` address: flyer@example.com.\nTry again' }, headers: null });
    expect(await sendPaymentAlert(row())).toMatchObject({ outcome: 'failed' });
    expect(console.warn.mock.calls.map((a) => a.join(' '))).toEqual([
      'payment-alert: failed (validation_error 422) session=cs_live_a1B2c3',
    ]);
    expect(console.error).not.toHaveBeenCalled();
    expect(console.log).not.toHaveBeenCalled();
  });

  it('logs Resend\'s answers to a reused idempotency key as skipped, in Resend\'s words', async () => {
    for (const name of ['concurrent_idempotent_requests', 'invalid_idempotent_request']) {
      resend.send.mockResolvedValueOnce({ data: null, error: { name, statusCode: 409, message: 'x' }, headers: null });
      expect(await sendPaymentAlert(row())).toEqual({ outcome: 'skipped', reason: `duplicate idempotency key: ${name}` });
    }
    expect(logLines()).toEqual([
      'payment-alert: skipped (duplicate idempotency key: concurrent_idempotent_requests) session=cs_live_a1B2c3',
      'payment-alert: skipped (duplicate idempotency key: invalid_idempotent_request) session=cs_live_a1B2c3',
    ]);
  });

  it('never rejects: a rejected send, a throwing constructor', async () => {
    resend.send.mockRejectedValue(new Error('socket hang up'));
    expect(await sendPaymentAlert(row())).toEqual({ outcome: 'failed', reason: 'threw: provider error' });
    resend.ctor.mockImplementationOnce(function () {
      throw new Error('bad key format');
    });
    expect(await sendPaymentAlert(row())).toEqual({ outcome: 'failed', reason: 'threw: provider error' });
    expect(console.warn).toHaveBeenCalledTimes(2);
  });

  it('gives up on a send that never answers after 4 s, aborts it, and logs exactly once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let signal;
    let settle;
    resend.send.mockImplementation((_payload, options) => {
      signal = options.signal;
      return new Promise((resolve) => {
        settle = resolve;
      });
    });
    let result = null;
    const task = sendPaymentAlert(row()).then((r) => {
      result = r;
    });
    await vi.advanceTimersByTimeAsync(ALERT_SEND_BUDGET_MS - 1);
    expect(result).toBeNull();
    expect(resend.send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await task;
    expect(result).toEqual({ outcome: 'failed', reason: 'timed out after 4000ms' });
    expect(signal.aborted).toBe(true);
    // A send that answers after the bound changes nothing and logs nothing more.
    settle({ data: { id: 're_late' }, error: null, headers: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(logLines()).toEqual(['payment-alert: failed (timed out after 4000ms) session=cs_live_a1B2c3']);
  });

  it('ends before the function deadline, and does not start with no time left', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    resend.send.mockImplementation(() => new Promise(() => {}));
    const task = sendPaymentAlert(row(), { deadlineMs: Date.now() + 2000 });
    await vi.advanceTimersByTimeAsync(1500); // 2000 less the 500 ms safety margin
    expect(await task).toEqual({ outcome: 'failed', reason: 'timed out after 1500ms' });
    resend.send.mockClear();
    expect(await sendPaymentAlert(row(), { deadlineMs: Date.now() + 400 })).toEqual({
      outcome: 'failed',
      reason: 'no time left before the function deadline',
    });
    expect(resend.send).not.toHaveBeenCalled();
  });

  it('queuePaymentAlert returns the running task and never throws', async () => {
    const task = queuePaymentAlert(row());
    expect(await task).toEqual({ outcome: 'sent', id: 're_msg_1' });
  });
});
