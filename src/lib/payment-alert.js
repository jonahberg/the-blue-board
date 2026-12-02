/**
 * The words of the owner's payment alert (api/_payment-alert.ts): one short, private email per
 * paid Payment Link checkout that api/stripe-webhook.ts accepts for storage.
 *
 * PRIVACY. Every function here takes the stored `supporter_payments` row (`SupporterRow` in
 * api/stripe-webhook.ts: ids, amount, currency, paid time, live/test, placement, recurring, the
 * display name), never the Stripe event or session. So the alert can carry nothing the table
 * cannot: no email address, billing name, address, card or customer. The owner opens the payment
 * in the Stripe dashboard to see who it was.
 *
 * IDEMPOTENCY. The email is a pure function of the row (no clock, no event id), so a redelivered
 * event builds byte-identical content, which Resend needs to treat a repeated idempotency key as
 * the same send rather than refuse it as a different payload.
 *
 * DOM-free; api/_payment-alert.ts imports it.
 */

import { escapeHtml, sanitizeHeaderValue } from './escape.js';

export const ALERT_TIME_ZONE = 'America/Los_Angeles';

/**
 * Stripe's zero-decimal and three-decimal currencies (docs.stripe.com/currencies). Every other
 * currency's amounts are in hundredths. This is Stripe's list on purpose, not ISO 4217 minor units:
 * Stripe's "special cases" send ISK and UGX as two-decimal amounts (always ending 00) although ISO
 * gives them none, and HUF and TWD as two-decimal too.
 */
const ZERO_DECIMAL = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
const THREE_DECIMAL = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND']);

/** Digits after the point in a Stripe amount of this currency. */
export function minorUnitDigits(currency) {
  const code = String(currency ?? '').toUpperCase();
  if (ZERO_DECIMAL.has(code)) return 0;
  if (THREE_DECIMAL.has(code)) return 3;
  return 2;
}

/**
 * A Stripe amount (smallest unit) as money: `$17.00` for USD, the code first for anything else
 * (`EUR 17.00`, `JPY 1,700`). Plain ASCII spaces, never Intl's non-breaking ones.
 * @param {number} amountMinor
 * @param {string} currency three-letter code, any case
 */
export function formatMoney(amountMinor, currency) {
  const code = String(currency ?? '').toUpperCase();
  const digits = minorUnitDigits(code);
  const value = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
    Number(amountMinor) / 10 ** digits,
  );
  return code === 'USD' ? `$${value}` : `${code} ${value}`;
}

