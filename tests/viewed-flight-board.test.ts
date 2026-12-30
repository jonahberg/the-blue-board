// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { oldBoard, requestViewedBoard } from '../src/lib/viewed-flight-board';

const now = Date.parse('2026-12-30T19:25:00Z');
const min = 60_000;
const leg = { from: 'RSW', to: 'ORD', dep: now + 10 * min, arr: now + 215 * min, observed: now - 85 * min, state: 'delayed' };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('selects the inbound board when only the destination is covered', () => {
  expect(oldBoard(leg, now)).toEqual({ hub: 'ORD', dir: 'arrivals', timestamp: now / 1000 });
  expect(oldBoard({ ...leg, from: 'IAH' }, now)).toMatchObject({ hub: 'IAH', dir: 'departures' });
  for (const patch of [{ to: 'MIA' }, { observed: now - 60 * min }, { state: 'in-air' }, { state: 'landed' },
    { state: 'canceled' }, { dep: now + 181 * min }, { arr: now + 86400000 }, { observed: 0 }]) {
    expect(oldBoard({ ...leg, ...patch }, now)).toBeNull();
  }
});

it('only an active reader asks, once per board, without official or scraper fallback', () => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const fetch = vi.fn().mockResolvedValue({ body: null });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('navigator', { userActivation: { hasBeenActive: false } });
  requestViewedBoard([leg]);
  expect(fetch).not.toHaveBeenCalled();
  requestViewedBoard([leg], true);
  requestViewedBoard([leg], true);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe('/api/schedule?hub=ORD&dir=arrivals&timestamp=' + now / 1000 + '&officialFallback=0&scraperFallback=0');
});
