/**
 * Paste-ready posts about what United's operation is doing right now, built from an ops brief.
 *
 * WHY. The site's traffic jumps when United has a big, widely felt disruption and the owner posts
 * about it quickly. These are the words he pastes: a Reddit post, a short post (280 characters at
 * most) and a plain forum post. The owner's major-event email (api/_major-event.ts) carries them,
 * POST /api/event-post?mode=draft returns them, and scripts/event-post.mjs prints them on any day.
 *
 * RULES. Deterministic, no model call, no clock: a pure function of the brief. First person, plain,
 * no hype; each says he built the site and that it is independent and not affiliated with United.
 * Every figure is quoted in the brief's own sentences (its headline, items and traveler note,
 * which the cron verified against the facts), whole: nothing is reworded, cut mid-sentence or
 * summarized. The one exception is the short post's last resort, a headline too long to fit, cut at
 * a word and marked with an ellipsis. Each post ends with the one link, SITE_URL.
 *
 * INPUT. Any of: a stored ops_briefs row ({ headline, items, traveler_note, generated_at, tone }),
 * the public GET /api/brief body ({ brief: {...}, generatedAt }), or a brief object with
 * `generatedAt` beside it. Only those fields are read, so the public body (which carries no tone
 * floors) is enough. DOM-free.
 */

export const SITE_URL = 'https://theblueboard.co/';
/** The short post's ceiling, in characters (the link counted in full). */
export const SHORT_POST_MAX = 280;
export const POST_TIME_ZONE = 'America/Los_Angeles';

const ABOUT = "I built The Blue Board, a live dashboard of United's operations. It is independent and not affiliated with United.";
const SHORT_DISCLOSURE = 'From the independent United ops dashboard I built (not affiliated with United):';
const CLOSING = 'The site checks these figures every 10 minutes:';

const CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: POST_TIME_ZONE, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
});

/**
 * An instant in Pacific Time: `{ clock: '2:20 PM PT', dated: 'Nov 13, 2:20 PM PT' }`, or null.
 * Assembled from parts, so every space is a plain one (recent ICU puts U+202F before PM).
 * @param {unknown} instant
 */
export function postTime(instant) {
  if (typeof instant !== 'string' && typeof instant !== 'number') return null;
  if (instant === '') return null;
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return null;
  /** @type {Record<string, string>} */
  const parts = {};
  for (const part of CLOCK.formatToParts(date)) parts[part.type] = part.value;
  const clock = `${parts.hour}:${parts.minute} ${parts.dayPeriod} PT`;
  return { clock, dated: `${parts.month} ${parts.day}, ${clock}` };
}

/** A sentence from the brief: a trimmed non-empty string, or null. */
function sentence(value) {
  const text = typeof value === 'string' ? value : value && typeof value === 'object' ? value.text : null;
  if (typeof text !== 'string') return null;
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed || null;
}

/**
 * The parts of a brief the posts use, from any of the accepted shapes, or null when there is no
 * brief to post (no headline).
 * @param {any} input
 * @returns {{ headline: string, items: string[], travelerNote: string|null, generatedAt: string|null, tone: string|null } | null}
 */
export function briefForPost(input) {
  if (!input || typeof input !== 'object') return null;
  // The public body nests the brief and keeps the time beside it.
  const brief = input.brief !== undefined ? input.brief : input;
  if (!brief || typeof brief !== 'object') return null;
  const headline = sentence(brief.headline);
  if (!headline) return null;
  const items = (Array.isArray(brief.items) ? brief.items : []).map(sentence).filter((s) => s !== null);
  const travelerNote = sentence(brief.traveler_note);
  const time = input.generatedAt ?? input.generated_at ?? brief.generatedAt ?? brief.generated_at ?? null;
  return {
    headline,
    items: /** @type {string[]} */ (items),
    travelerNote,
    generatedAt: postTime(time) ? String(time) : null,
    tone: typeof brief.tone === 'string' ? brief.tone : null,
  };
}

/** The headline without its final period, for a title. */
function asTitle(headline) {
  return headline.replace(/[.\s]+$/, '');
}

/**
 * The short post: as much of the brief as fits in SHORT_POST_MAX with the disclosure and the link.
 * Whole sentences only. In order of preference: the headline and the lead item (then any following
 * items that still fit); the lead item alone (it carries the figures); the headline and the next
 * items that fit. The time ("As of 2:20 PM PT: ") leads when it fits and is the first thing dropped.
 * Last resort: the headline cut at a word, with an ellipsis.
 * @param {{ headline: string, items: string[] }} brief
 * @param {string|null} clock
 */
