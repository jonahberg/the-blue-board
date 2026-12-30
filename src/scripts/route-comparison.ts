/** The archived route is fetched once per search. Day, sort and layover changes are local. */
import { trackFeature, trackSignal } from '../lib/feature-events';
import { flightLegHref, legDay } from '../lib/flight-leg.js';
import { HUB_TZ } from '../lib/hubTz.js';
import { compareDepartures } from '../lib/route-comparison.js';
import { airportTz, formatTimeWithTz } from '../lib/time-format.js';
import { replaceChildrenKeepingFocus } from './flight-link';

type Route = { from: string; to: string };
type RouteSource = 'route_manual' | 'route_link' | 'route_history' | 'route_static' | 'route_retry' | 'rollover';
type Archive = Route & { rows: unknown[]; today: string; start: string; end: string; asOf: number };
type RecordStats = {
  observed: number; onTime: number; timed: number; onTimePct: number | null;
  canceled: number; diverted: number; unknown: number; thin: boolean; runway: number; arrivals: number; met: number;
};
type Departure = {
  flight: string; date: string; depMs: number; arrMs: number; aircraft: string; asOfMs: number;
  delayMin: number | null; stats: RecordStats;
  connection: { targetMin: number; met: number; total: number; thin: boolean } | null;
};
type Comparison = Route & {
  today: string; tomorrow: string; start: string; end: string; asOf: number;
  options: Departure[]; reason: string | null; recommendation?: string | null;
  targetMin: number | null; windows: { label: string; stats: RecordStats }[];
};

function field<T extends HTMLElement = HTMLElement>(parent: ParentNode, name: string) {
  return parent.querySelector<T>(`[data-rc="${name}"]`)!;
}

function shortDate(day: string) {
  const time = Date.parse(day + 'T12:00:00Z');
  return Number.isFinite(time) ? new Date(time).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', timeZone: 'UTC',
  }) : '';
}

function clock(ms: number, airport: string, day: string) {
  const localDay = legDay(airport, ms / 1000);
  const time = formatTimeWithTz(ms, airportTz(airport));
  return time + (localDay && localDay !== day ? ' · ' + shortDate(localDay) : '');
}

function record(stats: RecordStats) {
  if (!stats?.timed) return 'No timed departures';
  if (stats.thin || stats.onTimePct == null) return `${stats.onTime} of ${stats.timed} on time`;
  return `${stats.onTimePct}% on time`;
}

function sample(stats: RecordStats) {
  if (!stats?.observed) return 'No recent record';
  const parts = [];
  if (stats.timed) parts.push(stats.thin ? 'Small sample' : `${stats.onTime} of ${stats.timed} departures`);
  if (stats.runway) parts.push(stats.runway + (stats.runway === 1 ? ' runway time' : ' runway times'));
  if (stats.canceled) parts.push(stats.canceled + ' canceled');
  if (stats.diverted) parts.push(stats.diverted + ' diverted');
  if (stats.unknown) parts.push(stats.unknown + ' unknown');
  return parts.join(' · ');
}

function departureRow(template: HTMLTemplateElement, flight: Departure, route: Route) {
  const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  const link = field<HTMLAnchorElement>(row, 'flight');
  // Build the local flight-page path from the canonical identifiers, never an API-supplied URL.
  const href = flightLegHref(flight.flight, { from: route.from, to: route.to, date: flight.date });
  if (href) link.setAttribute('href', href);
  link.textContent = flight.flight;
  field(row, 'aircraft').textContent = flight.aircraft || 'Aircraft TBD';
  field(row, 'departure').textContent = route.from + ' ' + clock(flight.depMs, route.from, flight.date);
  field(row, 'arrival').textContent = route.to + ' ' + clock(flight.arrMs, route.to, flight.date);
  if (flight.delayMin != null && flight.delayMin > 0) {
    field(row, 'delay').textContent = 'Est. delay +' + flight.delayMin + ' min';
  }
  field(row, 'record').textContent = record(flight.stats);
  field(row, 'sample').textContent = sample(flight.stats);
  if (!flight.stats?.thin && flight.stats?.onTimePct != null) {
    const bar = field<HTMLProgressElement>(row, 'bar');
    bar.value = flight.stats.onTimePct;
    bar.hidden = false;
  }
  const impact = flight.connection;
  if (impact) {
    field(row, 'impact').textContent = impact.total
      ? `${impact.met} of ${impact.total} past arrivals would have left at least ${impact.targetMin} min at ${route.to}.` +
        (impact.thin ? ' Small sample.' : '')
      : 'No measured gate arrivals for this layover.';
  }
  return row;
}

