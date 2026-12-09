import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ALERT_CONFIRM_BUTTON,
  ALERT_CONFIRM_DEFER_WINDOW_MS,
  ALERT_CONFIRM_HEADING,
  ALERT_CONFIRM_IGNORE,
  ALERT_CONFIRM_LINK_NOTE,
  ALERT_CONFIRM_LINK_TTL_MS,
  ALERT_CONFIRM_PREHEADER,
  ALERT_CONFIRM_RESEND_AFTER_MS,
  ALERT_CONFIRM_SUBJECT,
  ALERT_CONFIRM_WHAT,
  ALERT_CONFIRMED_PAGE_TEXT,
  ALERT_CONFIRMED_PAGE_TITLE,
  ALERT_CONFIRMED_PATH,
  ALERT_CONFIRM_PAGE_NOSCRIPT,
  ALERT_CONFIRM_PAGE_PATH,
  ALERT_CONFIRM_PAGE_RETRY,
  ALERT_CONFIRM_PAGE_TEXT,
  ALERT_CONFIRM_PAGE_TITLE,
  ALERT_EXPIRED_PAGE_FALLBACK,
  ALERT_EXPIRED_PAGE_TEXT,
  ALERT_EXPIRED_PAGE_TITLE,
  ALERT_EXPIRED_PATH,
  ALERT_SIGNUP_CONTACT,
  ALERT_SIGNUP_DESCRIPTION,
  ALERT_SIGNUP_DISMISS_LABEL,
  ALERT_SIGNUP_DONE,
  ALERT_SIGNUP_DONE_DETAIL,
  ALERT_SIGNUP_DONE_NOTHING,
  ALERT_SIGNUP_FINE_PRINT,
  ALERT_SIGNUP_LINK,
  ALERT_SIGNUP_STRIP_BUTTON,
  ALERT_SIGNUP_STRIP_DETAIL,
  ALERT_SIGNUP_SUBMIT,
  ALERT_SIGNUP_TITLE,
  alertConfirmedColumns,
  alertListFailureReason,
  alertRequestColumns,
  alertsRequested,
  confirmLinkLive,
  confirmPageCleanUrl,
  confirmResponseAction,
  confirmUrl,
  confirmationDue,
  contactPathEmail,
  isConfirmTokenShape,
  isContactNotFound,
  isMissingAlertColumns,
  readConfirmToken,
} from '../src/lib/alert-signup.js';

/** Every string a visitor sees on the ask itself (the dialog, the strip, the card). */
const ASK_STRINGS = [
  ALERT_SIGNUP_TITLE,
  ALERT_SIGNUP_DESCRIPTION,
  ALERT_SIGNUP_FINE_PRINT,
  ALERT_SIGNUP_SUBMIT,
  ALERT_SIGNUP_STRIP_BUTTON,
  ALERT_SIGNUP_STRIP_DETAIL,
  ALERT_SIGNUP_DISMISS_LABEL,
  ALERT_SIGNUP_DONE,
  ALERT_SIGNUP_DONE_DETAIL,
  ALERT_SIGNUP_DONE_NOTHING,
  ALERT_SIGNUP_LINK,
];
/** The confirmation email and the two pages its link lands on. */
const CONFIRM_STRINGS = [
  ALERT_CONFIRM_SUBJECT,
  ALERT_CONFIRM_PREHEADER,
  ALERT_CONFIRM_HEADING,
  ALERT_CONFIRM_WHAT,
  ALERT_CONFIRM_BUTTON,
  ALERT_CONFIRM_IGNORE,
  ALERT_CONFIRMED_PAGE_TITLE,
  ALERT_CONFIRMED_PAGE_TEXT,
  ALERT_EXPIRED_PAGE_TITLE,
  ALERT_EXPIRED_PAGE_TEXT,
  ALERT_EXPIRED_PAGE_FALLBACK,
  ALERT_CONFIRM_PAGE_TITLE,
  ALERT_CONFIRM_PAGE_TEXT,
  ALERT_CONFIRM_PAGE_RETRY,
  ALERT_CONFIRM_PAGE_NOSCRIPT,
];
// No number or frequency of EMAILS. ("at once" in "several hubs down at once" is about the hubs;
// "14 days" in the link note and the expired page is the link's life, not a frequency.)
const FREQUENCY = /\b(one email|two|three|a few|couple|once (a|per|every)|twice|times a|per (day|week|month|year)|a (day|week|month|year)|weekly|monthly|daily|at most|up to)\b/i;

