// Keep the underlying counts so a traveler can tell how much evidence each bar represents.
export const PERIODS = ['Before 9 am', '9 am to noon', 'Noon to 4 pm', '4 to 8 pm', '8 pm or later'];
export const GUIDE_MIN_TIMED = 20;

export function routeGuide(from, to, rows, start, end) {
  const windows = rows.map(([period, count, timed, prompt, canceled, diverted, later, none, days]) => ({
    period, label: PERIODS[period], count, timed, prompt, canceled, diverted, later, none, days,
    rate: timed >= GUIDE_MIN_TIMED ? Math.round(100 * prompt / timed) : null,
  }));
  const sum = (key) => windows.reduce((value, window) => value + window[key], 0);
  const timed = sum('timed');
  const eligible = windows.filter(w => w.rate !== null);
  const reliable = eligible.sort((a, b) => b.rate - a.rate || b.timed - a.timed || a.period - b.period)[0];
  return {
    from, to, slug: (from + '-' + to).toLowerCase(), start, end, windows, reliable,
    total: sum('count'), timed, prompt: sum('prompt'), canceled: sum('canceled'), diverted: sum('diverted'),
    rate: timed ? Math.round(100 * sum('prompt') / timed) : null,
  };
}

export function rangeLabel({ start, end }) {
  const stamp = (value, year) => new Date(value + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: year ? 'numeric' : undefined,
  });
  return stamp(start, start.slice(0, 4) !== end.slice(0, 4)) + ' – ' + stamp(end, true);
}

export function guideSummary({ reliable, from }) {
  const { rate, prompt, timed } = reliable;
  const when = w => ['before 9 am', 'between 9 am and noon', 'between noon and 4 pm',
    'between 4 and 8 pm', 'at 8 pm or later'][w.period];
  return 'For flights scheduled to leave ' + from + ' ' + when(reliable) + ', ' +
    prompt + ' of ' + timed + ' recorded departures were no more than 30 minutes late (' + rate + '%).';
}
