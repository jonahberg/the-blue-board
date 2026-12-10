// One leg of a flight number, from the board row to the page (src/lib/flight-leg.js), on real UA564
// data (tests/fixtures/ua564-2026-12-09.js).
import { describe, expect, it } from 'vitest';

import { archiveRowLeg, boardRowLeg, flightLegHref, flightLegPath, legDay, legDayLabel, legIsCurrent, legMatches, legQuery, liveFlightIsLeg, parseLegPin, readLegParams, timesAreLeg, writeLegParams } from '../src/lib/flight-leg.js';
import { liveFlightMatchesLeg } from '../src/lib/my-flights.js';
import { flightPageMeta } from '../src/lib/flight-page-seo.js';
import { flightPageView, otherLegsView } from '../src/lib/flight-page-view.js';
import { historyLegs, legChoices, legRegistration, pickCurrentLeg } from '../src/lib/flight-page-data.js';
import { buildScheduleRow } from '../src/lib/schedule-row-model.js';
import { NOW_SEC, ORD_DEC10_DAY_START, ORD_IAH_DEC10_BOARD_ROW, UA564_HISTORY, UA564_SIGHTING } from './fixtures/ua564-2026-12-09.js';

const THURSDAY_ORD_IAH = { from: 'ORD', to: 'IAH', date: '2026-12-10' };

describe('a board row carries its leg', () => {
  it("Thursday's ORD → IAH row is UA564 ORD → IAH on Dec 10, the day it leaves Chicago", () => {
    expect(boardRowLeg(ORD_IAH_DEC10_BOARD_ROW, { hub: 'ORD', dir: 'departures' })).toEqual({ ...THURSDAY_ORD_IAH, dep: 1796903100 });
  });

  it('the Schedule row model hands that leg to its link and its sheet', () => {
    const row = buildScheduleRow(ORD_IAH_DEC10_BOARD_ROW, {
      hub: 'ORD',
      dir: 'departures',
      dayStartSec: ORD_DEC10_DAY_START,
      timeZone: 'America/Chicago',
      status: { key: 'scheduled', text: 'Scheduled' },
      nowMs: NOW_SEC * 1000,
    });
    expect(row.leg).toEqual({ ...THURSDAY_ORD_IAH, dep: 1796903100 });
  });

  it('a row that cannot be dated or routed carries no leg (its link stays the plain flight page)', () => {
    const noRoute = { ...ORD_IAH_DEC10_BOARD_ROW, airport: { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: '' } } } };
    expect(boardRowLeg(noRoute, { hub: 'ORD', dir: 'departures' })).toBeNull();
    expect(flightLegPath('UA564', null)).toBe('/flight/UA564');
  });
});

describe('the leg in an address', () => {
  it('reads and writes /flight/UA564?from=ORD&to=IAH&date=2026-12-10', () => {
    const path = flightLegPath('UA564', { ...THURSDAY_ORD_IAH, dep: 1796903100 });
    expect(path).toBe('/flight/UA564?from=ORD&to=IAH&date=2026-12-10');
    expect(parseLegPin(new URL(path, 'https://theblueboard.co').searchParams)).toEqual(THURSDAY_ORD_IAH);
    expect(parseLegPin({ from: 'ord', to: 'iah', date: '2026-12-10' })).toEqual(THURSDAY_ORD_IAH);
  });

  it('is all three parts or nothing: a half or malformed leg is no leg', () => {
    for (const bad of [
      {},
      { from: 'ORD', to: 'IAH' },
      { from: 'ORD', date: '2026-12-10' },
      { from: 'ORD', to: 'ORD', date: '2026-12-10' },
      { from: 'ORDX', to: 'IAH', date: '2026-12-10' },
      { from: 'ORD', to: 'IAH', date: '12/10/2026' },
      { from: 'ORD', to: 'IAH', date: '2026-13-45' },
    ]) {
      expect(parseLegPin(bad), JSON.stringify(bad)).toBeNull();
      expect(legQuery(bad)).toBe('');
    }
  });

  it('matches exactly one archive row of UA564', () => {
    expect(UA564_HISTORY.filter((r) => legMatches(r, THURSDAY_ORD_IAH)).map((r) => `${r.service_date} ${r.origin}-${r.dest}`)).toEqual(['2026-12-10 ORD-IAH']);
  });
});

