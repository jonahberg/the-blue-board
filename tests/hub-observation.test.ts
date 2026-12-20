import { expect, it } from 'vitest';

import { mapConditions } from '../src/app/views/live/hub-observation';
import { CAT_COLORS } from '../src/lib/metar-explain.js';
import { UNKNOWN_CAT_COLOR, WX_HUBS } from '../src/lib/weather-cards.js';

const now = Date.parse('2026-01-01T00:10:00Z');
const current = { icaoId: 'KORD', temp: 6, fltCat: 'VFR', obsTime: now / 1000 - 60 };
const unknown = { category: '—', color: UNKNOWN_CAT_COLOR };

it('limits map markers to the nine hubs, observed categories and palette colours', () => {
  const conditions = mapConditions({
    ORD: current,
    DEN: { icaoId: 'KDEN', fltCat: 'VFR', rawOb: 'KDEN 312355Z 2SM OVC008 TEMPO 1/4SM RMK AO2' },
    IAH: { ...current, icaoId: 'KIAH', fltCat: 'MVFR' },
    LAX: { ...current, icaoId: 'KLAX', fltCat: 'LIFR' },
    SFO: { ...current, icaoId: 'KSFO', fltCat: '<unexpected>' },
    BOS: { ...current, icaoId: 'KBOS' },
  }, now);
  expect(Object.keys(conditions)).toEqual(WX_HUBS);
  expect(conditions.ORD).toEqual({ category: 'VFR', color: CAT_COLORS.VFR });
  expect(conditions.DEN).toEqual({ category: 'IFR', color: CAT_COLORS.IFR });
  expect(conditions.IAH).toEqual({ category: 'MVFR', color: CAT_COLORS.MVFR });
  expect(conditions.LAX).toEqual({ category: 'LIFR', color: CAT_COLORS.LIFR });
  expect(conditions.SFO).toEqual(unknown);
});

it('keeps a neutral map for absent, cached, old, undated and future reports', () => {
  expect(Object.values(mapConditions(undefined, now))).toEqual(WX_HUBS.map(() => unknown));
  const conditions = mapConditions({
    ORD: { ...current, stale: true },
    DEN: { ...current, icaoId: 'KDEN', obsTime: now / 1000 - 10801 },
    LAX: { ...current, icaoId: 'KLAX', obsTime: undefined, cachedAt: now },
    SFO: { ...current, icaoId: 'KSFO', obsTime: now / 1000 + 600 },
  }, now);
  expect(conditions.ORD).toEqual({ category: 'Stale', color: UNKNOWN_CAT_COLOR });
  expect(conditions.DEN).toEqual(conditions.ORD);
  expect(conditions.LAX).toEqual(unknown);
  expect(conditions.SFO).toEqual(unknown);
  expect(conditions.EWR).toEqual(unknown);
});
