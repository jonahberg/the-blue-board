import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSupabaseAdmin: vi.fn(), cleanupExpiredSnapshots: vi.fn(), ingest: vi.fn(),
}));
vi.mock('../api/_schedule-snapshots.js', () => mocks);
vi.mock('../api/_flight-history.js', () => ({
  startFlightHistoryRun: () => ({ ingest: mocks.ingest, finish: async () => ({}) }),
}));
vi.mock('../api/faa.js', () => ({ getDisruptedAirportsMap: async () => new Map() }));
vi.mock('../api/_united-feed.js', () => ({ fetchUnitedFeed: async () => null }));
vi.mock('../api/_alert.js', () => ({ sendAlert: vi.fn() }));

import handler, {
  buildWarmPlan, departureCandidates, departureSpendLine, SLOT_MS,
} from '../api/cron/warm-schedules.js';
import { __resetAdbSpendForTests } from '../api/_cost-state.js';
import { getHubLocalHour, getStartOfHubDay } from '../src/lib/hubTz.js';

const START = Date.parse('2026-12-29T21:00:00Z');
const iso = t => new Date(t).toISOString();
const key = hub => 'agg:' + hub + ':departures:' + getStartOfHubDay(hub, 0, new Date(START));
const snapshot = (hub, ageMinutes) => ({ cache_key: key(hub), refreshed_at: iso(START - ageMinutes * 60_000) });

