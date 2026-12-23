import { describe, expect, it } from 'vitest';
import { getStartOfHubDay } from '../src/lib/hubTz.js';
import { PRELOAD_HUBS } from '../src/lib/schedule-load.js';
import { flightSearchOutcome } from '../src/lib/search-outcome';

const board = (hub: string, day = 0) => ({
  dir: 'departures', hub, dayStartSec: getStartOfHubDay(hub, day) as number, rows: [{}],
});

describe('search outcome coverage', () => {
  it('counts only exact numbers, and ranks the live answer before schedule', () => {
    const flight = { flightIATA: 'UA1234', callsign: 'UAL1234' };
    const scheduled = [{ flight: 'UA123' }];
    expect(flightSearchOutcome('UA123', [flight], [], {})).toBe('no_coverage');
    expect(flightSearchOutcome('UA123', [flight], scheduled, {})).toBe('match_schedule');
    expect(flightSearchOutcome('UA123', [{ flightIATA: '', callsign: 'UAL123' }], scheduled, {})).toBe('match_live');
  });

  it('separates partial and unavailable data from a miss on current warmed boards', () => {
    const all = Object.fromEntries(PRELOAD_HUBS.map(hub => [hub, board(hub)]));
    expect(flightSearchOutcome('UA123', [], [], all)).toBe('no_match');
    expect(flightSearchOutcome('UA123', [], [], { ORD: board('ORD') })).toBe('partial_coverage');
    expect(flightSearchOutcome('UA123', [], [], { ...all, ORD: { ...board('ORD'), stale: true } })).toBe('partial_coverage');
    expect(flightSearchOutcome('UA123', [], [], {
      DEN: { ...board('DEN'), dir: 'arrivals' }, EWR: board('EWR', -1), ORD: { ...board('ORD'), rows: [] },
    })).toBe('no_coverage');
  });
});
