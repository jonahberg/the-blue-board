// @vitest-environment jsdom
/**
 * The flight page's support line (src/scripts/flight-page.ts on the built dist/flight.html).
 *
 * Since Dec 12 2026 it is the ask every placement makes, the same in every state: the one sentence
 * and "Donate $17" to the fixed $17 link (src/lib/donations.js flightPageSupportCopy), shipped in the
 * page's own markup. The script only shows the line once the flight has loaded; it reads no support
 * status, so nothing in the line changes after load whatever /api/support-status would have said.
 * Needs `bun run build` first (skips locally without dist/).
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ASK_LINE, SUGGESTED_DONATION_USD, SUGGESTED_DONATION_LABEL } from '../src/lib/donations.js';
import { supportAmountUrl } from '../src/lib/support-link.js';
import { payloadFor, scheduledCase } from './fixtures/flight-page-fixtures.js';

const SHELL = join(resolve(__dirname, '..'), 'dist', 'flight.html');
const hasDist = existsSync(SHELL);
if (!hasDist && process.env.CI) throw new Error('dist/ is missing in CI — run `bun run build` before `bun run test`');

const words = (el: Element | null) => (el?.textContent || '').replace(/\s+/g, ' ').trim();

function mountShell() {
  const html = readFileSync(SHELL, 'utf8');
  const body = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>') + 7);
  document.body.outerHTML = body;
  const root = document.querySelector<HTMLElement>('[data-flight-page]')!;
  root.dataset.flightIdent = 'UA929';
}

let fetchMock: ReturnType<typeof vi.fn>;
function serve() {
  const { row } = scheduledCase();
  fetchMock = vi.fn(async (url: string) => {
    const href = String(url);
    if (href.startsWith('/api/flight?')) return Response.json(payloadFor(row));
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
}

async function loadPage() {
  vi.resetModules();
  await import('../src/scripts/flight-page.ts');
}

/** The line, its link's words, address, target, rel and label: what a visitor reads and follows. */
function line() {
  const p = document.querySelector('[data-fp-support]')!;
  const a = p.querySelector('a')!;
  return {
    words: words(p),
    link: words(a),
    href: a.getAttribute('href'),
    target: a.getAttribute('target'),
    rel: a.getAttribute('rel'),
    label: a.getAttribute('data-support'),
  };
}
const LINE = {
  words: `${ASK_LINE} ${SUGGESTED_DONATION_LABEL}`,
  link: SUGGESTED_DONATION_LABEL,
  href: supportAmountUrl(SUGGESTED_DONATION_USD, 'flight-page'),
  target: '_blank',
  rel: 'noopener noreferrer',
  label: 'flight-page',
};

describe.skipIf(!hasDist)('flight page support line', () => {
  beforeEach(() => {
    mountShell();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('ships the whole line in the page: the sentence and "Donate $17" on the fixed $17 link', () => {
    expect(line()).toEqual(LINE);
  });

  it('keeps the amount and destination after loading without any calendar request', async () => {
    serve();
    await loadPage();
    const p = document.querySelector('[data-fp-support]')!;
    await vi.waitFor(() => expect(p.hasAttribute('hidden')).toBe(false));
    expect(line()).toEqual(LINE);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/support-status')).toHaveLength(0);
  });
});
