/**
 * The email list's own address rule (src/lib/waitlist-email.js) is the database's rule, character
 * for character: CHECK waitlist_email_format in sql/006_waitlist_checks.sql, matched with `~*`
 * (case-insensitive). An address the sign-up function accepts must be one the insert accepts, or
 * the visitor is told "please try again" for an address that can never be stored.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { UNSUPPORTED_EMAIL_MESSAGE, WAITLIST_EMAIL_PATTERN, waitlistCanStore, waitlistEmailVerdict } from '../src/lib/waitlist-email.js';

const sql = (file) => readFileSync(join(process.cwd(), 'sql', file), 'utf8');

describe('the address rule is the database rule', () => {
  it('matches the CHECK constraint in sql/006 exactly, case-insensitive like ~*', () => {
    const check = /ADD CONSTRAINT waitlist_email_format\s+CHECK \(email ~\* '([^']+)'\)/.exec(sql('006_waitlist_checks.sql'));
    expect(check, 'waitlist_email_format not found in sql/006').not.toBeNull();
    expect(WAITLIST_EMAIL_PATTERN.source).toBe(check[1]);
    // `i` alone: with `u`, `[a-z]` would also match some non-ASCII letters the database refuses.
    expect(WAITLIST_EMAIL_PATTERN.flags).toBe('i');
  });

  it('matches the latest anon insert policy too (sql/019)', () => {
    const policy = /email ~\* '([^']+)'/.exec(sql('019_waitlist_source_deep_use.sql'));
    expect(policy).not.toBeNull();
    expect(WAITLIST_EMAIL_PATTERN.source).toBe(policy[1]);
  });
});

describe('waitlistCanStore', () => {
  it('takes ordinary addresses', () => {
    for (const email of [
      'dana@example.com',
      'first.last+news@example.co.uk',
      'a_b%c-d@mail-1.example.org',
      'Upper@Example.COM',
    ]) {
      expect(waitlistCanStore(email), email).toBe(true);
    }
  });

  it('refuses what the database refuses: an apostrophe, an accent, an ampersand, a trailing dot, an underscore in the domain', () => {
    for (const email of [
      "pat.o'neil@example.com",
      'josé@example.com',
      'user@bücher.example',
      'first&last@example.com',
      'user@example.com.',
      'user@sub_domain.example.com',
      'user@example.xn--p1ai',
    ]) {
      expect(waitlistCanStore(email), email).toBe(false);
    }
  });

  it('does not let a non-ASCII letter pass for an ASCII one', () => {
    // U+017F (long s) and U+212A (Kelvin sign) case-fold to "s" and "k" under the `u` flag.
    expect(waitlistCanStore('ſam@example.com')).toBe(false);
    expect(waitlistCanStore('Kim@example.com')).toBe(false);
  });

  it('refuses anything that is not a string', () => {
    expect(waitlistCanStore(undefined)).toBe(false);
    expect(waitlistCanStore(null)).toBe(false);
    expect(waitlistCanStore(42)).toBe(false);
  });
});

describe('waitlistEmailVerdict: the list\'s limit, or a typing slip', () => {
  it('"ok" for everything the table takes, whatever the ordinary check would say', () => {
    for (const email of ['dana@example.com', 'a..b@example.com', '.dana@example.com', 'dana@-example.com', 'name@example..com']) {
      expect(waitlistEmailVerdict(email), email).toBe('ok');
    }
  });

  it('"unsupported" for a well-formed address the table cannot store', () => {
    for (const email of [
      "pat.o'neil@example.com",
      'josé@example.com',
      'user@bücher.example',
      'first&last@example.com',
      'user@sub_domain.example.com',
      'user@example.xn--p1ai',
      'user@例え.テスト',
    ]) {
      expect(waitlistEmailVerdict(email), email).toBe('unsupported');
    }
  });

  it('"unsupported" for a real address typed with a phone\'s curly apostrophe', () => {
    expect(waitlistEmailVerdict('pat.o’neil@example.com')).toBe('unsupported');
    // Only in the part before the @: a curly apostrophe in the domain is still a slip.
    expect(waitlistEmailVerdict('pat@o’neil.example')).toBe('invalid');
  });

  it('"invalid" for an obvious typing slip, which is not the list\'s limit', () => {
    for (const email of [
      'name@example.com,',
      'name@example.c',
      'name@example.com>',
      '<name@example.com>',
      'name@example.com.',
      'name@example.com;',
      'mailto:name@example.com',
      'name@example.c0m',
      'pat.o"neil@example.com',
    ]) {
      expect(waitlistEmailVerdict(email), email).toBe('invalid');
    }
  });

  it('"invalid" for anything that is not a string', () => {
    expect(waitlistEmailVerdict(undefined)).toBe('invalid');
    expect(waitlistEmailVerdict(42)).toBe('invalid');
  });
});

describe('UNSUPPORTED_EMAIL_MESSAGE', () => {
  it('says plainly that it is the list\'s limit, not the visitor\'s mistake', () => {
    expect(UNSUPPORTED_EMAIL_MESSAGE).toMatch(/can't take this address/);
    expect(UNSUPPORTED_EMAIL_MESSAGE).toMatch(/limit on our side, not a mistake/);
    expect(UNSUPPORTED_EMAIL_MESSAGE).not.toMatch(/try again|invalid/i);
  });
});