describe('the email ask makes one promise (Dec 2026)', () => {
  it('the title is exactly the approved promise', () => {
    expect(ALERT_SIGNUP_TITLE).toBe('Email me when United has a major disruption');
  });

  it('says what counts as major, in plain words', () => {
    expect(ALERT_SIGNUP_DESCRIPTION).toBe(
      'An email when something big is happening across United, like a nationwide ground stop or several hubs down at once.',
    );
    expect(ALERT_SIGNUP_STRIP_DETAIL).toContain('nationwide ground stop');
    expect(ALERT_SIGNUP_STRIP_DETAIL).toContain('several hubs down at once');
  });

  it('says a confirmation comes first, what does NOT happen, and how to leave', () => {
    expect(ALERT_SIGNUP_FINE_PRINT).toBe('You’ll get a link to confirm first. Nothing on ordinary days. Unsubscribe anytime.');
    expect(ALERT_SIGNUP_STRIP_DETAIL).toContain('Nothing on ordinary days.');
  });

  it('the controls', () => {
    expect(ALERT_SIGNUP_SUBMIT).toBe('Sign me up');
    expect(ALERT_SIGNUP_STRIP_BUTTON).toBe('Sign up');
    expect(ALERT_SIGNUP_DISMISS_LABEL).toBe('Dismiss the disruption email sign-up');
    expect(ALERT_SIGNUP_LINK).toBe('Sign me up');
  });

  it('after the form: check your email and click to confirm, and what to do when nothing comes', () => {
    expect(ALERT_SIGNUP_DONE).toBe('Check your email');
    expect(ALERT_SIGNUP_DONE_DETAIL).toBe('Click the link in it to confirm. You won’t be added until you do.');
    expect(ALERT_SIGNUP_CONTACT).toBe('hello@theblueboard.co');
    expect(ALERT_SIGNUP_DONE_NOTHING).toBe('Nothing after an hour? Look in spam, or write to hello@theblueboard.co.');
    // It never says they are on the list: the form alone adds no one.
    expect(`${ALERT_SIGNUP_DONE} ${ALERT_SIGNUP_DONE_DETAIL}`).not.toMatch(/on the list|signed up|you.re in/i);
  });

  it('the old promise is gone from every string', () => {
    for (const text of [...ASK_STRINGS, ...CONFIRM_STRINGS]) {
      expect(text).not.toMatch(/launch|new-feature|feature announcement|stay in the loop|get updates|waitlist|no spam/i);
    }
  });

  it('promises no number or frequency of emails', () => {
    for (const text of ASK_STRINGS) {
      expect(text).not.toMatch(/\d/);
      expect(text).not.toMatch(FREQUENCY);
    }
    for (const text of CONFIRM_STRINGS) expect(text).not.toMatch(FREQUENCY);
  });
});

describe('the confirmation email and its pages', () => {
  it('the words', () => {
    expect(ALERT_CONFIRM_SUBJECT).toBe('Confirm: email me when United has a major disruption');
    expect(ALERT_CONFIRM_PREHEADER).toBe('One click to confirm. If you did not ask for this, do nothing.');
    expect(ALERT_CONFIRM_HEADING).toBe('Confirm your disruption emails');
    expect(ALERT_CONFIRM_WHAT).toBe(
      'Click below and I’ll email you when United has a major disruption, like a nationwide ground stop or several hubs down at once; these are rare, and there is nothing on ordinary days.',
    );
    expect(ALERT_CONFIRM_BUTTON).toBe('Yes, email me');
    expect(ALERT_CONFIRM_IGNORE).toBe(
      'If you did not ask for this, do nothing. You will not be added and will not hear from us again.',
    );
    expect(ALERT_CONFIRM_LINK_NOTE).toBe('The link works for 14 days.');
  });

  it('the pages', () => {
    expect(ALERT_CONFIRMED_PATH).toBe('/alerts/confirmed');
    expect(ALERT_EXPIRED_PATH).toBe('/alerts/expired');
    expect(ALERT_CONFIRMED_PAGE_TITLE).toBe('You’re confirmed');
    expect(ALERT_CONFIRMED_PAGE_TEXT).toBe(
      'I’ll email you when United has a major disruption, like a nationwide ground stop or several hubs down at once. Nothing on ordinary days, and every email has a link to unsubscribe.',
    );
    expect(ALERT_EXPIRED_PAGE_TITLE).toBe('That link has expired');
    expect(ALERT_EXPIRED_PAGE_TEXT).toBe(
      'Confirmation links work for 14 days, and a newer sign-up replaces an older link. Sign up again and I’ll send a fresh one.',
    );
    expect(ALERT_EXPIRED_PAGE_FALLBACK).toBe(
      'Already signed up in this browser? The sign-up won’t open here again, so write to hello@theblueboard.co from the address you used and I’ll add you.',
    );
  });

  it('the email links to the confirm PAGE (a press there confirms; opening the link does not)', () => {
    const token = 'A'.repeat(43);
    expect(ALERT_CONFIRM_PAGE_PATH).toBe('/alerts/confirm');
    expect(confirmUrl(token)).toBe(`https://theblueboard.co/alerts/confirm?t=${token}`);
  });

  it('the confirm page: one line on what, one button, a retry line, a no-script line', () => {
    expect(ALERT_CONFIRM_PAGE_TITLE).toBe('Confirm your disruption emails');
    expect(ALERT_CONFIRM_PAGE_TEXT).toBe(
      'Press the button to get an email when United has a major disruption, like a nationwide ground stop or several hubs down at once.',
    );
    expect(ALERT_CONFIRM_BUTTON).toBe('Yes, email me');
    expect(ALERT_CONFIRM_PAGE_RETRY).toBe('That didn’t go through. Please try again.');
    expect(ALERT_CONFIRM_PAGE_NOSCRIPT).toBe('Confirming needs JavaScript; or write to hello@theblueboard.co.');
  });
});

