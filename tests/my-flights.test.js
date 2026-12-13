import { describe, it, expect } from 'vitest';

import {
  BOARDING_LEAD_MS,
  MY_FLIGHTS_FAIL_TERMINAL,
  MY_FLIGHTS_PLACEHOLDERS,
  buildInboundRiskContext,
  findInboundAircraft,
  findLiveFlight,
  formatCountdown,
  myFlightCardRoute,
  myFlightCountdown,
  myFlightGateLabels,
  myFlightPendingChip,
  myFlightStatusChip,
  myFlightTimes,
  myFlightRiskFaaMark,
  parseQuickAdd,
  resolveMyFlightRoute,
  seatConfigString,
} from '../src/lib/my-flights.js';
import { computeDelayRiskModel } from '../src/lib/delay-risk.js';

const NOW = Date.parse('2026-09-13T18:00:00Z');
const iso = (minutesFromNow) => new Date(NOW + minutesFromNow * 60000).toISOString();

describe('formatCountdown', () => {
  it('clamps a past time to 0m rather than counting negatively', () => {
    expect(formatCountdown(-1)).toBe('0m');
    expect(formatCountdown(0)).toBe('0m');
  });

  it('drops the hour component below an hour', () => {
    expect(formatCountdown(37 * 60000)).toBe('37m');
  });

  it('reads hours and minutes above an hour', () => {
    expect(formatCountdown(2 * 3600000 + 14 * 60000)).toBe('2h 14m');
  });
});

