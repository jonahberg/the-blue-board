import { trackFeature } from '../lib/feature-events';
import { bindComparison } from './route-controls';
import { routeLink } from '../lib/route-link.js';

export function setupRouteSearch(form: HTMLElement) {
  const from = form.querySelector<HTMLInputElement>('[name=from]')!;
  const to = form.querySelector<HTMLInputElement>('[name=to]')!;
  const error = form.querySelector<HTMLElement>('#route-error')!;
  const shortcut = form.querySelector<HTMLAnchorElement>('#guide-shortcut')!;
  const normalize = (value: string | null) => (value || '').trim().toUpperCase();
  const valid = (value: string) => /^[A-Z]{3}$/.test(value);
  let hasResults = false;
  const publish = (start = '', end = '', submitted = false, fromHistory = false) => {
    const pair = routeLink(start, end);
    hasResults = !!pair;
    const guide = pair && document.querySelector<HTMLAnchorElement>('[data-route-guide="' + pair.from + pair.to + '"]');
    shortcut.hidden = !guide;
    if (guide) {
      shortcut.href = guide.href;
      shortcut.textContent = 'See the ' + start + ' to ' + end + ' time-of-day guide →';
    } else {
      shortcut.removeAttribute('href');
      shortcut.textContent = '';
    }
    window.dispatchEvent(new CustomEvent('bb:route', { detail: { from: start, to: end, submitted, fromHistory } }));
  };
  // Retire the previous comparison as soon as editing starts, even if native
  // validation blocks submission. Keep the last submitted URL for Back.
  function clearComparison() {
    error.textContent = '';
    if (hasResults) publish();
  }
  function submit(replace: boolean, fromHistory = false) {
    const start = normalize(from.value);
    const end = normalize(to.value);
    const pair = routeLink(start, end);
    error.textContent = '';
    if (!pair) {
      if (start && end) {
        error.textContent = start === end ? 'Choose two different airports.' : 'Use a United hub or Narita at one end of the route.';
        if (!replace) to.focus();
      }
      publish();
      return;
    }
    from.value = start;
    to.value = end;
    if (!replace && location.pathname + location.search !== pair.href) history.pushState(null, '', pair.href);
    if (!replace) trackFeature('route_compare', 'submit', 'route_page');
    publish(start, end, !replace, fromHistory);
  }
  function restore(event?: PopStateEvent) {
    const query = new URLSearchParams(location.search);
    const read = (key: string) => {
      const v = normalize(query.get(key));
      return valid(v) ? v : '';
    };
    from.value = read('from');
    to.value = read('to');
    submit(true, Boolean(event));
  }
  bindComparison(form, () => submit(false));
  from.addEventListener('input', clearComparison);
  to.addEventListener('input', clearComparison);
  form.querySelector('#swap-airports')!.addEventListener('click', () => {
    [from.value, to.value] = [to.value, from.value];
    if (valid(normalize(from.value)) && valid(normalize(to.value))) submit(false);
    else {
      clearComparison();
      (from.value ? to : from).focus();
    }
  });
  window.addEventListener('popstate', restore);
  restore();
}

function mount() {
  const form = document.querySelector<HTMLElement>('#route-search');
  if (form) setupRouteSearch(form);
}

if (document.readyState === 'complete') mount();
else document.addEventListener('DOMContentLoaded', mount, { once: true });