describe('alertsRequested: only a strict boolean true asks', () => {
  it('true is a yes', () => {
    expect(alertsRequested(true)).toBe(true);
  });

  it('everything else is not', () => {
    for (const value of [false, undefined, null, 'true', 1, 0, 'yes', {}, [], [true]]) {
      expect(alertsRequested(value), String(value)).toBe(false);
    }
  });
});

describe('the consent columns', () => {
  const now = new Date('2026-12-05T18:00:00.000Z');

  it('a form request is only a request, never consent', () => {
    expect(alertRequestColumns(now)).toEqual({ disruption_alerts_requested_at: '2026-12-05T18:00:00.000Z' });
  });

  it('the confirmation link writes consent and when', () => {
    expect(alertConfirmedColumns(now)).toEqual({ disruption_alerts: true, disruption_alerts_at: '2026-12-05T18:00:00.000Z' });
  });
});

describe('confirmationDue', () => {
  const now = Date.parse('2026-12-05T18:00:00.000Z');
  const hoursAgo = (h) => new Date(now - h * 3600_000).toISOString();

  it('already confirmed: nothing more', () => {
    expect(confirmationDue({ disruption_alerts: true, disruption_alerts_confirm_sent_at: null }, now)).toBe('confirmed');
    expect(confirmationDue({ disruption_alerts: true, disruption_alerts_confirm_sent_at: hoursAgo(100) }, now)).toBe('confirmed');
  });

  it('one confirmation per address per 24 hours', () => {
    expect(ALERT_CONFIRM_RESEND_AFTER_MS).toBe(24 * 3600_000);
    expect(confirmationDue({ disruption_alerts: false, disruption_alerts_confirm_sent_at: hoursAgo(0) }, now)).toBe('recently-sent');
    expect(confirmationDue({ disruption_alerts: false, disruption_alerts_confirm_sent_at: hoursAgo(23.9) }, now)).toBe('recently-sent');
    expect(confirmationDue({ disruption_alerts: false, disruption_alerts_confirm_sent_at: hoursAgo(24) }, now)).toBe('due');
  });

  it('never sent, or no row state: due', () => {
    expect(confirmationDue({ disruption_alerts: false, disruption_alerts_confirm_sent_at: null }, now)).toBe('due');
    expect(confirmationDue(null, now)).toBe('due');
  });
});

describe('confirmLinkLive: 14 days', () => {
  const now = Date.parse('2026-12-05T18:00:00.000Z');
  const daysAgo = (d) => new Date(now - d * 86_400_000).toISOString();

  it('live within 14 days of sending, dead after or without a send', () => {
    expect(ALERT_CONFIRM_LINK_TTL_MS).toBe(14 * 86_400_000);
    expect(ALERT_CONFIRM_DEFER_WINDOW_MS).toBe(7 * 86_400_000);
    expect(confirmLinkLive(daysAgo(0), now)).toBe(true);
    expect(confirmLinkLive(daysAgo(13.99), now)).toBe(true);
    expect(confirmLinkLive(daysAgo(14), now)).toBe(false);
    expect(confirmLinkLive(null, now)).toBe(false);
    expect(confirmLinkLive('not a date', now)).toBe(false);
    expect(confirmLinkLive(new Date(now + 60_000).toISOString(), now)).toBe(false);
  });
});

