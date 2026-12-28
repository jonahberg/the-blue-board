// Astro discovers the two module URLs while hydrating the island. Expose the same
// URLs in <head> so the browser can start them while it is still parsing the page.
// Do not preload the map: a link to a different tab may never need it.
import { readFile, writeFile } from 'node:fs/promises';

const path = 'dist/index.html';
const html = await readFile(path, 'utf8');
const island = html.match(/<astro-island\b[^>]*\bcomponent-url="\/_astro\/Dashboard\.[^"]+\.js"[^>]*>/)?.[0];
const urls = ['component-url', 'renderer-url'].map((attr) =>
  island?.match(new RegExp(attr + '="(/_astro/[A-Za-z0-9_.-]+\\.js)"'))?.[1],
);

if (urls.every(Boolean) && html.includes('</head>')) {
  // The browser otherwise discovers the runtime and React's shared controls
  // only after downloading the renderer. Use its exact static imports, never
  // the lazy map, panels or dialogs from the Dashboard component.
  const renderer = await readFile('dist' + urls[1], 'utf8');
  const shared = [...renderer.matchAll(/\b(?:from|import)\s*["']\.\/([\w.-]+\.js)["']/g)]
    .map(([, file]) => '/_astro/' + file);
  const hints = [...new Set([...urls, ...shared])]
    .filter((url) => !html.includes('rel="modulepreload" href="' + url + '"'))
    .map((url) => `<link rel="modulepreload" href="${url}">`).join('');
  if (hints) await writeFile(path, html.replace('</head>', hints + '</head>'));
} else {
  console.warn('Dashboard entry names changed. Skipping preload hints.');
}

// The private operations shell is served by a function, outside Astro's
// layouts. Reuse the same hashed stylesheets (including self-hosted Geist)
// without adding any assets or requests to the public dashboard.
const styles = Array.from(html.matchAll(/<link\b[^>]*\bhref="(\/_astro\/[\w.-]+\.css)"[^>]*>/g), match => match[1]);
await writeFile('dist/ops-theme.css', [...new Set(styles)].map(url => `@import url("${url}");`).join('\n'));