function takeaway(data: Comparison, byArrival: boolean) {
  const first = data.options[0];
  if (!first) return data.reason || 'No upcoming departures listed for this day.';
  const arrival = clock(first.arrMs, data.to, first.date);
  const scheduled = `${first.flight} is scheduled to arrive at ${arrival}.`;
  const earliest = `${first.flight} has the earliest scheduled arrival at ${arrival}.`;
  if (byArrival) return data.options.length > 1 ? earliest : scheduled;
  if (first.connection?.total && !first.connection.thin) {
    const { met, total, targetMin } = first.connection;
    return `${first.flight} would have left ${targetMin}+ min to connect on ${met} of ${total} measured arrivals.`;
  }
  if (data.options.length === 1) return scheduled;
  const fastest = data.options.reduce((a, b) => a.arrMs <= b.arrMs ? a : b);
  if (first.arrMs === fastest.arrMs) return earliest;
  const minutes = Math.round((first.arrMs - fastest.arrMs) / 60000);
  const gap = [minutes >= 60 && Math.floor(minutes / 60) + ' hr', minutes % 60 && minutes % 60 + ' min']
    .filter(Boolean).join(' ');
  const tradeoff = fastest.delayMin != null && fastest.delayMin >= 30
    ? `${fastest.flight} is scheduled to arrive ${gap} earlier but has an estimated ${fastest.delayMin} min departure delay.`
    : `${fastest.flight} is scheduled to arrive ${gap} earlier.`;
  const { onTime, timed, thin } = first.stats;
  const lead = thin ? scheduled : `${first.flight} left on time for ${onTime} of ${timed} recorded departures.`;
  return `${lead} ${tradeoff}`;
}

const unavailable = 'The route record is temporarily unavailable. Check the schedule with United or try again.';
const queryTimeout = 10_000;

