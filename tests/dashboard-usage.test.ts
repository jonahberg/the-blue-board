// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useDashboardUsage } from '../src/app/hooks/useDashboardUsage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { observeScreens, skipUsage, type Screen } from '../src/lib/screen-time';
import { createAircraftDepth, createFlightDepth, recordVisitDay, VISIT_DAYS_KEY } from '../src/lib/visit-depth';
import { createSearchResolution, endSearchAttempt, observeSearchResolution } from '../src/lib/search-resolution';
import { trackFeature, trackSignal } from '../src/lib/feature-events';
import { TRACKED_TABS } from '../src/lib/view-tracking.js';

const send = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  send.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});
const readings = () => send.mock.calls.filter(([event]) => event === 'screen_time').map(([, data]) => data);

it('resumes accumulated foreground time per screen without counting hidden, cached or overlapping tabs', () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const usage = observeScreens(document, send);
  usage.view('live');
  vi.advanceTimersByTime(10_000);
  usage.view('flight_sheet');
  vi.advanceTimersByTime(10_000);
  usage.view('live');
  usage.view('live');
  visibility.mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(600_000);
  visibility.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pagehide'));
  vi.advanceTimersByTime(600_000);
  window.dispatchEvent(new Event('pageshow'));
  vi.advanceTimersByTime(4_999);
  expect(readings()).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(readings()).toEqual([
    { screen: 'live', kind: 'visible', threshold: '15s' },
    { screen: 'live', kind: 'passive', threshold: '15s' },
  ]);
  expect(send.mock.calls.filter(([event]) => event === 'screen_transition').map(([, data]) => data)).toEqual([
    { from: 'entry', to: 'live' }, { from: 'live', to: 'flight_sheet' }, { from: 'flight_sheet', to: 'live' },
  ]);
  usage.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('splits recent input from monitoring and sends every threshold once without a heartbeat', () => {
  const listen = vi.spyOn(document, 'addEventListener');
  const usage = observeScreens(document, send);
  usage.view('schedule');
  const down = listen.mock.calls.find(([type]) => type === 'keydown')![1] as EventListener;
  down({ isTrusted: true } as Event);
  vi.advanceTimersByTime(30_000);
  expect(readings().map(({ kind }) => kind)).toEqual(['visible', 'active', 'visible', 'active']);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 's' })); // synthetic input
  vi.advanceTimersByTime(15_000);
  expect(readings().at(-1)).toEqual({ screen: 'schedule', kind: 'passive', threshold: '15s' });
  for (let i = 0; i < 120; i++) {
    down({ isTrusted: true } as Event);
    vi.advanceTimersByTime(30_000);
  }
  vi.advanceTimersByTime(3_700_000);
  for (const mode of ['visible', 'active', 'passive']) {
    expect(readings().filter(({ kind }) => kind === mode).map(({ threshold }) => threshold))
      .toEqual(['15s', '30s', '1m', '5m', '15m', '1h']);
  }
  expect(vi.getTimerCount()).toBe(0);
  usage.stop();
});

it('counts only fixed screen labels and reduces even an internal flight referrer to a page class', () => {
  vi.spyOn(document, 'referrer', 'get').mockReturnValue(location.origin + '/flight/UA123?from=ORD');
  const usage = observeScreens(document, send);
  usage.view('UA123' as Screen);
  for (const tab of TRACKED_TABS) usage.view(tab as Screen);
  usage.stop();
  expect(send).toHaveBeenCalledTimes(TRACKED_TABS.length);
  expect(send.mock.calls[0][1].from).toBe('flight_page');
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/UA123|ORD/);
});

it('honors QA after the URL has been rewritten', () => {
  expect(skipUsage({ navigator: {}, location: { search: '?bb_qa=1' } } as Window)).toBe(true);
  expect(skipUsage({ navigator: { webdriver: true } } as Window)).toBe(true);
  expect(skipUsage({ bbSkipAnalytics: true } as unknown as Window)).toBe(true);
});

it('counts distinct canonical numbers only in memory and reports only five band boundaries', () => {
  const opened = createFlightDepth(send);
  for (const input of [null, 'N123UA', 'UA001', 'UAL1', 'UA 1', 'UA1']) opened(input);
  expect(send.mock.calls).toEqual([['flight_depth', { band: '1' }]]);
  for (let i = 1; i <= 40; i++) opened('UA' + i);
  expect(send.mock.calls.map(([, data]) => data.band)).toEqual(['1', '2_5', '6_10', '11_25', '26_plus']);
  expect(localStorage.length).toBe(0);
  expect(JSON.stringify(send.mock.calls)).not.toContain('UA');
});

