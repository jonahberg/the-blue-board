// @vitest-environment jsdom
/**
 * "Live Fleet Status" dates its fleet-database half.
 *
 * The right half of the card ("1,153 Total Mainline Aircraft", "1,092 active · 62 out of service"
 * and the Stored / Maintenance / Starlink Install bars) counts the fleet database file, whose date
 * (`FLEET_DB_AS_OF`) was printed only far below, in the Aircraft Lookup header. Under a heading
 * that says "Live", those counts read as today's. A short line under them now says which date they
 * are from; the airborne half beside it stays live.
 */

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { FLEET_DB_AS_OF, formatFleetAsOf } from '../src/lib/fleet-utils.js';
import { FleetHealth } from '../src/app/views/fleet/FleetHealth';
import type { HealthModel } from '../src/app/views/fleet/FleetHealth';

const HEALTH: HealthModel = {
  total: 1154,
  active: 1092,
  nonActive: 62,
  activePct: '94.6',
  bars: [
    { key: 'active', label: 'Active', color: '#22c55e', count: 1092, pct: '94.6' },
    { key: 'stored', label: 'Stored', color: '#ef4444', count: 40, pct: '3.5' },
  ],
};

afterEach(cleanup);

describe('Fleet Health: the counts carry the fleet database date', () => {
  it('prints "Fleet database as of <date>" with the counts, from FLEET_DB_AS_OF', () => {
    render(<FleetHealth health={HEALTH} starlinkShare={null} chips={[]} loading={false} />);
    const counts = document.querySelector('[data-health-counts]') as HTMLElement;
    expect(counts.textContent).toContain('1092 active (94.6%) · 62 out of service');
    const time = counts.querySelector('time') as HTMLTimeElement;
    expect(time).not.toBeNull();
    expect(time.getAttribute('datetime')).toBe(FLEET_DB_AS_OF);
    expect(time.textContent).toBe(formatFleetAsOf());
    expect(time.parentElement?.textContent).toBe(`Fleet database as of ${formatFleetAsOf()}`);
  });

  it('says nothing about a date while the database is still loading', () => {
    render(<FleetHealth health={null} starlinkShare={null} chips={[]} loading />);
    expect(document.body.textContent).not.toMatch(/as of/);
  });
});
