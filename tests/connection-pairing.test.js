import { describe, it, expect } from 'vitest';

import {
  MAX_CONNECTION_MINUTES,
  buildConnectionIndex,
  computeConnectionRisk,
  connectionContextStr,
  connectionCardNames,
  connectionDetailLine,
  findWatchedConnections,
  manualConnectionOutcome,
  normalizeConnectionFlight,
} from '../src/lib/connection-pairing.js';

const HUBS = ['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX', 'NRT', 'GUM'];

/** A minimal /api/flight-times payload. */
function td(overrides = {}) {
  return {
    success: true,
    origin: { iata: 'DEN' },
    destination: { iata: 'ORD' },
    departure: { gate: {} },
    arrival: { gate: {} },
    ...overrides,
  };
}

const T = (hhmm) => `2026-09-13T${hhmm}:00Z`;

describe('findWatchedConnections', () => {
  const inbound = td({
    origin: { iata: 'DEN' },
    destination: { iata: 'ORD' },
    arrival: { gate: { scheduled: T('14:00') } },
  });
  const outbound = td({
    origin: { iata: 'ORD' },
    destination: { iata: 'BOS' },
    departure: { gate: { scheduled: T('15:30') } },
  });
  const watches = [{ flight: 'UA100' }, { flight: 'UA200' }];

  it('pairs an arrival with a departure from the same hub', () => {
    const found = findWatchedConnections(watches, [inbound, outbound], HUBS);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ hub: 'ORD', minutes: 90 });
    expect(found[0].inbound.w.flight).toBe('UA100');
    expect(found[0].outbound.w.flight).toBe('UA200');
  });

  it('never pairs a flight with itself', () => {
    expect(findWatchedConnections([watches[0]], [inbound], HUBS)).toHaveLength(0);
  });

  it('ignores a meeting point that is not a United hub', () => {
    const viaAus = td({
      origin: { iata: 'DEN' },
      destination: { iata: 'AUS' },
      arrival: { gate: { scheduled: T('14:00') } },
    });
    const fromAus = td({
      origin: { iata: 'AUS' },
      destination: { iata: 'BOS' },
      departure: { gate: { scheduled: T('15:30') } },
    });
    expect(findWatchedConnections(watches, [viaAus, fromAus], HUBS)).toHaveLength(0);
  });

  it('rejects a gap that is zero, negative, or longer than the cap', () => {
    const departsBefore = { ...outbound, departure: { gate: { scheduled: T('13:00') } } };
    expect(findWatchedConnections(watches, [inbound, departsBefore], HUBS)).toHaveLength(0);

    const sameMinute = { ...outbound, departure: { gate: { scheduled: T('14:00') } } };
    expect(findWatchedConnections(watches, [inbound, sameMinute], HUBS)).toHaveLength(0);

    // 9 hours — a separate trip, not a connection.
    const nextDay = { ...outbound, departure: { gate: { scheduled: T('23:00') } } };
    expect(findWatchedConnections(watches, [inbound, nextDay], HUBS)).toHaveLength(0);
    expect(MAX_CONNECTION_MINUTES).toBe(480);
  });

  it('skips a leg with no payload, a failed payload or no gate times', () => {
    expect(findWatchedConnections(watches, [inbound, null], HUBS)).toHaveLength(0);
    expect(
      findWatchedConnections(watches, [inbound, { ...outbound, success: false }], HUBS),
    ).toHaveLength(0);
    expect(
      findWatchedConnections(watches, [inbound, { ...outbound, departure: { gate: {} } }], HUBS),
    ).toHaveLength(0);
  });

  it('prefers the estimated gate time over the scheduled one', () => {
    const late = {
      ...inbound,
      arrival: { gate: { scheduled: T('14:00'), estimated: T('15:00') } },
    };
    expect(findWatchedConnections(watches, [late, outbound], HUBS)[0].minutes).toBe(30);
  });

  it('finds both directions of a round trip', () => {
    const back = td({
      origin: { iata: 'ORD' },
      destination: { iata: 'DEN' },
      arrival: { gate: { scheduled: T('20:00') } },
      departure: { gate: { scheduled: T('16:00') } },
    });
    const out = td({
      origin: { iata: 'DEN' },
      destination: { iata: 'ORD' },
      arrival: { gate: { scheduled: T('14:00') } },
      departure: { gate: { scheduled: T('11:00') } },
    });
    expect(findWatchedConnections(watches, [out, back], HUBS)).toHaveLength(1);
  });

  // Dec 12 2026: pairs were kept only while the ESTIMATED gap was positive, so the moment the
  // inbound's estimate slipped past the outbound's departure the connection card vanished, and the
  // MISSED verdict (connection-risk.js) could never be shown. A pair is now a connection by its
  // SCHEDULED times, and the estimates only score it.
  describe('a connection is decided by the schedule, so a missed one stays and says MISSED', () => {
    const iso = (s) => new Date(s).toISOString();
    const bosOrd = (estArr) =>
      td({
        origin: { iata: 'BOS' },
        destination: { iata: 'ORD', terminal: '1' },
        departure: { gate: { scheduled: iso('2026-12-12T20:00:00Z'), estimated: iso('2026-12-12T20:00:00Z') } },
        arrival: { gate: { scheduled: iso('2026-12-12T22:30:00Z'), estimated: estArr } },
      });
    const ordDen = td({
      origin: { iata: 'ORD', terminal: '1' },
      destination: { iata: 'DEN' },
      departure: { gate: { scheduled: iso('2026-12-12T23:45:00Z'), estimated: iso('2026-12-12T23:45:00Z') } },
      arrival: { gate: { scheduled: iso('2026-12-13T02:30:00Z') } },
    });
    const pair = [{ flight: 'UA1234', route: 'BOS→ORD' }, { flight: 'UA567', route: 'ORD→DEN' }];
    const verdict = (estArr) => {
      const found = findWatchedConnections(pair, [bosOrd(estArr), ordDen], HUBS);
      return found.length ? computeConnectionRisk(found[0]).risk : 'not shown';
    };

    it('on time, and late with time left: paired and scored as before', () => {
      expect(verdict(iso('2026-12-12T22:30:00Z'))).not.toBe('not shown');
      expect(verdict(iso('2026-12-12T23:25:00Z'))).toBe('HIGH');
    });

    it('the inbound now lands after the outbound leaves: still paired, and MISSED', () => {
      const found = findWatchedConnections(pair, [bosOrd(iso('2026-12-12T23:55:00Z')), ordDen], HUBS);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ hub: 'ORD', minutes: -10 });
      expect(computeConnectionRisk(found[0])).toMatchObject({ risk: 'MISSED', connectionMin: -10 });
    });

    it('the inbound lands the minute the outbound leaves: MISSED', () => {
      expect(verdict(iso('2026-12-12T23:45:00Z'))).toBe('MISSED');
    });

    it('never a connection by schedule: not paired, even when delays make the estimated gap fit', () => {
      // The outbound was scheduled to leave before the inbound was due; a delay does not make it
      // the reader's connection.
      const leavesFirst = td({
        origin: { iata: 'ORD' },
        destination: { iata: 'DEN' },
        departure: { gate: { scheduled: iso('2026-12-12T22:00:00Z'), estimated: iso('2026-12-12T23:30:00Z') } },
      });
      expect(findWatchedConnections(pair, [bosOrd(''), leavesFirst], HUBS)).toHaveLength(0);
      // A scheduled gap past the cap is a separate trip, however late the outbound runs.
      const nextMorning = td({
        origin: { iata: 'ORD' },
        destination: { iata: 'DEN' },
        departure: { gate: { scheduled: iso('2026-12-13T07:30:00Z'), estimated: '' } },
      });
      expect(findWatchedConnections(pair, [bosOrd(''), nextMorning], HUBS)).toHaveLength(0);
    });

    it('without both scheduled times the estimates decide, as before', () => {
      const noSchedule = (arr, dep) => [
        td({ origin: { iata: 'BOS' }, destination: { iata: 'ORD' }, arrival: { gate: { estimated: iso(arr) } } }),
        td({ origin: { iata: 'ORD' }, destination: { iata: 'DEN' }, departure: { gate: { estimated: iso(dep) } } }),
      ];
      expect(findWatchedConnections(pair, noSchedule('2026-12-12T22:30:00Z', '2026-12-12T23:45:00Z'), HUBS)).toHaveLength(1);
      expect(findWatchedConnections(pair, noSchedule('2026-12-12T23:55:00Z', '2026-12-12T23:45:00Z'), HUBS)).toHaveLength(0);
    });
  });

  // A layover scheduled at or above the cap is not a connection by schedule, but the live site
  // pairs it once a late inbound brings the latest gap above zero and under the cap, and its
  // warning tightens to HIGH near the end. Pairing by the schedule alone lost that warning.
  describe('a layover scheduled at or above the cap is paired exactly when the live site pairs it', () => {
    const SCHED_ARR = Date.parse('2026-12-12T22:30:00Z');
    const at = (min) => new Date(SCHED_ARR + min * 60000).toISOString();
    const legs = (schedGap, late) => [
      td({
        origin: { iata: 'BOS' },
        destination: { iata: 'ORD', terminal: '1' },
        arrival: { gate: { scheduled: at(0), estimated: at(late) } },
      }),
      td({
        origin: { iata: 'ORD', terminal: '1' },
        destination: { iata: 'DEN' },
        departure: { gate: { scheduled: at(schedGap), estimated: at(schedGap) } },
      }),
    ];
    const pair = [{ flight: 'UA1234', route: 'BOS→ORD' }, { flight: 'UA567', route: 'ORD→DEN' }];
    const verdict = (schedGap, late) => {
      const found = findWatchedConnections(pair, legs(schedGap, late), HUBS);
      return found.length ? `${computeConnectionRisk(found[0]).risk} ${found[0].minutes}` : 'not paired';
    };

    // Each verdict is the live code's for the same two legs.
    it.each([
      [0, 'not paired'],
      [30, 'SAFE 470'],
      [120, 'SAFE 380'],
      [300, 'SAFE 200'],
      [470, 'HIGH 30'],
      [495, 'HIGH 5'],
      [510, 'not paired'],
    ])('500 minutes scheduled, the inbound %i minutes late: %s', (late, expected) => {
      expect(verdict(500, late)).toBe(expected);
    });

    it('a scheduled gap of -30 stays unpaired, even when the latest gap is positive', () => {
      expect(verdict(-30, -60)).toBe('not paired');
    });

    it('a 60-minute scheduled connection whose latest gap is -10 still reads MISSED', () => {
      expect(verdict(60, 70)).toBe('MISSED -10');
    });
  });
});

