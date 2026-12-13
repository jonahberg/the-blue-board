// @vitest-environment jsdom
/**
 * Every Starlink board and roster time carries a zone, Tokyo's and Guam's included.
 *
 * The tab passes `formatFlightTime` a lookup built on `getTzAbbrev`, which returns '' for a zone
 * the runtime has no abbreviation for (Asia/Tokyo and Pacific/Guam, where it offers only "GMT+9"),
 * so the board printed "10:30 " with nothing after it. The other callers of the time helpers fall
 * back to the zone's offset (`formatTimeWithTz`, src/lib/time-format.js); this does too, taken at
 * the departure's own instant.
 *
 * "10:30 GMT+9" is longer than "10:30 CDT", and the board's time column is a fixed 7.5rem, so on a
 * Pacific row the relative time ("+3h 20m") no longer fits beside it. It moves to a second line
 * whole (`inline-block`) instead of breaking at its own space ("+3h" above "20m").
 */

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HUB_TZ } from '../src/lib/hubTz.js';
import { formatFlightTime } from '../src/lib/starlink-view.js';
import { buildDeparturesBoard } from '../src/lib/starlink-utils.js';
import { getTzAbbrev } from '../src/lib/time-format.js';
import type { BoardModel } from '../src/app/views/starlink/types';

vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));

const { DeparturesBoard } = await import('../src/app/views/starlink/DeparturesBoard');

/** 01:30Z on Dec 13: 10:30 in Tokyo, 11:30 in Guam, 19:30 the evening before in Chicago. */
const TS = Date.parse('2026-12-13T01:30:00Z') / 1000;

describe('formatFlightTime: a hub with no zone abbreviation', () => {
  it('falls back to the offset label when the lookup has no abbreviation', () => {
    expect(formatFlightTime(TS, 'NRT', () => '')).toBe('10:30 GMT+9');
    expect(formatFlightTime(TS, 'GUM', () => '')).toBe('11:30 GMT+10');
  });

  it('keeps an abbreviation the lookup does give', () => {
    expect(formatFlightTime(TS, 'ORD', () => 'CST')).toBe('19:30 CST');
    expect(formatFlightTime(TS, 'NRT', () => 'JST')).toBe('10:30 JST');
  });

  it("with the tab's own lookup (getTzAbbrev at the tab's clock), every hub's time ends in a zone", () => {
    const now = new Date('2026-12-12T20:00:00Z');
    const lookup = (hub: string) => getTzAbbrev(now, (HUB_TZ as Record<string, string>)[hub]) as string;
    for (const hub of Object.keys(HUB_TZ)) {
      expect(formatFlightTime(TS, hub, lookup)).toMatch(/^\d{2}:\d{2} \S+$/);
    }
  });
});

describe('the departures board row', () => {
  afterEach(cleanup);

  it('prints the Tokyo time with its zone, and keeps the relative time in one piece', () => {
    const now = TS - (3 * 3600 + 20 * 60);
    const board = buildDeparturesBoard(
      { N24976: [{ flight_number: 'UAL838', origin: 'NRT', destination: 'SFO', departure_ts: TS }] },
      { N24976: { type: '787-9', fleet: 'Mainline', operator: 'United Airlines' } },
      {},
      ['NRT'],
      { now },
    ) as BoardModel;
    render(
      <DeparturesBoard
        board={board}
        hubCodes={['NRT']}
        hub={null}
        onHub={() => {}}
        windowH={12}
        onWindow={() => {}}
        onShowAll={() => {}}
        freshness="schedule synced 5m ago · airborne live"
        emptyText=""
        footer=""
        tzAbbrev={() => ''}
        fleetByReg={null}
        onOpenAircraft={() => {}}
        onTrack={() => {}}
      />,
    );
    const row = document.querySelector('#sl-board-body [data-link-row]') as HTMLElement;
    const cell = row.firstElementChild as HTMLElement;
    expect(cell.textContent).toBe('10:30 GMT+9+3h 20m');
    const relative = cell.lastElementChild as HTMLElement;
    expect(relative.textContent).toBe('+3h 20m');
    expect(relative.className.split(/\s+/)).toContain('inline-block');
  });
});
