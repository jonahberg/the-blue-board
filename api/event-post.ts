// POST /api/event-post?mode=test|draft — the owner's manual handle on the major-event alert
// (docs/major-event-alerts.md). Authorization: Bearer $CRON_SECRET (api/_cron-auth.ts).
//
//   ?mode=draft  → 200 { status: 'ok', mode, briefId, generatedAt, tone, majorEvent, posts }
//                  The paste-ready posts (src/lib/event-post.js) from the latest stored brief, and
//                  whether that brief matches the major-event rule. Emails nothing.
//   ?mode=test   → emails the owner a clearly labelled TEST built from the latest stored brief,
//                  whatever its tone, so delivery can be proven after a deploy. No event row, no
//                  subscriber draft, no idempotency key (each test sends). The same recipients and
//                  switches as the real alert: EVENT_ALERT off or no RESEND_API_KEY → skipped.
//
// No brief yet → 200 { status: 'no_brief' }. Errors answer a fixed sentence; the detail goes to the
// function log only. Never cached.

import type { VercelRequest, VercelResponse } from './_types.js';
import { isAuthorizedCronRequest } from './_cron-auth.js';
import { getQuery } from './_query.js';
import { loadLatestBrief } from './_brief-store.js';
import { budgetWithin } from './_bounded.js';
import { EVENT_SEND_BUDGET_MS, eventAlertSwitchedOff, sendOwnerEmail } from './_major-event.js';
import { buildEventPosts } from '../src/lib/event-post.js';
import { buildEventAlertEmail } from '../src/lib/event-alert.js';
import { detectMajorEvent } from '../src/lib/major-event.js';

/**
 * The deadline this handler keeps, counted from the start of the request. vercel.json has no entry
 * for this function, so it runs under the project's default maxDuration; 10 s is under every
 * default Vercel has shipped.
 */
export const EVENT_POST_DEADLINE_MS = 10_000;

const COLUMNS = 'id, generated_at, tone, headline, items, traveler_note, facts';
export const NO_BRIEF_NOTE = 'No brief has been published yet, so there is nothing to post.';

type LatestRow = { id: number; generated_at: string; tone: string; headline: string; items: unknown[]; traveler_note: unknown; facts: unknown[] };

function modeOf(req: VercelRequest): string {
  const raw = getQuery(req).mode;
  return String(Array.isArray(raw) ? raw[0] : raw ?? '').trim().toLowerCase();
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!isAuthorizedCronRequest(req)) return res.status(401).json({ error: 'Unauthorized' });
  const mode = modeOf(req);
  if (mode !== 'test' && mode !== 'draft') return res.status(400).json({ error: 'mode must be test or draft' });
  const deadlineMs = Date.now() + EVENT_POST_DEADLINE_MS;

  try {
    const latest = await loadLatestBrief<LatestRow>(COLUMNS);
    if (!latest.ok) {
      console.warn(`event-post: latest brief unreadable (${latest.reason}) mode=${mode}`);
      return res.status(503).json({ status: 'unavailable', error: 'The latest brief could not be read.' });
    }
    const row = latest.value;
    const posts = row ? buildEventPosts(row) : null;
    if (!row || !posts) return res.status(200).json({ status: 'no_brief', mode, note: NO_BRIEF_NOTE });
    const detected = detectMajorEvent(row);

    if (mode === 'draft') {
      return res.status(200).json({
        status: 'ok', mode, briefId: row.id ?? null, generatedAt: posts.generatedAt, tone: posts.tone,
        majorEvent: detected ? { level: detected.level, hubs: detected.hubs, reasons: detected.reasons.map((r) => r.text) } : null,
        posts: { reddit: posts.reddit, short: posts.short, forum: posts.forum },
      });
    }

    if (eventAlertSwitchedOff()) return res.status(200).json({ status: 'skipped', mode, reason: 'EVENT_ALERT is off' });
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return res.status(200).json({ status: 'skipped', mode, reason: 'RESEND_API_KEY is not set' });

    const email = buildEventAlertEmail({ brief: row, event: detected, level: null, previousLevel: null, draft: { status: 'none' }, test: true });
    if (!email) return res.status(200).json({ status: 'no_brief', mode, note: NO_BRIEF_NOTE });
    const sent = await sendOwnerEmail(email, { apiKey, budgetMs: budgetWithin(EVENT_SEND_BUDGET_MS, deadlineMs) });
    if (!sent.ok) {
      console.warn(`event-post: test failed (${sent.reason}) brief=${row.id ?? 'unknown'}`);
      return res.status(502).json({ status: 'failed', mode, error: 'The test email was not sent. The function log has the reason.' });
    }
    console.log(`event-post: test sent brief=${row.id ?? 'unknown'} resend_id=${sent.id ?? 'unknown'}`);
    return res.status(200).json({ status: 'sent', mode, briefId: row.id ?? null, generatedAt: posts.generatedAt, tone: posts.tone, resendId: sent.id });
  } catch (e: any) {
    console.error('event-post error:', String(e?.message || e).slice(0, 200));
    return res.status(500).json({ status: 'error', error: 'internal error' });
  }
}
