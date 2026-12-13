import type Anthropic from '@anthropic-ai/sdk';
import { waitUntil } from '@vercel/functions';
import type { VercelRequest, VercelResponse } from './_types.js';
import { createRateLimiter } from './_rate-limit.js';
import { CacheStore } from './_cache.js';
import { withinBudget } from './_bounded.js';
import { claudeApiKey, newClaudeClient } from './_claude-client.js';
import {
  DELAY_EXPLAIN_FEATURE,
  delayExplainDailyCapUsd,
  getFeatureSpendForDay,
  recordFeatureSpend,
  utcDay,
  type SpendRead,
} from './_feature-spend.js';
import { isBillingMessage, isOwnSpendLimitError, isSpendLimitError, mayHaveBeenBilled } from './_model-errors.js';
import { DELAY_EXPLAIN_FACTS_VERSION, renderDelayExplainSheet } from '../src/lib/delay-explain-facts.js';
import { DELAY_EXPLAIN_SYSTEM_PROMPT } from '../src/lib/delay-explain-prompt.js';
import {
  DELAY_EXPLAIN_MAX_TOKENS,
  DELAY_EXPLAIN_MODEL_EFFORT,
  DELAY_EXPLAIN_MODEL_ID,
  DELAY_EXPLAIN_THINKING,
  delayExplainCostUsd,
  delayExplainWorstCaseCostUsd,
  numbersNotInSource,
  readDelayExplainReply,
} from '../src/lib/delay-explain-reply.js';

const isRateLimited = createRateLimiter('delay-explain', 20);

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) {
    // The Claude API (api/_claude-client.ts), with the SDK's default retries: a visitor is waiting,
    // so one transient failure is worth a second try inside the request's deadline.
    client = newClaudeClient();
  }
  return client;
}

const cache = new CacheStore<string>('delay-explain', { maxSize: 200, defaultTTL: 5 * 60 * 1000 });
// Answers to the fact sheet live in a store of their own, so a fact-sheet request and a legacy
// request can never share an entry: the legacy key starts with the caller's `flight`, which could
// spell anything the fact-sheet key starts with.
const factsCache = new CacheStore<string>('delay-explain-facts', { maxSize: 200, defaultTTL: 5 * 60 * 1000 });

// Calm, non-alarming copy the modal renders as plain text (frontend shows `explanation` verbatim
// in the normal `.delay-explain-text` style on a 200; only non-2xx shows the ⚠️ error styling).
// The risk score + contributing factors stay visible regardless, so this degrades gracefully.
const AI_UNAVAILABLE_MSG =
  'AI delay analysis is temporarily unavailable. The risk score and contributing factors shown above still reflect current conditions.';

// Circuit breaker for account-level outages (a billing problem, a reached spend limit, a lost
// permission, this route's own daily ceiling). Such a rejection bills no tokens, but without this
// every "Explain Delay Risk" click would re-hit the API and log a fresh error — a daily error-feed
// flood for zero benefit. One such failure opens the circuit for a cooldown; while open we
// short-circuit to the graceful 200 without calling Anthropic. Per-instance (matches the rest of
// this codebase's serverless state model); a cold instance simply tries once.
const AI_UNAVAILABLE_COOLDOWN_MS = 5 * 60 * 1000;
let aiUnavailableUntil = 0;

// One place to open the circuit, so the ACCOUNT-level failures that share it (a 402 billing error, a
// monthly spend limit's 429, a 400 for billing or for a spend limit the owner set, an account-level
// 403, the daily ceiling below) cannot drift apart in cooldown length or in what they log. `reason`
// is the only thing that varies.
function openAiCircuit(reason: string): void {
  aiUnavailableUntil = Date.now() + AI_UNAVAILABLE_COOLDOWN_MS;
  console.warn(`Delay explain: ${reason} — AI-unavailable circuit open ${AI_UNAVAILABLE_COOLDOWN_MS / 1000}s`);
}

/**
 * Test helper: close the AI-unavailable circuit and drop the explanation cache so module state does
 * not leak between tests (repo convention: __resetRateLimitersForTests, __resetFeedStateForTests).
 * Without this seam, tests that trip the circuit had to be ordered last or re-import the module.
 * Production never calls it.
 */
