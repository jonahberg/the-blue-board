/**
 * "Cover a day" status for the island: one fetch of `/api/support-status`, shared by the
 * deep-use strip (`features/SupportStrip.tsx`), the About section (`features/CoverADay.tsx`) and
 * the ⓘ menu's cost meter (`features/SupportMeter.tsx`).
 *
 * Fetched only when one of them is about to show (never on page load), kept for five minutes,
 * and read back through `parseSupportStatus` (src/lib/cover-a-day.js). Every failure — the
 * endpoint missing (as it is behind `astro preview`'s production proxy until this ships), a
 * non-200, a malformed body, a body for a different Central date — becomes
 * `{configured: false}`, and the surfaces then make no coverage claim at all. Since Dec 2026 a
 * failed read never replaces a good status from an earlier read that is still for today: that one
 * stays on screen, with its age, so the next read comes when it would have.
 *
 * After a tap on a support link (Dec 2026). The visitor may be paying in the new tab, and the
 * endpoint's answer is shared at the CDN (about a minute, then a minute more while it refreshes)
 * and remembered by the server for 30 s, so the plain URL can go on answering from before the
 * payment. For the 30 minutes after a tap:
 *   - the tab's return, while a surface shows the status, or else the next surface opened, reads
 *     it once under a query the CDN has never seen (the endpoint ignores its query string);
 *   - if that answer shows no change from the status held at the tap, it is read once more 45 s
 *     later (past the server's 30 s memory), only if a surface still shows it and the tab is
 *     visible; then no more: at most two extra requests a tap, no repeating timer;
 *   - an answer that still shows today open is kept for 60 s, not five minutes, so reopening a
 *     surface asks again.
 * Whatever is kept, a look at a moment the plain five-minute rule would read again reads too, so
 * nothing shown is ever older than that rule alone would show (other visitors keep the CDN's copy
 * moving, and a 60 s keep could otherwise straddle the moment the plain rule takes a newer one).
 * The tap is kept in session storage too, so a trip to the payment page in the same tab keeps it.
 * A visitor who never taps one gets exactly the five-minute behaviour above.
 */

import { useEffect, useState } from 'react';

import { parseSupportStatus } from '@/lib/cover-a-day.js';
import { supportPlacement } from '@/lib/support-tracking.js';
import { safeSessionStorage } from './storage';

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
/** How long after a tap on a support link the status is read past the CDN's copy. */
export const SUPPORT_TAP_WINDOW_MS = 30 * 60_000;
/** The second read after a tap, when the first showed no change: past the server's 30 s memory. */
export const SUPPORT_TAP_RECHECK_MS = 45_000;
/** Inside that window, how long an answer that still shows today open is kept. */
export const SUPPORT_TAP_OPEN_HOLD_MS = 60_000;

const STATUS_URL = '/api/support-status';
const TAP_SESSION_KEY = 'bb_support_tap';

/** The status on hand: when it was read, how long it is kept, and the body it came from. */
type Kept = { at: number; holdMs: number; value: SupportStatus; json: unknown };
/** The last tap on a support link: when, what was held then, and how many reads it has had. */
type Tap = { at: number; before: string | null; reads: number };

let kept: Kept | null = null;
let inFlight: Promise<SupportStatus> | null = null;
let tap: Tap | null = null;
let tapRead: Promise<SupportStatus> | null = null;
let recheck: ReturnType<typeof setTimeout> | null = null;
let watching = false;
/** One per surface showing the status now: hands it an answer read after a tap. */
const showing = new Set<(value: SupportStatus) => void>();
/**
 * When the plain five-minute rule last read (the moment its answer came in). A look at a moment
 * that rule would read again always reads, even inside a 60 s keep after a tap: what shows is then
 * never older than the plain rule alone would show, and that rule's reads are the only plain reads
 * a visitor who never taps makes.
 */
let ruleAt: number | null = null;

/** What a payment can change, to tell whether an answer differs from the one held at the tap. */
function fingerprint(value: SupportStatus | undefined): string | null {
  if (!value?.configured) return null;
  return JSON.stringify([value.year, value.month, value.nextOpenDate, value.days]);
}

function tapWindowOpen(now: number): boolean {
  return tap !== null && now >= tap.at && now - tap.at < SUPPORT_TAP_WINDOW_MS;
}

function holdFor(value: SupportStatus, now: number): number {
  return tapWindowOpen(now) && value.configured && !value.todayCovered ? SUPPORT_TAP_OPEN_HOLD_MS : SUPPORT_STATUS_TTL_MS;
}

/** Take one answer in: a good one is kept; a failed one leaves a good earlier one in place. */
function settle(json: unknown, forRule: boolean): SupportStatus {
  const now = Date.now();
  if (forRule) ruleAt = now;
  const value = parseSupportStatus(json, now) as SupportStatus;
  if (value.configured) {
    kept = { at: now, holdMs: holdFor(value, now), value, json };
    return value;
  }
  // The earlier status stays only while it is still for today's Central date.
  if (kept?.value.configured && (parseSupportStatus(kept.json, now) as SupportStatus).configured) return kept.value;
  kept = { at: now, holdMs: SUPPORT_STATUS_TTL_MS, value, json: null };
  return value;
}

