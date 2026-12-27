// @vitest-environment jsdom
/** A connection check on an hour-old board asks for a new one, waits, and scores what arrives. */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
const api = vi.hoisted(() => ({ fetchFlightTimes: vi.fn(), fetchStoredGates: vi.fn(), requestBoardRefresh: vi.fn() }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()), ...api,
}));
import { ApiError } from '../src/app/data/api';
import { ManualConnectionCheck } from '../src/app/views/myflight/ConnectionPanel';
import { __resetConnectionRefreshForTests, useConnectionRefresh } from '../src/app/views/myflight/refresh-connection';
import { clearFlightTimesCache, useFlightTimes } from '../src/app/views/myflight/useFlightTimes';
import { staleGateBoards, withNewestBoard } from '../src/lib/connection-refresh.js';
import { connectionOutlook } from '../src/lib/connection-outlook.js';

const NOW = Date.parse('2026-12-22T20:00:00Z');
const MIN = 60_000;
const iso = (min: number) => new Date(NOW + min * MIN).toISOString();
const leg = (flight: string, from: string, to: string, dep: number, arr: number, ageMin: number, over = {}): any => ({
  success: true, flight, status: 'scheduled', boardUpdatedAt: NOW - ageMin * MIN, source: 'schedule-cache',
  origin: { iata: from, terminal: '1' }, destination: { iata: to, terminal: '1' },
  departure: { gate: { scheduled: iso(dep), estimated: '', actual: '' }, takeoff: { actual: '' } },
  arrival: { gate: { scheduled: iso(arr), estimated: '', actual: '' }, landing: { actual: '' } }, ...over,
});
const old = { UA1: leg('UA1', 'LGA', 'ORD', 60, 180, 5), UA2: leg('UA2', 'ORD', 'DEN', 300, 450, 118) } as Record<string, any>;
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.clearAllMocks();
  __resetConnectionRefreshForTests();
  clearFlightTimesCache();
  api.fetchFlightTimes.mockImplementation(async (flight: string) => old[flight]);
  api.requestBoardRefresh.mockResolvedValue(undefined);
  api.fetchStoredGates.mockResolvedValue(leg('UA2', 'ORD', 'DEN', 300, 450, 0));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function check() {
  fireEvent.change(screen.getByLabelText('Inbound flight number'), { target: { value: 'UA1' } });
  fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: 'UA2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Check' }));
  await tick(0);
}

describe('stored repair through the manual connection form', () => {
  beforeEach(() => {
    api.fetchFlightTimes.mockImplementation(async (flight: string) => flight === 'UA1'
      ? { ...old.UA1, arrival: { gate: {}, landing: {} } } : { ...old.UA2, boardUpdatedAt: NOW });
  });

  it('rechecks the exact inbound once and scores the recovered arrival', async () => {
    api.fetchStoredGates.mockResolvedValue({ ...old.UA1, boardUpdatedAt: NOW });
    render(<ManualConnectionCheck />);
    await check();
    expect(api.fetchStoredGates).toHaveBeenCalledTimes(1);
    expect(api.fetchStoredGates).toHaveBeenCalledWith('UA1', 'LGA', Date.parse(iso(60)) / 1000, expect.anything());
    expect(screen.getByText(/120min connection/)).toBeTruthy();
    expect(api.requestBoardRefresh).not.toHaveBeenCalled();
  });

  it.each([null, leg('UA1', 'LGA', 'ORD', 1500, 1620, 0)])('rejects an absent or wrong-day answer %#', async answer => {
    api.fetchStoredGates.mockResolvedValue(answer);
    render(<ManualConnectionCheck />);
    await check();
    expect(screen.queryByText(/120min connection/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Check United flight status' })).toBeTruthy();
  });

  it('counts a visible missing gate reason once without sending the itinerary', async () => {
    const va = vi.fn();
    const observers = new Set<() => void>();
    vi.stubGlobal('va', va);
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private cb: (entries: unknown[]) => void) {}
      show = () => this.cb([{ isIntersecting:true, intersectionRatio:1, intersectionRect:{width:280,height:64} }]);
      observe() { observers.add(this.show); }
      disconnect() { observers.delete(this.show); }
    });
    const visible = vi.spyOn(document, 'visibilityState','get').mockReturnValue('visible');
    try {
      api.fetchStoredGates.mockResolvedValue(null);
      render(<ManualConnectionCheck />);
      await check();
      const reasons = () => va.mock.calls.filter(([,event]) => event.data?.action === 'missing_arrival');
      expect(reasons()).toEqual([]);
      for (let i=0; i<2; i++) {
        for (const show of observers) show();
        await tick(1100);
      }
      expect(reasons()).toEqual([['event', {
        name:'feature_signal', data:{feature:'connection', action:'missing_arrival', surface:'my_flights'},
      }]]);
      expect(JSON.stringify(va.mock.calls)).not.toMatch(/UA1|UA2|LGA|ORD|DEN/);
    } finally {
      visible.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('ignores the arrival if the onward number changed while waiting', async () => {
    let finish!: (td: unknown) => void;
    api.fetchStoredGates.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<ManualConnectionCheck />);
    await check();
    fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: 'UA3' } });
    expect(api.fetchStoredGates).toHaveBeenCalledTimes(1);
    finish({ ...old.UA1, boardUpdatedAt: NOW });
    await tick(0);
    expect(screen.queryByText(/120min connection/)).toBeNull();
  });

  it('stops at a cancellation', async () => {
    api.fetchFlightTimes.mockImplementation(async (flight: string) => flight === 'UA1'
      ? { ...old.UA1, arrival: { gate: {}, landing: {} } } : { ...old.UA2, cancelled: true });
    render(<ManualConnectionCheck />);
    await check();
    expect(api.fetchStoredGates).not.toHaveBeenCalled();
    expect(api.requestBoardRefresh).not.toHaveBeenCalled();
  });
});