export function __resetDelayExplainForTests(): void {
  aiUnavailableUntil = 0;
  cache.clear();
  factsCache.clear();
  // The SDK client is a lazy singleton; drop it so a test can observe how it is constructed.
  client = null;
  localSpend = { day: '', usd: 0 };
}

// ── The daily spend ceiling ──
// The Claude API has no daily ceiling of its own, so before every model call this route checks its
// share of the site's (delayExplainDailyCapUsd() in api/_feature-spend.ts: AI_DAILY_USD_CAP less the
// brief's share) against the count every instance shares (feature_spend_daily, key 'delay-explain'),
// leaving room for the call's worst case, and books each call's cost afterwards.
//
// When the shared count cannot be read (Supabase unconfigured, slow or failing), the explanation
// keeps working against this instance's own count: the rule the AeroDataBox counter follows in
// api/_cost-state.ts. A count kept per instance cannot hold a ceiling across instances, so each
// instance then gets a much smaller allowance (UNCOUNTED_INSTANCE_CAP_USD): far above a normal day
// (the whole site spends cents), and it keeps a day without the database from multiplying the
// ceiling by the number of instances.
const SPEND_READ_BUDGET_MS = 1_000;
const SPEND_WRITE_BUDGET_MS = 1_500;
const UNCOUNTED_INSTANCE_CAP_USD = 0.5;

// One deadline for the model call, measured from the start of the request (vercel.json caps this
// function at maxDuration: 15): the count read (at most 1 s), the call (until 12.5 s) and the
// booking (at most 1.5 s) end by 14 s.
const MODEL_DEADLINE_MS = 12_500;
let localSpend = { day: '', usd: 0 };

/** This instance's spend for `day` (UTC), reset when the day changes. */
function localSpentUsd(day: string): number {
  if (localSpend.day !== day) localSpend = { day, usd: 0 };
  return localSpend.usd;
}

type SpendCheck = { blocked: false } | { blocked: true; reason: string };

/** Whether a call whose worst case is `worstCaseUsd` still fits under today's ceiling. */
async function checkDailySpend(day: string, worstCaseUsd: number): Promise<SpendCheck> {
  const shareUsd = delayExplainDailyCapUsd();
  if (shareUsd <= 0) return { blocked: true, reason: 'daily model spend cap is $0' };
  const read = await withinBudget<SpendRead>(
    getFeatureSpendForDay(DELAY_EXPLAIN_FEATURE, day),
    SPEND_READ_BUDGET_MS,
    { ok: false, reason: 'timeout' },
  );
  const localUsd = localSpentUsd(day);
  // The shared count can trail this instance's own bookings (they land in the background).
  const spentUsd = read.ok ? Math.max(read.usd, localUsd) : localUsd;
  const capUsd = read.ok ? shareUsd : Math.min(shareUsd, UNCOUNTED_INSTANCE_CAP_USD);
  if (spentUsd + worstCaseUsd <= capUsd) return { blocked: false };
  const count = read.ok ? 'shared count' : "this instance's count";
  return { blocked: true, reason: `daily model spend cap reached ($${spentUsd.toFixed(2)} of $${capUsd.toFixed(2)}, ${count})` };
}

/**
 * Book one call's cost: to this instance's count at once, and to the shared count in the background
 * (bounded, and handed to waitUntil so the response does not wait for it). Never throws.
 */
function bookSpend(day: string, usd: number, inputTokens: number, outputTokens: number): void {
  if (!(usd > 0)) return;
  try {
    localSpend = { day, usd: localSpentUsd(day) + usd };
    const task = withinBudget<number | null>(
      recordFeatureSpend(DELAY_EXPLAIN_FEATURE, { usd, calls: 1, inputTokens, outputTokens }, day).catch(() => null),
      SPEND_WRITE_BUDGET_MS,
      null,
    );
    try {
      waitUntil(task);
    } catch {
      /* no request context */
    }
  } catch (e: any) {
    console.warn(`Delay explain: spend not booked (${String(e?.message || e).slice(0, 200)})`);
  }
}

