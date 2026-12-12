/**
 * The free live-feed rescue builds a board only for the hub's calendar today.
 *
 * When the schedule providers fail, /api/schedule rebuilds a board from the aircraft the live feed
 * sees right now. That is only ever today's flights, so it may only stand in for the hub's calendar
 * today (the day the dashboard calls Today, getStartOfHubDay(hub, 0)). Before 06:00 hub-local the
 * gate also accepted the server's older 6 AM day boundary, which is YESTERDAY's start then: the
 * Yesterday board, in a provider outage before 06:00, was built from this morning's flights.
 *
 * Every provider fails here (the web schedule is challenged, there is no AeroDataBox key and the
 * official fallback is off) and the live feed answers with one departure from the hub, last seen
 * now. Each case loads a fresh copy of the API so its in-memory live-feed copy never carries over.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scheduleSnapshotMocks = vi.hoisted(() => ({
  loadScheduleSnapshot: vi.fn(async () => null),
  saveScheduleSnapshot: vi.fn(async () => {}),
}));
const vercelFunctionMocks = vi.hoisted(() => ({ waitUntil: vi.fn() }));

vi.mock(process.cwd() + '/api/_schedule-snapshots.ts', () => scheduleSnapshotMocks);
vi.mock('@vercel/functions', () => vercelFunctionMocks);

import { getHubLocalHour, getStartOfHubDay } from '../src/lib/hubTz.js';
import { isHost } from './helpers/url-host.js';

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

/** The live feed: one United departure from `hub` to LAX, airborne, last seen now. */
function liveFeed(hub) {
  const now = Math.floor(Date.now() / 1000);
  return {
    full_count: 1,
    version: 4,
    'live-1': ['A2A3B5', 30.2, -91.4, 270, 33000, 430, '', '', 'B38M', 'N27263', now, hub, 'LAX', 'UA1976', 0, 500, 'UAL1976', '', 'UAL'],
  };
}

async function requestBoard(hub, timestamp) {
  const { default: handler } = await import('../api/schedule.js');
  const res = createRes();
  await handler(
    { method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { hub, dir: 'departures', timestamp: String(timestamp) } },
    res,
  );
  return res;
}

const fromLiveFeed = (body) =>
  body?.meta?.source === 'live-feed' || (body?.flights || []).some((flight) => flight?._source?.liveFeedFallback);

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  process.env.SCHEDULE_OFFICIAL_FALLBACK_ENABLED = '0';
  process.env.SCHEDULE_RETRY_DELAY_SCALE = '0';
  scheduleSnapshotMocks.loadScheduleSnapshot.mockResolvedValue(null);
  scheduleSnapshotMocks.saveScheduleSnapshot.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete process.env.SCHEDULE_OFFICIAL_FALLBACK_ENABLED;
  delete process.env.SCHEDULE_RETRY_DELAY_SCALE;
});

// 04:30 and 07:00 hub-local on Saturday Dec 12 2026. Guam (UTC+10) and Tokyo (UTC+9) are already on
// the 12th while it is the 11th in UTC.
const CASES = [
  { hub: 'ORD', at430: '2026-12-12T10:30:00Z', at700: '2026-12-12T13:00:00Z' },
  { hub: 'NRT', at430: '2026-12-11T19:30:00Z', at700: '2026-12-11T22:00:00Z' },
  { hub: 'GUM', at430: '2026-12-11T18:30:00Z', at700: '2026-12-11T21:00:00Z' },
];

describe("the live-feed rescue stands in only for the hub's calendar today", () => {
  for (const { hub, at430, at700 } of CASES) {
    for (const [clock, at] of [
      ['04:30', at430],
      ['07:00', at700],
    ]) {
      describe(`${hub} at ${clock} hub-local, every provider failing`, () => {
        beforeEach(() => {
          vi.setSystemTime(new Date(at));
          expect(getHubLocalHour(hub)).toBe(Number(clock.slice(0, 2)));
          vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
            if (isHost(String(url), 'data-cloud.flightradar24.com')) return { ok: true, json: async () => liveFeed(hub) };
            return {
              ok: false,
              status: 403,
              text: async () => 'Cloudflare challenge',
              headers: { get: (name) => (String(name).toLowerCase() === 'cf-mitigated' ? 'challenge' : null) },
            };
          });
        });

        it("Today's board is rescued from the live feed", async () => {
          const res = await requestBoard(hub, getStartOfHubDay(hub, 0));
          expect(res.statusCode).toBe(200);
          expect(res.body.meta.source).toBe('live-feed');
          expect(res.body.meta.partialReason).toBe('live_feed_fallback');
          expect(res.body.flights.map((flight) => flight.identification.number.default)).toEqual(['UA1976']);
        });

        it("Yesterday's board is not filled from the live feed", async () => {
          const res = await requestBoard(hub, getStartOfHubDay(hub, -1));
          expect(res.statusCode).toBe(200);
          expect(fromLiveFeed(res.body)).toBe(false);
          expect(res.body.total).toBe(0);
          expect(res.body.partial).toBe(true);
          expect(res.body.meta.partialReason).toBe('first_page_failed');
        });
      });
    }
  }
});
