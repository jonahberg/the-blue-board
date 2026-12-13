// The stricter second check in the brief cron (api/cron/brief.ts, src/lib/brief-strict.js), with
// Supabase mocked at its one seam and the model mocked through `generate`. Contract:
//   - BRIEF_STRICT_CHECK absent or unrecognised = `shadow`: the check runs on the brief about to be
//     published and its result is stored in the verifier report (`verifier.strict`); every other byte
//     stored is what live main stores (the pinned baseline below);
//   - `off`: the check does not run, and the stored row is live main's exactly;
//   - `on`: a flagged item is dropped as today's check drops one; a flagged headline, or no item left,
//     publishes the template with a reason naming the stricter check;
//   - a throw inside the check never fails the run or changes the brief: { error: true }, logged once.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSupabase } from './fixtures/fake-supabase.js';

const supabaseMocks = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn(async () => null) }));
vi.mock('../api/_schedule-snapshots.js', () => supabaseMocks);
// The stricter check, made to throw, or to give a set answer, on demand.
const strictMocks = vi.hoisted(() => ({ throwNow: false, answer: null }));
vi.mock('../src/lib/brief-strict.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    strictCheckBrief: (...args) => {
      if (strictMocks.throwNow) throw new Error('strict check broke');
      return strictMocks.answer ?? real.strictCheckBrief(...args);
    },
  };
});

import { briefStrictMode, runBriefCron } from '../api/cron/brief.js';
import { __resetBriefStoreForTests } from '../api/_brief-store.js';
import { __resetFeatureSpendForTests } from '../api/_feature-spend.js';
import { radioFactsFromStatus } from '../src/lib/brief-radio.js';
import { buildTemplateBrief } from '../src/lib/brief-template.js';
import { buildBriefFacts } from '../src/lib/brief-facts.js';

// ---- harness: the same code made the baseline, run on live main (see BASELINE.commit) ----
const FIXTURE_DIR = new URL('./fixtures/brief/', import.meta.url);
const SAMPLE_DIR = new URL('./fixtures/brief-samples/', import.meta.url);
const fixtureNames = () => readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json')).sort().map((f) => f.replace(/\.json$/, ''));
const sampleNames = () => readdirSync(SAMPLE_DIR).filter((f) => f.endsWith('.json')).sort().map((f) => f.replace(/\.json$/, ''));
const fixtureOf = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURE_DIR), 'utf8'));
const sampleOf = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, SAMPLE_DIR), 'utf8'));
const sha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** What the cron stores for one fixture: its template brief (json null), or the model brief `json`. */
async function storedRow(fx, json) {
  const db = fakeSupabase();
  supabaseMocks.getSupabaseAdmin.mockResolvedValue(db.client);
  __resetBriefStoreForTests();
  __resetFeatureSpendForTests();
  const nowMs = Date.parse(fx.nowIso);
  if (json === null) process.env.BRIEF_GENERATION = 'off';
  else delete process.env.BRIEF_GENERATION;
  await runBriefCron({
    nowMs,
    collect: async () => ({ ...fx.sources, errors: {} }),
    // The radio facts a fixture carries, as the eval harness builds them (scripts/brief-eval.mjs).
    extraFacts: async () => ({ facts: Object.entries(fx.radio || {}).flatMap(([hub, status]) => radioFactsFromStatus(hub, status, { nowMs })) }),
    generate: async () => ({
      json, failure: null, detail: null, modelId: 'anthropic/claude-haiku-5.5', inputTokens: 2400, outputTokens: 300, costUsd: 0.0004, stopReason: 'end_turn', elapsedMs: 900,
    }),
  });
  const rows = db.state.ops_briefs || [];
  const { id, ...row } = rows[rows.length - 1];
  return row;
}
/** The row without the stricter check's own record, and the part a visitor reads. */
function digest(row) {
  const { strict, ...verifier } = row.verifier || {};
  const { source, template_reason, tone, headline, headline_fact_ids, items, traveler_note } = row;
  return { row: sha({ ...row, verifier }), published: sha({ source, template_reason, tone, headline, headline_fact_ids, items, traveler_note }) };
}
/** Every stored row: each fixture's template, each saved sample's model brief. */
async function allStoredRows() {
  const out = {};
  for (const name of fixtureNames()) out[`fixture:${name}`] = await storedRow(fixtureOf(name), null);
  for (const name of sampleNames()) out[`sample:${name}`] = await storedRow(fixtureOf(name.replace(/\.\d+$/, '')), sampleOf(name));
  return out;
}
// ---- end harness ----

