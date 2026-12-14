import type { VercelRequest, VercelResponse } from '../_types.js';
import { isAuthorizedCronRequest } from '../_cron-auth.js';
import { budgetWithin, withinBudget } from '../_bounded.js';
import { openMetarSharedStore } from '../_metar-shared.js';
import { fetchAndSaveStations } from '../metar.js';

const HUB_ICAOS = 'KEWR,KIAH,KORD,KDEN,KSFO,KLAX,KIAD,RJAA,PGUM';

// This job's maxDuration in vercel.json, and the most the edge-cache request may take within it.
const JOB_MAX_DURATION_MS = 30_000;
const WARM_TIMEOUT_MS = 25_000;
// How long the job waits for the hub saves before making the edge-cache request anyway.
const SAVE_WAIT_MS = 2_000;

/**
 * Cron job that keeps the METAR weather copies recent, every 5 minutes.
 *
 * 1. Asks the weather service for the nine hubs itself (api/metar.ts fetchAndSaveStations, no HTTP
 *    hop) and saves each answer to the shared copy (api/_metar-shared.ts) that every /api/metar
 *    instance reads. It always really asks, never answers itself from the copy. A hub that does not
 *    answer keeps its older copy, which ages; once that is past the freshness window, visitors'
 *    requests ask the weather service themselves. `stations` / `missing` count this fetch.
 * 2. Then calls /api/metar, which answers from the copies just saved, to warm the CDN entry for the
 *    page-load hub request: the nine hubs in collectMetarStations() order (tests pin the two
 *    together), with the client's `Accept: application/json` (every response varies on Accept).
 *    Other requests miss the CDN warm by design; they are answered from the shared copies.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const startedAt = Date.now();
  // Timing-safe, fails closed when CRON_SECRET is unset
  if (!isAuthorizedCronRequest(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const hubs = HUB_ICAOS.split(',');
    const fetched = await fetchAndSaveStations(hubs, openMetarSharedStore());
    // Wait for the saves (bounded), so the request below is answered from them.
    await withinBudget(fetched.saved, SAVE_WAIT_MS, undefined, () => {
      console.warn(`METAR shared copy: hub saves still running after ${SAVE_WAIT_MS} ms; warming anyway`);
    });
    const stationCount = fetched.answered.length;
    const missing = hubs.filter((id) => !fetched.answered.includes(id));

    const baseUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : 'http://localhost:3000';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), budgetWithin(WARM_TIMEOUT_MS, startedAt + JOB_MAX_DURATION_MS));

    const resp = await fetch(`${baseUrl}/api/metar?ids=${HUB_ICAOS}`, {
      signal: controller.signal,
      headers: { origin: 'https://theblueboard.co', Accept: 'application/json' },
    });
    clearTimeout(timeout);

    if (!resp.ok) {
      console.error('METAR cache warm failed:', resp.status, await resp.text());
      return res.status(502).json({ error: 'Cache warm failed', status: resp.status });
    }
    // Read the answer through (an unreadable one is still an error, as before); what it holds no
    // longer counts, since a hub the fetch above missed may be in it as a fallback.
    await resp.json();

    console.log(`METAR cache warmed: ${stationCount} stations`);
    // Name the gap so a short run (8 of 9 on the Sep 26 deploy) can be diagnosed from logs.
    if (missing.length) console.warn(`METAR cache warm missing ${missing.join(',')}`);

    return res.status(200).json({ ok: true, stations: stationCount, missing });
  } catch (e: any) {
    console.error('METAR cron error:', e);
    if (e.name === 'AbortError') {
      return res.status(504).json({ error: 'METAR cache warm timed out' });
    }
    return res.status(500).json({ error: 'Internal error' });
  }
}
