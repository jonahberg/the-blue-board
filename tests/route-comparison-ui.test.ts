// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initRouteComparison } from '../src/scripts/route-comparison';

const shell = readFileSync('src/components/site/RouteComparison.astro', 'utf8').split('---')[2];
const now = Date.parse('2026-12-20T13:00:00Z');
const minute = now / 60_000;
const route = { from: 'ORD', to: 'DEN' };

function leg(flight_no: string, offset: number, day: number, delay = 0) {
  const sched_dep = minute + offset + 1440 * day;
  const sched_arr = sched_dep + 170;
  const past = day < 0;
  return {
    origin: 'ORD', dest: 'DEN', flight_no, sched_dep, sched_arr,
    dep_basis: past ? 'gate' : null, arr_basis: past ? 'gate' : null,
    dep_at: past ? sched_dep + delay : null, arr_at: past ? sched_arr + delay : null,
    outcome: past ? 'operated' : 'unknown', final: past, last_seen: minute,
    aircraft_code: 'B738', service_date: new Date(sched_dep * 60_000).toISOString().slice(0, 10),
  };
}
function payload() {
  return { ...route, asOf: now, today: '2026-12-20', start: '2026-11-22', end: '2026-12-19', rows: [
    leg('UA1', 100, 0), leg('UA2', 200, 0), leg('UA3', 250, 1),
    ...Array.from({ length: 8 }, (_, i) => leg('UA1', 100, -i - 1, 45)),
    ...Array.from({ length: 8 }, (_, i) => leg('UA2', 200, -i - 1, i === 0 ? 35 : 10)),
  ] };
}
const fetchMock = vi.fn();
let dispose: () => void;
const get = <T extends HTMLElement = HTMLElement>(key: string) => document.querySelector<T>(`[data-rc="${key}"]`)!;
function mount(staticPage = true) {
  const root = new DOMParser().parseFromString(shell, 'text/html').querySelector<HTMLElement>('[data-route-comparison]')!;
  root.dataset.from = staticPage ? route.from : '';
  root.dataset.to = staticPage ? route.to : '';
  root.hidden = !staticPage;
  document.body.replaceChildren(document.adoptNode(root));
  dispose = initRouteComparison(root);
  return root;
}
const choose = (detail: unknown) => window.dispatchEvent(new CustomEvent('bb:route', { detail }));
const change = (key: string, value: string) => {
  const field = get<HTMLInputElement>(key);
  field.value = value;
  field.dispatchEvent(new Event(key === 'minutes' ? 'input' : 'change'));
};
const flights = () => [...get('flights').querySelectorAll('a')].map((a) => a.textContent);
const flush = async () => { await vi.advanceTimersByTimeAsync(0); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  fetchMock.mockReset().mockImplementation(async () => Response.json(payload()));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  dispose?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('departure comparison', () => {
  it('compares reliability with earliest arrival and reorders locally with dated links and sample sizes', async () => {
    mount();
    expect(get('status').textContent).toContain('Checking ORD to DEN');
    await flush();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/route?from=ORD&to=DEN');
    expect(flights()).toEqual(['UA2', 'UA1']);
    expect(get('flight').getAttribute('href')).toBe('/flight/UA2?from=ORD&to=DEN&date=2026-12-20');
    expect(get('sample').textContent).toContain('7 of 8 departures');
    expect(get('later')).toBeNull();
    expect(get('results').textContent).not.toMatch(/backup|later that day|later nonstops/i);
    expect(get('takeaway').textContent).toMatch(/UA2.*7 of 8.*UA1.*1 hr 40 min earlier/);
    expect(get('aircraft').textContent).toBe('B738');
    expect(get('departure').textContent).toMatch(/ORD .+ CST/);
    expect(get('arrival').textContent).toMatch(/DEN .+ MST/);
    expect(get('windows').textContent).toContain('on time');
    change('sort', 'arrival');
    expect(flights()).toEqual(['UA1', 'UA2']);
    expect(get('takeaway').textContent).toMatch(/UA1.*earliest/);
    get('tomorrow').click();
    expect(get('tomorrow').getAttribute('aria-pressed')).toBe('true');
    expect(flights()).toEqual(['UA3']);
    expect(get('takeaway').textContent).toMatch(/^UA3 is scheduled to arrive/);
    expect(get('flight').getAttribute('href')).toContain('date=2026-12-21');
    expect(get('sample').textContent).toBe('No recent record');
    expect(get('bar').hidden).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('qualifies an earlier scheduled arrival when that departure is delayed', async () => {
    const answer = payload();
    const first = answer.rows[0];
    fetchMock.mockResolvedValueOnce(Response.json({ ...answer, rows: [
      { ...first, dep_basis: 'estimate', dep_at: first.sched_dep + 45 }, ...answer.rows.slice(1),
    ] }));
    mount();
    await flush();
    expect(get('takeaway').textContent).toMatch(/UA1.*1 hr 40 min earlier.*45 min departure delay/);
  });

  it('changes the historical gate comparison and rejects invalid layovers without a request', async () => {
    mount();
    await flush();
    expect(get('impact').textContent).toBe('');
    const panel = get<HTMLDetailsElement>('connection');
    panel.open = true;
    change('onward', 'domestic');
    change('minutes', '200');
    expect(get('impact').textContent).toContain('8 of 8');
    expect(get('target').textContent).toContain('target at DEN');
    change('minutes', '10');
    expect(get('impact').textContent).toContain('0 of 8');
    change('minutes', '481');
    expect(get('minutes').getAttribute('aria-invalid')).toBe('true');
    expect(get('impact').textContent).toBe('');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('separates prefills and history from manual results and ignores local repaints', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    mount(false);
    choose(route);
    await flush();
    choose({ ...route, fromHistory: true });
    await flush();
    choose({ ...route, submitted: true });
    await flush();
    change('sort', 'arrival');
    get('tomorrow').click();
    const outcome = (surface: string) => ['event', { name: 'feature_signal', data: {
      feature: 'route_compare', action: 'comparison_loaded', surface,
    } }];
    expect(va.mock.calls).toEqual([
      outcome('route_link'),
      outcome('route_history'),
      ['event', { name: 'feature_used', data: { feature: 'route_compare', action: 'results', surface: 'route_page' } }],
      outcome('route_manual'),
    ]);
  });

  it('distinguishes an empty display from a failed request', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    fetchMock.mockResolvedValueOnce(Response.json({ ...payload(), rows: [] }));
    mount();
    await flush();
    expect(va.mock.calls).toEqual([['event', { name: 'feature_signal', data: {
      feature: 'route_compare', action: 'comparison_empty', surface: 'route_static',
    } }]]);
  });

  it('aborts superseded queries and clears the result on browser back, including a late response', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    const root = mount(false);
    expect(fetchMock).not.toHaveBeenCalled();
    choose({ from: 'ATL', to: 'bad/path' });
    expect(fetchMock).not.toHaveBeenCalled();
    let finish!: (answer: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    choose({ from: 'ord', to: 'sfo' });
    choose({ from: 'ORD', to: 'SFO' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    choose(route);
    await flush();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(flights()).toHaveLength(2);
    finish(Response.json({ error: 'old' }, { status: 503 }));
    await flush();
    expect(get('retry-wrap').hidden).toBe(true);
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    choose({ from: 'ORD', to: 'IAD' });
    choose({ from: '', to: '' });
    expect(fetchMock.mock.calls[2][1].signal.aborted).toBe(true);
    expect(root.hidden).toBe(true);
    expect(flights()).toEqual([]);
    expect(va).toHaveBeenCalledTimes(1);
  });

  it('distinguishes a missing route from an outage and restores results on retry', async () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 404 }))
      .mockResolvedValueOnce(Response.json({}, { status: 503 }));
    mount();
    await flush();
    expect(get('status').textContent).toMatch(/No recent record for ORD to DEN/);
    get('retry').click();
    await flush();
    expect(get('status').textContent).toMatch(/temporarily unavailable/);
    get('retry').click();
    await flush();
    expect(get('results').hidden).toBe(false);
    expect(flights()).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(va.mock.calls.map(([, event]) => [event.name, event.data.action, event.data.surface])).toEqual([
      ['feature_signal', 'comparison_missing', 'route_static'],
      ['feature_signal', 'comparison_error', 'route_retry'],
      ['feature_signal', 'comparison_loaded', 'route_retry'],
    ]);
  });

  it('bounds a stalled request and offers retry', async () => {
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    mount();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(get('retry-wrap').hidden).toBe(false);
  });

  it('does not display a mismatched route or markup from the response', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ...payload(), from: 'LAX' }));
    mount();
    await flush();
    expect(get('results').hidden).toBe(true);
    const answer = payload();
    answer.rows[0].aircraft_code = '<img src=x onerror=alert(1)>';
    fetchMock.mockResolvedValueOnce(Response.json(answer));
    get('retry').click();
    await flush();
    expect(get('flights').querySelector('img')).toBeNull();
    expect(get('flights').textContent).toContain('Aircraft TBD');
  });
});