/** A single comparison per page. Static route pages pass props, the route finder dispatches bb:route. */
export function initRouteComparison(root: HTMLElement) {
  const get = <T extends HTMLElement = HTMLElement>(name: string) => field<T>(root, name);
  const results = get('results');
  const status = get('status');
  const retry = get('retry-wrap');
  const days = [get('today'), get('tomorrow')];
  const sort = get<HTMLSelectElement>('sort');
  const connection = get<HTMLDetailsElement>('connection');
  const minutes = get<HTMLInputElement>('minutes');
  const onward = get<HTMLSelectElement>('onward');
  const list = get('flights');
  const template = get<HTMLTemplateElement>('row');
  let archive: Archive | null = null;
  let selection: Route | null = null;
  let current: AbortController | null = null;
  let day: 0 | 1 = 0;
  let tick: number | undefined;
  let shown = '';

  // Archive departure times have minute precision. Cross an inclusive cutoff by 1 ms.
  // Stop while hidden and reconcile immediately when returning, including from bfcache.
  function scheduleClock() {
    clearTimeout(tick);
    if (archive && !document.hidden) {
      tick = window.setTimeout(refreshClock, 60_001 - Date.now() % 60_000);
    }
  }
  function refreshClock() {
    if (document.hidden) return clearTimeout(tick);
    if (archive) render(true);
  }

  function fail(message: string) {
    archive = null;
    results.hidden = true;
    results.setAttribute('aria-busy', 'false');
    retry.hidden = false;
    status.textContent = message;
  }

  function paint(clockOnly: boolean) {
    if (!archive) return;
    const nowMs = Date.now();
    // Never label yesterday’s sample with today’s dates, even on a control change
    // before the timer runs. Fetch a new range without resetting the controls.
    if (legDay(archive.from, nowMs / 1000) !== archive.today) {
      void search(archive, 'rollover');
      return;
    }
    scheduleClock();
    const planning = !connection.hidden && connection.open;
    const invalid = planning && !minutes.validity.valid;
    const byArrival = sort.value === 'arrival';
    const value = planning && !invalid ? minutes.valueAsNumber : null;
    const data = compareDepartures(archive, {
      nowMs, connectionMin: value, onward: onward.value, sort: byArrival ? 'arrival' : 'resilience', day,
    }) as unknown as Comparison;

    const stampMs = Math.min(data.asOf, ...data.options.map((o) => o.asOfMs));
    const age = Number.isFinite(stampMs) ? Math.max(0, Math.floor((nowMs - stampMs) / 60000)) : null;
    const stamp = age === null || !data.options.length ? '' : age ? `Oldest update ${age} min ago. ` : 'Updated just now. ';
    get('stamp').textContent = stamp + 'Aircraft can change. ' +
      `Departure records cover ${shortDate(data.start)}–${shortDate(data.end)}.`;

    // The timestamp can change without any departure changing. Leave the rest of
    // the DOM, the focused field and the live announcement alone in that case.
    const signature = data.options.map((o) => o.flight + '/' + o.date).join(',');
    if (clockOnly && signature === shown) return;
    shown = signature;
    days.forEach((element, index) => element.setAttribute('aria-pressed', String(index === day)));
    get('today-date').textContent = shortDate(data.today);
    get('tomorrow-date').textContent = shortDate(data.tomorrow);
    minutes.setAttribute('aria-invalid', String(invalid));
    const margin = value !== null && data.targetMin ? value - data.targetMin : 0;
    const buffer = margin > 0 ? ` You could arrive ${margin} min late and still meet it.`
      : margin < 0 ? ` You would need to arrive ${-margin} min early to meet it.` : ' No room for delay.';
    get('target').textContent = invalid ? 'Enter 1 to 480 whole minutes.' :
      data.targetMin ? `Our target at ${data.to} is ${data.targetMin} min.` + buffer : '';
    const summary = takeaway(data, byArrival);
    get('takeaway').textContent = summary;
    const first = data.options[0];
    get('context').textContent = first
      ? `Local times. ${data.from} departures at least 30 min away. On time means departing no more than 30 min late.`
      : day ? 'Check the full schedule with United.' : 'Try Tomorrow or check the full schedule with United.';
    get('method').hidden = byArrival || !data.recommendation;
    get('recommendation').textContent = data.recommendation || '';
    list.setAttribute('aria-label', `${data.from} to ${data.to} departures on ${day ? data.tomorrow : data.today}`);
    replaceChildrenKeepingFocus(list, data.options.map((flight) => departureRow(template, flight, data)));
    const windows = data.windows ?? [];
    get('history').hidden = !windows.length;
    get('windows').replaceChildren(...windows.map(({ label, stats }) => {
      const item = document.createElement('li');
      item.className = 'flex justify-between gap-3 py-2';
      const time = document.createElement('span');
      time.textContent = label;
      const history = document.createElement('span');
      history.className = 'text-right tabular-nums';
      const impact = data.targetMin && stats.arrivals
        ? `${stats.met} of ${stats.arrivals} arrivals would leave ${data.targetMin}+ min` : '';
      history.textContent = [record(stats), sample(stats), impact].filter(Boolean).join(' · ');
      item.append(time, history);
      return item;
    }));
    status.classList.add('sr-only');
    status.textContent = invalid ? 'Enter 1 to 480 whole minutes.' :
      `${data.options.length} departure${data.options.length === 1 ? '' : 's'}. ${summary}`;
    results.hidden = false;
    results.setAttribute('aria-busy', 'false');
  }

  function render(event?: Event | true) {
    try { paint(event === true); } catch { status.classList.remove('sr-only'); fail(unavailable); }
  }

  async function search(request: Partial<Route>, source: RouteSource) {
    const rollover = source === 'rollover';
    // One outcome per completed load. Repaints, automatic date changes and
    // superseded requests never count as a new comparison.
    function outcome(action: 'comparison_loaded' | 'comparison_empty' | 'comparison_missing' | 'comparison_error') {
      if (source !== 'rollover') trackSignal('route_compare', action, source);
    }
    const from = typeof request?.from === 'string' ? request.from.trim().toUpperCase() : '';
    const to = typeof request?.to === 'string' ? request.to.trim().toUpperCase() : '';
    if (current && selection?.from === from && selection.to === to) return;
    current?.abort();
    clearTimeout(tick);
    current = null;
    archive = null;
    selection = null;
    results.hidden = !rollover;
    list.replaceChildren();
    retry.hidden = true;
    status.classList.remove('sr-only');
    status.textContent = '';
    root.hidden = !/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to;
    if (root.hidden) return;
    selection = { from, to };
    if (rollover) {
      for (const id of ['today-date', 'tomorrow-date', 'takeaway', 'context', 'stamp', 'windows', 'recommendation']) {
        get(id).textContent = '';
      }
    } else {
      day = 0;
      sort.value = 'resilience';
      connection.hidden = !Object.hasOwn(HUB_TZ, to);
      connection.open = false;
      minutes.value = '90';
      onward.value = '';
      get<HTMLDetailsElement>('history').open = false;
      get<HTMLDetailsElement>('method').open = false;
    }
    get('hub').textContent = to;
    get('route').textContent = from + ' → ' + to;
    status.textContent = `Checking ${from} to ${to} departures…`;
    results.setAttribute('aria-busy', 'true');
    const controller = new AbortController();
    current = controller;
    const timeout = window.setTimeout(() => {
      if (current !== controller) return;
      current = null;
      controller.abort();
      fail(unavailable);
      outcome('comparison_error');
    }, queryTimeout);
    controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
    try {
      const response = await fetch('/api/route?' + new URLSearchParams({ from, to }), {
        signal: controller.signal, headers: { Accept: 'application/json' },
      });
      if (controller !== current) return;
      if (response.status === 404) {
        fail(`No recent record for ${from} to ${to}. Try a different route or check directly with United.`);
        outcome('comparison_missing');
        return;
      }
      if (!response.ok) throw new Error('Route unavailable');
      const data = await response.json();
      if (controller !== current) return;
      if (data?.from !== from || data?.to !== to || !Array.isArray(data.rows)) throw new Error('Unexpected route');
      if (data.today !== legDay(from, Date.now() / 1000)) throw new Error('Stale route day');
      archive = data;
      render();
      if (controller !== current) return;
      if (source === 'route_manual' && !results.hidden) trackFeature('route_compare', 'results', 'route_page');
      outcome(results.hidden ? 'comparison_error' : list.childElementCount ? 'comparison_loaded' : 'comparison_empty');
    } catch {
      if (current === controller) {
        fail(unavailable);
        outcome('comparison_error');
      }
    } finally {
      clearTimeout(timeout);
      if (current === controller) current = null;
    }
  }

  days.forEach((button, index) => button.addEventListener('click', () => {
    day = index === 0 ? 0 : 1;
    render();
  }));
  sort.addEventListener('change', render);
  connection.addEventListener('toggle', render);
  minutes.addEventListener('input', render);
  onward.addEventListener('change', render);
  get('retry').addEventListener('click', () => {
    root.querySelector('h2')?.focus({ preventScroll: true });
    if (selection) void search(selection, 'route_retry');
  });
  document.addEventListener('visibilitychange', refreshClock);
  window.addEventListener('pageshow', refreshClock);
  const handleRoute = (event: Event) => {
    const detail = (event as CustomEvent<Route & { submitted?: boolean; fromHistory?: boolean }>).detail;
    void search(detail, detail?.submitted ? 'route_manual' : detail?.fromHistory ? 'route_history' : 'route_link');
  };
  if (root.dataset.from && root.dataset.to) void search(root.dataset, 'route_static');
  else window.addEventListener('bb:route', handleRoute);
  return () => {
    clearTimeout(tick);
    document.removeEventListener('visibilitychange', refreshClock);
    window.removeEventListener('pageshow', refreshClock);
    window.removeEventListener('bb:route', handleRoute);
    current?.abort();
    current = null;
  };
}

const comparison = document.querySelector<HTMLElement>('[data-route-comparison]');
if (comparison) initRouteComparison(comparison);
