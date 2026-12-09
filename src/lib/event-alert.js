/**
 * The words of the owner's major-event email (api/_major-event.ts) and of the subscriber alert
 * draft it may leave in Resend.
 *
 * THE OWNER EMAIL says what fired and why in one or two sentences, when the brief was published,
 * one line of advice, the three paste-ready posts (src/lib/event-post.js) in plain blocks, and what
 * happened to the subscriber draft. It holds nothing about the site's own audience or money: no
 * traffic, donor or revenue figures.
 *
 * THE SUBSCRIBER DRAFT is the brief as an email to the alerts segment. It is only ever created as
 * a draft: the owner reads it and sends it himself in Resend.
 *
 * Pure (no clock, no env), DOM-free. Every brief string reaching html goes through escapeHtml.
 */

import { escapeHtml, sanitizeHeaderValue } from './escape.js';
import { SITE_URL, briefForPost, buildEventPosts, postTime } from './event-post.js';

export const EVENT_ALERT_ADVICE = 'Post while it is happening, then stay in the comments.';

/**
 * The Resend idempotency key for one attempt: an event, a level and the brief that prompted it.
 * The brief is part of the key on purpose. A retry from a LATER brief is then a new request, so an
 * attempt that reached Resend and failed can never be mistaken for one that was sent. The cost is
 * a possible second copy to the owner when a send was accepted but could not be recorded.
 */
export function majorEventIdempotencyKey(eventId, level, briefId) {
  return `major-event/${eventId}/${level}/brief-${briefId ?? 'unknown'}`;
}

/** "A", "A and B", "A, B and C". */
function joinList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The event's reasons, as sentences. */
function reasonText(event) {
  const reasons = Array.isArray(event?.reasons) ? event.reasons : [];
  return reasons.map((r) => (typeof r?.text === 'string' ? r.text.trim() : '')).filter(Boolean).join(' ');
}

/**
 * What happened to the subscriber draft, as one line for the owner.
 * @param {{status: 'created'|'exists', id: string} | {status: 'failed', reason: string} | {status: 'missing', missing: string[]} | {status: 'none'}} draft
 */
export function draftLine(draft) {
  switch (draft?.status) {
    case 'created':
      return `Subscriber alert: a draft broadcast is in Resend (id ${draft.id}). It is a DRAFT and nothing has been sent: review it, then send it yourself in Resend.`;
    case 'exists':
      return `Subscriber alert: the draft broadcast made for this event earlier (id ${draft.id}) is in Resend. It is a DRAFT: review it, then send it yourself in Resend. Nothing sends it automatically.`;
    case 'failed':
      return `Subscriber alert: no draft was made: creating it in Resend failed (${draft.reason}). Nothing was sent to subscribers.`;
    case 'missing': {
      const names = Array.isArray(draft.missing) ? draft.missing : [];
      return `Subscriber alert: no draft was made, because ${joinList(names)} ${names.length === 1 ? 'is' : 'are'} not set.`;
    }
    default:
      return 'Subscriber alert: none (a test makes no draft).';
  }
}

/**
 * The owner's email: `{ subject, text, html, posts }`, or null when there is no brief.
 * @param {{
 *   brief: any,
 *   event: {level: string, reasons: Array<{text: string}>, hubs: string[]} | null,
 *   level: 'multi-hub'|'nationwide'|null,
 *   previousLevel?: 'multi-hub'|'nationwide'|null,
 *   draft: any,
 *   test?: boolean,
 * }} input
 */
