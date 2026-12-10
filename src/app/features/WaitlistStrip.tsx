/**
 * "Stay in the loop": the deep-use EMAIL ask, a slim, dismissible STRIP in the engagement slot
 * below the panel, above the mobile nav. It never covers the board or the navigation, and nothing
 * opens by itself: the "Stay in the loop" dialog (`WaitlistDialog.tsx`) opens only when someone
 * asks, through this strip's "Get updates" button or the `?waitlist=1` link.
 *
 * When: the deep-use trigger (`state/deep-use.ts`, T1 five minutes of use or T2 the click
 * threshold) on a visit whose latched ask is 'email' (`chooseDeepUseAsk`, src/lib/deep-use-ask.js:
 * the support strip about 60% of the time while both are eligible, this strip the rest). The latch
 * is the one answer to "which ask does this visit get"; within the visit `emailStripShows`
 * (src/lib/waitlist-gate.js) decides: the strip never arrives once the sign-up dialog has been open
 * this visit (a `?waitlist=1` visitor has seen the ask), and once it has arrived it stays until its
 * ✕ or a sign-up. Closing the dialog without an address leaves it in place, focus back on "Get
 * updates". It never arrives while the desktop "Cover a day" panel is open
 * (`useHeldWhileSupportPanelOpen`, state/support-sheet.ts).
 *
 * The email strip counts as asked once it has been seen; the money strip does not. When this strip
 * could first be seen (`useAskSeen`: a visible tab, no dialog or sheet over it) it stores the two
 * 30-day records a close of the old self-opening dialog stored (`emailStripSeenRecords`,
 * src/lib/email-prompt.js), so a visitor who leaves it alone does not get it again for 30 days. A
 * strip nobody could see stores nothing and may come back. Its ✕, like a close of the dialog,
 * writes `bb_waitlist_dismissed` again; a sign-up retires it for good.
 *
 * Analytics: `email_prompt` with `action` 'shown' (the strip could be seen: `useAskSeen`, a visible
 * tab and no dialog or sheet open; or it was answered first), 'open' (its button opened the
 * dialog), 'later' (its ✕) and,
 * from the dialog, 'submit'; each at most once per visit. Signups through it are sent with
 * `source: 'deep-use'`; the link keeps `popup`.
 *
 * No live region: a strip arriving five minutes in is not news, and the live-region inventory
 * in DESIGN.md is closed. Its buttons are `data-no-engagement` so they never advance the T2
 * counter that summoned the strip in the first place.
 */

import { Mail, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { MouseEvent } from 'react';

import { Button } from '@/components/ui/button';
import { emailStripSeenRecords } from '@/lib/email-prompt.js';
import { track } from '@/lib/track.js';
import { emailStripShows } from '@/lib/waitlist-gate.js';
import { deepUseAskThisVisit, useAskSeen, useDeepUseTrigger } from '../state/deep-use';
import { engagementSnapshot, setWaitlistSource, useEngagement } from '../state/engagement';
import { STORAGE_KEYS, writeString } from '../state/storage';
import { useHeldWhileSupportPanelOpen } from '../state/support-sheet';
import { useUi } from '../state/ui';
import { ENGAGEMENT_BAND } from './engagement-band';

export default function WaitlistStrip() {
  const { waitlistOpen, setWaitlistOpen } = useUi();
  const engagement = useEngagement();
  const triggered = useDeepUseTrigger();
  const [dismissed, setDismissed] = useState(false);
  const [arrived, setArrived] = useState(false);

  const visible = useHeldWhileSupportPanelOpen(
    engagement.ready &&
      emailStripShows({
        // `triggered` first: the latch is decided when the moment fires, never before.
        ask: triggered ? deepUseAskThisVisit() : null,
        triggered,
        submitted: engagement.submitted,
        dismissed,
        // The dialog is open now (a `?waitlist=1` arrival) or has been this visit.
        dialogSeen: waitlistOpen || engagement.shownThisSession,
        arrived,
      }),
  );
  useEffect(() => {
    if (visible) setArrived(true);
  }, [visible]);

  // Once a visit: when the strip could be seen, or at the latest when it is answered (a strip
  // beside a non-modal panel can be answered before the panel closes). Seen is asked: from here
  // the email ask stays away 30 days, as after a close of the old dialog.
  const seen = useAskSeen(visible);
  const shownTracked = useRef(false);
  const reportShown = useCallback(() => {
    if (shownTracked.current) return;
    shownTracked.current = true;
    if (!engagementSnapshot().submitted) {
      for (const [key, value] of emailStripSeenRecords()) writeString(key, value);
    }
    track('email_prompt', { action: 'shown' });
  }, []);
  useEffect(() => {
    if (seen) reportShown();
  }, [seen, reportShown]);

  const openTracked = useRef(false);
  const open = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      // The dialog hands focus back to what had it when it opened; a tap in Safari does not focus
      // a button, so focus it here and the close of a dialog without an address lands back on it.
      event.currentTarget.focus();
      reportShown();
      if (!openTracked.current) {
        openTracked.current = true;
        track('email_prompt', { action: 'open' });
      }
      setWaitlistSource('deep-use');
      setWaitlistOpen(true);
    },
    [setWaitlistOpen, reportShown],
  );

  const dismiss = useCallback(() => {
    reportShown();
    track('email_prompt', { action: 'later' });
    writeString(STORAGE_KEYS.waitlistDismissed, String(Date.now()));
    setDismissed(true);
  }, [reportShown]);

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
