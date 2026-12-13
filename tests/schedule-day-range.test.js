import { describe, it, expect } from 'vitest';
import { SCHEDULE_FETCH_DAY_OFFSETS, SCHEDULE_DAY_CLOCK_GRACE_MS, scheduleDayOffset, isScheduleFetchDay } from '../src/lib/schedule-day-range.js';
import { getStartOfHubDay, defaultSchedDayOffset, HUB_TZ } from '../src/lib/hubTz.js';
import { buildWarmPlan, applyRolloverPriority, SLOT_MS } from '../api/cron/warm-schedules.js';
import { getStartOfDayForHub } from '../api/irops.js';

const HUBS = Object.keys(HUB_TZ);
const S = 1000;
const MIN = 60 * S;
const HOUR = 60 * MIN;
const admitted = (hub, day, at) => isScheduleFetchDay(hub, getStartOfHubDay(hub, day, at), at);

describe('schedule day range (limits on which days reach the outside sources)', () => {
  it("is two days either side of the hub's today", () => {
    expect([...SCHEDULE_FETCH_DAY_OFFSETS]).toEqual([-2, -1, 0, 1, 2]);
  });

  it('counts hub-local days, so every hub accepts -2..+2 and nothing else', () => {
    const now = new Date('2026-12-12T18:00:00Z'); // more than 70 minutes from midnight at every hub
    for (const hub of HUBS) {
      for (let day = -7; day <= 7; day++) {
        const ts = getStartOfHubDay(hub, day, now);
        expect(scheduleDayOffset(hub, ts, now), `${hub} ${day}`).toBe(day);
        expect(isScheduleFetchDay(hub, ts, now), `${hub} ${day}`).toBe(day >= -2 && day <= 2);
      }
    }
  });

  it('holds across a daylight-saving change (23- and 25-hour days)', () => {
    for (const iso of ['2026-03-08T12:00:00Z', '2026-03-09T12:00:00Z', '2026-11-01T12:00:00Z', '2026-11-02T12:00:00Z']) {
      const now = new Date(iso);
      for (const hub of ['ORD', 'DEN', 'EWR', 'SFO']) {
        for (const day of [-2, -1, 0, 1, 2]) {
          expect(scheduleDayOffset(hub, getStartOfHubDay(hub, day, now), now), `${hub} ${iso} ${day}`).toBe(day);
        }
      }
    }
  });

  it('admits days -2 and +2 at every hub, all day, through the March and November clock changes', () => {
    // A device clock wrong by up to a day asks for what the server calls -2 or +2, and gets what the
    // live site gives it. NRT and GUM keep no daylight time; the US hubs change clocks in these windows.
    for (const [from, to] of [['2026-03-07T00:00:00Z', '2026-03-11T00:00:00Z'], ['2026-10-31T00:00:00Z', '2026-11-04T00:00:00Z']]) {
      for (let t = Date.parse(from); t < Date.parse(to); t += 30 * MIN) {
        const at = new Date(t);
        for (const hub of HUBS) {
          for (const day of [-2, -1, 0, 1, 2]) expect(admitted(hub, day, at), `${hub} ${day} @${at.toISOString()}`).toBe(true);
        }
      }
    }
  });

  it('does not admit days -3 and +3 away from a hub midnight, at any hub, through the clock changes', () => {
    // Away from = more than the clock grace (SCHEDULE_DAY_CLOCK_GRACE_MS) from that hub's midnight.
    for (const [from, to] of [['2026-03-07T00:30:00Z', '2026-03-11T00:00:00Z'], ['2026-10-31T00:30:00Z', '2026-11-04T00:00:00Z']]) {
      for (let t = Date.parse(from); t < Date.parse(to); t += HOUR) {
        const at = new Date(t);
        for (const hub of HUBS) {
          const sinceMidnight = t - getStartOfHubDay(hub, 0, at) * 1000;
          const untilMidnight = getStartOfHubDay(hub, 1, at) * 1000 - t;
          if (Math.min(sinceMidnight, untilMidnight) <= SCHEDULE_DAY_CLOCK_GRACE_MS + MIN) continue;
          for (const day of [-3, 3]) expect(admitted(hub, day, at), `${hub} ${day} @${at.toISOString()}`).toBe(false);
        }
      }
    }
  });

  it("accepts every board the warm cron asks for, at every fire of a day and a minute after it", () => {
    const start = Date.parse('2026-12-12T00:00:00Z');
    for (let k = 0; k < 48; k++) {
      const nowMs = start + k * SLOT_MS;
      const { plan } = applyRolloverPriority(buildWarmPlan(nowMs), nowMs, k);
      for (const task of plan) {
        const ts = getStartOfHubDay(task.hub, task.dayOffset, new Date(nowMs));
        for (const arrival of [nowMs, nowMs + 60_000]) {
          expect(isScheduleFetchDay(task.hub, ts, new Date(arrival)), `${task.hub} ${task.dayOffset} @${k}`).toBe(true);
        }
      }
    }
    // ~1 s alone (each fire replays its rollover window); room for a busy machine.
  }, 30_000);

  it('accepts the board /api/irops reads, and the day the dashboard opens on, for every hub at every hour', () => {
    // /api/irops reads getStartOfHubDay(hub, defaultSchedDayOffset(hub)) (api/irops.ts
    // getStartOfDayForHub), which is also the day the Schedule tab opens on.
    const start = Date.parse('2026-12-12T00:00:00Z');
    for (let h = 0; h < 24; h++) {
      const now = new Date(start + h * 3600_000);
      for (const hub of HUBS) {
        const ts = getStartOfHubDay(hub, defaultSchedDayOffset(hub, now), now);
        expect(isScheduleFetchDay(hub, ts, now), `${hub} @${h}`).toBe(true);
      }
    }
    expect(isScheduleFetchDay('ORD', getStartOfDayForHub('ORD'))).toBe(true);
  });
});