describe('computeConnectionRisk', () => {
  function conn(overrides = {}) {
    return {
      hub: 'ORD',
      inbound: {
        w: { flight: 'UA100' },
        td: td({
          origin: { iata: 'DEN' },
          destination: { iata: 'ORD', terminal: '1' },
          arrival: { gate: { scheduled: T('14:00') } },
        }),
      },
      outbound: {
        w: { flight: 'UA200' },
        td: td({
          origin: { iata: 'ORD', terminal: '1' },
          destination: { iata: 'BOS' },
          departure: { gate: { scheduled: T('16:30') } },
        }),
      },
      ...overrides,
    };
  }

  it('scores a roomy same-terminal domestic connection SAFE', () => {
    const risk = computeConnectionRisk(conn());
    expect(risk).toMatchObject({
      state: 'scored',
      risk: 'SAFE',
      mct: 75, // ORD dd
      walkTime: 5, // same terminal
      connectionMin: 150,
      buffer: 145,
      inTerminal: '1',
      outTerminal: '1',
    });
  });

  it('uses the international MCT when either end is international', () => {
    const intl = conn();
    intl.outbound.td.destination = { iata: 'FRA' };
    expect(computeConnectionRisk(intl).mct).toBe(120); // ORD di
  });

  it('charges a terminal-pair walk when the concourses differ', () => {
    const split = conn();
    split.outbound.td.origin = { iata: 'ORD', terminal: '5' };
    expect(computeConnectionRisk(split)).toMatchObject({ walkTime: 20, outTerminal: '5' });
  });

  it('falls back to the United hub terminal when the feed publishes none', () => {
    const noTerms = conn();
    noTerms.inbound.td.destination = { iata: 'ORD' };
    noTerms.outbound.td.origin = { iata: 'ORD' };
    expect(computeConnectionRisk(noTerms)).toMatchObject({ inTerminal: '1', outTerminal: '1' });
  });

  it('never returns SAFE for a cancelled or diverted leg', () => {
    const cancelled = conn();
    cancelled.inbound.td.cancelled = true;
    const risk = computeConnectionRisk(cancelled);
    expect(risk.state).toBe('disrupted');
    expect(risk.risk).toBe('AT RISK');
    expect(risk.label).toContain('UA100');
  });

  it('never returns SAFE when a gate time is missing', () => {
    const blind = conn();
    blind.inbound.td.arrival = { gate: {} };
    const risk = computeConnectionRisk(blind);
    expect(risk.state).toBe('insufficient');
    expect(risk.risk).toBe('NO DATA');
  });

  it('treats explicit null times as missing, never as a January 1970 arrival', () => {
    const blind = conn();
    blind.inbound.td.arrival = { gate: { scheduled: null, estimated: null } };
    expect(computeConnectionRisk(blind).state).toBe('insufficient');
    expect(manualConnectionOutcome({}, {}, 'UA1', 'UA2').kind).toBe('not-connecting');
  });

  it('calls a sub-half-MCT buffer HIGH', () => {
    const tight = conn();
    tight.outbound.td.departure = { gate: { scheduled: T('14:30') } };
    expect(computeConnectionRisk(tight).risk).toBe('HIGH');
  });

  it('calls an inbound that lands after the outbound leaves MISSED', () => {
    const missed = conn();
    missed.outbound.td.departure = { gate: { scheduled: T('13:00') } };
    expect(computeConnectionRisk(missed).risk).toBe('MISSED');
  });
});

