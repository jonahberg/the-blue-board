// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { METAR_SHARED_COPY_STATIONS } from '../src/lib/metar-shared.js';
import { WeatherProvider, useWeather } from '../src/app/state/weather';

const api = vi.hoisted(() => ({
  fetchMetarBatch: vi.fn(), fetchNas: vi.fn(), fetchFaa: vi.fn(),
}));
const state = vi.hoisted(() => ({ watched: [] as { route: string }[] }));
vi.mock('../src/app/data/api', () => api);
vi.mock('../src/app/state/watch', () => ({ useWatch: () => state }));
vi.mock('../src/app/state/schedule', () => ({ useSchedule: () => ({ boards: {} }) }));

let weather: ReturnType<typeof useWeather>;
function Probe() {
  weather = useWeather();
  return null;
}
const hub = { icaoId: 'KORD', temp: 10 };
const extra = { icaoId: 'KBOS', temp: 20, rawOb: 'KBOS 201800Z 23005KT 10SM CLR 20/12 A3000' };
async function start() {
  await act(async () => { render(<WeatherProvider><Probe /></WeatherProvider>); });
}

beforeEach(() => {
  state.watched = [{ route: 'ORD-BOS' }, { route: 'BOS-LAX' }];
  api.fetchFaa.mockResolvedValue({ airports: [], asOfMs: Date.now() });
  api.fetchNas.mockResolvedValue({ active: [], planned: [] });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('publishes the warmed hub batch without waiting for a saved route and merges it later', async () => {
  const slow = Promise.withResolvers<unknown[]>();
  api.fetchMetarBatch.mockResolvedValueOnce([hub]).mockReturnValueOnce(slow.promise);
  await start();
  expect(api.fetchMetarBatch.mock.calls.map(([ids]) => ids)).toEqual([METAR_SHARED_COPY_STATIONS, ['KBOS']]);
  expect(weather.loading).toBe(false);
  expect(weather.metarByHub).toEqual({ ORD: hub });
  expect(weather.faaAsOf).toBeTypeOf('number');
  await act(async () => slow.resolve([extra, { ...hub, temp: 99 }]));
  expect(weather.metarByHub).toEqual({ ORD: hub, BOS: extra });
  expect(weather.weatherOpsByHub.BOS.tempC).toBe(20);
});

it('does not fetch empty batches or hold up hub observations for NAS', async () => {
  state.watched = [];
  const nas = Promise.withResolvers<unknown>();
  api.fetchNas.mockReturnValue(nas.promise);
  api.fetchMetarBatch.mockResolvedValue([hub]);
  await start();
  expect(api.fetchMetarBatch).toHaveBeenCalledTimes(1);
  expect(weather.metarByHub.ORD).toEqual(hub);
  expect(weather.loading).toBe(true); // a deep link to the NAS panel still has to wait
  await act(async () => nas.reject(new Error('offline')));
  expect(weather.loading).toBe(false);
});

it('keeps the hub retry available if only a route airport answers', async () => {
  api.fetchMetarBatch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([extra]);
  await start();
  expect(weather.metarByHub).toEqual({ BOS: extra });
  expect(weather.metarFailed).toBe(true);
});

it('releases the FAA picture immediately, cancels old requests and ignores late results', async () => {
  const old = Promise.withResolvers<unknown[]>();
  api.fetchMetarBatch.mockReturnValueOnce(old.promise).mockResolvedValueOnce([extra]);
  await start();
  expect(weather.faaAsOf).toBeTypeOf('number');
  const signal = api.fetchMetarBatch.mock.calls[0][1];
  api.fetchMetarBatch.mockResolvedValueOnce([hub]).mockResolvedValueOnce([]);
  await act(async () => weather.refresh());
  expect(signal.aborted).toBe(true);
  await act(async () => old.resolve([{ ...hub, temp: -99 }]));
  expect(weather.metarByHub.ORD).toEqual(hub);
  expect(weather.metarByHub.BOS).toMatchObject({ ...extra, stale: true });
  expect(weather.weatherOpsByHub.BOS).toBeUndefined();
});

it('aborts a stalled request and keeps the last usable observation on an empty refresh', async () => {
  vi.useFakeTimers();
  state.watched = [];
  api.fetchMetarBatch.mockResolvedValueOnce([hub]).mockResolvedValueOnce([{ icaoId: 'KORD' }]);
  await start();
  await act(async () => weather.refresh());
  expect(weather.metarByHub.ORD).toMatchObject({ ...hub, stale: true });
  api.fetchMetarBatch.mockImplementationOnce((_, signal) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(new Error('aborted')))));
  await act(async () => weather.refresh());
  expect(weather.loading).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(weather.loading).toBe(false);
  expect(weather.metarByHub.ORD).toMatchObject({ ...hub, stale: true });
});

it('expires a saved report and its risk factors without renewing it on every poll', async () => {
  vi.useFakeTimers();
  state.watched = [];
  const old = { ...hub, stale: true, cachedAt: Date.now() - 6 * 3600_000 + 1000 };
  api.fetchMetarBatch.mockResolvedValue([old]);
  await start();
  expect(weather.metarByHub.ORD).toEqual(old);
  expect(weather.weatherOpsByHub.ORD).toBeUndefined();
  vi.setSystemTime(Date.now() + 2000);
  await act(async () => weather.refresh());
  expect(weather.metarByHub.ORD).toBeUndefined();
  expect(weather.weatherOpsByHub.ORD).toBeUndefined();
  expect(weather.metarFailed).toBe(true);
});

it('drops a route report when the airport leaves the watch list', async () => {
  api.fetchMetarBatch.mockResolvedValueOnce([hub]).mockResolvedValueOnce([extra]);
  await start();
  expect(weather.metarByHub.BOS).toEqual(extra);
  state.watched = [];
  api.fetchMetarBatch.mockResolvedValueOnce([hub]);
  await act(async () => weather.refresh());
  expect(weather.metarByHub.BOS).toBeUndefined();
  expect(weather.weatherOpsByHub.BOS).toBeUndefined();
});
