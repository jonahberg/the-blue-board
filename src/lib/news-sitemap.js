import { xmlEscape } from './buildMetadata.js';
import { SITE_URL } from './site.js';

const WINDOW_MS = 48 * 60 * 60 * 1000;

// Evaluate at request time so stories age out even between deployments. An empty
// sitemap is intentional: https://developers.google.com/search/docs/crawling-indexing/sitemaps/news-sitemap
export function newsSitemap(articles, now) {
  let maxAge = 3600;
  const recent = articles.filter((a) => {
    // The source stores dates only. Use the same UTC noon as the RSS feed.
    const published = Date.parse(a.date + 'T12:00:00Z');
    const expires = published + WINDOW_MS;
    if (now >= expires) return false;
    const nextChange = now < published ? published : expires;
    maxAge = Math.min(maxAge, Math.floor((nextChange - now) / 1000));
    return now >= published;
  });

  const entries = recent.map(
    (a) => `  <url>
    <loc>${xmlEscape(`${SITE_URL}/news/${a.slug}`)}</loc>
    <news:news>
      <news:publication>
        <news:name>The Blue Board</news:name>
        <news:language>en</news:language>
      </news:publication>
      <news:publication_date>${a.date}T12:00:00Z</news:publication_date>
      <news:title>${xmlEscape(a.title)}</news:title>
    </news:news>
  </url>`
  );

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${entries.join('\n')}
</urlset>
`;

  return { xml, maxAge };
}
