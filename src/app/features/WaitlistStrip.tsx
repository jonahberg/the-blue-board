/**
 * "Stay in the loop": the deep-use EMAIL ask, a slim, dismissible STRIP in the engagement slot
 * below the panel, above the mobile nav. It never covers the board or the navigation, and nothing
 * opens by itself: the "Stay in the loop" dialog (`WaitlistDialog.tsx`) opens only when someone
 * asks, through this strip's "Get updates" button or the `?waitlist=1` link.
 *
 * It arrives when and as the self-opening dialog used to open: on an 'email' or 'waitlist' visit
 * (`chooseDeepUseAsk`), after T1 or T2 and a pause (`useDeepUsePause`: 3 quiet seconds, nothing
 * open over the page, the tab visible), and only if the ask still stands then
 * (`emailStripMayArrive`: another tab, or a `?waitlist=1` dialog on this page, may have answered
 * it). Arriving is being asked: it reports `shown` and stores what a close of that dialog stored
 * (`emailStripSeenRecords`), 30 days. Once arrived it stays until its ✕ or a sign-up; closing the
 * dialog it opened leaves it, focus back on "Get updates".
 *
 * Analytics: `email_prompt` 'shown' (it arrived), 'open' (its button), 'later' (its ✕) and, from
 * the dialog, 'submit'; each at most once per visit. Signups through it are sent with
 * `source: 'deep-use'`; the link keeps `popup`.
 *
 * No live region: a strip arriving five minutes in is not news, and the live-region inventory
 * in DESIGN.md is closed. Its buttons are `data-no-engagement` so they never advance the T2
 * counter that summoned the strip in the first place.
 */

import { Mail, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import type { MouseEvent } from 'react';

import { Button } from '@/components/ui/button';
import { emailStripMayArrive, emailStripSeenRecords } from '@/lib/email-prompt.js';
import { track } from '@/lib/track.js';
import { deepUseAskThisVisit, useDeepUseMoment, useDeepUsePause, useQuietVisit } from '../state/deep-use';
import { engagementSnapshot, setWaitlistSource, useEngagement } from '../state/engagement';
import { STORAGE_KEYS, safeLocalStorage, writeString } from '../state/storage';
import { useUi } from '../state/ui';
import { ENGAGEMENT_BAND } from './engagement-band';

export default function WaitlistStrip() {
  const { tab, setWaitlistOpen } = useUi();
  const quiet = useQuietVisit(tab);
  const engagement = useEngagement();
  const triggered = useDeepUseMoment(engagement);
  // null while it may still come; 'arrived' or 'not' once the pause has ended.
  const [arrival, setArrival] = useState<'arrived' | 'not' | null>(null);
  const [dismissed, setDismissed] = useState(false);

  // `triggered` first: the latch is decided when the moment fires, never before.
  const ask = !quiet && triggered ? deepUseAskThisVisit() : null;
  // Decided once: polls can run again before the state below has re-rendered.
  const decided = useRef(false);
  useDeepUsePause(arrival === null && (ask === 'email' || ask === 'waitlist'), () => {
    if (decided.current) return;
    decided.current = true;
    const now = Date.now();
    if (!emailStripMayArrive(ask, safeLocalStorage(), now, { submitted: engagementSnapshot().submitted })) {
      setArrival('not');
      return;
    }
    for (const [key, value] of emailStripSeenRecords(now)) writeString(key, value);
    track('email_prompt', { action: 'shown' });
    setArrival('arrived');
  });
  const visible = !quiet && arrival === 'arrived' && !dismissed && !engagement.submitted;

  const openTracked = useRef(false);
  const open = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      // The dialog hands focus back to what had it when it opened; a tap in Safari does not focus
      // a button, so focus it here and the close of a dialog without an address lands back on it.
      event.currentTarget.focus();
      if (!openTracked.current) {
        openTracked.current = true;
        track('email_prompt', { action: 'open' });
      }
      setWaitlistSource('deep-use');
      setWaitlistOpen(true);
    },
    [setWaitlistOpen],
  );

  const dismiss = useCallback(() => {
    track('email_prompt', { action: 'later' });
    writeString(STORAGE_KEYS.waitlistDismissed, String(Date.now()));
    setDismissed(true);
  }, []);

  if (!visible) return null;

  return (
    <div data-no-engagement className={ENGAGEMENT_BAND}>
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
