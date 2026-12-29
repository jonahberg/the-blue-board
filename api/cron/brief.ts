// Vercel Cron Job: the ops brief ("Right now" at the top of the Live tab).
// Config in vercel.json: { "path": "/api/cron/brief", "schedule": "*/10 * * * *" }, maxDuration 120
// (worst case: /api/irops cold 25 s + two radio calls 16 s + the model 45 s + Supabase).
//
// One generation serves every visitor; nothing is generated per request. Each run:
//   1. Collects the facts from what the site already has (api/_brief-collect.ts: the site's own
//      CDN-cached endpoints plus one airborne_samples read, and the flight_history schedule counts
//      when far fewer flights are flying than usual — zero new upstream spend).
//   2. Publishes nothing unless BOTH /api/irops and /api/faa answered and at least three hubs carry
//      an on-time reading: a calm brief written without the FAA picture, or without on-time
//      evidence, would be a lie.
//   3. Hashes the material facts (jitter-rounded). Same hash as the latest brief, that brief under
//      60 minutes old and its stored tone still the tone these facts compute → no new brief; the run
//      only stamps `checked_at` so the read endpoint can tell "re-confirmed" from "stale". (A tone
//      that no longer matches only happens when the tone rule itself changed, as on Nov 22 2026, when
//      one hub's trouble stopped being a watch: the brief is rewritten then, not up to an hour later.)
//   4. Otherwise asks the model (api/_brief-model.ts), after the brief's own daily spend cap
//      (feature_spend_daily, BRIEF_DAILY_USD_CAP, default $0.50) says it may.
//   5. Verifies the model's brief against the facts (src/lib/brief-verify.js). Invalid JSON, a failed
//      call, the cap, the switch, or no surviving item → the template brief (src/lib/brief-template.js).
//   5a. Runs the stricter second check (src/lib/brief-strict.js: each figure with its own airport, a
//      program's kind and state, yesterday's figure as yesterday's) on the brief about to be published,
//      and records what it flags in the verifier report (`verifier.strict`). By default it also acts on
//      a model brief (src/lib/brief-strict-act.js): an item or traveler note flagged by an acting code
//      (yesterday_as_now, figure_wrong_airport, program_kind; never program_state) is removed, a flagged
//      headline becomes the template's, and with no item left, or when the brief left fails either
//      check again, the template brief is published. A template brief is never changed. The record
//      keeps what was flagged before acting and says what was done (`acted`); `itemsKept` and
//      `dropped` count the brief as published (BRIEF_STRICT_CHECK below).
//   6. Stores the brief with its facts, hash, tone, source, model, tokens, cost and the verifier's
//      report (ops_briefs), and once an hour deletes briefs older than 90 days in bounded batches.
//
// SWITCHES (off-words: 0 / off / false / no):
//   BRIEF_CRON=off        the whole cron no-ops (200).
//   BRIEF_GENERATION=off  no model calls; template briefs continue.
//   BRIEF_DAILY_USD_CAP   the brief's own daily ceiling in USD (default 0.50; an explicit 0 = no model calls),
//                         never more than AI_DAILY_USD_CAP (the site's ceiling, default 5).
//   BRIEF_STRICT_CHECK    the stricter second check (step 5a). `off`: it does not run and nothing is
//                         recorded. `shadow`: it records what it flags in `verifier.strict` and changes
//                         nothing published. Unset, or any other value (0, false and no included): it
//                         acts (`mode: 'enforce'`). A throw inside it publishes as `off`, with one warning.
//   ENHANCED_RADAR_ENABLED=1  adds air traffic control radio facts for hubs under a ground stop or
//                         ground delay program (api/_radio-status.ts; paid, capped, OFF by default).

