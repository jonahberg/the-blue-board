// Live publication uses the same one-hour freshness boundary as the hub strip.
// The wider three-hour window is still useful for historical network analysis.
import { boardAsOfMs, boardCoverageGapSec, HUB_READING_STALE_MS, networkReadings } from './hub-health.js';

export function currentBriefBoards(irops, nowMs) {
  const hubMetrics = {};
  const excluded = [];
  const deadlines = new Map();
  for (const [hub, board] of Object.entries(irops.hubMetrics ?? {})) {
    const built = boardAsOfMs(board?.generatedAt);
    const gap = boardCoverageGapSec({
      generatedAtSec: board?.generatedAt, dayEndSec: board?.boardDayEndSec, nowSec: nowMs / 1000,
    });
    // A final previous-day board covers the whole day even several hours after midnight.
    if (built === null || built > nowMs + 60_000 || gap === null || gap * 1000 > HUB_READING_STALE_MS) {
      if (board?.total > 0 || board?.operated > 0) excluded.push(hub);
      continue;
    }
    hubMetrics[hub] = board;
    const end = Number(board?.boardDayEndSec) * 1000;
    // A closed day cannot accumulate another hour of unobserved departures.
    if (board?.total > 0 && !(end > 0 && end <= nowMs)) {
      deadlines.set(hub, Math.min(built + HUB_READING_STALE_MS, end > 0 ? end : Infinity));
    }
  }
  // Never relabel a network total built from old boards as a total of the remaining subset.
  const current = { ...irops, hubMetrics };
  if (excluded.length) {
    delete current.cancellations;
    if (excluded.some(h => !Array.isArray(irops.indexHubs) || irops.indexHubs.includes(h))) delete current.score;
  }
  // A small station without enough operated flights cannot age out an on-time comparison.
  const readingHubs = Object.keys(networkReadings(hubMetrics, { nowMs }).readings);
  return { current, excluded, deadlines, readingHubs };
}

// Persist expiry with the supporting facts, independent of when the model ran or last rechecked.
export function stampBoardExpiry(facts, deadlines, readingHubs = [...deadlines.keys()]) {
  const first = Math.min(...deadlines.values());
  const firstReading = Math.min(...readingHubs.map(hub => deadlines.get(hub) ?? Infinity));
  return facts.map(f => {
    if (!/^(otp\.|cxl\.|net\.(?:index|status)$)/.test(f.id)) return f;
    // A ranking, comparison or network-wide figure needs all of its source boards.
    const until = f.id === 'cxl.' + f.hub || (f.id === 'otp.' + f.hub && !f.outlier)
      ? deadlines.get(f.hub) : f.id.startsWith('otp.') ? firstReading : first;
    return Number.isFinite(until) ? { ...f, boardExpiresAt: until } : f;
  });
}