describe('the manual check', () => {
  it('asks only for the old board, says it is waiting, then answers', async () => {
    render(<ManualConnectionCheck />);
    await check();
    expect(screen.getByText(/Getting the latest gate times/)).toBeTruthy();
    expect(api.requestBoardRefresh.mock.calls.map(([b]) => b)).toMatchObject([
      { end: 'departure', hub: 'ORD', dir: 'departures', timestamp: NOW / 1000 },
    ]);
    await tick(5_000);
    expect(screen.getByText(/120min connection/)).toBeTruthy();
    expect(api.fetchStoredGates).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/out of date/)).toBeNull();
  });

  it('still says the reading is old when no new board comes, and does not ask again at once', async () => {
    api.fetchStoredGates.mockResolvedValue(old.UA2);
    render(<ManualConnectionCheck />);
    await check();
    await tick(20_000);
    expect(screen.getByText(/departure update is out of date/)).toBeTruthy();
    expect(api.fetchStoredGates).toHaveBeenCalledTimes(3);
    await tick(4_000);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    await tick(100);
    expect(screen.getByText(/departure update is out of date/)).toBeTruthy();
    expect(api.requestBoardRefresh).toHaveBeenCalledTimes(1);
    expect(api.fetchStoredGates).toHaveBeenCalledTimes(4);
  });

  it('asks for nothing when the readings are current, and stops when the flights are edited', async () => {
    api.fetchFlightTimes.mockImplementation(async (flight: string) => ({ ...old[flight], boardUpdatedAt: NOW }));
    const view = render(<ManualConnectionCheck />);
    await check();
    expect(api.requestBoardRefresh).not.toHaveBeenCalled();
    view.unmount();
    api.fetchFlightTimes.mockImplementation(async (flight: string) => old[flight]);
    render(<ManualConnectionCheck />);
    await check();
    fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: 'UA3' } });
    await tick(30_000);
    expect(api.fetchStoredGates).not.toHaveBeenCalled();
    expect(screen.queryByText(/connection ·/)).toBeNull();
  });
});

