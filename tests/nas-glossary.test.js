import { describe, expect, it } from 'vitest';
import { nasTextParts } from '../src/lib/nas-glossary.js';
import { buildNasBulletin } from '../src/lib/nas-bulletin.js';

describe('NAS glossary', () => {
  it.each([
    ['Capping/tunneling probable', ['Capping', 'tunneling']],
    ['SKI COUNTRY routes probable', ['SKI COUNTRY routes']],
    ['LAKE ERIE routes possible', ['LAKE ERIE routes']],
    ['GA to BCT area routes expected', ['GA', 'BCT area routes']],
    ['Other area routes', ['area routes']],
    ['GA TO MIA AND SATS VIA MOGAE ROUTES EXPECTED', ['GA', 'SATS', 'MOGAE']],
    ['MIA and SATS via DEEP WATER routes expected', ['SATS', 'DEEP WATER']],
    ['FLL_OPF_VIA_PLUMP', ['PLUMP']],
    ['MIA_AND_SATS_VIA_DEEP_WATER', ['SATS', 'DEEP_WATER']],
    ['Ground stop/delay program/AFP POSS', ['Ground stop', 'delay program', 'AFP']],
    ['AA123 MITT GALAXY PLUMPER MOGAE3 XDEEP WATER', []],
    ['<img src=x onerror=alert(1)> & something new', []],
  ])('preserves the exact source text and matches whole terms in %s', (title, expected) => {
    const parts = nasTextParts(title);
    expect(parts.map(p => p.text).join('')).toBe(title);
    expect(parts.filter(p => p.explanation).map(p => p.text)).toEqual(expected);
  });

  it('explains the two altitude measures independently', () => {
    const terms = nasTextParts('CAPPING / TUNNELING').filter(p => p.explanation);
    expect(terms[0].explanation).toContain('below');
    expect(terms[1].explanation).toContain('descend earlier');
  });

  it('does not repeat common definitions, and treats a fresh bulletin independently', () => {
    const seen = new Set();
    expect(nasTextParts('Ground delay program', seen)[0].explanation).toBeTruthy();
    expect(nasTextParts('GDP expected', seen)).toEqual([{ text: 'GDP expected' }]);
    expect(nasTextParts('GDP')[0].explanation).toBeTruthy();
  });

  it('keeps every facility and time qualifier, including shared notices and duplicate hub mentions', () => {
    const plan = { active: [], planned: [
      { event: 'AFTER 1500 -EWR/EWR SATS GROUND STOP POSS', affectedAirports: ['EWR', 'EWR'] },
      { event: 'UNTIL 0000 -ORD/IAD GROUND STOP EXPECTED', affectedAirports: ['ORD', 'IAD'] },
      { event: 'AFTER 1500 -SFO GROUND STOP/DELAY PROGRAM PROBABLE', affectedAirports: ['SFO'] },
      { event: 'AFTER 0200 -GA TO BCT AREA ROUTES EXPECTED', type: 'enroute' },
    ] };
    const result = buildNasBulletin(plan, { SFO: { groundDelay: true }, IAH: { groundStop: true } },
      ['SFO', 'IAH', 'EWR', 'ORD', 'IAD']);
    expect(result.hubs.map(g => g.hub)).toEqual(['IAH', 'SFO']);
    expect(result.hubs[1].current[0].label).toBe('Ground delay program');
    expect(result.hubs[1].plans[0].time).toBe('after 1500Z');
    expect(result.active).toHaveLength(0);
    expect(result.airports.map(e => e.hubs)).toEqual([['EWR'], ['ORD', 'IAD']]);
    expect(result.airports.map(e => e.time)).toEqual(['after 1500Z', 'until 0000Z']);
    expect(result.enroute[0].parts.find(p => p.text === 'BCT area routes')?.explanation).toContain('Boca Raton');
  });
});
