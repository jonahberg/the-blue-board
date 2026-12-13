// The stricter second check in the brief cron (api/cron/brief.ts, src/lib/brief-strict.js), with
// Supabase mocked at its one seam and the model mocked through `generate`. It only records. Contract:
//   - BRIEF_STRICT_CHECK unset, or any value but `off` ("shadow", "on", anything else): the check runs
//     on the brief about to be published and what it flags is stored in the verifier report
//     (`verifier.strict`). Apart from that record, the stored row, the /api/brief body, the cron's
//     summary, the database calls and the logs are what the same code WITHOUT the check gives (the
//     pinned baseline);
//   - `off`: the check does not run, and all of those are the code without the check's, exactly;
//   - a throw inside the check publishes exactly as without it, is recorded as { error: true }, and
//     logs one warning.
//
// THE BASELINE (tests/fixtures/brief-stored-baseline.json) is what the harness below gives on a
// commit whose brief code has no stricter check, for every fixture, saved sample and case. Any change
// that alters what the brief cron stores, serves or logs (a fact's words, a template, the verifier, the
// cron) moves it on purpose, and these tests then fail until it is regenerated:
//     bun scripts/brief-stored-baseline.mjs <commit>
// where <commit> holds the change (committed); the script exports it, takes the check's one recording
// line out of the export, runs this file's harness there on this checkout's fixtures, samples and
// cases, and rewrites the baseline; then set the commit the first test below expects to it. Never
// regenerate from code that records: the tests would compare the check with itself. Say what moved
// and why before committing (`git diff` shows which digests changed; the script prints how many).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSupabase } from './fixtures/fake-supabase.js';

const supabaseMocks = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn(async () => null) }));
vi.mock('../api/_schedule-snapshots.js', () => supabaseMocks);
// The stricter check, made to throw on demand.
const strictMocks = vi.hoisted(() => ({ throwNow: false }));
vi.mock('../src/lib/brief-strict.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    strictCheckBrief: (...args) => {
      if (strictMocks.throwNow) throw new Error('strict check broke');
      return real.strictCheckBrief(...args);
    },
  };
});

import { briefStrictMode, runBriefCron } from '../api/cron/brief.js';
import { briefResponseBody } from '../api/brief.js';
import { __resetBriefStoreForTests } from '../api/_brief-store.js';
import { __resetFeatureSpendForTests } from '../api/_feature-spend.js';
import { radioFactsFromStatus } from '../src/lib/brief-radio.js';
import { strictCases } from './fixtures/brief-strict-cases.js';

// ---- harness: the same code makes the baseline (scripts/brief-stored-baseline.mjs runs it as is) ----
/** The environment every run starts from: a model key (a run turns generation off for a template), nothing else set. */
function harnessEnv() {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.BRIEF_CRON;
  delete process.env.BRIEF_DAILY_USD_CAP;
  delete process.env.ENHANCED_RADAR_ENABLED;
}
const FIXTURE_DIR = new URL('./fixtures/brief/', import.meta.url);
const SAMPLE_DIR = new URL('./fixtures/brief-samples/', import.meta.url);
const fixtureNames = () => readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json')).sort().map((f) => f.replace(/\.json$/, ''));
const sampleNames = () => readdirSync(SAMPLE_DIR).filter((f) => f.endsWith('.json')).sort().map((f) => f.replace(/\.json$/, ''));
const fixtureOf = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURE_DIR), 'utf8'));
const sampleOf = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, SAMPLE_DIR), 'utf8'));
const sha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** A stored row without the stricter check's own record. */
const withoutStrict = (row) => {
  const { strict, ...verifier } = row.verifier || {};
  return { ...row, verifier };
};

/**
 * One cron run for one fixture, its template brief (json null) or the model brief `json`: the row it
 * stores, the summary it returns, every database call, every log line, and the /api/brief body for
 * the stored row.
 */
