// @vitest-environment jsdom
/**
 * The deep-use EMAIL ask is the "Stay in the loop" STRIP. Nothing opens by itself: on a visit the
 * deep-use latch gives to email, T1 (five minutes of use) or T2 (the click threshold) brings up the
 * strip in the engagement slot, and the dialog opens only when the visitor taps "Get updates" (or
 * arrives on `?waitlist=1`). Pinned here with the real store, trigger, latch, gate and Radix dialog:
 *   1. navigation clicks (tabs, nav, dialogs) do not advance the T2 counter;
 *   2. T1 and T2 bring up the strip and open NO dialog, however long the visitor stays;
 *   3. shown counts as asked: the strip stores its 30-day record when it appears, so one left
 *      alone does not come back on the next page load (any `later` record counts the same);
 *   4. "Get updates" opens the dialog with the email focused, and the signup is sent with
 *      `source: 'deep-use'`, while `?waitlist=1` keeps `popup`;
 *   5. `email_prompt` reports shown, open, later (the strip's ✕) and submit, each once;
 *   6. a dismiss, a close of the dialog or a signup takes the strip away, reusing the dialog's keys.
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

import { donatePromptRecord } from '../src/lib/donate-prompt.js';
import { EMAIL_PROMPT_COOLDOWN_MS, EMAIL_PROMPT_STORAGE_KEY, parseEmailPromptRecord } from '../src/lib/email-prompt.js';
import { TRIGGER_TIME_MS } from '../src/lib/engagement.js';
import { WAITLIST_STRIP_COOLDOWN_MS, shouldShowWaitlistStrip } from '../src/lib/waitlist-gate.js';
import { ENGAGEMENT_BAND } from '../src/app/features/engagement-band';
import WaitlistDialog from '../src/app/features/WaitlistDialog';
import WaitlistStrip from '../src/app/features/WaitlistStrip';
import { T2_SETTLE_MS, deepUseAskThisVisit, resetDeepUseAsk } from '../src/app/state/deep-use';
import { countsAsEngagement, markWaitlistSubmitted, resetEngagement, useEngagement } from '../src/app/state/engagement';
import { UiProvider, useUi } from '../src/app/state/ui';
import type { UiValue } from '../src/app/state/ui';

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
      <Probe />
      <WaitlistStrip />
      <WaitlistDialog />
    </UiProvider>,
  );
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

const dialogOpen = () => document.querySelector('[role="dialog"]') !== null;
const strip = () => screen.queryByRole('button', { name: 'Get updates' });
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
    expect(strip()).toBeNull();
    expect(dialogOpen()).toBe(false);
  });

  it('T2: waits for the clicking to pause, then shows the strip — never the modal', () => {
    mount();
    // A first-time visitor's threshold is 20 (bb-visited unset).
    click('content', 20);
    expect(clicks).toBe(20);
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS - 100));
    click('content');
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS - 100));
    expect(strip()).toBeNull();
    act(() => vi.advanceTimersByTime(200));
    expect(strip()).not.toBeNull();
    expect(dialogOpen()).toBe(false);
    // The strip's own controls never feed the counter that summoned it.
    const before = clicks;
    act(() => strip()!.closest('[data-no-engagement]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(clicks).toBe(before);
  });

  it('T1: five minutes in, the strip appears; an hour later no dialog has opened', () => {
    mount();
    act(() => vi.advanceTimersByTime((TRIGGER_TIME_MS as number) - 1000));
    expect(strip()).toBeNull();
    act(() => vi.advanceTimersByTime(1000));
    expect(deepUseAskThisVisit()).toBe('email');
    expect(strip()).not.toBeNull();
    expect(screen.getByText('Stay in the loop')).toBeTruthy();
    act(() => vi.advanceTimersByTime(60 * 60 * 1000));
    expect(dialogOpen()).toBe(false);
    expect(strip()).not.toBeNull();
    expect(emailActions()).toEqual(['shown']);
  });

  it('its button is an outline, the same weight as the money strip\'s, in a band of the same height', () => {
    mount();
    act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
    const button = strip()!;
    expect(button.getAttribute('data-variant')).toBe('outline');
    const band = button.closest('[data-no-engagement]')!;
    expect(band.className).toContain(ENGAGEMENT_BAND);
  });

});

describe('shown counts as asked', () => {
  it('stores the 30-day record when the strip appears, and a strip left alone stays away from the next page loads', () => {
    mount();
    reachDeepUse();
    expect(strip()).not.toBeNull();
    const shownAt = Date.now();
    expect(parseEmailPromptRecord(localStorage.getItem(EMAIL_PROMPT_STORAGE_KEY))).toEqual({ outcome: 'later', at: shownAt });
    // Neither dismissed nor tapped: the shared dismissal is not written, the strip stays up.
    expect(localStorage.getItem('bb_waitlist_dismissed')).toBeNull();

    nextPageLoad();
    reachDeepUse();
    expect(deepUseAskThisVisit()).toBeNull();
    expect(strip()).toBeNull();

    // Thirty days after it was shown (the support ask still quiet), it may come back.
    vi.setSystemTime(shownAt + EMAIL_PROMPT_COOLDOWN_MS);
    localStorage.setItem('bb_donate_prompt', donatePromptRecord('later', Date.now()));
    nextPageLoad();
    reachDeepUse();
    expect(strip()).not.toBeNull();
    expect(emailActions()).toEqual(['shown', 'shown']);
  });

  it('a `later:<ms>` record already in storage keeps the strip away for its 30 days', () => {
    localStorage.setItem(EMAIL_PROMPT_STORAGE_KEY, `later:${Date.now() - 20 * DAY}`);
    mount();
    reachDeepUse();
    expect(strip()).toBeNull();
    expect(emailActions()).toEqual([]);
  });
});

describe('the strip\'s answers', () => {
  it('"Get updates" opens the dialog with the email focused; the signup is a deep-use one; shown, open, submit once each', async () => {
    mount();
    reachDeepUse();
    act(() => fireEvent.click(strip()!));
    act(() => vi.advanceTimersByTime(0));
    expect(dialogOpen()).toBe(true);
    expect(document.activeElement?.id).toBe('waitlist-email');
    await signUp();
    expect(postWaitlist).toHaveBeenCalledTimes(1);
    expect(postWaitlist).toHaveBeenCalledWith(expect.objectContaining({ source: 'deep-use' }));
    expect(localStorage.getItem('bb_waitlist_submitted')).toBe('true');
    // Signed up: the strip is gone for good.
    expect(strip()).toBeNull();
    act(() => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
    expect(dialogOpen()).toBe(false);
    expect(events('email_prompt')).toEqual([{ action: 'shown' }, { action: 'open' }, { action: 'submit' }]);
    expect(events('waitlist_strip')).toEqual([]);
  });

  it('closing the dialog it opened without an address takes the strip away; no `later`, which is the strip\'s ✕', () => {
    mount();
    reachDeepUse();
    act(() => fireEvent.click(strip()!));
    act(() => vi.advanceTimersByTime(0));
    act(() => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
    expect(dialogOpen()).toBe(false);
    expect(strip()).toBeNull();
    expect(Number(localStorage.getItem('bb_waitlist_dismissed'))).toBeGreaterThan(0);
    expect(emailActions()).toEqual(['shown', 'open']);
    expect(postWaitlist).not.toHaveBeenCalled();
  });

  it('dismissing the strip writes the shared dismissal, reports later once, and nothing follows', () => {
    mount();
    reachDeepUse();
    const before = Date.now();
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Dismiss the updates sign-up' })));
    expect(strip()).toBeNull();
    expect(dialogOpen()).toBe(false);
    expect(Number(localStorage.getItem('bb_waitlist_dismissed'))).toBeGreaterThanOrEqual(before);
    reachDeepUse();
    expect(strip()).toBeNull();
    expect(emailActions()).toEqual(['shown', 'later']);
    expect(events('waitlist_strip')).toEqual([]);

    nextPageLoad();
    reachDeepUse();
    expect(strip()).toBeNull();
  });
});

describe('one deep-use ask per visit (the latch)', () => {
  it('with both asks eligible, the dice are rolled once, however often the ask is read', () => {
    localStorage.removeItem('bb_donate_prompt');
    const dice = vi.fn(() => 0.61);
    resetDeepUseAsk(dice);
    mount();
    reachDeepUse();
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
    reachDeepUse();
    expect(deepUseAskThisVisit()).toBeNull();
    expect(strip()).toBeNull();
    expect(emailActions()).toEqual([]);
  });

  it('a store that throws: nothing at all (fails closed)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    mount();
    reachDeepUse();
    act(() => vi.advanceTimersByTime(60_000));
    expect(strip()).toBeNull();
    expect(dialogOpen()).toBe(false);
  });
});

describe('the explicit ?waitlist=1 path still opens the dialog', () => {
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