beforeEach(() => {
  vi.stubEnv('SCHEDULE_WARM_TASKS_PER_RUN', '4');
  vi.stubEnv('SCHEDULE_WARM_EXTRA_DEPARTURES', '');
  vi.stubEnv('SCHEDULE_WARM_EXTRA_ARRIVALS', '');
  vi.stubEnv('SCHEDULE_WARM_DELAY_MS', '0');
  vi.stubEnv('AERODATABOX_DAILY_UNIT_BUDGET', '1400');
  vi.stubEnv('CRON_SECRET', 'test-cron-secret-1234');
  __resetAdbSpendForTests();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('supplemental departures', () => {
  it('uses the middle of a 3h gap without repeating a board, even on a DST change', () => {
    for (const date of ['2026-03-08', '2026-11-01', '2026-12-29']) {
      const seen = new Set();
      for (let slot = 0; slot < 48; slot++) {
        const now = Date.parse(date) + slot * SLOT_MS;
        const plan = buildWarmPlan(now);
        const candidates = departureCandidates(plan, now, []);
        for (const task of candidates) {
          seen.add(task.hub);
          expect(task).toMatchObject({ dir: 'departures', dayOffset: 0, label: 'today' });
          expect(buildWarmPlan(now - 3 * SLOT_MS)).toContainEqual(task);
          expect([...plan, ...buildWarmPlan(now + SLOT_MS)]).not.toContainEqual(task);
          const hour = getHubLocalHour(task.hub, new Date(now));
          expect(hour).toBeGreaterThanOrEqual(6);
          expect(hour).toBeLessThan(23);
        }
      }
      expect(seen.size).toBe(9);
    }
  });

  it('prefers daytime, skips an already-injected board, and avoids next-slot IROPS refreshes', () => {
    const plan = buildWarmPlan(START);
    const [first] = departureCandidates(plan, START, []);
    expect(first.hub).toBe('LAX'); // afternoon in LA, just 06:00 at Narita
    expect(departureCandidates([...plan, first], START, [])).not.toContainEqual(first);
    const beforeTomorrow = START - 2 * SLOT_MS;
    expect(departureCandidates(buildWarmPlan(beforeTomorrow), beforeTomorrow, []).map(t => t.hub)).toContain('IAH');
    expect(departureCandidates(buildWarmPlan(beforeTomorrow), beforeTomorrow, ['IAH']).map(t => t.hub)).not.toContain('IAH');
  });

  it('paces the pool and preserves the rest of the ring and the daily reserve', () => {
    expect(departureSpendLine(400, START)).toBe(0);
    expect(departureSpendLine(1400, Date.parse('2026-12-29T12:00Z'))).toBe(715);
    expect(departureSpendLine(1400, Date.parse('2026-12-29T23:00Z'))).toBe(1300);
    expect(departureSpendLine(1400, Date.parse('2026-12-29T23:30Z'))).toBe(1320);
  });
});

describe('warm-schedules handler with headroom', () => {
  const run = async ({
    units = 1000, updated = iso(START), rows = [snapshot('LAX', 89), snapshot('NRT', 90)],
    error = null, slow = false, failure = false, hang = false,
  } = {}) => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const spend = { data: [{ units, updated_at: updated }], error };
    const query = vi.fn(() => hang ? new Promise(() => {}) : Promise.resolve({ data: rows, error: null }));
    mocks.getSupabaseAdmin.mockResolvedValue({
      from: t => ({ select: () => t === 'schedule_provider_spend'
        ? { eq: () => ({ limit: () => Promise.resolve(spend) }) }
        : { in: query } }),
    });
    const calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts) => {
      if (url.includes('/api/schedule?')) {
        calls.push([new URL(url).searchParams, opts]);
        if (slow && calls.length === 5) vi.setSystemTime(START + 166_000);
        if (failure) return new Response(null, { status: 503 });
      }
      return Response.json({ total: 100, cached: false, partial: false });
    });
    const res = { status: vi.fn().mockReturnThis(), json: body => body };
    const pending = handler({ headers: { authorization: 'Bearer test-cron-secret-1234' } }, res);
    await vi.runAllTimersAsync();
    return { body: await pending, calls, query, res };
  };

  it('adds a single authenticated provider-only board after arrivals and archives it', async () => {
    const { body, calls, query } = await run();
    expect(calls).toHaveLength(6);
    expect(calls[4][0].get('dir')).toBe('arrivals');
    expect(query).toHaveBeenCalledWith('cache_key', [key('LAX'), key('NRT')]);
    expect(Object.fromEntries(calls[5][0])).toMatchObject({
      hub: 'LAX', dir: 'departures', timestamp: String(getStartOfHubDay('LAX', 0, new Date(START))),
      providerFallback: '1', officialFallback: '0', scraperFallback: '0', forceRefresh: '1',
    });
    expect(calls[5][1].headers.Authorization).toBe('Bearer test-cron-secret-1234');
    expect(body.results['LAX-departures-today']).toMatchObject({ status: 'ok', extra: true });
    expect(mocks.ingest).toHaveBeenCalledTimes(6);
  });

  it('respects an intervening organic refresh and selects the other eligible stale hub', async () => {
    const { calls } = await run({ rows: [snapshot('LAX', 20), snapshot('NRT', 75)] });
    expect(calls[5][0].get('hub')).toBe('NRT');
  });

  it.each([
    ['no valid snapshots', { rows: [snapshot('LAX', 74), { cache_key: key('NRT'), refreshed_at: 'bad' }] }],
    ['stale shared spend', { updated: iso(START - 30 * 60_000) }],
    ['invalid shared spend', { units: null }],
    ['failed ledger read', { error: { message: 'unavailable' } }],
    ['no room for retries', { units: departureSpendLine(1400, START) - 15 }],
    ['snapshot timeout', { hang: true }],
    ['slow run', { slow: true }],
  ])('fails closed on %s', async (_, opts) => {
    const { calls, res } = await run(opts);
    expect(calls.filter(([p]) => p.get('dir') === 'departures')).toHaveLength(2);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('honours the kill switch without touching the existing warms', async () => {
    vi.stubEnv('SCHEDULE_WARM_EXTRA_DEPARTURES', ' OFF ');
    const { calls, query } = await run();
    expect(calls).toHaveLength(5);
    expect(query).not.toHaveBeenCalled();
  });

  it('cannot mask a failed regular run', async () => {
    const { res, query } = await run({ failure: true });
    expect(res.status).toHaveBeenCalledWith(503);
    expect(query).not.toHaveBeenCalled();
  });
});
