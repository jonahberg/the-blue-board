import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fleetOrder, fleetTypes } from '../src/data/fleet/index.js';
import { airframes, airframeSvg } from '../src/lib/airframe.js';
import { checkedOn, seatPlans } from '../src/data/seat-atlas/index.js';
import {
  compareSeat, expandPlan, flags, neighbor, planIndex, position, preferences,
  seatCount, seatNotes, suggestions,
} from '../src/lib/seat-atlas.js';

const fleet = JSON.parse(readFileSync(new URL('../public/data/fleet.json', import.meta.url), 'utf8'));
const byTail = new Map(fleet.map(a => [a.r, a]));
const layouts = Object.entries(seatPlans).flatMap(([slug, plans]) =>
  plans.map(plan => ({ slug, name: plan.name, plan })));

function mapFor(slug, tail) {
  const plans = seatPlans[slug];
  const aircraft = byTail.get(tail);
  expect(aircraft?.t, tail).toBe(fleetTypes[slug].typeCode);
  const index = planIndex(plans, aircraft);
  expect(index, tail).toBeGreaterThanOrEqual(0);
  return expandPlan(plans[index]);
}

describe('Cabin Atlas coverage', () => {
  it('covers every aircraft guide and dates the source review', () => {
    expect(Object.keys(seatPlans).sort()).toEqual([...fleetOrder].sort());
    expect(checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const [slug, plans] of Object.entries(seatPlans)) {
      expect(plans.length, slug).toBeGreaterThan(0);
      expect(new Set(plans.map(p => p.name)).size, slug).toBe(plans.length);
    }
  });

  it.each(layouts)('$slug / $name has sources, unique seat IDs and exact cabin totals', ({ plan, slug }) => {
    for (const url of [plan.source, ...(plan.sources || [])]) {
      expect(new URL(url).protocol).toBe('https:');
    }
    const { rows, seats } = expandPlan(plan);
    expect(seats.size).toBe(seatCount(plan));
    expect([...seats.keys()]).toEqual(rows.flatMap(row => row.ids));
    const counts = {};
    for (const s of seats.values()) counts[s.code] = (counts[s.code] || 0) + 1;
    expect(counts).toEqual(plan.counts);
    for (const registration of plan.tails || []) {
      expect(byTail.get(registration)?.t, registration).toBe(fleetTypes[slug].typeCode);
      expect(seatPlans[slug][planIndex(seatPlans[slug], byTail.get(registration))]).toBe(plan);
    }
  });

  it('rejects malformed geometry, cabin drift and annotations on nonexistent seats', () => {
    const valid = { name: 'Test', rows: ['1 AB/EF F'], counts: { F: 4 } };
    for (const rows of [['1 AB/BA F'], ['3-1 AB/EF F'], ['1 AB/EF X'], ['1 AB/EF F', '1 AB/EF F']]) {
      expect(() => expandPlan({ ...valid, rows })).toThrow();
    }
    expect(() => expandPlan({ ...valid, counts: { F: 3 } })).toThrow(/count/);
    for (const key of flags) expect(() => expandPlan({ ...valid, [key]: '1C' })).toThrow(/1C/);
    expect(() => expandPlan({ ...valid, notes: [['2', 'Missing row']] })).toThrow(/unknown seat/);
  });
});

describe('Model-specific plan views', () => {
  it('uses real dimensions and a uniform coordinate scale for every guide', () => {
    expect(Object.keys(airframes).sort()).toEqual([...fleetOrder].sort());
    for (const [slug, frame] of Object.entries(airframes)) {
      expect(new URL(frame.source).hostname).toMatch(/\.(boeing|airbus)\.com$/);
      const svg=airframeSvg(slug, ()=>'');
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
      const [, , w,h]=svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
      expect(w-2).toBeCloseTo(frame.length);
      expect(h-2).toBeCloseTo(frame.span);
    }
  });
  it('retains the common Dreamliner wing and distinguishes wingtip variants', () => {
    const models=[8,9,10].map(n=>airframes['787-'+n+'-dreamliner']);
    expect(models.map(m=>m.length)).toEqual([56.72,62.81,68.3]);
    expect(models.every(m=>m.span===60.12)).toBe(true);
    expect(models.map(m=>m.station)).toEqual([17.76,20.8,23.85]);
    expect(airframes['777-200er'].tip).toBe('square');
    expect(airframes['777-300er'].tip).toBe('rake');
    expect(airframes['757-300'].span).toBe(41.1);
    expect(airframes['767-300er'].span).toBe(50.9);
    expect(airframes.a320.tip).toBe('fence');
    expect(airframes.a321neo.tip).toBe('sharklet');
    expect(airframes['737-max-8'].tip).toBe('split');
  });
});