// At a hub's midnight the day three ahead becomes two ahead, and the day two back becomes three
// back. Within 70 minutes of that moment those days still count: the grace at the outer edges.
describe('schedule day range: 70-minute clock grace at the outer edges', () => {
  // The midnight that ends the hub-local day containing `iso` (Unix ms).
  const midnightAfter = (hub, iso) => getStartOfHubDay(hub, 1, new Date(iso)) * 1000;

  // The day that becomes +2 at `midnightMs`, asked for `skewMs` before it (+3 by the server's clock).
  function plusThreeBeforeMidnight(hub, midnightMs, skewMs) {
    const ts = getStartOfHubDay(hub, 2, new Date(midnightMs));
    return isScheduleFetchDay(hub, ts, new Date(midnightMs - skewMs));
  }
  // The day that was -2 until `midnightMs`, asked for `skewMs` after it (-3 by the server's clock).
  function minusThreeAfterMidnight(hub, midnightMs, skewMs) {
    const ts = getStartOfHubDay(hub, -2, new Date(midnightMs - S));
    return isScheduleFetchDay(hub, ts, new Date(midnightMs + skewMs));
  }

  it('is 70 minutes, as one named constant', () => {
    expect(SCHEDULE_DAY_CLOCK_GRACE_MS).toBe(70 * MIN);
  });

  it('the coming +2 counts from 70 minutes before the hub midnight; 71 minutes before, it does not (ORD, GUM, NRT)', () => {
    for (const hub of ['ORD', 'GUM', 'NRT']) {
      const midnight = midnightAfter(hub, '2026-12-12T03:00:00Z');
      // Setup check: by the server's own clock this is three days ahead.
      expect(scheduleDayOffset(hub, getStartOfHubDay(hub, 2, new Date(midnight)), new Date(midnight - 5 * S))).toBe(3);
      for (const skew of [5 * S, 1 * MIN, 69 * MIN]) expect(plusThreeBeforeMidnight(hub, midnight, skew), `${hub} -${skew}`).toBe(true);
      expect(plusThreeBeforeMidnight(hub, midnight, 71 * MIN), `${hub} -71 min`).toBe(false);
    }
  });

  it('the old -2 counts until 70 minutes after the hub midnight; 71 minutes after, it does not (ORD, GUM, NRT)', () => {
    for (const hub of ['ORD', 'GUM', 'NRT']) {
      const midnight = midnightAfter(hub, '2026-12-12T03:00:00Z');
      expect(scheduleDayOffset(hub, getStartOfHubDay(hub, -2, new Date(midnight - S)), new Date(midnight + 5 * S))).toBe(-3);
      for (const skew of [5 * S, 1 * MIN, 69 * MIN]) expect(minusThreeAfterMidnight(hub, midnight, skew), `${hub} +${skew}`).toBe(true);
      expect(minusThreeAfterMidnight(hub, midnight, 71 * MIN), `${hub} +71 min`).toBe(false);
    }
  });

  it('holds on the 23- and 25-hour days, at the midnight that starts and the one that ends each', () => {
    // 2026-03-08 is 23 hours long in US zones, 2026-11-01 is 25. NRT and GUM keep no daylight time:
    // every day is 24 hours there, so the same rule is plain arithmetic.
    const days = ['2026-03-07T20:00:00Z', '2026-03-08T20:00:00Z', '2026-10-31T20:00:00Z', '2026-11-01T20:00:00Z'];
    for (const hub of ['ORD', 'EWR', 'DEN', 'LAX', 'NRT', 'GUM']) {
      for (const iso of days) {
        const midnight = midnightAfter(hub, iso);
        for (const skew of [5 * S, 1 * MIN, 69 * MIN]) {
          expect(plusThreeBeforeMidnight(hub, midnight, skew), `${hub} ${iso} +3 -${skew}`).toBe(true);
          expect(minusThreeAfterMidnight(hub, midnight, skew), `${hub} ${iso} -3 +${skew}`).toBe(true);
        }
        expect(plusThreeBeforeMidnight(hub, midnight, 71 * MIN), `${hub} ${iso} +3 -71 min`).toBe(false);
        expect(minusThreeAfterMidnight(hub, midnight, 71 * MIN), `${hub} ${iso} -3 +71 min`).toBe(false);
      }
    }
  });

  it('days -4 and +4 are never admitted, even at a hub midnight', () => {
    for (const hub of HUBS) {
      const midnight = midnightAfter(hub, '2026-12-12T03:00:00Z');
      for (const at of [midnight - 5 * S, midnight, midnight + 5 * S]) {
        for (const day of [-4, 4]) expect(admitted(hub, day, new Date(at)), `${hub} ${day} @${at}`).toBe(false);
      }
    }
  });
});

