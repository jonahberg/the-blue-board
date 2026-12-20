// @vitest-environment jsdom
/**
 * The deep-use support ask, a STRIP in the engagement slot, with the real store, trigger, latch,
 * email strip and UI provider, and a stubbed /api/support-status:
 *   1. the deep-use moment and latch, the `bb_donate_prompt` quiet periods (the email strip counts
 *      as asked once it has arrived; the money strip does not: nothing is stored when it appears,
 *      30 days after a dismiss, 90 after a tap), the `donate_prompt` events (`shown` when it
 *      appears, a flight panel open or not) and the `deep-use-prompt` label; a quiet outline button;
 *   2. its words are the one ask, the same in every state, and it is never held back because days
 *      are covered; it starts the shared support-status read when it asks, and never uses the
 *      answer (Dec 12 2026);
 *   3. the personal count: counted from flight-panel opens, deduped per page load, shown only
 *      from five up, never sent to analytics;
 *   4. quiet: inline, no live region, a plain "Dismiss", buttons outside the click counter;
 *   5. the early moments (Nov 22 2026): after the second flight's panel is closed, and 60 s after a
 *      social post, only on a visit whose latch is the strip, each reported as the event's
 *      `trigger`; never while a flight panel is open, where the strip would be shown unseen.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const track = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/track.js', () => ({ track }));

const trip = vi.hoisted(() => ({ alert: null as { message: string } | null }));
vi.mock('../src/app/state/trip-alert', () => ({ useTripAlert: () => trip.alert }));
import BmacToast from '../src/app/features/BmacToast';
import SupportStrip from '../src/app/features/SupportStrip';
import WaitlistStrip from '../src/app/features/WaitlistStrip';
import { T2_SETTLE_MS, deepUseAskThisVisit, resetDeepUseAsk } from '../src/app/state/deep-use';
import { resetEngagement } from '../src/app/state/engagement';
import { STORAGE_KEYS } from '../src/app/state/storage';
import { closeSupportSheet, openSupportSheet } from '../src/app/state/support-sheet';
import { resetSupportStatus } from '../src/app/state/support-status';
import { UiProvider, useUi } from '../src/app/state/ui';
import type { Selection } from '../src/app/state/ui';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../src/components/ui/sheet';
import { ASK_LINE, DAILY_COST_USD, DONATE_DAY_LABEL, supportStatusFromRows } from '../src/lib/cover-a-day.js';
import {
  DONATE_LATER_COOLDOWN_MS,
  DONATE_PROMPT_STORAGE_KEY,
  DONATE_TAPPED_COOLDOWN_MS,
  DONATE_QUIET_MS,
  donatePromptRecord,
  parseDonatePromptRecord,
} from '../src/lib/donate-prompt.js';
import { TRIGGER_TIME_MS } from '../src/lib/engagement.js';
import { supportAmountUrl } from '../src/lib/support-link.js';
import { POST_TRIGGER_TIME_MS } from '../src/lib/support-moment.js';
import { FLIGHT_COUNT_STORAGE_KEY, localMonthKey } from '../src/lib/usage-count.js';

const DAY = 24 * 60 * 60 * 1000;
// Nov 10 2026, noon Central.
const NOW = Date.parse('2026-11-10T18:00:00Z');

const pay = (dollars: number, extra: Record<string, unknown> = {}) => ({
  id: Math.random(),
  amount_cents: dollars * 100,
  currency: 'usd',
  paid_at: '2026-11-02T15:00:00Z',
  refunded: false,
  amount_refunded_cents: 0,
  display_name: null,
  hidden: false,
  ...extra,
});

let statusBody: unknown = { configured: false };
let statusOk = true;
const fetchMock = vi.fn(async (_url: string) => ({ ok: statusOk, status: statusOk ? 200 : 500, json: async () => statusBody }));
const statusFetches = () => fetchMock.mock.calls.filter(([url]) => url === '/api/support-status').length;

let selectFlight: (s: Selection) => void = () => {};
let ui: ReturnType<typeof useUi>;
function SelectProbe() {
  const value = useUi();
  useEffect(() => {
    ui = value;
    selectFlight = value.select;
  }, [value]);
  return null;
}

function tree() {
  return (
    <UiProvider>
      <button type="button" id="content">
        a flight row
      </button>
      <SelectProbe />
      <BmacToast />
      <div data-testid="slot">
        <SupportStrip />
        <WaitlistStrip />
      </div>
    </UiProvider>
  );
}

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** T1, then let the status request resolve. */
async function reachDeepUse() {
  act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
  await flush();
}