describe('the wrong-leg bug, reproduced on the real data', () => {
  it('with no leg asked for, the page rule picks Wednesday Houston → Calgary at 9:50 PM Pacific', () => {
    const sightings = new Map([['UA564', UA564_SIGHTING]]);
    const current = pickCurrentLeg(historyLegs([...UA564_HISTORY], NOW_SEC, sightings), NOW_SEC, UA564_SIGHTING);
    expect([current.history.service_date, current.history.origin, current.history.dest]).toEqual(['2026-12-09', 'IAH', 'YYC']);
  });

  it("a leg's aircraft is its own: a sighting of the number on another leg never lends its tail", () => {
    // The ORD board has no tail for Thursday's ORD → IAH yet. The live feed's last UA564 was N76523
    // on Wednesday's IAH → YYC; the overlay already refuses it for this row, so must the page.
    expect(legRegistration(ORD_IAH_DEC10_BOARD_ROW, UA564_HISTORY[0], UA564_SIGHTING)).toBe('');
    // The leg's own rows still name its tail: the board's, else the archive's.
    expect(legRegistration({ ...ORD_IAH_DEC10_BOARD_ROW, aircraft: { registration: 'N14524' } }, UA564_HISTORY[0], UA564_SIGHTING)).toBe('N14524');
    expect(legRegistration(ORD_IAH_DEC10_BOARD_ROW, { ...UA564_HISTORY[0], registration: 'N14524' }, UA564_SIGHTING)).toBe('N14524');
  });
});

describe('the page offers the other legs, and a leg we do not have is said plainly', () => {
  const legs = [
    { from: 'ORD', to: 'IAH', date: '2026-12-09', dep: 1796816700, selected: false },
    { from: 'IAH', to: 'YYC', date: '2026-12-09', dep: 1796830380, selected: true },
    { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100, selected: false },
    { from: 'IAH', to: 'YYC', date: '2026-12-10', dep: 1796916780, selected: false },
  ];

  it('lists every other leg in order, in words, each linking to its own page', () => {
    expect(otherLegsView({ ident: 'UA564', legs })).toEqual([
      { text: "Chicago O'Hare to Houston · Wed, Dec 9", href: '/flight/UA564?from=ORD&to=IAH&date=2026-12-09' },
      { text: "Chicago O'Hare to Houston · Thu, Dec 10", href: '/flight/UA564?from=ORD&to=IAH&date=2026-12-10' },
      { text: 'Houston to Calgary · Thu, Dec 10', href: '/flight/UA564?from=IAH&to=YYC&date=2026-12-10' },
    ]);
  });

  it('a named leg with no record: names it, shows its route, never another leg', () => {
    const view = flightPageView({
      v: 1, ident: 'UA564', status: 'not-found', leg: null,
      lastSeen: { date: '2026-12-09', origin: 'IAH', dest: 'YYC' },
      legs: legs.map((l) => ({ ...l, selected: false })),
      asked: { from: 'ORD', to: 'IAH', date: '2026-11-01' },
    }, NOW_SEC);
    expect(view.status).toBe('not-found');
    expect(view.verdict.text).toBe("We have no record of UA564 from Chicago O'Hare to Houston on Sun, Nov 1. Its other flights are below.");
    expect(view.routeLine).toBe('ORD → IAH');
    expect(view.trip).toBeNull();
    expect(view.otherLegs).toHaveLength(4);
  });

  it("a live aircraft is the leg only on the leg's route while it could be flying", () => {
    const thursday = { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 };
    // At 9:50 PM Pacific Wednesday, Thursday's 5:45 AM ORD → IAH cannot be in the air.
    expect(liveFlightIsLeg({ origin: 'ORD', dest: 'IAH' }, thursday, NOW_SEC)).toBe(false);
    expect(liveFlightIsLeg({ origin: 'IAH', dest: 'YYC' }, thursday, 1796903100 + 3600)).toBe(false);
    expect(liveFlightIsLeg({ origin: 'ORD', dest: 'IAH' }, thursday, 1796903100 + 3600)).toBe(true);
    expect(liveFlightIsLeg({}, thursday, 1796903100 + 3600)).toBe(false);
  });
});

// A red-eye from a non-hub airport into a hub: 10:30 PM Wednesday in San Diego, 6:50 AM Thursday in
// Newark. The archive files it under Newark's ARRIVAL day (Thursday); a traveller's ticket says
// Wednesday. Synthetic row, real airports and zones.
const SAN_EWR_DEP = 1796884200; // 2026-12-10T06:30Z = Wed Dec 9, 10:30 PM PST
const SAN_EWR_ROW = {
  identification: { number: { default: 'UA1234' } },
  status: { text: 'expected', generic: { status: { text: 'scheduled' } } },
  time: { scheduled: { departure: SAN_EWR_DEP, arrival: SAN_EWR_DEP + 19200 }, real: {}, estimated: {} },
  airport: { origin: { code: { iata: 'SAN' } }, destination: { code: { iata: 'EWR' } } },
  aircraft: {},
};

