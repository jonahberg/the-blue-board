/**
 * The "Cover a day" amounts, the one body shared by the phone's bottom sheet
 * (`features/SupportSheet.tsx`) and, from `md`, the desktop header's panel
 * (`features/SupportPanel.tsx`). Moved out of the sheet on Dec 2 2026 so the two surfaces cannot
 * drift: same words, same ladder, same labels, built by `supportSheetCopy` (src/lib/cover-a-day.js)
 * for the placement that opened it.
 *
 * In order: the title; the core line; the line of truth about today when /api/support-status can
 * vouch for it; the amount ladder ($5, $10, $17, $100, Other amount), whose $17 names the day it
 * would cover when that can be said; or, when no amount has a fixed link, one "Help cover a day";
 * the name line; and, when the status is known, "See this month's days in About", which closes the
 * surface and opens About.
 *
 * Nothing moves once the surface is open (Dec 12 2026). The amounts show at once and the status
 * arrives a moment later, or never; so the line about today and the About link's row each keep
 * their place from the first frame, empty until there is something to put in them, whatever the
 * status turns out to be. The phone's sheet sits on the bottom of the screen and is as tall as what
 * is in it, so the About row appearing under the amounts lifted them 44 px under a finger about to
 * tap (a tap meant for $5, $10 or $17 could land on $100), and the line about today closing (status
 * unknown, or the read failed) dropped the title 28 px. The desktop panel hangs from the top, so
 * there that line closing lifted its amounts 28 px.
 *
 * Every link is labelled `<placement>-<amount>` or `<placement>-other` (`data-support`, counted as
 * a `support_click` by the delegated listener and stored by Stripe as the payment's placement) and
 * opens in a new tab. No link carries the bare placement: opening the surface is `support_open`.
 *
 * It renders only inside an open overlay (Radix mounts the content on open), so the status is read
 * when a visitor first opens one, never on page load. Each surface supplies its own title and core
 * line elements, which name and describe its dialog, and its own padding.
 */

import type { ComponentType, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { NAME_LINE, SUPPORT_SHEET_TITLE, supportSheetCopy } from '@/lib/cover-a-day.js';
import { closeSupportSheet } from '../state/support-sheet';
import type { SupportSheetFrom } from '../state/support-sheet';
import { useSupportStatus } from '../state/support-status';
import type { SupportStatus } from '../state/support-status';
import { useUi } from '../state/ui';

const UNKNOWN: SupportStatus = { configured: false };

type Slot = ComponentType<{ children: ReactNode }>;

export function SupportAmounts({
  placement,
  Title,
  Core,
}: {
  placement: SupportSheetFrom;
  /** The surface's title element (its dialog's name). */
  Title: Slot;
  /** The surface's core-line element (its dialog's description). */
  Core: Slot;
}) {
  const { setDisclaimerOpen } = useUi();
  const loaded = useSupportStatus(true);
  const copy = supportSheetCopy(loaded ?? UNKNOWN, placement);

  const openAbout = () => {
    // Close, then open, as the More sheet's About row does.
    closeSupportSheet();
    setDisclaimerOpen(true);
  };

  return (
    <>
      <Title>{SUPPORT_SHEET_TITLE}</Title>
      <Core>{copy.core}</Core>
      {/* Always there, empty until the status vouches for a line: closing it moved the surface. */}
      <p className="mt-2 min-h-5 font-semibold">{copy.today}</p>

      {copy.ladder ? (
        <div className="mt-3 flex flex-wrap items-center gap-2" data-support-ladder>
          {copy.ladder.amounts.map((step) => (
            <Button key={step.amount} asChild variant={step.primary ? 'default' : 'outline'} className="min-h-11 px-3">
              <a href={step.href} target="_blank" rel="noopener noreferrer" data-support={step.placement}>
                {step.text}
              </a>
            </Button>
          ))}
          <a
            href={copy.ladder.other.href}
            target="_blank"
            rel="noopener noreferrer"
            data-support={copy.ladder.other.placement}
            className="inline-flex min-h-11 items-center px-1 text-primary underline underline-offset-2"
          >
            {copy.ladder.other.text}
          </a>
        </div>
      ) : copy.help ? (
        <Button asChild className="mt-3 min-h-11">
          <a href={copy.help.href} target="_blank" rel="noopener noreferrer" data-support={copy.help.placement}>
            {copy.help.text}
          </a>
        </Button>
      ) : null}

      <p className="mt-3 text-xs text-muted-foreground">{NAME_LINE}</p>
      {/* The About link's row is kept from the first frame, with or without the link: arriving
          under the amounts, it lifted them in the phone's bottom sheet. */}
      <div className="flex min-h-11 items-center">
        {copy.about ? (
          <button
            type="button"
            onClick={openAbout}
            className="inline-flex min-h-11 items-center text-xs text-primary underline underline-offset-2"
          >
            {copy.about}
          </button>
        ) : null}
      </div>
    </>
  );
}
