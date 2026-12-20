// What the flight-alert cron looks up, sends and stores, pinned (Dec 2026). Written against the live
// code before the change it guards, and passed there: four runs over subscriptions of every kind
// (a watch to pin, a pinned leg that departs and lands, a number that never resolves, finished
// watches, a mix). Nothing in the cron changes: every lookup, push and stored state, and the set
// of records, must stay exactly as it was.
//
// The real api/cron/watch-alerts.ts over a fake table and a fake /api/flight-times, with every
// socket refused before anything that could send is imported.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const network = await vi.hoisted(async () => import('./helpers/no-network.js'));

vi.mock('web-push', () => ({
  default: {
    setVapidDetails: vi.fn(),
    generateRequestDetails: vi.fn(),
    sendNotification: vi.fn(async () => { throw new Error('the real push library must not be reached here'); }),
  },
}));
vi.mock('../api/_cron-auth.js', () => ({ isAuthorizedCronRequest: vi.fn(() => true) }));
vi.mock('../api/_supabase.js', () => ({ getSupabase: vi.fn() }));
vi.mock('../api/_web-push.js', () => ({
  isPushConfigured: vi.fn(() => true),
  ensureVapidConfigured: vi.fn(() => true),
  getVapidPublicKey: vi.fn(() => 'BPublicKey'),
  sendPush: vi.fn(async () => ({ ok: true, statusCode: 201, gone: false })),
}));
vi.mock('../api/_airborne-samples.js', () => ({ recordAirborneSample: vi.fn(async () => ({ recorded: false, reason: 'test' })) }));
vi.mock('../api/_express-tails.js', () => ({ recordExpressTails: vi.fn(async () => ({ skipped: true })) }));
vi.mock('../api/_reg-sightings.js', () => ({ recordFeedSightings: vi.fn(async () => 0) }));

import subscribe from '../api/push-subscribe.js';
import cron from '../api/cron/watch-alerts.js';
import { getSupabase } from '../api/_supabase.js';
import { sendPush } from '../api/_web-push.js';
import { subscribeRequest, cronRequest, fakeTable, makeRes, serveFlightTimes } from './helpers/alerts-harness.js';

const H = 3600e3;
const MIN = 60e3;
const DAY = 24 * H;
const NOW = Date.parse('2026-12-12T15:00:00.000Z');
const DEP1 = Date.parse('2026-12-12T18:00:00.000Z'); // UA1 ORD→SFO
const DEP2 = Date.parse('2026-12-12T20:00:00.000Z'); // UA2 EWR→LAX, next to fly when first looked up
const DEP3 = Date.parse('2026-12-13T01:00:00.000Z'); // UA3 DEN→IAH
const iso = (ms) => new Date(ms).toISOString();

function leg(flight, depMs, origin, dest, tz, phase = 'scheduled') {
  const departed = phase === 'departed' || phase === 'landed';
  return {
    success: true, flight, status: phase === 'departed' ? 'en-route' : phase, cancelled: false, diverted: false,
    registration: 'N12345', aircraft: 'Boeing 737-900',
    origin: { iata: origin, gate: 'B1', tz }, destination: { iata: dest, gate: '', tz: 'America/Los_Angeles' },
    departure: { gate: { scheduled: iso(depMs), estimated: '', actual: departed ? iso(depMs + 6 * MIN) : '' }, takeoff: {} },
    arrival: { gate: { scheduled: iso(depMs + 240 * MIN), estimated: '', actual: phase === 'landed' ? iso(depMs + 235 * MIN) : '' }, landing: {} },
    source: 'schedule-cache',
  };
}
const finished = (flight, retiredMs) => ({
  flight, addedAt: iso(retiredMs - 3 * DAY), legDep: iso(retiredMs - 36 * H), legOrigin: 'ORD', legDest: 'SFO', legDate: '2026-12-01',
  phase: 'landed', lastStatus: 'landed', delayBucket: 0, terminalAt: iso(retiredMs - 3 * H), retired: true, retiredAt: iso(retiredMs),
});
const row = (id, watches, lastSeenMs, failed = 0) => ({
  id, endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, p256dh: 'p', auth: 'a', failed_count: failed, last_seen_at: iso(lastSeenMs), watches,
});

const ROWS = [
  row('pinned', [{ flight: 'UA1', addedAt: iso(NOW - DAY), legDep: iso(DEP1), legOrigin: 'ORD', legDest: 'SFO', legDate: '2026-12-12', phase: 'scheduled', lastStatus: 'scheduled', delayBucket: 0 }], NOW - DAY),
  row('fresh', [{ flight: 'UA2', addedAt: iso(NOW - H) }], NOW - H),
  row('unresolved', [{ flight: 'UA4444', addedAt: iso(NOW - 5 * DAY) }], NOW - 5 * DAY),
  row('finished-lately', [finished('UA5', NOW - 2 * DAY)], NOW - 3 * DAY),
  row('finished-long-ago', [finished('UA6', NOW - 10 * DAY), finished('UA7', NOW - 9 * DAY)], NOW - 12 * DAY),
  row('mixed', [finished('UA8', NOW - 10 * DAY), { flight: 'UA3', addedAt: iso(NOW - 12 * DAY), legDep: iso(DEP3), legOrigin: 'DEN', legDest: 'IAH', legDate: '2026-12-12', phase: 'scheduled', lastStatus: 'scheduled', delayBucket: 0 }], NOW - 12 * DAY),
];