describe('one rule for which day a leg is: its scheduled departure date at the origin', () => {
  it('a board row', () => {
    expect(boardRowLeg(SAN_EWR_ROW, { hub: 'EWR', dir: 'arrivals' })).toEqual({ from: 'SAN', to: 'EWR', date: '2026-12-09', dep: SAN_EWR_DEP });
  });

  it('an archive row filed under the arrival day is the leg of its departure day', () => {
    const archived = { flight_no: 'UA1234', service_date: '2026-12-10', origin: 'SAN', dest: 'EWR', sched_dep: SAN_EWR_DEP / 60 };
    expect(legMatches(archived, { from: 'SAN', to: 'EWR', date: '2026-12-09' })).toBe(true);
    expect(legMatches(archived, { from: 'SAN', to: 'EWR', date: '2026-12-10' })).toBe(false);
  });

  it('the page words it by the same day', () => {
    expect(otherLegsView({ ident: 'UA1234', legs: [{ from: 'SAN', to: 'EWR', date: '2026-12-09', dep: SAN_EWR_DEP, selected: false }] })[0].text).toBe('San Diego to Newark · Wed, Dec 9');
    const row = { ...SAN_EWR_ROW, time: { ...SAN_EWR_ROW.time } };
    expect(flightPageView({ v: 1, ident: 'UA1234', status: 'ok', leg: { row, source: 'board', dir: 'arrivals', hub: 'EWR', serviceDate: '2026-12-10' }, legs: [] }, SAN_EWR_DEP - 3600).routeLine).toMatch(/· Wed, Dec 9$/);
  });

  it('a date that is not on the calendar is no leg', () => {
    expect(parseLegPin({ from: 'ORD', to: 'IAH', date: '2026-02-31' })).toBeNull();
    expect(parseLegPin({ from: 'ORD', to: 'IAH', date: '2026-02-28' })).toEqual({ from: 'ORD', to: 'IAH', date: '2026-02-28' });
  });
});

describe('a live aircraft is the leg from an hour before its departure to twenty hours after', () => {
  const leg = { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 };
  const live = { origin: 'ORD', dest: 'IAH' };
  it('both edges', () => {
    expect(liveFlightIsLeg(live, leg, leg.dep - 3600)).toBe(true);
    expect(liveFlightIsLeg(live, leg, leg.dep - 3601)).toBe(false);
    expect(liveFlightIsLeg(live, leg, leg.dep + 20 * 3600)).toBe(true);
    expect(liveFlightIsLeg(live, leg, leg.dep + 20 * 3600 + 1)).toBe(false);
  });
  it('a leg with no departure time is matched by route alone', () => {
    expect(liveFlightIsLeg(live, { ...leg, dep: 0 }, leg.dep + 5 * 86400)).toBe(true);
    expect(liveFlightIsLeg({ origin: 'IAH', dest: 'YYC' }, { ...leg, dep: 0 }, leg.dep)).toBe(false);
  });
});

describe("a row's link opens that row's flight, or the row has no flight-page link", () => {
  const leg = { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 };
  it('a United number links to its leg; a provider letter-suffix number has no page, so no link', () => {
    expect(flightLegHref('UA564', leg)).toBe('/flight/UA564?from=ORD&to=IAH&date=2026-12-10');
    expect(flightLegHref('UA564', null)).toBe('/flight/UA564');
    expect(flightLegHref('UA526H', leg)).toBeNull();
  });
});

describe('the leg on the share card and in the dashboard address', () => {
  it('the preview card address carries the leg; the canonical page does not', () => {
    const meta = flightPageMeta('UA564', { from: 'ORD', to: 'IAH', date: '2026-12-10' });
    expect(meta.ogImage).toBe('https://theblueboard.co/flight/UA564/card.png?from=ORD&to=IAH&date=2026-12-10');
    expect(meta.canonical).toBe('https://theblueboard.co/flight/UA564');
    expect(flightPageMeta('UA564').ogImage).toBe('https://theblueboard.co/flight/UA564/card.png');
  });

  it('?flight= carries from, to, date and the departure, and reads them back strictly', () => {
    const params = new URLSearchParams('flight=UA564');
    writeLegParams(params, { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 });
    expect(params.toString()).toBe('flight=UA564&from=ORD&to=IAH&date=2026-12-10&dep=1796903100');
    expect(readLegParams(params, 1796903100 - 86400)).toEqual({ from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 });
    // A leg whose day is over is no leg at all: the address is a plain ?flight= again.
    expect(readLegParams(params, 1796903100 + 30 * 86400)).toBeNull();
    writeLegParams(params, null);
    expect(params.toString()).toBe('flight=UA564');
    expect(readLegParams(params, 1796903100)).toBeNull();
  });
});

