// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import {
  SAVED_ROUTES_KEY, readSavedRoutes, savedRouteHref, setSavedRoute,
} from '../src/lib/saved-routes.js';

const outbound = { from: 'ORD', to: 'LGA' };
const inbound = { from: 'LGA', to: 'ORD' };

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.replaceChildren();
});

it('keeps only distinct directional hub pairs and constructs each address from the two codes', () => {
  localStorage.setItem(SAVED_ROUTES_KEY, JSON.stringify([
    null, {}, { from: 'BOS', to: 'LGA' }, { from: 'ORD', to: 'ord' }, { from: 'ORD', to: '<b>' },
    { from: ' ord ', to: 'lga', href: 'https://example.com', flight: 'UA1' }, outbound, inbound,
  ]));
  expect(readSavedRoutes()).toEqual([outbound, inbound]);
  expect(readSavedRoutes().map(savedRouteHref)).toEqual(['/routes?from=ORD&to=LGA', '/routes?from=LGA&to=ORD']);
  setSavedRoute(outbound, false);
  expect(localStorage.getItem(SAVED_ROUTES_KEY)).toBe(JSON.stringify([inbound]));
  setSavedRoute(inbound, false);
  expect(localStorage.getItem(SAVED_ROUTES_KEY)).toBeNull();
});

it('never evicts an existing route or reverses a save that another tab already made', () => {
  for (const to of ['DEN', 'SFO', 'EWR', 'LAX', 'IAD']) setSavedRoute({ from: 'ORD', to }, true);
  const saved = readSavedRoutes();
  expect(saved).toHaveLength(5);
  expect(setSavedRoute(saved[0], true)).toEqual(saved);
  expect(setSavedRoute(outbound, true)).toEqual(saved);
  setSavedRoute(saved[2], false);
  setSavedRoute(outbound, true);
  expect(readSavedRoutes()).toEqual([outbound, saved[0], saved[1], saved[3], saved[4]]);
});

it('tolerates invalid JSON and unavailable storage without claiming a save', () => {
  localStorage.setItem(SAVED_ROUTES_KEY, '{');
  expect(readSavedRoutes()).toEqual([]);
  expect(setSavedRoute({ from: 'SFO', to: 'ORD&to=SEA' }, true)).toEqual([]);
  expect(localStorage.getItem(SAVED_ROUTES_KEY)).toBe('{');
  const blocked = { getItem() { throw new Error('blocked'); } };
  expect(readSavedRoutes(blocked)).toEqual([]);
  expect(setSavedRoute(outbound, true, blocked)).toBeNull();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  expect(setSavedRoute(outbound, true)).toBeNull();
  expect(readSavedRoutes()).toEqual([]);
});

it('saves only on demand, updates the current route from the tool and retains links on a blank search', async () => {
  const source = readFileSync('src/components/site/SavedRoutes.astro', 'utf8').split('---')[2];
  const root = new DOMParser().parseFromString(source, 'text/html').querySelector('[data-saved-routes]');
  Object.assign(root.dataset, outbound);
  document.body.append(root);
  await import('../src/scripts/saved-routes.ts');
  const button = root.querySelector('button');
  const route = (detail) => window.dispatchEvent(new CustomEvent('bb:route', { detail }));
  expect(button.getAttribute('aria-label')).toBe('Save ORD to LGA on this device');
  expect(localStorage.getItem(SAVED_ROUTES_KEY)).toBeNull();
  button.click();
  expect(button.getAttribute('aria-label')).toBe('Remove ORD to LGA from this device');
  route(inbound);
  expect(button.getAttribute('aria-label')).toBe('Save LGA to ORD on this device');
  expect(readSavedRoutes()).toEqual([outbound]);
  route(null);
  expect(button.hidden).toBe(true);
  expect(root.querySelector('a').getAttribute('href')).toBe('/routes?from=ORD&to=LGA');
  route(outbound);
  button.click();
  expect(readSavedRoutes()).toEqual([]);
  expect(root.querySelector('a')).toBeNull();
  route({ from: 'SEA', to: 'BOS' });
  expect(root.hidden).toBe(true);
  setSavedRoute(inbound, true);
  window.dispatchEvent(new StorageEvent('storage', { key: SAVED_ROUTES_KEY }));
  expect(root.hidden).toBe(false);
  expect(root.querySelector('a').textContent).toBe('LGA → ORD');
  for (const to of ['DEN', 'SFO', 'EWR', 'LAX']) setSavedRoute({ from: 'ORD', to }, true);
  window.dispatchEvent(new StorageEvent('storage', { key: SAVED_ROUTES_KEY }));
  route(outbound);
  expect(button.hidden).toBe(true);
  expect(root.querySelector('[data-note]').textContent).toContain('Open one to remove it');
  route(inbound);
  expect(button.hidden).toBe(false);
  button.click();
  expect(root.querySelectorAll('a')).toHaveLength(4);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  window.dispatchEvent(new StorageEvent('storage', { key: null }));
  expect(root.hidden).toBe(true);
});
