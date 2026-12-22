import { describe, it, expect } from 'vitest';
import { routeLink } from '../src/lib/route-link.js';
import { flightActions, comparisonQuery, travelTools, normalizeQuery, matchLiveFlights, matchScheduleFlights, classifyEmptyState, FR24_LOOKUP_RE, rankLiveFlight, rankLiveFlights } from '../src/lib/global-search.js';

const live = (over = {}) => ({ callsign: 'UAL373', flightIATA: 'UA373', reg: 'N37502', origin: 'ORD', dest: 'DEN', icao24: 'a1b2c3', ...over });
const sched = (over = {}) => ({
  identification: { number: { default: 'UA373' } },
  aircraft: { registration: 'N37502' },
  airport: { origin: { code: { iata: 'ORD' } }, destination: { code: { iata: 'DEN' } } },
  ...over,
});

describe('normalizeQuery', () => {
  it('upper-cases and strips spaces, hyphens and arrows', () => {
    expect(normalizeQuery('ua 373')).toEqual({ q: 'UA 373', qNorm: 'UA373' });
    expect(normalizeQuery('ORD-DEN')).toEqual({ q: 'ORD-DEN', qNorm: 'ORDDEN' });
    expect(normalizeQuery('ORD → DEN')).toEqual({ q: 'ORD → DEN', qNorm: 'ORDDEN' });
  });

  it('treats " to " as a route separator', () => {
    expect(normalizeQuery('ORD to DEN')).toEqual({ q: 'ORD DEN', qNorm: 'ORDDEN' });
    expect(normalizeQuery('ord  TO  den').qNorm).toBe('ORDDEN');
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeQuery('  ua373  ').qNorm).toBe('UA373');
  });

  it('handles empty input (edge case)', () => {
    expect(normalizeQuery('')).toEqual({ q: '', qNorm: '' });
    expect(normalizeQuery('   ')).toEqual({ q: '', qNorm: '' });
  });
});

describe('matchLiveFlights', () => {
  it('matches on callsign, IATA flight number and registration', () => {
    const flights = [live()];
    expect(matchLiveFlights(flights, 'UAL373')).toHaveLength(1);
    expect(matchLiveFlights(flights, 'UA373')).toHaveLength(1);
    expect(matchLiveFlights(flights, 'N37502')).toHaveLength(1);
  });

  it('matches a route in either direction', () => {
    const flights = [live()];
    expect(matchLiveFlights(flights, 'ORDDEN')).toHaveLength(1);
    expect(matchLiveFlights(flights, 'DENORD')).toHaveLength(1);
  });

  it('builds the result label and carries icao24 for focus-flight', () => {
    expect(matchLiveFlights([live()], 'UA373')).toEqual([
      { type: 'live', label: 'UA373 ORD→DEN N37502', icao24: 'a1b2c3' },
    ]);
  });

  it('renders ? for a missing origin or destination (edge case)', () => {
    expect(matchLiveFlights([live({ origin: '', dest: '' })], 'UA373')[0].label).toBe('UA373 ?→? N37502');
    expect(matchLiveFlights([live({ origin: '', dest: '', reg: '' })], 'UA373')[0].label).toBe('UA373 ?→? ');
  });

  it('ignores case and internal punctuation in the flight\'s own fields (edge case)', () => {
    expect(matchLiveFlights([live({ reg: 'n375-02', callsign: '', flightIATA: '' })], 'N37502')).toHaveLength(1);
  });

  it('returns nothing for a query that matches no field', () => {
    expect(matchLiveFlights([live()], 'ZZZZ')).toEqual([]);
    expect(matchLiveFlights([], 'UA373')).toEqual([]);
  });
});