describe('isConfirmTokenShape', () => {
  it('32 bytes as base64url, nothing else', () => {
    expect(isConfirmTokenShape('a'.repeat(43))).toBe(true);
    expect(isConfirmTokenShape('Ab0_-'.repeat(8) + 'xyz')).toBe(true);
    for (const bad of ['', 'a'.repeat(42), 'a'.repeat(44), 'a'.repeat(42) + '=', 'a'.repeat(42) + '/', undefined, null, 43, ['a'.repeat(43)]]) {
      expect(isConfirmTokenShape(bad), String(bad)).toBe(false);
    }
  });
});

describe('isMissingAlertColumns: the table before sql/027', () => {
  it("matches PostgREST's schema-cache miss for either column", () => {
    expect(
      isMissingAlertColumns({
        code: 'PGRST204',
        message: "Could not find the 'disruption_alerts' column of 'waitlist' in the schema cache",
      }),
    ).toBe(true);
    expect(
      isMissingAlertColumns({
        code: 'PGRST204',
        message: "Could not find the 'disruption_alerts_at' column of 'waitlist' in the schema cache",
      }),
    ).toBe(true);
  });

  it("matches Postgres's own undefined_column", () => {
    expect(
      isMissingAlertColumns({ code: '42703', message: 'column "disruption_alerts" of relation "waitlist" does not exist' }),
    ).toBe(true);
    expect(isMissingAlertColumns({ code: '42703', message: 'column waitlist.disruption_alerts does not exist' })).toBe(true);
    expect(
      isMissingAlertColumns({
        code: 'PGRST204',
        message: "Could not find the 'disruption_alerts_requested_at' column of 'waitlist' in the schema cache",
      }),
    ).toBe(true);
  });

  it('does not match another missing column, another error, or no error', () => {
    expect(isMissingAlertColumns({ code: 'PGRST204', message: "Could not find the 'feature_request' column" })).toBe(false);
    expect(isMissingAlertColumns({ code: '23514', message: 'violates check constraint "waitlist_source_enum"' })).toBe(false);
    expect(isMissingAlertColumns({ code: '57014', message: 'disruption_alerts statement timeout' })).toBe(false);
    expect(isMissingAlertColumns(null)).toBe(false);
    expect(isMissingAlertColumns(undefined)).toBe(false);
  });
});

describe('the Resend list sync: reasons for the log', () => {
  it('a sending-only key is named as such, with what to do about it', () => {
    const error = { name: 'restricted_api_key', statusCode: 401, message: 'This API key is restricted to only send emails' };
    expect(alertListFailureReason(error)).toBe(
      'restricted_api_key 401: this key can only send emails; adding contacts needs a full-access Resend key',
    );
  });

  it('never carries the error message, which can echo the address', () => {
    const reason = alertListFailureReason({
      name: 'validation_error',
      statusCode: 422,
      message: 'Contact flyer@example.com already exists',
    });
    expect(reason).toBe('validation_error 422');
    expect(reason).not.toContain('flyer@example.com');
  });

  it('copes with a malformed error', () => {
    expect(alertListFailureReason(undefined)).toBe('unknown no status');
    expect(alertListFailureReason({ name: 'bad\nname with spaces and more', statusCode: null })).toBe('bad_name_with_spaces_and_more no status');
  });
});

describe('isContactNotFound: may the sync create a contact?', () => {
  it('only when Resend says it holds no contact for the address', () => {
    expect(isContactNotFound({ name: 'not_found', statusCode: 404, message: 'Contact not found' })).toBe(true);
    expect(isContactNotFound({ name: 'application_error', statusCode: 404, message: '' })).toBe(true);
    expect(isContactNotFound({ name: 'validation_error', statusCode: 422, message: 'Contact flyer@example.com does not exist' })).toBe(true);
  });

  it('any other refusal is not a licence to create', () => {
    expect(isContactNotFound({ name: 'validation_error', statusCode: 422, message: 'Segment not found' })).toBe(false);
    // A wrong segment id: the contact may well exist, so create must not run.
    expect(isContactNotFound({ name: 'not_found', statusCode: 404, message: 'Segment not found' })).toBe(false);
    expect(isContactNotFound({ name: 'restricted_api_key', statusCode: 401, message: '' })).toBe(false);
    expect(isContactNotFound({ name: 'application_error', statusCode: 500, message: 'Internal server error' })).toBe(false);
    expect(isContactNotFound(null)).toBe(false);
  });
});