describe('buildConnectionIndex / connectionContextStr', () => {
  const connections = [
    {
      hub: 'ORD',
      inbound: { w: { flight: 'UA100' }, td: td({ origin: { iata: 'DEN' } }) },
      outbound: { w: { flight: 'UA200' }, td: td({ destination: { iata: 'BOS' } }) },
    },
  ];
  const risks = [{ connectionMin: 90, risk: 'SAFE', label: 'Comfortable connection' }];

  it('indexes BOTH legs so either flight knows about the other', () => {
    const index = buildConnectionIndex(connections, risks);
    expect(Object.keys(index).sort()).toEqual(['UA100', 'UA200']);
    expect(index.UA100).toMatchObject({ connFlight: 'UA200', dest: 'BOS', minutes: 90 });
    expect(index.UA200).toMatchObject({ connFlight: 'UA100', orig: 'DEN', isOutbound: true });
  });

  it('writes the connection sentence from each leg’s point of view', () => {
    const index = buildConnectionIndex(connections, risks);
    expect(connectionContextStr(index.UA100)).toBe(
      'Connects to UA200 ORD→BOS, 90min layover (SAFE)',
    );
    expect(connectionContextStr(index.UA200)).toBe(
      'Connecting from UA100 via ORD, 90min layover (SAFE)',
    );
  });

  it('says nothing when there is no connection', () => {
    expect(connectionContextStr(null)).toBe('');
  });
});

