// @vitest-environment jsdom
/**
 * The deep-use EMAIL ask is the "Stay in the loop" STRIP. Nothing opens by itself: on a visit the
 * deep-use latch gives to email, the strip arrives where the self-opening dialog used to open, at
 * the same moment and with the same manners, and the dialog opens only when the visitor taps "Get
 * updates" (or arrives on `?waitlist=1`). Pinned here with the real store, trigger, latch, pause,
 * gate and Radix dialog:
 *   1. navigation clicks (tabs, nav, dialogs) do not advance the T2 counter;
 *   2. after T1 or T2, it waits for 3 quiet seconds with no dialog, sheet or popover open and the
 *      tab visible (`useDeepUsePause`); activity restarts the wait; no dialog ever opens by itself;
 *   3. at that moment it checks the ask again (another tab may have signed up or been asked), and
 *      only then arrives: it reports `shown` and stores the two 30-day records a close of the old
 *      dialog stored. The email strip counts as asked once it has arrived; the money strip does not;
 *   4. "Get updates" opens the dialog with the email focused, and the signup is sent with
 *      `source: 'deep-use'`, while `?waitlist=1` keeps `popup` and brings no strip and no
 *      `email_prompt` event, during or after that dialog;
 *   5. `email_prompt` reports shown, open, later (the strip's ✕) and submit, each at most once;
 *   6. the ✕ and a sign-up take the strip away; closing the dialog without an address leaves it,
 *      with focus back on "Get updates"; after a sign-up focus goes to the "Find a flight" fallback.
 *
 * Every test starts as a visitor whose support ask is quiet (`bb_donate_prompt`), so the latch
 * gives the visit to email without rolling. The 60/40 split is pinned in tests/deep-use-ask.test.js
 * and the support strip's side of the latch in tests/support-strip.test.tsx.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const postWaitlist = vi.hoisted(() => vi.fn(async () => ({ success: true })));
vi.mock('../src/app/data/api', () => ({ postWaitlist }));
const track = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/track.js', () => ({ track }));

import { DONATE_QUIET_MS, donatePromptRecord } from '../src/lib/donate-prompt.js';
import { EMAIL_PROMPT_STORAGE_KEY, emailStripSeenRecords, parseEmailPromptRecord } from '../src/lib/email-prompt.js';
import { TRIGGER_TIME_MS } from '../src/lib/engagement.js';
import { FOCUS_FALLBACK_ATTR } from '../src/lib/focus-return.js';
import { WAITLIST_STRIP_COOLDOWN_MS, shouldShowWaitlistStrip } from '../src/lib/waitlist-gate.js';
import { ENGAGEMENT_BAND } from '../src/app/features/engagement-band';
import WaitlistDialog from '../src/app/features/WaitlistDialog';
import WaitlistStrip from '../src/app/features/WaitlistStrip';
import { T2_SETTLE_MS, deepUseAskThisVisit, resetDeepUseAsk } from '../src/app/state/deep-use';
import { countsAsEngagement, markWaitlistSubmitted, resetEngagement, useEngagement } from '../src/app/state/engagement';
import { UiProvider, useUi } from '../src/app/state/ui';
import type { UiValue } from '../src/app/state/ui';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../src/components/ui/sheet';

const DAY = 24 * 60 * 60 * 1000;

let ui: UiValue | null = null;
let clicks = 0;
function Probe() {
  ui = useUi();
  clicks = useEngagement().clicks;
  return null;
}

function mount() {
  return render(
    <UiProvider>
      <nav aria-label="Dashboard navigation">
        <button type="button" role="tab" id="tab">
          Schedule
        </button>
      </nav>
      <button type="button" id="content">
        a flight row
      </button>
      {/* The header's "Find a flight", where focus falls back when an overlay's opener has gone. */}
      <button type="button" {...{ [FOCUS_FALLBACK_ATTR]: '' }}>
        Find a flight
      </button>
      <Probe />
      <WaitlistStrip />
      <WaitlistDialog />
    </UiProvider>,
  );
}

