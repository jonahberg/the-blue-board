/**
 * "Stay in the loop": the deep-use EMAIL ask, a slim, dismissible STRIP in the engagement slot
 * below the panel, above the mobile nav. It never covers the board or the navigation, and nothing
 * opens by itself: the "Stay in the loop" dialog (`WaitlistDialog.tsx`) opens only when someone
 * asks, through this strip's "Get updates" button or the `?waitlist=1` link.
 *
 * When: the deep-use trigger (`state/deep-use.ts`, T1 five minutes of use or T2 the click
 * threshold) on a visit whose latched ask is 'email' (`chooseDeepUseAsk`, src/lib/deep-use-ask.js:
 * the support strip about 60% of the time while both are eligible, this strip the rest). The latch
 * is the one answer to "which ask does this visit get"; `shouldShowWaitlistStrip()`
 * (`src/lib/waitlist-gate.js`) is re-read on every render only to take the strip away once it has
 * been answered: dismissed here, the dialog closed (its close writes the shared dismissal), or an
 * email given. It never arrives while the desktop "Cover a day" panel is open
 * (`useHeldWhileSupportPanelOpen`, state/support-sheet.ts).
 *
 * Shown counts as asked: when the strip appears it stores the email ask's 30-day record
 * (`bb_email_prompt`, src/lib/email-prompt.js), so one the visitor neither dismisses nor taps does
 * not come back on the next visit. A dismiss writes `bb_waitlist_dismissed`, the 30-day "no" this
 * strip shares with the dialog.
 *
 * Analytics: `email_prompt` with `action` 'shown' (the strip appeared), 'open' (its button opened
 * the dialog), 'later' (its dismiss) and, from the dialog, 'submit'; each at most once per visit.
 * Signups through it are sent with `source: 'deep-use'`; the link keeps `popup`.
 *
 * No live region: a strip arriving five minutes in is not news, and the live-region inventory
 * in DESIGN.md is closed. Its buttons are `data-no-engagement` so they never advance the T2
 * counter that summoned the strip in the first place.
 */

import { Mail, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { emailPromptRecord } from '@/lib/email-prompt.js';
import { track } from '@/lib/track.js';
import { shouldShowWaitlistStrip } from '@/lib/waitlist-gate.js';
import { deepUseAskThisVisit, useDeepUseTrigger } from '../state/deep-use';
import { setWaitlistSource, useEngagement } from '../state/engagement';
import { STORAGE_KEYS, safeLocalStorage, writeString } from '../state/storage';
import { useHeldWhileSupportPanelOpen } from '../state/support-sheet';
import { useUi } from '../state/ui';
import { ENGAGEMENT_BAND } from './engagement-band';

export default function WaitlistStrip() {
  // Subscribing to the UI store also re-renders this when the dialog closes.
  const { setWaitlistOpen } = useUi();
  const engagement = useEngagement();
  const triggered = useDeepUseTrigger();
  const [dismissed, setDismissed] = useState(false);

  const visible = useHeldWhileSupportPanelOpen(
    !dismissed &&
      engagement.ready &&
      triggered &&
      deepUseAskThisVisit() === 'email' &&
      shouldShowWaitlistStrip(safeLocalStorage(), {
        triggered,
        submitted: engagement.submitted,
      }),
  );

  const shownTracked = useRef(false);
  useEffect(() => {
    if (!visible || shownTracked.current) return;
    shownTracked.current = true;
    writeString(STORAGE_KEYS.emailPrompt, emailPromptRecord());
    track('email_prompt', { action: 'shown' });
  }, [visible]);

  const open = useCallback(() => {
    track('email_prompt', { action: 'open' });
    setWaitlistSource('deep-use');
    setWaitlistOpen(true);
  }, [setWaitlistOpen]);

  const dismiss = useCallback(() => {
    track('email_prompt', { action: 'later' });
    writeString(STORAGE_KEYS.waitlistDismissed, String(Date.now()));
    setDismissed(true);
  }, []);

  if (!visible) return null;

  return (
    <div
      data-no-engagement
      className={ENGAGEMENT_BAND}
    >
      <Mail aria-hidden="true" className="size-4 shrink-0 text-primary" />
      <p className="min-w-0 flex-1 truncate">
        <span className="font-semibold">Stay in the loop</span>
        <span className="text-muted-foreground sm:hidden"> — no spam</span>
        <span className="hidden text-muted-foreground sm:inline">
          {' '}
          — get launch updates and new-feature announcements, no spam.
        </span>
      </p>
      {/* 32 px buttons; each keeps a 44 px hit area through its `after:` box. */}
      <Button
        variant="outline"
        size="sm"
        className="relative h-8 shrink-0 px-3 text-xs after:absolute after:inset-x-0 after:-inset-y-1.5"
        onClick={open}
      >
        Get updates
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label="Dismiss the updates sign-up"
        className="relative h-8 min-w-11 shrink-0 px-2 after:absolute after:inset-x-0 after:-inset-y-1.5"
        onClick={dismiss}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
