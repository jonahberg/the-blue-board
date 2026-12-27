import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fleetOrder } from '../src/data/fleet/index.js';
import { fleetFamilies, fleetSources } from '../src/data/fleet-report.js';
import { articles } from '../src/data/news/index.js';

it('covers each guide once and reconciles both mainline columns of the October 20 filing', () => {
  expect(fleetFamilies.flatMap(row => row.types).sort()).toEqual([...fleetOrder].sort());
  expect(fleetFamilies.reduce((sum, row) => sum + row.reported, 0)).toBe(1143);
  expect(fleetFamilies.reduce((sum, row) => sum + row.projected, 0)).toBe(1166);
});

it('attributes the December update to all three United releases', () => {
  const story = articles.find(item => item.slug === 'united-coastliner-january-crj450-sfo-connections');
  expect(story.sources.map(source => source.url)).toEqual([fleetSources.coastliner, fleetSources.crj, fleetSources.tsa]);
  expect(story.body).toContain('January 7, 2027');
  expect(story.body).toContain('UA870');
  for (const source of story.sources) expect(new URL(source.url).hostname).toBe('united.mediaroom.com');
});

describe.skipIf(!existsSync('dist/fleet.html'))('published fleet guides', () => {
  it.each(fleetOrder)('%s separates the registry from the family forecast and hides the shortcut until a fresh match', slug => {
    const html = readFileSync('dist/fleet/' + slug + '.html', 'utf8');
    const family = fleetFamilies.find(row => row.types.includes(slug));
    expect(html).toContain(fleetSources.plan);
    expect(html).toContain(fleetSources.seatMaps);
    expect(html).toContain('projected ' + family.projected + ' by year-end');
    expect(html).toMatch(/<a [^>]*data-registry-live[^>]*hidden/);
  });
  it('links to the schedule and distinguishes aircraft from daily flight coverage', () => {
    const index = readFileSync('dist/fleet.html', 'utf8');
    const guide = readFileSync('dist/fleet/a321neo.html', 'utf8');
    expect(index).toContain('nearly 64%');
    expect(index).not.toContain('on 61% of its flights');
    expect(index).toContain(fleetSources.starlink);
    expect(guide).toContain('id="coastliner"');
    expect(guide).toContain(fleetSources.coastliner);
    expect(guide).toContain('150-seat XLR');
    expect(guide).toContain('129 economy seats');
  });
});
