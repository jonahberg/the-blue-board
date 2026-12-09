// The major-event alert (api/_major-event.ts): detection → the major_events row (sql/026) → the
// owner email, plus the subscriber DRAFT. Supabase is the in-memory fake at its one seam
// (getSupabaseAdmin); Resend is mocked. Nothing here reaches the network.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSupabase } from './fixtures/fake-supabase.js';

const resend = vi.hoisted(() => {
  const send = vi.fn();
  const create = vi.fn();
  const broadcastSend = vi.fn();
  const ctor = vi.fn(function () {
    return { emails: { send }, broadcasts: { create, send: broadcastSend } };
  });
  return { send, create, broadcastSend, ctor };
});
vi.mock('resend', () => ({ Resend: resend.ctor }));

const supabaseMocks = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn(async () => null) }));
vi.mock('../api/_schedule-snapshots.js', () => supabaseMocks);

import {
  DEFAULT_EVENT_ALERT_TO,
  EVENT_ALERT_FROM,
  EVENT_WINDOW_MS,
  SUBSCRIBER_DRAFT_FROM,
  eventAlertRecipients,
  eventAlertSwitchedOff,
  handlePublishedBrief,
  queueMajorEventCheck,
  sendOwnerEmail,
  subscriberDraftMissing,
} from '../api/_major-event.js';
import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { buildTemplateBrief } from '../src/lib/brief-template.js';
import { buildEventPosts } from '../src/lib/event-post.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
const MIN = 60_000;
const T0 = Date.parse('2026-11-13T22:20:00Z');

/** A published brief as the cron hands it over: the stored row with its new id. */
function briefFrom(name, { id = 9001, at = T0, facts: patchFacts } = {}) {
  const fx = fixture(name);
  let facts = buildBriefFacts(fx.sources, { nowMs: Date.parse(fx.nowIso) }).facts;
  if (patchFacts) facts = patchFacts(facts);
  const t = buildTemplateBrief(facts);
  return JSON.parse(JSON.stringify({
    id, generated_at: new Date(at).toISOString(), tone: t.tone, headline: t.headline, items: t.items, traveler_note: t.traveler_note, facts,
  }));
}
const nationwide = (opts) => briefFrom('nationwide-stop-2026-11-13', opts);
/** hub-ground-stop plus a second hub ground stop (stored fact shape): multi-hub. */
const multiHub = (opts) => briefFrom('hub-ground-stop', {
  ...opts,
  facts: (facts) => [...facts, { id: 'faa.active.ORD.gs', kind: 'faa', hub: 'ORD', statement: "The FAA has a ground stop in effect for flights heading to Chicago O'Hare (ORD).", values: [], at: '2026-07-14T22:20:00Z', link: { tab: 'weather', hub: 'ORD' }, severity: 100, toneFloor: 'disrupted', material: 'gs:open::' }],
});
const calm = (opts) => briefFrom('calm-afternoon', opts);

let db;
function useDb(opts) {
  db = fakeSupabase(opts);
  supabaseMocks.getSupabaseAdmin.mockResolvedValue(db.client);
  return db;
}
const events = () => db.state.major_events || [];
const eventCalls = () => db.calls.filter((c) => c.table === 'major_events');
const logLines = () => [...console.log.mock.calls, ...console.warn.mock.calls, ...console.error.mock.calls].map((args) => args.join(' '));