import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '../_types.js';
import { isAuthorizedCronRequest } from '../_cron-auth.js';
import { getSupabaseAdmin } from '../_schedule-snapshots.js';
import { collectBriefSources, type CollectedSources } from '../_brief-collect.js';
import { claudeApiKey } from '../_claude-client.js';
import { cleanupOldBriefs, insertBrief, loadLatestBrief, touchBriefChecked, type BriefRow, type LatestBriefMeta } from '../_brief-store.js';
import {
  BRIEF_DEFAULT_DAILY_CAP_USD,
  BRIEF_FEATURE,
  briefDailyCapUsd,
  getFeatureSpendForDay,
  recordFeatureSpend,
  utcDay,
} from '../_feature-spend.js';
import { generateBriefWithModel, type BriefModelResult } from '../_brief-model.js';
import { BRIEF_MIN_HUB_READINGS, buildBriefFacts, computeTone, hubReadingCount, materialKey } from '../../src/lib/brief-facts.js';
import { stampBoardExpiry } from '../../src/lib/brief-boards.js';
import { buildTemplateBrief } from '../../src/lib/brief-template.js';
import { verifyBrief } from '../../src/lib/brief-verify.js';
import { strictCheckBrief } from '../../src/lib/brief-strict.js';
import { actOnStrictCheck, reportAfterActing } from '../../src/lib/brief-strict-act.js';
import { briefWorstCaseCostUsd, buildBriefRequest } from '../../src/lib/brief-prompt.js';

// The brief's feature key, default and ceiling live with the site's ceiling (api/_feature-spend.ts);
// re-exported so existing imports from this module keep working.
export { BRIEF_DEFAULT_DAILY_CAP_USD, BRIEF_FEATURE, briefDailyCapUsd };
export const BRIEF_CRON_INTERVAL_MS = 10 * 60 * 1000;
/** A brief whose material facts are unchanged is reused for up to this long. */
export const BRIEF_REUSE_MAX_AGE_MS = 60 * 60 * 1000;
/** Template reasons worth retrying on the next run even when the facts have not changed. */
const TRANSIENT_FAILURES = new Set(['model_error', 'model_timeout', 'model_rate_limited']);

function switchOff(name: string): boolean {
  const v = String(process.env[name] ?? '').trim().toLowerCase();
  return v === '0' || v === 'off' || v === 'false' || v === 'no';
}

export function briefCronEnabled(): boolean { return !switchOff('BRIEF_CRON'); }
export function briefGenerationEnabled(): boolean { return !switchOff('BRIEF_GENERATION'); }

export function factsHash(facts: any[], freshness?: CollectedSources['boardFreshness']): string {
  const hash = createHash('sha256').update(materialKey(facts));
  // Healthy hub changes are normally immaterial. A seven-hub summary still
  // cannot be re-confirmed after one of its source boards has expired.
  if (freshness) hash.update(JSON.stringify([freshness.excluded, [...freshness.deadlines], freshness.readingHubs]));
  return hash.digest('hex');
}

export type BriefCronDeps = {
  nowMs?: number;
  collect?: () => Promise<CollectedSources>;
  generate?: (facts: any[], nowMs: number) => Promise<BriefModelResult>;
  /** Extra facts from optional sources; defaults to Enhanced Radar radio when ENHANCED_RADAR_ENABLED=1. */
  extraFacts?: (collected: CollectedSources, facts: any[], nowMs: number) => Promise<{ facts: any[]; report?: unknown }>;
};

/** Enhanced Radar is OFF unless this is exactly "1". Checked here, before the module is even imported. */
export function enhancedRadarSwitchOn(): boolean {
  return process.env.ENHANCED_RADAR_ENABLED === '1';
}

/**
 * Radio facts (api/_radio-status.ts), loaded by dynamic import only when the switch is on: with it
 * off, the paid client's module is never loaded, let alone called.
 */
async function radioExtraFacts(collected: CollectedSources, _facts: any[], nowMs: number): Promise<{ facts: any[]; report?: unknown }> {
  if (!enhancedRadarSwitchOn()) return { facts: [] };
  const { collectRadioFacts } = await import('../_radio-status.js');
  return collectRadioFacts(collected.faa, nowMs);
}