describe('Registration matching', () => {
  it('checks every registry record and leaves incomplete configurations unmapped', () => {
    const slugs = new Map(fleetOrder.map(slug => [fleetTypes[slug].typeCode, slug]));
    const uncovered = new Set();
    for (const aircraft of fleet) {
      const slug = slugs.get(aircraft.t);
      const plans = seatPlans[slug];
      const i = planIndex(plans, aircraft);
      if (!aircraft.tot) {
        expect(i, aircraft.r).toBe(-1);
      } else if (i < 0) {
        uncovered.add(slug + ' ' + aircraft.c);
      } else {
        const { F = 0, J = 0, S = 0, W = 0, E, Y } = plans[i].counts;
        const s = aircraft.seats;
        expect([s.F ?? 0, s.J ?? 0, s.PE ?? s.PP ?? 0, s['E+'], s.Y], aircraft.r)
          .toEqual([F, J + S, W, E, Y]);
        expect(seatCount(plans[i]), aircraft.r).toBe(aircraft.tot);
      }
    }
    // A new unresolved signature requires a source review, never a nearest-size guess.
    expect([...uncovered].sort()).toEqual([]);
  });

  it('requires a unique match even if the total or aircraft designation looks plausible', () => {
    const plans = seatPlans['787-9-dreamliner'];
    const a = byTail.get('N61101');
    const index = planIndex(plans, a);
    expect(plans[index].counts.S).toBe(8);
    for (const edit of [
      { r: '' }, { tot: undefined }, { seats: {} }, { tot: 257 },
      { seats: { ...a.seats, PE: undefined } }, { seats: { ...a.seats, PP: 22 } },
      { seats: { ...a.seats, 'E+': 38, Y: 85 } },
    ]) expect(planIndex(plans, { ...a, ...edit })).toBe(-1);
    expect(planIndex([...plans, plans[index]], a)).toBe(-1);
    expect(planIndex(seatPlans['777-200'], { ...byTail.get('N210UA'), r: 'N000XX' })).toBe(-1);
  });
});

describe('Seat geometry and cautions', () => {
  it('distinguishes same-capacity 737s and the two Airbus A321 layouts', () => {
    expect(mapFor('737-800', 'N11206').plan.counts).toMatchObject({ F: 16, E: 54, Y: 96 });
    expect(mapFor('737-800', 'N37293').plan.counts).toMatchObject({ F: 16, E: 42, Y: 108 });
    const guam = mapFor('737-max-8', 'N17303');
    expect(guam.plan.counts.F).toBe(14);
    expect(guam.seats.get('4E').row.ids).toEqual(['4E', '4F']);
    const domestic = mapFor('a321neo', 'N14502');
    expect(domestic.seats.size).toBe(200);
    expect(domestic.seats.get('23C').code).toBe('Y');
    expect(domestic.seats.get('23D').code).toBe('E');
    const xlr = mapFor('a321neo', 'N64321');
    expect(xlr.plan.counts).toMatchObject({ J: 20, W: 12, E: 34, Y: 84 });
    expect(xlr.seats.get('32A').row.ids).toEqual(['32A', '32C', '32D', '32F']);
    expect(xlr.seats.get('42A').noWindow).toBe(true);
  });

  it('preserves abbreviated rows and mixed Economy Plus blocks on 757s', () => {
    const short = mapFor('757-200', 'N12109');
    expect(short.seats.get('21C').row.ids).toEqual(['21B', '21C', '21D', '21E']);
    expect(short.seats.get('21B').windowSide).toBe(false);
    const long = mapFor('757-300', 'N56859');
    expect(long.seats.get('7E').row.ids).toEqual(['7D', '7E']);
    expect(long.seats.get('35A').code).toBe('Y');
    expect(long.seats.get('35B').code).toBe('E');
    expect(neighbor(long, long.seats.get('35A'))).toBeUndefined();
  });

  it('distinguishes 364-seat 777s and their mixed-product blocks', () => {
    const g = mapFor('777-200', 'N210UA').seats;
    const m = mapFor('777-200', 'N769UA').seats;
    expect(g.has('39C')).toBe(false);
    expect(m.get('39C')).toMatchObject({ exit: true, code: 'E', aisle: true });
    expect(g.get('41B').code).toBe('Y');
    expect(g.get('41C').code).toBe('E');
    expect(g.get('41J').code).toBe('E');
    expect(m.get('41C').code).toBe('Y');
    expect(g.get('1A').rear).toBe(true);
    expect(g.get('1D').rear).toBe(false);
    expect(mapFor('777-200er', 'N219UA').seats.get('1D').rear).toBe(true);
    expect(mapFor('777-200er', 'N204UA').seats.has('15D')).toBe(false);
  });

  it('keeps the single center seat and the crew-rest seats on the 767', () => {
    const q = mapFor('767-300er', 'N641UA');
    expect(q.seats.size).toBe(203);
    expect([...q.seats.values()].filter(s => s.crew).map(s => s.id)).toEqual(['49A', '49B', '50A', '50B']);
    expect(q.seats.get('1F')).toMatchObject({ aisle: true, center: true, block: 'F' });
    expect(q.seats.has('1D')).toBe(false);
    expect(q.seats.get('2D').block).toBe('D');
    expect(neighbor(q, q.seats.get('2D'))).toBeUndefined();
    expect(mapFor('767-300er', 'N652UA').seats.has('20D')).toBe(false);
    expect(mapFor('767-400er', 'N59053').seats.get('12D').row.ids).toEqual(['12D']);
  });

  it('distinguishes window-adjacent seats, offset windows, aisles, middle seats and no window', () => {
    const { seats, plan } = mapFor('777-300er', 'N2135U');
    expect(position(seats.get('1A'))).toMatch(/Window.*aisle/i);
    expect(position(seats.get('30A'))).toBe('No window');
    expect(position(seats.get('31B'))).toBe('Middle');
    expect(position(seats.get('31C'))).toBe('Aisle');
    expect(position(seats.get('31D'))).toMatch(/Center.*Aisle/);
    expect(seatNotes(seats.get('45L'), plan).join(' ')).toMatch(/offset/i);
    expect(seatNotes(seats.get('43E'), plan).join(' ')).toMatch(/recline/i);
    expect(seats.get('56A').block).toBe('AC');
  });

  it('surfaces every seat warning, whether tagged by whole row or seat number', () => {
    const examples = [
      ['777-300er', 'N2135U', '30A', 'noWindow', /no window/i],
      ['777-300er', 'N2135U', '45L', 'offset', /offset/i],
      ['777-300er', 'N2135U', '43E', 'limited', /recline/i],
      ['777-300er', 'N2135U', '45K', 'exit', /exit/i],
      ['767-300er', 'N641UA', '49A', 'crew', /crew/i],
      ['777-200er', 'N219UA', '3E', 'rear', /rear/i],
    ];
    expect(examples.map(e => e[3]).sort()).toEqual([...flags].sort());
    for (const [slug, tail, id, flag, copy] of examples) {
      const map = mapFor(slug, tail);
      const seat = map.seats.get(id);
      expect(seat[flag], id).toBe(true);
      expect(seatNotes(seat, map.plan).join(' '), id).toMatch(copy);
    }
  });
});