/** The pause the email strip waits for before it arrives, plus one poll. */
async function emailPause() {
  act(() => vi.advanceTimersByTime(DONATE_QUIET_MS + 1000));
  await flush();
}

/** The strip's button. Its words name the day it would cover, so find it by its placement. */
const ask = () => document.querySelector<HTMLAnchorElement>('a[data-support="deep-use-prompt"]');
const emailStrip = () => screen.queryByRole('button', { name: 'Get updates' });
const stripText = () => ask()?.closest('[data-no-engagement]')?.querySelector('p')?.textContent ?? '';
/** What a phone shows: the paragraph without its sm-only part. */
const phoneText = () =>
  [...(ask()?.closest('[data-no-engagement]')?.querySelector('p')?.children ?? [])]
    .filter((el) => !el.classList.contains('hidden'))
    .map((el) => el.textContent)
    .join('');
/** What a wide screen shows: the paragraph without its phone-only part. */
const wideText = () =>
  [...(ask()?.closest('[data-no-engagement]')?.querySelector('p')?.children ?? [])]
    .filter((el) => !el.classList.contains('sm:hidden'))
    .map((el) => el.textContent)
    .join('');
const donateEvents = () => track.mock.calls.filter(([name]) => name === 'donate_prompt').map(([, data]) => data.action);
const stored = () => parseDonatePromptRecord(localStorage.getItem(DONATE_PROMPT_STORAGE_KEY));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  localStorage.setItem('bb-visited', '1'); // Timed tests use a returning visit unless specified.
  trip.alert = null;
  resetDeepUseAsk(() => 0);
  resetEngagement();
  resetSupportStatus();
  track.mockClear();
  fetchMock.mockClear();
  statusBody = { configured: false };
  statusOk = true;
});

afterEach(() => {
  cleanup();
  closeSupportSheet();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  delete (document as { referrer?: string }).referrer;
  resetDeepUseAsk();
  resetEngagement();
  resetSupportStatus();
  localStorage.clear();
});

describe('quiet visits', () => {
  it.each([
    ['', TRIGGER_TIME_MS, 'time'],
    ['?utm_medium=social', POST_TRIGGER_TIME_MS, 'post'],
  ] as const)('starts a first visit’s %s timer at a content action, not an idle page or a navigation tap', async (path, ms, trigger) => {
    localStorage.removeItem('bb-visited');
    window.history.replaceState(null, '', '/' + path);
    resetDeepUseAsk(() => 0);
    render(tree());
    render(<nav><button>Switch tab</button></nav>);
    fireEvent.click(screen.getByText('Switch tab'));
    await reachDeepUse();
    expect(ask()).toBeNull();
    expect(statusFetches()).toBe(0);
    fireEvent.click(document.getElementById('content')!);
    act(() => vi.advanceTimersByTime(ms - 1));
    expect(ask()).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    await flush();
    expect(ask()).not.toBeNull();
    expect(track).toHaveBeenCalledWith('donate_prompt', { action: 'shown', trigger });
  });

  it.each(['myflight', 'weather'] as const)('keeps pending donation and landed prompts off %s, including after leaving', async (tab) => {
    render(tree());
    act(() => ui.setTab(tab));
    act(() => ui.showBmacToast('UA1'));
    await reachDeepUse();
    act(() => ui.setTab('live'));
    await reachDeepUse();
    expect(document.querySelector('[data-support]')).toBeNull();
    expect(donateEvents()).toEqual([]);
    expect(statusFetches()).toBe(0);
  });

  it('retires a visible prompt when a trip alert arrives on another tab', async () => {
    const view = render(tree());
    await reachDeepUse();
    expect(ask()).not.toBeNull();
    trip.alert = { message: 'Connection tight' };
    view.rerender(tree());
    expect(ask()).toBeNull();
    trip.alert = null;
    view.rerender(tree());
    await reachDeepUse();
    expect(ask()).toBeNull();
    expect(donateEvents()).toEqual(['shown']);
    expect(stored()).toBeNull();
  });

  it('cancels a pending email without counting or storing a prompt when a trip alert appears', async () => {
    resetDeepUseAsk(() => 0.99);
    const view = render(tree());
    await reachDeepUse();
    trip.alert = { message: 'Connection tight' };
    view.rerender(tree());
    await emailPause();
    trip.alert = null;
    view.rerender(tree());
    await emailPause();
    expect(emailStrip()).toBeNull();
    expect(track.mock.calls.some(([name]) => name === 'email_prompt')).toBe(false);
    expect(localStorage.getItem('bb_waitlist_dismissed')).toBeNull();
  });
});