describe('waiting', () => {
  it('a second check on a board just asked for waits for it instead of giving up', async () => {
    api.fetchStoredGates.mockImplementation(async () => (Date.now() - NOW < 7_000 ? old.UA2 : leg('UA2', 'ORD', 'DEN', 300, 450, 0)));
    render(<ManualConnectionCheck />);
    await check();
    await tick(2_000);
    fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: 'UA3' } });
    await check();
    expect(screen.getByText(/Getting the latest gate times/)).toBeTruthy();
    await tick(10_000);
    expect(screen.getByText(/120min connection/)).toBeTruthy();
    expect(api.requestBoardRefresh).toHaveBeenCalledTimes(1);
  });

  it('never waits on the refresh request itself, and may ask again when one fails', async () => {
    api.requestBoardRefresh.mockReturnValue(new Promise(() => {}));
    render(<ManualConnectionCheck />);
    await check();
    await tick(5_000);
    expect(screen.getByText(/120min connection/)).toBeTruthy();
    cleanup();
    __resetConnectionRefreshForTests();
    api.requestBoardRefresh.mockReset().mockRejectedValue(new Error('429'));
    api.fetchStoredGates.mockResolvedValue(old.UA2);
    render(<ManualConnectionCheck />);
    await check();
    await tick(20_000);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    await tick(0);
    expect(api.requestBoardRefresh).toHaveBeenCalledTimes(2);
  });

  it('answers a known cancellation at once', async () => {
    api.fetchFlightTimes.mockImplementation(async (flight: string) =>
      (flight === 'UA2' ? { ...old.UA2, cancelled: true, status: 'canceled' } : old[flight]));
    render(<ManualConnectionCheck />);
    await check();
    expect(screen.getByText('AT RISK')).toBeTruthy();
    expect(api.requestBoardRefresh).not.toHaveBeenCalled();
  });

  it('shares reads between many saved pairs, stays under the rate limit and updates them all', async () => {
    const ins = ['UA11', 'UA12', 'UA13', 'UA14'], outs = ['UA21', 'UA22', 'UA23', 'UA24'];
    const make = (f: string, age: number) => (ins.includes(f) ? leg(f, 'LGA', 'ORD', 60, 180, age) : leg(f, 'ORD', 'DEN', 300, 450, age));
    api.fetchFlightTimes.mockImplementation(async (f: string) => make(f, 90));
    api.fetchStoredGates.mockImplementation(async (f: string) => make(f, 0));
    const idents = [...ins, ...outs], watched = idents.map((flight) => ({ flight })) as any[], flights: any[] = [];
    const { result } = renderHook(() => {
      const { times } = useFlightTimes(idents, flights, watched);
      const w = (f: string) => ({ w: { flight: f }, td: times[f]?.data ?? {} });
      const connections = ins.flatMap((a) => outs.map((b) => ({ hub: 'ORD', inbound: w(a), outbound: w(b) }))) as any[];
      useConnectionRefresh({ connections, times, watched, flights, active: true, minute: 0 });
      return times;
    });
    for (let i = 0; i < 30; i += 1) await tick(1_000);
    expect(idents.map((f) => result.current[f].data?.boardUpdatedAt)).toEqual(idents.map(() => NOW));
    expect(api.requestBoardRefresh).toHaveBeenCalledTimes(2);
    expect(api.fetchStoredGates.mock.calls.length + api.fetchFlightTimes.mock.calls.length).toBeLessThan(30);
  });
});

it('updates a saved connection on screen, and a later cached answer cannot undo it', async () => {
  const watched = [{ flight: 'UA1' }, { flight: 'UA2' }] as any[];
  const idents = ['UA1', 'UA2'];
  const flights: any[] = [];
  const { result, rerender } = renderHook(({ active }) => {
    const { times } = useFlightTimes(idents, flights, watched);
    const conn = { hub: 'ORD', inbound: { w: watched[0], td: times.UA1?.data }, outbound: { w: watched[1], td: times.UA2?.data } } as any;
    const refreshing = useConnectionRefresh({ connections: [conn], times, watched, flights, active, minute: 0 });
    return { times, refreshing };
  }, { initialProps: { active: false } });
  await tick(0);
  expect(api.requestBoardRefresh).not.toHaveBeenCalled();
  rerender({ active: true });
  await tick(0);
  expect([...result.current.refreshing]).toEqual(['UA1-UA2']);
  await tick(5_000);
  expect(result.current.refreshing.size).toBe(0);
  expect(result.current.times.UA2.data?.boardUpdatedAt).toBe(NOW);
  await tick(8 * MIN);
  expect(api.fetchFlightTimes.mock.calls.filter(([f]) => f === 'UA2').length).toBeGreaterThan(1);
  expect(result.current.times.UA2.data?.boardUpdatedAt).toBe(NOW);
  expect(api.requestBoardRefresh).toHaveBeenCalledTimes(1);
  // Past the caches' reach the server's word stands, whatever its clocks say.
  api.fetchStoredGates.mockResolvedValue(null);
  api.fetchFlightTimes.mockImplementation(async (f: string) => (f === 'UA2' ? { ...old.UA2, cancelled: true, status: 'canceled' } : old[f]));
  await tick(8 * MIN);
  expect(result.current.times.UA2.data?.cancelled).toBe(true);
});