describe('sql/027_waitlist_disruption_alerts.sql', () => {
  const sql = readFileSync(resolve(__dirname, '..', 'sql', '027_waitlist_disruption_alerts.sql'), 'utf8');
  const statements = sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');

  it('adds the six columns and the token index idempotently, default false, no backfill', () => {
    expect(statements).toMatch(/add column if not exists disruption_alerts boolean not null default false;/);
    for (const column of ['disruption_alerts_at', 'disruption_alerts_requested_at', 'disruption_alerts_confirm_sent_at', 'disruption_alerts_synced_at', 'disruption_alerts_attempted_at']) {
      expect(statements).toMatch(new RegExp(`add column if not exists ${column} timestamptz;`));
    }
    expect(statements).toMatch(/add column if not exists disruption_alerts_token_hash text;/);
    expect(statements).toMatch(
      /create unique index if not exists waitlist_disruption_alerts_token_hash_key\s+on public\.waitlist \(disruption_alerts_token_hash\)\s+where disruption_alerts_token_hash is not null;/,
    );
    expect(statements).not.toMatch(/\b(update|insert|delete|drop|alter column|constraint|policy)\b/i);
  });

  it('says which column means what: consent only from the link; the request is not consent', () => {
    expect(sql).toMatch(/disruption_alerts\s+CONFIRMED/);
    expect(sql).toMatch(/disruption_alerts_requested_at[\s\S]*not consent/i);
    expect(sql).toMatch(/disruption_alerts_token_hash[\s\S]*sha-256/i);
  });
});

describe('contactPathEmail: the address as a path segment for contacts.segments.add', () => {
  it('passes an ordinary address through unchanged', () => {
    expect(contactPathEmail('flyer.one+ua@example.co.uk')).toBe('flyer.one+ua@example.co.uk');
  });

  it('percent-encodes anything that would change the path', () => {
    expect(contactPathEmail('a/b@example.com')).toBe('a%2Fb%40example.com');
    expect(contactPathEmail('a?b@example.com')).toBe('a%3Fb%40example.com');
    expect(contactPathEmail('a#b@example.com')).toBe('a%23b%40example.com');
    expect(contactPathEmail('a%b@example.com')).toBe('a%25b%40example.com');
  });
});

describe('the confirm page script, as pure functions', () => {
  const token = 'Ab0_-'.repeat(8) + 'xyz';

  it('readConfirmToken: the `t` of the address, only in the token shape', () => {
    expect(readConfirmToken(`?t=${token}`)).toBe(token);
    expect(readConfirmToken(`?x=1&t=${token}`)).toBe(token);
    expect(readConfirmToken(`t=${token}`)).toBe(token);
    for (const bad of ['', '?', '?t=', '?t=short', `?t=${token}x`, `?t=${token.slice(1)}=`, '?token=' + token, undefined, null]) {
      expect(readConfirmToken(bad), String(bad)).toBeNull();
    }
    // A repeated t is ambiguous: refused.
    expect(readConfirmToken(`?t=${token}&t=${token}`)).toBeNull();
  });

  it('confirmPageCleanUrl: the same page without `t`, keeping anything else', () => {
    expect(confirmPageCleanUrl(`https://theblueboard.co/alerts/confirm?t=${token}`)).toBe('/alerts/confirm');
    expect(confirmPageCleanUrl(`https://theblueboard.co/alerts/confirm?t=${token}&utm_source=x#top`)).toBe('/alerts/confirm?utm_source=x#top');
    expect(confirmPageCleanUrl('https://theblueboard.co/alerts/confirm')).toBe('/alerts/confirm');
    expect(confirmPageCleanUrl('not a url')).toBe('/alerts/confirm');
  });

  it('confirmResponseAction: where a press ends up', () => {
    expect(confirmResponseAction(200, { status: 'confirmed' })).toEqual({ go: '/alerts/confirmed' });
    expect(confirmResponseAction(200, { status: 'expired' })).toEqual({ go: '/alerts/expired' });
    // Anything else: show "try again" and let them press again.
    for (const [status, body] of [[500, null], [503, { status: 'error' }], [429, null], [200, null], [200, { status: 'weird' }], [403, { error: 'Forbidden' }], [0, null]]) {
      expect(confirmResponseAction(status, body), `${status}`).toEqual({ retry: true });
    }
  });
});
