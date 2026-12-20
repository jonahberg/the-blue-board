// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEGS, planConnection } from '../src/lib/connection-planner.js';
import { MIN_CONNECTION_TIMES, TERMINAL_WALK_TIMES } from '../src/lib/connection-risk.js';
import { HUB_ORDER } from '../src/lib/hub-health.js';

it('uses the airport walk exactly once, then applies the same cutoff as the connection checker', () => {
  for (const airport of HUB_ORDER) {
    // The reference table groups itineraries with one international flight.
    expect(MIN_CONNECTION_TIMES[airport].di).toBe(MIN_CONNECTION_TIMES[airport].id);
    for (const legs of Object.keys(LEGS)) {
      const target = MIN_CONNECTION_TIMES[airport][legs] + TERMINAL_WALK_TIMES[airport].default;
      expect(planConnection(airport, legs, target + 5, 5)).toMatchObject({ target, margin: 0, risk: 'SAFE' });
      expect(planConnection(airport, legs, target + 5, 6)).toMatchObject({ margin: -1, risk: 'MODERATE' });
    }
  }
});

it('keeps the worked example accurate and treats a late arrival as a hypothetical', () => {
  expect(planConnection('ORD', 'dd', 90, 0)).toMatchObject({ walk: 12, guidance: 75, margin: 3 });
  expect(planConnection('ORD', 'dd', 90, 15)).toMatchObject({ remaining: 75, margin: -12 });
  expect(planConnection('ORD', 'dd', 90, 15).advice).toContain('102 min');
  expect(planConnection('ORD', 'dd', 90, 60).risk).toBe('HIGH');
  expect(planConnection('ORD', 'dd', 90, 90).risk).toBe('MISSED');
  expect(planConnection('ORD', 'dd', 90, 120).risk).toBe('MISSED');
});

it('never rates a missing, incoherent or unsupported scenario', () => {
  for (const time of [NaN, Infinity, '', 0, -1, 1.5, 1441]) expect(planConnection('SFO', 'dd', time, 0)).toBeNull();
  for (const delay of [NaN, -1, 12.1, 181]) expect(planConnection('SFO', 'dd', 90, delay)).toBeNull();
  expect(planConnection('toString', 'dd', 90, 0)).toBeNull();
  expect(planConnection('ORD', 'xx', 90, 0)).toBeNull();
});

const page = resolve(__dirname, '../dist/connections.html');
if (process.env.CI && !existsSync(page)) throw new Error('Build the connections page before testing it.');
describe.skipIf(!existsSync(page))('the built planner', () => {
  it('renders every target without JS, then recalculates results, including an airport deep link', async () => {
    document.body.innerHTML = new DOMParser().parseFromString(readFileSync(page, 'utf8'), 'text/html').body.innerHTML;
    history.replaceState(null, '', '/connections?hub=den');
    const byId = (id) => document.getElementById(id);
    const change = (id, value) => {
      byId(id).value = value;
      byId(id).dispatchEvent(new Event('input', { bubbles: true }));
    };
    for (const airport of HUB_ORDER) {
      const row = document.querySelector(`[data-margin="${airport}"]`).parentElement;
      expect(row.querySelector('a').getAttribute('href')).toBe('/hubs/' + airport.toLowerCase());
      expect([...row.querySelectorAll('td:not([hidden])')].map((el) => Number(el.textContent)))
        .toEqual(['dd', 'di', 'ii'].map((legs) => planConnection(airport, legs, 90, 0).target));
    }
    expect(document.querySelector('a[href="/?tab=myflight&section=connection"]')).toBeTruthy();
    expect(byId('after-walk').textContent).toBe('78 min left after walking');
    await import('../src/scripts/connection-planner.ts');
    expect(byId('airport').value).toBe('DEN');
    expect(byId('target').textContent).toBe('70 min');
    change('slide', '15');
    expect(byId('delay').value).toBe('15');
    expect(byId('after-walk').textContent).toContain('65 min');
    expect(document.querySelector('[data-margin="ORD"]').textContent).toBe('-12');
    change('legs', 'ii');
    expect(byId('target').textContent).toBe('100 min');
    change('delay', '');
    expect(byId('result').hidden).toBe(true);
    expect(byId('invalid').hidden).toBe(false);
    byId('on-time').click();
    expect(byId('result').hidden).toBe(false);
    expect(byId('slide').value).toBe('0');
  });
});
