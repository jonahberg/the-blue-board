// The real /api/flight-times answer for a hub-to-hub leg, before and after one hub's board is
// refreshed with news the other hub's old board has not heard of. The browser must take the news.
import { describe, afterEach, beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ loadBoardsListingFlight: vi.fn() }));
vi.mock(process.cwd() + '/api/_schedule-snapshots.ts', () => ({
  loadScheduleSnapshot: async () => null, saveScheduleSnapshot: async () => {}, getSupabaseAdmin: async () => null, ...db,
}));
import handler, { __resetFlightTimesCache } from '../api/flight-times.js';
import { computeConnectionRisk } from '../src/lib/connection-pairing.js';
import { needsGateRepair, withNewestBoard } from '../src/lib/connection-refresh.js';
import { getStartOfHubDay } from '../src/lib/hubTz.js';

const NOW = Date.parse('2026-12-22T20:00:00Z');
const at = (min) => NOW / 1000 + min * 60;
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { vi.useRealTimers(); });

function board(age, { est = [60, 210], canceled = false } = {}) {
  return { refreshedAt: NOW - age * 60_000, data: { flights: [{
    identification: { number: { default: 'UA9100' } },
    status: { generic: { status: { text: canceled ? 'canceled' : 'scheduled' }, type: canceled ? 'canceled' : '' } },
    time: { scheduled: { departure: at(60), arrival: at(210) }, real: { departure: null, arrival: null },
      estimated: { departure: est ? at(est[0]) : null, arrival: est ? at(est[1]) : null } },
    airport: { origin: { code: { iata: 'DEN' }, info: {} }, destination: { code: { iata: 'ORD' }, info: {} } },
    aircraft: { model: { text: 'B739' }, registration: '' },
  }] } };
}
let ip = 0;
async function answer(departures, arrivals) {
  __resetFlightTimesCache();
  const boards = { ['agg:DEN:departures:' + getStartOfHubDay('DEN', 0)]: departures, ['agg:ORD:arrivals:' + getStartOfHubDay('ORD', 0)]: arrivals };
  db.loadBoardsListingFlight.mockImplementation(async (keys) => ({ failed: false, boards: new Map(keys.filter((k) => boards[k]).map((k) => [k, boards[k]])) }));
  const res = { setHeader() {}, status() { return this; }, json(body) { this.body = body; return this; }, end() { return this; } };
  await handler({ method: 'GET', headers: { 'x-real-ip': '10.8.0.' + (ip += 1) },
    query: { flight: 'UA9100', officialFallback: '0', fresh: '1', from: 'DEN', dep: String(at(60)) } }, res);
  return res.body;
}

it.each([
  ['a cancellation without times', { est: null, canceled: true }],
  ['a cancellation with times', { canceled: true }],
  ['a 45-minute delay', { est: [105, 255] }],
  ['no change', {}],
])('takes %s from the refreshed board, and an old answer cannot undo it', async (_name, news) => {
  for (const [other, before] of [[180, 70], [5, 90]]) {
    // Either hub may be the one refreshed.
    for (const pair of [(b) => [board(other), b], (b) => [b, board(other)]]) {
      const old = await answer(...pair(board(before)));
      const fresh = await answer(...pair(board(0, news)));
      expect(withNewestBoard(old, fresh)).toMatchObject({ cancelled: fresh.cancelled, boardsReadAt: fresh.boardsReadAt });
      expect(withNewestBoard(fresh, old)).toBe(fresh);
    }
  }
});
it('reports the cancellation the refreshed arrivals board carries', async () => {
  const old = await answer(board(180), board(70));
  const fresh = await answer(board(180), board(0, { est: null, canceled: true }));
  expect(fresh.gateUpdatedAt.arrival).toBeLessThan(old.gateUpdatedAt.arrival); // the trap
  expect(withNewestBoard(old, fresh).cancelled).toBe(true);
});

describe('partial connection readings', () => {
  const today = '2026-12-25';
  const now = Date.parse(today+'T14:00Z');
  const inbound = {success:true,flight:'UA1',origin:{iata:'ORD'},destination:{iata:'DEN'},
    departure:{gate:{scheduled:today+'T12:00Z'}},boardsReadAt:[now]};
  const complete = {...inbound,boardsReadAt:[now,now-1000],arrival:{gate:{actual:today+'T14:00Z'}}};
  const score = td => computeConnectionRisk({hub:'DEN',inbound:{td},outbound:{td:{
    departure:{gate:{scheduled:today+'T15:00Z'}}}}},now);
  it('fills a missing gate from the same departure and keeps stale or disrupted results separate',()=>{
    expect(score(inbound).missing).toBe('arrival');
    expect(score(withNewestBoard(inbound,complete)).connectionMin).toBe(60);
    expect(score({...complete,boardUpdatedAt:now-7200000}).risk).toBe('STALE');
    expect(needsGateRepair({...inbound,cancelled:true},'arrival')).toBe(false);
    expect(needsGateRepair({...inbound,departure:{}},'arrival')).toBe(false);
    expect(withNewestBoard(inbound,{...complete,flight:'UA2'})).toBe(inbound);
    expect(withNewestBoard(inbound,{...complete,boardsReadAt:[now-1]})).toBe(inbound);
  });
});
