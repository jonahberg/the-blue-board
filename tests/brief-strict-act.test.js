// The brief cron acting on the stricter second check (api/cron/brief.ts step 5a,
// src/lib/brief-strict-act.js), with Supabase mocked at its one seam and the model mocked through
// `generate`. With BRIEF_STRICT_CHECK unset (or any value but `shadow` and `off`), in a model brief
// today's verifier passed:
//   - an item an acting code flags is removed; a flagged traveler note is removed (published as no
//     note); a flagged headline becomes the template's headline for the same facts, the items staying
//     the model's and the source `model`;
//   - with no item left, the template brief is published as "no item survived" does it;
//   - both checks run again on what would be published: today's verifier refusing or changing any of
//     it, or an acting code still flagging a sentence, publishes the template brief;
//   - the stored record counts the brief as published; `verifier.strict` keeps what the check flagged
//     in the model's brief before acting, and says what was done (`acted`);
//   - `program_state` only records;
//   - a throw inside the check publishes as `off`, with one warning.
// Invented sentences and figures, not stored briefs.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSupabase } from './fixtures/fake-supabase.js';
import { scenario } from './fixtures/watch-breadth-scenarios.js';

const supabaseMocks = vi.hoisted(() => ({ getSupabaseAdmin: vi.fn(async () => null) }));
vi.mock('../api/_schedule-snapshots.js', () => supabaseMocks);
// The stricter check, made to throw on its nth call of a run (0: never), or to answer `override`.
const strictMocks = vi.hoisted(() => ({ throwOnCall: 0, calls: 0, override: null }));
vi.mock('../src/lib/brief-strict.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    strictCheckBrief: (...args) => {
      strictMocks.calls += 1;
      if (strictMocks.calls === strictMocks.throwOnCall) throw new Error('strict check broke');
      return strictMocks.override ? strictMocks.override(...args) : real.strictCheckBrief(...args);
    },
  };
});

import { runBriefCron } from '../api/cron/brief.js';
import { briefResponseBody } from '../api/brief.js';
import { __resetBriefStoreForTests } from '../api/_brief-store.js';
import { __resetFeatureSpendForTests } from '../api/_feature-spend.js';
import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { STRICT_ACTING_CODES, actOnStrictCheck } from '../src/lib/brief-strict-act.js';
import { buildTemplateBrief } from '../src/lib/brief-template.js';
import { verifyBrief } from '../src/lib/brief-verify.js';

/** Newark under a ground stop until 8:30 PM ET (thunderstorms), LaGuardia under a delay program (54 and 121 minutes). */
const STOP = JSON.parse(readFileSync(new URL('./fixtures/brief/hub-ground-stop.json', import.meta.url), 'utf8'));
/** 1 AM PT: every board is yesterday's; Denver was at 81%, behind the others at 92% or better. */
const DENVER_NIGHT = scenario({ nowIso: '2026-11-11T09:00:00Z', otp: { ORD: 92, EWR: 93, IAH: 94, SFO: 95, IAD: 92, LAX: 96, DEN: 81 } });
const factsOf = (fx) => buildBriefFacts({ ...fx.sources }, { nowMs: Date.parse(fx.nowIso) }).facts;

const item = (text, fact_ids) => ({ text, fact_ids });
const GS = ['faa.active.EWR.gs'];
const STOP_HEADLINE = 'Thunderstorms are holding flights into Newark.';
const GS_ITEM = item('A ground stop is holding flights into Newark until 8:30 PM ET because of thunderstorms.', GS);
const EWR_ITEM = item('Newark is at 58% on time so far today, with 11 confirmed cancellations among its 385 departures.', ['otp.EWR', 'cxl.EWR']);
/** Newark's 58% under Denver's name (figure_wrong_airport). */
const WRONG_AIRPORT_ITEM = item('Denver is at 58% on time so far today.', ['otp.DEN', 'otp.EWR']);
/** A ground stop called a delay program (program_kind). */
const WRONG_KIND_ITEM = item('A ground delay program is holding flights into Newark until 8:30 PM ET.', GS);
const brief = (headline, items, traveler_note = null, tone = 'disrupted') => ({ headline, tone, items, traveler_note });
const NOTHING_ACTED = { headline: null, items: [], note: false, fellBack: false };

