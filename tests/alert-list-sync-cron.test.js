// The hourly catch-up that fills the Resend alerts segment from stored consent
// (api/cron/sync-alert-list.ts). The signup endpoint makes no Resend contact call; this job finds
// every enrolled row not yet synced (disruption_alerts = true, disruption_alerts_synced_at null),
// adds each through addToAlertList (segment add first, create only when no contact exists, never
// `unsubscribed`, never contacts.update), stamps the ones that succeed and leaves the rest for the
// next run. Supabase and Resend are mocked: no test reaches either.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Supabase: from('waitlist') serves the batch read and the stamp updates ──
const mockFrom = vi.fn();
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn(() => ({ from: mockFrom })) }));
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
process.env.NODE_ENV = 'test';
delete process.env.VERCEL_ENV;

// ── Resend contacts ──
const segmentsAdd = vi.fn();
const contactsCreate = vi.fn();
const contactsUpdate = vi.fn();
const emailsSend = vi.fn();
const broadcastsCreate = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn(function () {
    return {
      contacts: { create: contactsCreate, update: contactsUpdate, segments: { add: segmentsAdd } },
      emails: { send: emailsSend },
      broadcasts: { create: broadcastsCreate },
    };
  }),
}));

import handler, {
  ALERT_LIST_SYNC_BATCH,
  ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW,
  ALERT_LIST_SYNC_RUN_BUDGET_MS,
  ALERT_LIST_SYNC_SPACING_MS,
  syncAlertList,
} from '../api/cron/sync-alert-list.js';
import { ALERT_LIST_SYNC_BUDGET_MS } from '../api/_alert-signup-list.js';

const SEGMENT = 'seg_alerts';
const NO_CONTACT = { data: null, error: { name: 'not_found', statusCode: 404, message: 'Contact not found' }, headers: null };

// The read chain: select(cols, {count}).eq('disruption_alerts', true).is('disruption_alerts_synced_at', null)
//   .order('disruption_alerts_at', {ascending}).limit(n)
let readResult;
let read;
// The stamp chain: update(cols).eq('email', e)
let stampResult;
let stamp;

function rows(n, prefix = 'flyer') {
  return Array.from({ length: n }, (_, i) => ({ email: `${prefix}${i}@example.com` }));
}

function installDb() {
  read = {
    select: vi.fn(() => read),
    eq: vi.fn(() => read),
    is: vi.fn(() => read),
    order: vi.fn(() => read),
    limit: vi.fn(() => Promise.resolve(readResult)),
  };
  stamp = {
    update: vi.fn(() => stamp),
    eq: vi.fn(() => Promise.resolve(stampResult)),
  };
  mockFrom.mockImplementation(() => ({
    select: read.select,
    update: stamp.update,
  }));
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

/** No real waiting: record the spacing the job asks for. */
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
  readResult = { data: rows(3), error: null, count: 3 };
  stampResult = { data: null, error: null };
  segmentsAdd.mockResolvedValue({ data: { id: SEGMENT }, error: null, headers: null });
  contactsCreate.mockResolvedValue({ data: { id: 'ct_1', object: 'contact' }, error: null, headers: null });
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
  // Whatever a test did: the subscription state is never sent or updated, nothing is sent to anyone,
  // and no log line holds an address.
  for (const payload of everyContactsPayload()) expect(payload).not.toHaveProperty('unsubscribed');
  expect(contactsUpdate).not.toHaveBeenCalled();
  expect(emailsSend).not.toHaveBeenCalled();
  expect(broadcastsCreate).not.toHaveBeenCalled();
  for (const line of everyLogged()) expect(line).not.toMatch(/@example\.com/);
});