it('deduplicates planes separately from flight numbers without storing or sending registrations', () => {
  const count = createAircraftDepth(send);
  for (const tail of [null, '', 'UA17', 'n123ua', 'N-123UA', 'N765BB']) count(tail);
  expect(send.mock.calls).toEqual([['aircraft_depth', { band: '1' }], ['aircraft_depth', { band: '2_5' }]]);
  expect(localStorage.length).toBe(0);
});

it('counts active UTC days once per day and expires old days without sending dates or browser IDs', () => {
  const day = 86_400_000;
  const start = Date.UTC(2026, 11, 15);
  for (let i = 0; i < 15; i++) {
    recordVisitDay(localStorage, start + i * day, send);
    recordVisitDay(localStorage, start + i * day + 86_399_999, send);
  }
  expect(send).toHaveBeenCalledTimes(15);
  expect(send.mock.calls[14]).toEqual(['visit_frequency', { days: '15_30' }]);
  recordVisitDay(localStorage, start + 43 * day, send);
  expect(send.mock.calls.at(-1)).toEqual(['visit_frequency', { days: '2_3' }]);
  recordVisitDay(localStorage, start + 73 * day, send);
  expect(send.mock.calls.at(-1)).toEqual(['visit_frequency', { days: '1' }]);
  localStorage.setItem(VISIT_DAYS_KEY, 'bad data');
  recordVisitDay(localStorage, start, send);
  expect(localStorage.getItem(VISIT_DAYS_KEY)).toMatch(/^\d+:1$/);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  send.mockClear();
  recordVisitDay(localStorage, start + day, send);
  recordVisitDay(null, start, send);
  expect(send).not.toHaveBeenCalled();
});

it('connects misses to one subsequent selection, without treating an edit as the same search', () => {
  const attempt = createSearchResolution(send);
  attempt.signal('no_match');
  attempt.end('edit');
  attempt.signal('partial_coverage');
  attempt.signal('match_live');
  attempt.select('choose_live');
  attempt.end('close');
  expect(send.mock.calls).toEqual([
    ['search_resolution', { initial: 'no_match', result: 'started', queryState: 'original' }],
    ['search_resolution', { initial: 'no_match', result: 'live_selected', queryState: 'edited' }],
  ]);
});

it.each(['lookup_success', 'lookup_previous', 'lookup_paused', 'lookup_error', 'lookup_empty'])(
  'counts %s only after a real fallback handoff', result => {
    const attempt = createSearchResolution(send);
    attempt.signal(result);
    attempt.signal('lookup_available');
    attempt.signal('no_coverage');
    attempt.select('choose_lookup');
    attempt.end('close');
    attempt.signal(result);
    attempt.end('lookup_closed');
    expect(send.mock.calls.map(([, data]) => data.result)).toEqual(['started', result]);
  },
);

it('keeps an early lookup, cancellation, history click and unresolved exit distinct in the wired tracker', () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  const stop = observeSearchResolution(window);
  trackSignal('search', 'lookup_available', 'search_palette');
  trackFeature('search', 'choose_lookup', 'search_palette');
  endSearchAttempt('close');
  endSearchAttempt('lookup_closed');
  trackSignal('search', 'no_match', 'search_palette');
  trackFeature('search', 'flight_page', 'search_palette');
  trackSignal('search', 'partial_coverage', 'search_palette');
  window.dispatchEvent(new Event('pagehide'));
  stop();
  expect(va.mock.calls.filter(([, e]) => e.name === 'search_resolution').map(([, e]) => e.data.result))
    .toEqual(['started', 'lookup_cancelled', 'started', 'history_link', 'started', 'page_exit']);
});


it('defers counting the dashboard and its selected flight until shown and ignores QA traffic', () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const mount = () => renderHook(() => useDashboardUsage('flight_sheet', { kind: 'ident', ident: 'UA21' }, false));
  const hook = mount();
  expect(va).not.toHaveBeenCalled();
  expect(localStorage.getItem(VISIT_DAYS_KEY)).toBeNull();
  visibility.mockReturnValue('visible');
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  hook.rerender();
  hook.unmount();
  expect(va.mock.calls.map(([, event]) => event.name)).toEqual(['screen_transition', 'visit_frequency', 'flight_depth']);
  expect(JSON.stringify(va.mock.calls)).not.toContain('UA21');
  localStorage.clear();
  va.mockClear();
  vi.stubGlobal('bbSkipAnalytics', true);
  mount().unmount();
  expect(va).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it('does not attribute a normal lookup to fallback if preload found an exact answer', () => {
  const attempt = createSearchResolution(send);
  attempt.signal('lookup_available');
  attempt.signal('match_schedule');
  attempt.select('choose_lookup');
  attempt.end('close');
  attempt.end('lookup_closed');
  expect(send).not.toHaveBeenCalled();
});
