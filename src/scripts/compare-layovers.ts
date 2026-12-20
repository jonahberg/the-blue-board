import { trackFeature } from '../lib/feature-events';
import { compareLayovers } from '../lib/compare-layovers.js';
import { bindComparison } from './route-controls';
import { routeLink } from '../lib/route-link.js';
import { rangeLabel } from '../lib/route-guide.js';

type Archive = {from:string; to:string; start:string; end:string; rows:unknown[]};
type Plan = {
  minutes:number; hub:string; target:number; margin:number; measured:number; kept:number; pct:number|null;
  backupDays:number; noBackupDays:number; medianBackups:number|null;
};

function table(container: HTMLElement, plans: Plan[]) {
  container.replaceChildren();
  function line(label:string, describe:(p:Plan)=>string, emphasis=false) {
    const row = document.createElement('div');
    row.className = 'grid grid-cols-2 gap-x-4 gap-y-1 py-3 sm:grid-cols-[1.15fr_1fr_1fr] sm:items-center';
    const term = document.createElement('dt');
    term.className = 'col-span-2 text-xs font-medium text-muted-foreground sm:col-span-1';
    term.textContent = label;
    row.append(term);
    for (const plan of plans) {
      const cell = document.createElement('dd');
      cell.className = emphasis ? 'font-mono text-base font-semibold tabular-nums' : 'text-pretty tabular-nums';
      const key = document.createElement('span');
      key.className = 'sr-only';
      key.textContent = plan.hub + ' ';
      cell.append(key, describe(plan));
      row.append(cell);
    }
    container.append(row);
  }
  line('Connect at', p => p.hub, true);
  line('Planned layover', p => p.minutes + ' min');
  line('Our target with walking', p => p.target + ' min');
  line('Room for delay', p => p.margin < 0 ? -p.margin + ' min short' : p.margin + ' min', true);
  line('Arrivals leaving the target', p => !p.measured ? 'No timed arrivals'
    : p.measured < 7 ? p.kept + ' of ' + p.measured + ' · small sample'
    : p.kept + ' of ' + p.measured + ' (' + p.pct + '%)');
  line('Median later nonstops', p => p.medianBackups === null ? 'No data' : String(p.medianBackups), true);
  line('Days with no later flight', p => p.backupDays ? p.noBackupDays + ' of ' + p.backupDays : 'No data');
}

export function initLayovers(form: HTMLElement) {
  const byId = (key:string) => document.getElementById('compare-' + key)!;
  const submit = form.querySelector('button')!;
  const notice = byId('notice');
  const section = byId('result');
  // Retain only the current four route responses, never a record of itineraries.
  let current: {key:string; time:number; rows:Archive[]} | undefined;
  let controller: AbortController | null = null;
  form.addEventListener('input', () => {
    controller?.abort();
    controller = null;
    section.hidden = true;
    notice.textContent = '';
    submit.disabled = false;
  });
  bindComparison(form, async () => {
    const value = (key:string) => form.querySelector<HTMLInputElement | HTMLSelectElement>('[name="' + key + '"]')!.value.trim().toUpperCase();
    const from = value('from');
    const to = value('to');
    const plans = ['a','b'].map(k=>({
      hub:value('hub-'+k), minutes:Number(value('minutes-'+k)), departAt:value('depart-'+k),
    }));
    const input = {from,to,plans};
    const { error } = compareLayovers(input);
    section.hidden = true;
    if (error) { notice.textContent = error; return; }
    trackFeature('layover_compare', 'submit', 'compare_page');
    const legs = plans.flatMap(({hub}) => [[from,hub],[hub,to]]);
    const key = legs.join('|');
    controller?.abort();
    const request = new AbortController();
    controller = request;
    submit.disabled = true;
    notice.textContent = 'Checking arrivals and later flights at both hubs…';
    const timer = setTimeout(() => request.abort(), 12_000);
    try {
      let results: Archive[];
      if (current?.key === key && Date.now() - current.time < 300_000) {
        results = current.rows;
      } else {
        const responses = await Promise.allSettled(legs.map(async ([a,b])=>{
          const r = await fetch('/api/route?from='+a+'&to='+b,{signal:request.signal});
          if (!r.ok) throw new Error('Archive unavailable');
          const body = await r.json();
          if (body.from !== a || body.to !== b || !Array.isArray(body.rows)) throw new Error('Route mismatch');
          return body as Archive;
        }));
        if (controller !== request) return;
        results = responses.flatMap(r=>r.status==='fulfilled' ? [r.value] : []);
        if (results.length === 4) current = {key,time:Date.now(),rows:results};
      }
      const missing = legs.filter(([a,b])=>!results.some(p=>p.from===a && p.to===b)).map(pair=>pair.join('–'));
      notice.textContent = missing.length ? 'Missing records for ' + missing.join(', ') + '. Try again or check the route with United.' : '';
      if (!results.length) return;
      const comparison = compareLayovers(input,results);
      byId('heading').textContent = comparison.recommendation
        ? 'Stronger record via ' + comparison.recommendation
        : plans[0].hub + ' or ' + plans[1].hub + ' for ' + from + ' to ' + to + '?';
      byId('reason').textContent = comparison.reason;
      table(byId('facts'),comparison.plans);
      const periods = [...new Set(results.map(r=>rangeLabel(r)))];
      byId('range').textContent = 'Observed ' + periods.join(' and ') +
        ' · All inbound times. The counts show how often the planned gap would have held up, with no assumed delay to the onward flight.';
      byId('links').replaceChildren(...plans.map(({hub})=>{
        const link = document.createElement('a');
        link.href = routeLink(hub,to)!.href;
        link.textContent = 'Check ' + hub + ' to ' + to;
        link.className = 'inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4';
        return link;
      }));
      section.hidden = false;
      trackFeature('layover_compare', 'results', 'compare_page');
      byId('heading').focus();
    } catch {
      if (controller === request) notice.textContent = 'The comparison is unavailable. Please try again.';
    } finally {
      clearTimeout(timer);
      if (controller === request) { submit.disabled = false; controller = null; }
    }
  });
}

const form = document.querySelector<HTMLElement>('#layover-pair');
if (form) initLayovers(form);
