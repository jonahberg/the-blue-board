# Maintenance

## New route checklist

A new route of any kind needs the list below — most of it is invisible until something is
missing.

1. **Page** — wrap it in `<BaseLayout>` (`src/components/site/BaseLayout.astro`). It owns the
   `<head>`, `<SiteHeader>`, `<SiteFooter>`, the skip link and the analytics tag, so a page
   never writes head tags itself. Share copy is passed as `ogTitle` / `ogDescription` /
   `ogImageAlt` / `twitterTitle` / `twitterDescription` props, not as `<meta>` tags.
2. **`src/lib/site-routes.js`** — add the section to `HTML_ROUTE_PREFIXES` (or the path to
   `HTML_ROUTE_PATHS`). A route outside both is classified "definitely a 404" by
   `middleware.ts`, and a Markdown client gets a 404 for a live page.
   `tests/agent-readiness.test.js` pins the sitemap against this list, so it fails loudly.
3. **`src/pages/sitemap.xml.ts`** — add the URL.
4. **`src/lib/buildMetadata.js`** — its own lastmod path list, *including the data file*.
   Sharing another page's list makes both report an identical lastmod.
5. **`vercel.json`** — a cache rule for the section. `/hubs/*`, `/fleet/*` and `/news/*` are
   already covered; a new top-level section is not.
6. **Navigation** — `src/components/site/SiteHeader.astro` (`LINKS`, and the `NavKey` union)
   and `src/components/site/SiteFooter.astro` if it belongs there. There is no
   `public/index.html` any more; the homepage's crawlable nav is generated from
   `src/lib/home-seo.js`.
7. **`public/llms.txt` + `public/llms-full.txt`** — the URL table and, if the route answers a
   distinct question, the "When To Use This Site" list.
8. **`scripts/ui-audit.mjs`** — add it to `PAGES` so the axe + screenshot pass covers it (how to
   run it: "The UI audit" below).
9. **`scripts/generate-og.py`** — an OG card, then revert every og file the script re-rendered
   that you did not mean to change (the recipe under "OG cards" below).
10. **`src/pages/feed.xml.ts`** — only if the route publishes dated entries.

Analytics needs nothing: `tests/web-analytics-integration.test.js` walks the `.astro` import
graph and asserts every page either renders the analytics component or renders something that
does, so a page on `BaseLayout` is instrumented by construction — and a page that bypasses
BaseLayout fails the test rather than silently going unmeasured.

## OG cards (`scripts/generate-og.py`)

Edit the card's lines in the script, then regenerate:

```sh
uv run --with pillow python3 scripts/generate-og.py
# keep ONLY the og files you meant to change (the script re-renders everything):
git status --porcelain public/og/ | awk '{print $2}' | grep -v <your-files> | xargs git checkout --
```

(Fonts: the script needs a real TTF and fails loudly if it can't find one — on macOS it uses
Menlo; the old silent bitmap-font fallback produced illegible cards.)

## The UI audit (`scripts/ui-audit.mjs`)

At four viewports it screenshots and runs axe on every page in `PAGES` and every dashboard tab,
and runs the link check on each tab in `LINK_GUARD_TABS` (`src/lib/link-guard.js`): a United
flight number, a tail the page loaded (the Starlink roster, the fleet database) or a hub code
inside a table row, list item or `[data-link-row]` must sit inside a link or button. Axe findings
are a report. An unlinked name, or a guarded tab that showed too little to check (no rows, no
loaded tails, none of a kind it must show, `LINK_GUARD_EXPECT`), fails the run (exit 1) and is
listed with its tab, viewport and row. Output goes to `audit-output/` (gitignored).

- **What it reads.** Live, Schedule, Fleet, Starlink, Weather and Stats, each as it first shows
  (the Fleet tab's All Aircraft, not its other sub-views). Live lists rows only after a search, so
  the audit types "UA" into its search box (opening the Filters sheet below `lg`), reads the
  results, then clears the box and closes the sheet; the search runs over the feed the page already
  has. My Flights is not checked: its rows are watched flights, and watching one would poll
  `/api/flight`. Sources prints no names.
- **A view's own name.** A region marked `data-link-self="ORD"` (the Schedule board) may print
  that hub as text: it is checked with that hub as `self` (`findUnlinkedNamesByRegion`).
- **A name printed plain on purpose** sits in an element of its own marked
  `data-link-row="<what it is>"`, which the audit reads as its own row
  (`td[data-link-row=status-note]`), with a `LINK_GUARD_ALLOW` entry for exactly that and a reason.
  Never allow a whole `tr` or `li` that also holds names that must link.

It audits production by default, and production fails the link check for any branch whose links
are not live yet. To audit a branch, build it and serve the build; `astro preview` proxies `/api`
to production (`astro.config.mjs`), so the tabs get live data:

```sh
bun run build
bunx astro preview --background --port 4387   # a port no other worktree is using
AUDIT_URL=http://localhost:4387 \
PLAYWRIGHT_CHROMIUM_PATH=~/Library/Caches/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-mac-arm64/chrome-headless-shell \
  bun run ui-audit
bunx astro preview stop
git checkout -- src/data/starlink-live.json && rm -rf dist
```

- `PLAYWRIGHT_CHROMIUM_PATH` is needed only when Playwright's own browser revision is not
  installed; point it at whichever `chrome-headless-shell` is under `~/Library/Caches/ms-playwright/`.
- `AUDIT_PAGES=index AUDIT_VIEWPORTS=mobile-390` narrows a quick run; the link check runs on `index`.
- The link check needs live data. With no `/api`, or with the Starlink schedule feed down, it
  fails with a coverage gap rather than passing on a thin tab, so read the gap line before the code.