describe('myFlightStatusChip', () => {
  it('names every resolved state', () => {
    expect(myFlightStatusChip('cancelled').text).toBe('CANCELLED');
    expect(myFlightStatusChip('diverted').text).toBe('DIVERTED');
    expect(myFlightStatusChip('landed').text).toBe('LANDED');
    expect(myFlightStatusChip('en-route').text).toBe('EN ROUTE');
    expect(myFlightStatusChip('departed').text).toBe('DEPARTED');
    expect(myFlightStatusChip('delayed').text).toBe('DELAYED');
  });

  it('falls back to SCHEDULED for an unknown or empty state', () => {
    expect(myFlightStatusChip('').text).toBe('SCHEDULED');
    expect(myFlightStatusChip('something-else').text).toBe('SCHEDULED');
  });

  it('carries a tone name, never a colour', () => {
    for (const status of ['cancelled', 'landed', 'en-route', '']) {
      expect(myFlightStatusChip(status).tone).not.toMatch(/#|rgb/);
    }
  });
});

describe('myFlightPendingChip', () => {
  it('keeps saying LOADING below the terminal threshold', () => {
    expect(myFlightPendingChip(0)).toMatchObject({ text: 'LOADING...', terminal: false });
    expect(myFlightPendingChip(MY_FLIGHTS_FAIL_TERMINAL - 1).terminal).toBe(false);
  });

  it('gives up honestly at the threshold', () => {
    expect(myFlightPendingChip(MY_FLIGHTS_FAIL_TERMINAL)).toMatchObject({
      text: 'STATUS UNAVAILABLE',
      terminal: true,
    });
    expect(myFlightPendingChip(9).terminal).toBe(true);
  });
});

describe('myFlightCountdown', () => {
  it('shows no clock for a cancelled or diverted flight', () => {
    expect(myFlightCountdown({ status: 'cancelled', depISO: iso(60), now: NOW }).text).toBe('');
    expect(myFlightCountdown({ status: 'diverted', depISO: iso(60), now: NOW }).text).toBe('');
  });

  it('says Landed and stops', () => {
    expect(myFlightCountdown({ status: 'landed', arrISO: iso(-30), now: NOW }).text).toBe('Landed');
  });

  it('counts an airborne flight down to arrival', () => {
    expect(myFlightCountdown({ status: 'en-route', arrISO: iso(95), now: NOW }).text).toBe(
      '1h 35m to arrival',
    );
    expect(myFlightCountdown({ status: 'departed', arrISO: iso(20), now: NOW }).text).toBe(
      '20m to arrival',
    );
  });

  it('says Arriving once the arrival time has passed', () => {
    expect(myFlightCountdown({ status: 'en-route', arrISO: iso(-5), now: NOW }).text).toBe(
      'Arriving',
    );
  });

  it('counts a scheduled flight to BOARDING first', () => {
    // 90 minutes out, boarding opens 30 before: 60 minutes to boarding.
    expect(myFlightCountdown({ status: 'scheduled', depISO: iso(90), now: NOW }).text).toBe(
      '1h 0m to boarding',
    );
  });

  it('switches to "to departure" once boarding has opened', () => {
    expect(myFlightCountdown({ status: 'scheduled', depISO: iso(20), now: NOW }).text).toBe(
      '20m to departure',
    );
  });

  it('exposes the boarding lead it uses', () => {
    expect(BOARDING_LEAD_MS).toBe(30 * 60000);
  });

  it('says "Expected to depart" once the departure time has passed', () => {
    expect(myFlightCountdown({ status: 'scheduled', depISO: iso(-3), now: NOW }).text).toBe(
      'Expected to depart',
    );
    expect(myFlightCountdown({ status: 'delayed', depISO: iso(-3), now: NOW }).text).toBe(
      'Expected to depart',
    );
  });

  it('never offers a delayed flight a boarding countdown', () => {
    expect(myFlightCountdown({ status: 'delayed', depISO: iso(90), now: NOW }).text).toBe(
      '1h 30m to departure',
    );
  });

  it('returns an empty line rather than NaN when the time is missing or junk', () => {
    expect(myFlightCountdown({ status: 'scheduled', now: NOW }).text).toBe('');
    expect(myFlightCountdown({ status: 'en-route', now: NOW }).text).toBe('');
    expect(myFlightCountdown({ status: 'scheduled', depISO: 'not-a-date', now: NOW }).text).toBe('');
  });
});

describe('myFlightTimes', () => {
  it('prefers the estimated GATE time over the scheduled one', () => {
    const td = {
      departure: { gate: { scheduled: 'S', estimated: 'E' }, takeoff: { estimated: 'T' } },
      arrival: { gate: { scheduled: 'AS' }, landing: { estimated: 'AL' } },
    };
    expect(myFlightTimes(td)).toEqual({ depISO: 'E', arrISO: 'AS' });
  });

  it('never reads a takeoff time as a departure — that was the delay-at-runway bug', () => {
    const td = { departure: { gate: {}, takeoff: { estimated: 'T' } }, arrival: { gate: {}, landing: {} } };
    expect(myFlightTimes(td).depISO).toBe('');
  });

  it('falls back to the landing triple only for arrival', () => {
    const td = { departure: { gate: {} }, arrival: { gate: {}, landing: { scheduled: 'LS' } } };
    expect(myFlightTimes(td).arrISO).toBe('LS');
  });

  it('survives a null payload', () => {
    expect(myFlightTimes(null)).toEqual({ depISO: '', arrISO: '' });
  });
});

describe('resolveMyFlightRoute', () => {
  it('splits the stored route on an arrow or a dash', () => {
    expect(resolveMyFlightRoute('ORD→DEN', null)).toMatchObject({
      origCode: 'ORD',
      destCode: 'DEN',
      needsBackfill: false,
    });
    expect(resolveMyFlightRoute('ORD-DEN', null).destCode).toBe('DEN');
  });

  it('fills both ends from the payload when the watch entry has no route', () => {
    const td = { origin: { iata: 'SFO' }, destination: { iata: 'EWR' } };
    expect(resolveMyFlightRoute('', td)).toMatchObject({
      origCode: 'SFO',
      destCode: 'EWR',
      route: 'SFO→EWR',
      needsBackfill: true,
    });
  });

  it('asks for a backfill over a placeholder route containing "?"', () => {
    const td = { origin: { iata: 'IAH' }, destination: { iata: 'LAX' } };
    expect(resolveMyFlightRoute('?→?', td).needsBackfill).toBe(true);
  });

  it('does not ask for a backfill when only one end is known', () => {
    expect(resolveMyFlightRoute('', { origin: { iata: 'DEN' } }).needsBackfill).toBe(false);
  });

  // A route saved from a live row with no airport ("DEN→?", the aircraft dialog's watch button)
  // kept its "?" as if it were a code, so the card read "DEN → ?" for good.
  describe('a "?" or empty end is unknown, and the flight\'s own data fills it', () => {
    const denBos = { origin: { iata: 'DEN' }, destination: { iata: 'BOS' } };

    it('"DEN→?" takes the destination from the payload and asks for a backfill', () => {
      expect(resolveMyFlightRoute('DEN→?', denBos)).toEqual({
        origCode: 'DEN',
        destCode: 'BOS',
        route: 'DEN→BOS',
        needsBackfill: true,
      });
    });

    it('"?→BOS" takes the origin from the payload', () => {
      expect(resolveMyFlightRoute('?→BOS', denBos)).toMatchObject({ origCode: 'DEN', destCode: 'BOS', route: 'DEN→BOS', needsBackfill: true });
    });

    it('"?→?" fills both ends', () => {
      expect(resolveMyFlightRoute('?→?', denBos)).toMatchObject({ origCode: 'DEN', destCode: 'BOS', route: 'DEN→BOS', needsBackfill: true });
    });

    it('an empty end ("DEN→") is filled the same way', () => {
      expect(resolveMyFlightRoute('DEN→', denBos)).toMatchObject({ origCode: 'DEN', destCode: 'BOS', route: 'DEN→BOS', needsBackfill: true });
    });

    it('before the payload arrives, an unknown end is empty rather than "?" (the header prints the "?" itself)', () => {
      expect(resolveMyFlightRoute('DEN→?', null)).toMatchObject({ origCode: 'DEN', destCode: '', needsBackfill: false });
      expect(resolveMyFlightRoute('?→?', null)).toMatchObject({ origCode: '', destCode: '', needsBackfill: false });
    });

    it('is never completed from another leg of the number: the payload must agree on the known end', () => {
      // UA1872 flies MCO→IAH→MSP. A saved "IAH→?" must not become IAH→IAH from the first leg.
      const mcoIah = { origin: { iata: 'MCO' }, destination: { iata: 'IAH' } };
      expect(resolveMyFlightRoute('IAH→?', mcoIah)).toMatchObject({ origCode: 'IAH', destCode: '', needsBackfill: false });
      expect(resolveMyFlightRoute('?→MSP', mcoIah)).toMatchObject({ origCode: '', destCode: 'MSP', needsBackfill: false });
    });

    it('a diverted payload fills the origin but never the destination (it names where the aircraft went)', () => {
      const diverted = { origin: { iata: 'DEN' }, destination: { iata: 'COS' }, diverted: true };
      expect(resolveMyFlightRoute('DEN→?', diverted)).toMatchObject({ origCode: 'DEN', destCode: '', needsBackfill: false });
      expect(resolveMyFlightRoute('?→BOS', diverted)).toMatchObject({ origCode: 'DEN', destCode: 'BOS', route: 'DEN→BOS', needsBackfill: true });
    });

    it('a complete saved route is left exactly as it was', () => {
      expect(resolveMyFlightRoute('ORD→DEN', denBos)).toEqual({ origCode: 'ORD', destCode: 'DEN', route: 'ORD→DEN', needsBackfill: false });
    });
  });
});

// Dec 12 2026: with the FAA status stale, or its first fetch failed, the risk model gets no FAA
// programs at all, so an ORD→EWR flight under an EWR ground stop scored 4/100 and the card said a
// plain LOW.
describe('myFlightRiskFaaMark (the risk badge when the FAA status could not be read)', () => {
  it('no mark while the FAA status is known, or while its first answer is still on its way', () => {
    expect(myFlightRiskFaaMark(null)).toBeNull();
    expect(myFlightRiskFaaMark(undefined)).toBeNull();
  });

  it('once it failed to load or went stale: a chip the size of RISK N/A, explained in the AI explanation\'s words', () => {
    const mark = myFlightRiskFaaMark(Date.parse('2026-12-12T14:05:00Z'));
    expect(mark.text).toBe('FAA N/A');
    expect(mark.description).toMatch(/could not read the FAA status feed just now/);
    expect(mark.description).toMatch(/ground stops or delay programs/);
  });
});

// Dec 12 2026: one flight number can fly several legs a day (UA1872 MCO→IAH, then IAH→MSP), and a
// card shows whichever leg the server answers for the number. Its header kept the saved route, so a
// watcher of IAH→MSP read the MCO→IAH leg's status, gates and countdown under "IAH → MSP". The header
// now names the leg the data is about. Which leg is shown, and what is asked, are unchanged.
describe('myFlightCardRoute: the card\'s header names the leg its data is about', () => {
  const mcoIah = { success: true, origin: { iata: 'MCO' }, destination: { iata: 'IAH' } };
  const iahMsp = { success: true, origin: { iata: 'IAH' }, destination: { iata: 'MSP' } };

  it('data about another leg than the saved route: that leg\'s route', () => {
    expect(myFlightCardRoute('IAH→MSP', mcoIah)).toEqual({ origCode: 'MCO', destCode: 'IAH' });
    // A route learned from the first answer (MCO→IAH), the number now on IAH→MSP.
    expect(myFlightCardRoute('MCO→IAH', iahMsp)).toEqual({ origCode: 'IAH', destCode: 'MSP' });
  });

  it('data about the saved route: the saved route, an unknown end filled from it', () => {
    expect(myFlightCardRoute('IAH→MSP', iahMsp)).toEqual({ origCode: 'IAH', destCode: 'MSP' });
    expect(myFlightCardRoute('IAH→?', iahMsp)).toEqual({ origCode: 'IAH', destCode: 'MSP' });
  });

  it('a diverted answer keeps the planned route', () => {
    expect(myFlightCardRoute('IAH→MSP', { ...iahMsp, destination: { iata: 'FSD' }, diverted: true })).toEqual({ origCode: 'IAH', destCode: 'MSP' });
  });

  it('no data, a failed answer, or one naming no airports: the saved route, as before', () => {
    expect(myFlightCardRoute('IAH→MSP', null)).toEqual({ origCode: 'IAH', destCode: 'MSP' });
    expect(myFlightCardRoute('IAH→MSP', { success: false })).toEqual({ origCode: 'IAH', destCode: 'MSP' });
    expect(myFlightCardRoute('IAH→MSP', { success: true, origin: {}, destination: {} })).toEqual({ origCode: 'IAH', destCode: 'MSP' });
    expect(myFlightCardRoute('', null)).toEqual({ origCode: '', destCode: '' });
  });

  it('a watch saved by number: the data\'s route', () => {
    expect(myFlightCardRoute('', mcoIah)).toEqual({ origCode: 'MCO', destCode: 'IAH' });
  });
});

describe('myFlightGateLabels', () => {
  it('uses the published terminal and gate', () => {
    const td = {
      success: true,
      origin: { iata: 'ORD', terminal: '2', gate: 'C12' },
      destination: { iata: 'DEN', terminal: 'B', gate: '38' },
    };
    expect(myFlightGateLabels(td)).toEqual({ origin: 'T2 Gate C12', destination: 'Terminal B Gate 38' });
  });

  it('falls back to the United hub terminal when the feed publishes none', () => {
    const td = {
      success: true,
      origin: { iata: 'ORD', gate: 'B6' },
      destination: { iata: 'DEN' },
    };
    // ORD domestic is Terminal 1; DEN has no gate, so it degrades to the terminal alone.
    expect(myFlightGateLabels(td)).toEqual({ origin: 'T1 Gate B6', destination: 'Terminal B' });
  });

  it('picks the international concourse when either end is international', () => {
    const td = {
      success: true,
      origin: { iata: 'IAH', gate: '12' },
      destination: { iata: 'FRA' },
    };
    // A lettered terminal is spelled out: 'TE' / 'TG' read as a typo (F18).
    expect(myFlightGateLabels(td).origin).toBe('Terminal E Gate 12');
  });

  it('shows a gate with no known terminal as the gate alone', () => {
    const td = { success: true, origin: { iata: 'XYZ', gate: '4' }, destination: { iata: 'ABC' } };
    expect(myFlightGateLabels(td).origin).toBe('Gate 4');
  });

  it('shows an em dash rather than inventing a gate', () => {
    expect(myFlightGateLabels(null)).toEqual({ origin: '—', destination: '—' });
    expect(myFlightGateLabels({ success: false })).toEqual({ origin: '—', destination: '—' });
    expect(
      myFlightGateLabels({ success: true, origin: { iata: 'AUS' }, destination: { iata: 'MSY' } }),
    ).toEqual({ origin: '—', destination: '—' });
  });
});

describe('seatConfigString', () => {
  it('joins the seat map', () => {
    expect(seatConfigString({ seats: { F: 20, J: 0, W: 48, Y: 111 } })).toBe('20F/0J/48W/111Y');
  });

  it('falls back to the config string', () => {
    expect(seatConfigString({ c: '16J/48W/115Y' })).toBe('16J/48W/115Y');
  });

  it('is empty for nothing', () => {
    expect(seatConfigString(null)).toBe('');
    expect(seatConfigString({})).toBe('');
  });
});

describe('parseQuickAdd', () => {
  it('normalises the UA prefix and strips spaces', () => {
    expect(parseQuickAdd('ua 1234')).toEqual({ kind: 'flight', flight: 'UA1234' });
    expect(parseQuickAdd('1234')).toEqual({ kind: 'flight', flight: 'UA1234' });
    expect(parseQuickAdd('UAL1234')).toEqual({ kind: 'flight', flight: 'UA1234' });
    expect(parseQuickAdd('UA1234')).toEqual({ kind: 'flight', flight: 'UA1234' });
  });

  it('routes a tail number to the aircraft, not to a nonsense flight', () => {
    // The placeholder rotator advertises "Try a tail number (N37502)"; the shipped box
    // turned that into the flight UAN37502.
    expect(parseQuickAdd('N37502')).toEqual({ kind: 'tail', reg: 'N37502' });
    expect(parseQuickAdd('n12005')).toEqual({ kind: 'tail', reg: 'N12005' });
    expect(parseQuickAdd('N37502')).not.toMatchObject({ kind: 'flight' });
  });

  it('reads a leading zero as the same flight, and a number of zeros as no flight (as the alerts sign-up does)', () => {
    expect(parseQuickAdd('0929')).toEqual({ kind: 'flight', flight: 'UA929' });
    expect(parseQuickAdd('UA0929')).toEqual({ kind: 'flight', flight: 'UA929' });
    expect(parseQuickAdd('ual 0012')).toEqual({ kind: 'flight', flight: 'UA12' });
    expect(parseQuickAdd('0000')).toBeNull();
    expect(parseQuickAdd('UA0')).toBeNull();
  });

  it('is null for nothing typed', () => {
    expect(parseQuickAdd('')).toBeNull();
    expect(parseQuickAdd('   ')).toBeNull();
    expect(parseQuickAdd(null)).toBeNull();
  });

  it('offers both placeholder hints', () => {
    expect(MY_FLIGHTS_PLACEHOLDERS).toHaveLength(2);
    expect(MY_FLIGHTS_PLACEHOLDERS[0]).toMatch(/UA 1234/);
  });
});

describe('findLiveFlight', () => {
  const flights = [
    { flightIATA: 'UA328', callsign: 'UAL328' },
    { flightIATA: '', callsign: 'UAL1901' },
  ];

  it('matches on the IATA flight number', () => {
    expect(findLiveFlight(flights, 'UA328')).toBe(flights[0]);
  });

  it('matches on the ICAO callsign when the feed publishes no IATA number', () => {
    expect(findLiveFlight(flights, 'UA1901')).toBe(flights[1]);
  });

  it('is null for a flight that is not airborne', () => {
    expect(findLiveFlight(flights, 'UA9999')).toBeNull();
    expect(findLiveFlight(flights, '')).toBeNull();
  });
});

describe('findInboundAircraft', () => {
  const flights = [
    { reg: 'N37-502', flightIATA: 'UA555', dest: 'ORD', onGround: false, origin: 'DEN' },
    { reg: 'N37502', flightIATA: 'UA777', dest: 'DEN', onGround: false, origin: 'ORD' },
  ];

  it('finds the same tail inbound to our origin', () => {
    expect(findInboundAircraft(flights, 'N37502', 'UA100', 'ORD', false)).toBe(flights[0]);
  });

  it('asks nothing once our own flight is airborne', () => {
    expect(findInboundAircraft(flights, 'N37502', 'UA100', 'ORD', true)).toBeNull();
  });

  it('never returns our own flight', () => {
    expect(findInboundAircraft(flights, 'N37502', 'UA555', 'ORD', false)).toBeNull();
  });

  it('ignores a tail on the ground and one going elsewhere', () => {
    const grounded = [{ ...flights[0], onGround: true }];
    expect(findInboundAircraft(grounded, 'N37502', 'UA100', 'ORD', false)).toBeNull();
    expect(findInboundAircraft(flights, 'N37502', 'UA100', 'SFO', false)).toBeNull();
  });

  it('is null without a registration', () => {
    expect(findInboundAircraft(flights, '', 'UA100', 'ORD', false)).toBeNull();
  });
});

// F134: the React port stopped feeding the risk model the inbound aircraft, so the
// "inbound turnaround" signal (tested in delay-risk.test.js) never scored for anyone.
describe('buildInboundRiskContext', () => {
  // Live-feed row shape (src/lib/feed-health.js): spd in m/s, alt as the feed reports it.
  const inboundRow = {
    flightIATA: 'UA1131', reg: 'N14512', origin: 'DEN', dest: 'ORD', onGround: false,
    lat: 41.2, lon: -93.1, spd: 230, alt: 11000, vr: 0, acType: 'A21N',
  };
  const base = {
    flights: [inboundRow], reg: 'N14512', flightNumber: 'UA2106', origCode: 'ORD',
    ownFlightAirborne: false, hasTimes: true,
    weatherOpsByHub: { DEN: { level: 'warning' } },
    faaIndex: { DEN: { groundDelay: true } },
  };

  it('describes the airborne inbound aircraft and its origin conditions', () => {
    expect(buildInboundRiskContext(base)).toEqual({
      origin: 'DEN', lat: 41.2, lon: -93.1, spd: 230, alt: 11000, vr: 0, acType: 'A21N',
      originWeatherLevel: 'warning', originFaaGroundStop: false, originFaaGroundDelay: true,
    });
  });

  it('is null without a schedule, once our own flight is airborne, or with no inbound', () => {
    expect(buildInboundRiskContext({ ...base, hasTimes: false })).toBeNull();
    expect(buildInboundRiskContext({ ...base, ownFlightAirborne: true })).toBeNull();
    expect(buildInboundRiskContext({ ...base, flights: [{ ...inboundRow, dest: 'SFO' }] })).toBeNull();
    expect(buildInboundRiskContext({ ...base, reg: '' })).toBeNull();
  });

  it('feeds the risk model: an inbound ~690 km out cannot make a 30-minute turn', () => {
    const nowMs = Date.parse('2026-09-27T00:00:00Z');
    const risk = computeDelayRiskModel({
      currentFlightNumber: 'UA2106',
      nowMs,
      scheduledTime: new Date(nowMs + 30 * 60000).toISOString(),
      originHub: 'ORD',
      destinationHub: 'SFO',
      timeZone: 'America/Chicago',
      inboundFlight: buildInboundRiskContext(base),
    });
    expect(risk.components.some((c) => c.id === 'inbound-turn')).toBe(true);
    expect(risk.factors.join(' ')).toMatch(/cannot make turnaround/);
    expect(risk.factors).toContain('Inbound from DEN (warning weather)');
  });
});
