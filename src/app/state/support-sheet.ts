/**
 * Which placement has "Cover a day" open, or null: the phone's bottom sheet
 * (`features/SupportSheet.tsx`, `mobile-header` and `mobile-more`) or, since Dec 2 2026, the
 * desktop header's panel (`features/SupportPanel.tsx`, `desktop-header`, from `md`). Both show the
 * same amounts (`features/SupportAmounts.tsx`); each renders only for its own placements, so the
 * phone sheet never opens for `desktop-header` and the panel never opens for a phone placement.
 *
 * A module store, like the engagement store, because the openers live in different shells: the
 * header's two support controls (`shell/Header.tsx`) and the More sheet's "Help cover a day" row
 * (`mobile-more`, `shell/MobileNav.tsx`), while the sheet is mounted once by `Dashboard.tsx`.
 * Opening it is the visitor's own click or tap, never a timer: this is not an engagement surface
 * that pounces (DESIGN.md "Engagement surfaces stay quiet").
 *
 * `openSupportSheet` reports the open as `support_open` (src/lib/support-tracking.js) once per
 * open, from the action itself, and remembers the control that opened it so focus can go back
 * there on close, even where a tap does not focus a button (iOS Safari).
 *
 * The desktop panel is not modal, so the late surfaces that could otherwise arrive beside it ask
 * `useHeldWhileSupportPanelOpen` before they show (see there).
 */

import { useEffect, useState, useSyncExternalStore } from 'react';

import { trackSupportOpen } from '@/lib/support-tracking.js';

export type SupportSheetFrom = 'mobile-header' | 'mobile-more' | 'desktop-header';

/** The phone sheet's placements (below `md`: the header icon and the More sheet's row). */
export type PhoneSheetFrom = Exclude<SupportSheetFrom, 'desktop-header'>;

/** Is this one of the phone sheet's placements, rather than the desktop panel's? */
export function isPhoneSheetFrom(placement: SupportSheetFrom | null): placement is PhoneSheetFrom {
  return placement === 'mobile-header' || placement === 'mobile-more';
}

let from: SupportSheetFrom | null = null;
let opener: HTMLElement | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Open the sheet for `placement`; `control` is where focus returns when it closes. */
export function openSupportSheet(placement: SupportSheetFrom, control: HTMLElement | null = null): void {
  if (from === placement) return;
  from = placement;
  opener = control;
  trackSupportOpen(placement);
  emit();
}

export function closeSupportSheet(): void {
  if (from === null) return;
  from = null;
  emit();
}

/** The control that opened the sheet last, if it is still on the page. */
export function supportSheetOpener(): HTMLElement | null {
  return opener && opener.isConnected ? opener : null;
}

export function useSupportSheet(): SupportSheetFrom | null {
  return useSyncExternalStore(
    subscribe,
    () => from,
    () => null,
  );
}

/**
 * May a late surface show now? `ready` is its own answer; this holds its ARRIVAL while the
 * desktop panel is open, and lets it in when the panel closes. One already on screen when the
 * panel opens stays (taking it away would move the map under the visitor's pointer).
 *
 * Dec 2 2026: the phone sheet is modal, and `useDeepUsePause` already keeps the email dialog from
 * opening over any open dialog, the panel included (its content is a `role="dialog"`). The two
 * strips in the engagement slot (the support strip and the email strip, the deep-use asks) check
 * nothing of the kind: on their moment they would arrive at the foot of the window while the
 * visitor is reading the amounts at its top. They ask this instead. Keyed on the desktop panel
 * alone, so nothing changes under the phone sheet.
 */
export function useHeldWhileSupportPanelOpen(ready: boolean): boolean {
  const panelOpen = useSupportSheet() === 'desktop-header';
  // Whether the surface was on screen at the last commit: a surface that went away and comes
  // back is arriving again.
  const [onScreen, setOnScreen] = useState(false);
  const show = ready && (onScreen || !panelOpen);
  useEffect(() => {
    setOnScreen(show);
  }, [show]);
  return show;
}

/** Test seam: closed, with no opener. */
export function resetSupportSheet(): void {
  from = null;
  opener = null;
  emit();
}
