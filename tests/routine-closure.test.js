// A routine NOTAM closure (a nightly curfew, a PPR/GA restriction, a runway-only closure) is not an
// airport closure. The brief screened them before computing the network status; the hub strip did
// not, so the strip could read "Disrupted" beside a brief that said otherwise. The screen now lives
// in hubProgramMarker() (src/lib/ops-health.js), which every surface goes through.
import { describe, it, expect } from 'vitest';

import { deriveOpsHealth, hubProgramMarker, isWholeAirportClosure, networkStatus, withoutRoutineClosures } from '../src/lib/ops-health.js';
import { networkLabel, HUB_ORDER } from '../src/lib/hub-health.js';
import { isWholeAirportClosure as briefScreen } from '../src/lib/brief-facts.js';
import { buildFaaIndex } from '../src/lib/faa-context.js';
import { computeDelayRiskModel } from '../src/lib/delay-risk.js';
import { buildDelayExplainFacts, renderDelayExplainSheet } from '../src/lib/delay-explain-facts.js';

const CURFEW = '!EWR 11/008 EWR AD AP CLSD DLY 0430-1015 2611100430-2611211015';

/** /api/faa's shape for an airport whose only entry is a closure with this reason. */
function closureAirport(code, reason) {
  return {
    airportCode: code,
    programs: [{ type: 'closure', reason }],
    delays: [{ type: 'closure', reason, avgDelay: null, minDelay: null, maxDelay: null, endTime: null }],
    groundStop: false,
    groundDelay: false,
    departureDelay: false,
    arrivalDelay: false,
    closure: true,
    avgDelay: null,
    minDelay: null,
    maxDelay: null,
  };
}

// Keyed by hub since Nov 22 2026 (networkLabel counts impaired HUBS).
const GOOD_OTPS = { ORD: 88, DEN: 91, IAH: 85, EWR: 90, SFO: 87, IAD: 92, LAX: 86, NRT: 89, GUM: 90 };

describe('routine closures are screened once, for every surface', () => {
  it('a nightly curfew gives the hub chip no program marker and the strip reads Smooth Ops', () => {
    const faaIndex = buildFaaIndex([closureAirport('EWR', CURFEW)]);
    expect(hubProgramMarker(faaIndex, 'EWR')).toBe(null);

    const strip = networkLabel(GOOD_OTPS, { iropsScore: 5, faaIndex, hubCodes: HUB_ORDER });
    expect(strip.label).toBe('Smooth Ops');
    expect(strip.level).toBe('normal');
    expect(networkStatus({ hubOtps: { EWR: 90 }, faaIndex, hubCodes: ['EWR'], iropsScore: 5 }).level).toBe('normal');
    expect(deriveOpsHealth({ hubOtps: { EWR: 90 }, faaIndex, hubCodes: ['EWR'], iropsScore: 5 }).level).toBe('normal');
  });

  it('runway-only and PPR/GA closures are routine too', () => {
    for (const reason of ['!ORD 11/120 ORD RWY 10L/28R CLSD', 'TO NON SKED TRANSIENT GA ACFT EXC 24HR PPR 702-261-7775']) {
      expect(hubProgramMarker(buildFaaIndex([closureAirport('ORD', reason)]), 'ORD')).toBe(null);
    }
  });

  it('a real closure still reads as one: red marker with words, and the network is Disrupted', () => {
    const faaIndex = buildFaaIndex([closureAirport('DEN', 'snow and ice removal')]);
    expect(hubProgramMarker(faaIndex, 'DEN')).toEqual({ severity: 'red', marker: '⛔', label: 'Airport closure' });
    expect(networkLabel(GOOD_OTPS, { iropsScore: 5, faaIndex, hubCodes: HUB_ORDER }).label).toBe('Disrupted');
  });

  it('screening a curfew keeps every other program at the airport', () => {
    const airport = closureAirport('EWR', CURFEW);
    airport.programs.push({ type: 'ground_delay', reason: 'WX:Low Ceilings', avgDelay: 45 });
    airport.delays.push({ type: 'ground_delay', reason: 'WX:Low Ceilings', avgDelay: 45 });
    airport.groundDelay = true;
    const screened = withoutRoutineClosures(airport);
    expect(screened.closure).toBe(false);
    expect(screened.programs.map((p) => p.type)).toEqual(['ground_delay']);
    expect(hubProgramMarker({ EWR: airport }, 'EWR')).toMatchObject({ severity: 'amber', label: 'Ground delay program' });
  });

  it('the brief uses the same screen (one definition, re-exported)', () => {
    expect(briefScreen).toBe(isWholeAirportClosure);
  });

  it('an entry with nothing routine comes back as the same object', () => {
    const airport = closureAirport('DEN', 'snow and ice removal');
    expect(withoutRoutineClosures(airport)).toBe(airport);
  });
});

