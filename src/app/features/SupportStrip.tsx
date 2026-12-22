/**
 * The inline donation prompt appears after engagement, subject to the visit's one-ask
 * choice and the stored quiet periods. A dismissal lasts 30 days, a donation tap 90 days.
 * The optional monthly flight count stays on this device and never enters analytics.
 *
 * This component also keeps that count: while it is on the page it watches the flight panel's
 * selection and adds one per new flight opened (the same flight twice in one page load is one).
 * The same page-load count is the second-flight moment above.
 *
 * It waits for a visible tab and for the amount picker, a modal, or the phone flight sheet to
 * close. Only then is `shown` counted. My Flights, Weather and trip alerts retire the ask for this visit.
 *
 * No live region: a strip arriving below the board is not news (DESIGN.md's inventory).
 * `data-no-engagement` keeps its buttons from advancing the click counter that summoned it.
 */

import { HandHeart, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { donationHref, supportStripCopy } from '@/lib/donations.js';
import { donatePromptRecord } from '@/lib/donate-prompt.js';
import { supportStripMayShow } from '@/lib/support-moment.js';
import { track } from '@/lib/track.js';
import { readFlightCount, recordFlightOpen } from '@/lib/usage-count.js';
import { deepUseAskThisVisit, promptVisit, useQuietVisit, useSupportStripMoment } from '../state/deep-use';
import { STORAGE_KEYS, safeLocalStorage, writeString } from '../state/storage';
import { useBrief } from '../state/brief';
import { useMediaQuery, usePageVisible } from '../state/hooks';
import { useSupportStripVisible } from '../state/support-sheet';
import { useUi } from '../state/ui';
import { ENGAGEMENT_BAND } from './engagement-band';

/** One key per flight, whichever way it was opened (a plane on the map, or a flight number). */
function flightKey(selection: ReturnType<typeof useUi>['selection']): string {
  if (!selection) return '';
  if (selection.kind === 'ident') return selection.ident.trim().toUpperCase();
  const { flightIATA, callsign, fr24id } = selection.flight;
  return String(flightIATA || callsign || fr24id || '').trim().toUpperCase();
}

/**
 * Add one to this month's count each time a flight not yet opened on this page load is opened.
 * Returns how many distinct flights this page load has opened, and whether one is open now.
 */
function useFlightOpenCount(): { distinct: number; open: boolean } {
  const { selection } = useUi();
  const key = flightKey(selection);
  const [distinct, setDistinct] = useState(promptVisit.flightsOpened.size);
  useEffect(() => {
    const seen = promptVisit.flightsOpened;
    if (!key || seen.has(key)) return;
    seen.add(key);
    recordFlightOpen(safeLocalStorage());
    setDistinct(seen.size);
  }, [key]);
  return { distinct, open: selection !== null };
}

export default function SupportStrip() {
  const { tab, searchOpen, bmacToast, waitlistOpen, onboardingOpen, disclaimerOpen, aircraftReg, delayExplain, fr24Query } = useUi();
  const quiet = useQuietVisit(tab);
  const flights = useFlightOpenCount();
  const trigger = useSupportStripMoment(flights.distinct, flights.open);
  const [answered, setAnswered] = useState(promptVisit.stripAnswered);

  // `trigger` first: the latch is decided when a moment fires, never before.
  const asking = !quiet && trigger !== null && !answered && supportStripMayShow({ ask: deepUseAskThisVisit(), trigger });
  const visible = usePageVisible();
  const { sheetOpen } = useBrief();
  const narrow = useMediaQuery('(max-width: 1023px)');
  const blocked = !visible || sheetOpen || (narrow && flights.open) || searchOpen || !!bmacToast ||
    waitlistOpen || onboardingOpen || disclaimerOpen || !!aircraftReg || !!delayExplain || !!fr24Query;
  const show = useSupportStripVisible(asking, blocked);
  const copy = show ? supportStripCopy({ flightsThisMonth: readFlightCount(safeLocalStorage()) }) : null;

  useEffect(() => {
    if (!copy || !trigger || promptVisit.stripShown) return;
    promptVisit.stripShown = true;
    track('donate_prompt', { action: 'shown', trigger });
  }, [copy, trigger]);

  const answer = useCallback(
    (outcome: 'later' | 'donate') => {
      writeString(STORAGE_KEYS.donatePrompt, donatePromptRecord(outcome));
      track('donate_prompt', trigger ? { action: outcome, trigger } : { action: outcome });
      promptVisit.stripAnswered = true;
      setAnswered(true);
    },
    [trigger],
  );

  if (!copy) return null;

  return (
    <div data-no-engagement className={ENGAGEMENT_BAND}>
      <HandHeart aria-hidden="true" className="hidden size-4 shrink-0 text-primary sm:block" />
      <p className="min-w-0 flex-1 text-balance leading-snug">
        {copy.lead ? <span className="font-semibold">{copy.lead}</span> : null}
        {/* Phone: the count sentence alone when it leads, otherwise the sentence. */}
        {copy.lead ? null : <span className="sm:hidden">{copy.text}</span>}
        <span className="hidden sm:inline">
          {copy.lead ? ' ' : ''}
          {copy.text}
        </span>
      </p>
      {/* 32 px buttons in a 40 px band; each keeps a 44 px hit area through its `after:` box. */}
      <Button
        asChild
        variant="outline"
        size="sm"
        className="relative h-8 shrink-0 px-3 text-xs after:absolute after:inset-x-0 after:-inset-y-1.5"
      >
        <a
          href={donationHref('deep-use-prompt')}
          target="_blank"
          rel="noopener noreferrer"
          data-support="deep-use-prompt"
          onClick={() => answer('donate')}
          onAuxClick={(event) => {
            if (event.button === 1) answer('donate');
          }}
        >
          {copy.button}
        </a>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label="Dismiss"
        className="relative h-8 min-w-11 shrink-0 px-2 after:absolute after:inset-x-0 after:-inset-y-1.5"
        onClick={() => answer('later')}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
