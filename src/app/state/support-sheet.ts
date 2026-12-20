/**
 * Which placement has "Cover a day" open, or null: the phone's bottom sheet
 * (`features/SupportSheet.tsx`, `mobile-header` and `mobile-more`) or, since Dec 2 2026, the
 * desktop header's panel (`features/SupportPanel.tsx`, `desktop-header`, from `md`). Both show the
 * same amounts (`features/SupportAmounts.tsx`); each renders only for its own placements, so the
 * phone sheet never opens for `desktop-header` and the panel never opens for a phone placement.
 *
 * A module store, like the engagement store, because the openers live in different shells: the
 * header's two support controls (`shell/Header.tsx`) and the More sheet's "Donate" row
 * (`mobile-more`, `shell/MobileNav.tsx`), while the sheet is mounted once by `Dashboard.tsx`.
 * Opening it is the visitor's own click or tap, never a timer: this is not an engagement surface
 * that pounces (DESIGN.md "Engagement surfaces stay quiet").
 *
 * `openSupportSheet` reports the open as `support_open` (src/lib/support-tracking.js) once per
 * open, from the action itself, and remembers the control that opened it so focus can go back
 * there on close, even where a tap does not focus a button (iOS Safari).
 *
 * The desktop panel is not modal, so the late surfaces that could otherwise arrive beside it ask
 * `useSupportStripVisible` before they show (see there).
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
 * Check the mounted backdrops as well as application state. More and Watched flights
 * own their open state locally. The non-modal desktop flight panel has no backdrop.
 * Once the strip appears, leave it in place so opening a panel can't move the map.
 */
export function useSupportStripVisible(ready: boolean, blocked: boolean): boolean {
  const amountPickerOpen = useSupportSheet() !== null;
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    if (!ready) {
      setOnScreen(false);
      return;
    }
    if (onScreen || blocked || amountPickerOpen) return;
    const findBackdrop = () =>
      document.querySelector('[data-slot="sheet-overlay"], [data-slot="dialog-overlay"], [role="alertdialog"]');
    let backdrop = findBackdrop();
    if (!backdrop) {
      setOnScreen(true);
      return;
    }
    // Listen only while a qualifying visit is waiting for a modal to leave.
    const observer = new MutationObserver(() => {
      if (backdrop?.isConnected) return;
      backdrop = findBackdrop();
      if (backdrop || document.hidden) return;
      observer.disconnect();
      setOnScreen(true);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [ready, onScreen, blocked, amountPickerOpen]);
  return ready && onScreen;
}

/** Test seam: closed, with no opener. */
export function resetSupportSheet(): void {
  from = null;
  opener = null;
  emit();
}
