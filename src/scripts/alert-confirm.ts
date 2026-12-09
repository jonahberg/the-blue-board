// The confirm page's script (src/pages/alerts/confirm.astro). Bundled by Astro into an external
// module (never inline: CSP is script-src 'self'). The rules live in src/lib/alert-signup.js and are
// tested there; this file only wires them to the page.
//
//   1. Read the token from `?t=`. None, more than one, or the wrong shape: show the expired wording
//      and no button.
//   2. Otherwise take the token out of the address bar (history.replaceState), so it does not
//      linger in history, bookmarks or a later Referer, and show the button.
//   3. On the press: disable the button, POST { token } to /api/alerts-confirm, and go to the
//      confirmed or expired page. A network failure, a 5xx or anything unexpected shows "try
//      again" and re-enables the button.
import {
  ALERT_EXPIRED_PAGE_TITLE,
  confirmPageCleanUrl,
  confirmResponseAction,
  readConfirmToken,
} from '../lib/alert-signup.js';

const title = document.querySelector<HTMLElement>('[data-confirm-title]');
const ready = document.querySelector<HTMLElement>('[data-confirm-ready]');
const expired = document.querySelector<HTMLElement>('[data-confirm-expired]');
const button = document.querySelector<HTMLButtonElement>('[data-confirm-button]');
const retry = document.querySelector<HTMLElement>('[data-confirm-retry]');

const token = readConfirmToken(window.location.search);

if (!token || !ready || !button) {
  if (title) title.textContent = ALERT_EXPIRED_PAGE_TITLE;
  if (expired) expired.hidden = false;
} else {
  try {
    window.history.replaceState(window.history.state, '', confirmPageCleanUrl(window.location.href));
  } catch {
    /* the token stays in the bar; the press still works */
  }
  ready.hidden = false;

  button.addEventListener('click', async () => {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (retry) retry.hidden = true;
    let action: { go: string } | { retry: true } = { retry: true };
    try {
      const res = await fetch('/api/alerts-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ token }),
        credentials: 'same-origin',
        cache: 'no-store',
      });
      let body: { status?: string } | null = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      action = confirmResponseAction(res.status, body);
    } catch {
      action = { retry: true };
    }
    if ('go' in action) {
      window.location.assign(action.go);
      return;
    }
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (retry) retry.hidden = false;
  });
}

export {};
