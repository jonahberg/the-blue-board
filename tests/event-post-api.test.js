// POST /api/event-post (api/event-post.ts): the owner's manual test and draft of the major-event
// alert. Supabase is the in-memory fake; Resend is mocked. Nothing reaches the network.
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

import handler, { NO_BRIEF_NOTE } from '../api/event-post.js';
import { DEFAULT_EVENT_ALERT_TO, EVENT_ALERT_FROM } from '../api/_major-event.js';
import { __resetBriefStoreForTests } from '../api/_brief-store.js';
import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { buildTemplateBrief } from '../src/lib/brief-template.js';
import { buildEventPosts } from '../src/lib/event-post.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
function storedRow(name, id = 77) {
  const fx = fixture(name);
  const facts = buildBriefFacts(fx.sources, { nowMs: Date.parse(fx.nowIso) }).facts;
  const t = buildTemplateBrief(facts);
  return JSON.parse(JSON.stringify({
    id, generated_at: fx.nowIso, checked_at: fx.nowIso, source: 'template', template_reason: 'model_timeout', tone: t.tone,
    headline: t.headline, items: t.items, traveler_note: t.traveler_note, headline_fact_ids: t.headline_fact_ids, facts, verifier: {},
  }));
}

let db;
function useDb(opts) {
  db = fakeSupabase(opts);
  supabaseMocks.getSupabaseAdmin.mockResolvedValue(db.client);
  return db;
}
function createRes() {
  return {
    statusCode: 200, headers: {}, body: null,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
  };
}
async function call({ method = 'POST', mode, auth = 'Bearer s3cret' } = {}) {
  const res = createRes();
  await handler({ method, query: mode === undefined ? {} : { mode }, headers: auth ? { authorization: auth } : {} }, res);
  return res;
}

beforeEach(() => {
  __resetBriefStoreForTests();
  vi.stubEnv('CRON_SECRET', 's3cret');
  vi.stubEnv('RESEND_API_KEY', 're_test_key');
  for (const name of ['EVENT_ALERT', 'EVENT_ALERT_TO', 'SUPPORT_ALERT_TO', 'RESEND_ALERTS_SEGMENT_ID', 'EMAIL_POSTAL_ADDRESS']) vi.stubEnv(name, '');
  supabaseMocks.getSupabaseAdmin.mockReset();
  supabaseMocks.getSupabaseAdmin.mockResolvedValue(null);
  resend.ctor.mockClear();
  for (const fn of [resend.send, resend.create, resend.broadcastSend]) fn.mockReset();
  resend.send.mockResolvedValue({ data: { id: 're_test_1' }, error: null, headers: null });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => { throw new Error(`unexpected fetch ${url}`); });
});

