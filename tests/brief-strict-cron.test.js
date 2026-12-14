// The stricter second check in the brief cron (api/cron/brief.ts, src/lib/brief-strict.js,
// src/lib/brief-strict-act.js), with Supabase mocked at its one seam and the model mocked through
// `generate`. Contract:
//   - `off`: the check does not run, and the stored row, the /api/brief body, the cron's summary, the
//     database calls and the logs are what the same code WITHOUT the check gives (the pinned
//     baseline), exactly;
//   - `shadow`: the check runs on the brief about to be published and what it flags is stored in the
//     verifier report (`verifier.strict`); apart from that record all of those are the baseline's;
//   - unset, or any other value ("on", anything else): the check acts (enforce). A brief it flags
//     nothing in with an acting code (src/lib/brief-strict-act.js STRICT_ACTING_CODES) is the
//     baseline's apart from the record; one it does is changed only as the brief cron's step 5a says
//     (actedRun below restates it), and template briefs never;
//   - a throw inside the check publishes exactly as `off`, is recorded as { error: true }, and logs
//     one warning (tests/brief-strict-act.test.js also throws on the second pass).
//
// THE BASELINE (tests/fixtures/brief-stored-baseline.json) is what the harness below gives on a
// commit whose brief code has no stricter check, for every fixture, saved sample and case. Any change
// that alters what the brief cron stores, serves or logs (a fact's words, a template, the verifier, the
// cron) moves it on purpose, and these tests then fail until it is regenerated:
//     bun scripts/brief-stored-baseline.mjs <commit>
// where <commit> holds the change (committed); the script exports it, runs this file's harness there
// with the check `off` (and its one recording line taken out) on this checkout's fixtures, samples and
// cases, and rewrites the baseline; then set the commit the first test below expects to it. Never
// regenerate from code that records or acts: the tests would compare the check with itself. Say what
// moved and why before committing (`git diff` shows which digests changed; the script prints how many).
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
import { STRICT_ACTING_CODES } from '../src/lib/brief-strict-act.js';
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
/** The values that act: unset, the word that once meant "record", and garbage. */
const ACTING = [undefined, 'on', 'garbage'];
/** The record of a run the check flagged nothing in with an acting code. */
const NOTHING_ACTED = { headline: null, items: [], note: false, fellBack: false };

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

/**
 * What acting must make of a model brief the check only recorded (the `shadow` run, itself the
 * baseline's apart from the record), restated from the brief cron's step 5a rather than taken from
 * its code: an item an acting code flags is removed and listed in `dropped` with its codes; a flagged
 * traveler note is removed; a flagged headline becomes the template's (`template`, the template run
 * for the same facts) with its facts; `itemsKept`, the summary and the /api/brief body count what is
 * published. `fallback` (no item left, or the brief left failing the checks again): the template brief
 * is published instead, with that reason, `itemsKept` 0 and every item in `dropped`. Nothing else in
 * the run moves: not a log line, not another database call.
 */