/** The wide flight panel's own primitive: a non-modal right `Sheet` (`FlightSheet`). */
function flightPanel() {
  const panel = render(
    <Sheet open modal={false}>
      <SheetContent side="right" showOverlay={false} onInteractOutside={(event) => event.preventDefault()}>
        <SheetTitle>UA929</SheetTitle>
        <SheetDescription>Chicago to Tokyo</SheetDescription>
      </SheetContent>
    </Sheet>,
  );
  return () => panel.unmount();
}

/** A new page load: the latch and the session store start again; storage stays. */
function nextPageLoad() {
  cleanup();
  resetDeepUseAsk();
  resetEngagement();
  return mount();
}

function click(id: string, times = 1) {
  const el = document.getElementById(id)!;
  for (let i = 0; i < times; i += 1) act(() => el.click());
}

function reachDeepUse() {
  act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
}

/** The pause the strip waits for, plus one poll. */
function pause() {
  act(() => vi.advanceTimersByTime(DONATE_QUIET_MS + 1000));
  act(() => vi.advanceTimersByTime(0));
}

/** T1, then the pause: the moment the self-opening dialog used to open. */
function arrive() {
  reachDeepUse();
  pause();
}

const dialogOpen = () => document.querySelector('[role="dialog"]') !== null;
/** The strip's button. A modal dialog hides the rest of the page from roles, so this is null then. */
const strip = () => screen.queryByRole('button', { name: 'Get updates' });
/** The strip itself, found whether or not a modal dialog hides it from roles. */
const stripEl = () => document.querySelector('[data-no-engagement]');
const fallback = () => document.querySelector(`[${FOCUS_FALLBACK_ATTR}]`);
const records = () => [localStorage.getItem(EMAIL_PROMPT_STORAGE_KEY), localStorage.getItem('bb_waitlist_dismissed')];

