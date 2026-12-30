import { describe, expect, it } from 'vitest';
import { ROUTE_EVIDENCE } from '../src/data/route-evidence.js';
import { guideSummary, rangeLabel, routeGuide } from '../src/lib/route-guide.js';

describe('published route evidence', () => {
  it('keeps both directions distinct and every published time comparison supported', () => {
    const slugs = new Set(ROUTE_EVIDENCE.map(r => r.slug));
    expect(slugs.size).toBe(ROUTE_EVIDENCE.length);
    for (const r of ROUTE_EVIDENCE) {
      expect(slugs.has((r.to + '-' + r.from).toLowerCase())).toBe(true);
      expect(r.windows.filter(w => w.rate !== null).length).toBeGreaterThanOrEqual(2);
      for (const w of r.windows) {
        expect(w.prompt).toBeLessThanOrEqual(w.timed);
        expect(w.timed + w.canceled + w.diverted).toBeLessThanOrEqual(w.count);
        expect(w.none).toBeLessThanOrEqual(w.count);
        expect(w.days).toBeLessThanOrEqual(28);
      }
    }
  });
  it('uses counts for the weighted total and excludes undersampled windows from the summary', () => {
    const r = routeGuide('ORD','LGA',[
      [0,19,19,19,0,0,9,0,19], [1,22,20,18,1,0,4,1,20], [2,45,40,38,0,1,1,8,26],
    ], '2026-12-10', '2027-01-06');
    expect(r).toMatchObject({total:86, timed:79, prompt:75, rate:95, canceled:1, diverted:1});
    expect(r.windows[0].rate).toBeNull();
    expect(r.reliable.period).toBe(2);
    expect(guideSummary(r)).toBe('For flights scheduled to leave ORD between noon and 4 pm, 38 of 40 recorded departures were no more than 30 minutes late (95%).');
    expect(rangeLabel(r)).toBe('Dec 10, 2026 – Jan 6, 2027');
  });
  it('prefers the larger sample over the number of backups for tied percentages', () => {
    const r = routeGuide('ORD', 'LGA', [
      [0,20,20,18,0,0,8,0,20], [1,40,40,36,0,0,0,40,23],
    ], '2026-12-10', '2027-01-06');
    expect(r.reliable.period).toBe(1);
    expect(guideSummary(r)).not.toMatch(/backup|later nonstop/i);
  });
});