describe('matchScheduleFlights', () => {
  it('matches on ident, registration, origin and destination', () => {
    const rows = [sched()];
    expect(matchScheduleFlights(rows, 'UA373')).toHaveLength(1);
    expect(matchScheduleFlights(rows, 'N37502')).toHaveLength(1);
    expect(matchScheduleFlights(rows, 'ORD')).toHaveLength(1);
    expect(matchScheduleFlights(rows, 'DEN')).toHaveLength(1);
  });

  it('labels schedule rows with the calendar glyph and keeps the row for navigation', () => {
    const rows = [sched()];
    const out = matchScheduleFlights(rows, 'UA373');
    expect(out[0].type).toBe('sched');
    expect(out[0].label).toBe('📅 UA373 ORD→DEN N37502');
    expect(out[0].flight).toBe(rows[0]);
  });

  it('does NOT match a schedule row on a reversed route, unlike the live search (edge case)', () => {
    expect(matchScheduleFlights([sched()], 'ORDDEN')).toEqual([]);
  });

  it('renders ? placeholders for rows missing identifiers (edge case)', () => {
    const bare = { aircraft: {}, airport: {}, identification: {} };
    expect(matchScheduleFlights([bare], '')).toEqual([
      { type: 'sched', label: '📅 ? ?→? ', flight: bare },
    ]);
  });

  it('handles an empty row list', () => {
    expect(matchScheduleFlights([], 'UA373')).toEqual([]);
    expect(matchScheduleFlights(null, 'UA373')).toEqual([]);
  });
});

describe('FR24_LOOKUP_RE', () => {
  it('accepts UA/UAL flight numbers and bare numbers', () => {
    expect(FR24_LOOKUP_RE.test('UA373')).toBe(true);
    expect(FR24_LOOKUP_RE.test('UAL373')).toBe(true);
    expect(FR24_LOOKUP_RE.test('373')).toBe(true);
    expect(FR24_LOOKUP_RE.test('ua1')).toBe(true);
  });

  it('rejects tails, routes and over-long numbers', () => {
    expect(FR24_LOOKUP_RE.test('N37502')).toBe(false);
    expect(FR24_LOOKUP_RE.test('ORDDEN')).toBe(false);
    expect(FR24_LOOKUP_RE.test('12345')).toBe(false);
  });

  it('is not sticky, so repeated tests do not alternate (edge case)', () => {
    expect(FR24_LOOKUP_RE.test('UA373')).toBe(true);
    expect(FR24_LOOKUP_RE.test('UA373')).toBe(true);
  });
});

describe('classifyEmptyState', () => {
  it('points a flight-number query at the Schedule tab', () => {
    const out = classifyEmptyState('UA373');
    expect(out.kind).toBe('flight');
    expect(out.display).toBe('UA373');
  });

  it('prefixes a bare number with UA', () => {
    expect(classifyEmptyState('373')).toEqual({ kind: 'flight', display: 'UA373' });
  });

  it('recognises a tail number', () => {
    expect(classifyEmptyState('N37502')).toEqual({ kind: 'tail', display: 'N37502' });
    expect(classifyEmptyState('N123AB')).toEqual({ kind: 'tail', display: 'N123AB' });
  });

  it('falls back to a generic message for anything else', () => {
    expect(classifyEmptyState('ORDDEN')).toEqual({ kind: 'generic', display: 'ORDDEN' });
    expect(classifyEmptyState('BOEING')).toEqual({ kind: 'generic', display: 'BOEING' });
  });

  it('keeps an already-prefixed UAL query intact (edge case)', () => {
    expect(classifyEmptyState('UAL373')).toEqual({ kind: 'flight', display: 'UAL373' });
  });

  it('handles an empty query (edge case)', () => {
    expect(classifyEmptyState('')).toEqual({ kind: 'generic', display: '' });
  });
});