// Per-request input spend cap. Output is already bounded by DELAY_EXPLAIN_MAX_TOKENS; this bounds
// input so a crafted-but-origin-valid POST can't inflate prompt tokens. Each field is already
// truncated by sanitize(); this is a belt-and-suspenders ceiling on the assembled prompt.
const MAX_PROMPT_CHARS = 2400;

interface DelayContext {
  flight: string;
  route?: string;
  status?: string;
  riskLabel?: string;
  riskScore?: number;
  factors?: string[];
  otp?: string;
  weather?: string;
  destWeather?: string;
  faaStatus?: string;
  inbound?: string;
  hub?: string;
  irops?: string;
  hubTime?: string;
  connection?: string;
  /** The flight's own scheduled departure, hub-local ("Thu Oct 8, 08:20 local (tomorrow)"). */
  scheduled?: string;
  /**
   * Since v1.36.0: the values the fact sheet is rendered from (src/lib/delay-explain-facts.js
   * buildDelayExplainFacts). UNTRUSTED; renderDelayExplainSheet() checks every one.
   */
  facts?: unknown;
}

// Sanitize context fields: truncate to max length, strip instruction-like patterns
function sanitize(val: string | undefined, maxLen: number): string {
  if (!val || typeof val !== 'string') return '';
  return val.slice(0, maxLen).replace(/(\bignore\b.*\binstructions?\b|\bsystem\b.*\bprompt\b|\bforget\b.*\babove\b|\bact as\b|\byou are now\b)/gi, '[filtered]');
}

function getCacheKey(ctx: DelayContext): string {
  // Slice each field to the SAME length the prompt uses below (inbound/faaStatus 300, weather 200),
  // not shorter — a key truncated ahead of the prompt lets two contexts that share the truncated
  // prefix but diverge later collide, serving one flight's cached explanation to another (the F009
  // wrong-explanation class the connection key already guards against).
  const inboundKey = ctx.inbound ? ctx.inbound.slice(0, 300) : '';
  const weatherKey = (ctx.weather || '').slice(0, 200) + '|' + (ctx.destWeather || '').slice(0, 200);
  const faaKey = (ctx.faaStatus || '').slice(0, 300);
  // F009: connection is injected into the prompt (see `Passenger connection:` line below) but
  // was missing from the cache key — two different connections on the same flight/risk profile
  // would collide and serve one passenger's cached explanation to the other. Keep it short;
  // it's already truncated to 100 chars when used in the prompt.
  const connectionKey = (ctx.connection || '').slice(0, 100);
  // `scheduled` is in the prompt (the flight's own departure), so it is in the key: today's and
  // tomorrow's UA934 with the same factors must not share an explanation.
  const scheduledKey = String(ctx.scheduled || '').slice(0, 60);
  return `${ctx.flight}:${scheduledKey}:${ctx.route || ''}:${ctx.status || ''}:${ctx.riskScore}:${(ctx.factors || []).join(',')}:${ctx.otp || ''}:${ctx.hub || ''}:${ctx.irops || ''}:${inboundKey}:${weatherKey}:${faaKey}:${connectionKey}`;
}

