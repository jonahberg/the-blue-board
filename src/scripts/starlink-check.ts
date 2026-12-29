import { starlinkQuery, starlinkResult } from '../lib/starlink-check.js';

const form = document.querySelector<HTMLDivElement>('#starlink-check')!;
const input = form.querySelector<HTMLInputElement>('input')!;
const title = document.getElementById('result-title')!;
const note = document.getElementById('result-note')!;
const detail = document.querySelector<HTMLAnchorElement>('#result-detail')!;
let active: AbortController | null = null;

function reset() {
  active?.abort();
  active = null;
  detail.hidden = true;
  detail.removeAttribute('href');
  detail.textContent = '';
  note.textContent = '';
  title.textContent = '';
}

input.addEventListener('input', reset);
form.querySelector('button')!.addEventListener('click', check);
input.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing && !event.repeat) {
    event.preventDefault();
    void check();
  }
});
async function check() {
  reset();
  const query = starlinkQuery(input.value);
  if (!query) {
    title.textContent = 'Enter a United flight like UA929 or a tail number like N76265.';
    input.focus();
    return;
  }
  const controller = new AbortController();
  active = controller;
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  title.textContent = 'Checking ' + query.key + '…';
  let payload = null;
  try {
    const response = await fetch(query.api, { signal: controller.signal });
    if (response.ok) payload = await response.json();
  } catch {
    // A failed read is never evidence against an installation.
  } finally {
    window.clearTimeout(timeout);
  }
  if (active !== controller) return;
  active = null;
  const result = starlinkResult(query, payload);
  title.textContent = result.title;
  note.textContent = result.note;
  if (result.link) {
    detail.textContent = result.link.label;
    detail.href = result.link.href;
    detail.hidden = false;
  }
}
form.hidden = false;