function actedRun(shadow, template, fallback, nowMs) {
  const { strict } = shadow.row.verifier;
  const flags = strict.reasons.filter((r) => STRICT_ACTING_CODES.includes(r.code));
  const codesAt = (where) => flags.filter((r) => r.where === where).map((r) => `strict:${r.code}`);
  const asDropped = (it, index, reasons) => ({ index, text: it.text, fact_ids: it.fact_ids, reasons });
  const removed = shadow.row.items.map((it, i) => asDropped(it, i, codesAt(`items[${i}]`))).filter((d) => d.reasons.length);
  const acted = {
    headline: codesAt('headline').length ? 'template' : null, items: removed.map((d) => d.index), note: codesAt('traveler_note').length > 0, fellBack: Boolean(fallback),
  };
  const verifier = { ...shadow.row.verifier, strict: { ...strict, mode: 'enforce', acted } };
  if (acted.headline) verifier.headline = { status: 'replaced', reasons: codesAt('headline'), original: shadow.row.headline };
  if (acted.note) verifier.travelerNote = { status: 'dropped', reasons: codesAt('traveler_note') };
  let row;
  if (fallback) {
    const rest = shadow.row.items.map((it, i) => asDropped(it, i, ['strict_recheck_failed'])).filter((d) => !acted.items.includes(d.index));
    verifier.itemsKept = 0;
    verifier.dropped = [...shadow.row.verifier.dropped, ...[...removed, ...rest].sort((a, b) => a.index - b.index)];
    verifier.fallback = fallback;
    verifier.templateCheck = template.row.verifier.templateCheck;
    const { tone, headline, headline_fact_ids, items, traveler_note } = template.row;
    row = { ...shadow.row, source: 'template', template_reason: fallback, tone, headline, headline_fact_ids, items, traveler_note, verifier };
  } else {
    const items = shadow.row.items.filter((_, i) => !acted.items.includes(i));
    verifier.itemsKept = items.length;
    verifier.dropped = [...shadow.row.verifier.dropped, ...removed];
    row = {
      ...shadow.row,
      headline: acted.headline ? template.row.headline : shadow.row.headline,
      headline_fact_ids: acted.headline ? template.row.headline_fact_ids : shadow.row.headline_fact_ids,
      items,
      traveler_note: acted.note ? null : shadow.row.traveler_note,
      verifier,
    };
  }
  const summary = {
    ...shadow.summary, source: row.source, templateReason: row.template_reason, tone: row.tone, headline: row.headline,
    itemsKept: row.items.length, dropped: verifier.dropped.map((d) => ({ index: d.index, reasons: d.reasons })),
  };
  const calls = shadow.calls.map((c) => (c.table === 'ops_briefs' && c.op === 'insert' ? { ...c, payload: row } : c));
  return { row, summary, calls, logs: shadow.logs, body: briefResponseBody({ id: shadow.summary.briefId, ...row }, nowMs) };
}

describe('BRIEF_STRICT_CHECK', () => {
  it('off stops it, shadow records, and anything else (unset, "on", garbage) acts', () => {
    for (const [value, mode] of [
      [undefined, 'enforce'], ['', 'enforce'], ['on', 'enforce'], ['ON', 'enforce'], ['1', 'enforce'], ['true', 'enforce'], ['enforce', 'enforce'], ['garbage', 'enforce'],
      ['shadow', 'shadow'], [' Shadow ', 'shadow'],
      ['off', 'off'], [' OFF ', 'off'],
    ]) {
      setMode(value);
      expect(briefStrictMode(), String(value)).toBe(mode);
    }
  });
});

describe('every fixture and saved sample against the code without the check', () => {
  it('the baseline was made on the code without the check and covers every fixture and saved sample', () => {
    expect(BASELINE.commit).toBe('c0f62c7bf0d58a82015703ff6b96a29a5d99d501');
    expect(Object.keys(BASELINE.rows).sort()).toEqual([...fixtureNames().map((n) => `fixture:${n}`), ...sampleNames().map((n) => `sample:${n}`)].sort());
    expect(Object.keys(BASELINE.rows)).toHaveLength(90);
  });

  // The check flags none of them (tests/brief-strict.test.js, the regression gate), so acting changes none.
  for (const value of [...ACTING, 'shadow', 'off']) {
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
        else if (value === 'shadow') expect(run.row.verifier.strict, key).toEqual({ mode: 'shadow', wouldDrop: 0, reasons: [] });
        else expect(run.row.verifier.strict, key).toEqual({ mode: 'enforce', wouldDrop: 0, reasons: [], acted: NOTHING_ACTED });
      }
    }, 120_000);
  }
});

