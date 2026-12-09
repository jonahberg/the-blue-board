// The words of the owner's major-event email and of the subscriber draft (src/lib/event-alert.js).
// The send, the store and the switches are in tests/major-event-alert.test.js.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { buildTemplateBrief } from '../src/lib/brief-template.js';
import { buildEventPosts } from '../src/lib/event-post.js';
import {
  EVENT_ALERT_ADVICE,
  buildEventAlertEmail,
  buildSubscriberDraft,
  draftLine,
  majorEventIdempotencyKey,
} from '../src/lib/event-alert.js';
import { detectMajorEvent } from '../src/lib/major-event.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
function rowFrom(name, generatedAt) {
  const fx = fixture(name);
  const facts = buildBriefFacts(fx.sources, { nowMs: Date.parse(fx.nowIso) }).facts;
  const t = buildTemplateBrief(facts);
  return { id: 501, generated_at: generatedAt ?? fx.nowIso, tone: t.tone, headline: t.headline, items: t.items, traveler_note: t.traveler_note, facts };
}

const BRIEF = rowFrom('nationwide-stop-2026-11-13', '2026-11-13T22:20:00.000Z');
const EVENT = detectMajorEvent(BRIEF);
const MULTI = {
  level: 'multi-hub',
  reasons: [{ rule: 'multi-hub', factIds: ['faa.active.EWR.gs', 'faa.active.ORD.gs'], text: "The FAA has ground stops in effect at 2 United hubs at once: Newark (EWR) and Chicago O'Hare (ORD)." }],
  hubs: ['EWR', 'ORD'],
};

afterEach(() => {
  vi.useRealTimers();
});

describe('the owner email for a new event', () => {
  const email = buildEventAlertEmail({ brief: BRIEF, event: EVENT, level: 'nationwide', previousLevel: null, draft: { status: 'created', id: 'bc_123' } });
  const posts = buildEventPosts(BRIEF);

  it('says what fired and why, when the brief was published, and the one line of advice', () => {
    expect(email.subject).toBe('The Blue Board: nationwide United disruption, posts ready');
    const lines = email.text.split('\n');
    expect(lines[0]).toBe('What fired: nationwide. Far fewer United flights are in the air than usual for this time of day: 45% or more short of the expected count.');
    expect(email.text).toContain('Brief published Nov 13, 2:20 PM PT: "Far fewer United flights are in the air than usual right now."');
    expect(email.text).toContain(EVENT_ALERT_ADVICE);
    expect(EVENT_ALERT_ADVICE).toBe('Post while it is happening, then stay in the comments.');
  });

  it('carries the three posts in plain blocks, exactly as built', () => {
    for (const block of [posts.reddit.title, posts.reddit.body, posts.short, posts.forum]) expect(email.text).toContain(`\n${block}\n`);
    expect(email.text).toContain(`----- Short post (${posts.short.length} characters) -----`);
    expect(email.posts).toEqual(posts);
    // The html part: each post in its own pre-wrapped block, escaped.
    expect(email.html).toContain('white-space:pre-wrap');
    expect(email.html).toContain(posts.reddit.title);
    expect(email.html).toContain("I built The Blue Board, a live dashboard of United&#39;s operations.");
    expect(email.html).not.toContain("United's operations");
  });

  it('names the draft broadcast as a draft he must review and send himself', () => {
    expect(email.text).toContain('Subscriber alert: a draft broadcast is in Resend (id bc_123). It is a DRAFT and nothing has been sent: review it, then send it yourself in Resend.');
    expect(email.html).toContain('bc_123');
  });

  it('holds no traffic, donor or revenue figures', () => {
    for (const part of [email.subject, email.text, email.html]) {
      expect(part).not.toMatch(/visitor|pageview|traffic|donat|donor|revenue|supporter|\$\d/i);
    }
  });

  it('is a pure function of its inputs (no clock)', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-13T22:21:00Z'));
    const first = buildEventAlertEmail({ brief: BRIEF, event: EVENT, level: 'nationwide', previousLevel: null, draft: { status: 'created', id: 'bc_123' } });
    vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
    expect(buildEventAlertEmail({ brief: BRIEF, event: EVENT, level: 'nationwide', previousLevel: null, draft: { status: 'created', id: 'bc_123' } })).toEqual(first);
  });
});

