import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { TABS } from '../src/app/tabs';
import { HUB_OPTIONS } from '../src/app/views/schedule/ScheduleControls';
import { HUB_ORDER } from '../src/lib/hub-health.js';
import {
  HUB_VIEW_EVENT,
  HUB_VIEW_HOW,
  TAB_OPEN_EVENT,
  TRACKED_HUBS,
  TRACKED_TABS,
  createViewTracking,
} from '../src/lib/view-tracking.js';

/** Values a caller could plausibly pass by mistake: free text, a flight, a tail, wrong case. */
const JUNK = [
  '',
  ' ',
  'LIVE',
  'Live Ops',
  '#live',
  'live?utm_source=email',
  'tab-analytics',
  'irops',
  'XYZ',
  'ord',
  ' ORD',
  'HOU',
  'UA123',
  'N12345',
  '<script>',
  null,
  undefined,
  0,
  1,
  true,
  {},
  ['ORD'],
  { toString: () => 'ORD' },
];

/** Every event a fake `send` received, checked against the only two shapes allowed to leave. */
function expectOnlyAllowedEvents(send) {
  for (const [name, data, ...rest] of send.mock.calls) {
    expect(rest).toEqual([]);
    if (name === TAB_OPEN_EVENT) {
      expect(Object.keys(data)).toEqual(['tab']);
      expect(TRACKED_TABS).toContain(data.tab);
    } else if (name === HUB_VIEW_EVENT) {
      expect(Object.keys(data).sort()).toEqual(['how', 'hub']);
      expect(TRACKED_HUBS).toContain(data.hub);
      expect(HUB_VIEW_HOW).toContain(data.how);
    } else {
      throw new Error(`unexpected event ${String(name)}`);
    }
  }
}

describe('view tracking: the allowed values', () => {
  it('names the two events', () => {
    expect(TAB_OPEN_EVENT).toBe('tab_open');
    expect(HUB_VIEW_EVENT).toBe('hub_view');
  });

  it('lists every tab in the tab registry, and nothing else', () => {
    expect([...TRACKED_TABS].sort()).toEqual(TABS.map((tab) => tab.id).sort());
  });

  it('lists the hubs of the Schedule board, in its order', () => {
    expect(TRACKED_HUBS).toEqual(HUB_ORDER);
    expect(TRACKED_HUBS).toEqual(HUB_OPTIONS.map((option) => option.code));
    expect(HUB_VIEW_HOW).toEqual(['default', 'saved', 'chosen', 'link']);
  });

  it('keeps every list frozen, so no caller can widen it', () => {
    expect(Object.isFrozen(TRACKED_TABS)).toBe(true);
    expect(Object.isFrozen(TRACKED_HUBS)).toBe(true);
    expect(Object.isFrozen(HUB_VIEW_HOW)).toBe(true);
  });
});

describe('view tracking: tab_open', () => {
  it('sends one event with the tab id alone', () => {
    const send = vi.fn();
    const views = createViewTracking(send);
    expect(views.tabOpen('schedule')).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('tab_open', { tab: 'schedule' });
  });

  it('sends each tab at most once per page load', () => {
    const send = vi.fn();
    const views = createViewTracking(send);
    for (let round = 0; round < 3; round += 1) {
      for (const tab of TRACKED_TABS) views.tabOpen(tab);
    }
    expect(send.mock.calls.map(([, data]) => data.tab)).toEqual([...TRACKED_TABS]);
    expect(views.tabOpen('live')).toBe(false);
  });

  it('sends nothing for a value outside the tab list', () => {
    const send = vi.fn();
    const views = createViewTracking(send);
    for (const value of JUNK) expect(views.tabOpen(value)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps a separate tally per page load', () => {
    const first = vi.fn();
    const second = vi.fn();
    createViewTracking(first).tabOpen('fleet');
    createViewTracking(second).tabOpen('fleet');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('view tracking: hub_view', () => {
  it('sends one event with the hub code and why the board shows it, nothing else', () => {
    const send = vi.fn();
    const views = createViewTracking(send);
    expect(views.hubView('DEN', 'chosen')).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('hub_view', { hub: 'DEN', how: 'chosen' });
  });

  it('sends each hub at most once per page load; the first how stands', () => {
    const send = vi.fn();
    const views = createViewTracking(send);
    views.hubView('EWR', 'saved');
    views.hubView('EWR', 'chosen');
    views.hubView('EWR', 'link');
    views.hubView('SFO', 'link');
    views.hubView('SFO', 'link');
    expect(send.mock.calls).toEqual([
      ['hub_view', { hub: 'EWR', how: 'saved' }],
      ['hub_view', { hub: 'SFO', how: 'link' }],
    ]);
  });

  it('keeps the default board default when the visitor later picks the same hub', () => {
    const send = vi.fn();
    const views = createViewTracking(send);
    expect(views.hubView('ORD', 'default')).toBe(true);
    expect(views.hubView('DEN', 'chosen')).toBe(true);
    expect(views.hubView('ORD', 'chosen')).toBe(false);
    expect(send.mock.calls).toEqual([
      ['hub_view', { hub: 'ORD', how: 'default' }],
      ['hub_view', { hub: 'DEN', how: 'chosen' }],
    ]);
  });

  it('accepts every listed hub with every listed how', () => {
    for (const how of HUB_VIEW_HOW) {
      const send = vi.fn();
      const views = createViewTracking(send);
      for (const hub of TRACKED_HUBS) expect(views.hubView(hub, how)).toBe(true);
      expect(send).toHaveBeenCalledTimes(TRACKED_HUBS.length);
    }
  });

  it('sends nothing for a hub or a how outside the lists, and does not use up the hub', () => {
    const send = vi.fn();
    const views = createViewTracking(send);
    for (const value of JUNK) {
      expect(views.hubView(value, 'chosen')).toBe(false);
      expect(views.hubView('ORD', value)).toBe(false);
    }
    expect(views.hubView('ORD', 'search')).toBe(false);
    expect(views.hubView('ORD', 'Default')).toBe(false);
    expect(views.hubView('ORD')).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(views.hubView('ORD', 'link')).toBe(true);
    expect(send).toHaveBeenCalledWith('hub_view', { hub: 'ORD', how: 'link' });
  });
});

describe('view tracking: nothing else leaves', () => {
  it('sends only the two shapes, whatever it is fed', () => {
    const send = vi.fn();
    const views = createViewTracking(send);
    const values = [...JUNK, ...TRACKED_TABS, ...TRACKED_HUBS, ...HUB_VIEW_HOW];
    for (const a of values) {
      views.tabOpen(a);
      for (const b of values) views.hubView(a, b);
    }
    expect(send).toHaveBeenCalled();
    expectOnlyAllowedEvents(send);
  });

  it('is the only code that names either event', () => {
    const SRC = resolve(__dirname, '..', 'src');
    const files = (dir) =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
      );
    const naming = files(SRC)
      .filter((file) => /\.(js|ts|tsx|astro)$/.test(file))
      .filter((file) => /['"](tab_open|hub_pick|hub_view)['"]/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file));
    expect(naming).toEqual(['lib/view-tracking.js']);
  });

  it('copies no field from a caller object into the event', () => {
    const send = vi.fn();
    const views = createViewTracking(send);
    const tricky = Object.assign(new String('live'), { flight: 'UA123' });
    views.tabOpen(tricky);
    views.hubView(Object.assign(new String('ORD'), { tail: 'N12345' }), 'chosen');
    expect(send).not.toHaveBeenCalled();
  });
});