/** The tab goes to the background (or comes back), as the browser reports it. */
function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** Radix moves focus back on a zero timeout after the content unmounts. */
function escape() {
  act(() => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
  act(() => vi.advanceTimersByTime(0));
}
const events = (name: string) => track.mock.calls.filter(([n]) => n === name).map(([, data]) => data);
const emailActions = () => events('email_prompt').map((data) => data.action);

async function signUp() {
  const email = document.getElementById('waitlist-email') as HTMLInputElement;
  fireEvent.change(email, { target: { value: 'flyer@example.com' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Stay in the Loop' }));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem('bb_donate_prompt', donatePromptRecord('later', Date.now()));
  resetDeepUseAsk();
  resetEngagement();
  postWaitlist.mockClear();
  track.mockClear();
});

afterEach(() => {
  cleanup();
  delete (document as { visibilityState?: string }).visibilityState;
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetDeepUseAsk();
  resetEngagement();
  localStorage.clear();
  ui = null;
});

describe('countsAsEngagement', () => {
  it('rejects tab, nav and dialog clicks and accepts content clicks', () => {
    document.body.innerHTML = `
      <nav><a id="n">x</a></nav><div role="tablist"><button role="tab" id="t">t</button></div>
      <div role="dialog"><button id="d">ok</button></div><div data-no-engagement><i id="o"></i></div>
      <main><button id="c">row</button></main>`;
    for (const id of ['n', 't', 'd', 'o']) expect(countsAsEngagement(document.getElementById(id))).toBe(false);
    expect(countsAsEngagement(document.getElementById('c'))).toBe(true);
    expect(countsAsEngagement(null)).toBe(true);
    document.body.innerHTML = '';
  });
});

describe('shouldShowWaitlistStrip', () => {
  const store = (entries: Record<string, string>) => ({ getItem: (key: string) => entries[key] ?? null });
  const now = 1_800_000_000_000;

  it('stays down until T1 or T2 has fired', () => {
    expect(shouldShowWaitlistStrip(store({}), { triggered: false, now })).toBe(false);
    expect(shouldShowWaitlistStrip(store({}), { triggered: true, now })).toBe(true);
  });

  it('honours a dismissal of either surface for 30 days, not the modal’s 7', () => {
    const at = (daysAgo: number) => store({ bb_waitlist_dismissed: String(now - daysAgo * DAY) });
    expect(WAITLIST_STRIP_COOLDOWN_MS).toBe(30 * DAY);
    expect(shouldShowWaitlistStrip(at(8), { triggered: true, now })).toBe(false);
    expect(shouldShowWaitlistStrip(at(29), { triggered: true, now })).toBe(false);
    expect(shouldShowWaitlistStrip(at(31), { triggered: true, now })).toBe(true);
  });

  it('never shows to someone who has signed up, from storage or from this session', () => {
    expect(shouldShowWaitlistStrip(store({ bb_waitlist_submitted: 'true' }), { triggered: true, now })).toBe(false);
    expect(shouldShowWaitlistStrip(store({}), { triggered: true, submitted: true, now })).toBe(false);
  });

  it('fails closed without a working store (nowhere to remember a no)', () => {
    expect(shouldShowWaitlistStrip(null, { triggered: true, now })).toBe(false);
    const throwing = { getItem: () => { throw new Error('denied'); } };
    expect(shouldShowWaitlistStrip(throwing, { triggered: true, now })).toBe(false);
  });
});

describe('the email ask is a strip: nothing opens by itself', () => {
  it('T2: tab switches do not count towards the threshold', () => {
    mount();
    click('tab', 25);
    expect(clicks).toBe(0);
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS * 2));
    pause();
    expect(stripEl()).toBeNull();
    expect(dialogOpen()).toBe(false);
  });

  it('T2: waits for the clicking to stop, then the pause, then shows the strip — never the modal', () => {
    mount();
    // A first-time visitor's threshold is 20 (bb-visited unset).
    click('content', 20);
    expect(clicks).toBe(20);
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS - 100));
    click('content');
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS));
    expect(stripEl()).toBeNull();
    pause();
    expect(strip()).not.toBeNull();
    expect(dialogOpen()).toBe(false);
    // The strip's own controls never feed the counter that summoned it.
    const before = clicks;
    act(() => strip()!.closest('[data-no-engagement]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(clicks).toBe(before);
  });

  it('T1: arrives after three quiet seconds, reported and stored at that moment; an hour later no dialog has opened', () => {
    mount();
    reachDeepUse();
    act(() => vi.advanceTimersByTime(DONATE_QUIET_MS - 1000));
    expect(stripEl()).toBeNull();
    expect(emailActions()).toEqual([]);
    expect(records()).toEqual([null, null]);
    pause();
    expect(deepUseAskThisVisit()).toBe('email');
    expect(strip()).not.toBeNull();
    expect(screen.getByText('Stay in the loop')).toBeTruthy();
    expect(emailActions()).toEqual(['shown']);
    const arrivedAt = parseEmailPromptRecord(localStorage.getItem(EMAIL_PROMPT_STORAGE_KEY))!.at;
    expect(Number(localStorage.getItem('bb_waitlist_dismissed'))).toBe(arrivedAt);
    act(() => vi.advanceTimersByTime(60 * 60 * 1000));
    expect(dialogOpen()).toBe(false);
    expect(strip()).not.toBeNull();
    expect(emailActions()).toEqual(['shown']);
    expect(parseEmailPromptRecord(localStorage.getItem(EMAIL_PROMPT_STORAGE_KEY))!.at).toBe(arrivedAt);
  });

  it('its button is an outline, the same weight as the money strip\'s, in a band of the same height', () => {
    mount();
    arrive();
    const button = strip()!;
    expect(button.getAttribute('data-variant')).toBe('outline');
    const band = button.closest('[data-no-engagement]')!;
    expect(band.className).toContain(ENGAGEMENT_BAND);
  });
});

