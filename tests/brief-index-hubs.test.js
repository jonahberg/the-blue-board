// Dec 2026: /api/irops leaves a hub still on its previous day's board out of the network index once
// another hub's day began more than 12 h after its own, and says which hubs the index counts
// (`indexHubs`). The brief's index fact says the same, and its stale-board check weighs only those
// hubs. An answer from before (no `indexHubs`) counted every hub, and reads as it did.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { buildBriefFacts, publicFact } from '../src/lib/brief-facts.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
const CALM = fixture('calm-afternoon');
const NOW = Date.parse(CALM.nowIso);
const HUBS = Object.keys(CALM.sources.irops.hubMetrics);

const indexFact = (irops) => buildBriefFacts({ ...CALM.sources, irops }, { nowMs: NOW }).facts.find((f) => f.id === 'net.index');
const skippedOf = (irops) => buildBriefFacts({ ...CALM.sources, irops }, { nowMs: NOW }).collection.skipped;

describe('the brief\'s index fact says which hubs the index counts', () => {
  it('every hub in, or an answer from before Dec 2026: the departures due so far at United\'s hubs', () => {
    const statement = "The network disruption index, which weighs cancellations, long delays and diversions among the departures due so far at United's hubs, is 7.3, in the normal range (under 20).";
    expect(indexFact(CALM.sources.irops).statement).toBe(statement);
    expect(indexFact({ ...CALM.sources.irops, indexHubs: HUBS }).statement).toBe(statement);
  });

  it('hubs left out: the rule, never their names (a stored brief can outlive the hours a hub is left out)', () => {
    const f = indexFact({ ...CALM.sources.irops, indexHubs: HUBS.filter((h) => !['DEN', 'SFO', 'LAX'].includes(h)) });
    expect(f.statement).toBe("The network disruption index, which weighs cancellations, long delays and diversions among the departures due so far at United's hubs, not counting hubs still on the previous day's boards, is 7.3, in the normal range (under 20).");
    expect(f.values).toEqual(['7.3', '20', '40']);
    expect(f.statement).not.toMatch(/Denver|San Francisco|Los Angeles/);
    // The change key is the band, as on the live site.
    expect(f.material).toBe('index:normal');
    // The public shape is unchanged.
    expect(Object.keys(publicFact(f)).sort()).toEqual(['at', 'id', 'kind', 'link', 'statement', 'values']);
  });

  it('weighs only the hubs in the index when deciding whether the index is too far behind to state', () => {
    const behind = (m) => ({ ...m, generatedAt: Math.floor(NOW / 1000) - 5 * 3600 });
    const hubMetrics = Object.fromEntries(Object.entries(CALM.sources.irops.hubMetrics).map(([h, m]) => [h, ['DEN', 'SFO', 'LAX'].includes(h) ? behind(m) : m]));
    // Before: DEN, SFO and LAX hold a third of every board's departures, so the fact is left out.
    expect(indexFact({ ...CALM.sources.irops, hubMetrics })).toBeUndefined();
    expect(skippedOf({ ...CALM.sources.irops, hubMetrics }).find((s) => s.startsWith('net.index'))).toMatch(/DEN, SFO, LAX/);
    // Left out of the index, they cannot make it stale.
    const kept = indexFact({ ...CALM.sources.irops, hubMetrics, indexHubs: HUBS.filter((h) => !['DEN', 'SFO', 'LAX'].includes(h)) });
    expect(kept?.score).toBe(7.3);
  });
});
