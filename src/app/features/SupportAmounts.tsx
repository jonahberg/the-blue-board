/**
 * The phone sheet and desktop panel share one set of immediately available donation links.
 * Opening a surface is a support_open. A support_click and the Stripe reference both identify
 * the placement and selected amount, including the custom amount fallback.
 */

import type { ComponentType, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { SUPPORT_SHEET_TITLE, supportSheetCopy } from '@/lib/donations.js';
import type { SupportSheetFrom } from '../state/support-sheet';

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
  const copy = supportSheetCopy(placement);

  return (
    <>
      <Title>{SUPPORT_SHEET_TITLE}</Title>
      <Core>{copy.core}</Core>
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
    </>
  );
}