/** The boards across the four runs: UA1 departs then lands, UA2 is scheduled, UA3 is late, UA4444 is never found. */
function boardsAt(run) {
  return (p) => {
    const f = p.get('flight');
    if (f === 'UA1') return leg('UA1', DEP1, 'ORD', 'SFO', 'America/Chicago', ['scheduled', 'departed', 'landed', 'landed'][run]);
    if (f === 'UA2') return leg('UA2', DEP2, 'EWR', 'LAX', 'America/New_York');
    if (f === 'UA3') return { ...leg('UA3', DEP3, 'DEN', 'IAH', 'America/Denver'), departure: { gate: { scheduled: iso(DEP3), estimated: iso(DEP3 + [0, 20, 45, 45][run] * MIN), actual: '' }, takeoff: {} } };
    return null;
  };
}

let db;
beforeEach(() => {
  vi.clearAllMocks();
  db = fakeTable();
  for (const r of ROWS) db.rows.set(r.endpoint, JSON.parse(JSON.stringify(r)));
  getSupabase.mockReturnValue(db.client);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test.supabase.co';
  process.env.FR24_EMPTY_RETRY_DELAY_MS = '0';
  process.env.FR24_EXPRESS_OPERATOR_FEED = '0';
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.FR24_EMPTY_RETRY_DELAY_MS;
  delete process.env.FR24_EXPRESS_OPERATOR_FEED;
  expect(network.refusedAttempts).toEqual([]);
});
afterAll(() => network.restoreNetwork());

describe('the alert cron, as it runs on the live site', () => {
  it('four runs: identical lookups, pushes, stored states and set of records', async () => {
    const runs = [];
    for (let run = 0; run < 4; run += 1) {
      vi.useFakeTimers({ toFake: ['Date'], now: [NOW, DEP1 + 20 * MIN, DEP1 + 4.5 * H, DEP1 + 5 * H][run] });
      const seen = serveFlightTimes(boardsAt(run));
      sendPush.mockClear();
      const before = db.ops.length;
      await cron(cronRequest(), makeRes());
      expect(seen.other).toEqual([]);
      expect(seen.feedReads).toBe(1);
      for (const p of seen.lookups) expect(p.get('officialFallback')).toBe('0');
      const ops = db.ops.slice(before);
      runs.push({
        lookups: seen.lookups.map((p) => p.toString()).sort(),
        pushes: sendPush.mock.calls.map(([target, m]) => [target.endpoint.split('/').pop(), m.title, m.tag, m.url]),
        updates: ops.filter((o) => o.op === 'update').map((o) => o.conds.find(([, col]) => col === 'id')[2]),
        deleted: ops.filter((o) => o.op === 'delete').map((o) => o.conds.find(([op]) => op === 'eq')[2]),
      });
    }

    const q = (flight, extra = '') => `flight=${flight}&officialFallback=0${extra}`;
    const dep1 = `&dep=${DEP1 / 1000}&from=ORD`;
    const dep2 = `&dep=${DEP2 / 1000}&from=EWR`;
    const dep3 = `&dep=${DEP3 / 1000}&from=DEN`;
    expect(runs.map((r) => r.lookups)).toEqual([
      [q('UA1', dep1), q('UA2'), q('UA3', dep3), q('UA4444')],
      [q('UA1', dep1), q('UA2', dep2), q('UA3', dep3), q('UA4444')],
      [q('UA1', dep1), q('UA2', dep2), q('UA3', dep3), q('UA4444')],
      [q('UA1', dep1), q('UA2', dep2), q('UA3', dep3), q('UA4444')],
    ]);
    expect(runs.map((r) => r.pushes)).toEqual([
      [],
      [['pinned', 'UA1 departed ORD', 'ua1-2026-12-12', '/flight/UA1?from=ORD&to=SFO&date=2026-12-12'],
        ['mixed', 'UA3 delayed 20 min', 'ua3-2026-12-12', '/flight/UA3?from=DEN&to=IAH&date=2026-12-12']],
      [['pinned', 'UA1 landed at SFO', 'ua1-2026-12-12', '/flight/UA1?from=ORD&to=SFO&date=2026-12-12'],
        ['mixed', 'UA3 delayed 45 min', 'ua3-2026-12-12', '/flight/UA3?from=DEN&to=IAH&date=2026-12-12']],
      [],
    ]);
    expect(runs.map((r) => r.updates)).toEqual([
      ['pinned', 'fresh', 'mixed'],
      ['pinned', 'mixed'],
      ['pinned', 'mixed'],
      [],
    ]);
    const stored = (id) => db.rows.get(`https://fcm.googleapis.com/fcm/send/${id}`)?.watches;
    expect(stored('fresh')[0]).toMatchObject({ legDep: iso(DEP2), legOrigin: 'EWR', phase: 'scheduled' });
    expect(stored('pinned')[0]).toMatchObject({ phase: 'landed', terminalAt: iso(DEP1 + 4.5 * H) });
    expect(stored('pinned')[0].retired).toBeUndefined();
    expect(stored('mixed')[1]).toMatchObject({ delayBucket: 30 });
    expect(stored('unresolved')).toEqual(ROWS[2].watches);
    expect(stored('finished-lately')).toEqual(ROWS[3].watches);
    // No record is ever deleted or added: the same set as before the first run.
    for (const r of runs) expect(r.deleted).toEqual([]);
    expect([...db.rows.values()].map((r) => r.id).sort()).toEqual(ROWS.map((r) => r.id).sort());
    expect(stored('finished-long-ago')).toEqual(ROWS[4].watches);
  });
});

