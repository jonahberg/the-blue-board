// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { installPageFeatures } from '../src/scripts/page-features';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('classifies fleet guide exits after rows refresh without exposing destinations', () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  const doc = document.implementation.createHTMLDocument();
  installPageFeatures(doc);
  doc.body.innerHTML = `<main data-fleet-guide>
    <a href="/?tab=fleet&type=787-9">Fleet database</a>
    <a href="/#starlink">Starlink</a>
    <a href="#registry">Registry</a>
    <a href="/?aircraft=N123UA">N123UA</a>
    <a data-registry-live href="/?tab=fleet&type=787-9&view=airborne">See flights</a>
    <a data-fl-count-link href="/?tab=fleet&type=787-9&view=airborne"><span>View all</span></a>
    <div data-fl-list></div>
  </main><a href="/#starlink">Outside guide</a>`;
  doc.querySelector('[data-fl-list]').innerHTML = `
    <a data-f="ident" href="/flight/UA1">UA1</a>
    <span data-f="route"><a href="/hubs/ord">ORD</a></span>
    <span data-f="reg"><a href="/?aircraft=N123UA">N123UA</a></span>
    <a data-f="link" href="/?flight=UA1"><span>Map</span></a>`;
  for (const a of doc.querySelectorAll('a')) {
    (a.firstElementChild || a).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }
  const actions = ['fleet', 'starlink', 'registry', 'registry_aircraft', 'registry_live', 'airborne_list', 'flight', 'hubs', 'aircraft', 'live_map'];
  expect(va.mock.calls).toEqual(actions.map(action => ['event', {
    name: 'feature_used', data: { feature: 'fleet_guide', action, surface: 'fleet_guide' },
  }]));
});

it('exposes only a fresh, populated airborne list once, even across refreshes', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = `<section data-fleet-live data-tails="N123UA">
    <div data-fl-live hidden><a href="/?tab=fleet&view=airborne" data-fl-count-link></a></div>
  </section><a hidden data-registry-live>See flights</a>`;
  const registry = document.querySelector('[data-registry-live]');
  const link = document.querySelector('[data-fl-count-link]');
  const va = vi.fn();
  vi.stubGlobal('va', va);
  const feed = (reg, stale = false) => new Response(JSON.stringify({
    row: ['A00000', 41.9, -87.9, 90, 35000, 450, '', 'T-KORD1', 'B789', reg, 1791000000, 'ORD', 'LAX', 'UA1', 0, 0, 'UAL1', 0, 'UAL'],
  }), { headers: stale ? { 'X-BB-Feed-Stale': '30' } : {} });
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(feed('N999UA'))
    .mockResolvedValueOnce(feed('N123UA', true))
    .mockImplementation(async () => feed('N123UA')));
  let visible;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) {
      visible = () => callback([{ isIntersecting: true, intersectionRatio: 1, intersectionRect: { width: 120, height: 44 } }]);
    }
    observe() {}
    disconnect() {}
  });
  await import('../src/scripts/fleet-live');
  await vi.advanceTimersByTimeAsync(0);
  expect(link.hasAttribute('href')).toBe(false);
  await vi.advanceTimersByTimeAsync(120000);
  expect(link.hasAttribute('href')).toBe(false);
  expect(visible).toBeUndefined();
  expect(registry.hidden).toBe(true);
  expect(registry.hasAttribute('href')).toBe(false);
  await vi.advanceTimersByTimeAsync(120000);
  expect(link.getAttribute('href')).toBe('/?tab=fleet&view=airborne');
  expect(registry.hidden).toBe(false);
  expect(registry.getAttribute('href')).toBe(link.getAttribute('href'));
  expect(va).not.toHaveBeenCalled();
  visible();
  await vi.advanceTimersByTimeAsync(1000);
  expect(va.mock.calls).toEqual([['event', {
    name: 'feature_signal', data: { feature: 'fleet_guide', action: 'visible', surface: 'fleet_guide' },
  }]]);
  await vi.advanceTimersByTimeAsync(120000);
  visible();
  await vi.advanceTimersByTimeAsync(1000);
  expect(va).toHaveBeenCalledTimes(1);
});

it('attributes a real route example once without logging the flight or route', () => {
  const va = vi.fn();
  vi.stubGlobal('va',va);
  const doc = new DOMParser().parseFromString(readFileSync('dist/fleet/787-9-dreamliner.html','utf8'),'text/html');
  installPageFeatures(doc);
  const example = doc.querySelector('[data-route-examples] a[href^="/flight/UA"]');
  expect(example).toBeTruthy();
  example.dispatchEvent(new MouseEvent('click', { bubbles:true }));
  expect(va.mock.calls).toEqual([['event', {
    name:'feature_used', data:{feature:'fleet_guide',action:'route_example',surface:'fleet_guide'},
  }]]);
});
