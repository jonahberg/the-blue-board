/**
 * /delays in the browser (src/pages/delays-shell.astro, served by api/delays-page.ts).
 *
 * The HTML already says everything; this only keeps it honest after it arrives. Bundled by Astro
 * from a relative `<script src>`, so the CSP keeps `script-src 'self'` with no inline script.
 *
 *  1. Times: the server prints them on one clock (src/lib/delays-page.js); here each
 *     `<time data-dp-clock>` is rewritten onto the reader's own, as the dashboard prints the brief's.
 *  2. Age: the page can sit in the CDN for minutes and in a tab for hours. Once the brief passes the
 *     30-minute rule on the READER's clock (src/lib/delays-clock.js, the dashboard's rule), the live
 *     block is replaced by the "cannot confirm" block the renderer left in a <template>. It only
 *     ever downgrades: nothing here makes the page claim more than its HTML did.
 */

import { briefIsStaleAt, formatDelaysClock } from '../lib/delays-clock.js';

const CHECK_EVERY_MS = 60_000;

function onReaderClock(scope: ParentNode): void {
  for (const el of scope.querySelectorAll<HTMLTimeElement>('time[data-dp-clock]')) {
    const text = formatDelaysClock(Date.parse(el.dateTime), { withDate: el.dataset.dpClock === 'date' });
    if (text) el.textContent = text;
  }
}

const root = document.querySelector<HTMLElement>('[data-dp-root]');
const live = root?.querySelector<HTMLElement>('[data-dp-live]');

if (root && live) {
  onReaderClock(live);
  const checkedAtMs = Date.parse(root.dataset.dpCheckedAt ?? '');
  const template = live.querySelector<HTMLTemplateElement>('template[data-dp-stale]');
  if (Number.isFinite(checkedAtMs) && template) {
    let timer = 0;
    const judge = () => {
      if (!briefIsStaleAt(checkedAtMs, Date.now())) return;
      live.replaceChildren(template.content.cloneNode(true));
      root.dataset.dpState = 'stale';
      onReaderClock(live);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') judge();
    };
    judge();
    if (root.dataset.dpState !== 'stale') {
      timer = window.setInterval(judge, CHECK_EVERY_MS);
      document.addEventListener('visibilitychange', onVisible);
    }
  }
}
