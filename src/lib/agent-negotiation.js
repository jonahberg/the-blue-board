// ═══ AGENT REQUEST RESOLUTION ═══
// The whole decision the root middleware.ts makes, expressed as a pure function so it can
// be unit-tested without a Vercel runtime. middleware.ts is a thin adapter that turns the
// descriptor returned here into a Response.

import { preferredType } from './accept-negotiation.js';
import {
  agentMarkdownAssetPath,
  notAcceptableText,
  notFoundMarkdown,
} from './agent-markdown.js';
import { isKnownRoutePath, isStaticAssetPath, normalizePathname } from './site-routes.js';

/** Media types this site can emit, most-preferred first. HTML stays the default. */
export const PRODUCES = Object.freeze(['text/html', 'text/markdown']);

/**
 * `html` means "hand the request to the static host unchanged": a page's HTML, or a file as itself.
 *
 * @typedef {{kind: 'html'}
 *   | {kind: 'markdown-asset', assetPath: string}
 *   | {kind: 'markdown', status: number, body: string, cacheControl: string}
 *   | {kind: 'not-acceptable', status: 406, body: string}} AgentDecision
 */

/**
 * Decide what to serve for one request.
 *
 * @param {{pathname?: string, accept?: string|null, method?: string}} input
 * @returns {AgentDecision}
 */
export function resolveAgentResponse({ pathname = '/', accept = null, method = 'GET' } = {}) {
  // Only safe, body-less methods negotiate. Anything else falls through untouched so a
  // future form post can never be answered with a Markdown document.
  const verb = String(method || 'GET').toUpperCase();
  if (verb !== 'GET' && verb !== 'HEAD') return { kind: 'html' };

  const path = normalizePathname(pathname);

  // A file, not a page (the feed, the sitemaps, the llms files: site-routes.js ASSET_PATHS). The
  // static host serves it as what it is. A feed reader's `application/rss+xml` or a sitemap
  // fetcher's `application/xml` names the file's own type, and answering that 406 "available in
  // text/html, text/markdown" turned those clients away. Only a page negotiates, so only a page
  // can be a 406.
  if (isStaticAssetPath(path)) return { kind: 'html' };

  const chosen = preferredType(accept, PRODUCES);

  // Every representation was rejected (q=0 across the board, or an Accept naming only
  // types we cannot produce). RFC 9110 §15.5.7.
  if (chosen === null) {
    return { kind: 'not-acceptable', status: 406, body: notAcceptableText(accept, PRODUCES) };
  }

  if (chosen !== 'text/markdown') return { kind: 'html' };

  // Prerendered twin: rewrite rather than synthesise, so HEAD keeps its Content-Type and
  // the edge can cache the Markdown variant alongside the HTML one.
  const assetPath = agentMarkdownAssetPath(path);
  if (assetPath) return { kind: 'markdown-asset', assetPath };

  // Dead URL: answer 404 in the format the client asked for, with pointers it can act on.
  if (!isKnownRoutePath(path)) {
    return { kind: 'markdown', status: 404, body: notFoundMarkdown(path), cacheControl: 'no-store' };
  }

  // A real page with no Markdown twin yet. Serving HTML is the correct RFC fallback —
  // 406 here would deny agents content we do in fact have.
  return { kind: 'html' };
}