export type BriefStrictMode = 'enforce' | 'shadow' | 'off';

/** BRIEF_STRICT_CHECK, read once per run: `off`, `shadow` (record only), or `enforce` (act) for any other value or none. */
export function briefStrictMode(): BriefStrictMode {
  const v = String(process.env.BRIEF_STRICT_CHECK ?? '').trim().toLowerCase();
  return v === 'off' ? 'off' : v === 'shadow' ? 'shadow' : 'enforce';
}

/** What acting did when it did nothing: a template brief, or a model brief no acting code flags. */
const NOTHING_ACTED = Object.freeze({ headline: null, items: [], note: false, fellBack: false });

function strictCheckFailed(e: any): void {
  console.warn('brief strict check failed:', String(e?.message || e).slice(0, 200));
}

/**
 * What the stricter second check (src/lib/brief-strict.js) flags in the brief about to be published,
 * as it is stored (`verifier.strict`: how many sentences it flags, and where and why, never the
 * text), when nothing acts on it: `shadow`, or a template brief under `enforce` (with nothing
 * `acted`). A throw inside it is logged once and recorded as `{ mode, error: true }`.
 */
function strictRecord(brief: ReturnType<typeof buildTemplateBrief>, facts: any[], mode: BriefStrictMode): Record<string, unknown> {
  try {
    const result = strictCheckBrief(brief, facts);
    return { mode, wouldDrop: result.wouldDrop, reasons: result.reasons, ...(mode === 'enforce' ? { acted: NOTHING_ACTED } : {}) };
  } catch (e: any) {
    strictCheckFailed(e);
    return { mode, error: true };
  }
}

export type BriefCronSummary = Record<string, unknown> & { status: string };

/** Why the model may not be asked this run, or null when it may. */
async function generationBlock(request: ReturnType<typeof buildBriefRequest>, nowMs: number): Promise<string | null> {
  if (!briefGenerationEnabled()) return 'generation_disabled';
  if (!claudeApiKey()) return 'no_api_key';
  const cap = briefDailyCapUsd();
  if (cap <= 0) return 'spend_cap';
  const spent = await getFeatureSpendForDay(BRIEF_FEATURE, utcDay(nowMs));
  if (!spent.ok) return 'spend_unreadable';
  // Leave headroom for this call's worst case, so the cap is a ceiling and not a target.
  if (spent.usd + briefWorstCaseCostUsd(request) > cap) return 'spend_cap';
  return null;
}

