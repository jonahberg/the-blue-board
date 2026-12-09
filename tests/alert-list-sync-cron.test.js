// The hourly job for disruption emails (api/cron/sync-alert-list.ts), confirmed opt-in (Dec 2026):
//   A. sends the confirmation emails that were deferred (over the daily cap, a failed send), within
//      the same cap, a few a run;
//   B. copies CONFIRMED rows only to the Resend segment (segment add first, create only when no
//      contact exists, never `unsubscribed`, never contacts.update), stamping each success.
// Supabase and Resend are mocked: no test reaches either.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockFrom = vi.fn();
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn(() => ({ from: mockFrom })) }));
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
process.env.NODE_ENV = 'test';
delete process.env.VERCEL_ENV;

const segmentsAdd = vi.fn();
const contactsCreate = vi.fn();
const contactsUpdate = vi.fn();
const emailsSend = vi.fn();
const broadcastsCreate = vi.fn();
const broadcastsSend = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn(function () {
    return {
      contacts: { create: contactsCreate, update: contactsUpdate, segments: { add: segmentsAdd } },
      emails: { send: emailsSend },
      broadcasts: { create: broadcastsCreate, send: broadcastsSend },
    };
  }),
}));

import handler, {
  ALERT_CONFIRM_BATCH,
  ALERT_CONFIRM_PART_BUDGET_MS,
  ALERT_LIST_SYNC_BATCH,
  ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW,
  ALERT_LIST_SYNC_RUN_BUDGET_MS,
  ALERT_LIST_SYNC_SPACING_MS,
  syncAlertList,
} from '../api/cron/sync-alert-list.js';
import { ALERT_LIST_SYNC_BUDGET_MS } from '../api/_alert-signup-list.js';
import { CONFIRM_SEND_BUDGET_MS } from '../api/_alert-confirm.js';

const SEGMENT = 'seg_alerts';
const NO_CONTACT = { data: null, error: { name: 'not_found', statusCode: 404, message: 'Contact not found' }, headers: null };
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

// ── A recording Supabase mock. Each query is classified once its chain is built:
//   owed       select('email').eq('disruption_alerts', false)… (part A's batch)
//   confirmed  select('email').eq('disruption_alerts', true)…  (part B's batch)
//   count      select('*', {head}).gte(column, since)          (the daily cap)
//   claim / release / stamp                                    (updates)
let queries;
let answers;
function classify(q) {
  if (q.op === 'select' && q.opts?.head) return `count:${q.filters.find(([op]) => op === 'gte')?.[1]}`;
  if (q.op === 'select') return q.filters.some(([op, col, val]) => op === 'eq' && col === 'disruption_alerts' && val === true) ? 'confirmed' : 'owed';
  if ('disruption_alerts_token_hash' in q.payload) return 'claim';
  if ('disruption_alerts_synced_at' in q.payload) return 'stamp';
  if ('disruption_alerts_attempted_at' in q.payload) return 'attempt';
  if (q.payload.disruption_alerts_confirm_sent_at === null) return 'release';
  return 'other';
}
function chain(q) {
  queries.push(q);
  const b = {};
  for (const op of ['eq', 'is', 'lt', 'gte', 'order', 'limit']) {
    b[op] = (...args) => { q.filters.push([op, ...args]); return b; };
  }
  b.select = (cols) => { q.returning = cols; return b; };
  b.then = (resolve, reject) => {
    q.kind = classify(q);
    const a = answers[q.kind];
    return Promise.resolve(typeof a === 'function' ? a(q) : a).then(resolve, reject);
  };
  return b;
}
function installDb() {
  queries = [];
  mockFrom.mockImplementation(() => ({
    select: (cols, opts) => chain({ op: 'select', cols, opts, filters: [] }),
    update: (payload) => chain({ op: 'update', payload, filters: [] }),
  }));
}
const of = (kind) => queries.filter((q) => q.kind === kind);

function rows(n, prefix = 'flyer') {
  return Array.from({ length: n }, (_, i) => ({ email: `${prefix}${i}@example.com` }));
}

function makeReq(auth = 'Bearer test-cron-secret') {
  return { method: 'GET', headers: { authorization: auth } };
}
function makeRes() {
  const res = {
    _status: 0,
    _json: null,
    status(code) { res._status = code; return res; },
    json(data) { res._json = data; return res; },
    end() { return res; },
    setHeader() { return res; },
  };
  return res;
}

