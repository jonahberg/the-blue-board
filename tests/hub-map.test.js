// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hubOrder, hubs } from '../src/data/hubs/index.js';
import { departureWeek, hubDepartures, rankedHubs } from '../src/data/hubs/departures.js';
import { project, regions } from '../src/data/hubs/geography.js';
import { enhanceHubMap, hubCondition } from '../src/lib/hub-map.js';
import { HUB_READING_STALE_MS } from '../src/lib/hub-health.js';

describe('United hub map and comparison', () => {
  it('covers all nine airports in both layouts, keeping NRT out of the eight hub rankings', () => {
    for (const variant of ['pacific', 'wide']) {
      const keys = [...Object.keys(regions.us.labels), ...Object.keys(regions[variant].labels)];
      expect(keys.sort()).toEqual([...hubOrder].sort());
    }
    expect(departureWeek).toBe('December 21–27, 2026');
    expect(rankedHubs).toEqual(['ord', 'den', 'iah', 'ewr', 'sfo', 'iad', 'lax', 'gum']);
    expect(rankedHubs.map((key) => hubDepartures[key])).toEqual([4284, 3701, 3370, 2630, 2108, 1928, 1053, 75]);
    expect(hubDepartures.nrt).toBe(83);
  });

  it.each([['us', 286], ['wide', 286], ['pacific', 150]])('%s keeps pins and 44px targets separate on narrow screens', (variant, available) => {
    const r = regions[variant];
    const scale = available / r.width;
    const labels = Object.entries(r.labels);
    for (const [key, [left, top]] of labels) {
      const { latitude, longitude } = hubs[key].airportSchema;
      const [x, y] = project(r, longitude, latitude);
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(r.width);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(r.height);
      expect(Math.min(left, r.width - left, top, r.height - top) * scale).toBeGreaterThanOrEqual(22);
      for (const [other, [l, t]] of labels) {
        if (key !== other) expect(Math.max(Math.abs(l - left), Math.abs(t - top)) * scale).toBeGreaterThanOrEqual(44);
      }
    }
  });

  it('offers ordinary airport links before JavaScript runs', () => {
    const region = readFileSync('src/components/site/HubRegion.astro', 'utf8');
    expect(region).toContain('href={`/hubs/${key}`}');
    expect(region).toContain('data-hub-select={key}');
  });
});

const now = Date.parse('2026-12-29T18:00:00Z');
const payload = (changes = {}) => ({ hubMetrics: { ORD: {
  generatedAt: now / 1000 - 60, boardDayOffset: 0, total: 100, delayed30: 3, cancellations: 1, ...changes,
} } });

describe('map conditions', () => {
  it('shows the departure board time in the airport timezone', () => {
    expect(hubCondition(payload(), 'ORD', now)).toMatch(/3 delays over 30 min · 1 cancellation · As of 11:59 AM CST/);
    expect(hubCondition(payload({ holdsInferred: false }), 'ORD', now)).toContain('Delay data limited');
  });
  it.each([
    { boardDayOffset: -1 }, { boardDayOffset: null }, { boardDayEndSec: now / 1000 },
    { generatedAt: null }, { generatedAt: now / 1000 + 1 }, { generatedAt: (now - HUB_READING_STALE_MS) / 1000 },
    { total: 0 }, { delayed30: -1 }, { cancellations: null },
  ])('omits stale or unusable readings %j', (changes) => {
    expect(hubCondition(payload(changes), 'ORD', now)).toBeNull();
  });
  it('omits stale network responses and missing airports', () => {
    expect(hubCondition({ ...payload(), stale: true }, 'ORD', now)).toBeNull();
    expect(hubCondition(payload(), 'DEN', now)).toBeNull();
  });
});

describe('enhanced map', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it('selects with Space or click, handles both insets, and expires the single request', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => payload() });
    vi.stubGlobal('fetch', fetch);
    document.body.innerHTML = `
      <a href="/hubs/ord" data-hub-select="ord">ORD</a>
      <a href="/hubs/nrt" data-hub-select="nrt">NRT</a>
      <a href="/hubs/nrt" data-hub-select="nrt">NRT</a>
      <article id="map-ord" data-hub-panel="ord"><h3 tabindex="-1">ORD</h3><p data-hub-condition="ORD">Check board</p></article>
      <article id="map-nrt" data-hub-panel="nrt" hidden><h3 tabindex="-1">NRT</h3></article>`;
    for (const panel of document.querySelectorAll('article')) panel.scrollIntoView = vi.fn();
    enhanceHubMap(document.body);
    await vi.advanceTimersByTimeAsync(0);
    const [ord, nrt, mobile] = document.querySelectorAll('a');
    const reading = document.querySelector('p');
    expect(reading.textContent).toContain('3 delays');
    mobile.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(nrt.getAttribute('aria-pressed')).toBe('true');
    expect(mobile.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement.textContent).toBe('NRT');
    expect(document.querySelector('#map-ord').hidden).toBe(true);
    ord.click();
    expect(document.querySelector('#map-ord').hidden).toBe(false);
    expect(nrt.getAttribute('aria-pressed')).toBe('false');
    await vi.advanceTimersByTimeAsync(HUB_READING_STALE_MS);
    expect(reading.textContent).toBe('Check board');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/api/irops', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });
});
