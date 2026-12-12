/**
 * "Cover a day" status for the island: one fetch of `/api/support-status`, shared by the
 * deep-use strip (`features/SupportStrip.tsx`), the About section (`features/CoverADay.tsx`) and
 * the ⓘ menu's cost meter (`features/SupportMeter.tsx`).
 *
 * Fetched only when one of them is about to show (never on page load), kept for five minutes,
 * and read back through `parseSupportStatus` (src/lib/cover-a-day.js). Since Dec 2026 the kept
 * status is dropped when a support link is clicked and when the tab becomes visible again, and a
 * surface showing it reads it again at once: a visitor back from paying in the payment tab sees
 * the day they covered, not five more minutes of "No one has covered today yet." The endpoint is
 * cached at the CDN for about a minute, so this adds no real load. Every failure — the
 * endpoint missing (as it is behind `astro preview`'s production proxy until this ships), a
 * non-200, a malformed body, a body for a different Central date — becomes
 * `{configured: false}`, and the surfaces then make no coverage claim at all.
 */

import { useEffect, useState } from 'react';

import { parseSupportStatus } from '@/lib/cover-a-day.js';
import { supportPlacement } from '@/lib/support-tracking.js';

export type CoveredDay = { day: number; by: string };

export type SupportStatus =
  | { configured: false }
  | {
      configured: true;
      year: number;
      month: number;
      daysInMonth: number;
      today: number;
      daysCovered: number;
      todayCovered: boolean;
      todayBy: string | null;
      /** The first open day on or after today ('YYYY-MM-DD'), or null if none within a year. */
      nextOpenDate: string | null;
      days: CoveredDay[];
      dailyCostUsd: number;
    };

export const SUPPORT_STATUS_TTL_MS = 5 * 60_000;

let cached: { at: number; value: SupportStatus } | null = null;
let inFlight: Promise<SupportStatus> | null = null;
/** One per surface showing the status now: asks it to read the status again. */
const rereaders = new Set<() => void>();
let watching = false;

/** Forget the kept status, and have every surface showing it read it again. */
function dropCachedStatus(): void {
  cached = null;
  for (const reread of [...rereaders]) reread();
}

/**
 * The moments a visitor may just have paid: a click (or middle-click) on a support link, which
 * opens the payment page in a new tab, and the tab becoming visible again. Installed once, with
 * the first read, so a page that never shows the status never listens.
 */
function watchForPayment(): void {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  const onClick = (event: Event) => {
    const target = event.target as Element | null;
    const anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
    if (supportPlacement(anchor)) dropCachedStatus();
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('auxclick', onClick, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') dropCachedStatus();
  });
}

/** The status, from the five-minute cache or one shared request. Never rejects. */
export function loadSupportStatus(now: number = Date.now()): Promise<SupportStatus> {
  watchForPayment();
  if (cached && now - cached.at < SUPPORT_STATUS_TTL_MS) return Promise.resolve(cached.value);
  if (inFlight) return inFlight;
  inFlight = fetch('/api/support-status', { headers: { Accept: 'application/json' } })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null)
    .then((json) => {
      const value = parseSupportStatus(json, Date.now()) as SupportStatus;
      cached = { at: Date.now(), value };
      return value;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Test seam: forget the cached status. */
export function resetSupportStatus(): void {
  cached = null;
  inFlight = null;
}

/**
 * The status once `active` has been true at least once; null until it has arrived. A surface
 * that needs it to decide whether to show at all waits for it rather than flashing a claim.
 */
export function useSupportStatus(active: boolean): SupportStatus | null {
  const [status, setStatus] = useState<SupportStatus | null>(() => cached?.value ?? null);
  // Bumped when the kept status is dropped while this surface shows it, to read it again. The
  // status on screen stays until the new one arrives.
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    loadSupportStatus().then((value) => {
      if (live) setStatus(value);
    });
    const reread = () => setRound((n) => n + 1);
    rereaders.add(reread);
    return () => {
      live = false;
      rereaders.delete(reread);
    };
  }, [active, round]);
  return status;
}