describe('the handler', () => {
  it('refuses a request without the cron secret', async () => {
    const res = makeRes();
    await handler(makeReq('Bearer wrong'), res);
    expect(res._status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('runs the sync and answers with its counts', async () => {
    // One row: the handler spaces real contacts with a real pause, which this test need not wait for.
    readResult = { data: rows(1), error: null, count: 1 };
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res._status).toBe(200);
    expect(res._json).toEqual({ status: 'ok', synced: 1, failed: 0, remaining: 0, stopped: null });
  });

  it('a failed batch read is a 500 with no detail, and one log line', async () => {
    readResult = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' }, count: null };
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res._status).toBe(500);
    expect(res._json).toEqual({ status: 'failed' });
    expect(everyLogged()).toHaveLength(1);
  });
});

describe('unconfigured or off: no database read at all', () => {
  for (const [name, unset] of [
    ['no RESEND_API_KEY', 'RESEND_API_KEY'],
    ['no RESEND_ALERTS_SEGMENT_ID', 'RESEND_ALERTS_SEGMENT_ID'],
  ]) {
    it(name, async () => {
      delete process.env[unset];
      const res = makeRes();
      await handler(makeReq(), res);
      expect(res._status).toBe(200);
      expect(res._json).toEqual({ status: 'unconfigured', reason: `no ${unset}` });
      expect(mockFrom).not.toHaveBeenCalled();
      expect(segmentsAdd).not.toHaveBeenCalled();
      expect(everyLogged()).toEqual([`alert-list-sync: skipped (no ${unset})`]);
    });
  }

  it('a blank segment id counts as unset', async () => {
    process.env.RESEND_ALERTS_SEGMENT_ID = '   ';
    const result = await syncAlertList({ sleep });
    expect(result).toEqual({ status: 'unconfigured', reason: 'no RESEND_ALERTS_SEGMENT_ID' });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  for (const word of ['0', 'off', 'false', 'no', ' OFF ']) {
    it(`ALERT_LIST_SYNC=${JSON.stringify(word)} turns it off`, async () => {
      process.env.ALERT_LIST_SYNC = word;
      const res = makeRes();
      await handler(makeReq(), res);
      expect(res._status).toBe(200);
      expect(res._json).toEqual({ status: 'disabled' });
      expect(mockFrom).not.toHaveBeenCalled();
      expect(everyLogged()).toEqual(['alert-list-sync: skipped (ALERT_LIST_SYNC is off)']);
    });
  }

  it('any other ALERT_LIST_SYNC value leaves it on', async () => {
    process.env.ALERT_LIST_SYNC = '1';
    const result = await syncAlertList({ sleep });
    expect(result.status).toBe('ok');
  });
});

describe('a run', () => {
  it('reads at most 20 enrolled, unsynced rows, oldest consent first', async () => {
    await syncAlertList({ sleep });
    expect(ALERT_LIST_SYNC_BATCH).toBe(20);
    expect(mockFrom).toHaveBeenCalledWith('waitlist');
    expect(read.select).toHaveBeenCalledWith('email', { count: 'exact' });
    expect(read.eq).toHaveBeenCalledWith('disruption_alerts', true);
    expect(read.is).toHaveBeenCalledWith('disruption_alerts_synced_at', null);
    expect(read.order).toHaveBeenCalledWith('disruption_alerts_at', { ascending: true });
    expect(read.limit).toHaveBeenCalledWith(20);
  });

  it('adds each row to the segment and stamps it', async () => {
    const now = Date.parse('2026-12-05T19:17:00.000Z');
    const result = await syncAlertList({ sleep, nowMs: () => now });
    expect(result).toMatchObject({ status: 'ok', synced: 3, failed: 0, remaining: 0, stopped: null });
    expect(segmentsAdd.mock.calls.map(([payload]) => payload)).toEqual([
      { email: 'flyer0@example.com', segmentId: SEGMENT },
      { email: 'flyer1@example.com', segmentId: SEGMENT },
      { email: 'flyer2@example.com', segmentId: SEGMENT },
    ]);
    expect(stamp.update).toHaveBeenCalledTimes(3);
    expect(stamp.update).toHaveBeenCalledWith({ disruption_alerts_synced_at: '2026-12-05T19:17:00.000Z' });
    expect(stamp.eq.mock.calls).toEqual([
      ['email', 'flyer0@example.com'],
      ['email', 'flyer1@example.com'],
      ['email', 'flyer2@example.com'],
    ]);
    expect(everyLogged()).toEqual(['alert-list-sync: synced=3 failed=0 remaining=0']);
  });

  it('a contact Resend does not hold is created inside the segment; one Resend does hold is only added', async () => {
    readResult = { data: rows(2), error: null, count: 2 };
    segmentsAdd.mockResolvedValueOnce(NO_CONTACT);
    await syncAlertList({ sleep });
    expect(contactsCreate).toHaveBeenCalledTimes(1);
    expect(contactsCreate.mock.calls[0][0]).toEqual({ email: 'flyer0@example.com', segments: [{ id: SEGMENT }] });
    expect(stamp.update).toHaveBeenCalledTimes(2);
  });

  it('spaces the contacts to stay well under Resend\'s rate limit', async () => {
    await syncAlertList({ sleep });
    expect(ALERT_LIST_SYNC_SPACING_MS).toBeGreaterThanOrEqual(1000);
    // A pause before every contact after the first.
    expect(slept).toEqual([ALERT_LIST_SYNC_SPACING_MS, ALERT_LIST_SYNC_SPACING_MS]);
  });

  it('a failure is left unstamped, and the next run retries it', async () => {
    readResult = { data: rows(3), error: null, count: 3 };
    segmentsAdd
      .mockResolvedValueOnce({ data: { id: SEGMENT }, error: null, headers: null })
      .mockResolvedValueOnce({ data: null, error: { name: 'application_error', statusCode: 500, message: 'flyer1@example.com broke' }, headers: null })
      .mockResolvedValueOnce({ data: { id: SEGMENT }, error: null, headers: null });
    const first = await syncAlertList({ sleep });
    expect(first).toMatchObject({ synced: 2, failed: 1, remaining: 1 });
    expect(stamp.eq.mock.calls.map(([, email]) => email)).toEqual(['flyer0@example.com', 'flyer2@example.com']);
    expect(warn.mock.calls.map(([line]) => line)).toEqual([
      'alert-list-sync: synced=2 failed=1 remaining=1 first_failure=segments.add: application_error 500',
    ]);

    // The next run reads it again (still unstamped) and syncs it.
    vi.clearAllMocks();
    installDb();
    readResult = { data: [{ email: 'flyer1@example.com' }], error: null, count: 1 };
    segmentsAdd.mockResolvedValue({ data: { id: SEGMENT }, error: null, headers: null });
    const second = await syncAlertList({ sleep });
    expect(second).toMatchObject({ synced: 1, failed: 0, remaining: 0 });
    expect(stamp.eq.mock.calls).toEqual([['email', 'flyer1@example.com']]);
  });

  it('a row whose stamp cannot be written counts as failed and is retried next run', async () => {
    readResult = { data: rows(1), error: null, count: 1 };
    stampResult = { data: null, error: { code: '57014', message: 'timeout' } };
    const result = await syncAlertList({ sleep });
    expect(result).toMatchObject({ synced: 0, failed: 1, remaining: 1 });
    expect(warn.mock.calls[0][0]).toBe('alert-list-sync: synced=0 failed=1 remaining=1 first_failure=stamp: 57014');
  });

  it('stops after 3 failures in a row, so a bad key is not hammered', async () => {
    readResult = { data: rows(20), error: null, count: 57 };
    segmentsAdd.mockResolvedValue({
      data: null,
      error: { name: 'restricted_api_key', statusCode: 401, message: 'This API key is restricted to only send emails' },
      headers: null,
    });
    const result = await syncAlertList({ sleep });
    expect(ALERT_LIST_SYNC_MAX_FAILURES_IN_A_ROW).toBe(3);
    expect(segmentsAdd).toHaveBeenCalledTimes(3);
    expect(stamp.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'ok', synced: 0, failed: 3, remaining: 57, stopped: 'failures' });
    expect(warn.mock.calls.map(([line]) => line)).toEqual([
      'alert-list-sync: synced=0 failed=3 remaining=57 stopped=3 failures in a row first_failure=segments.add: restricted_api_key 401: this key can only send emails; adding contacts needs a full-access Resend key',
    ]);
  });

  it('a success between failures resets the count', async () => {
    readResult = { data: rows(6), error: null, count: 6 };
    const bad = { data: null, error: { name: 'application_error', statusCode: 500, message: '' }, headers: null };
    const good = { data: { id: SEGMENT }, error: null, headers: null };
    for (const answer of [bad, bad, good, bad, bad, good]) segmentsAdd.mockResolvedValueOnce(answer);
    const result = await syncAlertList({ sleep });
    expect(segmentsAdd).toHaveBeenCalledTimes(6);
    expect(result).toMatchObject({ synced: 2, failed: 4, stopped: null });
  });

  it('never more than 20 a run, however many are waiting', async () => {
    readResult = { data: rows(25), error: null, count: 140 }; // a misbehaving read still stops at 20
    const result = await syncAlertList({ sleep });
    expect(segmentsAdd).toHaveBeenCalledTimes(20);
    expect(result).toMatchObject({ synced: 20, failed: 0, remaining: 120 });
  });

  it('stops before its own deadline and leaves the rest for the next run', async () => {
    readResult = { data: rows(20), error: null, count: 20 };
    let clock = 0;
    // Each contact takes 10 s of (fake) clock: only a few fit before the run's budget.
    segmentsAdd.mockImplementation(async () => {
      clock += 10_000;
      return { data: { id: SEGMENT }, error: null, headers: null };
    });
    const result = await syncAlertList({ sleep, nowMs: () => clock });
    expect(result.stopped).toBe('deadline');
    expect(result.synced).toBeGreaterThan(0);
    expect(result.synced).toBeLessThan(20);
    expect(result.remaining).toBe(20 - result.synced);
  });

  it('nothing waiting: one quiet line, no Resend call', async () => {
    readResult = { data: [], error: null, count: 0 };
    const result = await syncAlertList({ sleep });
    expect(result).toMatchObject({ status: 'ok', synced: 0, failed: 0, remaining: 0 });
    expect(segmentsAdd).not.toHaveBeenCalled();
    expect(everyLogged()).toEqual(['alert-list-sync: synced=0 failed=0 remaining=0']);
  });

  it('a throw anywhere never escapes', async () => {
    segmentsAdd.mockImplementation(() => {
      throw new Error('boom flyer0@example.com');
    });
    stamp.update.mockImplementation(() => {
      throw new Error('db boom flyer0@example.com');
    });
    const result = await syncAlertList({ sleep });
    expect(result.status).toBe('ok');
    expect(result.failed).toBe(3);
  });
});

describe('before sql/027', () => {
  for (const [label, err] of [
    ['PostgREST', { code: 'PGRST204', message: "Could not find the 'disruption_alerts_synced_at' column of 'waitlist' in the schema cache" }],
    ['Postgres', { code: '42703', message: 'column waitlist.disruption_alerts_synced_at does not exist' }],
  ]) {
    it(`${label}: answers unconfigured and names the migration once`, async () => {
      readResult = { data: null, error: err, count: null };
      const res = makeRes();
      await handler(makeReq(), res);
      expect(res._status).toBe(200);
      expect(res._json).toEqual({ status: 'unconfigured', reason: 'sql/027_waitlist_disruption_alerts.sql is not applied' });
      expect(segmentsAdd).not.toHaveBeenCalled();
      expect(everyLogged()).toEqual(['alert-list-sync: skipped (sql/027_waitlist_disruption_alerts.sql is not applied)']);
    });
  }
});

describe('vercel.json', () => {
  const config = JSON.parse(readFileSync(resolve(__dirname, '..', 'vercel.json'), 'utf8'));

  it('schedules the job hourly at an off minute', () => {
    const crons = (config.crons || []).filter((c) => c.path === '/api/cron/sync-alert-list');
    expect(crons).toEqual([{ path: '/api/cron/sync-alert-list', schedule: '17 * * * *' }]);
  });

  it('gives it 60 s, and the run (plus one last contact and its stamp) ends well inside that', () => {
    const maxDurationMs = config.functions['api/cron/sync-alert-list.ts'].maxDuration * 1000;
    expect(maxDurationMs).toBe(60_000);
    // The read is bounded to 5 s; the last contact may start just inside the run budget.
    expect(5000 + ALERT_LIST_SYNC_RUN_BUDGET_MS + ALERT_LIST_SYNC_BUDGET_MS + 3000).toBeLessThan(maxDurationMs);
  });
});