// Every code the check can raise, in every place it can raise it (headline, item, traveler note),
// and each known wrong flag on a true sentence, as a model brief that today's check publishes
// (tests/fixtures/brief-strict-cases.js): through the cron in every setting, against what the code
// without the check gives for the same input. Off and shadow publish exactly that; acting changes a
// case only where an acting code flagged it, and only as actedRun says.
describe('every code in every place, and each known wrong flag, run through the cron against the code without the check', () => {
  const CASES = strictCases();
  /** The cases whose brief, once acted on, fails the checks again (the headline's cause left with the item), so the template is published. */
  const RECHECK_FAILS = new Set(['program_kind in an item']);

  it('the code without the check gave a pinned result for each case', () => {
    expect(Object.keys(BASELINE.cases)).toEqual(CASES.map((c) => c.name));
    const places = new Set(CASES.flatMap((c) => c.strict.map((r) => `${r.code} ${r.where.replace(/\[\d+\]$/, '')}`)));
    for (const code of ['figure_wrong_airport', 'program_kind', 'program_state', 'yesterday_as_now']) {
      for (const where of ['headline', 'items', 'traveler_note']) expect(places.has(`${code} ${where}`), `${code} ${where}`).toBe(true);
    }
  });

  it('which cases acting changes: every case with an acting code, and no other', () => {
    const acts = CASES.filter((c) => c.strict.some((r) => STRICT_ACTING_CODES.includes(r.code))).map((c) => c.name);
    expect(acts).toHaveLength(13);
    expect(CASES.filter((c) => !acts.includes(c.name)).every((c) => c.strict.every((r) => r.code === 'program_state'))).toBe(true);
  });

  for (const c of CASES) {
    it(`${c.name}: off and shadow publish as without the check; acting changes it only as step 5a says`, async () => {
      const nowMs = Date.parse(c.fx.nowIso);
      for (const value of ['off', 'shadow']) {
        setMode(value);
        const run = await cronRun(c.fx, c.json);
        expect(digest(run), String(value)).toEqual(BASELINE.cases[c.name]);
        expect(run.row.source).toBe('model');
        if (value === 'off') expect(Object.keys(run.row.verifier)).not.toContain('strict');
        else expect(run.row.verifier.strict, String(value)).toEqual({ mode: 'shadow', wouldDrop: 1, reasons: c.strict });
      }
      setMode('shadow');
      const shadow = await cronRun(c.fx, c.json);
      setMode('off');
      const template = await cronRun(c.fx, null);
      const flags = c.strict.filter((r) => STRICT_ACTING_CODES.includes(r.code));
      const itemsLeft = shadow.row.items.filter((_, i) => !flags.some((r) => r.where === `items[${i}]`)).length;
      const fallback = itemsLeft === 0 ? 'no_items_survived' : RECHECK_FAILS.has(c.name) ? 'strict_recheck_failed' : null;
      for (const value of ACTING) {
        setMode(value);
        const run = await cronRun(c.fx, c.json);
        if (flags.length === 0) {
          expect(digest(run), String(value)).toEqual(BASELINE.cases[c.name]);
          expect(run.row.verifier.strict, String(value)).toEqual({ mode: 'enforce', wouldDrop: 1, reasons: c.strict, acted: NOTHING_ACTED });
        } else {
          expect(run, String(value)).toEqual(actedRun(shadow, template, fallback, nowMs));
        }
      }
    });
  }
});