// LEGACY: the system prompt for the line-per-field request that browsers on a build from before
// v1.36.0 still send (no `facts`, or facts the server cannot use). Unchanged in v1.36.0. This
// constant, legacyUserPrompt() and getCacheKey() can be deleted once those clients have aged out.
const LEGACY_DELAY_EXPLAIN_SYSTEM_PROMPT = `You are a senior flight operations analyst briefing for The Blue Board, a third-party United Airlines flight tracker. You are NOT United Airlines — never say "we" or "our" when referring to the airline.

CRITICAL RULE: You may ONLY discuss data that is explicitly provided in the user message below. Do NOT invent, assume, or speculate about information that is not present. Specifically:
- If no "Aircraft journey" line is provided, do NOT discuss inbound aircraft, turnaround times, rotations, or crew legality.
- If no "FAA status" line is provided, do NOT discuss FAA programs, ATC flow restrictions, or stated causes like weather/thunderstorms.
- If no "Origin weather" or "Destination weather" line is provided, do NOT discuss weather conditions, de-icing, thunderstorms, or visibility.
- If no "Hub disruption status" line is provided, do NOT discuss cancellation rates or IROPS.
- If no "Hub on-time performance" line is provided, do NOT cite OTP percentages.
- If no "Passenger connection" line is provided, do NOT discuss connections.
Never fabricate operational details. If the data is sparse, give a shorter analysis based only on what you can see.

OUTPUT CONTRACT. The reader is a traveler deciding what to do, often on a phone:
1. Sentence one is the verdict in plain words: whether to expect this flight to leave on time, and if not, roughly how late or what could go wrong. No jargon, no hedging.
2. Then at most two more sentences of evidence. Each must carry a specific number or fact from the provided data that the reader could not guess: a program's average delay, a gust speed, a turnaround buffer in minutes, a hub's on-time percentage. If you have no such fact, stop after sentence one.
3. A LOW-risk flight with nothing notable in the data gets ONE sentence of about 25 words, with no qualifier and no reminder that conditions can change.
4. Never state generic truths about how airports, hubs, evenings, peaks or delays work (for example "evening volume effects are always present at a major hub" or "supporting standard taxi and departure procedures"). If a sentence would be true of any flight, leave it out.
5. Contributing factors that are standing baselines, such as time-of-day cascade risk or a hub's volume baseline, are already listed under your text. Do not restate or explain them; mention time of day only when the data ties it to something specific.
6. Do not repeat the flight number, route, risk label or score; the reader sees them above your text.
7. At most 70 words. Plain text only — no markdown, no headers, no bold, no bullet points.

Evidence you may use — ONLY where that data is provided:
1. AIRCRAFT ROUTING (only if "Aircraft journey" data is present): delay propagation across segments. If the turnaround is tight, state the specific minutes. Mention de-icing only if freezing conditions are in the data.
2. FAA STATUS (only if "FAA status" data is present): the airport program or delay and its stated cause. If the FAA status says delays are due to weather or thunderstorms, treat that as authoritative network-level weather constraint.
3. WEATHER (only if weather data is present): say whether it bites at departure (taxi, de-icing, takeoff) or on arrival (holds, diversions), with the reading that matters. If FAA status cites weather but the METAR looks normal, say the operational impact is likely broader airspace/weather flow control rather than field conditions alone. SFO LIFR = single-stream runway ops (~50% capacity). EWR LIFR = crossing runway restrictions.
4. NETWORK HEALTH (only if OTP or disruption data is present): cite the number and what it means for this flight. Cancellation figures in "Hub disruption status" count confirmed cancellations only.
5. TIME-OF-DAY: Anchor time-of-day on the "Scheduled departure" line when it is present — that is when this flight operates. "Current local time at hub" is only the moment of the question: never describe the flight as operating at that time. If the scheduled departure is on a later day (e.g. "(tomorrow)"), say the flight has not operated yet and that today's conditions are not a forecast for it.
6. REPORTED DELAY: if a delay is already reported, the verdict leads with its size. Do not invent this aircraft's history.`;

/** LEGACY: the line-per-field user message, exactly as it was sent before v1.36.0. */
function legacyUserPrompt(ctx: DelayContext): string {
  // Build context prompt with aircraft journey chain
  // All fields sanitized to mitigate prompt injection via crafted POST bodies
  const flight = sanitize(ctx.flight, 20);
  const route = sanitize(ctx.route, 20);
  const status = sanitize(ctx.status, 30);
  const riskLabel = sanitize(ctx.riskLabel, 20);
  // F011: defense in depth — coerce a numeric string (e.g. a client that skipped its own
  // Number() conversion) before the typeof gate, instead of silently zeroing a real score.
  const riskScoreNum = typeof ctx.riskScore === 'number' ? ctx.riskScore : Number(ctx.riskScore);
  const riskScore = Number.isFinite(riskScoreNum) ? Math.max(0, Math.min(100, riskScoreNum)) : 0;

  const lines = [
    `Flight: ${flight} (${route || 'unknown route'})`,
    `Status: ${status || 'scheduled'}`,
    ...(ctx.scheduled ? [`Scheduled departure: ${sanitize(ctx.scheduled, 60)}`] : []),
    `Risk Level: ${riskLabel || 'LOW'} (score ${riskScore}/100)`,
  ];
  if (ctx.factors && Array.isArray(ctx.factors)) {
    lines.push(`Contributing factors: ${ctx.factors.map(f => sanitize(f, 80)).join('; ')}`);
  }
  if (ctx.otp) lines.push(`Hub on-time performance: ${sanitize(ctx.otp, 10)}%`);
  if (ctx.faaStatus) lines.push(`FAA status: ${sanitize(ctx.faaStatus, 300)}`);
  if (ctx.weather) lines.push(`Origin weather: ${sanitize(ctx.weather, 200)}`);
  if (ctx.destWeather) lines.push(`Destination weather: ${sanitize(ctx.destWeather, 200)}`);
  if (ctx.irops) lines.push(`Hub disruption status: ${sanitize(ctx.irops, 200)}`);
  if (ctx.hubTime) lines.push(`Current local time at hub: ${sanitize(ctx.hubTime, 30)}`);
  if (ctx.connection) lines.push(`Passenger connection: ${sanitize(ctx.connection, 100)}`);
  if (ctx.inbound) lines.push(`Aircraft journey: ${sanitize(ctx.inbound, 300)}`);

  // Per-request input ceiling (see MAX_PROMPT_CHARS): sanitize() already truncates each field;
  // this bounds the assembled total so prompt-token spend per call can't be inflated.
  return lines.join('\n').slice(0, MAX_PROMPT_CHARS);
}