let log;
let warn;
let error;
function everyLogged() {
  return [...log.mock.calls, ...warn.mock.calls, ...error.mock.calls].map((args) => args.map(String).join(' '));
}
function everyContactsPayload() {
  return [...segmentsAdd.mock.calls, ...contactsCreate.mock.calls].map(([payload]) => payload);
}

let slept;
const sleep = async (ms) => { slept.push(ms); };

beforeEach(() => {
  vi.clearAllMocks();
  installDb();
  slept = [];
  process.env.CRON_SECRET = 'test-cron-secret';
  process.env.RESEND_API_KEY = 're_test_key';
  process.env.RESEND_ALERTS_SEGMENT_ID = SEGMENT;
  delete process.env.ALERT_LIST_SYNC;
  answers = {
    owed: { data: [], error: null, count: 0 },
    confirmed: { data: rows(3), error: null, count: 3 },
    'count:created_at': { count: 0, error: null },
    'count:disruption_alerts_confirm_sent_at': { count: 0, error: null },
    claim: { data: [{ id: 1 }], error: null },
    release: { data: null, error: null },
    stamp: { data: null, error: null },
    attempt: { data: null, error: null },
    other: { data: null, error: null },
  };
  segmentsAdd.mockResolvedValue({ data: { id: SEGMENT }, error: null, headers: null });
  contactsCreate.mockResolvedValue({ data: { id: 'ct_1', object: 'contact' }, error: null, headers: null });
  emailsSend.mockResolvedValue({ data: { id: 'em_1' }, error: null, headers: null });
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  log.mockRestore();
  warn.mockRestore();
  error.mockRestore();
  delete process.env.CRON_SECRET;
  delete process.env.RESEND_API_KEY;
  delete process.env.RESEND_ALERTS_SEGMENT_ID;
  delete process.env.ALERT_LIST_SYNC;
  // Whatever a test did: the subscription state is never sent or updated, nothing goes to a list,
  // and no log line holds an address.
  for (const payload of everyContactsPayload()) expect(payload).not.toHaveProperty('unsubscribed');
  expect(contactsUpdate).not.toHaveBeenCalled();
  expect(broadcastsCreate).not.toHaveBeenCalled();
  expect(broadcastsSend).not.toHaveBeenCalled();
  for (const line of everyLogged()) expect(line).not.toMatch(/@example\.com/);
});

