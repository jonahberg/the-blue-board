// @vitest-environment jsdom
/**
 * Dec 2026: the index divides by the flights due so far, so on a day whose rate sits near a band line
 * it can cross the line many times. The two things that act on a band change and remember the band
 * they last acted on, the screen-reader announcer and the brief job, go through iropsBandHeld: up a
 * band as soon as the index reaches the line, down only once it is IROPS_BAND_DOWN_MARGIN below it.
 * The number, the card and the header chip still show the current reading. Invented readings.
 */
import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { iropsScoreLabel } from '../src/lib/irops-score.js';

const st = vi.hoisted(() => ({ score: null as number | null, announce: vi.fn() }));
vi.mock('../src/app/state/irops', () => ({ useIrops: () => ({ score: st.score }) }));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ({ announcement: '', announce: st.announce }) }));

const supabaseMocks = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn(async () => null) }));
vi.mock('../api/_schedule-snapshots.js', () => supabaseMocks);

const { IropsAnnouncer } = await import('../src/app/shell/IropsAnnouncer');
const { runBriefCron } = await import('../api/cron/brief.js');
const { __resetBriefStoreForTests } = await import('../api/_brief-store.js');
const { __resetFeatureSpendForTests } = await import('../api/_feature-spend.js');
const { fakeSupabase } = await import('./fixtures/fake-supabase.js');

// A day hovering either side of 20, never 4 points under it once it has reached it.
const NEAR_20 = [17.2, 18.4, 19.1, 20.2, 19.4, 20.7, 18.9, 19.8, 20.3, 17.6, 19.2, 21.0, 18.1, 19.9, 20.4, 18.6];
// The same either side of 40.
const NEAR_40 = [37.5, 39.2, 40.4, 38.7, 41.0, 39.5, 37.9, 40.2, 38.1, 39.8];

const rawLabelChanges = (xs: number[]) => xs.slice(1).filter((x, i) => iropsScoreLabel(x) !== iropsScoreLabel(xs[i])).length;

describe('IropsAnnouncer speaks a band change once, not at every crossing', () => {
  beforeEach(() => { st.announce.mockReset(); st.score = null; });
  afterEach(() => cleanup());

  function play(series: number[]) {
    st.score = series[0];
    const { rerender } = render(<IropsAnnouncer />);
    for (const x of series.slice(1)) {
      st.score = x;
      rerender(<IropsAnnouncer />);
    }
    return st.announce.mock.calls.map(([text]) => text);
  }

  it('near 20: ten crossings, one announcement', () => {
    expect(rawLabelChanges(NEAR_20)).toBe(10);
    expect(play(NEAR_20)).toEqual(['Operations status changed: minor disruption']);
  });

  it('near 40: six crossings, one announcement', () => {
    expect(rawLabelChanges(NEAR_40)).toBe(6);
    expect(play(NEAR_40)).toEqual(['Operations status changed: significant disruption']);
  });

  it('still speaks a real fall, once the index is four points under the line', () => {
    expect(play([18, 21, 17, 16.5, 15.9, 17, 19.5])).toEqual([
      'Operations status changed: minor disruption',
      'Operations status changed: normal operations',
    ]);
  });
});

// ── The brief job: the band it acts on is the one its stored brief's facts carry ──
const fixture = (name: string) => JSON.parse(readFileSync(`${process.cwd()}/tests/fixtures/brief/${name}.json`, 'utf8'));
const CALM = fixture('calm-afternoon');
const NOW = Date.parse(CALM.nowIso);

