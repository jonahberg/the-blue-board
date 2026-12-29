import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { starlinkQuery, starlinkResult } from '../src/lib/starlink-check.js';
import { agentMarkdownAssetPath } from '../src/lib/agent-markdown.js';
import { STARLINK_BY_TYPE } from '../src/data/starlink-facts.js';

const query = starlinkQuery('n-76265');
const flight = starlinkQuery('ua 0929');
const row = {airport:{ origin:{code:{iata:'ORD'}}, destination:{code:{iata:'LHR'}} }};
const payload = {ident:'UA929', status:'ok', leg:{row, serviceDate:'2026-12-27'}};
describe('Starlink guide', () => {
  it('accepts a United number or a registration and sends only the normalized value', () => {
    expect(query.api).toBe('/api/starlink-data?fields=roster');
    expect(query.key).toBe('N76265');
    expect(flight.api).toBe('/api/flight?ident=UA929');
    expect(starlinkQuery('929')).toEqual(flight);
    for (const value of ['UA0000', 'DL123', '12345', 'UA1?date=x', 'N-0X', 'UA1A']) expect(starlinkQuery(value)).toBeNull();
  });
  it('links known mainline and Express registrations and dates the roster', () => {
    for (const [tail, fleet] of [['N76265','Mainline'], ['N515GJ','Express']]) {
      const result = starlinkResult(starlinkQuery(tail), {aircraft:[{tail, fleet}], syncedAt:'2026-12-27T04:00:00Z'});
      expect(result.title).toContain('Starlink listed');
      expect(result.note).toContain(fleet);
      expect(result.note).toContain('27 Dec 2026');
      expect(result.link.href).toBe('/?aircraft='+tail);
    }
  });
  it('handles unknown, offline and undated responses without claiming a negative', () => {
    for (const data of [null, {aircraft:[]}, {}]) expect(starlinkResult(query, data).title).toContain('Unable to check');
    const result = starlinkResult(query,{aircraft:[{tail:'N515GJ'}], servedFrom:'static'});
    expect(result.title).toContain('unconfirmed');
    expect(result.note).toContain('date unavailable');
    expect(result.link).toBeNull();
  });
  it('shows the selected leg and date, never assigning Wi-Fi by type or flight number', () => {
    const result = starlinkResult(flight,{...payload,aircraft:{reg:'N76265',starlink:true}});
    expect(result.title).toContain('ORD → LHR · 2026-12-27');
    expect(result.note).toBe('N76265 · Starlink listed');
    expect(result.link.href).toBe('/flight/UA929');
    expect(starlinkResult(flight,{...payload,aircraft:{reg:'N12345'}}).note).toContain('unconfirmed');
    expect(starlinkResult(flight,{...payload,aircraft:{starlink:true}}).note).toContain('No tail');
    expect(starlinkResult(flight,{...payload,status:'unavailable'}).title).toContain('Unable to check');
    expect(starlinkResult(flight,{...payload,ident:'UA8'}).title).toContain('No matching flight');
  });
});
const page = resolve(__dirname,'../dist/starlink.html');
describe.skipIf(!existsSync(page))('built Starlink page', () => {
  it('is indexable with a dated registry and a route back to the dashboard roster', () => {
    const d = new JSDOM(readFileSync(page,'utf8')).window.document;
    expect(d.querySelector('link[rel=canonical]').href).toBe('https://theblueboard.co/starlink');
    expect(d.querySelector('meta[name=robots]')?.content ?? '').not.toMatch(/noindex/);
    expect(d.querySelector('#progress time').dateTime).toBeTruthy();
    expect(d.querySelectorAll('tbody tr')).toHaveLength(Object.keys(STARLINK_BY_TYPE).length);
    expect(d.querySelector('a[href="/#starlink"]')).toBeTruthy();
    expect(readFileSync(resolve(__dirname,'../dist/sitemap.xml'),'utf8')).toContain('<loc>https://theblueboard.co/starlink</loc>');
    expect(agentMarkdownAssetPath('/starlink')).toBe('/_agent/starlink.md');
  });
});