export async function runBriefCron(deps: BriefCronDeps = {}): Promise<BriefCronSummary> {
  const nowMs = deps.nowMs ?? Date.now();
  if (!briefCronEnabled()) return { status: 'disabled' };

  const supabase = await getSupabaseAdmin();
  if (!supabase) return { status: 'unconfigured', reason: 'supabase not configured' };

  const collected = await (deps.collect ?? (() => collectBriefSources({ nowMs })))();
  if (!collected.irops || !collected.faa) {
    return { status: 'skipped', reason: 'required source missing (irops and faa are both required)', errors: collected.errors };
  }

  const { boardFreshness } = collected;
  let { facts, collection } = buildBriefFacts(collected, { nowMs });
  // Before anything optional (or paid) runs: no on-time evidence, no brief.
  const readings = hubReadingCount(collection);
  if (readings < BRIEF_MIN_HUB_READINGS) {
    return { status: 'skipped', reason: `${readings} hub on-time reading(s); ${BRIEF_MIN_HUB_READINGS} are needed`, skipped: collection.skipped, errors: collected.errors };
  }
  const extra = await (deps.extraFacts ?? radioExtraFacts)(collected, facts, nowMs).catch((e: any) => {
    console.warn('brief extra facts failed:', e?.message || e);
    return { facts: [] as any[], report: { error: String(e?.message || e).slice(0, 200) } };
  });
  if (extra.facts.length) ({ facts, collection } = buildBriefFacts({ ...collected, extraFacts: extra.facts }, { nowMs }));
  const collectionReport: Record<string, unknown> = { ...collection, errors: collected.errors };
  if (boardFreshness) collectionReport.excludedBoards = boardFreshness.excluded;
  if (extra.report !== undefined) collectionReport.radio = extra.report;
  const hash = factsHash(facts, boardFreshness);

  const latest = await loadLatestBrief<LatestBriefMeta>('id, generated_at, checked_at, facts_hash, source, template_reason, tone');
  if (!latest.ok) return { status: latest.reason === 'table missing' ? 'unconfigured' : 'error', reason: latest.reason };

  const prev = latest.value;
  if (prev && prev.facts_hash === hash) {
    const ageMs = nowMs - Date.parse(prev.generated_at);
    const retryTransient = prev.source === 'template' && TRANSIENT_FAILURES.has(String(prev.template_reason))
      && briefGenerationEnabled() && Boolean(claudeApiKey());
    // The tone is a function of the material facts, so it differs on the same hash only after the
    // tone rule changed in a deploy: then the stored brief is not reused (step 3 above).
    const toneStale = typeof prev.tone === 'string' && prev.tone !== computeTone(facts);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < BRIEF_REUSE_MAX_AGE_MS && !retryTransient && !toneStale) {
      const touched = typeof prev.id === 'number' ? await touchBriefChecked(prev.id, new Date(nowMs).toISOString()) : false;
      return { status: 'unchanged', briefId: prev.id ?? null, ageMin: Math.round(ageMs / 60000), checkedAtUpdated: touched, factCount: facts.length };
    }
  }

  const request = buildBriefRequest(facts, nowMs);
  let modelResult: BriefModelResult | null = null;
  let verification: ReturnType<typeof verifyBrief> | null = null;
  let templateReason: string | null = await generationBlock(request, nowMs);

  if (!templateReason) {
    modelResult = await (deps.generate ?? generateBriefWithModel)(facts, nowMs);
    if (modelResult.costUsd > 0) {
      await recordFeatureSpend(BRIEF_FEATURE, {
        usd: modelResult.costUsd, calls: 1, inputTokens: modelResult.inputTokens ?? 0, outputTokens: modelResult.outputTokens ?? 0,
      }, utcDay(nowMs));
    }
    if (modelResult.failure) templateReason = modelResult.failure;
    else {
      verification = verifyBrief(modelResult.json, facts);
      if (!verification.ok) templateReason = verification.report.shapeErrors ? 'invalid_shape' : 'no_items_survived';
    }
  }

  // The stricter second check acts on a verified model brief (step 5a above); a throw inside it
  // publishes as `off`. A template brief is only checked and recorded, below.
  const strictMode = briefStrictMode();
  let acting: ReturnType<typeof actOnStrictCheck> | null = null;
  let strictError = false;
  if (strictMode === 'enforce' && !templateReason && verification?.ok && verification.brief) {
    try {
      acting = actOnStrictCheck(verification.brief, facts);
      if (acting.fallback) templateReason = acting.fallback;
    } catch (e: any) {
      strictCheckFailed(e);
      strictError = true;
    }
  }

  const useModel = !templateReason && verification?.ok && verification.brief;
  const brief = useModel ? (acting ? acting.brief : verification!.brief!) : buildTemplateBrief(facts);
  const verifierReport: Record<string, unknown> = verification ? { ...(acting ? reportAfterActing(verification.report, acting) : verification.report) } : {};
  if (!useModel) {
    verifierReport.fallback = templateReason;
    // The template is grounded by construction; check anyway, so a regression is visible in the row.
    const selfCheck = verifyBrief({ headline: brief.headline, tone: brief.tone, items: brief.items, traveler_note: brief.traveler_note }, facts);
    verifierReport.templateCheck = { itemsKept: selfCheck.report.itemsKept, dropped: selfCheck.report.dropped, headline: selfCheck.report.headline.status };
    if (selfCheck.report.dropped.length || selfCheck.report.headline.status !== 'kept') {
      console.error('brief template failed its own verification:', JSON.stringify(verifierReport.templateCheck).slice(0, 500));
    }
  }
  if (modelResult) {
    verifierReport.model = { stopReason: modelResult.stopReason, elapsedMs: modelResult.elapsedMs, failure: modelResult.failure, detail: modelResult.detail };
  }
  // The stricter second check (step 5a above), recorded with the report: what it flagged in the model's
  // brief before acting and what was done, or what it flags in the brief published.
  if (strictMode !== 'off') verifierReport.strict = acting ? { mode: strictMode, wouldDrop: acting.check.wouldDrop, reasons: acting.check.reasons, acted: acting.acted } : strictError ? { mode: strictMode, error: true } : strictRecord(brief, facts, strictMode);

  const nowIso = new Date(nowMs).toISOString();
  const row: BriefRow = {
    generated_at: nowIso,
    checked_at: nowIso,
    source: useModel ? 'model' : 'template',
    template_reason: useModel ? null : templateReason,
    tone: brief.tone,
    headline: brief.headline,
    items: brief.items,
    traveler_note: brief.traveler_note,
    headline_fact_ids: brief.headline_fact_ids || [],
    facts: boardFreshness ? stampBoardExpiry(facts, boardFreshness.deadlines, boardFreshness.readingHubs) : facts,
    facts_hash: hash,
    model: modelResult ? modelResult.modelId : null,
    input_tokens: modelResult?.inputTokens ?? null,
    output_tokens: modelResult?.outputTokens ?? null,
    cost_usd: modelResult ? modelResult.costUsd : null,
    verifier: verifierReport,
    collection: collectionReport,
  };
  const stored = await insertBrief(row);
  if (!stored.ok) return { status: stored.reason === 'table missing' ? 'unconfigured' : 'error', reason: stored.reason };

  // Retention, once an hour (the first run after the top of the hour).
  let cleanup: { deleted: number; capReached: boolean } | null = null;
  let radioCleanup: { deleted: number; capReached: boolean } | null = null;
  if (nowMs % (60 * 60 * 1000) < BRIEF_CRON_INTERVAL_MS) {
    cleanup = await cleanupOldBriefs(nowMs);
    if (enhancedRadarSwitchOn()) radioCleanup = await cleanupOldBriefs(nowMs, 'radio_airport_status', 'requested_at');
  }

  return {
    status: 'published',
    briefId: stored.value,
    source: row.source,
    templateReason: row.template_reason,
    tone: row.tone,
    headline: row.headline,
    factCount: facts.length,
    itemsIn: verification?.report.itemsIn ?? null,
    itemsKept: row.items.length,
    // As stored: with the stricter check's removals when it acted.
    dropped: verification ? (verifierReport.dropped as Array<{ index: number; reasons: string[] }>).map((d) => ({ index: d.index, reasons: d.reasons })) : [],
    model: modelResult ? modelResult.modelId : null,
    costUsd: row.cost_usd,
    cleanup,
    ...(radioCleanup ? { radioCleanup } : {}),
    ...(extra.report !== undefined ? { radio: extra.report } : {}),
    errors: collected.errors,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!isAuthorizedCronRequest(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const summary = await runBriefCron();
    console.log('brief run:', JSON.stringify(summary).slice(0, 2000));
    return res.status(summary.status === 'error' ? 500 : 200).json(summary);
  } catch (e: any) {
    console.error('brief cron error:', e?.message || e);
    return res.status(500).json({ status: 'error', reason: 'internal error' });
  }
}