const PACIFIC = new Intl.DateTimeFormat('en-US', {
  timeZone: ALERT_TIME_ZONE,
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

/**
 * An instant in Pacific Time, `Dec 2, 3:37 PM PT`, or null when it is not a time. Assembled from
 * the parts, so the space before AM/PM is a plain one (recent ICU puts U+202F there).
 * @param {string|number|Date|null|undefined} instant
 */
export function formatPacificTime(instant) {
  if (instant === null || instant === undefined || instant === '') return null;
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return null;
  /** @type {Record<string, string>} */
  const parts = {};
  for (const part of PACIFIC.formatToParts(date)) parts[part.type] = part.value;
  return `${parts.month} ${parts.day}, ${parts.hour}:${parts.minute} ${parts.dayPeriod} PT`;
}

/**
 * The placement labels the site puts on its donate links (`data-support`, src/lib/support-link.js
 * and src/lib/cover-a-day.js), as a phrase. A rule matches the label itself or the label followed
 * by `-…` (an amount or `-other`), first match wins, so the longer prefix comes first.
 */
const PLACEMENT_PHRASES = [
  ['deep-use-prompt', 'the support strip'],
  ['landed-toast', 'the "Glad you landed" toast'],
  ['mobile-header', 'the phone amounts sheet, opened from the header'],
  ['mobile-more', 'the phone amounts sheet, opened from More'],
  ['desktop-header', 'the desktop header panel'],
  ['about', 'the About section'],
  ['fleet-index', 'the fleet index page'],
  ['fleet', 'a fleet page'],
  ['hubs-index', 'the hubs index page'],
  ['hub', 'a hub page'],
  ['news-article', 'a news article'],
  ['footer', 'the site footer'],
  ['flight-page', 'a flight page'],
  ['legal-menu', 'the legal menu'],
  ['welcome-email', 'the welcome email'],
];

/** The readable phrase for a known placement label, or null for an unknown or missing one. */
export function placementPhrase(label) {
  if (typeof label !== 'string' || !label) return null;
  for (const [prefix, phrase] of PLACEMENT_PHRASES) {
    if (label === prefix || label.startsWith(`${prefix}-`)) return phrase;
  }
  return null;
}

/** `landed-toast (the "Glad you landed" toast)`; an unknown label as it is; a missing one says so. */
export function placementLine(label) {
  if (typeof label !== 'string' || !label) return 'not recorded (the link carried no placement label)';
  const phrase = placementPhrase(label);
  return phrase ? `${label} (${phrase})` : label;
}

/** The label for a subject line: `landed toast`, or `no placement`. */
export function subjectPlacement(label) {
  if (typeof label !== 'string' || !label) return 'no placement';
  return label.replace(/[-_]+/g, ' ').trim() || 'no placement';
}

/**
 * The payment in the Stripe dashboard (the test-mode view for a test payment), or null without a
 * payment intent id (a subscription's first checkout has none).
 * @param {string|null|undefined} paymentIntentId
 * @param {boolean} livemode
 */
export function stripePaymentUrl(paymentIntentId, livemode = true) {
  if (typeof paymentIntentId !== 'string' || !/^pi_[A-Za-z0-9_]+$/.test(paymentIntentId)) return null;
  return `https://dashboard.stripe.com/${livemode ? '' : 'test/'}payments/${paymentIntentId}`;
}

/** The Resend idempotency key for a session: one alert per checkout. */
export function paymentAlertIdempotencyKey(sessionId) {
  return `supporter-payment/${sessionId}`;
}

/**
 * The alert for one stored row: `{ subject, text, html }`. Reads only the row's allowlisted fields.
 * @param {{session_id: string, payment_intent_id: string|null, amount_cents: number, currency: string,
 *   paid_at: string, livemode: boolean, placement: string|null, recurring: boolean, display_name: string|null}} row
 */
export function buildPaymentAlert(row) {
  const money = formatMoney(row.amount_cents, row.currency);
  const amount = String(row.currency).toUpperCase() === 'USD' ? `${money} USD` : money;
  const test = row.livemode !== true;
  const link = stripePaymentUrl(row.payment_intent_id, !test);

  const subject = sanitizeHeaderValue(
    `${test ? '[TEST] ' : ''}The Blue Board: ${money} received (${subjectPlacement(row.placement)})`,
  );

  const facts = [
    ['Where', placementLine(row.placement)],
    ['Monthly', row.recurring ? 'yes' : 'no (one-time)'],
    ['Name to show', row.display_name ? `"${row.display_name}"` : 'left blank'],
    ['Paid', formatPacificTime(row.paid_at) ?? 'time not recorded'],
  ];
  const testNote = test ? 'TEST MODE: a Stripe test payment, no real money moved.' : null;
  const lead = `${amount} received through Stripe.`;
  const findIt = `No payment id on this one. Find it in Stripe by its checkout session: ${row.session_id}`;

  const text = [
    ...(testNote ? [testNote, ''] : []),
    lead,
    '',
    ...facts.map(([label, value]) => `${label}: ${value}`),
    '',
    link ? `Open it in Stripe: ${link}` : findIt,
  ].join('\n');

  const p = 'margin:0 0 14px';
  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#111111;margin:0;padding:20px;">
${testNote ? `<p style="${p};font-weight:600;">${escapeHtml(testNote)}</p>\n` : ''}<p style="${p}"><strong>${escapeHtml(amount)}</strong> received through Stripe.</p>
<p style="${p}">${facts.map(([label, value]) => `${escapeHtml(label)}: ${escapeHtml(value)}`).join('<br>\n')}</p>
<p style="margin:0">${link ? `<a href="${escapeHtml(link)}">Open it in Stripe</a>` : escapeHtml(findIt)}</p>
</body>
</html>`;

  return { subject, text, html };
}