describe('the handler', () => {
  it('refuses a request without the cron secret', async () => {
    const res = makeRes();
    await handler(makeReq('Bearer wrong'), res);
    expect(res._status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('runs both parts and answers with their counts', async () => {
    answers.confirmed = { data: rows(1), error: null, count: 1 }; // one row: no real pause to wait for
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res._status).toBe(200);
    expect(res._json).toEqual({
      status: 'ok',
      confirm: { status: 'done', sent: 0, failed: 0, waiting: 0, deferred: null },
      segment: { status: 'done', synced: 1, failed: 0, remaining: 0, stopped: null },
    });
  });

  it('a failed batch read is a 500, with one log line', async () => {
    answers.confirmed = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' }, count: null };
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res._status).toBe(500);
    expect(res._json.segment).toEqual({ status: 'failed', reason: 'read: 57014' });
    expect(everyLogged()).toHaveLength(1);
  });
});

describe('off or unconfigured', () => {
  it('no RESEND_API_KEY: no database read at all', async () => {
    delete process.env.RESEND_API_KEY;
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res._status).toBe(200);
    expect(res._json).toEqual({ status: 'unconfigured', reason: 'no RESEND_API_KEY' });
    expect(mockFrom).not.toHaveBeenCalled();
    expect(everyLogged()).toEqual(['alert-list-sync: skipped (no RESEND_API_KEY)']);
  });

  for (const word of ['0', 'off', 'false', 'no', ' OFF ']) {
    it(`ALERT_LIST_SYNC=${JSON.stringify(word)} turns it off, with no database read`, async () => {
      process.env.ALERT_LIST_SYNC = word;
      const res = makeRes();
      await handler(makeReq(), res);
      expect(res._status).toBe(200);
      expect(res._json).toEqual({ status: 'disabled' });
      expect(mockFrom).not.toHaveBeenCalled();
      expect(everyLogged()).toEqual(['alert-list-sync: skipped (ALERT_LIST_SYNC is off)']);
    });
  }

  it('no RESEND_ALERTS_SEGMENT_ID: part A still runs, part B skips without a read', async () => {
    delete process.env.RESEND_ALERTS_SEGMENT_ID;
    answers.owed = { data: rows(1, 'owed'), error: null, count: 1 };
    const result = await syncAlertList({ sleep });
    expect(result.confirm).toMatchObject({ status: 'done', sent: 1 });
    expect(result.segment).toEqual({ status: 'skipped', reason: 'no RESEND_ALERTS_SEGMENT_ID' });
    expect(of('confirmed')).toEqual([]);
    expect(segmentsAdd).not.toHaveBeenCalled();
  });

  it('a blank segment id counts as unset', async () => {
    process.env.RESEND_ALERTS_SEGMENT_ID = '   ';
    const result = await syncAlertList({ sleep });
    expect(result.segment).toEqual({ status: 'skipped', reason: 'no RESEND_ALERTS_SEGMENT_ID' });
  });

  for (const [label, err] of [
    ['PostgREST', { code: 'PGRST204', message: "Could not find the 'disruption_alerts_confirm_sent_at' column of 'waitlist' in the schema cache" }],
    ['Postgres', { code: '42703', message: 'column waitlist.disruption_alerts_requested_at does not exist' }],
  ]) {
    it(`before sql/027 (${label}): unconfigured, the migration named once, nothing sent`, async () => {
      answers.owed = { data: null, error: err, count: null };
      const res = makeRes();
      await handler(makeReq(), res);
      expect(res._status).toBe(200);
      expect(res._json).toEqual({ status: 'unconfigured', reason: 'sql/027_waitlist_disruption_alerts.sql is not applied' });
      expect(emailsSend).not.toHaveBeenCalled();
      expect(segmentsAdd).not.toHaveBeenCalled();
      expect(everyLogged()).toEqual(['alert-list-sync: skipped (sql/027_waitlist_disruption_alerts.sql is not applied)']);
    });
  }
});

describe('part A: confirmations owed', () => {
  it('reads unconfirmed, never-sent requests from the last 7 days, oldest first, a few a run', async () => {
    const now = Date.parse('2026-12-05T19:17:00.000Z');
    await syncAlertList({ sleep, nowMs: () => now });
    const [owed] = of('owed');
    expect(owed.cols).toBe('email');
    expect(owed.filters).toEqual([
      ['eq', 'disruption_alerts', false],
      ['is', 'disruption_alerts_confirm_sent_at', null],
      ['gte', 'disruption_alerts_requested_at', '2026-11-28T19:17:00.000Z'],
      ['order', 'disruption_alerts_attempted_at', { ascending: true, nullsFirst: true }],
      ['order', 'disruption_alerts_requested_at', { ascending: true }],
      ['limit', ALERT_CONFIRM_BATCH],
    ]);
    expect(ALERT_CONFIRM_BATCH).toBe(5);
  });

  it('sends each one through the guarded claim, the token stored only as its hash', async () => {
    answers.owed = { data: rows(2, 'owed'), error: null, count: 2 };
    const result = await syncAlertList({ sleep });
    expect(result.confirm).toEqual({ status: 'done', sent: 2, failed: 0, waiting: 0, deferred: null });
    expect(emailsSend).toHaveBeenCalledTimes(2);
    expect(emailsSend.mock.calls.map(([p]) => [p.to, p.subject])).toEqual([
      ['owed0@example.com', 'Confirm: email me when United has a major disruption'],
      ['owed1@example.com', 'Confirm: email me when United has a major disruption'],
    ]);
    const claims = of('claim');
    expect(claims.map((c) => c.filters)).toEqual([
      [['eq', 'email', 'owed0@example.com'], ['eq', 'disruption_alerts', false], ['is', 'disruption_alerts_confirm_sent_at', null]],
      [['eq', 'email', 'owed1@example.com'], ['eq', 'disruption_alerts', false], ['is', 'disruption_alerts_confirm_sent_at', null]],
    ]);
    const token = emailsSend.mock.calls[0][0].text.match(/alerts\/confirm\?t=([A-Za-z0-9_-]{43})/)[1];
    expect(claims[0].payload.disruption_alerts_token_hash).toBe(sha256(token));
    expect(JSON.stringify(queries)).not.toContain(token);
  });

  it('the daily cap still holds: only what is left of it goes, the rest waits for a later run', async () => {
    answers.owed = { data: rows(5, 'owed'), error: null, count: 9 };
    answers['count:created_at'] = { count: 40, error: null };
    answers['count:disruption_alerts_confirm_sent_at'] = { count: 8, error: null }; // 2 left of 50
    const result = await syncAlertList({ sleep });
    expect(emailsSend).toHaveBeenCalledTimes(2);
    expect(result.confirm).toEqual({ status: 'done', sent: 2, failed: 0, waiting: 7, deferred: 'daily email cap' });
  });

  it('a cap count that cannot be read sends nothing (fails closed)', async () => {
    answers.owed = { data: rows(2, 'owed'), error: null, count: 2 };
    answers['count:created_at'] = { count: null, error: { message: 'timeout' } };
    const result = await syncAlertList({ sleep });
    expect(emailsSend).not.toHaveBeenCalled();
    expect(result.confirm).toMatchObject({ sent: 0, deferred: 'daily email cap' });
  });

  it('a failed send gives the slot back and is counted', async () => {
    answers.owed = { data: rows(1, 'owed'), error: null, count: 1 };
    emailsSend.mockResolvedValue({ data: null, error: { name: 'application_error', statusCode: 500, message: 'owed0@example.com' }, headers: null });
    const result = await syncAlertList({ sleep });
    expect(result.confirm).toMatchObject({ sent: 0, failed: 1, waiting: 1 });
    expect(of('release')).toHaveLength(1);
    expect(warn.mock.calls[0][0]).toContain('first_failure=confirm: send: application_error 500');
  });

  it('nothing owed: no cap count, no email', async () => {
    await syncAlertList({ sleep });
    expect(of('count:created_at')).toEqual([]);
    expect(emailsSend).not.toHaveBeenCalled();
  });

  it('ends by its own part budget, leaving time for the segment', async () => {
    answers.owed = { data: rows(5, 'owed'), error: null, count: 5 };
    let clock = 0;
    emailsSend.mockImplementation(async () => {
      clock += 6000;
      return { data: { id: 'em' }, error: null, headers: null };
    });
    const result = await syncAlertList({ sleep, nowMs: () => clock });
    expect(result.confirm.deferred).toBe('deadline');
    expect(result.confirm.sent).toBeGreaterThan(0);
    expect(result.confirm.sent).toBeLessThan(5);
  });
});

