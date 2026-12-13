// @vitest-environment jsdom
/**
 * The flight page's support line (src/scripts/flight-page.ts on the built dist/flight.html).
 *
 * Since Dec 12 2026 it is the ask every placement makes, the same in every state: the one sentence
 * and "Donate $17" to the fixed $17 link (src/lib/cover-a-day.js flightPageSupportCopy), shipped in the
 * page's own markup. The script only shows the line once the flight has loaded; it reads no support
 * status, so nothing in the line changes after load whatever /api/support-status would have said.
 * Needs `bun run build` first (skips locally without dist/).
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ASK_LINE, DAILY_COST_USD, DONATE_DAY_LABEL } from '../src/lib/cover-a-day.js';
import { supportAmountUrl } from '../src/lib/support-link.js';
import { payloadFor, scheduledCase } from './fixtures/flight-page-fixtures.js';
import { supportStates } from './fixtures/support-states.js';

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
function serve(support: () => Promise<Response>) {
  const { row } = scheduledCase();
  fetchMock = vi.fn(async (url: string) => {
    const href = String(url);
    if (href.startsWith('/api/flight?')) return Response.json(payloadFor(row));
    if (href === '/api/support-status') return support();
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
  words: `${ASK_LINE} ${DONATE_DAY_LABEL}`,
  link: DONATE_DAY_LABEL,
  href: supportAmountUrl(DAILY_COST_USD, 'flight-page'),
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

  // Every state /api/support-status can be in, and a read that fails: the line is the same after the
  // page has loaded, and the page never asks for the status.
  const answers: Array<[string, () => Promise<Response>]> = [
    ...supportStates(Date.now()).map((s): [string, () => Promise<Response>] => [s.name, async () => Response.json(s.body)]),
    ['the read fails', async () => new Response('nope', { status: 503 })],
    ['the network fails', async () => { throw new TypeError('Failed to fetch'); }],
  ];
  for (const [name, answer] of answers) {
    it(`is the same after load, and reads no status: ${name}`, async () => {
      serve(answer);
      await loadPage();
      const p = document.querySelector('[data-fp-support]')!;
      await vi.waitFor(() => expect(p.hasAttribute('hidden')).toBe(false));
      await new Promise((r) => setTimeout(r, 30));
      expect(line()).toEqual(LINE);
      expect(fetchMock.mock.calls.filter(([url]) => url === '/api/support-status')).toHaveLength(0);
    });
  }
});