describe('SupportStrip — the moment and the manners it kept', () => {
  it('appears for a heavy user on the deep-use trigger, instead of the email strip, with the old label and event', async () => {
    render(tree());
    act(() => vi.advanceTimersByTime((TRIGGER_TIME_MS as number) - 1000));
    await flush();
    expect(ask()).toBeNull();
    // Nothing is fetched on page load: only once the ask is due.
    expect(statusFetches()).toBe(0);
    await reachDeepUse();
    // Once it is asking it starts the shared status read, as live does, so About opens complete;
    // its words and its link do not use the answer and are the same in every state.
    expect(statusFetches()).toBe(1);
    const link = ask()!;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe(supportAmountUrl(DAILY_COST_USD, 'deep-use-prompt'));
    expect(link.getAttribute('data-support')).toBe('deep-use-prompt');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(emailStrip()).toBeNull();
    expect(donateEvents()).toEqual(['shown']);
    // It is not a dialog and adds no live region.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[aria-live], [role="status"], [role="alert"]')).toBeNull();
  });

  it('T2 counts too: twenty taps and a settle', async () => {
    localStorage.removeItem('bb-visited');
    render(tree());
    const row = document.getElementById('content')!;
    for (let i = 0; i < 20; i += 1) act(() => row.click());
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS));
    await flush();
    expect(ask()).not.toBeNull();
  });

  it('a dismiss is a plain "Dismiss": it stores `later` (30 days), reports later, and nothing follows this visit', async () => {
    render(tree());
    await reachDeepUse();
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    fireEvent.click(dismiss);
    expect(ask()).toBeNull();
    expect(stored()?.outcome).toBe('later');
    expect(DONATE_LATER_COOLDOWN_MS).toBe(30 * DAY);
    expect(donateEvents()).toEqual(['shown', 'later']);
    act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
    await flush();
    expect(ask()).toBeNull();
    expect(emailStrip()).toBeNull();
  });

  it('the money strip does not count as asked when seen: it stores nothing, and may come back on the next page load', async () => {
    render(tree());
    await reachDeepUse();
    expect(ask()).not.toBeNull();
    expect(localStorage.getItem(DONATE_PROMPT_STORAGE_KEY)).toBeNull();

    // The next page load and its own deep-use moment: the same dice, the strip again.
    cleanup();
    resetDeepUseAsk(() => 0);
    resetEngagement();
    resetSupportStatus();
    render(tree());
    await reachDeepUse();
    expect(ask()).not.toBeNull();
    expect(donateEvents()).toEqual(['shown', 'shown']);
    expect(localStorage.getItem(DONATE_PROMPT_STORAGE_KEY)).toBeNull();
  });

  it.each(['bottom', 'right'] as const)('waits for a local %s modal sheet before counting an impression', async (side) => {
    render(tree());
    const modal = render(
      <Sheet open>
        <SheetContent side={side}>
          <SheetTitle>{side === 'bottom' ? 'More' : 'Watched flights'}</SheetTitle>
          <SheetDescription>Flight controls</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    await reachDeepUse();
    expect(ask()).toBeNull();
    expect(donateEvents()).toEqual([]);
    expect(statusFetches()).toBe(0);
    await act(async () => modal.unmount());
    await flush();
    expect(ask()).not.toBeNull();
    expect(donateEvents()).toEqual(['shown']);
  });

  it('reports `shown` when it appears, with a flight panel open beside it as without', async () => {
    render(tree());
    render(
      <Sheet open modal={false}>
        <SheetContent side="right" showOverlay={false}>
          <SheetTitle>UA929</SheetTitle>
          <SheetDescription>Chicago to Tokyo</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    await reachDeepUse();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(ask()).not.toBeNull();
    expect(donateEvents()).toEqual(['shown']);
  });

  it('a visitor who already gave an email gets the support strip when it is eligible, whatever the dice', async () => {
    localStorage.setItem('bb_waitlist_submitted', 'true');
    resetDeepUseAsk(() => 0.99);
    render(tree());
    await reachDeepUse();
    expect(deepUseAskThisVisit()).toBe('donate');
    expect(ask()).not.toBeNull();
    expect(emailStrip()).toBeNull();
    expect(donateEvents()).toEqual(['shown']);
  });

  it('its button is a quiet secondary control: an outline button, not the filled primary', async () => {
    render(tree());
    await reachDeepUse();
    expect(ask()!.getAttribute('data-variant')).toBe('outline');
  });

  it('waits for the reader to return before asking, counting an impression or fetching status', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    render(tree());
    await reachDeepUse();
    expect(ask()).toBeNull();
    expect(donateEvents()).toEqual([]);
    expect(statusFetches()).toBe(0);
    hidden.mockReturnValue(false);
    fireEvent(document, new Event('visibilitychange'));
    expect(ask()).not.toBeNull();
    expect(donateEvents()).toEqual(['shown']);
    await flush();
  });

  it('waits for a phone flight and the donation sheet to close, then shows only once', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 1023px)', addEventListener() {}, removeEventListener() {},
    }));
    render(tree());
    act(() => selectFlight({ kind: 'ident', ident: 'UA1234' }));
    await reachDeepUse();
    expect(ask()).toBeNull();
    act(() => openSupportSheet('mobile-header'));
    act(() => selectFlight(null));
    expect(donateEvents()).toEqual([]);
    act(() => closeSupportSheet());
    expect(ask()).not.toBeNull();
    expect(donateEvents()).toEqual(['shown']);
    await flush();
  });

  it('treats a middle click as a donation tap but ignores the right-click menu', async () => {
    render(tree());
    await reachDeepUse();
    const aux = (button: number) => fireEvent(ask()!, new MouseEvent('auxclick', { bubbles: true, button }));
    aux(2);
    expect(stored()).toBeNull();
    aux(1);
    expect(stored()?.outcome).toBe('donate');
    expect(donateEvents()).toEqual(['shown', 'donate']);
    expect(ask()).toBeNull();
  });

  it('the button stores `donate` (90 days) and reports donate', async () => {
    render(tree());
    await reachDeepUse();
    fireEvent.click(ask()!);
    expect(ask()).toBeNull();
    expect(stored()?.outcome).toBe('donate');
    expect(DONATE_TAPPED_COOLDOWN_MS).toBe(90 * DAY);
    expect(donateEvents()).toEqual(['shown', 'donate']);
  });

  it('honours the quiet periods already stored under bb_donate_prompt, a tap\'s and a dismiss\'s', async () => {
    expect(STORAGE_KEYS.donatePrompt).toBe(DONATE_PROMPT_STORAGE_KEY);
    for (const record of [donatePromptRecord('donate', Date.now() - 60 * DAY), `later:${Date.now() - 20 * DAY}`]) {
      cleanup();
      localStorage.clear();
      resetDeepUseAsk(() => 0);
      resetEngagement();
      localStorage.setItem(DONATE_PROMPT_STORAGE_KEY, record);
      render(tree());
      await reachDeepUse();
      await emailPause();
      expect(ask()).toBeNull();
      // The email strip is the ask instead.
      expect(emailStrip()).not.toBeNull();
    }
    expect(donateEvents()).toEqual([]);
  });

  it('keeps its buttons out of the click counter that summons the asks', async () => {
    render(tree());
    await reachDeepUse();
    expect(ask()!.closest('[data-no-engagement]')).not.toBeNull();
  });
});