describe('part B: CONFIRMED rows to the segment', () => {
  it('reads only confirmed, unsynced rows, oldest confirmation first, at most 20', async () => {
    await syncAlertList({ sleep });
    const [confirmed] = of('confirmed');
    expect(confirmed.filters).toEqual([
      ['eq', 'disruption_alerts', true],
      ['is', 'disruption_alerts_synced_at', null],
      ['order', 'disruption_alerts_attempted_at', { ascending: true, nullsFirst: true }],
      ['order', 'disruption_alerts_at', { ascending: true }],
      ['limit', 20],
    ]);
    expect(ALERT_LIST_SYNC_BATCH).toBe(20);
  });

  it('adds each to the segment and stamps it', async () => {
    const now = Date.parse('2026-12-05T19:17:00.000Z');
    const result = await syncAlertList({ sleep, nowMs: () => now });
    expect(result.segment).toEqual({ status: 'done', synced: 3, failed: 0, remaining: 0, stopped: null });
    expect(segmentsAdd.mock.calls.map(([payload]) => payload)).toEqual([
      { email: 'flyer0@example.com', segmentId: SEGMENT },
      { email: 'flyer1@example.com', segmentId: SEGMENT },
      { email: 'flyer2@example.com', segmentId: SEGMENT },
    ]);
    expect(of('stamp').map((q) => [q.payload, q.filters])).toEqual([
      [{ disruption_alerts_synced_at: '2026-12-05T19:17:00.000Z' }, [['eq', 'email', 'flyer0@example.com']]],
      [{ disruption_alerts_synced_at: '2026-12-05T19:17:00.000Z' }, [['eq', 'email', 'flyer1@example.com']]],
      [{ disruption_alerts_synced_at: '2026-12-05T19:17:00.000Z' }, [['eq', 'email', 'flyer2@example.com']]],
    ]);
    expect(everyLogged()).toEqual(['alert-list-sync: confirm sent=0 failed=0 waiting=0; segment synced=3 failed=0 remaining=0']);
  });

  it('a contact Resend does not hold is created inside the segment; one Resend holds is only added', async () => {
    answers.confirmed = { data: rows(2), error: null, count: 2 };
    segmentsAdd.mockResolvedValueOnce(NO_CONTACT);
    await syncAlertList({ sleep });
    expect(contactsCreate).toHaveBeenCalledTimes(1);
    expect(contactsCreate.mock.calls[0][0]).toEqual({ email: 'flyer0@example.com', segments: [{ id: SEGMENT }] });
    expect(of('stamp')).toHaveLength(2);
  });

  it('spaces the contacts to stay well under Resend\'s rate limit', async () => {
    await syncAlertList({ sleep });
    expect(ALERT_LIST_SYNC_SPACING_MS).toBeGreaterThanOrEqual(1000);
    expect(slept).toEqual([ALERT_LIST_SYNC_SPACING_MS, ALERT_LIST_SYNC_SPACING_MS]);
  });

  it('a failure is left unstamped, and the next run retries it', async () => {
    segmentsAdd
      .mockResolvedValueOnce({ data: { id: SEGMENT }, error: null, headers: null })
      .mockResolvedValueOnce({ data: null, error: { name: 'application_error', statusCode: 500, message: 'flyer1@example.com broke' }, headers: null })
      .mockResolvedValueOnce({ data: { id: SEGMENT }, error: null, headers: null });
    const first = await syncAlertList({ sleep });
    expect(first.segment).toMatchObject({ synced: 2, failed: 1, remaining: 1 });
    expect(of('stamp').map((q) => q.filters[0][2])).toEqual(['flyer0@example.com', 'flyer2@example.com']);
    expect(warn.mock.calls.map(([line]) => line)).toEqual([
      'alert-list-sync: confirm sent=0 failed=0 waiting=0; segment synced=2 failed=1 remaining=1 first_failure=segment: segments.add: application_error 500',
    ]);

    vi.clearAllMocks();
    installDb();
    answers.confirmed = { data: [{ email: 'flyer1@example.com' }], error: null, count: 1 };
    segmentsAdd.mockResolvedValue({ data: { id: SEGMENT }, error: null, headers: null });
    const second = await syncAlertList({ sleep });
    expect(second.segment).toMatchObject({ synced: 1, failed: 0, remaining: 0 });
    expect(of('stamp').map((q) => q.filters[0][2])).toEqual(['flyer1@example.com']);
  });

  it('a row whose stamp cannot be written counts as failed and is retried next run', async () => {
    answers.confirmed = { data: rows(1), error: null, count: 1 };
    answers.stamp = { data: null, error: { code: '57014', message: 'timeout' } };
    const result = await syncAlertList({ sleep });
    expect(result.segment).toMatchObject({ synced: 0, failed: 1, remaining: 1 });
  });

  it('stops after 3 failures in a row, so a bad key is not hammered', async () => {
    answers.confirmed = { data: rows(20), error: null, count: 57 };
    segmentsAdd.mockResolvedValue({
      data: null,
      error: { name: 'restricted_api_key', statusCode: 401, message: 'This API key is restricted to only send emails' },
      headers: null,
    });
    const result = await syncAlertList({ sleep });
    expect(ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW).toBe(3);
    expect(segmentsAdd).toHaveBeenCalledTimes(3);
    expect(of('stamp')).toEqual([]);
    expect(result.segment).toEqual({ status: 'done', synced: 0, failed: 3, remaining: 57, stopped: 'failures' });
    expect(warn.mock.calls[0][0]).toBe(
      'alert-list-sync: confirm sent=0 failed=0 waiting=0; segment synced=0 failed=3 remaining=57 stopped=3 failures in a row first_failure=segment: segments.add: restricted_api_key 401: this key can only send emails; adding contacts needs a full-access Resend key',
    );
  });

  it('a success between failures resets the count', async () => {
    answers.confirmed = { data: rows(6), error: null, count: 6 };
    const bad = { data: null, error: { name: 'application_error', statusCode: 500, message: '' }, headers: null };
    const good = { data: { id: SEGMENT }, error: null, headers: null };
    for (const answer of [bad, bad, good, bad, bad, good]) segmentsAdd.mockResolvedValueOnce(answer);
    const result = await syncAlertList({ sleep });
    expect(segmentsAdd).toHaveBeenCalledTimes(6);
    expect(result.segment).toMatchObject({ synced: 2, failed: 4, stopped: null });
  });

  it('never more than 20 a run, however many are waiting', async () => {
    answers.confirmed = { data: rows(25), error: null, count: 140 };
    const result = await syncAlertList({ sleep });
    expect(segmentsAdd).toHaveBeenCalledTimes(20);
    expect(result.segment).toMatchObject({ synced: 20, failed: 0, remaining: 120 });
  });

  it('stops before the run deadline and leaves the rest for the next run', async () => {
    answers.confirmed = { data: rows(20), error: null, count: 20 };
    let clock = 0;
    segmentsAdd.mockImplementation(async () => {
      clock += 10_000;
      return { data: { id: SEGMENT }, error: null, headers: null };
    });
    const result = await syncAlertList({ sleep, nowMs: () => clock });
    expect(result.segment.stopped).toBe('deadline');
    expect(result.segment.synced).toBeGreaterThan(0);
    expect(result.segment.synced).toBeLessThan(20);
    expect(result.segment.remaining).toBe(20 - result.segment.synced);
  });

  it('a throw anywhere never escapes', async () => {
    segmentsAdd.mockImplementation(() => {
      throw new Error('boom flyer0@example.com');
    });
    const result = await syncAlertList({ sleep });
    expect(result.status).toBe('ok');
    expect(result.segment.failed).toBe(3);
  });
});