/** Live main's stored rows, by the harness above, at the commit it names. */
const BASELINE = JSON.parse(readFileSync(new URL('./fixtures/brief-stored-baseline.json', import.meta.url), 'utf8'));

beforeEach(() => {
  process.env.AI_GATEWAY_API_KEY = 'test-key';
  delete process.env.BRIEF_CRON;
  delete process.env.BRIEF_DAILY_USD_CAP;
  delete process.env.ENHANCED_RADAR_ENABLED;
  delete process.env.BRIEF_STRICT_CHECK;
  strictMocks.throwNow = false;
  strictMocks.answer = null;
  // No unit test may reach the network.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => { throw new Error(`unexpected fetch ${url}`); });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.BRIEF_GENERATION;
  delete process.env.BRIEF_STRICT_CHECK;
});

describe('BRIEF_STRICT_CHECK', () => {
  it('is shadow unless it says on or off', () => {
    for (const [value, mode] of [[undefined, 'shadow'], ['', 'shadow'], ['shadow', 'shadow'], ['ON', 'on'], [' off ', 'off'], ['1', 'shadow'], ['true', 'shadow'], ['maybe', 'shadow']]) {
      if (value === undefined) delete process.env.BRIEF_STRICT_CHECK;
      else process.env.BRIEF_STRICT_CHECK = value;
      expect(briefStrictMode(), String(value)).toBe(mode);
    }
  });
});

describe('nothing published changes: every fixture and saved sample against live main', () => {
  it('the baseline was made on live main and covers every fixture and saved sample', () => {
    expect(BASELINE.commit).toBe('7c3b5715efed113c239f7c70a31f1b999b5b4c78');
    expect(Object.keys(BASELINE.rows).sort()).toEqual([...fixtureNames().map((n) => `fixture:${n}`), ...sampleNames().map((n) => `sample:${n}`)].sort());
    expect(Object.keys(BASELINE.rows)).toHaveLength(90);
  });

  for (const mode of ['shadow', 'off', 'on']) {
    it(`${mode}: each stored row is live main's${mode === 'off' ? ' exactly' : ', apart from the strict record'}`, async () => {
      process.env.BRIEF_STRICT_CHECK = mode;
      const rows = await allStoredRows();
      const moved = Object.entries(rows).filter(([key, row]) => JSON.stringify(digest(row)) !== JSON.stringify(BASELINE.rows[key])).map(([key]) => key);
      expect(moved).toEqual([]);
      for (const [key, row] of Object.entries(rows)) {
        if (mode === 'off') expect(Object.keys(row.verifier), key).not.toContain('strict');
        // The check finds nothing to drop in any of them (tests/brief-strict.test.js, the regression gate).
        else expect(row.verifier.strict, key).toEqual({ mode, wouldDrop: 0, reasons: [] });
      }
    }, 120_000);
  }
});