// Dec 2 2026: the delay-risk score was the one place a routine closure still counted, at 25 to 35
// points (and toward the compound-severe count). It now goes through the same screen, and so does the
// explanation's fact sheet, so neither calls an airport closed that the rest of the site does not.
describe('the delay-risk score and its explanation screen routine closures too', () => {
  // Both notices are made up in the feed's style; neither is a real airport's text.
  const GA_ONLY = 'AD AP CLSD TO NON SKED TRANSIENT GA ACFT EXC PPR';
  const SNOW = 'AD AP CLSD SNOW REMOVAL';
  const score = (originFaa, destinationFaa, extra = {}) =>
    computeDelayRiskModel({
      nowMs: Date.parse('2026-03-18T17:00:00Z'),
      scheduledTime: '2026-03-18T18:00:00Z',
      originHub: 'EWR',
      destinationHub: 'ONT',
      timeZone: 'America/New_York',
      originFaa,
      destinationFaa,
      ...extra,
    });
  const part = (result, id) => result.components.find((c) => c.id === id)?.points ?? null;

  it('a routine closure at either end scores nothing', () => {
    const result = score(closureAirport('EWR', CURFEW), closureAirport('ONT', GA_ONLY));
    expect(part(result, 'origin-faa-closure')).toBeNull();
    expect(part(result, 'destination-faa-closure')).toBeNull();
    expect(result.factors.some((f) => f.startsWith('Airport closed'))).toBe(false);
  });

  it('a whole-airport closure keeps its weights, and a bare closure flag still counts', () => {
    const result = score(closureAirport('EWR', SNOW), closureAirport('ONT', SNOW));
    expect(part(result, 'origin-faa-closure')).toBe(35);
    expect(part(result, 'destination-faa-closure')).toBe(25);
    expect(part(score(null, { closure: true }), 'destination-faa-closure')).toBe(25);
  });

  it('a routine closure no longer counts toward the compound-severe signal', () => {
    const severe = { level: 'severe', reasons: ['thunderstorms'] };
    const withRoutine = score({ groundStop: true }, closureAirport('ONT', GA_ONLY), { originWeather: severe });
    expect(part(withRoutine, 'compound-severe')).toBeNull();
    const withReal = score({ groundStop: true }, closureAirport('ONT', SNOW), { originWeather: severe });
    expect(part(withReal, 'compound-severe')).toBe(12);
  });

  it('the fact sheet calls neither airport closed for a routine notice, and still does for a real one', () => {
    const facts = buildDelayExplainFacts({
      originCode: 'EWR',
      destCode: 'ONT',
      faaAvailable: true,
      originFaa: closureAirport('EWR', CURFEW),
      destinationFaa: closureAirport('ONT', SNOW),
    });
    expect(facts.faa.origin).toEqual({ programs: [], closed: false, deicing: false });
    expect(facts.faa.destination.closed).toBe(true);
    expect(facts.faa.destination.programs.map((p) => p.type)).toEqual(['closure']);
    const sheet = renderDelayExplainSheet(facts, { status: 'Expected', nowMs: Date.parse('2026-03-18T17:00:00Z') });
    expect(sheet).not.toContain('EWR is listed as closed');
    expect(sheet).toContain('ONT is listed as closed by the FAA.');
  });
});