describe('Seat Finder', () => {
  it('includes each supported preference', () => {
    expect([...preferences].sort()).toEqual(['Aisle', 'Legroom', 'Together', 'Window']);
  });
  it.each(layouts)('$slug / $name recommends valid seats for every preference', ({ plan }) => {
    const map = expandPlan(plan);
    for (const goal of preferences) {
      const results = suggestions(map, goal);
      expect(results.length, goal).toBeGreaterThan(0);
      const cabins = new Set();
      for (const { seat, pair } of results) {
        cabins.add(seat.code === 'S' ? 'J' : seat.code);
        for (const s of pair ? [seat, pair] : [seat]) {
          expect(map.seats.get(s.id)).toBe(s);
          expect(s.crew || s.rear || s.limited || s.noWindow, s.id).toBe(false);
        }
        if (goal === 'Window') expect(seat.windowSide && !seat.offset).toBe(true);
        if (goal === 'Legroom') expect(seat.code).toBe('E');
        if (goal === 'Aisle') expect(seat.aisle).toBe(true);
        if (goal === 'Together') {
          expect(pair).toMatchObject({ n: seat.n, side: seat.side, code: seat.code });
          expect(Math.abs(pair.j - seat.j)).toBe(1);
        }
      }
      expect(cabins.size).toBe(results.length);
    }
  });

  it('keeps companions in the same block, product and orientation', () => {
    const map = expandPlan({ rows: ['1 ABC/DEF EEYYYY'], counts: { E: 2, Y: 4 }, rear: '1D', crew: '1F' });
    expect(neighbor(map, map.seats.get('1A')).id).toBe('1B');
    for (const id of ['1C', '1D', '1E', '1F']) expect(neighbor(map, map.seats.get(id))).toBeUndefined();
  });
});

describe('Swap check', () => {
  it('follows a seat number when the product changes or the seat disappears', () => {
    const elevated = mapFor('787-9-dreamliner', 'N61101');
    const standard = mapFor('787-9-dreamliner', 'N13954');
    const compare = (a, b, id) => compareSeat(a.seats.get(id), b.seats.get(id), a.plan, b.plan);
    expect(compare(elevated, standard, '34L')).toMatch(/Economy Plus → Economy.*34″ → 31″/);
    expect(compare(standard, elevated, '34L')).toMatch(/31″ → 34″/);
    expect(compare(standard, elevated, '30E')).toMatch(/missing/i);
    expect(compare(elevated, standard, '14A')).toMatch(/missing/i);
    expect(compare(elevated, standard, '1A')).toMatch(/Studio → Polaris/);
    expect(compare(standard, elevated, '3D')).toMatch(/sliding door/i);
    expect(compare(standard, standard, '3D')).toMatch(/same cabin/i);
  });
});