export function buildEventAlertEmail({ brief, event, level, previousLevel = null, draft, test = false }) {
  const facts = briefForPost(brief);
  const posts = buildEventPosts(brief);
  if (!facts || !posts) return null;
  const time = postTime(facts.generatedAt);
  const why = reasonText(event);

  let subject;
  /** @type {string[]} */
  const lead = [];
  if (test) {
    subject = '[TEST] The Blue Board: event posts from the latest brief';
    lead.push(`TEST from POST /api/event-post?mode=test. Nothing fired: this is the latest stored brief (tone: ${facts.tone ?? 'unknown'}), so you can check delivery and the posts.`);
    if (event && why) lead.push(`This brief matches the ${event.level} rule: ${why}`);
  } else {
    const rose = previousLevel && previousLevel !== level;
    subject = rose
      ? `The Blue Board: United disruption now ${level}, posts ready`
      : `The Blue Board: ${level} United disruption, posts ready`;
    lead.push(`What fired: ${level}. ${why}`.trim());
    if (rose) lead.push(`You were emailed about this event at the ${previousLevel} level; it is now ${level}.`);
  }
  const published = `Brief published ${time ? time.dated : 'at an unrecorded time'}: "${facts.headline}"`;

  /** @type {Array<[string, string]>} */
  const blocks = [
    ['Reddit title', posts.reddit.title],
    ['Reddit body', posts.reddit.body],
    [`Short post (${posts.short.length} characters)`, posts.short],
    ['Forum post', posts.forum],
  ];
  const draftSentence = draftLine(draft);

  const text = [
    ...lead,
    '',
    published,
    '',
    EVENT_ALERT_ADVICE,
    '',
    ...blocks.flatMap(([label, body]) => [`----- ${label} -----`, body, '']),
    '-----',
    '',
    draftSentence,
  ].join('\n');

  const p = 'margin:0 0 14px';
  const pre = 'white-space:pre-wrap;word-wrap:break-word;font-family:inherit;font-size:15px;line-height:1.5;background:#f4f4f5;border:1px solid #e4e4e7;border-radius:6px;padding:12px;margin:0 0 18px';
  const label = 'margin:0 0 6px;font-size:13px;font-weight:600;color:#52525b';
  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#111111;margin:0;padding:20px;">
${lead.map((line, i) => `<p style="${p}${i === 0 ? ';font-weight:600' : ''}">${escapeHtml(line)}</p>`).join('\n')}
<p style="${p}">${escapeHtml(published)}</p>
<p style="${p}">${escapeHtml(EVENT_ALERT_ADVICE)}</p>
${blocks.map(([name, body]) => `<p style="${label}">${escapeHtml(name)}</p>\n<pre style="${pre}">${escapeHtml(body)}</pre>`).join('\n')}
<p style="margin:0">${escapeHtml(draftSentence)}</p>
</body>
</html>`;

  return { subject: sanitizeHeaderValue(subject), text, html, posts };
}

/**
 * The subscriber alert draft for a brief: `{ subject, previewText, html }`, or null without a brief.
 * The compliance footer (unsubscribe, privacy, postal address) is passed in, already HTML: it comes
 * from api/_email-footer.ts in 'broadcast' mode.
 * @param {any} brief
 * @param {{ footerHtml: string }} options
 */
export function buildSubscriberDraft(brief, { footerHtml }) {
  const facts = briefForPost(brief);
  if (!facts) return null;
  const time = postTime(facts.generatedAt);
  const subject = sanitizeHeaderValue(`United right now: ${facts.headline.replace(/[.\s]+$/, '')}`).slice(0, 200);
  const previewText = facts.items[0] ?? facts.headline;
  const p = 'font-size:16px;line-height:1.6;color:#111111;margin:0 0 14px';
  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background-color:#ffffff;color:#111111;margin:0;padding:0;">
<div style="max-width:560px;margin:0 auto;padding:32px 24px;">
<p style="font-size:13px;letter-spacing:0.5px;text-transform:uppercase;color:#1d4ed8;margin:0 0 16px">The Blue Board: United right now</p>
<h1 style="font-size:22px;line-height:1.3;font-weight:600;margin:0 0 8px">${escapeHtml(facts.headline)}</h1>
${time ? `<p style="font-size:13px;color:#6b7280;margin:0 0 20px">As of ${escapeHtml(time.dated)}.</p>\n` : ''}${facts.items.length ? `<ul style="padding-left:20px;margin:0 0 14px">\n${facts.items.map((item) => `<li style="${p};margin-bottom:10px">${escapeHtml(item)}</li>`).join('\n')}\n</ul>\n` : ''}${facts.travelerNote ? `<p style="${p}">${escapeHtml(facts.travelerNote)}</p>\n` : ''}<p style="${p}"><a href="${SITE_URL}" style="color:#1d4ed8">See it live on The Blue Board</a></p>
${footerHtml}
</div>
</body>
</html>`;
  return { subject, previewText, html };
}