describe('one opted-in connection warning', () => {
  const onward = DEP1 + 6 * H;
  const selected = {
    inbound: { flight: 'UA1', route: 'ORD→SFO', dep: DEP1 / 1000 },
    outbound: { flight: 'UA2', route: 'SFO→PDX', dep: onward / 1000 },
  };
  const post = async (connections = [selected]) => {
    const req = subscribeRequest([{ flight: 'UA1' }, { flight: 'UA2' }]);
    req.body.connections = connections;
    const res = makeRes();
    await subscribe(req, res);
    return res;
  };
  const run = () => cron(cronRequest(), makeRes());
  let a, b;
  beforeEach(async () => {
    db.rows.clear();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    a = { ...leg('UA1', DEP1, 'ORD', 'SFO', 'America/Chicago'), boardUpdatedAt: NOW };
    b = { ...leg('UA2', onward, 'SFO', 'PDX', 'America/Los_Angeles'), boardUpdatedAt: NOW };
    expect((await post())._json.connections).toBe(1);
    const seen = serveFlightTimes(p => p.get('flight') === 'UA1' ? a : b);
    await run();
    expect(seen.lookups.map(p => p.get('dep'))).toEqual([String(DEP1 / 1000), String(onward / 1000)]);
    expect(sendPush).not.toHaveBeenCalled();
    a.arrival.gate.estimated = iso(onward - 20 * MIN);
  });

  it('requires fresh connecting gates even if the other two ends are newer', async () => {
    const old = NOW - 16 * MIN;
    a.gateUpdatedAt = { arrival: old, departure: NOW };
    b.gateUpdatedAt = { departure: NOW, arrival: NOW };
    await run();
    expect(sendPush).not.toHaveBeenCalled();
    a.boardUpdatedAt = b.boardUpdatedAt = old;
    a.gateUpdatedAt = { arrival: NOW, departure: old };
    b.gateUpdatedAt = { departure: NOW, arrival: old };
    await run();
    expect(sendPush).toHaveBeenCalledTimes(1);
  });

  it('uses the scheduled gap when the first fresh pair already shows lost time', async () => {
    db.rows.clear();
    await post();
    await run();
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0][1].title).toBe('SFO connection at risk');
  });

  it('claims once even across simultaneous runs, an ambiguous delivery failure and a list sync', async () => {
    sendPush.mockResolvedValueOnce({ ok: false, statusCode: 0, stage: 'network' });
    await Promise.all([run(), run()]);
    expect((await post())._json.connections).toBe(1);
    await run();
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0][1]).toMatchObject({ title: 'SFO connection at risk', url: '/#myflight' });
    expect(sendPush.mock.calls[0][2]).toBe(300);
  });

  it('does not send if an opt-out wins while flight lookups are in progress', async () => {
    const stored = [...db.rows.values()][0];
    serveFlightTimes(p => {
      stored.watches[0].revision = 'changed';
      delete stored.watches[0].connection;
      return p.get('flight') === 'UA1' ? a : b;
    });
    await run();
    expect(sendPush).not.toHaveBeenCalled();
    expect(stored.watches[0].connection).toBeUndefined();
  });

  it('combines a new inbound delay with the warning', async () => {
    a.departure.gate.estimated = iso(DEP1 + 90 * MIN);
    await run();
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0][1].body).toContain('UA1 delayed');
  });

  it('rejects mismatched pairs and suppresses the signal after opt-out', async () => {
    expect((await post([{ ...selected, outbound: { ...selected.outbound, route: 'LAX→PDX' } }]))._status).toBe(400);
    expect((await post([]))._json.connections).toBe(0);
    await run();
    expect(sendPush).not.toHaveBeenCalled();
  });

  it('holds stale, missing, wrong-time and diverted legs, even when the number matches', async () => {
    const saved = b;
    b = { ...saved, boardUpdatedAt: NOW - 16 * MIN };
    await run();
    b = null;
    await run();
    b = { ...saved, departure: { gate: { scheduled: iso(onward + MIN) } } };
    await run();
    b = { ...saved, diverted: true };
    await run();
    expect(sendPush.mock.calls.every(([, msg]) => msg.url !== '/#myflight')).toBe(true);
  });
});