describe('the brief job re-writes the brief on a band change once, not at every crossing', () => {
  let db: ReturnType<typeof fakeSupabase>;
  beforeEach(() => {
    __resetBriefStoreForTests();
    __resetFeatureSpendForTests();
    db = fakeSupabase();
    supabaseMocks.getSupabaseAdmin.mockReset();
    supabaseMocks.getSupabaseAdmin.mockResolvedValue(db.client as any);
    process.env.BRIEF_GENERATION = 'off'; // template briefs: no model call
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => { throw new Error(`unexpected fetch ${url}`); });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.BRIEF_GENERATION;
  });

  /** One cron run a minute, each reading the index given; how many briefs were written. */
  async function runDay(series: number[]) {
    const outcomes: string[] = [];
    for (const [i, score] of series.entries()) {
      const sources = { ...CALM.sources, irops: { ...CALM.sources.irops, score } };
      const summary = await runBriefCron({ nowMs: NOW + i * 60_000, collect: async () => ({ ...sources, errors: {} }) });
      outcomes.push(String(summary.status));
    }
    return { outcomes, rows: ((db.state as any).ops_briefs || []) as any[] };
  }

  const indexMaterial = (row: any) => row.facts.find((f: any) => f.id === 'net.index')?.material;

  it('near 20: the first brief, then one re-write when the index first reaches 20', async () => {
    const { outcomes, rows } = await runDay(NEAR_20);
    expect(outcomes.filter((o) => o === 'published')).toHaveLength(2);
    expect(rows.map(indexMaterial)).toEqual(['index:normal', 'index:minor']);
    // The second brief's words are the reading it was written at.
    expect(rows[1].facts.find((f: any) => f.id === 'net.index').statement).toContain('is 20.2, in the minor-disruption range');
  });

  it('near 40 the brief still re-writes at every crossing: its tone follows the network status, the header chip\'s own rule, which is not held', async () => {
    const { outcomes, rows } = await runDay(NEAR_40);
    expect(outcomes.filter((o) => o === 'published')).toHaveLength(7);
    expect(rows.map((r: any) => r.tone)).toEqual(['calm', 'disrupted', 'calm', 'disrupted', 'calm', 'disrupted', 'calm']);
    // The index's own change key is held at significant once reached.
    expect(rows.slice(1).map(indexMaterial)).toEqual(Array(6).fill('index:significant'));
  });

  it('a steady index writes one brief in the same minutes (the control)', async () => {
    const { outcomes } = await runDay(NEAR_20.map(() => 18.4));
    expect(outcomes.filter((o) => o === 'published')).toHaveLength(1);
  });

  it('reads the band from a brief the live code stored (no new fields), and its words stay the reading', async () => {
    // A brief written before this change: its net.index material is the raw band, as always.
    const sources = { ...CALM.sources, irops: { ...CALM.sources.irops, score: 21.4 } };
    await runBriefCron({ nowMs: NOW, collect: async () => ({ ...sources, errors: {} }) });
    const [stored] = (db.state as any).ops_briefs as any[];
    expect(indexMaterial(stored)).toBe('index:minor');
    // 18.0 is under 20 but not 4 under: the band acted on stays minor, so the brief is not re-written.
    const later = { ...CALM.sources, irops: { ...CALM.sources.irops, score: 18.0 } };
    const summary = await runBriefCron({ nowMs: NOW + 60_000, collect: async () => ({ ...later, errors: {} }) });
    expect(summary.status).toBe('unchanged');
    // 15.5 is: one re-write, whose own words say 15.5 and normal.
    const fallen = { ...CALM.sources, irops: { ...CALM.sources.irops, score: 15.5 } };
    expect((await runBriefCron({ nowMs: NOW + 120_000, collect: async () => ({ ...fallen, errors: {} }) })).status).toBe('published');
    const rows = (db.state as any).ops_briefs as any[];
    expect(indexMaterial(rows[1])).toBe('index:normal');
    expect(rows[1].facts.find((f: any) => f.id === 'net.index').statement).toContain('is 15.5, in the normal range');
  });

  it('a stored brief with no facts, or no index fact, acts on the reading as before', async () => {
    (db.state as any).ops_briefs = [{ id: 1, generated_at: new Date(NOW - 60_000).toISOString(), checked_at: new Date(NOW - 60_000).toISOString(), facts_hash: 'x', source: 'template', template_reason: 'generation_disabled', tone: 'calm', facts: null }];
    const sources = { ...CALM.sources, irops: { ...CALM.sources.irops, score: 18.0 } };
    expect((await runBriefCron({ nowMs: NOW, collect: async () => ({ ...sources, errors: {} }) })).status).toBe('published');
    expect(indexMaterial(((db.state as any).ops_briefs as any[])[1])).toBe('index:normal');
  });
});