afterEach(() => {
  expect(resend.create).not.toHaveBeenCalled();
  expect(resend.broadcastSend).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('access', () => {
  it('reads the mode from the request URL, as production sends it', async () => {
    useDb({ tables: { ops_briefs: [storedRow('calm-afternoon')] } });
    const res = createRes();
    await handler({ method: 'POST', url: '/api/event-post?mode=draft', headers: { authorization: 'Bearer s3cret' } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.mode).toBe('draft');
  });

  it('POST only, with the cron secret, and a known mode; never cached', async () => {
    useDb({ tables: { ops_briefs: [storedRow('calm-afternoon')] } });
    expect((await call({ method: 'GET', mode: 'draft' })).statusCode).toBe(405);
    expect((await call({ mode: 'draft', auth: 'Bearer nope' })).statusCode).toBe(401);
    expect((await call({ mode: 'draft', auth: null })).statusCode).toBe(401);
    vi.stubEnv('CRON_SECRET', '');
    expect((await call({ mode: 'draft', auth: 'Bearer ' })).statusCode).toBe(401);
    vi.stubEnv('CRON_SECRET', 's3cret');
    const bad = await call({ mode: 'send' });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toEqual({ error: 'mode must be test or draft' });
    expect((await call({})).statusCode).toBe(400);
    expect(bad.headers['cache-control']).toBe('no-store');
    expect(db.calls).toEqual([]);
    expect(resend.send).not.toHaveBeenCalled();
  });
});

describe('?mode=draft', () => {
  it('returns the posts from the latest brief and whether it matches the rule, and emails nothing', async () => {
    const row = storedRow('nationwide-stop-2026-11-13');
    useDb({ tables: { ops_briefs: [storedRow('calm-afternoon', 76), row] } });
    const res = await call({ mode: 'draft' });
    expect(res.statusCode).toBe(200);
    const posts = buildEventPosts(row);
    expect(res.body).toEqual({
      status: 'ok', mode: 'draft', briefId: 77, generatedAt: row.generated_at, tone: 'disrupted',
      majorEvent: { level: 'nationwide', hubs: [], reasons: [expect.stringMatching(/^Far fewer United flights/)] },
      posts: { reddit: posts.reddit, short: posts.short, forum: posts.forum },
    });
    expect(resend.ctor).not.toHaveBeenCalled();
    expect(db.calls.filter((c) => c.table === 'major_events')).toEqual([]);
  });

  it('a calm brief has posts too, and no major event', async () => {
    useDb({ tables: { ops_briefs: [storedRow('calm-afternoon')] } });
    const res = await call({ mode: 'draft' });
    expect(res.body).toMatchObject({ status: 'ok', tone: 'calm', majorEvent: null });
    expect(res.body.posts.short.split(/\s+/).at(-1)).toBe('https://theblueboard.co/');
  });
});

describe('?mode=test', () => {
  it('emails the owner a labelled TEST from the latest brief, whatever its tone: no key, no event row, no draft', async () => {
    useDb({ tables: { ops_briefs: [storedRow('calm-afternoon')] } });
    const res = await call({ mode: 'test' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ status: 'sent', mode: 'test', briefId: 77, generatedAt: fixture('calm-afternoon').nowIso, tone: 'calm', resendId: 're_test_1' });
    expect(resend.send).toHaveBeenCalledTimes(1);
    const [payload, options] = resend.send.mock.calls[0];
    expect(payload.from).toBe(EVENT_ALERT_FROM);
    expect(payload.to).toEqual([DEFAULT_EVENT_ALERT_TO]);
    expect(payload.subject).toBe('[TEST] The Blue Board: event posts from the latest brief');
    expect(payload.text.split('\n')[0]).toMatch(/^TEST from POST \/api\/event-post\?mode=test\. Nothing fired/);
    expect(payload.text).toContain('----- Short post (');
    expect(options).not.toHaveProperty('idempotencyKey');
    expect(db.calls.filter((c) => c.table === 'major_events')).toEqual([]);
    // Each test sends: a second one is a second email.
    await call({ mode: 'test' });
    expect(resend.send).toHaveBeenCalledTimes(2);
  });

  it('follows EVENT_ALERT_TO and the switches of the real alert', async () => {
    useDb({ tables: { ops_briefs: [storedRow('calm-afternoon')] } });
    vi.stubEnv('EVENT_ALERT_TO', 'owner@example.test');
    await call({ mode: 'test' });
    expect(resend.send.mock.calls[0][0].to).toEqual(['owner@example.test']);
    vi.stubEnv('EVENT_ALERT', 'off');
    expect((await call({ mode: 'test' })).body).toEqual({ status: 'skipped', mode: 'test', reason: 'EVENT_ALERT is off' });
    vi.stubEnv('EVENT_ALERT', '');
    vi.stubEnv('RESEND_API_KEY', '');
    expect((await call({ mode: 'test' })).body).toEqual({ status: 'skipped', mode: 'test', reason: 'RESEND_API_KEY is not set' });
    expect(resend.send).toHaveBeenCalledTimes(1);
  });

  it('a failed send answers 502 with a fixed sentence; the detail stays in the log', async () => {
    useDb({ tables: { ops_briefs: [storedRow('calm-afternoon')] } });
    resend.send.mockResolvedValue({ data: null, error: { name: 'invalid_api_key', statusCode: 403, message: 'API key re_secret_abc is invalid' }, headers: null });
    const res = await call({ mode: 'test' });
    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ status: 'failed', mode: 'test', error: 'The test email was not sent. The function log has the reason.' });
    expect(JSON.stringify(res.body)).not.toMatch(/re_secret|invalid_api_key|403/);
    expect(console.warn.mock.calls.map((a) => a.join(' '))).toEqual(['event-post: test failed (invalid_api_key 403: API key re_secret_abc is invalid) brief=77']);
  });
});

describe('no brief, or none readable', () => {
  it('no brief yet: 200 no_brief, nothing sent', async () => {
    useDb();
    for (const mode of ['draft', 'test']) {
      const res = await call({ mode });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ status: 'no_brief', mode, note: NO_BRIEF_NOTE });
    }
    expect(resend.send).not.toHaveBeenCalled();
  });

  it('an unreadable store: 503 with a fixed sentence', async () => {
    useDb({ failures: { 'ops_briefs.select': { code: '42P01', message: 'relation "ops_briefs" does not exist' } } });
    const res = await call({ mode: 'test' });
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ status: 'unavailable', error: 'The latest brief could not be read.' });
    supabaseMocks.getSupabaseAdmin.mockResolvedValue(null);
    expect((await call({ mode: 'draft' })).statusCode).toBe(503);
    expect(resend.send).not.toHaveBeenCalled();
  });
});
