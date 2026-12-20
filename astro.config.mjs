import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

// Dev/preview convenience only: `astro dev` has no /api routes (those are Vercel
// functions), so proxy them to production. Never active on Vercel builds.
const apiProxy = process.env.VERCEL
  ? undefined
  : {
      '/api': {
        target: 'https://theblueboard.co',
        changeOrigin: true,
      },
    };

export default defineConfig({
  output: 'static',
  outDir: 'dist',
  build: {
    format: 'file',
  },
  // Astro 7 changed the default to 'jsx', which drops whitespace that contains a line break
  // between inline elements. The templates rely on that whitespace for word spacing: the
  // footer rendered "Privacy ·Open Dashboard". `true` is Astro 6's behaviour.
  compressHTML: true,
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    // Astro defaults Vite's envPrefix to PUBLIC_ only. The CARTO basemap key has shipped as
    // VITE_CARTO_BASEMAP_KEY since Sep 2026 (Vercel Production env, never committed), and
    // src/app/map/basemap.ts reads it through `import.meta.env`. Without VITE_ in this list the
    // expression inlines as undefined and every tile renders with an "API KEY REQUIRED"
    // watermark — a silent, build-green failure. Renaming the variable instead would orphan the
    // value already set on the Vercel project.
    envPrefix: ['PUBLIC_', 'VITE_'],
    build: {
      // CSP is `script-src 'self'` with no nonce and no hashes. Astro inlines a
      // hoisted `<script src>` whose bundled chunk falls under this limit
      // (core/build/plugins/plugin-scripts.js), which would ship an inline
      // `<script type="module">` the browser then refuses to run. 0 keeps every
      // page script an external `_astro/` file.
      assetsInlineLimit: 0,
      // Group shared controls and icons. Leave application state to the bundler:
      // grouping it pulled the dashboard into otherwise static content pages.
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'controls', test: /\/src\/components\/ui\/(button|badge|skeleton|dialog|popover|tabs|tooltip|select|sheet|input|separator)\.tsx$/ },
              { name: 'icons', test: /\/lucide-react\// },
            ],
          },
        },
      },
    },
    server: {
      proxy: apiProxy,
    },
  },
});
