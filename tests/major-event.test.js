// The major-event rule (src/lib/major-event.js): which published briefs are the rare, widely felt
// United disruptions worth an owner email. Built from the brief fixtures through buildBriefFacts
// (the cron's own path), and from facts in the shape ops_briefs stores them (jsonb, `hub: null`).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { buildBriefFacts, computeTone } from '../src/lib/brief-facts.js';
import {
  MAJOR_EVENT_LEVELS,
  detectMajorEvent,
  higherMajorEventLevel,
  hubGroundStops,
  isNationwideShortfall,
  majorEventRank,
} from '../src/lib/major-event.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
const factsFrom = (fx, sources = fx.sources) => buildBriefFacts(sources, { nowMs: Date.parse(fx.nowIso) }).facts;
/** What the cron stores and the handler reads back: the facts through jsonb (undefined fields drop). */
const stored = (facts) => JSON.parse(JSON.stringify(facts));
const detect = (facts) => detectMajorEvent({ tone: computeTone(facts), facts });

/** storm-day with O'Hare's ground delay program turned into a ground stop: two hubs stopped at once. */
function twoHubStopFacts() {
  const fx = fixture('storm-day');
  const faa = fx.sources.faa.map((a) => (a.airportCode === 'ORD'
    ? {
      ...a,
      programs: [{ type: 'ground_stop', reason: 'thunderstorms', endTime: '2026-06-18T22:00:00Z', probabilityOfExtension: 'HIGH' }],
      groundStop: true, groundDelay: false,
      delays: [{ reason: 'thunderstorms', type: 'ground_stop', avgDelay: null, minDelay: null, maxDelay: null, trend: null, endTime: '2026-06-18T22:00:00Z' }],
    }
    : a));
  return factsFrom(fx, { ...fx.sources, faa });
}

describe('levels', () => {
  it('ranks nationwide above multi-hub, and anything else below both', () => {
    expect(MAJOR_EVENT_LEVELS).toEqual(['multi-hub', 'nationwide']);
    expect(majorEventRank('nationwide')).toBeGreaterThan(majorEventRank('multi-hub'));
    expect(majorEventRank('multi-hub')).toBeGreaterThan(majorEventRank(null));
    expect(majorEventRank('bogus')).toBe(0);
    expect(higherMajorEventLevel('multi-hub', 'nationwide')).toBe('nationwide');
    expect(higherMajorEventLevel('nationwide', 'multi-hub')).toBe('nationwide');
    expect(higherMajorEventLevel(null, 'multi-hub')).toBe('multi-hub');
    expect(higherMajorEventLevel(undefined, undefined)).toBeNull();
  });
});

describe('nationwide: far fewer United flights in the air than usual', () => {
  it('fires on the real Nov 13 2026 nationwide ground stop payloads', () => {
    const facts = factsFrom(fixture('nationwide-stop-2026-11-13'));
    const event = detect(facts);
    expect(event).toEqual({
      level: 'nationwide',
      reasons: [expect.objectContaining({ rule: 'nationwide', factIds: ['air.normal'] })],
      hubs: [],
    });
    expect(event.reasons[0].text).toMatch(/far fewer United flights are in the air than usual/i);
    // The same answer from the stored row.
    expect(detect(stored(facts))).toEqual(event);
  });

  it('fires on a halt during a light schedule (the shortfall is measured against the schedule)', () => {
    for (const name of ['light-schedule-halt', 'thanksgiving-2026-halt-light-schedule', 'schedule-read-failed']) {
      expect(detect(factsFrom(fixture(name)))?.level, name).toBe('nationwide');
    }
  });

  it('never fires on a light-schedule or holiday reading (its floor is calm or watch)', () => {
    for (const name of [
      'light-schedule-calm', 'thanksgiving-2026-afternoon-lighter', 'thanksgiving-2026-evening-capped',
      'thanksgiving-2026-evening-one-hub-watch', 'thanksgiving-2026-morning-after', 'overnight-low-traffic',
    ]) {
      expect(detect(factsFrom(fixture(name))), name).toBeNull();
    }
  });

  it('a watch-level shortfall does not count, even on a disrupted brief', () => {
    // Nov 26 2026 shape: air.normal at watch. Here beside one hub ground stop, so the brief is disrupted.
    const facts = stored(factsFrom(fixture('hub-ground-stop'))).map((f) => (f.id === 'air.normal' ? { ...f, toneFloor: 'watch' } : f));
    expect(computeTone(facts)).toBe('disrupted');
    expect(isNationwideShortfall(facts.find((f) => f.id === 'air.normal'))).toBe(false);
    expect(detect(facts)).toBeNull();
  });

  it('isNationwideShortfall needs the air.normal fact itself at a disrupted floor', () => {
    expect(isNationwideShortfall({ id: 'air.normal', toneFloor: 'disrupted' })).toBe(true);
    expect(isNationwideShortfall({ id: 'air.normal', toneFloor: 'watch' })).toBe(false);
    expect(isNationwideShortfall({ id: 'air.normal', toneFloor: 'calm' })).toBe(false);
    expect(isNationwideShortfall({ id: 'net.status', toneFloor: 'disrupted' })).toBe(false);
    expect(isNationwideShortfall(null)).toBe(false);
  });
});

