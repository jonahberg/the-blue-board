import { boardAsOfMs, boardDayOffsetAt, HUB_READING_STALE_MS } from './hub-health.js';
import { HUB_TZ } from './hubTz.js';

// Use the individual airport's departure-board timestamp. The network response
// can be freshly computed from an older board, or yesterday's before 06:00.
export function hubCondition(payload, code, now = Date.now()) {
  const m = payload?.hubMetrics?.[code];
  const stamp = boardAsOfMs(m?.generatedAt);
  if (!HUB_TZ[code] || payload?.stale || !m || m.boardDayOffset !== 0 ||
      !stamp || stamp > now || now - stamp >= HUB_READING_STALE_MS ||
      boardDayOffsetAt(m, code, now) !== 0 ||
      !Number.isInteger(m.total) || m.total <= 0 ||
      ![m.delayed30, m.cancellations].every((n) => Number.isInteger(n) && n >= 0 && n <= m.total)) return null;

  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: HUB_TZ[code], hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(stamp);
  const delays = m.holdsInferred === false ? 'Delay data limited'
    : `${m.delayed30} ${m.delayed30 === 1 ? 'delay' : 'delays'} over 30 min`;
  return `${delays} · ${m.cancellations} ${m.cancellations === 1 ? 'cancellation' : 'cancellations'} · As of ${time}`;
}

// Native airport-guide links work even if the module never loads. Enhance only
// ordinary activations and leave open-in-new-tab and the context menu intact.
export function enhanceHubMap(map) {
  const controls = map.querySelectorAll('[data-hub-select]');
  const panels = map.querySelectorAll('[data-hub-panel]');
  const readings = map.querySelectorAll('[data-hub-condition]');
  for (const control of controls) {
    const key = control.dataset.hubSelect;
    const panel = map.querySelector(`#map-${key}`);
    if (!panel) continue;
    control.setAttribute('role', 'button');
    control.setAttribute('aria-controls', panel.id);
    control.setAttribute('aria-pressed', String(!panel.hidden));
    control.addEventListener('keydown', (event) => {
      if (event.key === ' ') {
        event.preventDefault();
        if (!event.repeat) control.click();
      }
    });
    control.addEventListener('click', (event) => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      for (const item of panels) item.hidden = item !== panel;
      for (const item of controls) item.setAttribute('aria-pressed', String(item.dataset.hubSelect === key));
      if (!event.detail) panel.querySelector('h3')?.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'nearest' });
    });
  }

  // One bounded request for the whole map. Expire readings without polling.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  fetch('/api/irops', { signal: controller.signal })
    .then((response) => response.ok ? response.json() : null)
    .then((data) => {
      const now = Date.now();
      for (const reading of readings) {
        const code = reading.dataset.hubCondition;
        const condition = hubCondition(data, code, now);
        if (!condition) continue;
        const m = data.hubMetrics[code];
        const expires = Math.min(boardAsOfMs(m.generatedAt) + HUB_READING_STALE_MS,
          m.boardDayEndSec ? m.boardDayEndSec * 1000 : Infinity);
        const fallback = reading.textContent;
        reading.textContent = condition;
        setTimeout(() => { reading.textContent = fallback; }, expires - now);
      }
    })
    .catch(() => { /* Leave the static board links and airport notes in place. */ })
    .finally(() => clearTimeout(timeout));
}