describe('a row that keeps failing goes to the back of its queue', () => {
  // A fake table that answers the two batch reads the way Postgres would: attempted_at ascending,
  // nulls first, then the row's age (its position here), capped at the read's limit.
  function fakeQueue(kind, emails) {
    const table = emails.map((email, age) => ({ email, age, attempted: null }));
    answers[kind] = (q) => {
      const limit = q.filters.find(([op]) => op === 'limit')[1];
      const sorted = [...table].sort((a, b) =>
        a.attempted === b.attempted ? a.age - b.age : a.attempted === null ? -1 : b.attempted === null ? 1 : a.attempted.localeCompare(b.attempted) || a.age - b.age,
      );
      return { data: sorted.slice(0, limit).map(({ email }) => ({ email })), error: null, count: table.length };
    };
    answers.attempt = (q) => {
      const email = q.filters.find(([op, col]) => op === 'eq' && col === 'email')[2];
      table.find((row) => row.email === email).attempted = q.payload.disruption_alerts_attempted_at;
      return { data: null, error: null };
    };
    return table;
  }
  const nextRun = () => {
    vi.clearAllMocks();
    queries = [];
  };

  it('segment: three always-refused rows at the front are stamped and stopped on; the next run syncs the rows behind them first', async () => {
    const table = fakeQueue('confirmed', ['bad0@example.com', 'bad1@example.com', 'bad2@example.com', 'good0@example.com', 'good1@example.com']);
    segmentsAdd.mockImplementation(async ({ email }) =>
      email.startsWith('bad')
        ? { data: null, error: { name: 'application_error', statusCode: 500, message: '' }, headers: null }
        : { data: { id: SEGMENT }, error: null, headers: null },
    );
    let clock = Date.parse('2026-12-05T19:17:00.000Z');
    const nowMs = () => clock;

    const first = await syncAlertList({ sleep, nowMs });
    expect(first.segment).toMatchObject({ synced: 0, failed: 3, stopped: 'failures' });
    expect(of('attempt').map((q) => [q.payload, q.filters])).toEqual([
      [{ disruption_alerts_attempted_at: '2026-12-05T19:17:00.000Z' }, [['eq', 'email', 'bad0@example.com']]],
      [{ disruption_alerts_attempted_at: '2026-12-05T19:17:00.000Z' }, [['eq', 'email', 'bad1@example.com']]],
      [{ disruption_alerts_attempted_at: '2026-12-05T19:17:00.000Z' }, [['eq', 'email', 'bad2@example.com']]],
    ]);
    expect(table.filter((row) => row.attempted).map((row) => row.email)).toEqual(['bad0@example.com', 'bad1@example.com', 'bad2@example.com']);

    nextRun();
    clock += 3600_000;
    const second = await syncAlertList({ sleep, nowMs });
    expect(segmentsAdd.mock.calls.slice(0, 2).map(([p]) => p.email)).toEqual(['good0@example.com', 'good1@example.com']);
    expect(of('stamp').map((q) => q.filters[0][2])).toEqual(['good0@example.com', 'good1@example.com']);
    expect(second.segment).toMatchObject({ synced: 2 });
  });

  it('a success needs no attempt stamp', async () => {
    await syncAlertList({ sleep });
    expect(of('stamp')).toHaveLength(3);
    expect(of('attempt')).toEqual([]);
  });

  it('confirmations: five always-failing deferred sends hold the slots once; the next run sends the ones behind them first', async () => {
    const table = fakeQueue('owed', ['bad0@example.com', 'bad1@example.com', 'bad2@example.com', 'bad3@example.com', 'bad4@example.com', 'good0@example.com', 'good1@example.com']);
    answers.confirmed = { data: [], error: null, count: 0 };
    emailsSend.mockImplementation(async ({ to }) =>
      to.startsWith('bad')
        ? { data: null, error: { name: 'application_error', statusCode: 500, message: '' }, headers: null }
        : { data: { id: 'em' }, error: null, headers: null },
    );

    const first = await syncAlertList({ sleep });
    expect(first.confirm).toMatchObject({ sent: 0, failed: 5 });
    expect(of('release')).toHaveLength(5);
    expect(of('attempt').map((q) => q.filters[0][2])).toEqual(['bad0@example.com', 'bad1@example.com', 'bad2@example.com', 'bad3@example.com', 'bad4@example.com']);
    expect(table.filter((row) => row.attempted)).toHaveLength(5);

    nextRun();
    const second = await syncAlertList({ sleep });
    expect(emailsSend.mock.calls.slice(0, 2).map(([p]) => p.to)).toEqual(['good0@example.com', 'good1@example.com']);
    expect(second.confirm).toMatchObject({ sent: 2, failed: 3 });
  });

  it('a failed attempt stamp neither throws nor changes the counts', async () => {
    answers.confirmed = { data: rows(5), error: null, count: 5 };
    segmentsAdd.mockResolvedValue({ data: null, error: { name: 'application_error', statusCode: 500, message: '' }, headers: null });
    answers.owed = { data: rows(1, 'owed'), error: null, count: 1 };
    emailsSend.mockResolvedValue({ data: null, error: { name: 'application_error', statusCode: 500, message: '' }, headers: null });
    for (const failure of [{ data: null, error: { code: '57014', message: 'timeout' } }, () => { throw new Error('db down'); }]) {
      vi.clearAllMocks();
      queries = [];
      answers.attempt = failure;
      const result = await syncAlertList({ sleep });
      expect(result.status).toBe('ok');
      expect(result.confirm).toMatchObject({ sent: 0, failed: 1 });
      expect(result.segment).toMatchObject({ synced: 0, failed: 3, stopped: 'failures' });
      expect(of('attempt')).toHaveLength(4);
      expect(everyLogged()).toHaveLength(1);
    }
  });
});