describe('the rules', () => {
  const conn = (a: any, b: any, hub = 'ORD') => ({ hub, inbound: { w: {}, td: a }, outbound: { w: {}, td: b } });
  it('names both old boards, for the right day, and none outside the hubs or a day away', () => {
    expect(staleGateBoards(conn(leg('UA1', 'LGA', 'ORD', 60, 180, 90), old.UA2), NOW).map((b: any) => b.dir)).toEqual(['arrivals', 'departures']);
    expect(staleGateBoards(conn(old.UA1, leg('UA2', 'ORD', 'DEN', 900, 1000, 90)), NOW)[0].timestamp).toBe(Date.parse(iso(900)) / 1000);
    expect(staleGateBoards(conn(old.UA1, leg('UA2', 'ORD', 'DEN', 2000, 2100, 90)), NOW)).toEqual([]);
    expect(staleGateBoards(conn(old.UA1, old.UA2, 'BOS'), NOW)).toEqual([]);
  });

  it('takes a newer reading of the same leg and keeps what the tracker saw', () => {
    const flown = leg('UA2', 'ORD', 'DEN', 0, 150, 90, { status: 'en-route', registration: 'N1', cancelled: false });
    flown.departure.takeoff.actual = iso(12);
    const next = leg('UA2', 'ORD', 'DEN', 5, 155, 0);
    expect(withNewestBoard(flown, next)).toMatchObject({
      status: 'en-route', registration: 'N1', boardUpdatedAt: NOW,
      departure: { gate: { scheduled: iso(5) }, takeoff: { actual: iso(12) } },
    });
    const canceled = leg('UA2', 'ORD', 'DEN', 300, 450, 0, { cancelled: true, status: 'canceled' });
    expect(withNewestBoard(old.UA2, canceled)).toMatchObject({ cancelled: true, status: 'canceled' });
  });

  it('takes a new delay or cancellation although the other hub has not heard of it', () => {
    const clocks = (departure: number, arrival: number) => ({ gateUpdatedAt: { departure: NOW - departure * MIN, arrival: NOW - arrival * MIN } });
    const boards = (...ages: number[]) => ({ boardsReadAt: ages.map((age) => NOW - age * MIN) });
    const before = { ...old.UA2, ...clocks(70, 70), ...boards(70, 180) };
    const canceled = leg('UA2', 'ORD', 'DEN', 300, 450, 180, { ...clocks(180, 180), ...boards(0, 180), cancelled: true, status: 'canceled' });
    expect(withNewestBoard(before, canceled)).toMatchObject({ cancelled: true });
    // And the old answer, seen again through a cache, does not undo it.
    expect(withNewestBoard(before, withNewestBoard(before, canceled)).cancelled).toBe(true);
    expect(withNewestBoard(canceled, before)).toBe(canceled);
  });

  it('ignores an older reading, another day and a failed answer', () => {
    const now = leg('UA2', 'ORD', 'DEN', 300, 450, 0);
    expect(withNewestBoard(now, old.UA2)).toBe(now);
    expect(withNewestBoard(old.UA2, leg('UA2', 'ORD', 'DEN', 1740, 1890, 0))).toBe(old.UA2);
    expect(withNewestBoard(old.UA2, { success: false })).toBe(old.UA2);
    expect(withNewestBoard(old.UA2, null)).toBe(old.UA2);
  });

  it('says a saved pair is updating, but never over a cancellation', () => {
    const read = (b: any) => connectionOutlook({ conn: conn(old.UA1, b), feedFreshness: 'live', nowMs: NOW, refreshing: true } as any);
    expect(read(old.UA2)).toMatchObject({ level: 'unknown', title: 'Getting the latest gate times' });
    expect(read({ ...old.UA2, cancelled: true }).level).toBe('disrupted');
  });
});

