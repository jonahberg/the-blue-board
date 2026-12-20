// @vitest-environment jsdom
// The same HTML is the finder, the numbered flight shell and the emergency ?f= fallback.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hubOrder } from '../src/data/hubs/index.js';
import { FLIGHT_EXAMPLES, FLIGHT_GUIDE } from '../src/lib/flight-guide.js';
import { flightPagePath, parseFlightIdent } from '../src/lib/flight-page.js';

const dist = resolve(__dirname, '..', 'dist');
const hasDist = existsSync(resolve(dist, 'flight.html'));
if (!hasDist && process.env.CI) throw new Error('Build the site before testing the flight finder.');

function page(path: string) {
  return new DOMParser().parseFromString(readFileSync(resolve(dist, path), 'utf8'), 'text/html');
}

function mount(address: string) {
  document.body.replaceChildren(...page('flight.html').body.children);
  window.history.replaceState(null, '', address);
  vi.resetModules();
  return document.querySelector<HTMLElement>('[data-flight-page]')!;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  window.history.replaceState(null, '', '/');
});

describe.skipIf(!hasDist)('flight finder', () => {
  it('makes both connection tools, every hub and real flight-number links discoverable before JavaScript', () => {
    const doc = page('flight.html');
    const guide = doc.querySelector('[data-fp-guide]')!;
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://theblueboard.co/flight');
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(guide.hasAttribute('hidden')).toBe(false);
    const links = [...guide.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toContain('/connections');
    expect(links).toContain('/routes');
    expect(links).toContain('/?tab=myflight&section=connection');
    for (const hub of hubOrder) {
      expect(links).toContain(`/hubs/${hub}`);
      const board = page(`hubs/${hub}.html`);
      expect(board.querySelector(`a[href="/connections?hub=${hub.toUpperCase()}"]`)).toBeTruthy();
      expect(board.querySelector(`a[href="/routes?from=${hub.toUpperCase()}"]`)).toBeTruthy();
      const navigation = board.querySelectorAll('header nav[aria-label^="Primary"]');
      expect(navigation).toHaveLength(2);
      for (const nav of navigation) {
        expect(nav.querySelector('a[href="/flight"]')).toBeTruthy();
        expect(nav.querySelector('a[href="/connections"]')).toBeTruthy();
      }
    }
    for (const id of FLIGHT_EXAMPLES) {
      expect(parseFlightIdent(id)).toEqual({ ident: id, canonical: true });
      expect(links).toContain(flightPagePath(id));
    }
    for (const { question, answer } of FLIGHT_GUIDE) {
      expect(guide.textContent).toContain(question);
      expect(guide.textContent).toContain(answer);
    }
  });

  it('shows an idle search, flags bad numbers and clears the error as the reader corrects them', async () => {
    const root = mount('/flight');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await import('../src/scripts/flight-page.ts');
    expect(root.dataset.state).toBe('lookup');
    const input = root.querySelector<HTMLInputElement>('#fp-lookup-input')!;
    const error = root.querySelector<HTMLElement>('#fp-lookup-error')!;
    input.value = 'AA123';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(error.hidden).toBe(false);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toContain(error.id);
    expect(document.activeElement).toBe(input);
    input.value = 'UA123';
    input.dispatchEvent(new Event('input'));
    expect(error.hidden).toBe(true);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the guide off the fallback flight page but offers another search after a miss', async () => {
    const root = mount('/flight?f=UA929');
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ v: 1, ident: 'UA929', status: 'not-found' })));
    await import('../src/scripts/flight-page.ts');
    await vi.waitFor(() => expect(root.dataset.state).toBe('not-found'));
    expect(root.querySelector<HTMLElement>('[data-fp-guide]')!.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>('[data-fp-lookup]')!.hidden).toBe(false);
  });
});
