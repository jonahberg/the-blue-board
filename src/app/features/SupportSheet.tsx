/**
 * "Cover a day" on a phone (Nov 22 2026): a small bottom sheet opened by the phone header's
 * support icon (`mobile-header`) or the More sheet's "Help cover a day" row (`mobile-more`).
 * It never opens for the desktop header's control (`desktop-header`, from `md`), which opens the
 * same amounts as a panel under it (`features/SupportPanel.tsx`, Dec 2 2026).
 *
 * The icon used to go straight to the any-amount Stripe page: from Nov 12 to Nov 22 2026 it was
 * tapped 11 times and nobody paid. Now the amounts come first, in the site's existing words: the
 * body is `features/SupportAmounts.tsx`, shared with the desktop panel (the core line; the line of
 * truth about today when /api/support-status can vouch for it, and nothing claimed when it cannot;
 * the amount ladder, whose $17 names the day it would cover when that can be said; and, when the
 * status is known, a way to this month's calendar in About). The About section's calendar
 * (`CoverADay`) is not reused here: with it the sheet measured taller than a 390×659 phone screen.
 *
 * The open itself is `support_open` (`state/support-sheet.ts`). It opens only on the visitor's own
 * tap, so it is not an engagement surface that pounces; being modal, it also keeps the deep-use
 * email strip from arriving under it. Escape, a tap on the dimmed board or the ✕ closes it, and
 * focus goes back to the control that opened it. If the window widens past `md` while it is open
 * (a tablet turned to landscape), it stays open: it still works at any width.
 */

import { useRef } from 'react';
import type { ReactNode } from 'react';

import { focusContentOnOpen } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { closeSupportSheet, isPhoneSheetFrom, supportSheetOpener, useSupportSheet } from '../state/support-sheet';
import type { PhoneSheetFrom } from '../state/support-sheet';
import { SupportAmounts } from './SupportAmounts';

/** The sheet's title: its dialog's name, clear of the ✕ in the corner. */
function Title({ children }: { children: ReactNode }) {
  return <SheetTitle className="pr-12">{children}</SheetTitle>;
}

/** The core line: its dialog's description. */
function Core({ children }: { children: ReactNode }) {
  return <SheetDescription className="mt-1 text-foreground">{children}</SheetDescription>;
}

export default function SupportSheet() {
  // The phone's placements only: the desktop header's opens its own panel.
  const stored = useSupportSheet();
  const from = isPhoneSheetFrom(stored) ? stored : null;
  // The placement outlives the open state through the closing animation, so the links keep
  // their labels while they slide away.
  const last = useRef<PhoneSheetFrom>('mobile-header');
  if (from) last.current = from;
  const placement = last.current;

  const returnFocus = (event: Event) => {
    const control = supportSheetOpener();
    if (!control) return;
    event.preventDefault();
    control.focus();
  };

  return (
    <Sheet open={from !== null} onOpenChange={(open) => (open ? undefined : closeSupportSheet())}>
      <SheetContent
        side="bottom"
        // The sheet itself takes focus, announced by its title, rather than ringing the $5.
        onOpenAutoFocus={focusContentOnOpen}
        onCloseAutoFocus={returnFocus}
        className="max-h-[85dvh] gap-0 overflow-y-auto rounded-t-xl"
      >
        <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <SupportAmounts placement={placement} Title={Title} Core={Core} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
