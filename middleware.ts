// ═══ VERCEL ROUTING MIDDLEWARE — MARKDOWN CONTENT NEGOTIATION ═══
// Serves the acceptmarkdown.com contract from the canonical URLs: `Accept: text/markdown`
// gets Markdown, browsers keep getting the dashboard, and every response carries
// `Vary: Accept` so a CDN can't hand one audience the other's bytes.
//
// Why middleware and not Astro: astro.config.mjs is `output: 'static'`, so Astro
// middleware runs once at build time and never sees a request. Vercel Routing Middleware
// is platform-level and runs before the cache on every matched request, which is the only
// interception point this site has.
//
// Why a rewrite for the 200 case rather than a body written here: Vercel strips
// Content-Type from any middleware-authored response to a HEAD request (it goes with the
// body), and `curl -sI -H "Accept: text/markdown"` is the check acceptmarkdown.com
// prescribes. Rewriting to the prerendered twin under /_agent/ (written at build time by
// scripts/build-agent-markdown.mjs) keeps HEAD honest and lets the edge cache the Markdown
// variant. 404 and 406 still have to be authored here — a rewrite can't set a status.
//
// The decision logic lives in src/lib/agent-negotiation.js so it is unit-testable without
// a Vercel runtime (see tests/accept-negotiation.test.js and tests/agent-readiness.test.js).

import { next, rewrite } from '@vercel/functions';
import { observePage } from './src/lib/traffic-observation.js';

import { resolveAgentResponse } from './src/lib/agent-negotiation.js';

export const config = {
  // Pages only. Static assets and /api/* are excluded so the dashboard's 30-second polling
  // never pays for a middleware invocation — this project already watches denial-of-wallet
  // on the API surface, and none of these paths has a Markdown representation anyway.
  // `_agent/` is excluded too: it is the rewrite target, and re-entering would loop.
  // The list is the directories a build actually emits into dist/ — `css/`, `js/` and
  // `fonts/` went with the hand-written dashboard bundle in v1.8.0, and an exclusion for a
  // directory that no longer exists only hides a dead path from its 404. `email/` holds the
  // images that update emails embed (public/email/<yyyy-mm>/) — fetched by mail clients and
  // image proxies, never negotiated. `flight/<ident>/card.png` is the flight page's share card
  // (rewritten to /api/flight-card): link unfurlers ask for it with `Accept: image/png` or
  // `image/*`, which negotiation would answer 406. The flight page itself (/flight/UA929) stays
  // matched, so a Markdown client is handed its HTML.
  matcher: [
    '/((?!_agent/|_astro/|_vercel/|api/|data/|email/|icons/|og/|flight/[^/]+/card\\.png$|favicon\\.svg|favicon\\.ico|manifest\\.json|og-image\\.png|robots\\.txt|sw\\.js).*)',
  ],
};

export default function middleware(request: Request): Response {
  let decision;
  try {
    const url = new URL(request.url);
    observePage(url, request);
    decision = resolveAgentResponse({
      pathname: url.pathname,
      accept: request.headers.get('accept'),
      method: request.method,
    });
  } catch {
    // Middleware sits in front of every page. A throw here would 500 the whole site, so
    // any surprise degrades to "serve the site exactly as before".
    return next();
  }

  if (decision.kind === 'markdown-asset') {
    return rewrite(new URL(decision.assetPath, request.url));
  }

  // Authored bodies: 404 and 406 only. Both are status-carrying, so neither can be a
  // rewrite. A HEAD request to one of these loses its Content-Type to the platform strip
  // described above; the status code is the signal that matters for both.
  if (decision.kind === 'markdown') {
    return new Response(request.method === 'HEAD' ? null : decision.body, {
      status: decision.status,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        // Set here as well as in vercel.json: a middleware-authored response does not pass
        // through the static header layer.
        Vary: 'Accept, Accept-Encoding',
        'Cache-Control': decision.cacheControl,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  if (decision.kind === 'not-acceptable') {
    return new Response(request.method === 'HEAD' ? null : decision.body, {
      status: decision.status,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        Vary: 'Accept, Accept-Encoding',
        // 406 is keyed entirely on a request header — never let it stick in a cache.
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // HTML: hand the request straight back to the static host. `Vary` comes from the
  // vercel.json header rule, which also covers the paths this matcher skips.
  return next();
}