describe('it arrives with the manners the self-opening dialog had', () => {
  it('a flight panel open at the trigger: nothing arrives, nothing stored or reported; once it closes, the pause, then the strip', () => {
    mount();
    const closePanel = flightPanel();
    reachDeepUse();
    act(() => vi.advanceTimersByTime(60 * 60 * 1000));
    expect(stripEl()).toBeNull();
    expect(records()).toEqual([null, null]);
    expect(emailActions()).toEqual([]);
    closePanel();
    const closedAt = Date.now();
    pause();
    expect(strip()).not.toBeNull();
    const at = parseEmailPromptRecord(localStorage.getItem(EMAIL_PROMPT_STORAGE_KEY))!.at;
    expect(at).toBeGreaterThanOrEqual(closedAt);
    expect(localStorage.getItem('bb_waitlist_dismissed')).toBe(String(at));
    expect(emailActions()).toEqual(['shown']);
  });

  it('a tap, key, wheel or scroll inside the three seconds starts the wait again', () => {
    mount();
    reachDeepUse();
    for (const name of ['scroll', 'pointerdown', 'keydown', 'wheel', 'touchmove']) {
      act(() => vi.advanceTimersByTime(DONATE_QUIET_MS - 1000));
      act(() => {
        window.dispatchEvent(new Event(name));
      });
    }
    act(() => vi.advanceTimersByTime(DONATE_QUIET_MS - 1000));
    expect(stripEl()).toBeNull();
    expect(emailActions()).toEqual([]);
    pause();
    expect(strip()).not.toBeNull();
  });

  it('a hidden tab at the trigger: nothing until the tab is visible and the pause has passed', () => {
    setHidden(true);
    mount();
    reachDeepUse();
    act(() => vi.advanceTimersByTime(60 * 60 * 1000));
    expect(stripEl()).toBeNull();
    expect(records()).toEqual([null, null]);
    expect(emailActions()).toEqual([]);
    setHidden(false);
    act(() => vi.advanceTimersByTime(1000));
    expect(strip()).not.toBeNull();
    expect(emailActions()).toEqual(['shown']);
  });

  it('a visit that stays hidden stores nothing, and the next page load can bring the strip', () => {
    setHidden(true);
    mount();
    reachDeepUse();
    act(() => vi.advanceTimersByTime(60_000));
    nextPageLoad();
    setHidden(false);
    arrive();
    expect(strip()).not.toBeNull();
    expect(emailActions()).toEqual(['shown']);
  });

  it('chosen in a hidden tab, then answered in another tab: when this one comes back, nothing arrives', () => {
    const answers: Array<[string, () => void]> = [
      ['a sign-up', () => localStorage.setItem('bb_waitlist_submitted', 'true')],
      ['the ask arriving there', () => emailStripSeenRecords().forEach(([key, value]) => localStorage.setItem(key, value))],
      ['its own `bb_email_prompt` record', () => localStorage.setItem(EMAIL_PROMPT_STORAGE_KEY, `later:${Date.now()}`)],
    ];
    for (const [, answer] of answers) {
      cleanup();
      localStorage.clear();
      localStorage.setItem('bb_donate_prompt', donatePromptRecord('later', Date.now()));
      resetDeepUseAsk();
      resetEngagement();
      track.mockClear();
      setHidden(true);
      mount();
      reachDeepUse();
      expect(deepUseAskThisVisit()).toBe('email');
      answer();
      setHidden(false);
      pause();
      act(() => vi.advanceTimersByTime(60_000));
      expect(stripEl()).toBeNull();
      expect(emailActions()).toEqual([]);
    }
  });
});

