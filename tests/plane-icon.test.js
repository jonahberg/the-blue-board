import { MAINLINE_ICAO_TYPES } from '../src/lib/fleet-utils.js';
import { describe, it, expect } from 'vitest';
import {
  PLANE_COLORS,
  PLANE_LEGEND,
  planeIconSpec,
  visibleLegendRows,
} from '../src/lib/plane-icon.js';

describe('planeIconSpec — fill priority', () => {
  it('paints a watched flight green, beating every other treatment', () => {
    expect(planeIconSpec(90, { watched: true }).fill).toBe('#22c55e');
    expect(planeIconSpec(90, { watched: true, starlink: true, longhaul: true, phase: 'Ground' }).fill).toBe('#22c55e');
  });

  it('paints a Starlink aircraft violet, beating long-haul and phase', () => {
    expect(planeIconSpec(90, { starlink: true }).fill).toBe('#A78BFA');
    expect(planeIconSpec(90, { starlink: true, longhaul: true, phase: 'Ground' }).fill).toBe('#A78BFA');
  });

  it('paints a long-haul flight amber, beating phase', () => {
    expect(planeIconSpec(90, { longhaul: true }).fill).toBe('#fbbf24');
    expect(planeIconSpec(90, { longhaul: true, phase: 'Ground' }).fill).toBe('#fbbf24');
  });

  it('falls back to phase colour: slate on the ground, blue in the air', () => {
    expect(planeIconSpec(90, { phase: 'Ground' }).fill).toBe('#64748B');
    expect(planeIconSpec(90, { phase: 'Cruise' }).fill).toBe('#6BAAED');
    expect(planeIconSpec(90, { phase: 'Approach' }).fill).toBe('#6BAAED');
  });

  it('paints an airborne United Express flight foreground white, distinct from every other fill', () => {
    expect(planeIconSpec(90, { express: true, phase: 'Cruise' }).fill).toBe('#FAFAFA');
    expect(planeIconSpec(90, { express: true }).fill).toBe('#FAFAFA');
    const others = [PLANE_COLORS.watched, PLANE_COLORS.starlink, PLANE_COLORS.longhaul, PLANE_COLORS.ground, PLANE_COLORS.airborne];
    expect(others).not.toContain(PLANE_COLORS.express);
  });

  it('ranks Express below watched, Starlink and long-haul', () => {
    expect(planeIconSpec(90, { express: true, watched: true }).fill).toBe(PLANE_COLORS.watched);
    expect(planeIconSpec(90, { express: true, starlink: true }).fill).toBe(PLANE_COLORS.starlink);
    expect(planeIconSpec(90, { express: true, longhaul: true }).fill).toBe(PLANE_COLORS.longhaul);
  });

  it('draws an Express flight on the ground as ground, not as Express', () => {
    expect(planeIconSpec(90, { express: true, phase: 'Ground' }).fill).toBe('#64748B');
    expect(planeIconSpec(90, { express: true, phase: 'Ground' }).size).toBe(11);
  });

  it('treats an unknown or missing phase as airborne (edge case)', () => {
    expect(planeIconSpec(90, {}).fill).toBe('#6BAAED');
    expect(planeIconSpec(90, { phase: undefined }).fill).toBe('#6BAAED');
  });
});

describe('fleet silhouettes', () => {
  it.each([
    ['rearJet', 11, 'CRJ2 CRJ7 CRJ9 E145 E45X E135'],
    ['eJet', 11, 'E170 E175 E70 E75 E75L E75S'],
    ['b737', 14, 'B737 B738 B739 B38M B39M'],
    ['a320', 14, 'A319 A320 A321 A21N'],
    ['b757', 14, 'B752 B753'],
    ['b767', 17, 'B763 B764'],
    ['b777', 17, 'B772 B77E B77L B77W B778 B779'],
    ['b787', 17, 'B788 B789 B78X'],
  ])('draws %s with its own planform at %i px', (family, size, codes) => {
    for (const acType of codes.split(' ')) {
      expect(planeIconSpec(0, { acType }), acType).toMatchObject({ family, size });
    }
  });

  it('recognises every mainline type even if an operator hint is missing or wrong', () => {
    for (const acType of MAINLINE_ICAO_TYPES) {
      const spec = planeIconSpec(0, { acType, express: true });
      expect(spec.size, acType).toBeGreaterThan(11);
      expect(spec.fill).toBe(PLANE_COLORS.express);
    }
    expect(planeIconSpec(0, { acType: ' b77w ' }).family).toBe('b777');
  });

  it('uses a fixed fallback per operator for missing and unfamiliar feed values', () => {
    for (const acType of [null, undefined, '', '---', 'FA50', 123, '<svg>', '__proto__']) {
      expect(planeIconSpec(0, { acType })).toEqual(planeIconSpec(0));
      expect(planeIconSpec(0, { acType, express: true })).toEqual(planeIconSpec(0, { express: true }));
    }
  });

  it('keeps the airframe through highlights and never shrinks a widebody', () => {
    const narrow = { acType: 'A21N' };
    expect(planeIconSpec(0, { ...narrow, watched: true, longhaul: true })).toMatchObject({ size: 18, family: 'a320' });
    expect(planeIconSpec(0, { ...narrow, longhaul: true }).size).toBe(16);
    expect(planeIconSpec(0, { ...narrow, starlink: true }).size).toBe(14);
    expect(planeIconSpec(0, { acType: 'B789', longhaul: true }).size).toBe(17);
    expect(planeIconSpec(0, { acType: 'CRJ7', express: true, watched: true }).size).toBe(18);
    const express = { acType: 'E75L', express: true, starlink: true };
    expect(planeIconSpec(0, express)).toMatchObject({ size: 11, fill: PLANE_COLORS.starlink });
    expect(planeIconSpec(0, { ...express, phase: 'Ground' }).size).toBe(11);
  });

  it('renders distinct, north-up, mirrored silhouettes with no glow or heading in the image', () => {
    const sources = new Set();
    for (const acType of ['CRJ7', 'E75L', 'B738', 'A320', 'B752', 'B763', 'B77W', 'B789']) {
      const { src, fill } = planeIconSpec(135, { acType });
      expect(src).toMatch(/^data:image\/svg\+xml,/);
      const svg = decodeURIComponent(src);
      expect(svg).toContain('viewBox="-50 0 100 100"');
      expect(svg).toContain('scale(-1 1)');
      expect(svg).toContain(fill);
      expect(svg).not.toMatch(/filter|rotate|shadow/);
      sources.add(src);
    }
    expect(sources.size).toBe(8);
  });
});

