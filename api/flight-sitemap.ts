import type { VercelRequest, VercelResponse } from './_types.js';
import { boundedQuery } from './_bounded.js';
import { getSupabaseAdmin } from './_schedule-snapshots.js';
import { createRateLimiter } from './_rate-limit.js';
import { SITE_URL } from '../src/lib/site.js';
import { directory } from '../src/lib/flight-directory.js';
import { addDays } from '../src/lib/flight-page.js';
import { activeNumbers } from '../src/lib/flight-record.js';

const limited = createRateLimiter('flight-sitemap', 15);
let cached: { body: string; at: number } | undefined;
let pending: Promise<string> | undefined;
let retryAfter = 0;

async function build(now: number) {
  const db = await getSupabaseAdmin();
  if (!db) throw Error('No archive');
  const today = new Date(now).toISOString().slice(0,10);
  const rows = [];
  // Split the fixed list to fit PostgREST URL and row limits. Never publish
  // an empty/partial sitemap during an outage or scan on user-supplied input.
  async function batch(start: number) {
    const ids = directory.slice(start,start+50).map(f => f.ident);
    const result = await boundedQuery<any>(db!.from('flight_history')
      .select('flight_no,origin,dest,service_date,outcome,sched_dep,dep_at,dep_basis')
      .in('flight_no',ids).gte('service_date',addDays(today,-7)).lt('service_date',addDays(today,2))
      .limit(1000).retry(false), Math.min(1800, now + 7000 - Date.now()));
    if (result.error || !result.data?.length || result.data.length >= 1000) throw Error('Incomplete archive');
    return result.data;
  }
  for (let i = 0; i < directory.length; i += 150) {
    const offsets = [i,i+50,i+100].filter(start => start < directory.length);
    const results = await Promise.all(offsets.map(batch));
    for (const result of results) rows.push(...result);
  }
  const ids = activeNumbers(rows,today);
  if (ids.length < 100) throw Error('Coverage too low');
  const body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    ids.map(id => '<url><loc>' + SITE_URL + '/flight/' + id + '</loc></url>').join('\n') + '\n</urlset>';
  cached = {body,at:now};
  return body;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control','no-store');
  if (!['GET','HEAD'].includes(req.method || '')) {
    res.setHeader('Allow','GET, HEAD');
    return res.status(405).end();
  }
  if (limited(req)) return res.status(429).end();
  const now = Date.now();
  let body = cached?.body;
  if ((!cached || now - cached.at > 3600_000) && now >= retryAfter) {
    pending ??= build(now).finally(() => { pending = undefined; });
    try { body = await pending; } catch { retryAfter = now + 60_000; }
  }
  if (!body || !cached || now - cached.at > 86400_000) {
    res.setHeader('Retry-After','300');
    return res.status(503).end();
  }
  res.setHeader('Content-Type','application/xml; charset=utf-8');
  res.setHeader('Cache-Control','public, max-age=0, s-maxage=3600, stale-while-revalidate=3600');
  return res.status(200).send(req.method === 'HEAD' ? '' : body);
}