function shortPost({ headline, items }, clock) {
  const tail = ` ${SHORT_DISCLOSURE} ${SITE_URL}`;
  const prefixes = clock ? [`As of ${clock}: `, ''] : [''];
  const fits = (/** @type {string} */ text) => text.length + tail.length <= SHORT_POST_MAX;
  /** The core, then each later unit, in order, that still fits (a unit too long is skipped whole). */
  const fill = (/** @type {string} */ prefix, /** @type {string[]} */ core, /** @type {string[]} */ rest) => {
    let body = prefix + core.join(' ');
    if (!fits(body)) return null;
    for (const unit of rest) {
      if (fits(`${body} ${unit}`)) body = `${body} ${unit}`;
    }
    return body;
  };
  const [lead, ...others] = items;
  /** @type {Array<[string[], string[]]>} */
  const plans = lead
    ? [[[headline, lead], others], [[lead], others], [[headline], others]]
    : [[[headline], []]];
  for (const [core, rest] of plans) {
    for (const prefix of prefixes) {
      const body = fill(prefix, core, rest);
      if (body !== null) return body + tail;
    }
  }
  // Only a headline longer than the room left (ops_briefs allows 200 characters) gets here.
  const room = SHORT_POST_MAX - tail.length - 1;
  const cut = headline.slice(0, room + 1).replace(/\s+\S*$/, '').replace(/[\s,;:.]+$/, '') || headline.slice(0, room);
  return `${cut}…${tail}`;
}

/**
 * The three posts for a brief, or null when there is no brief to post.
 * @param {any} input  a stored row, the public /api/brief body, or a brief with generatedAt
 * @returns {null | {
 *   generatedAt: string|null, tone: string|null, headline: string,
 *   reddit: { title: string, body: string }, short: string, forum: string,
 * }}
 */
export function buildEventPosts(input) {
  const brief = briefForPost(input);
  if (!brief) return null;
  const time = postTime(brief.generatedAt);
  const intro = `${ABOUT} ${time ? `As of ${time.dated} it shows:` : 'Right now it shows:'}`;
  const closing = `${CLOSING} ${SITE_URL}`;
  const note = brief.travelerNote ? [brief.travelerNote, ''] : [];

  const redditBody = [
    intro,
    '',
    ...(brief.items.length ? [...brief.items.map((item) => `- ${item}`), ''] : []),
    ...note,
    closing,
  ].join('\n');

  const forum = [
    brief.headline,
    '',
    intro,
    '',
    ...brief.items.flatMap((item) => [item, '']),
    ...note,
    closing,
  ].join('\n');

  return {
    generatedAt: brief.generatedAt,
    tone: brief.tone,
    headline: brief.headline,
    reddit: {
      title: time ? `${asTitle(brief.headline)} (as of ${time.clock})` : asTitle(brief.headline),
      body: redditBody,
    },
    short: shortPost(brief, time ? time.clock : null),
    forum,
  };
}

/** Where scripts/event-post.mjs reads the brief by default: the public endpoint. */
export const DEFAULT_BRIEF_URL = 'https://theblueboard.co/api/brief';

/**
 * What scripts/event-post.mjs prints for a GET /api/brief body: the posts in plain blocks, or an
 * honest line when there is nothing to post. `ok` is false when no posts were made.
 * @param {any} body  the parsed response
 * @param {{ source?: string }} [options]
 * @returns {{ ok: boolean, text: string }}
 */
export function renderEventPostReport(body, { source = DEFAULT_BRIEF_URL } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, text: `The response from ${source} is not a brief, so there is nothing to post.` };
  }
  const posts = buildEventPosts(body);
  if (!posts) {
    const note = typeof body.note === 'string' && body.note.trim() ? ` It says: "${body.note.trim()}"` : '';
    return { ok: false, text: `No brief is published right now at ${source}, so there is nothing to post.${note}` };
  }
  const time = postTime(posts.generatedAt);
  const checked = postTime(body.checkedAt);
  const lines = [
    `Brief published ${time ? time.dated : 'at an unrecorded time'} (tone: ${posts.tone ?? 'unknown'}), from ${source}`,
    ...(body.stale === true
      ? [`Note: this brief was last confirmed ${checked ? checked.dated : 'at an unknown time'}, more than 30 minutes ago. Check the site before posting.`]
      : []),
    '',
    '----- Reddit title -----',
    posts.reddit.title,
    '',
    '----- Reddit body -----',
    posts.reddit.body,
    '',
    `----- Short post (${posts.short.length} characters) -----`,
    posts.short,
    '',
    '----- Forum post -----',
    posts.forum,
    '',
    '-----',
  ];
  return { ok: true, text: lines.join('\n') };
}