// A device clock wrong by a whole day: 24 hours fast with Tomorrow open, or 24 hours slow with
// Yesterday open. Around every hub midnight (including the 23- and 25-hour days, when a day-off
// clock sees the hub's midnight an hour early or late) that device must be served as on the live
// site, so its day is never refused.
describe('schedule day range: a device clock 24 hours off', () => {
  const FROM = Date.parse('2026-01-01T00:00:00Z') / 1000;
  const TO = Date.parse('2027-04-01T00:00:00Z') / 1000;

  // Every midnight of `hub` from just before FROM - 2 days to just after TO + 2 days, by the hub-day function.
  function midnightsOf(hub) {
    const list = [];
    let m = getStartOfHubDay(hub, 0, new Date((FROM - 3 * 86400) * 1000));
    while (m < TO + 3 * 86400) {
      list.push(m);
      m = getStartOfHubDay(hub, 1, new Date((m + 3 * 3600) * 1000));
    }
    return list;
  }

  it.each(HUBS)('%s: never refused within 3 hours of any midnight, Jan 2026 to Mar 2027, sampled every 5 minutes', (hub) => {
    const M = midnightsOf(hub);
    // Index of the hub day containing `sec` (M[i] <= sec < M[i + 1]).
    const dayIndex = (sec) => {
      let lo = 0;
      let hi = M.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (M[mid] <= sec) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
    const refused = [];
    let checks = 0;
    for (const midnight of M) {
      if (midnight < FROM || midnight >= TO) continue;
      for (let t = midnight - 3 * 3600; t <= midnight + 3 * 3600; t += 300) {
        const at = new Date(t * 1000);
        const fastIdx = dayIndex(t + 86400); // the device's day, 24 hours fast
        const slowIdx = dayIndex(t - 86400); // the device's day, 24 hours slow
        const tomorrow = M[fastIdx + 1];
        const yesterday = M[slowIdx - 1];
        if (checks % 97 === 0) {
          // The table is the hub-day function itself.
          expect(tomorrow).toBe(getStartOfHubDay(hub, 1, new Date((t + 86400) * 1000)));
          expect(yesterday).toBe(getStartOfHubDay(hub, -1, new Date((t - 86400) * 1000)));
        }
        if (!isScheduleFetchDay(hub, tomorrow, at)) refused.push(`Tomorrow, 24 h fast @${at.toISOString()}`);
        if (!isScheduleFetchDay(hub, yesterday, at)) refused.push(`Yesterday, 24 h slow @${at.toISOString()}`);
        checks += 2;
      }
    }
    expect(checks).toBeGreaterThan(60_000);
    expect(refused).toEqual([]);
  }, 180_000);
});