describe('the day rule never guesses', () => {
  it('a row or archive row with no scheduled departure is no leg (its link is the plain page)', () => {
    const arrivalOnly = { ...SAN_EWR_ROW, time: { scheduled: { departure: null, arrival: SAN_EWR_DEP + 19200 }, real: {}, estimated: {} } };
    expect(boardRowLeg(arrivalOnly, { hub: 'EWR', dir: 'arrivals' })).toBeNull();
    expect(archiveRowLeg({ flight_no: 'UA1234', service_date: '2026-12-10', origin: 'SAN', dest: 'EWR', sched_dep: null, dep_at: SAN_EWR_DEP / 60 })).toBeNull();
  });

  it('Guam and Tokyo days are their own local dates', () => {
    expect(legDay('GUM', Date.parse('2026-12-10T14:30:00Z') / 1000)).toBe('2026-12-11');
    expect(legDay('NRT', Date.parse('2026-12-10T14:55:00Z') / 1000)).toBe('2026-12-10');
    expect(legDay('NRT', Date.parse('2026-12-10T15:05:00Z') / 1000)).toBe('2026-12-11');
    expect(legDay('HNL', Date.parse('2026-12-10T06:30:00Z') / 1000)).toBe('2026-12-09');
  });

  it('the list of legs holds each leg once, by its day', () => {
    const a = { history: { flight_no: 'UA1234', service_date: '2026-12-10', origin: 'SAN', dest: 'EWR', sched_dep: SAN_EWR_DEP / 60 }, schedDep: SAN_EWR_DEP };
    const b = { history: { ...a.history, service_date: '2026-12-09' }, schedDep: SAN_EWR_DEP };
    expect(legChoices([a, b], a)).toEqual([{ from: 'SAN', to: 'EWR', date: '2026-12-09', dep: SAN_EWR_DEP, selected: true }]);
  });
});

describe('one live-aircraft matcher, strict or lenient on purpose', () => {
  const leg = { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 };
  it('lenient is the old route-only rule: an empty end or a late leg still matches', () => {
    for (const [live, now] of [
      [{ origin: '', dest: 'IAH' }, leg.dep],
      [{ origin: 'ORD', dest: '' }, leg.dep],
      [{ origin: 'ORD', dest: 'IAH' }, leg.dep + 21 * 3600],
    ]) {
      expect(liveFlightIsLeg(live, leg, now, { lenient: true })).toBe(true);
      expect(liveFlightIsLeg(live, leg, now)).toBe(false);
      expect(liveFlightMatchesLeg(live, 'ORD', 'IAH')).toBe(true);
    }
    expect(liveFlightIsLeg({ origin: 'IAH', dest: 'YYC' }, leg, leg.dep, { lenient: true })).toBe(false);
    expect(liveFlightMatchesLeg({ origin: 'IAH', dest: 'YYC' }, 'ORD', 'IAH')).toBe(false);
    expect(liveFlightMatchesLeg(null, 'ORD', 'IAH')).toBe(false);
  });
});

describe('the dashboard address and the panel keep to the leg', () => {
  it('closing the panel removes the leg from the address', () => {
    const q = new URLSearchParams('flight=UA1&from=ORD&to=IAH&date=2026-12-10&dep=1796903100');
    writeLegParams(q, null);
    expect(q.toString()).toBe('flight=UA1');
  });

  it('a times answer is shown only when it is the leg asked for (a stale departure falls back to the day)', () => {
    const times = { origin: { iata: 'ORD' }, destination: { iata: 'IAH' }, departure: { gate: { scheduled: '2026-12-10T11:45:00.000Z' } } };
    expect(timesAreLeg(times, { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 0 })).toBe(true);
    expect(timesAreLeg(times, { from: 'ORD', to: 'IAH', date: '2026-12-01', dep: 0 })).toBe(false);
    expect(timesAreLeg(times, { from: 'IAH', to: 'YYC', date: '2026-12-10', dep: 0 })).toBe(false);
    expect(timesAreLeg(times, null)).toBe(true);
    // A diversion changes the destination in flight; the leg is still this leg.
    expect(timesAreLeg({ ...times, destination: { iata: 'AUS' }, diverted: true }, { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 })).toBe(true);
  });

  it("names the leg's day only when it is not today at the origin, in the flight page's words", () => {
    const now = Date.parse('2026-12-10T16:00:00Z') / 1000; // Thu 10 AM in Chicago
    expect(legDayLabel({ from: 'ORD', date: '2026-12-09' }, now)).toBe('Wed, Dec 9');
    expect(legDayLabel({ from: 'ORD', date: '2026-12-10' }, now)).toBe('');
    expect(legDayLabel(null, now)).toBe('');
  });
});

describe('a leg is held to its day only while it is yesterday\'s, today\'s or tomorrow\'s', () => {
  it('by the date at its origin', () => {
    const now = Date.parse('2026-12-10T16:00:00Z') / 1000; // Thu 10 AM in Chicago
    expect(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'].map((date) => legIsCurrent({ from: 'ORD', date }, now))).toEqual([false, true, true, true, false]);
    expect(legIsCurrent(null, now)).toBe(false);
  });
});
