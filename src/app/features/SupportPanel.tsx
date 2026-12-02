/**
 * "Cover a day" on a computer (Dec 2 2026): the panel the desktop header's "Help cover a day"
 * control opens, from `md`, anchored under it. The control is the `PopoverTrigger` in
 * `shell/Header.tsx`; this is the content, placed inside the same `Popover`.
 *
 * Until now that control was a link straight to the any-amount Stripe page (`desktop-header`).
 * From Nov 22 to Dec 2 2026 it took about 8 tracked clicks and no payment, while on a phone the
 * same slot opens the amounts first (`features/SupportSheet.tsx`), and that sheet took a payment on
 * Nov 30. So the desktop gets the same amounts (`features/SupportAmounts.tsx`, labelled
 * `desktop-header-<amount>` and `desktop-header-other`), as a surface that suits a wide screen: a
 * Popover, aligned to the control's end, about 22rem wide and never wider than the window.
 *
 * It opens only on the visitor's own click (`openSupportSheet('desktop-header', control)`, one
 * `support_open` per open). The control again, Escape or a click outside closes it. On open the
 * panel itself takes focus, announced by its title, as the phone sheet does; on close focus goes
 * back to the control when it would otherwise be lost (Escape, the control, a click on nothing
 * focusable), and stays where the visitor put it when a click outside landed on something that
 * takes focus (the map, the search field): `src/lib/focus-return.js`, the rule every sheet uses.
 *
 * It is not modal. While it is open the email dialog does not open (its pause rule waits while any
 * `role="dialog"` is on the page, this panel included) and the engagement slot's asks wait
 * (`useHeldWhileSupportPanelOpen`, state/support-sheet.ts). If the window narrows below `md` while
 * it is open, it closes: its control is hidden there and the phone icon takes over.
 */

import { useEffect } from 'react';
import type { ReactNode } from 'react';

import { focusContentOnOpen } from '@/components/ui/dialog';
import { PopoverContent } from '@/components/ui/popover';
import { focusReturnTarget, wasFocusLost } from '@/lib/focus-return.js';
import { closeSupportSheet, supportSheetOpener, useSupportSheet } from '../state/support-sheet';
import { SupportAmounts } from './SupportAmounts';

const TITLE_ID = 'support-panel-title';
const CORE_ID = 'support-panel-core';

/** Tailwind's `md`: where the panel's control shows (`hidden md:inline-flex`). */
export const SUPPORT_PANEL_QUERY = '(min-width: 768px)';

/** The panel's title, the SheetTitle's look without the room for a ✕ (the panel has none). */
function Title({ children }: { children: ReactNode }) {
  return (
    <h2 id={TITLE_ID} className="font-heading text-base font-medium text-foreground">
      {children}
    </h2>
  );
}

/** The core line, as the sheet shows it. */
function Core({ children }: { children: ReactNode }) {
  return (
    <p id={CORE_ID} className="mt-1 text-sm text-foreground">
      {children}
    </p>
  );
}

/** Close the panel when the window narrows below `md`, where its control is hidden. */
function useCloseBelowMd(open: boolean): void {
  useEffect(() => {
    if (!open || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(SUPPORT_PANEL_QUERY);
    const onChange = () => {
      if (!query.matches) closeSupportSheet();
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [open]);
}

export function SupportPanelContent() {
  const open = useSupportSheet() === 'desktop-header';
  useCloseBelowMd(open);

  const returnFocus = (event: Event) => {
    // Radix's own rule for a non-modal popover leaves focus on <body> after a click outside.
    event.preventDefault();
    const target = focusReturnTarget({
      opener: supportSheetOpener(),
      focusWasLost: wasFocusLost({ activeElement: document.activeElement }),
    });
    target?.focus();
  };

  return (
    <PopoverContent
      side="bottom"
      align="end"
      // Measured Dec 2 2026 with a mouse at 768, 1024, 1081 and 1440 px: the control is 32 px tall
      // and ends 8 px above the 48 px header's foot, so the panel's top meets the header's edge.
      sideOffset={8}
      collisionPadding={8}
      aria-labelledby={TITLE_ID}
      aria-describedby={CORE_ID}
      // The panel itself takes focus, announced by its title, rather than ringing the $5.
      onOpenAutoFocus={focusContentOnOpen}
      onCloseAutoFocus={returnFocus}
      className="max-h-(--radix-popover-content-available-height) w-[min(22rem,calc(100vw-1rem))] gap-0 overflow-y-auto p-4"
    >
      <SupportAmounts placement="desktop-header" Title={Title} Core={Core} />
    </PopoverContent>
  );
}