describe('planeIconSpec — heading and appearance cache', () => {
  it('snaps headings to 5 degrees and treats missing headings as north', () => {
    expect(planeIconSpec(87).hdgRounded).toBe(85);
    expect(planeIconSpec(88).hdgRounded).toBe(90);
    expect(planeIconSpec(92.4).hdgRounded).toBe(90);
    for (const hdg of [undefined, null, 0]) expect(planeIconSpec(hdg).hdgRounded).toBe(0);
  });

  it('shares appearances across phases and isolates every visible difference', () => {
    const base = planeIconSpec(87, { acType: 'B738', phase: 'Cruise' });
    expect(planeIconSpec(86, { acType: 'B39M', phase: 'Climb' }).key).toBe(base.key);
    expect(planeIconSpec(90).key).not.toBe(base.key);
    expect(planeIconSpec(90).src).toBe(base.src);
    expect(planeIconSpec(87, { acType: 'A320' }).key).not.toBe(base.key);
    expect(planeIconSpec(87, { express: true }).key).not.toBe(base.key);
    expect(planeIconSpec(87, { starlink: true }).key).not.toBe(base.key);
    const violet = planeIconSpec(87, { starlink: true, longhaul: true });
    expect(violet.key).not.toBe(planeIconSpec(87, { starlink: true }).key);
    expect(violet.src).toBe(planeIconSpec(87, { starlink: true }).src);
  });
});

describe('PLANE_LEGEND — the map key cannot drift from the markers', () => {
  it('lists every marker state once, in precedence order', () => {
    expect(PLANE_LEGEND.map((row) => row.id)).toEqual([
      'watched',
      'starlink',
      'longhaul',
      'express',
      'airborne',
      'ground',
    ]);
  });

  it('gives each row exactly the fill and size planeIconSpec draws for its flags', () => {
    for (const row of PLANE_LEGEND) {
      const spec = planeIconSpec(0, row.flags);
      expect(row.fill, row.id).toBe(spec.fill);
      expect(row.size, row.id).toBe(spec.size);
      expect(row.src, row.id).toBe(spec.src);
    }
  });

  it('covers every exported marker colour, each with its own row', () => {
    const fills = PLANE_LEGEND.map((row) => row.fill);
    expect(new Set(fills).size).toBe(fills.length);
    expect([...fills].sort()).toEqual(Object.values(PLANE_COLORS).sort());
  });

  it('labels every row in words (colour is never the only signal)', () => {
    for (const row of PLANE_LEGEND) expect(row.label.trim().length).toBeGreaterThan(3);
    expect(PLANE_LEGEND.find((row) => row.id === 'longhaul').label).toMatch(/2,500 nm/);
  });
});

describe('visibleLegendRows', () => {
  it('hides long-haul and Starlink while the map cannot draw them', () => {
    expect(visibleLegendRows().map((row) => row.id)).toEqual(['watched', 'express', 'airborne', 'ground']);
    expect(visibleLegendRows({}).map((row) => row.id)).toEqual(['watched', 'express', 'airborne', 'ground']);
  });

  it('adds long-haul and Starlink only while their highlights are on (v1.16.0: off by default)', () => {
    expect(visibleLegendRows({ longhaulLayer: true }).map((row) => row.id)).toContain('longhaul');
    expect(visibleLegendRows({ starlinkLayer: true }).map((row) => row.id)).toContain('starlink');
    expect(visibleLegendRows({ longhaulLayer: true, starlinkLayer: true })).toHaveLength(PLANE_LEGEND.length);
    // The old roster flag no longer turns violet on: a roster alone is not a highlight.
    expect(visibleLegendRows({ starlinkRoster: true }).map((row) => row.id)).not.toContain('starlink');
  });
});
