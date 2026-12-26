import type { VercelRequest, VercelResponse } from './_types.js';
import { articles } from '../src/data/news/index.js';
import { newsSitemap } from '../src/lib/news-sitemap.js';

export default function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }
  const { xml, maxAge } = newsSitemap(articles, Date.now());
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${maxAge}, must-revalidate`);
  return res.status(200).send(req.method === 'HEAD' ? '' : xml);
}