describe('vercel.json', () => {
  const config = JSON.parse(readFileSync(resolve(__dirname, '..', 'vercel.json'), 'utf8'));

  it('schedules the job hourly at an off minute', () => {
    const crons = (config.crons || []).filter((c) => c.path === '/api/cron/sync-alert-list');
    expect(crons).toEqual([{ path: '/api/cron/sync-alert-list', schedule: '17 * * * *' }]);
  });

  it('gives it 60 s, and both parts (plus one last contact) end well inside that', () => {
    const maxDurationMs = config.functions['api/cron/sync-alert-list.ts'].maxDuration * 1000;
    expect(maxDurationMs).toBe(60_000);
    expect(ALERT_CONFIRM_PART_BUDGET_MS).toBeLessThan(ALERT_LIST_SYNC_RUN_BUDGET_MS);
    // The run budget is counted from before the first read: no email or contact starts unless its
    // whole reserve fits inside it. One read that starts just before it ends (bounded to 5 s) can run over.
    expect(ALERT_LIST_SYNC_RUN_BUDGET_MS + 5000).toBeLessThan(maxDurationMs);
    expect(ALERT_LIST_SYNC_BUDGET_MS + 3000 + ALERT_LIST_SYNC_SPACING_MS).toBeLessThan(ALERT_LIST_SYNC_RUN_BUDGET_MS);
    expect(CONFIRM_SEND_BUDGET_MS).toBeLessThanOrEqual(ALERT_CONFIRM_PART_BUDGET_MS);
  });
});