async function cronRun(fx, json) {
  const db = fakeSupabase();
  supabaseMocks.getSupabaseAdmin.mockResolvedValue(db.client);
  __resetBriefStoreForTests();
  __resetFeatureSpendForTests();
  const nowMs = Date.parse(fx.nowIso);
  if (json === null) process.env.BRIEF_GENERATION = 'off';
  else delete process.env.BRIEF_GENERATION;
  const logs = [];
  const spies = ['log', 'info', 'warn', 'error'].map((level) => vi.spyOn(console, level).mockImplementation((...args) => { logs.push([level, ...args.map(String)]); }));
  let summary;
  try {
    summary = await runBriefCron({
      nowMs,
      collect: async () => ({ ...fx.sources, errors: {} }),
      // The radio facts a fixture carries, as the eval harness builds them (scripts/brief-eval.mjs).
      extraFacts: async () => ({ facts: Object.entries(fx.radio || {}).flatMap(([hub, status]) => radioFactsFromStatus(hub, status, { nowMs })) }),
      generate: async () => ({
        json, failure: null, detail: null, modelId: 'anthropic/claude-haiku-5.5', inputTokens: 2400, outputTokens: 300, costUsd: 0.0004, stopReason: 'end_turn', elapsedMs: 900,
      }),
    });
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  const rows = db.state.ops_briefs || [];
  const stored = rows[rows.length - 1];
  const { id, ...row } = stored;
  return { row, summary, calls: db.calls, logs, body: briefResponseBody(stored, nowMs) };
}
/** Each part of a run, without the stricter check's own record, and the part a visitor reads. */
function digest(run) {
  const { source, template_reason, tone, headline, headline_fact_ids, items, traveler_note } = run.row;
  const calls = run.calls.map((c) => (c.table === 'ops_briefs' && c.op === 'insert' ? { ...c, payload: withoutStrict(c.payload) } : c));
  return {
    row: sha(withoutStrict(run.row)),
    published: sha({ source, template_reason, tone, headline, headline_fact_ids, items, traveler_note }),
    summary: sha(run.summary),
    calls: sha(calls),
    logs: sha(run.logs),
    body: sha(run.body),
  };
}
/** Every run: each fixture's template, each saved sample's model brief. */
async function allRuns() {
  const out = {};
  for (const name of fixtureNames()) out[`fixture:${name}`] = await cronRun(fixtureOf(name), null);
  for (const name of sampleNames()) out[`sample:${name}`] = await cronRun(fixtureOf(name.replace(/\.\d+$/, '')), sampleOf(name));
  return out;
}
// ---- end harness ----

/** The runs of the code without the check, by the harness above, at the commit it names. */
const BASELINE = JSON.parse(readFileSync(new URL('./fixtures/brief-stored-baseline.json', import.meta.url), 'utf8'));

const setMode = (value) => {
  if (value === undefined) delete process.env.BRIEF_STRICT_CHECK;
  else process.env.BRIEF_STRICT_CHECK = value;
};
/** The values tried: unset, the default's name, the word that once meant more, and garbage, all of which record; and off. */
const RECORDING = [undefined, 'shadow', 'on', 'garbage'];

beforeEach(() => {
  harnessEnv();
  delete process.env.BRIEF_STRICT_CHECK;
  strictMocks.throwNow = false;
  // No unit test may reach the network.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => { throw new Error(`unexpected fetch ${url}`); });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.BRIEF_GENERATION;
  delete process.env.BRIEF_STRICT_CHECK;
});

describe('BRIEF_STRICT_CHECK', () => {
  it('off, or anything else (unset, "shadow", "on", garbage) records', () => {
    for (const [value, mode] of [
      [undefined, 'shadow'], ['', 'shadow'], ['shadow', 'shadow'], ['on', 'shadow'], ['ON', 'shadow'], ['1', 'shadow'], ['true', 'shadow'], ['garbage', 'shadow'],
      ['off', 'off'], [' OFF ', 'off'],
    ]) {
      setMode(value);
      expect(briefStrictMode(), String(value)).toBe(mode);
    }
  });
});

describe('nothing published changes: every fixture and saved sample against the code without the check', () => {
  it('the baseline was made on the code without the check and covers every fixture and saved sample', () => {
    expect(BASELINE.commit).toBe('c0f62c7bf0d58a82015703ff6b96a29a5d99d501');
    expect(Object.keys(BASELINE.rows).sort()).toEqual([...fixtureNames().map((n) => `fixture:${n}`), ...sampleNames().map((n) => `sample:${n}`)].sort());
    expect(Object.keys(BASELINE.rows)).toHaveLength(90);
  });

  for (const value of [...RECORDING, 'off']) {
    it(`${value ?? 'unset'}: row, /api/brief body, summary, database calls and logs are the code without the check's${value === 'off' ? ', byte for byte' : ', apart from the record'}`, async () => {
      setMode(value);
      const runs = await allRuns();
      const moved = Object.entries(runs).flatMap(([key, run]) => {
        const now = digest(run);
        return Object.keys(now).filter((part) => now[part] !== BASELINE.rows[key][part]).map((part) => `${key} ${part}`);
      });
      expect(moved).toEqual([]);
      for (const [key, run] of Object.entries(runs)) {
        if (value === 'off') expect(Object.keys(run.row.verifier), key).not.toContain('strict');
        // The check flags none of them (tests/brief-strict.test.js, the regression gate).
        else expect(run.row.verifier.strict, key).toEqual({ mode: 'shadow', wouldDrop: 0, reasons: [] });
      }
    }, 120_000);
  }
});

// Every code the check can raise, in every place it can raise it (headline, item, traveler note),
// and each known wrong flag on a true sentence, as a model brief that today's check publishes
// (tests/fixtures/brief-strict-cases.js): through the cron in every setting, against what the code
// without the check gives for the same input. A change that let the record act on any of them (drop the
// sentence, the note, swap the headline) moves the stored row, the body and the summary.
describe('every code in every place, and each known wrong flag, run through the cron against the code without the check', () => {
  const CASES = strictCases();

  it('the code without the check gave a pinned result for each case', () => {
    expect(Object.keys(BASELINE.cases)).toEqual(CASES.map((c) => c.name));
    const places = new Set(CASES.flatMap((c) => c.strict.map((r) => `${r.code} ${r.where.replace(/\[\d+\]$/, '')}`)));
    for (const code of ['figure_wrong_airport', 'program_kind', 'program_state', 'yesterday_as_now']) {
      for (const where of ['headline', 'items', 'traveler_note']) expect(places.has(`${code} ${where}`), `${code} ${where}`).toBe(true);
    }
  });

  for (const c of CASES) {
    it(`${c.name}: published as without the check, in every setting; recorded unless off`, async () => {
      for (const value of [...RECORDING, 'off']) {
        setMode(value);
        const run = await cronRun(c.fx, c.json);
        expect(digest(run), String(value)).toEqual(BASELINE.cases[c.name]);
        expect(run.row.source).toBe('model');
        if (value === 'off') expect(Object.keys(run.row.verifier)).not.toContain('strict');
        else expect(run.row.verifier.strict, String(value)).toEqual({ mode: 'shadow', wouldDrop: 1, reasons: c.strict });
      }
    });
  }
});

describe('what the stricter check records, without changing what is published', () => {
  const STOP = fixtureOf('hub-ground-stop');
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
  const CASE_3 = {
    headline: 'Thunderstorms are holding flights into Newark.', tone: 'disrupted', traveler_note: null,
    items: [GOOD[0], { text: 'A ground stop holds flights into Newark until 11:59 PM ET, with delays averaging 54 minutes, up to 121 minutes.', fact_ids: ['faa.active.EWR.gs', 'faa.active.LGA.gdp'] }, GOOD[1]],
  };
  const run = async (json, value) => {
    setMode(value);
    return cronRun(STOP, json);
  };

  for (const value of RECORDING) {
    it(`${value ?? 'unset'}: flagged sentences are recorded, and the brief, body, summary, calls and logs are what off gives`, async () => {
      for (const [json, strict] of [
        [CASE_1, { mode: 'shadow', wouldDrop: 2, reasons: [{ where: 'headline', code: 'program_state' }, { where: 'items[0]', code: 'program_state' }] }],
        [CASE_3, { mode: 'shadow', wouldDrop: 1, reasons: [{ where: 'items[1]', code: 'figure_wrong_airport' }] }],
      ]) {
        const off = await run(json, 'off');
        const recorded = await run(json, value);
        expect(recorded.row.verifier.strict).toEqual(strict);
        expect(digest(recorded)).toEqual(digest(off));
        expect(recorded.row.source).toBe('model');
        expect(recorded.row.headline).toBe(json.headline);
        expect(recorded.row.items.map((i) => i.text)).toEqual(json.items.map((i) => i.text));
      }
    });
  }

  it('off: no record at all', async () => {
    expect(Object.keys((await run(CASE_1, 'off')).row.verifier)).not.toContain('strict');
  });

  for (const value of [undefined, 'on']) {
    it(`${value ?? 'unset'}: a throw inside the check publishes exactly as without it, records { error: true } and logs one warning`, async () => {
      const off = await run(CASE_1, 'off');
      strictMocks.throwNow = true;
      const broken = await run(CASE_1, value);
      expect(broken.row.verifier.strict).toEqual({ mode: 'shadow', error: true });
      const { logs, ...rest } = digest(broken);
      const { logs: offLogs, ...offRest } = digest(off);
      expect(rest).toEqual(offRest);
      expect(broken.logs).toEqual([...off.logs, ['warn', 'brief strict check failed:', 'strict check broke']]);
    });
  }
});
