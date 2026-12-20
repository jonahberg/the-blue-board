import { trackFeature } from '../lib/feature-events';
import { MAX_DELAY, MAX_LAYOVER, planConnection } from '../lib/connection-planner.js';

function initPlanner() {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const hub = get<HTMLSelectElement>('airport');
  const legs = get<HTMLSelectElement>('legs');
  const layover = get<HTMLInputElement>('layover');
  const delay = get<HTMLInputElement>('delay');
  const slider = get<HTMLInputElement>('slide');
  const scenario = get<HTMLFieldSetElement>('scenario');
  const verdict = get('verdict');
  const invalid = get('invalid');
  const comparison = get('comparison');
  const margins = document.querySelectorAll<HTMLElement>('[data-margin]');
  const requested = new URLSearchParams(location.search).get('hub')?.toUpperCase();
  if (requested && Array.from(hub.options).some((o) => o.value === requested)) hub.value = requested;

  function render() {
    const minutes = layover.valueAsNumber;
    const late = delay.valueAsNumber;
    const plan = planConnection(hub.value, legs.value, minutes, late);
    slider.disabled = !delay.validity.valid;
    if (!slider.disabled) slider.value = delay.value;
    get('result').hidden = !plan;
    invalid.hidden = !!plan;
    comparison.hidden = !plan;
    get('margin-header').hidden = !plan;
    for (const cell of margins) {
      cell.hidden = !plan;
      const airport = cell.dataset.margin;
      const alternative = planConnection(airport, legs.value, minutes, late);
      if (!alternative) continue;
      cell.parentElement!.dataset.selected = String(airport === hub.value);
      cell.textContent = (alternative.margin > 0 ? '+' : '') + alternative.margin;
    }
    if (!plan) {
      invalid.textContent = !layover.validity.valid
        ? `Enter a layover from 1 to ${MAX_LAYOVER} whole minutes.`
        : `Enter an arrival delay from 0 to ${MAX_DELAY} whole minutes.`;
      return;
    }

    comparison.textContent = `Your margin shows how many minutes you’re above (+) or below (−) each target after the delay, for ${legs.selectedOptions[0].text.toLowerCase()} flights.`;
    verdict.textContent = plan.label;
    verdict.dataset.risk = plan.risk;
    get('after-walk').textContent = plan.timeLeft;
    get('gap').textContent = `${plan.remaining} min`;
    get('walk').textContent = `${plan.walk} min`;
    get('target').textContent = `${plan.target} min`;
    get('advice').textContent = plan.advice;
  }

  // Record a valid interaction once per page, never every slider movement.
  let adjusted = false;
  scenario.addEventListener('input', (event) => {
    if (event.target === slider) delay.value = slider.value;
    render();
    if (!adjusted && !get('result').hidden) {
      adjusted = true;
      trackFeature('layover_planner', 'adjust', 'connections_page');
    }
  });
  get('on-time').addEventListener('click', () => {
    delay.value = '0';
    render();
  });
  render();
  scenario.disabled = false;
}

initPlanner();