describe('connectionDetailLine', () => {
  it('keeps the honesty clause about our padded MCT', () => {
    const line = connectionDetailLine({
      state: 'scored',
      hasData: true,
      connectionMin: 90,
      mct: 75,
      inTerminal: '1',
      outTerminal: '2',
      walkTime: 8,
      buffer: 82,
    });
    expect(line.text).toContain("our conservative guidance — United's published MCT is lower");
    expect(line.text).toContain('90min connection');
    expect(line.text).toContain('T1 → T2');
    expect(line.text).toContain('82min buffer');
  });

  it('asserts no numbers when the connection could not be scored', () => {
    const line = connectionDetailLine({ state: 'insufficient' });
    expect(line.tone).toBe('muted');
    expect(line.text).toContain("don't have gate times");
    expect(line.text).not.toMatch(/\d+min connection/);
  });

  it('tells the passenger to rebook a disrupted leg', () => {
    expect(connectionDetailLine({ state: 'disrupted' }).text).toContain('cancelled or diverted');
  });

  // A missed connection now stays on screen (findWatchedConnections pairs by schedule), so its
  // line must not read "-10min connection · … · -15min buffer after walking".
  it('says how late the inbound gets in for a MISSED connection, with no negative minutes', () => {
    const late = connectionDetailLine({ state: 'scored', hasData: true, risk: 'MISSED', connectionMin: -10, mct: 75, inTerminal: '1', outTerminal: '1', walkTime: 5, buffer: -15 });
    expect(late.text).toBe('On the latest times the inbound gets in 10min after the onward flight leaves — re-book or confirm with United before counting on this connection.');
    const sameMinute = connectionDetailLine({ state: 'scored', hasData: true, risk: 'MISSED', connectionMin: 0, mct: 75, inTerminal: '1', outTerminal: '1', walkTime: 5, buffer: -5 });
    expect(sameMinute.text).toBe('On the latest times the inbound gets in as the onward flight leaves — re-book or confirm with United before counting on this connection.');
  });

  it('the BOS→ORD→DEN pair, its inbound now landing after the outbound leaves, prints that line', () => {
    const iso = (s) => new Date(s).toISOString();
    const inbound = td({
      origin: { iata: 'BOS' },
      destination: { iata: 'ORD', terminal: '1' },
      arrival: { gate: { scheduled: iso('2026-12-12T22:30:00Z'), estimated: iso('2026-12-12T23:55:00Z') } },
    });
    const outbound = td({
      origin: { iata: 'ORD', terminal: '1' },
      destination: { iata: 'DEN' },
      departure: { gate: { scheduled: iso('2026-12-12T23:45:00Z'), estimated: iso('2026-12-12T23:45:00Z') } },
    });
    const [conn] = findWatchedConnections([{ flight: 'UA1234' }, { flight: 'UA567' }], [inbound, outbound], HUBS);
    const risk = computeConnectionRisk(conn);
    expect(connectionDetailLine(risk).text).toContain('gets in 10min after the onward flight leaves');
    const index = buildConnectionIndex([conn], [risk]);
    expect(connectionContextStr(index.UA1234)).toBe('Connects to UA567 ORD→DEN, which leaves before this flight gets in (MISSED)');
    expect(connectionContextStr(index.UA567)).toBe('Connecting from UA1234 via ORD, which gets in after this flight leaves (MISSED)');
  });
});

