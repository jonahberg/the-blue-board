// ═══ COUNT-MODE TALLY ═══
// With FR24_SUMMARY_LIMIT_MODE unset ("count"), /api/flight-times, /api/fr24-flight and
// /api/aircraft-history answer exactly as they did before their limits and input checks, and only
// count what enforce mode would have done differently. One tally per function per instance holds
// those counts by kind (a fixed phrase, never a visitor's address or a flight number) and writes them
// as one log line at most once a minute. Counts not yet written when an instance goes quiet are not
// written; the line is a sample of what enforce mode would change, not an exact total.
//
// Pure apart from the clock and the log it is given. Tested in tests/count-tally.test.js.

/**
 * @param {string} name  the function, e.g. 'fr24-flight'.
 * @param {{ intervalMs?: number, now?: () => number, log?: (line: string) => void }} [options]
 * @returns {{ add: (kind: string) => void }}
 */
export function createCountTally(name, { intervalMs = 60_000, now = () => Date.now(), log = (line) => console.warn(line) } = {}) {
  /** kind → count since the last line */
  const counts = new Map();
  let sinceMs = null;
  let lastLineMs = null;

  return {
    /** Count one case of `kind`; write the line when a minute has passed since the last one. */
    add(kind) {
      const t = now();
      if (sinceMs === null) sinceMs = t;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
      if (lastLineMs !== null && t - lastLineMs < intervalMs) return;
      const parts = [...counts].map(([k, n]) => `${k} ${n} ${n === 1 ? 'time' : 'times'}`);
      log(`${name} in count mode would have ${parts.join('; ')} since ${new Date(sinceMs).toISOString()}`);
      counts.clear();
      sinceMs = null;
      lastLineMs = t;
    },
  };
}