describe('multi-hub: ground stops at two or more United hubs at once', () => {
  it('fires on two hub ground stops', () => {
    const facts = twoHubStopFacts();
    expect(computeTone(facts)).toBe('disrupted');
    const event = detect(facts);
    expect(event).toEqual({
      level: 'multi-hub',
      reasons: [expect.objectContaining({ rule: 'multi-hub', factIds: ['faa.active.EWR.gs', 'faa.active.ORD.gs'] })],
      hubs: ['EWR', 'ORD'],
    });
    expect(event.reasons[0].text).toBe("The FAA has ground stops in effect at 2 United hubs at once: Newark (EWR) and Chicago O'Hare (ORD).");
    expect(detect(stored(facts))).toEqual(event);
  });

  it('does not fire on one hub ground stop, with or without other programs (Nov 23 O\'Hare, Nov 29 San Francisco)', () => {
    for (const name of ['hub-ground-stop', 'ground-stop-with-radio', 'storm-day']) {
      const facts = factsFrom(fixture(name));
      expect(computeTone(facts), name).toBe('disrupted');
      expect(detect(facts), name).toBeNull();
    }
  });

  it('ground delay programs and departure delays never count, at any number of hubs', () => {
    for (const name of ['watch-two-hub-gdp', 'watch-two-hub-faa-delays-45', 'hub-and-nonhub-gdp', 'sfo-gdp-morning']) {
      const facts = factsFrom(fixture(name));
      expect(hubGroundStops(facts), name).toEqual([]);
      // Even if something else made the brief disrupted.
      expect(detectMajorEvent({ tone: 'disrupted', facts }), name).toBeNull();
    }
  });

  it('ground stops at airports that are not hubs do not count (hub null, missing or empty)', () => {
    expect(detect(factsFrom(fixture('five-nonhub-storm')))).toBeNull();
    const facts = [
      { id: 'faa.active.ORD.gs', hub: 'ORD', kind: 'faa', toneFloor: 'disrupted', statement: "The FAA has a ground stop in effect for flights heading to Chicago O'Hare (ORD) until 12:15 PM CT, because of snow." },
      { id: 'faa.active.BOS.gs', hub: null, kind: 'faa', toneFloor: 'calm', statement: 'The FAA has a ground stop in effect for flights heading to Boston (BOS).' },
      { id: 'faa.active.LGA.gs', kind: 'faa', toneFloor: 'calm', statement: 'The FAA has a ground stop in effect for flights heading to New York LaGuardia (LGA).' },
      { id: 'faa.active.JFK.gs', hub: '', kind: 'faa', toneFloor: 'calm', statement: 'The FAA has a ground stop in effect for flights heading to New York JFK (JFK).' },
      { id: 'faa.active.BOS.gdp', hub: null, kind: 'faa', toneFloor: 'watch', statement: 'The FAA has a ground delay program in effect for flights heading to Boston (BOS).' },
      { id: 'air.normal', hub: null, kind: 'airborne', toneFloor: 'calm', statement: 'The 643 United flights in the air are about the usual number for this time of day: over the past 7 days, the median at this hour was 650.' },
    ];
    expect(hubGroundStops(facts)).toEqual([{ hub: 'ORD', factId: 'faa.active.ORD.gs' }]);
    expect(detectMajorEvent({ tone: 'disrupted', facts })).toBeNull();
    // A second hub (stored shape) makes it multi-hub.
    const second = { id: 'faa.active.SFO.gs', hub: 'SFO', kind: 'faa', toneFloor: 'disrupted', statement: 'The FAA has a ground stop in effect for flights heading to San Francisco (SFO).' };
    expect(detectMajorEvent({ tone: 'disrupted', facts: [...facts, second] })).toMatchObject({ level: 'multi-hub', hubs: ['ORD', 'SFO'] });
  });

  it('the network count fact (faa.active.count) is not a ground stop', () => {
    const facts = factsFrom(fixture('hub-ground-stop'));
    expect(facts.some((f) => f.id === 'faa.active.count' && f.toneFloor === 'disrupted')).toBe(true);
    expect(hubGroundStops(facts).map((s) => s.hub)).toEqual(['EWR']);
  });
});

describe('both at once, and the tone gate', () => {
  it('nationwide outranks multi-hub, and both reasons are kept', () => {
    const facts = [...stored(factsFrom(fixture('nationwide-stop-2026-11-13'))), ...stored(twoHubStopFacts()).filter((f) => /\.gs$/.test(f.id))];
    const event = detect(facts);
    expect(event.level).toBe('nationwide');
    expect(event.reasons.map((r) => r.rule)).toEqual(['nationwide', 'multi-hub']);
    expect(event.hubs).toEqual(['EWR', 'ORD']);
  });

  it('requires a disrupted brief', () => {
    const facts = factsFrom(fixture('nationwide-stop-2026-11-13'));
    for (const tone of ['calm', 'watch', undefined, null, 'DISRUPTED']) expect(detectMajorEvent({ tone, facts }), String(tone)).toBeNull();
    expect(detectMajorEvent({ tone: 'disrupted', facts })).not.toBeNull();
  });

  it('is quiet on calm and watch days', () => {
    for (const name of ['calm-afternoon', 'watch-one-hub-gdp-calm', 'watch-one-hub-gdp-index-31', 'watch-one-hub-soft-calm', 'nonhub-gs-calm', 'planned-only-watch']) {
      expect(detect(factsFrom(fixture(name))), name).toBeNull();
    }
  });

  it('never throws on junk', () => {
    for (const input of [undefined, null, {}, { tone: 'disrupted' }, { tone: 'disrupted', facts: 'x' }, { tone: 'disrupted', facts: [null, 1, 'x', { id: 7 }] }]) {
      expect(detectMajorEvent(input)).toBeNull();
    }
  });
});