describe('SupportStrip — one ask, the same in every state', () => {
  const ANSWERS: Array<[string, () => void]> = [
    ['the read fails', () => { statusOk = false; }],
    ['status unknown', () => { statusBody = { configured: false }; }],
    ['today open (an earlier day covered)', () => { statusBody = supportStatusFromRows([pay(17)], NOW); }],
    ['today covered', () => { statusBody = supportStatusFromRows([pay(17, { display_name: 'Dana R.', paid_at: '2026-11-10T15:00:00Z' })], NOW); }],
    ['today and tomorrow covered', () => { statusBody = supportStatusFromRows([pay(17 * 3, { paid_at: '2026-11-10T15:00:00Z' })], NOW); }],
    // The strip stayed down here until Dec 12 2026: the next open day 15 days out, and none in a year.
    ['today and the next 14 days covered', () => { statusBody = supportStatusFromRows([pay(17 * 15, { paid_at: '2026-11-10T15:00:00Z' })], NOW); }],
    ['nothing open within a year', () => { statusBody = supportStatusFromRows([pay(17 * 400, { paid_at: '2026-11-10T15:00:00Z' })], NOW); }],
    ['a cached answer for another Central date', () => { statusBody = supportStatusFromRows([pay(17 * 10)], NOW - DAY); }],
  ];
  for (const [name, arrange] of ANSWERS) {
    it(`${name}: the sentence and "Donate $17" on the fixed $17 link, shown and counted`, async () => {
      arrange();
      render(tree());
      await reachDeepUse();
      expect(wideText()).toBe(ASK_LINE);
      expect(phoneText()).toBe(ASK_LINE);
      expect(ask()!.textContent).toBe(DONATE_DAY_LABEL);
      expect(ask()!.getAttribute('href')).toBe(supportAmountUrl(DAILY_COST_USD, 'deep-use-prompt'));
      expect(ask()!.getAttribute('data-support')).toBe('deep-use-prompt');
      expect(donateEvents()).toEqual(['shown']);
    });
  }
});