beforeEach(() => {
  for (const name of ['EVENT_ALERT', 'EVENT_ALERT_TO', 'SUPPORT_ALERT_TO', 'RESEND_ALERTS_SEGMENT_ID', 'EMAIL_POSTAL_ADDRESS']) vi.stubEnv(name, '');
  vi.stubEnv('RESEND_API_KEY', 're_test_key');
  supabaseMocks.getSupabaseAdmin.mockReset();
  supabaseMocks.getSupabaseAdmin.mockResolvedValue(null);
  resend.ctor.mockClear();
  for (const fn of [resend.send, resend.create, resend.broadcastSend]) fn.mockReset();
  let n = 0;
  resend.send.mockImplementation(async () => ({ data: { id: `re_msg_${++n}` }, error: null, headers: null }));
  resend.create.mockResolvedValue({ data: { id: 'bc_draft_1' }, error: null, headers: null });
  resend.broadcastSend.mockRejectedValue(new Error('broadcasts must never be sent from code'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => { throw new Error(`unexpected fetch ${url}`); });
});

afterEach(() => {
  // Whatever happened, no broadcast was ever sent.
  expect(resend.broadcastSend).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('ordinary briefs', () => {
  it('a calm brief costs nothing: no Supabase, no Resend, no log line', async () => {
    useDb();
    expect(await handlePublishedBrief(calm())).toEqual({ outcome: 'none' });
    expect(supabaseMocks.getSupabaseAdmin).not.toHaveBeenCalled();
    expect(db.calls).toEqual([]);
    expect(resend.ctor).not.toHaveBeenCalled();
    expect(logLines()).toEqual([]);
  });

  it('a one-hub ground stop (disrupted) does not fire, and logs the near miss', async () => {
    useDb();
    expect(await handlePublishedBrief(briefFrom('hub-ground-stop'))).toEqual({ outcome: 'none' });
    expect(db.calls).toEqual([]);
    expect(logLines()).toEqual(['major-event: none brief=9001 tone=disrupted']);
  });
});

describe('a new nationwide event', () => {
  it('records the event and emails the owner once, with the posts, the key per event, level and brief, and the brief time', async () => {
    useDb();
    const brief = nationwide();
    const result = await handlePublishedBrief(brief);
    expect(result).toEqual({ outcome: 'sent', eventId: 1000, level: 'nationwide', resendId: 're_msg_1', draft: 'missing' });
    const [row] = events();
    expect(row).toMatchObject({
      id: 1000, started_at: '2026-11-13T22:20:00.000Z', last_seen_at: '2026-11-13T22:20:00.000Z', level: 'nationwide',
      first_brief_id: 9001, last_brief_id: 9001, emailed_level: 'nationwide', resend_id: 're_msg_1',
    });
    expect(row.reasons).toEqual([expect.objectContaining({ rule: 'nationwide', factIds: ['air.normal'] })]);
    expect(Date.parse(row.emailed_at)).toBeGreaterThan(0);

    expect(resend.ctor).toHaveBeenCalledWith('re_test_key');
    expect(resend.send).toHaveBeenCalledTimes(1);
    const [payload, options] = resend.send.mock.calls[0];
    expect(payload.from).toBe(EVENT_ALERT_FROM);
    expect(payload.to).toEqual([DEFAULT_EVENT_ALERT_TO]);
    expect(payload.subject).toBe('The Blue Board: nationwide United disruption, posts ready');
    expect(payload.text).toContain(buildEventPosts(brief).short);
    expect(payload.text).toContain('Brief published Nov 13, 2:20 PM PT');
    expect(payload.text).toContain('Subscriber alert: no draft was made, because RESEND_ALERTS_SEGMENT_ID and EMAIL_POSTAL_ADDRESS are not set.');
    expect(payload.html).toContain('<pre style=');
    expect(options.idempotencyKey).toBe('major-event/1000/nationwide/brief-9001');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(resend.create).not.toHaveBeenCalled();
    expect(logLines()).toEqual(['major-event: sent event=1000 level=nationwide brief=9001 resend_id=re_msg_1 draft=missing']);
  });

  it('later matching briefs in the same event move last_seen and send nothing more', async () => {
    useDb();
    await handlePublishedBrief(nationwide({ id: 1, at: T0 }));
    const second = await handlePublishedBrief(nationwide({ id: 2, at: T0 + 10 * MIN }));
    expect(second).toEqual({ outcome: 'seen', eventId: 1000, level: 'nationwide' });
    expect(events()).toHaveLength(1);
    expect(events()[0]).toMatchObject({ started_at: new Date(T0).toISOString(), last_seen_at: new Date(T0 + 10 * MIN).toISOString(), first_brief_id: 1, last_brief_id: 2 });
    expect(resend.send).toHaveBeenCalledTimes(1);
    expect(logLines()[1]).toBe('major-event: seen event=1000 level=nationwide brief=2 (emailed at nationwide)');
  });

  it('recipients: EVENT_ALERT_TO, else SUPPORT_ALERT_TO, else the public contact address', async () => {
    expect(eventAlertRecipients()).toEqual([DEFAULT_EVENT_ALERT_TO]);
    vi.stubEnv('SUPPORT_ALERT_TO', 'support@example.test');
    expect(eventAlertRecipients()).toEqual(['support@example.test']);
    vi.stubEnv('EVENT_ALERT_TO', ' a@example.test, b@example.test, ');
    expect(eventAlertRecipients()).toEqual(['a@example.test', 'b@example.test']);
    useDb();
    await handlePublishedBrief(nationwide());
    expect(resend.send.mock.calls[0][0].to).toEqual(['a@example.test', 'b@example.test']);
    vi.stubEnv('EVENT_ALERT_TO', ' , ');
    expect(eventAlertRecipients()).toEqual(['support@example.test']);
  });
});

describe('levels', () => {
  it('multi-hub, then nationwide: exactly one more email, the level raised; a later multi-hub brief sends nothing', async () => {
    useDb();
    expect(await handlePublishedBrief(multiHub({ id: 1, at: T0 }))).toMatchObject({ outcome: 'sent', level: 'multi-hub' });
    expect(await handlePublishedBrief(multiHub({ id: 2, at: T0 + 10 * MIN }))).toMatchObject({ outcome: 'seen', level: 'multi-hub' });
    expect(await handlePublishedBrief(nationwide({ id: 3, at: T0 + 20 * MIN }))).toMatchObject({ outcome: 'sent', level: 'nationwide' });
    expect(await handlePublishedBrief(multiHub({ id: 4, at: T0 + 30 * MIN }))).toMatchObject({ outcome: 'seen', level: 'nationwide' });
    expect(await handlePublishedBrief(nationwide({ id: 5, at: T0 + 40 * MIN }))).toMatchObject({ outcome: 'seen', level: 'nationwide' });

    expect(resend.send.mock.calls.map(([, o]) => o.idempotencyKey)).toEqual(['major-event/1000/multi-hub/brief-1', 'major-event/1000/nationwide/brief-3']);
    expect(resend.send.mock.calls[1][0].subject).toBe('The Blue Board: United disruption now nationwide, posts ready');
    expect(resend.send.mock.calls[1][0].text).toContain('You were emailed about this event at the multi-hub level; it is now nationwide.');
    expect(events()).toHaveLength(1);
    expect(events()[0]).toMatchObject({ level: 'nationwide', emailed_level: 'nationwide', first_brief_id: 1, last_brief_id: 5 });
    expect(events()[0].reasons[0].rule).toBe('nationwide');
  });
});

describe('the 36-hour rule', () => {
  it('an event that started under 36 hours ago is the same event; after that a new one starts and emails again', async () => {
    useDb({ tables: { major_events: [{ id: 7, started_at: new Date(T0 - EVENT_WINDOW_MS + MIN).toISOString(), last_seen_at: new Date(T0 - MIN).toISOString(), level: 'nationwide', first_brief_id: 1, last_brief_id: 2, reasons: [], emailed_level: 'nationwide', emailed_at: new Date(T0 - EVENT_WINDOW_MS).toISOString(), resend_id: 're_old', broadcast_draft_id: null }] } });
    expect(await handlePublishedBrief(nationwide({ id: 3 }))).toMatchObject({ outcome: 'seen', eventId: 7 });
    expect(resend.send).not.toHaveBeenCalled();

    useDb({ tables: { major_events: [{ id: 7, started_at: new Date(T0 - EVENT_WINDOW_MS - MIN).toISOString(), last_seen_at: new Date(T0 - MIN).toISOString(), level: 'nationwide', first_brief_id: 1, last_brief_id: 2, reasons: [], emailed_level: 'nationwide', emailed_at: null, resend_id: 're_old', broadcast_draft_id: null }] } });
    expect(await handlePublishedBrief(nationwide({ id: 3 }))).toMatchObject({ outcome: 'sent', eventId: 1000 });
    expect(events().map((e) => e.id)).toEqual([7, 1000]);
    expect(resend.send.mock.calls[0][1].idempotencyKey).toBe('major-event/1000/nationwide/brief-3');
  });
});

describe('failures and retries', () => {
  it('a failed send leaves emailed_level unset, and the next matching brief retries under its own key', async () => {
    useDb();
    resend.send.mockResolvedValueOnce({ data: null, error: { name: 'internal_server_error', statusCode: 500, message: 'oops' }, headers: null });
    expect(await handlePublishedBrief(nationwide({ id: 1 }))).toEqual({ outcome: 'failed', reason: 'internal_server_error 500: oops', eventId: 1000 });
    expect(events()[0].emailed_level ?? null).toBeNull();
    expect(console.warn.mock.calls.map((a) => a.join(' '))).toEqual(['major-event: failed (internal_server_error 500: oops) event=1000 level=nationwide brief=1']);

    expect(await handlePublishedBrief(nationwide({ id: 2, at: T0 + 10 * MIN }))).toMatchObject({ outcome: 'sent', eventId: 1000 });
    expect(resend.send.mock.calls.map(([, o]) => o.idempotencyKey)).toEqual(['major-event/1000/nationwide/brief-1', 'major-event/1000/nationwide/brief-2']);
    expect(events()[0].emailed_level).toBe('nationwide');
  });

  it('a retry from a brief below the event\'s level says why the event is at its level', async () => {
    useDb();
    resend.send.mockResolvedValueOnce({ data: null, error: { name: 'internal_server_error', statusCode: 500, message: 'oops' }, headers: null });
    expect(await handlePublishedBrief(nationwide({ id: 1 }))).toMatchObject({ outcome: 'failed' });
    expect(await handlePublishedBrief(multiHub({ id: 2, at: T0 + 10 * MIN }))).toMatchObject({ outcome: 'sent', level: 'nationwide' });
    const [payload, options] = resend.send.mock.calls[1];
    expect(options.idempotencyKey).toBe('major-event/1000/nationwide/brief-2');
    expect(payload.text.split('\n')[0]).toMatch(/^What fired: nationwide\. Far fewer United flights are in the air than usual/);
  });

  it('a reused key is never taken as proof of a send: nothing is recorded and the next matching brief sends', async () => {
    useDb();
    resend.send.mockResolvedValueOnce({ data: null, error: { name: 'invalid_idempotent_request', statusCode: 409, message: 'x' }, headers: null });
    expect(await handlePublishedBrief(nationwide({ id: 1 }))).toMatchObject({ outcome: 'skipped', reason: 'duplicate idempotency key: invalid_idempotent_request', eventId: 1000 });
    expect(events()[0].emailed_level ?? null).toBeNull();
    expect(await handlePublishedBrief(nationwide({ id: 2, at: T0 + 10 * MIN }))).toMatchObject({ outcome: 'sent', level: 'nationwide' });
    expect(resend.send).toHaveBeenCalledTimes(2);
    expect(resend.send.mock.calls[1][1].idempotencyKey).toBe('major-event/1000/nationwide/brief-2');
    expect(events()[0]).toMatchObject({ emailed_level: 'nationwide' });
  });

  it('a request with the key still in flight is left to record itself', async () => {
    useDb();
    resend.send.mockResolvedValueOnce({ data: null, error: { name: 'concurrent_idempotent_requests', statusCode: 409, message: 'x' }, headers: null });
    expect(await handlePublishedBrief(nationwide({ id: 1 }))).toMatchObject({ outcome: 'skipped', reason: 'duplicate idempotency key: concurrent_idempotent_requests' });
    expect(events()[0].emailed_level ?? null).toBeNull();
  });

  it('the same brief handled twice reuses the event it started (unique first_brief_id)', async () => {
    useDb({
      tables: { major_events: [{ id: 5, started_at: new Date(T0 - 40 * 60 * MIN).toISOString(), last_seen_at: new Date(T0 - 40 * 60 * MIN).toISOString(), level: 'nationwide', first_brief_id: 9001, last_brief_id: 9001, reasons: [], emailed_level: 'nationwide', emailed_at: null, resend_id: null, broadcast_draft_id: null }] },
      failures: { 'major_events.insert': { code: '23505', message: 'duplicate key value violates unique constraint "major_events_first_brief_id_key"' } },
    });
    expect(await handlePublishedBrief(nationwide({ id: 9001 }))).toMatchObject({ outcome: 'seen', eventId: 5 });
  });

  it('table missing (sql/026 not applied): sends nothing, one line naming the migration', async () => {
    useDb({ failures: { 'major_events.select': { code: '42P01', message: 'relation "public.major_events" does not exist' } } });
    expect(await handlePublishedBrief(nationwide())).toEqual({ outcome: 'skipped', reason: 'sql/026_major_events.sql is not applied: major_events is missing' });
    expect(resend.ctor).not.toHaveBeenCalled();
    expect(logLines()).toHaveLength(1);
    expect(logLines()[0]).toMatch(/^major-event: skipped \(sql\/026_major_events\.sql is not applied/);
    useDb({ failures: { 'major_events.select': { code: 'PGRST205', message: "Could not find the table 'public.major_events' in the schema cache" } } });
    expect(await handlePublishedBrief(nationwide())).toMatchObject({ outcome: 'skipped', reason: expect.stringContaining('sql/026') });
  });

  it('EVENT_ALERT off, or no RESEND_API_KEY: nothing read, written or sent', async () => {
    useDb();
    for (const off of ['0', 'off', 'FALSE', 'no']) {
      vi.stubEnv('EVENT_ALERT', off);
      expect(eventAlertSwitchedOff()).toBe(true);
      expect(await handlePublishedBrief(nationwide())).toEqual({ outcome: 'skipped', reason: 'EVENT_ALERT is off' });
    }
    vi.stubEnv('EVENT_ALERT', '1');
    expect(eventAlertSwitchedOff()).toBe(false);
    vi.stubEnv('RESEND_API_KEY', '');
    expect(await handlePublishedBrief(nationwide())).toEqual({ outcome: 'skipped', reason: 'no RESEND_API_KEY' });
    expect(db.calls).toEqual([]);
    expect(resend.ctor).not.toHaveBeenCalled();
  });

  it('no Supabase: skipped', async () => {
    supabaseMocks.getSupabaseAdmin.mockResolvedValue(null);
    expect(await handlePublishedBrief(nationwide())).toMatchObject({ outcome: 'skipped', reason: 'supabase not configured' });
  });

  it('never rejects: a throwing Supabase seam, a throwing Resend constructor, a rejected send', async () => {
    supabaseMocks.getSupabaseAdmin.mockRejectedValueOnce(new Error('pool exhausted'));
    expect(await handlePublishedBrief(nationwide())).toEqual({ outcome: 'failed', reason: 'threw: pool exhausted' });
    useDb();
    resend.ctor.mockImplementationOnce(function () { throw new Error('bad key format'); });
    expect(await handlePublishedBrief(nationwide({ id: 1 }))).toMatchObject({ outcome: 'failed', reason: 'threw: bad key format' });
    resend.send.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await handlePublishedBrief(nationwide({ id: 2 }))).toMatchObject({ outcome: 'failed', reason: 'threw: socket hang up' });
    expect(await handlePublishedBrief(null)).toEqual({ outcome: 'none' });
  });

  it('a query or a send that never answers is abandoned inside the budget', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // A Supabase client whose every query hangs.
    const hanging = { then() {}, select() { return hanging; }, gte() { return hanging; }, order() { return hanging; }, limit() { return hanging; } };
    supabaseMocks.getSupabaseAdmin.mockResolvedValue({ from: () => hanging });
    let result = null;
    const task = handlePublishedBrief(nationwide()).then((r) => { result = r; });
    await vi.advanceTimersByTimeAsync(3000);
    await task;
    expect(result).toEqual({ outcome: 'failed', reason: 'read timed out' });

    useDb();
    let signal;
    resend.send.mockImplementation((_p, options) => { signal = options.signal; return new Promise(() => {}); });
    result = null;
    const task2 = handlePublishedBrief(nationwide()).then((r) => { result = r; });
    await vi.advanceTimersByTimeAsync(5000);
    await task2;
    expect(result).toMatchObject({ outcome: 'failed', reason: expect.stringMatching(/^timed out after \d+ms$/) });
    expect(signal.aborted).toBe(true);
    expect(events()[0].emailed_level ?? null).toBeNull();
  });

  it('does not start with no time left before the function deadline', async () => {
    useDb();
    expect(await handlePublishedBrief(nationwide(), { deadlineMs: Date.now() + 400 })).toEqual({ outcome: 'failed', reason: 'no time left before the function deadline' });
    expect(db.calls).toEqual([]);
  });

  it('queueMajorEventCheck returns the running task and never throws', async () => {
    useDb();
    const task = queueMajorEventCheck(nationwide(), { deadlineMs: Date.now() + 120_000 });
    expect(await task).toMatchObject({ outcome: 'sent' });
  });
});

describe('the subscriber draft', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_ALERTS_SEGMENT_ID', 'seg_alerts_1');
    vi.stubEnv('EMAIL_POSTAL_ADDRESS', 'The Blue Board, PO Box 1, Chicago, IL 60601');
  });

  it('with both settings: one DRAFT to the segment, with the footer, its id stored and named in the owner email', async () => {
    useDb();
    expect(subscriberDraftMissing()).toEqual([]);
    expect(await handlePublishedBrief(nationwide())).toMatchObject({ outcome: 'sent', draft: 'created' });
    expect(resend.create).toHaveBeenCalledTimes(1);
    const [payload, options] = resend.create.mock.calls[0];
    expect(payload).toMatchObject({ segmentId: 'seg_alerts_1', from: SUBSCRIBER_DRAFT_FROM, send: false });
    expect(payload.subject).toBe('United right now: Far fewer United flights are in the air than usual right now');
    expect(payload).not.toHaveProperty('audienceId');
    expect(payload).not.toHaveProperty('scheduledAt');
    expect(payload.html).toContain('{{{RESEND_UNSUBSCRIBE_URL}}}');
    expect(payload.html).toContain('The Blue Board, PO Box 1, Chicago, IL 60601');
    expect(options).not.toHaveProperty('idempotencyKey');
    expect(events()[0].broadcast_draft_id).toBe('bc_draft_1');
    const owner = resend.send.mock.calls[0][0];
    expect(owner.text).toContain('a draft broadcast is in Resend (id bc_draft_1). It is a DRAFT and nothing has been sent');
    // Stored before the owner email went out.
    const draftWrite = db.calls.findIndex((c) => c.op === 'update' && c.payload?.broadcast_draft_id === 'bc_draft_1');
    const emailWrite = db.calls.findIndex((c) => c.op === 'update' && c.payload?.emailed_level);
    expect(draftWrite).toBeGreaterThan(-1);
    expect(draftWrite).toBeLessThan(emailWrite);
  });

  it('once per event: the level-rise email and a retry reuse the stored draft', async () => {
    useDb();
    await handlePublishedBrief(multiHub({ id: 1 }));
    resend.send.mockResolvedValueOnce({ data: null, error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'slow down' }, headers: null });
    expect(await handlePublishedBrief(nationwide({ id: 2, at: T0 + 10 * MIN }))).toMatchObject({ outcome: 'failed' });
    expect(await handlePublishedBrief(nationwide({ id: 3, at: T0 + 20 * MIN }))).toMatchObject({ outcome: 'sent', draft: 'exists' });
    expect(resend.create).toHaveBeenCalledTimes(1);
    expect(resend.send.mock.calls.at(-1)[0].text).toContain('the draft broadcast made for this event earlier (id bc_draft_1) is in Resend');
  });

  it('either setting missing: no draft, and the owner email says which', async () => {
    for (const [name, other] of [['RESEND_ALERTS_SEGMENT_ID', 'EMAIL_POSTAL_ADDRESS'], ['EMAIL_POSTAL_ADDRESS', 'RESEND_ALERTS_SEGMENT_ID']]) {
      vi.stubEnv('RESEND_ALERTS_SEGMENT_ID', 'seg_alerts_1');
      vi.stubEnv('EMAIL_POSTAL_ADDRESS', 'PO Box 1');
      vi.stubEnv(name, '  ');
      useDb();
      resend.send.mockClear();
      expect(subscriberDraftMissing()).toEqual([name]);
      expect(await handlePublishedBrief(nationwide())).toMatchObject({ outcome: 'sent', draft: 'missing' });
      expect(resend.send.mock.calls[0][0].text).toContain(`Subscriber alert: no draft was made, because ${name} is not set.`);
      expect(other).not.toBe(name);
    }
    expect(resend.create).not.toHaveBeenCalled();
  });

  it('a failed draft does not stop the owner email, which says so', async () => {
    useDb();
    resend.create.mockResolvedValueOnce({ data: null, error: { name: 'validation_error', statusCode: 422, message: 'bad segment' }, headers: null });
    expect(await handlePublishedBrief(nationwide())).toMatchObject({ outcome: 'sent', draft: 'failed' });
    expect(resend.send.mock.calls[0][0].text).toContain('Subscriber alert: no draft was made: creating it in Resend failed (validation_error 422). Nothing was sent to subscribers.');
    expect(events()[0].broadcast_draft_id ?? null).toBeNull();
  });
});

