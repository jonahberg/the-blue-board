import { describe, expect, it } from 'vitest';
import { currentBriefBoards, stampBoardExpiry } from '../src/lib/brief-boards.js';
import { briefResponseBody } from '../api/brief.js';
import { briefViewState } from '../src/lib/brief-view.js';

const now = Date.parse('2026-12-29T21:29:00Z');
const board = minutes => ({ total: 158, generatedAt: now / 1000 - 60 * minutes });
describe('Brief live schedule evidence', () => {
  it('removes aged, missing and implausible readings and the aggregates they contributed to', () => {
    const input = { hubMetrics: { LAX: board(119), SFO: board(60), ORD: board(29), DEN: board(-10), IAH: { total: 10 } },
      score: 42, cancellations: 56 };
    const { current, excluded } = currentBriefBoards(input, now);
    expect(Object.keys(current.hubMetrics)).toEqual(['SFO', 'ORD']);
    expect(excluded).toEqual(['LAX', 'DEN', 'IAH']);
    expect(current.score).toBeUndefined();
    expect(current.cancellations).toBeUndefined();
    expect(input.score).toBe(42);
  });
  it('retains final previous-day records, excluding incomplete boards outside the index from that decision', () => {
    const final = { ...board(150), boardDayEndSec: now/1000 - 160*60, boardDayOffset: -1 };
    const { current, deadlines } = currentBriefBoards({ hubMetrics: { GUM: final, NRT: board(190), DEN: board(20) },
      indexHubs: ['DEN'], score: 12 }, now);
    expect(current.score).toBe(12);
    expect(current.hubMetrics.GUM).toBe(final);
    expect(deadlines.has('GUM')).toBe(false);
  });
  it('ages comparisons only with their contributing readings and expires network status too', () => {
    const { deadlines, readingHubs } = currentBriefBoards({ hubMetrics: {
      SFO: { ...board(27), operated: 80, onTime: 70 }, GUM: { ...board(59), operated: 3, onTime: 2 },
    } }, now);
    const facts = stampBoardExpiry([{ id: 'otp.floor' }, { id: 'net.status' }], deadlines, readingHubs);
    expect(facts.map(f => f.boardExpiresAt)).toEqual([now + 33 * 60_000, now + 60_000]);
  });
  it('expires a cached figure even if the model just checked it, without expiring unrelated FAA information', () => {
    const { deadlines } = currentBriefBoards({ hubMetrics: { LAX: board(59), ORD: board(23) } }, now);
    const facts = stampBoardExpiry([{id:'otp.floor'}, {id:'otp.ORD',hub:'ORD'}, {id:'faa.active.count'}], deadlines);
    expect(facts.map(f => f.boardExpiresAt)).toEqual([now+60_000, now+37*60_000, undefined]);
    const row = { facts, items: [{ text:'Fresh reading', fact_ids:['otp.floor'] }], headline:'Report', tone:'calm',
      source:'template', generated_at:new Date(now).toISOString(), checked_at:new Date(now).toISOString() };
    const payload = briefResponseBody(row, now);
    expect(payload.stale).toBe(false);
    expect(briefResponseBody(row, now+61_000).stale).toBe(true);
    expect(briefViewState(payload, {nowMs:now+61_000}).reason).toBe('stale');
    expect(briefResponseBody({...row, items:[{text:'FAA',fact_ids:['faa.active.count']}]},now+61_000).stale).toBe(false);
  });
});
