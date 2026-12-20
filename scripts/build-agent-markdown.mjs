// Writes the Markdown twin of every negotiable route into dist/_agent/.
//
// The root middleware rewrites `Accept: text/markdown` requests to these files rather than
// synthesising a response body, for two reasons: Vercel strips Content-Type from any
// middleware-authored HEAD response (so `curl -sI -H "Accept: text/markdown"` — the check
// acceptmarkdown.com prescribes — would come back without it), and a real asset can be
// cached at the edge per Vary variant.
//
// Source of truth is src/lib/agent-markdown.js, the same module the middleware imports for
// its 404 and 406 bodies, so the served file and the module can never drift.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { ROUTE_EVIDENCE } from '../src/data/route-evidence.js';
import { agentMarkdown, agentMarkdownAssetPath } from '../src/lib/agent-markdown.js';
import { SITE_URL } from '../src/lib/site.js';

const written = [];

// Include the actual supported directions and date ranges, without maintaining a
// second list of pairs or loading any route data in request-handling code.
const pairs = ROUTE_EVIDENCE.map(({ from, to, slug, start, end }) =>
  `- [${from} to ${to}](${SITE_URL}/routes/${slug}) · ${start} to ${end}`,
);

for (const [route, text] of Object.entries(agentMarkdown)) {
  const body = route === '/routes' ? text + '\n## Routes and observation dates\n\n' + pairs.join('\n') + '\n' : text;
  const assetPath = agentMarkdownAssetPath(route);
  if (!assetPath) throw new Error(`No asset path for negotiable route ${route}`);

  const target = resolve(`dist${assetPath}`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, body, 'utf8');
  written.push(`${route} → ${assetPath} (${Buffer.byteLength(body, 'utf8')} bytes)`);
}

if (written.length === 0) throw new Error('No agent Markdown routes to write');

console.log(`Wrote ${written.length} agent Markdown representations:`);
for (const line of written) console.log(`  ${line}`);