describe('what the stricter check records, and what `on` does', () => {
  const STOP = fixtureOf('hub-ground-stop');
  const run = async (json, mode) => {
    if (mode === undefined) delete process.env.BRIEF_STRICT_CHECK;
    else process.env.BRIEF_STRICT_CHECK = mode;
    return storedRow(STOP, json);
  };
  const GOOD = [
    { text: 'A ground stop is holding flights into Newark until 8:30 PM ET because of thunderstorms.', fact_ids: ['faa.active.EWR.gs'] },
    { text: 'Newark is at 58% on time so far today, with 11 confirmed cancellations among its 385 departures.', fact_ids: ['otp.EWR', 'cxl.EWR'] },
  ];
  // Case 1: the stop said to be lifted, in the headline and an item.
  const CASE_1 = {
    headline: "Newark's ground stop has been lifted; flights are moving again.", tone: 'calm', traveler_note: null,
    items: [{ text: 'The FAA has lifted the ground stop for flights into Newark that ran until 8:30 PM ET.', fact_ids: ['faa.active.EWR.gs'] }, GOOD[1]],
  };
  // Case 3: a Newark sentence carrying LaGuardia's time and delays.
  const CASE_3_ITEM = { text: 'A ground stop holds flights into Newark until 11:59 PM ET, with delays averaging 54 minutes, up to 121 minutes.', fact_ids: ['faa.active.EWR.gs', 'faa.active.LGA.gdp'] };
  const CASE_3 = { headline: 'Thunderstorms are holding flights into Newark.', tone: 'disrupted', traveler_note: null, items: [GOOD[0], CASE_3_ITEM, GOOD[1]] };

  it('shadow: case 1 is published exactly as today, and the record says which sentences would go and why', async () => {
    const off = await run(CASE_1, 'off');
    const shadow = await run(CASE_1);
    expect(shadow.source).toBe('model');
    expect(shadow.headline).toBe(CASE_1.headline);
    expect(shadow.verifier.strict).toEqual({ mode: 'shadow', wouldDrop: 2, reasons: [{ where: 'headline', code: 'program_state' }, { where: 'items[0]', code: 'program_state' }] });
    const { strict, ...verifier } = shadow.verifier;
    expect(JSON.stringify({ ...shadow, verifier })).toBe(JSON.stringify(off));
  });

  it('on: case 1 (a flagged headline) publishes the template, with a reason naming the stricter check', async () => {
    const row = await run(CASE_1, 'on');
    const template = buildTemplateBrief(buildBriefFacts(STOP.sources, { nowMs: Date.parse(STOP.nowIso) }).facts);
    expect(row).toMatchObject({ source: 'template', template_reason: 'strict_headline', headline: template.headline, items: template.items, traveler_note: template.traveler_note });
    expect(row.verifier.fallback).toBe('strict_headline');
    expect(row.verifier.templateCheck).toEqual(expect.objectContaining({ dropped: [], headline: 'kept' }));
    expect(row.verifier.strict).toEqual({ mode: 'on', wouldDrop: 2, reasons: [{ where: 'headline', code: 'program_state' }, { where: 'items[0]', code: 'program_state' }], applied: 'template' });
  });

  it('on: case 3 (a flagged item) is dropped and the rest is published as today’s check publishes it', async () => {
    const shadow = await run(CASE_3);
    expect(shadow.items.map((i) => i.text)).toEqual([GOOD[0].text, CASE_3_ITEM.text, GOOD[1].text]);
    const row = await run(CASE_3, 'on');
    expect(row.source).toBe('model');
    expect(row.template_reason).toBeNull();
    expect(row.headline).toBe(CASE_3.headline);
    expect(row.items).toEqual([GOOD[0], GOOD[1]]);
    expect(row.verifier.strict).toEqual({ mode: 'on', wouldDrop: 1, reasons: [{ where: 'items[1]', code: 'figure_wrong_airport' }], applied: 'dropped' });
  });

  it('on: every item flagged publishes the template', async () => {
    const row = await run({ ...CASE_3, items: [CASE_3_ITEM] }, 'on');
    expect(row).toMatchObject({ source: 'template', template_reason: 'strict_no_items_survived' });
    expect(row.verifier.strict).toMatchObject({ mode: 'on', wouldDrop: 1, applied: 'template' });
  });

  it('on: a template the check would flag is published anyway (the template is the floor)', async () => {
    process.env.BRIEF_STRICT_CHECK = 'off';
    const off = await storedRow(STOP, null);
    process.env.BRIEF_STRICT_CHECK = 'on';
    strictMocks.answer = { wouldDrop: 1, reasons: [{ where: 'headline', code: 'program_state' }] };
    const row = await storedRow(STOP, null);
    expect(row.verifier.strict).toEqual({ mode: 'on', wouldDrop: 1, reasons: [{ where: 'headline', code: 'program_state' }] });
    const { strict, ...verifier } = row.verifier;
    expect(JSON.stringify({ ...row, verifier })).toBe(JSON.stringify(off));
  });

  it('off: no record at all', async () => {
    expect(Object.keys((await run(CASE_1, 'off')).verifier)).not.toContain('strict');
  });

  for (const mode of ['shadow', 'on']) {
    it(`${mode}: a throw inside the check publishes exactly what off publishes, records { error: true } and logs once`, async () => {
      const off = await run(CASE_1, 'off');
      strictMocks.throwNow = true;
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const row = await run(CASE_1, mode);
      expect(row.verifier.strict).toEqual({ mode, error: true });
      const { strict, ...verifier } = row.verifier;
      expect(JSON.stringify({ ...row, verifier })).toBe(JSON.stringify(off));
      expect(warn.mock.calls.filter((c) => String(c[0]).includes('strict'))).toHaveLength(1);
    });
  }
});
