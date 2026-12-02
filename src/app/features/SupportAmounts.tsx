/**
 * The "Cover a day" amounts, the one body shared by the phone's bottom sheet
 * (`features/SupportSheet.tsx`) and, from `md`, the desktop header's panel
 * (`features/SupportPanel.tsx`). Moved out of the sheet on Dec 2 2026 so the two surfaces cannot
 * drift: same words, same ladder, same labels, built by `supportSheetCopy` (src/lib/cover-a-day.js)
 * for the placement that opened it.
 *
 * In order: the title; the core line; the line of truth about today when /api/support-status can
 * vouch for it (its height held while the status loads, so the ladder does not jump when it
 * arrives); the amount ladder ($5, $10, $17, $100, Other amount), whose $17 names the day it would
 * cover when that can be said; or, when no amount has a fixed link, one "Help cover a day"; the
 * name line; and, when the status is known, "See this month's days in About", which closes the
 * surface and opens About.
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
      {loaded === null || copy.today ? <p className="mt-2 min-h-5 font-semibold">{copy.today}</p> : null}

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
      {copy.about ? (
        <button
          type="button"
          onClick={openAbout}
          className="inline-flex min-h-11 items-center text-xs text-primary underline underline-offset-2"
        >
          {copy.about}
        </button>
      ) : null}
    </>
  );
}