describe('rankLiveFlights (F2: exact, then prefix, then contains)', () => {
  const fl = (n, over = {}) => live({ callsign: `UAL${n}`, flightIATA: `UA${n}`, reg: `N${10000 + Number(n)}`, fr24id: `id${n}`, ...over });

  it('puts an airborne exact match first even when 25 longer idents precede it in feed order', () => {
    const feed = [];
    for (let i = 200; i < 225; i++) feed.push(fl(i));
    feed.push(fl(2));
    const ranked = rankLiveFlights(feed, 'UA2');
    expect(ranked).toHaveLength(26);
    expect(ranked[0].flightIATA).toBe('UA2');
    // The palette slices AFTER ranking, so the exact match survives the 20-row cap.
    expect(ranked.slice(0, 20).map((f) => f.flightIATA)).toContain('UA2');
  });

  it('ranks UA587 above UA5877 and breaks prefix ties by shorter flight number', () => {
    const ranked = rankLiveFlights([fl(5877), fl(58), fl(587)], 'UA587');
    expect(ranked.map((f) => f.flightIATA)).toEqual(['UA587', 'UA5877']);
    const prefix = rankLiveFlights([fl(5290), fl(542), fl(58), fl(5)], 'UA5');
    expect(prefix.map((f) => f.flightIATA)).toEqual(['UA5', 'UA58', 'UA542', 'UA5290']);
  });

  it('treats a UAL callsign as the same ident as the UA number', () => {
    const noIata = fl(2, { flightIATA: '' });
    expect(rankLiveFlight(noIata, 'UA2')).toBe(0);
    expect(rankLiveFlight(fl(2), 'UAL2')).toBe(0);
    // A bare number is a UA flight number.
    expect(rankLiveFlight(fl(22), '22')).toBe(0);
  });

  it('ranks an exact registration above a partial one', () => {
    const ranked = rankLiveFlights([
      fl(1, { reg: 'N249901' }),
      fl(2, { reg: 'N24990' }),
    ], 'N24990');
    expect(ranked.map((f) => f.reg)).toEqual(['N24990', 'N249901']);
  });

  it('ranks a route match below ident matches and above a plain substring match', () => {
    const route = fl(9, { origin: 'ORD', dest: 'DEN' });
    expect(rankLiveFlight(route, 'ORDDEN')).toBe(2);
    expect(rankLiveFlight(route, 'DENORD')).toBe(2);
    expect(rankLiveFlight(fl(1234), '23')).toBe(3);
    expect(rankLiveFlight(fl(1234), 'ZZZ')).toBe(-1);
  });

  it('drops non-matches and keeps feed identity (the palette selects the same object)', () => {
    const a = fl(1);
    const ranked = rankLiveFlights([fl(999), a], 'UA1');
    expect(ranked).toEqual([a]);
    expect(ranked[0]).toBe(a);
  });
});

it('preserves the route order, requires a tracked hub and only accepts distinct airport codes', () => {
  expect(routeLink(' lga ', 'ord')).toEqual({ from: 'LGA', to: 'ORD', href: '/routes?from=LGA&to=ORD' });
  expect(comparisonQuery(normalizeQuery('ORD → LGA').qNorm)?.href).toBe('/routes?from=ORD&to=LGA');
  for (const query of ['SANEWRX', 'ORDORD', 'LGABOS', 'UA1234']) expect(comparisonQuery(query)).toBeNull();
  expect(routeLink('ORD', 'LGA&extra')).toBeNull();
});

describe('travel tool names', () => {
  const choices = (text) => travelTools(text).flatMap((group) => group.items);

  it('recognizes all its displayed names and common ways to plan or track a flight', () => {
    for (const { id, title } of choices('')) expect(choices(title)[0].id).toBe(id);
    expect(choices('Compare departures')[0].href).toBe('/routes');
    expect(choices('COMPARE TWO LAYOVERS')[0].href).toBe('/routes/compare');
    expect(choices('Plan a layover')[0].href).toBe('/connections');
    expect(choices('Will I make my connection?')[0].id).toBe('connect');
    expect(choices('Flight status')[0].href).toBe('/flight');
    expect(choices('ground stop')[0].id).toBe('weather');
    expect(choices('Wi-Fi')[0].id).toBe('starlink');
  });

  it('leaves three-letter prefixes and flight identifiers for the board and the live feed', () => {
    for (const ident of ['ORD', 'LGA', 'SEA', 'ONT', 'UA 708', 'N14534', 'LGA to ORD']) {
      expect(choices(ident)).toEqual([]);
    }
    expect(normalizeQuery('LGA / ORD').qNorm).toBe('LGAORD');
  });
});

it('only uses the route of a single exact live flight for alternatives', () => {
  const live = { flightIATA: 'UA99', origin: 'ORD', dest: 'SFO' };
  expect(flightActions('UAL99', [live]).alternatives.href).toBe('/routes?from=ORD&to=SFO');
  expect(flightActions('99', [live, { ...live, dest: 'IAH' }]).alternatives).toBeNull();
  expect(flightActions('UA99', [{ ...live, origin: 'BOS', dest: 'LGA' }]).alternatives).toBeNull();
  expect(flightActions('UA9', [live]).leg).toBeNull();
  expect(flightActions('UA0', [])).toBeNull();
});
