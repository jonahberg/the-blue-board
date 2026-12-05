// Prints paste-ready posts about United's operation right now, from the site's public ops brief:
// a Reddit post (title and body), a short post (280 characters at most) and a plain forum post.
// The same posts the major-event email carries (src/lib/event-post.js), so one can be drafted on
// any day, not only when the alert fires.
//
//   bun scripts/event-post.mjs                         # https://theblueboard.co/api/brief
//   bun scripts/event-post.mjs <url of an /api/brief>  # another deployment
//
// No secrets: it reads the public GET /api/brief, nothing else. No model call: every figure is the
// brief's own sentence. When no brief is published it says so and makes nothing up.
// Exit code: 0 with posts printed; 1 when there is nothing to post or the brief could not be read.

import { DEFAULT_BRIEF_URL, renderEventPostReport } from '../src/lib/event-post.js';

const FETCH_TIMEOUT_MS = 15_000;

/** The brief URL to read: the argument when it is an http(s) URL, else the public endpoint. */
function briefUrl(arg) {
  if (!arg) return DEFAULT_BRIEF_URL;
  try {
    const url = new URL(arg);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    /* not a URL */
  }
  return null;
}

async function main() {
  const url = briefUrl(process.argv[2]);
  if (!url) {
    console.error(`Not an http(s) URL: ${process.argv[2]}\nUsage: bun scripts/event-post.mjs [url of an /api/brief]`);
    return 1;
  }
  let body;
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) {
      console.error(`Could not read the brief: ${url} answered HTTP ${res.status}.`);
      return 1;
    }
    body = await res.json();
  } catch (e) {
    console.error(`Could not read the brief from ${url}: ${e?.message || e}`);
    return 1;
  }
  const report = renderEventPostReport(body, { source: url });
  console.log(report.text);
  return report.ok ? 0 : 1;
}

// exitCode, not exit(): stdout to a pipe is asynchronous on macOS and exit() can cut it short.
process.exitCode = await main();