describe('manual lookup recovery', () => {
  const current = { ...old.UA2, boardUpdatedAt: NOW };
  const absent = async (status = 404) => { throw new ApiError(status, 'Fixture'); };

  it('distinguishes an outbound HTTP 404 and tries the connecting airport on stored boards only', async () => {
    api.fetchFlightTimes.mockImplementation(async (flight: string, _signal: AbortSignal, from?: string) =>
      flight === 'UA1' ? old.UA1 : from === 'ORD' ? current : absent());
    render(<ManualConnectionCheck />);
    await check();
    expect(api.fetchFlightTimes).toHaveBeenCalledTimes(3);
    expect(api.fetchFlightTimes).toHaveBeenLastCalledWith('UA2', expect.anything(), 'ORD', undefined, true);
    expect(screen.getByText(/120min connection/)).toBeTruthy();
  });

  it.each([undefined, { ...current, flight: 'UA22' }, leg('UA2', 'ORD', 'DEN', 1740, 1890, 0)])(
      'never scores a missing or unrelated onward answer %#', async answer => {
    api.fetchFlightTimes.mockImplementation(async (flight: string, _signal: AbortSignal, from?: string) =>
      flight === 'UA1' ? old.UA1 : from && answer ? answer : absent());
    render(<ManualConnectionCheck />);
    await check();
    expect(screen.getByText(/No current flight times for UA2\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Check United flight status' })).toBeTruthy();
    expect(screen.queryByText('SAFE')).toBeNull();
    expect(api.fetchStoredGates).not.toHaveBeenCalled();
  });

  it('uses the selected departure pin to recover a negative cache entry without a second paid request', async () => {
    const dep = Date.parse(iso(60)) / 1000;
    api.fetchFlightTimes.mockImplementation(async (flight: string) => flight === 'UA1' ? absent() : current);
    api.fetchStoredGates.mockResolvedValue(old.UA1);
    render(<ManualConnectionCheck initial={{ inbound: 'UA1', outbound: '', leg: { from:'LGA', to:'ORD', dep } }} />);
    fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: 'UA-002' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    await tick(0);
    expect(api.fetchStoredGates).toHaveBeenCalledWith('UA1','LGA',dep,expect.anything());
    expect(screen.getByText(/120min connection/)).toBeTruthy();
    api.fetchStoredGates.mockResolvedValue(leg('UA1', 'LGA', 'ORD', 1500, 1620, 0));
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    await tick(0);
    expect(screen.getByText(/verify the selected leg/)).toBeTruthy();
    expect(screen.queryByText('SAFE')).toBeNull();
  });

  it('preserves a single known gate time and never scores a landing as a gate arrival', async () => {
    api.fetchFlightTimes.mockImplementation(async (flight: string) =>
      flight === 'UA1' ? { ...old.UA1, arrival: { gate:{}, landing:{ actual:iso(-2) } } } : current);
    api.fetchStoredGates.mockResolvedValue(null);
    render(<ManualConnectionCheck />);
    await check();
    expect(screen.getByText(/UA2 · scheduled gate departure at ORD · Tue, Dec 22, 7:00.*CST/)).toBeTruthy();
    expect(screen.getByText('NO DATA')).toBeTruthy();
    expect(screen.queryByText('SAFE')).toBeNull();
  });

  it.each([429, 503])('leaves HTTP %i as unavailable and does not retry', async status => {
    api.fetchFlightTimes.mockImplementation(async (flight: string) => flight === 'UA1' ? old.UA1 : absent(status));
    render(<ManualConnectionCheck />);
    await check();
    expect(api.fetchFlightTimes).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/temporarily unavailable/)).toBeTruthy();
    expect(screen.queryByText(/Check the flight numbers/)).toBeNull();
  });
});

describe('manual service-day ambiguity', () => {
  it('withholds SAFE for an unpinned overnight mismatch and names both airport dates', async () => {
    api.fetchFlightTimes.mockImplementation(async (flight: string) => flight === 'UA1'
      ? old.UA1 : leg('UA2', 'ORD', 'DEN', 1740, 1890, 0));
    render(<ManualConnectionCheck />);
    await check();
    expect(screen.getByText(/Check the dates on your ticket.*Tue, Dec 22.*Wed, Dec 23/)).toBeTruthy();
    expect(screen.queryByText('SAFE')).toBeNull();
    expect(screen.getByRole('link', { name: 'Check United flight status' })).toBeTruthy();
  });

  it('preserves an explicitly dated departure on a long layover', async () => {
    const dep = Date.parse(iso(60)) / 1000;
    api.fetchFlightTimes.mockImplementation(async (flight: string) => flight === 'UA1'
      ? old.UA1 : leg('UA2', 'ORD', 'DEN', 720, 870, 0));
    render(<ManualConnectionCheck initial={{ inbound: 'UA1', outbound: '', leg: { from:'LGA', to:'ORD', dep } }} />);
    fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: 'UA2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    await tick(0);
    expect(screen.getByText(/540min connection/)).toBeTruthy();
  });

  it.each([{cancelled: true}, {diverted: true}])('always puts a disruption first %#', async disruption => {
    api.fetchFlightTimes.mockImplementation(async (flight: string) => flight === 'UA1'
      ? old.UA1 : leg('UA2', 'ORD', 'DEN', 1740, 1890, 0, disruption));
    render(<ManualConnectionCheck />);
    await check();
    expect(screen.getByText('AT RISK')).toBeTruthy();
    expect(screen.queryByText(/Check the dates on your ticket/)).toBeNull();
  });

  it('keeps a normal scheduled connection when a real delay lengthens the layover', async () => {
    const delayed = leg('UA2', 'ORD', 'DEN', 300, 450, 0);
    delayed.departure.gate.estimated = iso(780);
    api.fetchFlightTimes.mockImplementation(async (flight: string) => flight === 'UA1' ? old.UA1 : delayed);
    render(<ManualConnectionCheck />);
    await check();
    expect(screen.getByText(/600min connection/)).toBeTruthy();
  });
});
