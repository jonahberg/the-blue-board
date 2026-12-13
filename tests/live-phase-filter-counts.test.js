/**
 * Clicking a phase in the Live sidebar shows exactly the aircraft its count counts.
 *
 * The sidebar counts each flight with `phaseGroupOf` (live-stats.js): Ground when the feed says it
 * is on the ground OR its telemetry does (`isOnGround`). The phase filter used the telemetry alone,
 * so an aircraft on its takeoff or landing roll (the feed's on-ground flag set, 50 kt or more) was
 * counted under Ground but shown when the visitor clicked Cruise, and missing when they clicked
 * Ground. The filter now uses the counts' rule.
 */

import { describe, expect, it } from 'vitest';

import { parseFr24Feed } from '../src/lib/feed-health.js';
import { filterLiveFlights } from '../src/lib/live-filters.js';
import { computeLiveStats, phaseGroupOf } from '../src/lib/live-stats.js';

// FR24 rows: [icao, lat, lon, hdg, alt_ft, spd_kt, squawk, radar, type, reg, ts, orig, dest,
// flight, onGround, vr_fpm, callsign, ?, airline]
const RAW = {
  full_count: 5,
  version: 4,
  a1: ['A1', 41.97, -87.9, 270, 0, 120, '', 'T', 'B39M', 'N37501', 0, 'ORD', 'DEN', 'UA100', 1, 0, 'UAL100', '', 'UAL'], // takeoff roll
  a2: ['A2', 40.0, -100.0, 90, 37000, 450, '', 'T', 'B738', 'N12345', 0, 'SFO', 'EWR', 'UA200', 0, 0, 'UAL200', '', 'UAL'], // cruising
  a3: ['A3', 39.85, -104.67, 0, 0, 0, '', 'T', 'B738', 'N12346', 0, 'DEN', 'ORD', 'UA300', 1, 0, 'UAL300', '', 'UAL'], // parked
  a4: ['A4', 40.69, -74.17, 40, 0, 90, '', 'T', 'B772', 'N77012', 0, 'LHR', 'EWR', 'UA400', 1, 0, 'UAL400', '', 'UAL'], // landing roll
  a5: ['A5', 41.5, -88.5, 90, 3000, 180, '', 'T', 'A320', 'N401UA', 0, 'ORD', 'LGA', 'UA500', 0, 1500, 'UAL500', '', 'UAL'], // climbing
};
const FLIGHTS = parseFr24Feed(RAW);
const ident = (flights) => flights.map((f) => f.flightIATA).sort();
const shown = (group) => filterLiveFlights(FLIGHTS, { phaseGroup: group }, { hubs: [] });

describe('the phase filter and the sidebar counts agree', () => {
  const counts = computeLiveStats(FLIGHTS, FLIGHTS, 0, () => false, { matchAircraft: () => null, isFiltered: false }).phaseGroups;

  it('a takeoff or landing roll is counted under Ground, and Ground shows it', () => {
    expect(counts.Ground).toBe(3);
    expect(ident(shown('Ground'))).toEqual(['UA100', 'UA300', 'UA400']);
  });

  it('Cruise no longer shows an aircraft that is on the runway', () => {
    expect(ident(shown('Cruise'))).toEqual(['UA200']);
  });

  it('every phase shows exactly the aircraft it counts', () => {
    for (const group of ['Ground', 'Climb', 'Cruise', 'Descent', 'Approach']) {
      const list = shown(group);
      expect(list).toHaveLength(counts[group]);
      expect(list.every((f) => phaseGroupOf(f) === group)).toBe(true);
    }
  });
});