it('keeps sparse samples as counts and hides layover controls outside the United hubs', async () => {
  const answer = payload();
  answer.to = 'LGA';
  answer.rows = answer.rows.slice(0, 5).map((row) => ({ ...row, dest: 'LGA' }));
  fetchMock.mockResolvedValueOnce(Response.json(answer));
  mount(false);
  choose({ from: 'ORD', to: 'LGA' });
  await flush();
  expect(get('connection').hidden).toBe(true);
  expect(get('flights').textContent).toContain('Small sample');
  expect(get('flights').textContent).not.toContain('%');
  expect(get('bar').hidden).toBe(true);
});

it('keeps past departure windows readable when there is no eligible scheduled flight', async () => {
  const answer = payload();
  answer.rows = answer.rows.slice(3);
  fetchMock.mockResolvedValueOnce(Response.json(answer));
  mount();
  await flush();
  expect(flights()).toEqual([]);
  expect(get('history').hidden).toBe(false);
  expect(get('windows').textContent).toContain('on time');
  expect(get('takeaway').textContent).toMatch(/No recent/);
  expect(get('retry-wrap').hidden).toBe(true);
});

it('ages out a departure while visible without a request, moved focus or repeated announcements', async () => {
  const data = payload();
  data.rows[0] = leg('UA1', 31, 0);
  fetchMock.mockResolvedValueOnce(Response.json(data));
  mount();
  await flush();
  get<HTMLDetailsElement>('connection').open = true;
  change('minutes', '108');
  await flush();
  get('minutes').focus();
  const announcement = get('status').firstChild;
  expect(flights()).toContain('UA1');
  await vi.advanceTimersByTimeAsync(60_001);
  expect(flights()).toEqual(['UA2']);
  expect(get('status').firstChild).not.toBe(announcement);
  const next = get('status').firstChild;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(get('status').firstChild).toBe(next);
  expect(document.activeElement).toBe(get('minutes'));
  expect(get<HTMLInputElement>('minutes').value).toBe('108');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('suspends updates in a hidden tab and catches up immediately on return', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  try {
    mount();
    await flush();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(80 * 60_000);
    expect(flights()).toContain('UA1');
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(flights()).toEqual(['UA2']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    hidden.mockRestore();
  }
});

it.each(['visibility', 'edit'])('reloads the range at origin midnight on %s, retaining the selected controls', async (trigger) => {
  mount();
  await flush();
  get<HTMLDetailsElement>('connection').open = true;
  change('sort', 'arrival');
  change('minutes', '123');
  await flush();
  get('minutes').focus();
  const midnight = Date.parse('2026-12-21T06:00:00Z');
  vi.setSystemTime(midnight - 1);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  vi.setSystemTime(midnight);
  fetchMock.mockResolvedValueOnce(Response.json({
    ...payload(), today: '2026-12-21', asOf: midnight, rows: [{ ...leg('UA42', 250, 1), last_seen: midnight / 60_000 }],
  }));
  if (trigger === 'edit') change('minutes', '124');
  else document.dispatchEvent(new Event('visibilitychange'));
  expect(flights()).toEqual([]);
  await flush();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(flights()).toEqual(['UA42']);
  expect(get('today-date').textContent).toBe('Dec 21');
  expect(get<HTMLInputElement>('minutes').value).toBe(trigger === 'edit' ? '124' : '123');
  expect(get<HTMLSelectElement>('sort').value).toBe('arrival');
  expect(document.activeElement).toBe(get('minutes'));
});