/**
 * The most a `facts` object may weigh as JSON. What buildDelayExplainFacts() sends is a few
 * thousand characters at most; a heavier one is not the site's, and is answered the legacy way.
 */
const MAX_FACTS_JSON_CHARS = 6000;

/**
 * The fact sheet (src/lib/delay-explain-facts.js) for a request's `facts`, and the cache key for its
 * answer, or null when there are no usable facts (absent, not a plain object, too heavy, or values
 * the renderer rejects): the request then takes the legacy path, byte for byte.
 *
 * The key is the facts, the status and a version tag ONLY. The legacy fields include the hub's
 * clock ("04:35 PM local"), which changes every minute and would defeat the five-minute cache.
 */
function factSheet(facts: unknown, status: unknown, nowMs: number): { text: string; key: string } | null {
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return null;
  const json = JSON.stringify(facts);
  if (json.length > MAX_FACTS_JSON_CHARS) return null;
  const statusText = typeof status === 'string' ? status : '';
  let text: string | null;
  try {
    text = renderDelayExplainSheet(facts, { status: statusText, nowMs });
  } catch (e: any) {
    // A renderer fault must cost this request the new path, not the answer.
    console.warn(`Delay explain: fact sheet failed (${e?.message || 'unknown'}); legacy request sent`);
    return null;
  }
  if (typeof text !== 'string' || !text) return null;
  return { text, key: `facts-v${DELAY_EXPLAIN_FACTS_VERSION}|${statusText}|${json}` };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // The one deadline everything below is measured from (see the model call's timer).
  const startedAt = Date.now();
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const origin = req.headers?.origin || '';
  const referer = req.headers?.referer || '';
  // Require a valid origin or referer — blocks direct curl/non-browser abuse
  const isAllowedOrigin = origin === 'https://theblueboard.co' || /^http:\/\/localhost(:\d+)?$/.test(origin);
  const isAllowedReferer = referer.startsWith('https://theblueboard.co/') || /^http:\/\/localhost(:\d+)?\//.test(referer);
  if (!isAllowedOrigin && !isAllowedReferer) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  if (isRateLimited(req)) {
    return res.status(429).json({ error: 'Rate limited — try again shortly' });
  }

  if (!claudeApiKey()) {
    return res.status(503).json({ error: 'AI analysis unavailable — no API key configured' });
  }

  try {
    const ctx: DelayContext = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!ctx || !ctx.flight) {
      return res.status(400).json({ error: 'Missing flight context' });
    }

    // The fact-sheet path when the body carries facts the server can use (decided BEFORE the cache,
    // so a body whose facts are unusable is answered, and cached, on the legacy path only).
    const sheet = factSheet(ctx.facts, ctx.status, Date.now());
    const store = sheet ? factsCache : cache;
    const key = sheet ? sheet.key : getCacheKey(ctx);
    const cached = store.get(key);
    if (cached) {
      return res.status(200).json({ explanation: cached, cached: true });
    }

    // Billing circuit open: serve the graceful message without calling Anthropic.
    if (Date.now() < aiUnavailableUntil) {
      return res.status(200).json({ explanation: AI_UNAVAILABLE_MSG, unavailable: true });
    }

    // The sheet is already bounded (renderDelayExplainSheet cuts it at 3,600 characters) and is
    // sent whole; the legacy message keeps its own ceiling (MAX_PROMPT_CHARS).
    const system = sheet ? DELAY_EXPLAIN_SYSTEM_PROMPT : LEGACY_DELAY_EXPLAIN_SYSTEM_PROMPT;
    const userPrompt = sheet ? sheet.text : legacyUserPrompt(ctx);

    // The daily spend ceiling, last before the call (see checkDailySpend). Over it: the calm 200,
    // no model call, nothing cached, and the circuit open so the next clicks do not read the count.
    const day = utcDay();
    const worstCaseUsd = delayExplainWorstCaseCostUsd(system, userPrompt);
    const spend = await checkDailySpend(day, worstCaseUsd);
    if (spend.blocked) {
      openAiCircuit(spend.reason);
      return res.status(200).json({ explanation: AI_UNAVAILABLE_MSG, unavailable: true });
    }

    // vercel.json caps this function at maxDuration: 15. Without a deadline the SDK call would keep
    // running past the Lambda kill, Anthropic keeps billing tokens, and the user sees a generic 5xx.
    // The call gets what is left of MODEL_DEADLINE_MS (at most 12 s, at least 1 s). The handler
    // races the call against that deadline itself, as well as aborting it: between retries the SDK
    // waits out a `retry-after` without watching the signal, so the abort alone could leave this
    // request waiting past the function's limit.
    const anthropicAbort = new AbortController();
    let anthropicTimer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      anthropicTimer = setTimeout(() => {
        anthropicAbort.abort();
        reject(Object.assign(new Error('Request was aborted: the model call passed its deadline.'), { name: 'AbortError' }));
      }, Math.max(1_000, Math.min(12_000, startedAt + MODEL_DEADLINE_MS - Date.now())));
    });

    let message;
    try {
      const call = getClient().messages.create(
        {
          model: DELAY_EXPLAIN_MODEL_ID,
          max_tokens: DELAY_EXPLAIN_MAX_TOKENS,
          // Thinking off and the effort level: src/lib/delay-explain-reply.js says why.
          thinking: DELAY_EXPLAIN_THINKING,
          output_config: { effort: DELAY_EXPLAIN_MODEL_EFFORT },
          system,
          messages: [{ role: 'user', content: userPrompt }],
        },
        { signal: anthropicAbort.signal }
      );
      // If the deadline wins the race, the call's own late rejection has nowhere else to go.
      Promise.resolve(call).catch(() => {});
      message = await Promise.race([call, deadline]);
    } catch (e: any) {
      // Only the model call's own failure is booked here (never a bad body or anything else the
      // handler throws), and only when the call may have run: the worst case.
      if (mayHaveBeenBilled(e)) bookSpend(day, worstCaseUsd, 0, 0);
      throw e;
    } finally {
      clearTimeout(anthropicTimer);
    }

    // What this call cost: its usage, or the worst case when a response came back without usage.
    const costUsd = message?.usage ? delayExplainCostUsd(message.usage) : worstCaseUsd;
    bookSpend(day, costUsd, Number(message?.usage?.input_tokens) || 0, Number(message?.usage?.output_tokens) || 0);

    // Counts only, as api/_brief-model.ts records them, so this route's
    // tokens and stop reasons can be read from the function logs. Never the sheet or the reply.
    console.log('Delay explain usage', {
      model: DELAY_EXPLAIN_MODEL_ID,
      path: sheet ? 'sheet' : 'legacy',
      input_tokens: message?.usage?.input_tokens ?? null,
      output_tokens: message?.usage?.output_tokens ?? null,
      stop_reason: message?.stop_reason ?? null,
      cost_usd: costUsd,
    });

    // A refusal or an empty reply is not an explanation. Serve the calm message, and neither cache
    // it nor open the circuit: it is about this one request, not an outage. (Before Dec 2026 a
    // reply with no text was cached for five minutes as "Unable to generate analysis.")
    const reply = readDelayExplainReply(message);
    if (!reply.ok) {
      console.warn(`Delay explain: no usable reply (${reply.reason})`);
      return res.status(200).json({ explanation: AI_UNAVAILABLE_MSG, unavailable: true });
    }
    if (reply.truncated) {
      console.warn('Delay explain: reply reached max_tokens; kept its complete sentences');
    }
    const text = reply.text;

    // A number in the reply that the sheet does not hold is one the model worked out or made up,
    // which is how the old request went wrong. Logged to measure it; the reply is served as is.
    // Only the numbers are logged, never the reply or the sheet.
    if (sheet) {
      const numbers = numbersNotInSource(text, sheet.text);
      if (numbers.length) console.warn('Delay explain: reply has a number the sheet does not', { numbers });
    }

    // Cache the result
    store.set(key, text);

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ explanation: text, cached: false });
  } catch (e: any) {
    console.error('Delay explain API error:', e);
    if (e.name === 'AbortError' || e.message?.includes('aborted')) {
      return res.status(504).json({ error: 'AI analysis timed out' });
    }
    if (e.status === 401) return res.status(503).json({ error: 'Invalid API key' });
    if (e.status === 429) {
      // A 429 carrying enforced_spend_limit_reached is the account's monthly spend limit, not a rate
      // limit: requests fail until access resumes, so it is account-wide. Same circuit as the 402.
      if (isSpendLimitError(e)) {
        openAiCircuit('Anthropic monthly spend limit reached (429)');
        return res.status(200).json({ explanation: AI_UNAVAILABLE_MSG, unavailable: true });
      }
      return res.status(429).json({ error: 'AI rate limited — try again shortly' });
    }
    // The Claude API answers a billing problem with 402 billing_error, the analog of the billing 400
    // below. Trip the same circuit so we stop calling it and serve the calm 200 the modal renders as
    // plain text.
    if (e.status === 402) {
      openAiCircuit('Anthropic billing error (402)');
      return res.status(200).json({ explanation: AI_UNAVAILABLE_MSG, unavailable: true });
    }
    // On the Claude API a 403 is permission_error: the key's organization or workspace lacks
    // permission for the model or the request. (The handler's own origin-check 403 is a plain return
    // before the try, so a THROWN 403 here is always from the SDK call.) Every 403 gets the graceful
    // 200, since it is never retryable for this request, but only an ACCOUNT-level one opens the
    // shared circuit, so a request-specific denial cannot disable "Explain Delay Risk" for every
    // visitor for five minutes. The matcher is deliberately narrow, on whole phrases: bare
    // `tier`/`plan`/`account` are substrings of 'frontier', 'plane'/'flight plan' and 'accounted',
    // flight-context words that can echo back inside an error message. It was written for the
    // Jul 28–Aug 2 2026 outage on the earlier AI Gateway route ("Free tier users do not have access
    // to …"); `permission` matches the Claude API's own wording.
    if (e.status === 403) {
      const msg = String(e?.error?.error?.message || e?.message || '').toLowerCase();
      const isAccountLevel = /free tier|do not have access|permission/i.test(msg);
      if (isAccountLevel) openAiCircuit('Anthropic permission error (403)');
      return res.status(200).json({ explanation: AI_UNAVAILABLE_MSG, unavailable: true });
    }
    // A 400 bills no tokens. Two are account-wide and trip the circuit: a credit/billing problem, and
    // a spend limit the account owner set for the organization or a workspace ("You have reached your
    // specified API usage limits"), which lasts until access resumes. Other client 400s (malformed
    // request) are also non-retryable, so they get the same graceful message rather than a 502
    // error-feed entry, but leave the circuit closed: they are request-specific.
    if (e.status === 400) {
      const label = isOwnSpendLimitError(e)
        ? 'Anthropic spend limit reached (400)'
        : isBillingMessage(e)
          ? 'Anthropic billing/credit error'
          : null;
      if (label) openAiCircuit(label);
      return res.status(200).json({ explanation: AI_UNAVAILABLE_MSG, unavailable: true });
    }
    return res.status(502).json({ error: 'AI analysis temporarily unavailable' });
  }
}
