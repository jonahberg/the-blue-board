// Cross-instance daily spend per metered feature (sql/022 feature_spend_daily + increment_feature_spend),
// and the site's daily ceiling on model spend.
//
// Model calls (the brief and the delay explanation) go straight to the Claude API, which has no
// daily ceiling of its own, so the ceiling lives here: AI_DAILY_USD_CAP (default $5 per UTC day) for
// the whole site. The brief's share (BRIEF_DAILY_USD_CAP, never more than the site's) is set aside
// first and the delay explanation gets what is left. Each feature therefore has its own ceiling, the
// delay explanation can never starve the brief, and while this count can be read the two together
// cannot pass AI_DAILY_USD_CAP (bar the last call in flight).
// Each feature books its spend here under its own key and checks its own ceiling before every call.
// The pattern is api/_cost-state.ts's AeroDataBox counter (sql/009), generalised by feature.
//
// FAIL CLOSED (the brief): unlike the AeroDataBox counter (which degrades to per-instance accounting
// so boards keep loading), the brief does not spend when it cannot read its counter. It then
// publishes its template; nothing a visitor needs is lost. The delay explanation instead falls back
// to a per-instance count with a smaller per-instance allowance (see api/delay-explain.ts).

import { getSupabaseAdmin } from './_schedule-snapshots.js';

export const FEATURE_SPEND_TABLE = 'feature_spend_daily';
export const FEATURE_SPEND_RPC = 'increment_feature_spend';

/** The env var holding the whole site's model spend ceiling for one UTC day (USD). */
export const MODEL_DAILY_CAP_ENV = 'AI_DAILY_USD_CAP';
export const MODEL_DEFAULT_DAILY_CAP_USD = 5;
/** The env var holding the brief's own share of that ceiling (USD). */
export const BRIEF_DAILY_CAP_ENV = 'BRIEF_DAILY_USD_CAP';
export const BRIEF_DEFAULT_DAILY_CAP_USD = 0.5;
/** The `feature` keys in feature_spend_daily. */
export const BRIEF_FEATURE = 'brief';
export const DELAY_EXPLAIN_FEATURE = 'delay-explain';