describe('the email strip counts as asked once it has arrived; the money strip does not', () => {
  it('it stores the two 30-day records a close of the old dialog stored; the next page loads get no email strip', () => {
    mount();
    arrive();
    expect(strip()).not.toBeNull();
    const at = parseEmailPromptRecord(localStorage.getItem(EMAIL_PROMPT_STORAGE_KEY))!.at;
    expect(records()).toEqual(emailStripSeenRecords(at).map(([, value]) => value));

    nextPageLoad();
    arrive();
    expect(stripEl()).toBeNull();
    // The money ask is untouched by it: once eligible, it is the ask.
    localStorage.removeItem('bb_donate_prompt');
    nextPageLoad();
    arrive();
    expect(deepUseAskThisVisit()).toBe('donate');
    expect(stripEl()).toBeNull();

    // Thirty days after it arrived (the support ask quiet again), it may come back.
    vi.setSystemTime(at + 30 * DAY);
    localStorage.setItem('bb_donate_prompt', donatePromptRecord('later', Date.now()));
    nextPageLoad();
    arrive();
    expect(strip()).not.toBeNull();
    expect(emailActions()).toEqual(['shown', 'shown']);
  });

  it('the records an earlier dialog close stored (`later:<ms>` and the dismissal) keep it away for 30 days', () => {
    localStorage.setItem(EMAIL_PROMPT_STORAGE_KEY, `later:${Date.now() - 20 * DAY}`);
    localStorage.setItem('bb_waitlist_dismissed', String(Date.now() - 20 * DAY));
    mount();
    arrive();
    expect(stripEl()).toBeNull();
    expect(emailActions()).toEqual([]);
  });
});

describe('the strip\'s answers', () => {
  it('"Get updates" opens the dialog with the email focused; a sign-up removes the strip and focus goes to "Find a flight"', async () => {
    mount();
    arrive();
    act(() => fireEvent.click(strip()!));
    act(() => vi.advanceTimersByTime(0));
    expect(dialogOpen()).toBe(true);
    expect(document.activeElement?.id).toBe('waitlist-email');
    // The strip is still on the page behind the modal (hidden from roles, so found by element).
    expect(stripEl()).not.toBeNull();
    await signUp();
    expect(postWaitlist).toHaveBeenCalledTimes(1);
    expect(postWaitlist).toHaveBeenCalledWith(expect.objectContaining({ source: 'deep-use' }));
    expect(localStorage.getItem('bb_waitlist_submitted')).toBe('true');
    // Signed up: the sign-up itself took the strip off the page, before the card is closed.
    expect(stripEl()).toBeNull();
    escape();
    expect(dialogOpen()).toBe(false);
    expect(document.activeElement).toBe(fallback());
    expect(events('email_prompt')).toEqual([{ action: 'shown' }, { action: 'open' }, { action: 'submit' }]);
    expect(events('waitlist_strip')).toEqual([]);

    // A sign-up is for good: the arrival's records expire, the sign-up does not.
    vi.setSystemTime(Date.now() + 400 * DAY);
    nextPageLoad();
    arrive();
    expect(stripEl()).toBeNull();
    expect(localStorage.getItem('bb_waitlist_submitted')).toBe('true');
  });

  it('closing the dialog without an address leaves the strip, with focus back on "Get updates"; `open` counts once', () => {
    mount();
    arrive();
    // A bare click: a tap in Safari does not focus the button, so the strip focuses it itself.
    act(() => fireEvent.click(strip()!));
    act(() => vi.advanceTimersByTime(0));
    expect(dialogOpen()).toBe(true);
    escape();
    expect(dialogOpen()).toBe(false);
    expect(strip()).not.toBeNull();
    expect(document.activeElement).toBe(strip());
    expect(postWaitlist).not.toHaveBeenCalled();

    act(() => fireEvent.click(strip()!));
    act(() => vi.advanceTimersByTime(0));
    escape();
    expect(document.activeElement).toBe(strip());
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Dismiss the updates sign-up' })));
    expect(stripEl()).toBeNull();
    expect(emailActions()).toEqual(['shown', 'open', 'later']);

    nextPageLoad();
    arrive();
    expect(stripEl()).toBeNull();
  });

  it('dismissing the strip writes the shared dismissal, reports later once, and nothing follows', () => {
    mount();
    arrive();
    // A second on, so the ✕'s own write is told apart from the one made when the strip arrived.
    act(() => vi.advanceTimersByTime(1000));
    const before = Date.now();
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Dismiss the updates sign-up' })));
    expect(stripEl()).toBeNull();
    expect(dialogOpen()).toBe(false);
    expect(Number(localStorage.getItem('bb_waitlist_dismissed'))).toBeGreaterThanOrEqual(before);
    arrive();
    expect(stripEl()).toBeNull();
    expect(emailActions()).toEqual(['shown', 'later']);
    expect(events('waitlist_strip')).toEqual([]);

    nextPageLoad();
    arrive();
    expect(stripEl()).toBeNull();
  });
});

