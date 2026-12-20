// The snapshot table is the only I/O. Its fake deliberately has no write methods.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler, { __resetRecoveryBoardForTests } from '../api/recovery-board.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';
import { dataAgeSeverity } from '../src/lib/data-age.js';
import { rankRecoveryOptions } from '../src/lib/recovery-options.js';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { scheduleSnapshotKey } from '../src/lib/hub-board.js';
import { NOW_SEC, ORD_DAY_START, ORD_TOMORROW_START, cst, makeRow } from './fixtures/hub-board-board.js';

const db = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('../api/_schedule-snapshots.js', async importActual => ({
  ...await importActual(), getSupabaseAdmin: async () => db,
}));

const now = NOW_SEC * 1000;
const iso = ms => new Date(ms).toISOString();
const today = scheduleSnapshotKey('ORD', ORD_DAY_START);
const tomorrow = scheduleSnapshotKey('ORD', ORD_TOMORROW_START);
const rows = new Map();
const reads = [];
const snapshot = (key, flights = [], extra = {}) => ({
  cache_key: key, refreshed_at: iso(Date.now() - 120000), expires_at: iso(Date.now() + 86400000),
  payload: { flights, ...extra },
});
const flight = (ident, props) => makeRow({ ident, sched: cst('17:00'), ...props });

async function request(to = 'LGA', overrides = {}) {
  const res = {
    headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; },
  };
  await handler({ method: 'GET', headers: {}, query: { to }, ...overrides }, res);
  return res;
}