describe('SupportStrip — the personal count', () => {
  const flight = (n: number): Selection => ({ kind: 'ident', ident: `UA${n}` });

  it('counts each new flight opened, once per page load, and leads with it from five up', async () => {
    render(tree());
    for (const n of [1, 2, 3, 4]) act(() => selectFlight(flight(n)));
    act(() => selectFlight(flight(4)));
    act(() => selectFlight(null));
    act(() => selectFlight(flight(4)));
    expect(localStorage.getItem(FLIGHT_COUNT_STORAGE_KEY)).toBe(`${localMonthKey(new Date())}:4`);
    await reachDeepUse();
    expect(stripText()).not.toMatch(/looked up/);
  });

  it('shows "You\'ve looked up N flights here this month." once it is at least five; on a phone, alone', async () => {
    localStorage.setItem(FLIGHT_COUNT_STORAGE_KEY, `${localMonthKey(new Date())}:22`);
    render(tree());
    act(() => selectFlight({ kind: 'ident', ident: 'UA9' }));
    await reachDeepUse();
    expect(stripText()).toMatch(/^You've looked up 23 flights here this month\. /);
    // Phone: the count sentence and the button only, so the strip stays two lines.
    expect(phoneText()).toBe("You've looked up 23 flights here this month.");
  });

  it('never sends the count anywhere', async () => {
    localStorage.setItem(FLIGHT_COUNT_STORAGE_KEY, `${localMonthKey(new Date())}:23`);
    render(tree());
    await reachDeepUse();
    fireEvent.click(ask()!);
    expect(JSON.stringify(track.mock.calls)).not.toMatch(/23|flights|count/);
    expect(JSON.stringify(fetchMock.mock.calls)).not.toMatch(/23|flights/);
  });

  it('ignores last month\'s count', async () => {
    localStorage.setItem(FLIGHT_COUNT_STORAGE_KEY, '2026-10:40');
    render(tree());
    await reachDeepUse();
    expect(stripText()).not.toMatch(/looked up/);
  });
});

describe('SupportStrip — the early moments (Nov 22 2026)', () => {
  const flight = (n: number): Selection => ({ kind: 'ident', ident: `UA${n}` });
  const donateData = () => track.mock.calls.filter(([name]) => name === 'donate_prompt').map(([, data]) => data);

  /** A page load on `path`: the arrival is read then, before anything renders. */
  function arriveOn(path: string, dice = 0) {
    window.history.replaceState(null, '', path);
    resetDeepUseAsk(() => dice);
  }

  it('a visit from a tagged post: the strip at 60 s, not before, reported as trigger "post"', async () => {
    arriveOn('/?utm_source=reddit&utm_medium=social&utm_campaign=thanksgiving');
    render(tree());
    act(() => vi.advanceTimersByTime(POST_TRIGGER_TIME_MS - 1000));
    await flush();
    expect(ask()).toBeNull();
    expect(statusFetches()).toBe(0);
    act(() => vi.advanceTimersByTime(1000));
    await flush();
    expect(ask()).not.toBeNull();
    // Same strip, same label, same link as at five minutes.
    expect(ask()!.getAttribute('data-support')).toBe('deep-use-prompt');
    expect(ask()!.getAttribute('href')).toBe(supportAmountUrl(DAILY_COST_USD, 'deep-use-prompt'));
    expect(donateData()).toEqual([{ action: 'shown', trigger: 'post' }]);
  });

  it('the arrival is read once, at load: rewriting the address afterwards changes nothing', async () => {
    arriveOn('/#schedule&utm_source=flyertalk&utm_medium=social');
    window.history.replaceState(null, '', '/?utm_source=flyertalk#schedule');
    render(tree());
    act(() => vi.advanceTimersByTime(POST_TRIGGER_TIME_MS));
    await flush();
    expect(ask()).not.toBeNull();
  });

  it('a Reddit referrer counts as a post too', async () => {
    Object.defineProperty(document, 'referrer', { value: 'https://old.reddit.com/r/unitedairlines/', configurable: true });
    arriveOn('/');
    render(tree());
    act(() => vi.advanceTimersByTime(POST_TRIGGER_TIME_MS));
    await flush();
    expect(donateData()).toEqual([{ action: 'shown', trigger: 'post' }]);
  });

  it('without the tag or a post referrer: nothing at 60 s, the strip at five minutes as "time"', async () => {
    arriveOn('/?utm_source=email&utm_medium=email');
    render(tree());
    act(() => vi.advanceTimersByTime(POST_TRIGGER_TIME_MS));
    await flush();
    expect(ask()).toBeNull();
    act(() => vi.advanceTimersByTime((TRIGGER_TIME_MS as number) - POST_TRIGGER_TIME_MS));
    await flush();
    expect(ask()).not.toBeNull();
    expect(donateData()).toEqual([{ action: 'shown', trigger: 'time' }]);
  });

  it('the first trigger keeps its name: T1 arriving later does not relabel it, and the dismiss carries it', async () => {
    arriveOn('/?utm_medium=social');
    render(tree());
    act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(donateData()).toEqual([
      { action: 'shown', trigger: 'post' },
      { action: 'later', trigger: 'post' },
    ]);
    expect(stored()?.outcome).toBe('later');
  });

  it('a post visit whose latch picked the email ask: nothing early; the email strip after T1 and its pause', async () => {
    arriveOn('/?utm_medium=social', 0.99);
    render(tree());
    act(() => vi.advanceTimersByTime(POST_TRIGGER_TIME_MS));
    await flush();
    // The latch was rolled at the moment, with the usual dice.
    expect(deepUseAskThisVisit()).toBe('email');
    expect(ask()).toBeNull();
    expect(emailStrip()).toBeNull();
    act(() => vi.advanceTimersByTime((TRIGGER_TIME_MS as number) - POST_TRIGGER_TIME_MS));
    await flush();
    await emailPause();
    expect(emailStrip()).not.toBeNull();
    expect(ask()).toBeNull();
    expect(donateEvents()).toEqual([]);
  });

  it('the second flight brings the strip up only once its panel is closed, after T2\'s settle, as "flights"', async () => {
    render(tree());
    act(() => selectFlight(flight(1)));
    act(() => vi.advanceTimersByTime(10_000));
    await flush();
    expect(ask()).toBeNull();
    act(() => selectFlight(flight(2)));
    // The second panel stays open: no strip and no `shown`, however long it stays.
    act(() => vi.advanceTimersByTime(60_000));
    await flush();
    expect(ask()).toBeNull();
    expect(donateEvents()).toEqual([]);
    expect(statusFetches()).toBe(0);
    act(() => selectFlight(null));
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS - 1));
    await flush();
    expect(ask()).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    await flush();
    expect(ask()).not.toBeNull();
    expect(donateData()).toEqual([{ action: 'shown', trigger: 'flights' }]);
  });

  it('switching straight from one flight to the next is not a close: no strip while a panel is open', async () => {
    render(tree());
    act(() => selectFlight(flight(1)));
    act(() => selectFlight(flight(2)));
    act(() => selectFlight(flight(3)));
    act(() => vi.advanceTimersByTime(30_000));
    await flush();
    expect(ask()).toBeNull();
    act(() => selectFlight(null));
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS));
    await flush();
    expect(ask()).not.toBeNull();
  });

  it('opening a flight inside the settle cancels it; the wait starts again at the next close', async () => {
    render(tree());
    act(() => selectFlight(flight(1)));
    act(() => selectFlight(flight(2)));
    act(() => selectFlight(null));
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS - 500));
    // Re-opening one already seen counts too: any open panel cancels the wait.
    act(() => selectFlight(flight(1)));
    act(() => vi.advanceTimersByTime(30_000));
    await flush();
    expect(ask()).toBeNull();
    act(() => selectFlight(null));
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS - 1));
    await flush();
    expect(ask()).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    await flush();
    expect(ask()).not.toBeNull();
    expect(donateData()).toEqual([{ action: 'shown', trigger: 'flights' }]);
  });

  it('one flight opened and closed is not the moment', async () => {
    render(tree());
    act(() => selectFlight(flight(1)));
    act(() => selectFlight(null));
    act(() => vi.advanceTimersByTime(30_000));
    await flush();
    expect(ask()).toBeNull();
  });

  it('the same flight twice is one flight, whichever way it was opened: no early strip', async () => {
    render(tree());
    act(() => selectFlight(flight(1)));
    act(() => selectFlight(null));
    act(() => selectFlight({ kind: 'ident', ident: ' ua1 ' }));
    act(() => vi.advanceTimersByTime(30_000));
    await flush();
    expect(ask()).toBeNull();
  });

  it('an email visit: the second flight brings up nothing; the email strip still waits for T1', async () => {
    localStorage.setItem(DONATE_PROMPT_STORAGE_KEY, donatePromptRecord('later', Date.now() - 3 * DAY));
    render(tree());
    act(() => selectFlight(flight(1)));
    act(() => selectFlight(flight(2)));
    act(() => selectFlight(null));
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS));
    await flush();
    expect(deepUseAskThisVisit()).toBe('email');
    expect(ask()).toBeNull();
    expect(emailStrip()).toBeNull();
    act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
    await flush();
    await emailPause();
    expect(emailStrip()).not.toBeNull();
    expect(ask()).toBeNull();
  });

  it('an early strip is this visit\'s one ask: after a dismiss, T1 brings up nothing', async () => {
    render(tree());
    act(() => selectFlight(flight(1)));
    act(() => selectFlight(flight(2)));
    act(() => selectFlight(null));
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
    await flush();
    expect(ask()).toBeNull();
    expect(emailStrip()).toBeNull();
    expect(donateData()).toEqual([
      { action: 'shown', trigger: 'flights' },
      { action: 'later', trigger: 'flights' },
    ]);
  });

  it('never puts the address, the referrer or a flight number in an event', async () => {
    Object.defineProperty(document, 'referrer', { value: 'https://www.reddit.com/r/unitedairlines/', configurable: true });
    arriveOn('/?utm_source=reddit&utm_medium=social&utm_campaign=thanksgiving');
    render(tree());
    act(() => selectFlight(flight(929)));
    act(() => vi.advanceTimersByTime(POST_TRIGGER_TIME_MS));
    await flush();
    fireEvent.click(ask()!);
    const sent = JSON.stringify(track.mock.calls);
    expect(sent).not.toMatch(/reddit|utm|social|thanksgiving|UA929|929/i);
  });
});
