import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ALERT_SIGNUP_DESCRIPTION,
  ALERT_SIGNUP_CONTACT,
  ALERT_SIGNUP_DISMISS_LABEL,
  ALERT_SIGNUP_DONE,
  ALERT_SIGNUP_DONE_DETAIL,
  ALERT_SIGNUP_DONE_RETURNING,
  ALERT_SIGNUP_FINE_PRINT,
  ALERT_SIGNUP_LINK,
  ALERT_SIGNUP_STRIP_BUTTON,
  ALERT_SIGNUP_STRIP_DETAIL,
  ALERT_SIGNUP_SUBMIT,
  ALERT_SIGNUP_TITLE,
  alertEnrolmentColumns,
  alertListFailureReason,
  alertRequestColumns,
  alertsRequested,
  contactPathEmail,
  isContactNotFound,
  isMissingAlertColumns,
} from '../src/lib/alert-signup.js';

const EVERY_STRING = [
  ALERT_SIGNUP_TITLE,
  ALERT_SIGNUP_DESCRIPTION,
  ALERT_SIGNUP_FINE_PRINT,
  ALERT_SIGNUP_SUBMIT,
  ALERT_SIGNUP_STRIP_BUTTON,
  ALERT_SIGNUP_STRIP_DETAIL,
  ALERT_SIGNUP_DISMISS_LABEL,
  ALERT_SIGNUP_DONE,
  ALERT_SIGNUP_DONE_DETAIL,
  ALERT_SIGNUP_DONE_RETURNING,
  ALERT_SIGNUP_LINK,
];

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

  it('says what does NOT happen, and how to leave', () => {
    expect(ALERT_SIGNUP_FINE_PRINT).toBe('Nothing on ordinary days. Unsubscribe anytime.');
    expect(ALERT_SIGNUP_STRIP_DETAIL).toContain('Nothing on ordinary days.');
  });

  it('the controls and the confirmation', () => {
    expect(ALERT_SIGNUP_SUBMIT).toBe('Sign me up');
    expect(ALERT_SIGNUP_STRIP_BUTTON).toBe('Sign up');
    expect(ALERT_SIGNUP_DISMISS_LABEL).toBe('Dismiss the disruption email sign-up');
    expect(ALERT_SIGNUP_DONE).toBe('You’re on the list');
    expect(ALERT_SIGNUP_DONE_DETAIL).toBe("I'll email you when United has a major disruption.");
    expect(ALERT_SIGNUP_LINK).toBe('Sign me up');
  });

  it('the confirmation is true for an address that was already on the list, which is not enrolled', () => {
    expect(ALERT_SIGNUP_CONTACT).toBe('hello@theblueboard.co');
    expect(ALERT_SIGNUP_DONE_RETURNING).toBe(
      'Already on the list from before? Email hello@theblueboard.co to switch these emails on.',
    );
  });

  it('the old promise is gone from every string', () => {
    for (const text of EVERY_STRING) {
      expect(text).not.toMatch(/launch|new-feature|feature announcement|stay in the loop|get updates|waitlist|spam/i);
    }
  });

  it('promises no number or frequency of emails', () => {
    for (const text of EVERY_STRING) {
      expect(text).not.toMatch(/\d/);
      // ("at once" in "several hubs down at once" is about the hubs, not the emails.)
      expect(text).not.toMatch(
        /\b(one email|two|three|a few|couple|once (a|per|every)|twice|times a|per (day|week|month|year)|a (day|week|month|year)|weekly|monthly|daily|at most|up to)\b/i,
      );
    }
  });
});

describe('alertsRequested: only a strict boolean true opts in', () => {
  it('true is a yes', () => {
    expect(alertsRequested(true)).toBe(true);
  });

  it('everything else leaves the alert columns alone, false included', () => {
    for (const value of [false, undefined, null, 'true', 1, 0, 'yes', {}, [], [true]]) {
      expect(alertsRequested(value), String(value)).toBe(false);
    }
  });
});

describe('the two alert updates', () => {
  const now = new Date('2026-12-05T18:00:00.000Z');

  it('enrolling a brand-new signup writes consent and when it was given', () => {
    expect(alertEnrolmentColumns(now)).toEqual({
      disruption_alerts: true,
      disruption_alerts_at: '2026-12-05T18:00:00.000Z',
    });
  });

  it('a flagged request for an address already on the list is only a pending request, never consent', () => {
    expect(alertRequestColumns(now)).toEqual({ disruption_alerts_requested_at: '2026-12-05T18:00:00.000Z' });
    expect(alertRequestColumns(now)).not.toHaveProperty('disruption_alerts');
    expect(alertRequestColumns(now)).not.toHaveProperty('disruption_alerts_at');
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

  it('adds the four columns idempotently, default false, no backfill', () => {
    expect(statements).toMatch(/add column if not exists disruption_alerts boolean not null default false;/);
    expect(statements).toMatch(/add column if not exists disruption_alerts_at timestamptz;/);
    expect(statements).toMatch(/add column if not exists disruption_alerts_requested_at timestamptz;/);
    expect(statements).toMatch(/add column if not exists disruption_alerts_synced_at timestamptz;/);
    expect(statements).not.toMatch(/\b(update|insert|delete|drop|alter column|constraint|policy)\b/i);
  });

  it('says the request column is a pending request, not consent', () => {
    expect(sql).toMatch(/disruption_alerts_requested_at[\s\S]*pending[\s\S]*not consent/i);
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
