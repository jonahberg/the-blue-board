// @vitest-environment jsdom
/**
 * Dec 2026: the index divides by the flights due so far, so on a day whose rate sits near a band line
 * it can cross the line many times. The screen-reader announcer, the one speaker of band changes,
 * remembers the band it last spoke and goes through iropsBandHeld: up a band as soon as the index
 * reaches the line, down only once it is IROPS_BAND_DOWN_MARGIN below it. The number, the card, the
 * header chip and the brief job act on the current reading, as on the live site. Invented readings.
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

// Made-up readings: a day hovering either side of 20, never 4 points under it once it has reached it.
const NEAR_20 = [17, 18, 19, 21, 19, 21, 18, 19, 22, 17, 19, 21, 18, 19, 21, 18];
// The same either side of 40.
const NEAR_40 = [37, 39, 41, 38, 42, 39, 37, 41, 38, 39];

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

// ── The brief job acts on the current band, as on the live site ──
const fixture = (name: string) => JSON.parse(readFileSync(`${process.cwd()}/tests/fixtures/brief/${name}.json`, 'utf8'));
const CALM = fixture('calm-afternoon');
const NOW = Date.parse(CALM.nowIso);

describe('the brief job acts on the current band, as on the live site (no hold)', () => {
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

  /** One cron run a minute, each reading the index given. */
  async function runDay(series: number[]) {
    const outcomes: string[] = [];
    for (const [i, score] of series.entries()) {
      const sources = { ...CALM.sources, irops: { ...CALM.sources.irops, score } };
      const summary = await runBriefCron({ nowMs: NOW + i * 60_000, collect: async () => ({ ...sources, errors: {} }) });
      outcomes.push(String(summary.status));
    }
    return outcomes;
  }

  it('near 20: the first brief, then one re-write at each band change', async () => {
    const outcomes = await runDay(NEAR_20);
    expect(outcomes.filter((o) => o === 'published')).toHaveLength(1 + rawLabelChanges(NEAR_20));
    const rows = (db.state as any).ops_briefs as any[];
    expect(rows.map((r) => r.facts.find((f: any) => f.id === 'net.index').material).slice(0, 3)).toEqual(['index:normal', 'index:minor', 'index:normal']);
  });

  it('reads the latest brief with the columns it always read (no stored facts)', async () => {
    await runDay([18, 18]);
    const selects = db.calls.filter((c: any) => c.table === 'ops_briefs' && c.op === 'select').map((c: any) => c.columns);
    expect(selects).toEqual(['id, generated_at, checked_at, facts_hash, source, template_reason, tone', 'id, generated_at, checked_at, facts_hash, source, template_reason, tone']);
  });
});