describe('variants', () => {
  it('a multi-hub event, and a level that rose since the last email', () => {
    const multi = buildEventAlertEmail({ brief: BRIEF, event: MULTI, level: 'multi-hub', previousLevel: null, draft: { status: 'exists', id: 'bc_1' } });
    expect(multi.subject).toBe('The Blue Board: multi-hub United disruption, posts ready');
    expect(multi.text.split('\n')[0]).toBe("What fired: multi-hub. The FAA has ground stops in effect at 2 United hubs at once: Newark (EWR) and Chicago O'Hare (ORD).");
    const rose = buildEventAlertEmail({ brief: BRIEF, event: EVENT, level: 'nationwide', previousLevel: 'multi-hub', draft: { status: 'exists', id: 'bc_1' } });
    expect(rose.subject).toBe('The Blue Board: United disruption now nationwide, posts ready');
    expect(rose.text).toContain('You were emailed about this event at the multi-hub level; it is now nationwide.');
    expect(rose.text).toContain('Subscriber alert: the draft broadcast made for this event earlier (id bc_1) is in Resend.');
  });

  it('both reasons, in two sentences', () => {
    const both = { level: 'nationwide', reasons: [...EVENT.reasons, ...MULTI.reasons], hubs: ['EWR', 'ORD'] };
    const email = buildEventAlertEmail({ brief: BRIEF, event: both, level: 'nationwide', previousLevel: null, draft: { status: 'missing', missing: ['RESEND_ALERTS_SEGMENT_ID'] } });
    expect(email.text.split('\n')[0]).toBe(`What fired: nationwide. ${EVENT.reasons[0].text} ${MULTI.reasons[0].text}`);
  });

  it('says which setting is missing when no draft was made, and why a draft failed', () => {
    expect(draftLine({ status: 'missing', missing: ['RESEND_ALERTS_SEGMENT_ID'] })).toBe('Subscriber alert: no draft was made, because RESEND_ALERTS_SEGMENT_ID is not set.');
    expect(draftLine({ status: 'missing', missing: ['RESEND_ALERTS_SEGMENT_ID', 'EMAIL_POSTAL_ADDRESS'] })).toBe('Subscriber alert: no draft was made, because RESEND_ALERTS_SEGMENT_ID and EMAIL_POSTAL_ADDRESS are not set.');
    expect(draftLine({ status: 'failed', reason: 'validation_error 422' })).toBe('Subscriber alert: no draft was made: creating it in Resend failed (validation_error 422). Nothing was sent to subscribers.');
    expect(draftLine({ status: 'none' })).toBe('Subscriber alert: none (a test makes no draft).');
  });

  it('a TEST is labelled in the subject and the first line, and says nothing fired', () => {
    const calm = rowFrom('calm-afternoon');
    const email = buildEventAlertEmail({ brief: calm, event: null, level: null, previousLevel: null, draft: { status: 'none' }, test: true });
    expect(email.subject).toBe('[TEST] The Blue Board: event posts from the latest brief');
    expect(email.text.split('\n')[0]).toBe('TEST from POST /api/event-post?mode=test. Nothing fired: this is the latest stored brief (tone: calm), so you can check delivery and the posts.');
    expect(email.text).toContain('Subscriber alert: none (a test makes no draft).');
    expect(email.html).toContain('TEST from POST /api/event-post?mode=test.');
    // A test on a brief that would match says so, without claiming anything was sent.
    const matching = buildEventAlertEmail({ brief: BRIEF, event: EVENT, level: null, previousLevel: null, draft: { status: 'none' }, test: true });
    expect(matching.text).toContain('This brief matches the nationwide rule: Far fewer United flights');
  });

  it('escapes the brief in the html part', () => {
    const hostile = { ...BRIEF, headline: '<img src=x onerror=alert(1)> "Ground stop"', items: [{ text: '<script>x</script> & more' }] };
    const email = buildEventAlertEmail({ brief: hostile, event: EVENT, level: 'nationwide', previousLevel: null, draft: { status: 'failed', reason: '<b>x</b>' } });
    expect(email.html).not.toMatch(/<img|<script|<b>/i);
    expect(email.html).toContain('&lt;script&gt;x&lt;/script&gt; &amp; more');
    expect(email.subject).not.toMatch(/[\r\n]/);
  });

  it('null when there is no brief', () => {
    expect(buildEventAlertEmail({ brief: null, event: EVENT, level: 'nationwide', previousLevel: null, draft: { status: 'none' } })).toBeNull();
  });

  it('one idempotency key per event and level', () => {
    expect(majorEventIdempotencyKey(17, 'multi-hub', 4)).toBe('major-event/17/multi-hub/brief-4');
    expect(majorEventIdempotencyKey(17, 'nationwide', 4)).toBe('major-event/17/nationwide/brief-4');
    // A later brief's retry is a different request.
    expect(majorEventIdempotencyKey(17, 'nationwide', 5)).not.toBe(majorEventIdempotencyKey(17, 'nationwide', 4));
    expect(majorEventIdempotencyKey(17, 'nationwide', null)).toBe('major-event/17/nationwide/brief-unknown');
  });
});

describe('the subscriber draft', () => {
  const FOOTER = '<div class="footer">{{{RESEND_UNSUBSCRIBE_URL}}}</div>';

  it('is built from the brief, with the time, the one link and the footer it is given', () => {
    const draft = buildSubscriberDraft(BRIEF, { footerHtml: FOOTER });
    expect(draft.subject).toBe('United right now: Far fewer United flights are in the air than usual right now');
    expect(draft.previewText).toBe(BRIEF.items[0].text);
    expect(draft.html).toContain('As of Nov 13, 2:20 PM PT.');
    for (const item of BRIEF.items) expect(draft.html).toContain(item.text.replace(/'/g, '&#39;'));
    expect(draft.html).toContain(BRIEF.traveler_note.text.replace(/'/g, '&#39;'));
    expect(draft.html).toContain('<a href="https://theblueboard.co/"');
    expect(draft.html).toContain(FOOTER);
    expect(draft.html.indexOf(FOOTER)).toBeGreaterThan(draft.html.indexOf('theblueboard.co/"'));
  });

  it('escapes the brief, and is null without one', () => {
    const draft = buildSubscriberDraft({ ...BRIEF, headline: 'A <b>stop</b>', items: [{ text: '<i>x</i>' }] }, { footerHtml: FOOTER });
    expect(draft.html).not.toMatch(/<b>|<i>/);
    expect(buildSubscriberDraft(null, { footerHtml: FOOTER })).toBeNull();
  });
});