/** One cron run for `fx` with the model brief `json`: the stored row, summary, logs and /api/brief body. */
async function cronRun(fx, json, mode) {
  if (mode === undefined) delete process.env.BRIEF_STRICT_CHECK;
  else process.env.BRIEF_STRICT_CHECK = mode;
  const db = fakeSupabase();
  supabaseMocks.getSupabaseAdmin.mockResolvedValue(db.client);
  __resetBriefStoreForTests();
  __resetFeatureSpendForTests();
  strictMocks.calls = 0;
  const nowMs = Date.parse(fx.nowIso);
  const logs = [];
  const spies = ['log', 'info', 'warn', 'error'].map((level) => vi.spyOn(console, level).mockImplementation((...args) => { logs.push([level, ...args.map(String)]); }));
  let summary;
  try {
    summary = await runBriefCron({
      nowMs,
      collect: async () => ({ ...fx.sources, errors: {} }),
      extraFacts: async () => ({ facts: [] }),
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
  return { row, summary, logs, calls: db.calls, body: briefResponseBody(stored, nowMs) };
}
/** The fields a visitor reads. */
const published = ({ source, template_reason, tone, headline, headline_fact_ids, items, traveler_note }) => ({ source, template_reason, tone, headline, headline_fact_ids, items, traveler_note });
/** A row's verifier report without the stricter check's record. */
const verifierOf = (row) => {
  const { strict, ...rest } = row.verifier;
  return rest;
};

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.BRIEF_CRON;
  delete process.env.BRIEF_GENERATION;
  delete process.env.BRIEF_DAILY_USD_CAP;
  delete process.env.ENHANCED_RADAR_ENABLED;
  delete process.env.BRIEF_STRICT_CHECK;
  strictMocks.throwOnCall = 0;
  strictMocks.override = null;
  // No unit test may reach the network.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => { throw new Error(`unexpected fetch ${url}`); });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.BRIEF_GENERATION;
  delete process.env.BRIEF_STRICT_CHECK;
});

describe('which codes act', () => {
  it('yesterday_as_now, figure_wrong_airport and program_kind act; program_state only records', () => {
    expect(STRICT_ACTING_CODES).toEqual(['yesterday_as_now', 'figure_wrong_airport', 'program_kind']);
    expect(STRICT_ACTING_CODES).not.toContain('program_state');
    expect(Object.isFrozen(STRICT_ACTING_CODES)).toBe(true);
  });

  it('a brief with nothing an acting code flags comes back as it went in, checked once', () => {
    const facts = factsOf(STOP);
    const verified = verifyBrief(brief(STOP_HEADLINE, [GS_ITEM, EWR_ITEM]), facts).brief;
    strictMocks.calls = 0;
    const out = actOnStrictCheck(verified, facts);
    expect(out.brief).toBe(verified);
    expect(out.acted).toEqual(NOTHING_ACTED);
    expect(out.fallback).toBeNull();
    expect(strictMocks.calls).toBe(1);
  });
});

describe('a) a headline that states a hub’s standing now on yesterday’s figure', () => {
  const JSON_A = brief('Denver is trailing the other United hubs.', [
    item('Denver was at 81% on time yesterday, behind the other hubs, which were at 92% or better.', ['otp.DEN']),
    item('The other six United hubs reporting yesterday were at 92% on time or better.', ['otp.floor']),
  ], null, 'calm');

  it('the template’s headline is published over the model’s items; the source stays model', async () => {
    const facts = factsOf(DENVER_NIGHT);
    const template = buildTemplateBrief(facts);
    expect(template.headline).toBe('Yesterday Denver trailed the other hubs, which ran normally.');
    const off = await cronRun(DENVER_NIGHT, JSON_A, 'off');
    expect(off.row.headline).toBe(JSON_A.headline);
    const run = await cronRun(DENVER_NIGHT, JSON_A);
    expect(published(run.row)).toEqual({
      ...published(off.row), headline: template.headline, headline_fact_ids: template.headline_fact_ids,
    });
    expect(run.row.source).toBe('model');
    expect(run.row.items).toEqual(off.row.items);
    expect(run.row.verifier.strict).toEqual({
      mode: 'enforce', wouldDrop: 1, reasons: [{ where: 'headline', code: 'yesterday_as_now' }],
      acted: { headline: 'template', items: [], note: false, fellBack: false },
    });
    expect(verifierOf(run.row)).toEqual({
      ...verifierOf(off.row), headline: { status: 'replaced', reasons: ['strict:yesterday_as_now'], original: JSON_A.headline },
    });
    expect(run.summary).toEqual({ ...off.summary, headline: template.headline });
    expect(run.body).toEqual({ ...off.body, brief: { ...off.body.brief, headline: template.headline } });
    expect(run.logs).toEqual(off.logs);
  });
});

describe('b) one of three items flagged', () => {
  const JSON_B = brief(STOP_HEADLINE, [GS_ITEM, WRONG_AIRPORT_ITEM, EWR_ITEM]);

  it('that item is gone, two remain, and the record and summary count two', async () => {
    const off = await cronRun(STOP, JSON_B, 'off');
    expect(off.row.items).toHaveLength(3);
    const run = await cronRun(STOP, JSON_B);
    expect(published(run.row)).toEqual({ ...published(off.row), items: [off.row.items[0], off.row.items[2]] });
    const strictDrop = { index: 1, text: WRONG_AIRPORT_ITEM.text, fact_ids: WRONG_AIRPORT_ITEM.fact_ids, reasons: ['strict:figure_wrong_airport'] };
    expect(verifierOf(run.row)).toEqual({ ...verifierOf(off.row), itemsKept: 2, dropped: [strictDrop] });
    expect(run.row.verifier.itemsIn).toBe(3);
    expect(run.row.verifier.strict).toEqual({
      mode: 'enforce', wouldDrop: 1, reasons: [{ where: 'items[1]', code: 'figure_wrong_airport' }],
      acted: { headline: null, items: [1], note: false, fellBack: false },
    });
    expect(run.summary).toEqual({ ...off.summary, itemsKept: 2, dropped: [{ index: 1, reasons: ['strict:figure_wrong_airport'] }] });
    expect(run.body.verified).toEqual({ itemsIn: 3, itemsKept: 2 });
    expect(run.logs).toEqual(off.logs);
  });

  it('beside an item today’s verifier drops: both are listed, each at its place in the list it was read from', async () => {
    // The model's four items: today's verifier drops the first (781 are in the air), the stricter
    // check flags the second of the three it passed (the model's third).
    const FLIGHTS = item('1,200 United flights are in the air.', ['air.total']);
    const json = brief(STOP_HEADLINE, [FLIGHTS, GS_ITEM, WRONG_AIRPORT_ITEM, EWR_ITEM]);
    const off = await cronRun(STOP, json, 'off');
    expect(off.row.verifier.dropped).toEqual([{ index: 0, text: FLIGHTS.text, fact_ids: FLIGHTS.fact_ids, reasons: ['number_not_in_facts:1,200'] }]);
    expect(off.row.items).toHaveLength(3);
    const run = await cronRun(STOP, json);
    expect(run.row.items.map((i) => i.text)).toEqual([GS_ITEM.text, EWR_ITEM.text]);
    expect(run.row.verifier.itemsIn).toBe(4);
    expect(run.row.verifier.itemsKept).toBe(2);
    expect(run.row.verifier.dropped).toEqual([
      off.row.verifier.dropped[0],
      { index: 1, text: WRONG_AIRPORT_ITEM.text, fact_ids: WRONG_AIRPORT_ITEM.fact_ids, reasons: ['strict:figure_wrong_airport'] },
    ]);
    expect(run.row.verifier.strict).toEqual({
      mode: 'enforce', wouldDrop: 1, reasons: [{ where: 'items[1]', code: 'figure_wrong_airport' }],
      acted: { headline: null, items: [1], note: false, fellBack: false },
    });
    expect(run.summary).toEqual({
      ...off.summary, itemsKept: 2, dropped: [{ index: 0, reasons: ['number_not_in_facts:1,200'] }, { index: 1, reasons: ['strict:figure_wrong_airport'] }],
    });
    expect(run.body.verified).toEqual({ itemsIn: 4, itemsKept: 2 });
  });
});

describe('c) every item flagged', () => {
  const JSON_C = brief(STOP_HEADLINE, [WRONG_KIND_ITEM, WRONG_AIRPORT_ITEM]);

  it('the template brief is published, as when no item survives today’s check', async () => {
    const facts = factsOf(STOP);
    const off = await cronRun(STOP, JSON_C, 'off');
    expect(off.row.source).toBe('model');
    const run = await cronRun(STOP, JSON_C);
    const template = buildTemplateBrief(facts);
    expect(published(run.row)).toEqual({ ...template, source: 'template', template_reason: 'no_items_survived' });
    // The template path's own record, beside the model's: what it was, and why it fell back.
    expect(verifierOf(run.row)).toEqual({
      ...verifierOf(off.row),
      itemsKept: 0,
      dropped: [
        { index: 0, text: WRONG_KIND_ITEM.text, fact_ids: GS, reasons: ['strict:program_kind'] },
        { index: 1, text: WRONG_AIRPORT_ITEM.text, fact_ids: WRONG_AIRPORT_ITEM.fact_ids, reasons: ['strict:figure_wrong_airport'] },
      ],
      fallback: 'no_items_survived',
      templateCheck: { itemsKept: template.items.length, dropped: [], headline: 'kept' },
    });
    expect(run.row.verifier.strict).toEqual({
      mode: 'enforce', wouldDrop: 2, reasons: [{ where: 'items[0]', code: 'program_kind' }, { where: 'items[1]', code: 'figure_wrong_airport' }],
      acted: { headline: null, items: [0, 1], note: false, fellBack: true },
    });
    expect(run.summary).toEqual(expect.objectContaining({
      status: 'published', source: 'template', templateReason: 'no_items_survived', headline: template.headline,
      itemsIn: 2, itemsKept: template.items.length, dropped: [{ index: 0, reasons: ['strict:program_kind'] }, { index: 1, reasons: ['strict:figure_wrong_airport'] }],
    }));
    expect(run.body.brief.source).toBe('template');
    expect(run.logs).toEqual(off.logs);
  });
});

describe('d) only program_state flags', () => {
  const JSON_D = brief(STOP_HEADLINE, [GS_ITEM, item('The FAA has lifted the ground stop for flights into Newark.', GS), EWR_ITEM]);

  it('nothing published changes; the flag is recorded', async () => {
    const off = await cronRun(STOP, JSON_D, 'off');
    const run = await cronRun(STOP, JSON_D);
    expect(published(run.row)).toEqual(published(off.row));
    expect(verifierOf(run.row)).toEqual(verifierOf(off.row));
    expect(run.summary).toEqual(off.summary);
    expect(run.body).toEqual(off.body);
    expect(run.logs).toEqual(off.logs);
    expect(run.row.verifier.strict).toEqual({ mode: 'enforce', wouldDrop: 1, reasons: [{ where: 'items[1]', code: 'program_state' }], acted: NOTHING_ACTED });
  });
});

describe('f) a throw inside the check', () => {
  const JSON_B = brief(STOP_HEADLINE, [GS_ITEM, WRONG_AIRPORT_ITEM, EWR_ITEM]);

  for (const [call, when] of [[1, 'on the model’s brief'], [2, 'on the brief after acting']]) {
    it(`${when}: published exactly as off, recorded as { error: true }, one warning`, async () => {
      const off = await cronRun(STOP, JSON_B, 'off');
      strictMocks.throwOnCall = call;
      const broken = await cronRun(STOP, JSON_B);
      expect(published(broken.row)).toEqual(published(off.row));
      expect(verifierOf(broken.row)).toEqual(verifierOf(off.row));
      expect(broken.row.verifier.strict).toEqual({ mode: 'enforce', error: true });
      expect(broken.summary).toEqual(off.summary);
      expect(broken.body).toEqual(off.body);
      expect(broken.logs).toEqual([...off.logs, ['warn', 'brief strict check failed:', 'strict check broke']]);
    });
  }
});

describe('g) after acting, the brief left does not pass both checks again', () => {
  it('an acting code still flags it (the headline’s ground stop left with the item): the template brief', async () => {
    // Without the ground-stop item, the headline's "ground stop" has no fact of that kind for Newark.
    const json = brief('A ground stop is holding flights into Newark.', [WRONG_KIND_ITEM, EWR_ITEM]);
    const off = await cronRun(STOP, json, 'off');
    expect(off.row.source).toBe('model');
    const run = await cronRun(STOP, json);
    expect(published(run.row)).toEqual({ ...buildTemplateBrief(factsOf(STOP)), source: 'template', template_reason: 'strict_recheck_failed' });
    expect(run.row.verifier).toEqual(expect.objectContaining({
      itemsKept: 0,
      dropped: [
        { index: 0, text: WRONG_KIND_ITEM.text, fact_ids: GS, reasons: ['strict:program_kind'] },
        { index: 1, text: EWR_ITEM.text, fact_ids: EWR_ITEM.fact_ids, reasons: ['strict_recheck_failed'] },
      ],
      fallback: 'strict_recheck_failed',
    }));
    expect(run.row.verifier.strict).toEqual({
      mode: 'enforce', wouldDrop: 1, reasons: [{ where: 'items[0]', code: 'program_kind' }],
      acted: { headline: null, items: [0], note: false, fellBack: true },
    });
    expect(run.summary).toEqual(expect.objectContaining({ source: 'template', templateReason: 'strict_recheck_failed' }));
  });

  it('today’s verifier would change it (the headline’s cause left with the item): the template brief', async () => {
    const json = brief(STOP_HEADLINE, [WRONG_KIND_ITEM, EWR_ITEM]);
    const facts = factsOf(STOP);
    // What today's verifier makes of the brief left: a different headline.
    const left = verifyBrief({ headline: STOP_HEADLINE, tone: 'disrupted', items: [EWR_ITEM], traveler_note: null }, facts);
    expect(left.ok).toBe(true);
    expect(left.report.headline.reasons).toEqual(['cause_not_in_facts:Thunderstorms']);
    const run = await cronRun(STOP, json);
    expect(published(run.row)).toEqual({ ...buildTemplateBrief(facts), source: 'template', template_reason: 'strict_recheck_failed' });
    expect(run.row.verifier.strict.acted).toEqual({ headline: null, items: [0], note: false, fellBack: true });
  });
});

describe('h) a flagged traveler note', () => {
  const NOTE = item('If you are flying to Newark, expect delays averaging 54 minutes.', ['faa.active.EWR.gs', 'faa.active.LGA.gdp']);
  const JSON_H = brief(STOP_HEADLINE, [GS_ITEM, EWR_ITEM], NOTE);

  it('is removed, as the verifier removes one, and nothing else changes', async () => {
    const off = await cronRun(STOP, JSON_H, 'off');
    expect(off.row.traveler_note).toEqual(NOTE);
    const run = await cronRun(STOP, JSON_H);
    expect(published(run.row)).toEqual({ ...published(off.row), traveler_note: null });
    expect(verifierOf(run.row)).toEqual({ ...verifierOf(off.row), travelerNote: { status: 'dropped', reasons: ['strict:figure_wrong_airport'] } });
    expect(run.row.verifier.strict).toEqual({
      mode: 'enforce', wouldDrop: 1, reasons: [{ where: 'traveler_note', code: 'figure_wrong_airport' }],
      acted: { headline: null, items: [], note: true, fellBack: false },
    });
    expect(run.summary).toEqual(off.summary);
    // The note was the only sentence citing LaGuardia's program, so that fact is no longer served.
    expect(run.body).toEqual({
      ...off.body, brief: { ...off.body.brief, traveler_note: null }, facts: off.body.facts.filter((f) => f.id !== 'faa.active.LGA.gdp'),
    });
    expect(run.logs).toEqual(off.logs);
  });
});

describe('template briefs are never changed', () => {
  it('a template brief the check flags is published as off, the flags recorded with nothing acted', async () => {
    // The check reads a template brief too, and flags none of the fixtures' (tests/brief-strict.test.js):
    // made to flag every sentence here.
    process.env.BRIEF_GENERATION = 'off';
    const facts = factsOf(STOP);
    const template = buildTemplateBrief(facts);
    const off = await cronRun(STOP, null, 'off');
    expect(published(off.row)).toEqual({ ...template, source: 'template', template_reason: 'generation_disabled' });
    const flags = [{ where: 'headline', code: 'program_kind' }, ...template.items.map((_, i) => ({ where: `items[${i}]`, code: 'figure_wrong_airport' })), { where: 'traveler_note', code: 'yesterday_as_now' }];
    strictMocks.override = () => ({ wouldDrop: flags.length, reasons: flags });
    const run = await cronRun(STOP, null);
    expect(published(run.row)).toEqual(published(off.row));
    expect(verifierOf(run.row)).toEqual(verifierOf(off.row));
    expect(run.summary).toEqual(off.summary);
    expect(run.logs).toEqual(off.logs);
    expect(run.row.verifier.strict).toEqual({ mode: 'enforce', wouldDrop: flags.length, reasons: flags, acted: NOTHING_ACTED });
  });
});
