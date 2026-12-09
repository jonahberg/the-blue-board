/**
 * "Email me when United has a major disruption" — the email-capture modal (inventory §11, §16).
 *
 * Until Dec 2026 it was "✈ Stay in the loop", a generic ask for launch updates. It now makes one
 * specific promise, approved by the owner: an email when something big is happening across United
 * (a nationwide ground stop, several hubs down at once), nothing on ordinary days. The signup is
 * sent with `alerts: true`, a REQUEST: the API emails a confirmation link, and only the button on
 * the page it opens adds the address (confirmed opt-in). The answer is identical whether a link went out now, later
 * (the daily cap defers it to the hourly job) or not at all (already confirmed, or one went out in
 * the last day), so the success state says to check their email and what to do when nothing
 * comes, which holds in every case. Every
 * word comes from `src/lib/alert-signup.js`, shared with the strip and the news-article card. The
 * optional feature-request field went with the old title: under this promise it asked for
 * something else, and the welcome email still invites replies.
 *
 * WHEN it opens did not change with the words (same triggers, gates and storage keys), so nobody
 * who already signed up or said no is asked again. It opens three ways:
 *   T4        `?waitlist=1`, someone arriving on the link deliberately (source `popup`, as
 *             it always was; the news-article card links there);
 *   strip     the "Sign up" button on the `WaitlistStrip` (source `dashboard`);
 *   deep-use  by itself, for a heavy user, on the visits the deep-use latch picks email
 *             (`EmailPrompt.tsx`, source `deep-use`, Oct 28 2026).
 * The passive triggers — T1 (five minutes of use) and T2 (the click threshold) — used to pop
 * this modal over the board the moment they fired, mid-scroll (phone QA, Oct 3 2026). From
 * Oct 4 they revealed the strip instead, and that took signups to zero; since Oct 28 they
 * open it again on about 40% of heavy-user visits, but only with the deep-use modal manners
 * (`useDeepUsePause`, which the Oct 2026 donation modal set and which, since the support ask
 * became a strip in Nov 2026, only this dialog uses): after a 3-second pause, never over another
 * dialog, never into a hidden tab.
 * (T3, the flight-landing trigger, went earlier: that moment gets its own BMAC toast —
 * inventory §12.)
 *
 * The link and the strip are requests, so Radix's autofocus on the email field is right for
 * them. The deep-use open is not, and on a phone that autofocus would raise the keyboard over
 * the board: there focus goes to the dialog itself (`focusContentOnOpen`). The submitted flag
 * still outranks every open: someone who has already given an email is never asked again,
 * however they arrive.
 */

import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  focusContentOnOpen,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ALERT_SIGNUP_CONTACT,
  ALERT_SIGNUP_DESCRIPTION,
  ALERT_SIGNUP_DONE,
  ALERT_SIGNUP_DONE_DETAIL,
  ALERT_SIGNUP_DONE_NOTHING,
  ALERT_SIGNUP_FINE_PRINT,
  ALERT_SIGNUP_SUBMIT,
  ALERT_SIGNUP_TITLE,
} from '@/lib/alert-signup.js';
import { emailPromptRecord } from '@/lib/email-prompt.js';
import { track } from '@/lib/track.js';
import { postWaitlist } from '../data/api';
import {
  initEngagement,
  markWaitlistShown,
  markWaitlistSubmitted,
  setWaitlistSource,
  useEngagement,
} from '../state/engagement';
import { STORAGE_KEYS, writeString } from '../state/storage';
import { useUi } from '../state/ui';

/** `main.js:8079` — deliberately loose. The POST is what actually validates. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The success state's last line, around its linked address. */
const [nothingBefore, nothingAfter] = ALERT_SIGNUP_DONE_NOTHING.split(ALERT_SIGNUP_CONTACT);