beforeEach(() => {
  vi.useFakeTimers({ now });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('unexpected provider call'); }));
  __resetRecoveryBoardForTests();
  __resetRateLimitersForTests();
  reads.length = 0;
  rows.clear();
  db.from.mockReset().mockImplementation(table => {
    const read = { table };
    reads.push(read);
    return {
      select(columns) { read.columns = columns; return this; },
      in(field, keys) { read.field = field; read.keys = keys; return this; },
      gt(field, threshold) { read[field] = threshold; return this; },
      async abortSignal(signal) {
        read.signal = signal;
        const data = read.keys.map(key => rows.get(key)).filter(row =>
          row && row.expires_at > read.expires_at && row.refreshed_at > read.refreshed_at);
        return { data: data.map(({ payload, ...r }) => read.columns.includes('payload') ? { ...r, payload } : r) };
      },
    };
  });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('cached United recovery boards', () => {
  it('serves only matching UA departures, preserves conflicts and works with the actual ranker', async () => {
    const tracked = flight('UA7');
    tracked._source.track = { airborneAt: now - 5000, location: 'secret' };
    const synthetic = flight('UA8');
    synthetic._source.liveFeedFallback = true;
    const foreign = flight('UA9');
    foreign.airport.origin.code.iata = 'IAH';
    rows.set(today, snapshot(today, [
      flight('UA123', { reg: 'SECRET' }), flight('UA4', { dest: 'BOS' }), flight('DL123'),
      flight('UA6'), flight('UA6', { text: 'canceled', generic: 'canceled' }), tracked, synthetic,
      { ...flight('UA8'), cancelled: true }, { ...flight('UA7'), diverted: true },
      foreign, flight('UA11', { sched: ORD_TOMORROW_START + 60 }),
    ], { meta: { generatedAt: NOW_SEC - 360, raw: 'SECRET' } }));
    rows.set(tomorrow, snapshot(tomorrow));
    const res = await request('lga');
    expect(res.code).toBe(200);
    expect(res.headers['Cache-Control']).toContain('s-maxage=60');
    expect(res.body.partial).toBe(true);
    const { boards } = res.body;
    expect(boards).toHaveLength(2);
    expect(boards[0]).toMatchObject({
      day: 0, dayStartSec: ORD_DAY_START, fetchedAt: now - 360000,
      hub: 'ORD', dir: 'departures', stale: false, partial: false, degraded: false,
    });
    expect(boards[1]).toMatchObject({ rows: [], day: 1, fetchedAt: now - 120000 });
    expect(boards[0].rows).toHaveLength(7);
    expect(JSON.stringify(boards)).not.toMatch(/secret|aircraft|registration|rawProviderBlob|timeSource/i);
    const conn = {
      hub: 'ORD',
      inbound: { td: { origin: { iata: 'DEN' }, destination: { iata: 'ORD' }, arrival: { gate: { estimated: iso(now + 300000) } } } },
      outbound: { td: { origin: { iata: 'ORD' }, destination: { iata: 'LGA' }, departure: { gate: { scheduled: iso(now + 600000) } } } },
    };
    const { options } = rankRecoveryOptions({ conn, boards, nowMs: now });
    expect(options).toEqual([expect.objectContaining({
      flight: 'UA123', href: '/flight/UA123?from=ORD&to=LGA&date=2026-11-10', gate: 'C18', terminal: '1',
    })]);
  });

  it('shares the same fixed reads across destinations, then reloads only changed boards', async () => {
    const keys = ['ORD', 'DEN', 'EWR', 'IAD', 'LAX', 'SFO', 'IAH'].flatMap(hub =>
      [0, 1].map(day => scheduleSnapshotKey(hub, getStartOfHubDay(hub, day))));
    for (const key of keys) rows.set(key, snapshot(key));
    rows.set(today, snapshot(today, [flight('UA4', { dest: 'BOS' })]));
    const [a, b] = await Promise.all([request(), request('BOS')]);
    expect(a.body.partial).toBe(false);
    expect(a.body.boards).toHaveLength(14);
    expect(a.body.boards[0].rows).toEqual([]);
    expect(b.body.boards[0].rows).toHaveLength(1);
    expect(reads.flatMap(r => r.keys).sort()).toEqual(keys.sort());
    expect(reads.length).toBeLessThanOrEqual(4);
    for (const read of reads) {
      expect(read).toMatchObject({ table: 'schedule_snapshots', field: 'cache_key', expires_at: iso(now), refreshed_at: iso(now - 21600000) });
      expect(read.signal).toBeInstanceOf(AbortSignal);
    }
    reads.length = 0;
    await request('PDX');
    expect(reads).toHaveLength(0);
    vi.advanceTimersByTime(301000);
    rows.set(today, { ...snapshot(today, [flight('UA1')]), refreshed_at: iso(now + 60000) });
    expect((await request()).body.boards[0].rows).toHaveLength(1);
    expect(reads.filter(r => r.columns.includes('payload')).flatMap(r => r.keys)).toEqual([today]);
  });

  it('omits expired, unreadable and deferred sources and flags aging or incomplete snapshots', async () => {
    rows.set(today, snapshot(today, [], { meta: { providerDeferred: true } }));
    rows.set(tomorrow, { ...snapshot(tomorrow), refreshed_at: 'unparseable' });
    const den = scheduleSnapshotKey('DEN', getStartOfHubDay('DEN', 0));
    const later = scheduleSnapshotKey('DEN', getStartOfHubDay('DEN', 1));
    rows.set(den, { ...snapshot(den), expires_at: iso(now - 1) });
    rows.set(later, snapshot(later, [], { meta: { generatedAt: NOW_SEC - 4800, pagesFailed: 1 } }));
    const { body } = await request();
    expect(body.partial).toBe(true);
    expect(body.boards).toEqual([expect.objectContaining({
      hub: 'DEN', day: 1, stale: true, partial: true, degraded: true, fetchedAt: now - 4800000,
    })]);
  });

  it('expires at the earlier of generation and storage age, including warm index and CDN hits', async () => {
    const sixHours = 21600000;
    expect(dataAgeSeverity(sixHours / 1000)).toBe('stale');
    expect(dataAgeSeverity(sixHours / 1000 - 1)).toBe('aging');
    const older = iso(now - sixHours);
    const den = scheduleSnapshotKey('DEN', getStartOfHubDay('DEN', 0));
    rows.set(den, { ...snapshot(den), refreshed_at: older });
    rows.set(today, snapshot(today, [], { meta: { generatedAt: older } }));
    const observed = now - sixHours + 20250;
    rows.set(tomorrow, { ...snapshot(tomorrow, [], { meta: { generatedAt: NOW_SEC } }), refreshed_at: iso(observed) });
    const first = await request();
    expect(first.body.partial).toBe(true);
    expect(first.body.boards).toEqual([expect.objectContaining({
      day: 1, fetchedAt: observed, meta: { generatedAt: observed / 1000 }, stale: true,
    })]);
    expect(first.headers['Cache-Control']).toBe('public, s-maxage=20');
    vi.advanceTimersByTime(20250);
    expect((await request()).body).toEqual({ boards: [], partial: true });
  });

  it('aborts a stalled batch without discarding other hubs', async () => {
    const sfo = scheduleSnapshotKey('SFO', getStartOfHubDay('SFO', 0));
    rows.set(sfo, snapshot(sfo));
    let signal;
    db.from.mockImplementationOnce(() => ({
      select() { return this; }, in() { return this; }, gt() { return this; },
      abortSignal(s) { signal = s; return new Promise(() => {}); },
    }));
    const pending = request();
    await vi.advanceTimersByTimeAsync(3000);
    expect(signal.aborted).toBe(true);
    expect((await pending).body.boards.map(b => b.hub)).toEqual(['SFO']);
  });

  it('rejects invalid or repeated destinations and disallowed requests before database access', async () => {
    for (const [to, opts, code] of [
      ['LGA&from=DEN', {}, 400], [['LGA', 'SEA'], {}, 400], ['LGA', { method: 'POST' }, 405],
      ['LGA', { headers: { origin: 'https://fake.example' } }, 403],
    ]) {
      const res = await request(to, opts);
      expect(res.code).toBe(code);
      expect(res.headers['Cache-Control']).toBe('no-store');
    }
    let res;
    for (let i = 0; i < 21; i++) res = await request('bad!');
    expect(res.code).toBe(429);
    expect(db.from).not.toHaveBeenCalled();
  });
});

it('rolls each hub at its own midnight even within the warm memo lifetime', async () => {
  vi.setSystemTime(ORD_TOMORROW_START * 1000 - 10000);
  const sfo = scheduleSnapshotKey('SFO', getStartOfHubDay('SFO', 0));
  rows.set(sfo, snapshot(sfo));
  rows.set(today, snapshot(today));
  rows.set(tomorrow, snapshot(tomorrow));
  const before = (await request()).body.boards;
  expect(before.find(b => b.hub === 'ORD' && b.day === 0).dayStartSec).toBe(ORD_DAY_START);
  vi.advanceTimersByTime(20000);
  const after = (await request()).body.boards;
  expect(after.filter(b => b.hub === 'ORD')).toEqual([expect.objectContaining({ day: 0, dayStartSec: ORD_TOMORROW_START })]);
  expect(after.find(b => b.hub === 'SFO').dayStartSec).toBe(before.find(b => b.hub === 'SFO').dayStartSec);
});