describe('one deep-use ask per visit (the latch)', () => {
  it('with both asks eligible, the dice are rolled once, however often the ask is read', () => {
    localStorage.removeItem('bb_donate_prompt');
    const dice = vi.fn(() => 0.61);
    resetDeepUseAsk(dice);
    mount();
    arrive();
    expect(strip()).not.toBeNull();
    act(() => vi.advanceTimersByTime(60_000));
    deepUseAskThisVisit();
    deepUseAskThisVisit();
    expect(dice).toHaveBeenCalledTimes(1);
  });
});

describe('who never gets the email strip', () => {
  it('a visitor who signed up earlier this visit (in memory only)', () => {
    mount();
    act(() => markWaitlistSubmitted());
    arrive();
    // The latch itself skips email; the strip's own gate, checked at the end of the pause, says no.
    expect(deepUseAskThisVisit()).toBe('waitlist');
    expect(stripEl()).toBeNull();
    expect(emailActions()).toEqual([]);
  });

  it('a store that throws: nothing at all (fails closed)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    mount();
    arrive();
    act(() => vi.advanceTimersByTime(60_000));
    expect(stripEl()).toBeNull();
    expect(dialogOpen()).toBe(false);
  });
});

describe('the explicit ?waitlist=1 path still opens the dialog', () => {
  it('with that dialog open when T1 fires and answered after it: no strip behind it, nothing reported, none after', async () => {
    for (const answer of ['close', 'submit'] as const) {
      cleanup();
      localStorage.clear();
      localStorage.setItem('bb_donate_prompt', donatePromptRecord('later', Date.now()));
      resetDeepUseAsk();
      resetEngagement();
      track.mockClear();
      mount();
      act(() => ui!.setWaitlistOpen(true));
      act(() => vi.advanceTimersByTime(0));
      arrive();
      // The latch gave this visit to email; the visitor is already looking at the ask.
      expect(deepUseAskThisVisit()).toBe('email');
      act(() => vi.advanceTimersByTime(60_000));
      expect(stripEl()).toBeNull();
      if (answer === 'submit') await signUp();
      escape();
      expect(dialogOpen()).toBe(false);
      pause();
      act(() => vi.advanceTimersByTime(60_000));
      expect(stripEl()).toBeNull();
      expect(emailActions()).toEqual([]);
      expect(localStorage.getItem(EMAIL_PROMPT_STORAGE_KEY)).toBeNull();
    }
  });

  it('keeps autofocus on the email field and the historical popup source, and is no email_prompt', async () => {
    mount();
    act(() => ui!.setWaitlistOpen(true));
    act(() => vi.advanceTimersByTime(0));
    expect(dialogOpen()).toBe(true);
    expect(document.activeElement?.id).toBe('waitlist-email');
    await signUp();
    expect(postWaitlist).toHaveBeenCalledWith(expect.objectContaining({ source: 'popup' }));
    expect(emailActions()).toEqual([]);
  });
});