export default function WaitlistDialog() {
  const { waitlistOpen, setWaitlistOpen } = useUi();
  const engagement = useEngagement();

  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    initEngagement();
  }, []);

  // T4 — `?waitlist=1` (`state/deep-links.ts` already flips `waitlistOpen`) and the strip's
  // button both just set `waitlistOpen`. Record that the modal has been seen this session.
  useEffect(() => {
    if (waitlistOpen) markWaitlistShown();
  }, [waitlistOpen]);

  const deepUse = engagement.waitlistSource === 'deep-use';

  /**
   * Every close path — ✕, Escape, backdrop — writes the dismissal timestamp. The strip reads
   * it as a 30-day "not now" (`shouldShowWaitlistStrip`), and so does the deep-use email ask
   * (`emailPromptEligible`); `?waitlist=1` deliberately ignores it, because arriving on that
   * link is the request. Closing the deep-use ask without signing up also writes its own
   * 30-day record (`bb_email_prompt`) — read the source BEFORE it is reset below.
   */
  const close = useCallback(() => {
    if (engagement.waitlistSource === 'deep-use' && !engagement.submitted) {
      writeString(STORAGE_KEYS.emailPrompt, emailPromptRecord());
      track('email_prompt', { action: 'later' });
    }
    setWaitlistOpen(false);
    markWaitlistShown();
    writeString(STORAGE_KEYS.waitlistDismissed, String(Date.now()));
    setWaitlistSource('popup');
  }, [setWaitlistOpen, engagement.waitlistSource, engagement.submitted]);

  const submit = useCallback(async () => {
    const value = email.trim();
    if (!value || !EMAIL_RE.test(value)) {
      setError('Please enter a valid email address.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      // `alerts: true`: the title is the promise, so the signup is the yes to it.
      const data = await postWaitlist({
        email: value,
        source: engagement.waitlistSource,
        alerts: true,
      });
      // A duplicate IS a success from the visitor's side — they are on the list. Telling
      // them "that email is already registered" reads as a rejection of something they
      // just did correctly.
      if (data.success || data.error === 'duplicate') {
        if (engagement.waitlistSource === 'deep-use') track('email_prompt', { action: 'submit' });
        writeString(STORAGE_KEYS.waitlistSubmitted, 'true');
        markWaitlistSubmitted();
        setDone(true);
        return;
      }
      setError(data.error || 'Something went wrong. Please try again.');
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }, [email, engagement.waitlistSource]);

  // The submitted flag outranks the open flag, T4 included — someone who has already given
  // an email is never asked again, however they arrive.
  //
  // `done` is the exception, and it has to be: submitting sets BOTH the store's `submitted`
  // and this local flag, and React batches them into one render. Without `done` in the
  // condition that render closes the dialog, so the "You're on the list" card never paints —
  // the modal would simply vanish the instant someone signed up, which reads as a failure.
  // `done` is local state, so it dies with the dialog and cannot reopen it later.
  const open = waitlistOpen && (done || !engagement.submitted);

  useEffect(() => {
    if (open && deepUse) track('email_prompt', { action: 'shown' });
  }, [open, deepUse]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      {/* z-[60] on BOTH halves: the onboarding overlay is the one other root dialog that
          can be up at the same time, and it sits at the shared z-50. Someone who followed
          `?waitlist=1` asked for THIS modal, so it has to outrank the welcome overlay the
          way legacy did with z 10001 > 10000. `DialogContent` renders its own overlay, so
          the lift has to be passed through — content alone would leave the waitlist card
          floating above onboarding's backdrop but below its own. */}
      <DialogContent
        className="z-[60] sm:max-w-[480px]"
        overlayClassName="z-[60]"
        onOpenAutoFocus={deepUse ? focusContentOnOpen : undefined}
      >
        <DialogHeader>
          <DialogTitle className="text-xl text-balance">{ALERT_SIGNUP_TITLE}</DialogTitle>
          <DialogDescription>{ALERT_SIGNUP_DESCRIPTION}</DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="py-5 text-center">
            <div aria-hidden="true" className="text-3xl">
              ✉️
            </div>
            <p className="mt-2 text-base font-semibold text-foreground">{ALERT_SIGNUP_DONE}</p>
            <p className="mt-2 text-xs text-balance text-muted-foreground">{ALERT_SIGNUP_DONE_DETAIL}</p>
            {/* For when nothing arrives: the link may be in spam, held by the daily cap for up to an
                hour, or not sent at all (already confirmed, or one went out in the last day). */}
            <p className="mt-3 text-xs text-balance text-muted-foreground">
              {nothingBefore}
              <a
                href={`mailto:${ALERT_SIGNUP_CONTACT}?subject=${encodeURIComponent('Disruption emails')}`}
                className="text-foreground underline underline-offset-2"
              >
                {ALERT_SIGNUP_CONTACT}
              </a>
              {nothingAfter}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="waitlist-email" className="sr-only">
                Email address
              </Label>
              <Input
                id="waitlist-email"
                type="email"
                autoComplete="email"
                placeholder="Email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void submit();
                }}
                aria-invalid={Boolean(error) || undefined}
                aria-describedby={error ? 'waitlist-error' : undefined}
              />
            </div>

            {error ? (
              <p id="waitlist-error" role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}

            <Button className="min-h-11 w-full" disabled={submitting} onClick={() => void submit()}>
              {submitting ? 'Submitting…' : ALERT_SIGNUP_SUBMIT}
            </Button>

            <p className="text-xs text-muted-foreground">{ALERT_SIGNUP_FINE_PRINT}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
