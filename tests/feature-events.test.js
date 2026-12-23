// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { trackFeature, trackSignal } from '../src/lib/feature-events';
import { installPageFeatures } from '../src/scripts/page-features';

afterEach(() => vi.unstubAllGlobals());

it('accepts only fixed action labels, even from JS, and copies no extra fields', () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  const args = ['connection', 'check', 'my_flights'];
  for (const value of ['UA929', 'ORD', 'N123UA', 'person@example.org', 'search?q=home', undefined, ['check'], { toString: () => 'check' }]) {
    args.forEach((_, at) => trackFeature(...args.map((part, i) => i === at ? value : part)));
  }
  trackFeature(...args, { extra: 'UA929' });
  expect(va.mock.calls).toEqual([['event', { name: 'feature_used', data: {
    feature: 'connection', action: 'check', surface: 'my_flights',
  } }]]);
});

it('keeps passive signals separate and rejects private fields at runtime', () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  trackFeature('connection', 'result_high', 'my_flights');
  trackSignal('watch', 'watch_add', 'flight_sheet');
  trackSignal('connection', 'result_high', 'UA123');
  trackSignal('UA123', 'visible', 'live');
  trackSignal('connection', 'UA123', 'my_flights');
  trackSignal('connection', 'result_high', 'my_flights', { route: 'ORD' });
  expect(va.mock.calls).toEqual([['event', { name: 'feature_signal', data: {
    feature: 'connection', action: 'result_high', surface: 'my_flights',
  } }]]);
});

it('counts intentional static links once, including newly rendered board rows, without link targets', () => {
  const va = vi.fn();
  vi.stubGlobal('va', va);
  const doc = document.implementation.createHTMLDocument();
  installPageFeatures(doc);
  installPageFeatures(doc);
  doc.body.innerHTML = `
    <a href="/routes" data-feature-nav="routes"><span>Compare</span></a>
    <div data-hub-board="ORD"><a data-f="ident" href="/flight/UA929?date=2026-10-12">UA929</a></div>
    <a data-support="footer" href="/routes">Donate</a>
    <a href="/" data-feature-nav="UA123">Unknown</a>`;
  const click = (selector, button = 0) => doc.querySelector(selector).dispatchEvent(
    new MouseEvent(button === 0 ? 'click' : 'auxclick', { bubbles: true, button }),
  );
  expect(va).not.toHaveBeenCalled();
  click('span');
  click('[data-f]', 1);
  click('[data-f]', 2);
  click('[data-support]');
  click('[data-feature-nav="UA123"]');
  expect(va.mock.calls.map(([, event]) => event.data)).toEqual([
    { feature: 'navigation', action: 'routes', surface: 'site_header' },
    { feature: 'flight_detail', action: 'open', surface: 'hub_board' },
  ]);
});

it('queues URL redaction before the analytics script and keeps public guide paths', () => {
  const wrapper = readFileSync('src/components/VercelAnalytics.astro', 'utf8');
  expect(wrapper).toMatch(/defer src="\/analytics-privacy\.js"[\s\S]+defer src="\/_vercel\/insights\/script\.js"/);
  const origin = 'https://theblueboard.co';
  const window = { location: { origin } };
  runInNewContext(readFileSync('public/analytics-privacy.js', 'utf8'), { window, URL });
  const [command, clean] = window.vaq[0];
  expect(command).toBe('beforeSend');
  for (const type of ['event', 'pageview']) {
    for (const [path, expected] of [
      ['/?watch=UA123#myflight', '/'],
      ['/flight/UA929?date=2026-12-12&from=ORD', '/flight'],
      ['/routes?from=ORD&to=LGA', '/routes'],
      ['/routes/ord-lga?campaign=example#details', '/routes/ord-lga'],
    ]) expect(clean({ type, url: origin + path })).toEqual({ type, url: origin + expected });
  }
  expect(clean({ url: 'invalid' })).toBeNull();
  expect(clean({ url: 'https://other.example/' })).toBeNull();
});

it('suppresses both pageviews and events for automated and explicitly marked QA loads', () => {
  const script = readFileSync('public/analytics-privacy.js', 'utf8');
  const origin = 'https://theblueboard.co';
  for (const [search, webdriver, skip] of [
    ['?tab=live&bb_qa=1', false, true], ['', true, true], ['?bb_qa=10', false, false],
  ]) {
    const window = { location: { origin, search }, navigator: { webdriver } };
    runInNewContext(script, { window, URL });
    const [, clean] = window.vaq[0];
    window.location.search = '';
    for (const type of ['event', 'pageview']) {
      const event = { type, url: origin + '/?flight=UA123' };
      expect(clean(event)).toEqual(skip ? null : { type, url: origin + '/' });
    }
  }
});