function read(url: string, forRule: boolean): Promise<SupportStatus> {
  return fetch(url, { headers: { Accept: 'application/json' } })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null)
    .then((json) => settle(json, forRule));
}

/** A read already under way stands in for the five-minute rule's read at this moment. */
function markRule(value: SupportStatus): SupportStatus {
  ruleAt = Date.now();
  return value;
}

function saveTap(): void {
  try {
    if (tap) safeSessionStorage()?.setItem(TAP_SESSION_KEY, JSON.stringify(tap));
    else safeSessionStorage()?.removeItem(TAP_SESSION_KEY);
  } catch {
    /* private mode / quota: the tap is kept in memory only */
  }
}

/** A tap from earlier in this session (a trip to the payment page in the same tab), if any. */
function restoreTap(now: number): void {
  try {
    const saved = JSON.parse(safeSessionStorage()?.getItem(TAP_SESSION_KEY) ?? 'null');
    const valid =
      saved &&
      Number.isFinite(saved.at) &&
      (saved.before === null || typeof saved.before === 'string') &&
      Number.isInteger(saved.reads) &&
      saved.reads >= 0 &&
      saved.reads <= 2;
    if (valid) tap = { at: saved.at, before: saved.before, reads: saved.reads };
    if (!valid || !tapWindowOpen(now)) tap = null;
  } catch {
    tap = null;
  }
}

/** The read after a tap: a query the CDN has never seen, so not its copy from before the tap. */
function readAfterTap(forRule = false): Promise<SupportStatus> {
  const current = tap as Tap;
  current.reads += 1;
  saveTap();
  const request = read(`${STATUS_URL}?after=${current.at}&read=${current.reads}`, forRule)
    .then((value) => {
      for (const show of [...showing]) show(value);
      const unchanged =
        current.before === null ? !(value.configured && value.todayCovered) : fingerprint(value) === current.before;
      if (current === tap && current.reads === 1 && unchanged) scheduleRecheck();
      return value;
    })
    .finally(() => {
      if (tapRead === request) tapRead = null;
    });
  tapRead = request;
  return request;
}

function scheduleRecheck(): void {
  if (recheck) return;
  recheck = setTimeout(() => {
    recheck = null;
    if (!tap || tap.reads !== 1 || !tapWindowOpen(Date.now())) return;
    if (document.visibilityState !== 'visible' || showing.size === 0) return;
    void readAfterTap();
  }, SUPPORT_TAP_RECHECK_MS);
}

/** The first read after a tap is still owed. */
function readOwed(now: number): boolean {
  return tapWindowOpen(now) && (tap as Tap).reads === 0;
}

/**
 * Taps on support links (a click, or a middle-click, which opens one in a new tab) and the tab's
 * return. Installed once, by the first surface or read; picks up a tap from earlier in the session.
 */
function watchForTaps(): void {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  restoreTap(Date.now());
  const onTap = (event: MouseEvent) => {
    if (event.type === 'auxclick' && event.button !== 1) return;
    const target = event.target as Element | null;
    const anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
    if (!supportPlacement(anchor)) return;
    tap = { at: Date.now(), before: fingerprint(kept?.value), reads: 0 };
    if (recheck) clearTimeout(recheck);
    recheck = null;
    saveTap();
  };
  document.addEventListener('click', onTap, true);
  document.addEventListener('auxclick', onTap, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || tapRead || showing.size === 0) return;
    if (readOwed(Date.now())) void readAfterTap();
  });
}

/** The status, from what is kept or one shared request. Never rejects. */
export function loadSupportStatus(now: number = Date.now()): Promise<SupportStatus> {
  watchForTaps();
  const ruleDue = ruleAt === null || now - ruleAt >= SUPPORT_STATUS_TTL_MS;
  if (tapRead) return ruleDue ? tapRead.then(markRule) : tapRead;
  if (readOwed(now)) return readAfterTap(ruleDue);
  if (!ruleDue && kept && now - kept.at < kept.holdMs) return Promise.resolve(kept.value);
  if (inFlight) return ruleDue ? inFlight.then(markRule) : inFlight;
  inFlight = read(STATUS_URL, ruleDue).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Test seam: forget the kept status and any tap. */
export function resetSupportStatus(): void {
  kept = null;
  inFlight = null;
  ruleAt = null;
  tap = null;
  tapRead = null;
  if (recheck) clearTimeout(recheck);
  recheck = null;
  saveTap();
}

/**
 * The status once `active` has been true at least once; null until it has arrived. A surface
 * that needs it to decide whether to show at all waits for it rather than flashing a claim.
 */
export function useSupportStatus(active: boolean): SupportStatus | null {
  const [status, setStatus] = useState<SupportStatus | null>(() => kept?.value ?? null);
  useEffect(() => {
    watchForTaps();
  }, []);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    const show = (value: SupportStatus) => {
      if (live) setStatus(value);
    };
    showing.add(show);
    loadSupportStatus().then(show);
    return () => {
      live = false;
      showing.delete(show);
    };
  }, [active]);
  return status;
}