describe('normalizeConnectionFlight', () => {
  it('normalises what a passenger types', () => {
    expect(normalizeConnectionFlight('ua 328')).toBe('UA328');
    expect(normalizeConnectionFlight('328')).toBe('UA328');
    expect(normalizeConnectionFlight('UAL328')).toBe('UA328');
    expect(normalizeConnectionFlight('')).toBe('');
  });
});

describe('manualConnectionOutcome', () => {
  const ok1 = td({ origin: { iata: 'DEN' }, destination: { iata: 'ORD' } });
  const ok2 = td({ origin: { iata: 'ORD' }, destination: { iata: 'BOS' } });

  it('blames the FEED, not the passenger, when a request failed', () => {
    const out = manualConnectionOutcome(null, ok2, 'UA100', 'UA200');
    expect(out.kind).toBe('outage');
    expect(out.message).toContain('temporarily unavailable');
    expect(out.message).not.toContain('Check the flight numbers');
  });

  it('blames the input only on a genuine not-found', () => {
    const out = manualConnectionOutcome({ ...ok1, success: false }, ok2, 'UA100', 'UA200');
    expect(out.kind).toBe('not-found');
    expect(out.message).toContain('Check the flight numbers');
  });

  it('names both airports when the flights do not meet', () => {
    const elsewhere = td({ origin: { iata: 'SFO' }, destination: { iata: 'BOS' } });
    const out = manualConnectionOutcome(ok1, elsewhere, 'UA100', 'UA200');
    expect(out.kind).toBe('not-connecting');
    expect(out.message).toContain('UA100 arrives at ORD');
    expect(out.message).toContain('UA200 departs from SFO');
  });

  it('builds a scoreable connection when they do meet', () => {
    const out = manualConnectionOutcome(ok1, ok2, 'UA100', 'UA200');
    expect(out.kind).toBe('ok');
    expect(out.conn).toMatchObject({ hub: 'ORD' });
    expect(out.conn.inbound.w).toMatchObject({ flight: 'UA100', route: 'DEN→ORD' });
    expect(out.conn.outbound.w).toMatchObject({ flight: 'UA200', route: 'ORD→BOS' });
  });

  it('reports an outage before a not-found when both are true', () => {
    expect(manualConnectionOutcome(null, { success: false }, 'UA1', 'UA2').kind).toBe('outage');
  });
});

describe('connectionCardNames: what a connection card prints, and which of it links', () => {
  const conn = (origin, hub, destination) => ({
    hub,
    inbound: { w: { flight: 'UA1' }, td: td({ origin: { iata: origin }, destination: { iata: hub } }) },
    outbound: { w: { flight: 'UA2' }, td: td({ origin: { iata: hub }, destination: { iata: destination } }) },
  });

  it('links the connecting airport once, in the title, and each other end where it first prints', () => {
    expect(connectionCardNames(conn('SFO', 'ORD', 'DEN'))).toEqual({
      hub: 'ORD',
      inbound: { flight: 'UA1', origin: 'SFO', originLinks: true },
      outbound: { flight: 'UA2', destination: 'DEN', destinationLinks: true },
    });
  });

  it('a round trip prints its far end twice and links it once (the inbound origin)', () => {
    const names = connectionCardNames(conn('SFO', 'ORD', 'SFO'));
    expect(names.inbound).toMatchObject({ origin: 'SFO', originLinks: true });
    expect(names.outbound).toMatchObject({ destination: 'SFO', destinationLinks: false });
  });

  it('an end with no code prints "?" and links nothing', () => {
    const names = connectionCardNames(conn('', 'ORD', ''));
    expect(names.inbound).toMatchObject({ origin: '?', originLinks: false });
    expect(names.outbound).toMatchObject({ destination: '?', destinationLinks: false });
  });

  it('the manual check can meet at any airport; the card still names it (HubLink decides the link)', () => {
    expect(connectionCardNames(conn('SFO', 'MSP', 'DEN')).hub).toBe('MSP');
  });
});