describe('sendOwnerEmail', () => {
  it('sends without an idempotency key when none is given (the test email), bounded, never rejects', async () => {
    const result = await sendOwnerEmail({ subject: 's', text: 't', html: '<p>h</p>' }, { apiKey: 're_test_key', budgetMs: 4000 });
    expect(result).toEqual({ ok: true, id: 're_msg_1' });
    expect(resend.send.mock.calls[0][1]).not.toHaveProperty('idempotencyKey');
    expect(await sendOwnerEmail({ subject: 's', text: 't', html: 'h' }, { apiKey: 're_test_key', budgetMs: 0 })).toEqual({ ok: false, reason: 'no time left before the function deadline' });
  });
});

describe('no code path sends a broadcast', () => {
  const NEEDLE = ['broadcasts', 'send'].join('.');
  const FILES = [
    'api/_major-event.ts', 'api/event-post.ts', 'api/cron/brief.ts',
    'src/lib/major-event.js', 'src/lib/event-post.js', 'src/lib/event-alert.js', 'scripts/event-post.mjs',
  ];
  it(`none of the new files contains "${NEEDLE}", or a create that sends or schedules`, () => {
    for (const file of FILES) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      expect(source.includes(NEEDLE), file).toBe(false);
      expect(/\bsend\s*:\s*true\b/.test(source), file).toBe(false);
      expect(/scheduledAt/.test(source), file).toBe(false);
    }
  });
});