describe('what the stricter check records, and what acting changes', () => {
  const STOP = fixtureOf('hub-ground-stop');
  const GOOD = [
    { text: 'A ground stop is holding flights into Newark until 8:30 PM ET because of thunderstorms.', fact_ids: ['faa.active.EWR.gs'] },
    { text: 'Newark is at 58% on time so far today, with 11 confirmed cancellations among its 385 departures.', fact_ids: ['otp.EWR', 'cxl.EWR'] },
  ];
  // Case 1: the stop said to be lifted, in the headline and an item (program_state: records only).
  const CASE_1 = {
    headline: "Newark's ground stop has been lifted; flights are moving again.", tone: 'calm', traveler_note: null,
    items: [{ text: 'The FAA has lifted the ground stop for flights into Newark that ran until 8:30 PM ET.', fact_ids: ['faa.active.EWR.gs'] }, GOOD[1]],
  };
  // Case 3: a Newark sentence carrying LaGuardia's time and delays (figure_wrong_airport: acts).
  const CASE_3 = {
    headline: 'Thunderstorms are holding flights into Newark.', tone: 'disrupted', traveler_note: null,
    items: [GOOD[0], { text: 'A ground stop holds flights into Newark until 11:59 PM ET, with delays averaging 54 minutes, up to 121 minutes.', fact_ids: ['faa.active.EWR.gs', 'faa.active.LGA.gdp'] }, GOOD[1]],
  };
  const CASE_1_STRICT = { wouldDrop: 2, reasons: [{ where: 'headline', code: 'program_state' }, { where: 'items[0]', code: 'program_state' }] };
  const CASE_3_STRICT = { wouldDrop: 1, reasons: [{ where: 'items[1]', code: 'figure_wrong_airport' }] };
  const run = async (json, value) => {
    setMode(value);
    return cronRun(STOP, json);
  };

  it('shadow: flagged sentences are recorded, and the brief, body, summary, calls and logs are what off gives', async () => {
    for (const [json, strict] of [[CASE_1, CASE_1_STRICT], [CASE_3, CASE_3_STRICT]]) {
      const off = await run(json, 'off');
      const recorded = await run(json, 'shadow');
      expect(recorded.row.verifier.strict).toEqual({ mode: 'shadow', ...strict });
      expect(digest(recorded)).toEqual(digest(off));
      expect(recorded.row.source).toBe('model');
      expect(recorded.row.headline).toBe(json.headline);
      expect(recorded.row.items.map((i) => i.text)).toEqual(json.items.map((i) => i.text));
    }
  });

  for (const value of ACTING) {
    it(`${value ?? 'unset'}: program_state is recorded and published as off; figure_wrong_airport's item is removed`, async () => {
      const off1 = await run(CASE_1, 'off');
      const acted1 = await run(CASE_1, value);
      expect(acted1.row.verifier.strict).toEqual({ mode: 'enforce', ...CASE_1_STRICT, acted: NOTHING_ACTED });
      expect(digest(acted1)).toEqual(digest(off1));
      const off3 = await run(CASE_3, 'off');
      const acted3 = await run(CASE_3, value);
      expect(acted3.row.verifier.strict).toEqual({ mode: 'enforce', ...CASE_3_STRICT, acted: { headline: null, items: [1], note: false, fellBack: false } });
      expect(acted3.row.source).toBe('model');
      expect(acted3.row.headline).toBe(CASE_3.headline);
      expect(acted3.row.items.map((i) => i.text)).toEqual([GOOD[0].text, GOOD[1].text]);
      expect(acted3.row.verifier.dropped).toEqual([{ index: 1, text: CASE_3.items[1].text, fact_ids: CASE_3.items[1].fact_ids, reasons: ['strict:figure_wrong_airport'] }]);
      expect(off3.row.items).toHaveLength(3);
    });
  }

  it('off: no record at all', async () => {
    expect(Object.keys((await run(CASE_1, 'off')).row.verifier)).not.toContain('strict');
  });

  for (const [value, mode] of [['shadow', 'shadow'], [undefined, 'enforce'], ['on', 'enforce']]) {
    it(`${value ?? 'unset'}: a throw inside the check publishes exactly as off, records { error: true } and logs one warning`, async () => {
      for (const json of [CASE_1, CASE_3]) {
        const off = await run(json, 'off');
        strictMocks.throwNow = true;
        const broken = await run(json, value);
        strictMocks.throwNow = false;
        expect(broken.row.verifier.strict).toEqual({ mode, error: true });
        const { logs, ...rest } = digest(broken);
        const { logs: offLogs, ...offRest } = digest(off);
        expect(rest).toEqual(offRest);
        expect(broken.logs).toEqual([...off.logs, ['warn', 'brief strict check failed:', 'strict check broke']]);
      }
    });
  }
});