export function utcDay(ms: number = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

let warnedSchemaMissing = false;

/** Postgres undefined_table / undefined_function, or PostgREST's schema-cache misses. */
export function isMissingSpendSchema(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  if (code === '42P01' || code === '42883' || code === 'PGRST202' || code === 'PGRST205') return true;
  return /(feature_spend_daily|increment_feature_spend)/i.test(String(error.message || ''))
    && /(does not exist|could not find|schema cache)/i.test(String(error.message || ''));
}

function logSpendError(op: string, error: any): void {
  if (isMissingSpendSchema(error)) {
    if (!warnedSchemaMissing) {
      warnedSchemaMissing = true;
      console.error('sql/022_ops_brief.sql is NOT applied — feature_spend_daily is missing, so the brief stays switched off (fail closed) and the delay explanation counts its spend per instance only. Apply it via the Supabase SQL editor.');
    }
    return;
  }
  console.error(`feature-spend ${op} failed:`, error?.message || error);
}

/**
 * A USD cap from an env var. Unset or garbage falls back to the default; an explicit 0 is a kill
 * switch and is honoured (house rule, api/_cost-state.ts getAdbDailyUnitBudget).
 */
export function readUsdCap(envName: string, fallback: number): number {
  const raw = process.env[envName];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** The whole site's model spend ceiling for one UTC day (USD). An explicit 0 stops every model call. */
export function modelDailyCapUsd(): number {
  return readUsdCap(MODEL_DAILY_CAP_ENV, MODEL_DEFAULT_DAILY_CAP_USD);
}

/** The brief's own ceiling, never more than the site's. */
export function briefDailyCapUsd(): number {
  return Math.min(readUsdCap(BRIEF_DAILY_CAP_ENV, BRIEF_DEFAULT_DAILY_CAP_USD), modelDailyCapUsd());
}

/**
 * What is left of the site's ceiling once the brief's share is set aside: the delay explanation's
 * ceiling. It can never take the brief's share, and the two together never pass the site's.
 */
export function delayExplainDailyCapUsd(): number {
  return Math.max(0, modelDailyCapUsd() - briefDailyCapUsd());
}

export type SpendRead = { ok: true; usd: number } | { ok: false; reason: string };

/**
 * Today's (UTC) spend for one feature. Never throws; `ok: false` means "could not read": the brief
 * then does not spend, and the delay explanation falls back to its per-instance count.
 */
export async function getFeatureSpendForDay(feature: string, day: string = utcDay()): Promise<SpendRead> {
  try {
    const supabase = await getSupabaseAdmin();
    if (!supabase || typeof supabase.from !== 'function') return { ok: false, reason: 'unconfigured' };
    const { data, error } = await supabase
      .from(FEATURE_SPEND_TABLE)
      .select('usd')
      .eq('feature', feature)
      .eq('day', day)
      .limit(1);
    if (error) {
      logSpendError('read', error);
      return { ok: false, reason: isMissingSpendSchema(error) ? 'table missing' : 'read failed' };
    }
    const usd = Number((data as Array<{ usd: number | string }> | null)?.[0]?.usd ?? 0);
    return Number.isFinite(usd) ? { ok: true, usd } : { ok: false, reason: 'bad value' };
  } catch (e: any) {
    console.error('feature-spend read threw:', e?.message || e);
    return { ok: false, reason: 'read threw' };
  }
}

/** Sum of a feature's spend from `sinceDay` (inclusive) to today — the monthly guard reads this. */
export async function getFeatureSpendSince(feature: string, sinceDay: string): Promise<SpendRead> {
  try {
    const supabase = await getSupabaseAdmin();
    if (!supabase || typeof supabase.from !== 'function') return { ok: false, reason: 'unconfigured' };
    const { data, error } = await supabase
      .from(FEATURE_SPEND_TABLE)
      .select('usd')
      .eq('feature', feature)
      .gte('day', sinceDay)
      .limit(400);
    if (error) {
      logSpendError('read', error);
      return { ok: false, reason: isMissingSpendSchema(error) ? 'table missing' : 'read failed' };
    }
    let usd = 0;
    for (const row of (data as Array<{ usd: number | string }> | null) || []) {
      const n = Number(row.usd);
      if (!Number.isFinite(n)) return { ok: false, reason: 'bad value' };
      usd += n;
    }
    return { ok: true, usd };
  } catch (e: any) {
    console.error('feature-spend read threw:', e?.message || e);
    return { ok: false, reason: 'read threw' };
  }
}

export type SpendEntry = { usd: number; calls?: number; inputTokens?: number; outputTokens?: number };

/**
 * Book spend atomically (increment_feature_spend). Returns the new daily total when the write landed,
 * or null. Never throws.
 */
export async function recordFeatureSpend(feature: string, entry: SpendEntry, day: string = utcDay()): Promise<number | null> {
  const usd = Number(entry.usd);
  if (!Number.isFinite(usd) || usd < 0) return null;
  try {
    const supabase = await getSupabaseAdmin();
    if (!supabase || typeof supabase.rpc !== 'function') return null;
    const { data, error } = await supabase.rpc(FEATURE_SPEND_RPC, {
      p_feature: feature,
      p_day: day,
      p_usd: usd,
      p_calls: Math.max(0, Math.round(Number(entry.calls ?? 1)) || 0),
      p_input_tokens: Math.max(0, Math.round(Number(entry.inputTokens ?? 0)) || 0),
      p_output_tokens: Math.max(0, Math.round(Number(entry.outputTokens ?? 0)) || 0),
    });
    if (error) {
      logSpendError('increment', error);
      return null;
    }
    const total = Number(data);
    return Number.isFinite(total) ? total : null;
  } catch (e: any) {
    console.error('feature-spend increment threw:', e?.message || e);
    return null;
  }
}

export function __resetFeatureSpendForTests(): void {
  warnedSchemaMissing = false;
}
