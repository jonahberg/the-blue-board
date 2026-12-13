// @vitest-environment jsdom
/**
 * "Cover a day" on a computer (Dec 2 2026). The desktop header's "Help cover a day" was a link to
 * the any-amount Stripe page (`desktop-header`): about 8 tracked clicks from Nov 22 to Dec 2 2026,
 * no payment, while the phone's amounts sheet took a payment on Nov 30. From `md` it now opens the
 * same amounts in a panel under it. With the real header, More sheet, phone sheet, About dialog,
 * UI store and engagement asks, and a stubbed /api/support-status:
 *   1. a click opens the panel (the control is a button): `support_open` once, and the status is
 *      read only then; the phone sheet does not open for it, and the panel does not open for the
 *      phone's placements;
 *   2. every link is labelled by amount (`desktop-header-5` … `desktop-header-other`), each its own
 *      `client_reference_id`; nothing carries the bare `desktop-header`;
 *   3. focus goes to the panel on open, and back to the control on Escape, on a second click on
 *      the control and on a click outside onto nothing focusable; About is one click away;
 *   4. the tooltip stays shut while the panel is open; narrowing below `md` closes it;
 *   5. while it is open no deep-use ask arrives beside it (the support strip, the email strip);
 *      each comes once it closes, and a strip already showing stays.
 * No Stripe URL is typed here: every expected href comes from the helpers that build them.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/components/ui/tooltip';

const track = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/track.js', () => ({ track }));
vi.mock('../src/app/state/feed', () => ({
  useFeed: () => ({ flights: [], freshness: 'live', countdown: 30 }),
}));
vi.mock('../src/app/state/watch', () => ({
  useWatch: () => ({ watched: [] }),
}));

const { Header } = await import('../src/app/shell/Header');
const { MobileNav } = await import('../src/app/shell/MobileNav');
const { default: SupportSheet } = await import('../src/app/features/SupportSheet');
const { SUPPORT_PANEL_QUERY } = await import('../src/app/features/SupportPanel');
const { default: DisclaimerDialog } = await import('../src/app/features/DisclaimerDialog');
const { default: SupportStrip } = await import('../src/app/features/SupportStrip');
const { default: WaitlistStrip } = await import('../src/app/features/WaitlistStrip');
const { default: WaitlistDialog } = await import('../src/app/features/WaitlistDialog');
const { UiProvider } = await import('../src/app/state/ui');
const { PrefsProvider } = await import('../src/app/state/prefs');
const { resetSupportSheet, useSupportSheet } = await import('../src/app/state/support-sheet');
const { resetSupportStatus } = await import('../src/app/state/support-status');
const { T2_SETTLE_MS, deepUseAskThisVisit, resetDeepUseAsk } = await import('../src/app/state/deep-use');
const { resetEngagement } = await import('../src/app/state/engagement');
const { HELP_COVER_LABEL, supportStatusFromRows } = await import('../src/lib/cover-a-day.js');
const { supportAmountUrl, supportUrl } = await import('../src/lib/support-link.js');
const { SUPPORT_CLICK_EVENT, installSupportClickTracking } = await import('../src/lib/support-tracking.js');
const { DONATE_PROMPT_STORAGE_KEY, DONATE_QUIET_MS, donatePromptRecord } = await import('../src/lib/donate-prompt.js');
const { EMAIL_PROMPT_STORAGE_KEY } = await import('../src/lib/email-prompt.js');
const { TRIGGER_TIME_MS } = await import('../src/lib/engagement.js');

// Nov 10 2026, noon Central.
const NOW = Date.parse('2026-11-10T18:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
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
const fetchMock = vi.fn(async (url: string) => ({
  ok: true,
  status: 200,
  json: async () => (url === '/api/support-status' ? statusBody : { success: true }),
}));
const statusFetches = () => fetchMock.mock.calls.filter(([url]) => url === '/api/support-status').length;

const clicks = vi.fn();
beforeAll(() => {
  installSupportClickTracking(document, clicks);
  // Radix positions the panel and the tooltip with floating-ui; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** The zero timeouts Radix runs on: the outside-click listener, and focus handed back on close. */
async function tick() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Reads the store, so a test can see the placement that is open. */
let openNow: string | null = null;
function StoreProbe() {
  openNow = useSupportSheet();
  return null;
}

function mount() {
  return render(
    <TooltipProvider>
      <PrefsProvider>
        <UiProvider>
          <Header onOpenWatch={() => {}} watchOpen={false} onOpenHelp={() => {}} />
          <p data-testid="board">the board</p>
          <button type="button" id="elsewhere">
            another control
          </button>
          <MobileNav tab="live" onSelect={() => {}} />
          <SupportSheet />
          <DisclaimerDialog />
          <StoreProbe />
        </UiProvider>
      </PrefsProvider>
    </TooltipProvider>,
  );
}

const control = () => screen.getByRole('button', { name: HELP_COVER_LABEL });
const phoneIcon = () => screen.getByRole('button', { name: 'Cover a day of The Blue Board' });
/** The panel is the popover's content; the phone sheet is the sheet's. Both are a "Cover a day" dialog. */
const panel = () => document.querySelector<HTMLElement>('[data-slot="popover-content"]');
const phoneSheet = () => document.querySelector<HTMLElement>('[data-slot="sheet-content"]');
const opens = () => track.mock.calls.filter(([name]) => name === 'support_open').map(([, data]) => data);
/** A link's words as shown and heard: the $17 also holds its other labels, hidden from both. */
const shown = (a: Element) => {
  const copy = a.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent;
};
/** [words, data-support, href] for every link in the panel, in order. */
const links = () =>
  within(panel()!)
    .getAllByRole('link')
    .map((a) => [shown(a), a.getAttribute('data-support'), a.getAttribute('href')]);

async function openPanel() {
  fireEvent.click(control());
  await flush();
  await tick();
  return panel()!;
}

async function escape() {
  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  });
  await tick();
}

/** A click outside the panel the way a mouse makes one: pointer down, then the click. */
async function clickOutside(target: HTMLElement, { focuses = false } = {}) {
  await act(async () => {
    fireEvent.pointerDown(target, { button: 0 });
    if (focuses) target.focus();
    fireEvent.mouseDown(target, { button: 0 });
    fireEvent.pointerUp(target, { button: 0 });
    fireEvent.mouseUp(target, { button: 0 });
    fireEvent.click(target, { button: 0 });
  });
  await tick();
  await tick();
}

describe('SupportPanel — the desktop header opens the amounts', () => {
  beforeEach(() => {
    vi.setSystemTime(NOW);
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockClear();
    track.mockClear();
    clicks.mockClear();
    resetSupportSheet();
    resetSupportStatus();
    statusBody = { configured: false };
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetSupportSheet();
    resetSupportStatus();
  });

  it('opens on a click, titled "Cover a day", reports support_open once, and reads the status only then', async () => {
    mount();
    expect(panel()).toBeNull();
    expect(statusFetches()).toBe(0);
    expect(control().getAttribute('aria-expanded')).toBe('false');
    const dialog = await openPanel();
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(screen.getByRole('dialog', { name: 'Cover a day' })).toBe(dialog);
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toBe(
      'The Blue Board is free because flyers cover it, one day at a time.',
    );
    expect(control().getAttribute('aria-expanded')).toBe('true');
    expect(statusFetches()).toBe(1);
    expect(opens()).toEqual([{ from: 'desktop-header' }]);
    expect(openNow).toBe('desktop-header');
    // The control is not a support link, so the delegated listener counted nothing.
    expect(clicks).not.toHaveBeenCalled();
    // The phone sheet does not open for the desktop placement.
    expect(phoneSheet()).toBeNull();
  });

  it('lists the ladder labelled desktop-header-<amount>, each its own client_reference_id, in new tabs', async () => {
    mount();
    const dialog = await openPanel();
    expect(links()).toEqual([
      ['$5', 'desktop-header-5', supportAmountUrl(5, 'desktop-header-5')],
      ['$10', 'desktop-header-10', supportAmountUrl(10, 'desktop-header-10')],
      ['$17 · one day', 'desktop-header-17', supportAmountUrl(17, 'desktop-header-17')],
      ['$100 · nearly six days', 'desktop-header-100', supportAmountUrl(100, 'desktop-header-100')],
      ['Other amount', 'desktop-header-other', supportUrl('desktop-header-other')],
    ]);
    for (const a of within(dialog).getAllByRole('link')) {
      const params = new URL(a.getAttribute('href')!).searchParams;
      expect(params.get('client_reference_id')).toBe(a.getAttribute('data-support'));
      expect(params.get('utm_content')).toBe(a.getAttribute('data-support'));
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    // No element anywhere carries the bare placement: the open is `support_open`.
    expect(document.querySelector('[data-support="desktop-header"]')).toBeNull();
    // The status is unknown: no claim about today, no way to About.
    expect(dialog.textContent).not.toMatch(/covered/);
    expect(within(dialog).queryByRole('button', { name: /About/ })).toBeNull();
  });

  it('holds today\'s line\'s height while the status loads', async () => {
    type Answer = Awaited<ReturnType<typeof fetchMock>>;
    let answer: (value: Answer) => void = () => {};
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Answer>((resolve) => {
          answer = resolve;
        }),
    );
    mount();
    fireEvent.click(control());
    await flush();
    const held = panel()!.querySelector('p.min-h-5');
    expect(held).not.toBeNull();
    expect(held!.textContent).toBe('');
    statusBody = supportStatusFromRows([pay(17)], NOW);
    answer({ ok: true, status: 200, json: async () => statusBody });
    await flush();
    expect(within(panel()!).getByText('No one has covered today yet.')).toBeTruthy();
  });

  it('today open: the line of truth, "Cover today · $17" on the one $17 link, and the way to About', async () => {
    statusBody = supportStatusFromRows([pay(17)], NOW);
    mount();
    const dialog = await openPanel();
    expect(within(dialog).getByText('No one has covered today yet.')).toBeTruthy();
    expect(links().filter(([, label]) => label === 'desktop-header-17')).toEqual([
      ['Cover today · $17', 'desktop-header-17', supportAmountUrl(17, 'desktop-header-17')],
    ]);
    expect(within(dialog).getByRole('button', { name: "See this month's days in About" })).toBeTruthy();
  });

  it('a click on an amount is a support_click with its amount\'s label', async () => {
    mount();
    const dialog = await openPanel();
    const prevent = (e: Event) => e.preventDefault(); // jsdom would otherwise try to navigate
    document.addEventListener('click', prevent);
    fireEvent.click(within(dialog).getByRole('link', { name: '$10' }));
    fireEvent.click(within(dialog).getByRole('link', { name: 'Other amount' }));
    document.removeEventListener('click', prevent);
    expect(clicks.mock.calls).toEqual([
      [SUPPORT_CLICK_EVENT, { from: 'desktop-header-10' }],
      [SUPPORT_CLICK_EVENT, { from: 'desktop-header-other' }],
    ]);
  });

  it('takes focus itself on open, and gives it back to the control on Escape', async () => {
    mount();
    const dialog = await openPanel();
    // The panel itself has focus (announced by its title), not the first amount.
    expect(document.activeElement).toBe(dialog);
    await escape();
    expect(panel()).toBeNull();
    expect(openNow).toBeNull();
    expect(document.activeElement).toBe(control());
  });

  it('closes on a second click on the control, focus on the control', async () => {
    mount();
    await openPanel();
    await clickOutside(control());
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(control());
    // One open, one close: the second click did not reopen it.
    expect(opens()).toEqual([{ from: 'desktop-header' }]);
  });

  it('closes on a click outside: focus back to the control from nothing focusable, left where a control took it', async () => {
    mount();
    await openPanel();
    await clickOutside(screen.getByTestId('board'));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(control());

    await openPanel();
    const elsewhere = document.getElementById('elsewhere')!;
    await clickOutside(elsewhere, { focuses: true });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    expect(opens()).toEqual([{ from: 'desktop-header' }, { from: 'desktop-header' }]);
  });

  it('"See this month\'s days in About" closes the panel and opens About', async () => {
    statusBody = supportStatusFromRows([pay(17)], NOW);
    mount();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole('button', { name: "See this month's days in About" }));
    await flush();
    await tick();
    expect(panel()).toBeNull();
    expect(openNow).toBeNull();
    const about = screen.getByRole('dialog', { name: /About The Blue Board/ });
    expect(within(about).getByRole('heading', { name: 'Cover a day' })).toBeTruthy();
    // About has focus; closing the panel did not pull it back to the header.
    expect(about.contains(document.activeElement)).toBe(true);
  });

  it('keeps the tooltip shut while the panel is open, and for the focus it hands back on close', async () => {
    mount();
    // jsdom has no matchMedia, so the words are "hidden": focus would open the tooltip.
    await openPanel();
    fireEvent.focus(control());
    fireEvent.pointerMove(control());
    await flush();
    expect(screen.queryByRole('tooltip')).toBeNull();

    // A click elsewhere hands focus back to the control; at the icon-only widths its tooltip
    // popped up there. It no longer does, and the control carries no leftover mark.
    await clickOutside(screen.getByTestId('board'));
    expect(document.activeElement).toBe(control());
    await flush();
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(control().hasAttribute('data-quiet-focus')).toBe(false);

    // The visitor's own focus still opens it, as before.
    act(() => control().blur());
    act(() => control().focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe(HELP_COVER_LABEL);
  });

  it('closes when the window narrows below md, where its control is hidden', async () => {
    const md = {
      matches: true,
      media: SUPPORT_PANEL_QUERY,
      listeners: new Set<() => void>(),
      addEventListener(_: string, listener: () => void) {
        md.listeners.add(listener);
      },
      removeEventListener(_: string, listener: () => void) {
        md.listeners.delete(listener);
      },
    };
    vi.stubGlobal('matchMedia', (query: string) =>
      query === SUPPORT_PANEL_QUERY ? md : { matches: false, media: query, addEventListener() {}, removeEventListener() {} },
    );
    mount();
    await openPanel();
    expect(md.listeners.size).toBe(1);
    md.matches = false;
    act(() => md.listeners.forEach((listener) => listener()));
    await flush();
    expect(panel()).toBeNull();
    expect(openNow).toBeNull();
    expect(phoneSheet()).toBeNull();
    expect(md.listeners.size).toBe(0);
  });

  it('the phone icon still opens the bottom sheet, labelled mobile-header, and the panel stays shut', async () => {
    mount();
    fireEvent.click(phoneIcon());
    await flush();
    expect(phoneSheet()).not.toBeNull();
    expect(panel()).toBeNull();
    expect(opens()).toEqual([{ from: 'mobile-header' }]);
    expect(
      within(phoneSheet()!)
        .getAllByRole('link')
        .map((a) => a.getAttribute('data-support')),
    ).toEqual(['mobile-header-5', 'mobile-header-10', 'mobile-header-17', 'mobile-header-100', 'mobile-header-other']);
    // The modal sheet hides the rest of the page from assistive tech while it is open.
    expect(screen.getByRole('button', { name: HELP_COVER_LABEL, hidden: true }).getAttribute('aria-expanded')).toBe('false');
  });
});

// ── Item 8: nothing pounces beside or over the open panel ──

const EMAIL = 0.61;

function asksTree() {
  return (
    <TooltipProvider>
      <PrefsProvider>
        <UiProvider>
          <Header onOpenWatch={() => {}} watchOpen={false} onOpenHelp={() => {}} />
          <button type="button" id="content">
            a flight row
          </button>
          <SupportStrip />
          <WaitlistStrip />
          <WaitlistDialog />
        </UiProvider>
      </PrefsProvider>
    </TooltipProvider>
  );
}

const supportStrip = () => document.querySelector('a[data-support="deep-use-prompt"]');
const emailStrip = () => screen.queryByRole('button', { name: 'Get updates' });
const events = (name: string) => track.mock.calls.filter(([n]) => n === name).map(([, data]) => data);

async function fakeOpenPanel() {
  fireEvent.click(control());
  await flush();
  act(() => vi.advanceTimersByTime(0));
  expect(panel()).not.toBeNull();
}

async function fakeEscape() {
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  });
  act(() => vi.advanceTimersByTime(0));
  await flush();
  expect(panel()).toBeNull();
}

/** The pause the email strip waits for, plus one poll. */
function pause() {
  act(() => vi.advanceTimersByTime(DONATE_QUIET_MS + 1000));
  act(() => vi.advanceTimersByTime(0));
}

async function reachDeepUse() {
  act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
  await flush();
}

describe('SupportPanel — no deep-use ask arrives while it is open', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubGlobal('fetch', fetchMock);
    localStorage.clear();
    resetDeepUseAsk(() => 0);
    resetEngagement();
    resetSupportSheet();
    resetSupportStatus();
    statusBody = { configured: false };
    track.mockClear();
    fetchMock.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetDeepUseAsk();
    resetEngagement();
    resetSupportSheet();
    resetSupportStatus();
    localStorage.clear();
  });

  it('the support strip waits for the panel to close, and only then counts as shown', async () => {
    render(asksTree());
    await fakeOpenPanel();
    await reachDeepUse();
    act(() => vi.advanceTimersByTime(60_000));
    await flush();
    // The moment came and the latch was rolled as ever; the strip is held, nothing counted.
    expect(deepUseAskThisVisit()).toBe('donate');
    expect(supportStrip()).toBeNull();
    expect(events('donate_prompt')).toEqual([]);
    await fakeEscape();
    expect(supportStrip()).not.toBeNull();
    expect(events('donate_prompt')).toEqual([{ action: 'shown', trigger: 'time' }]);
  });

  it('holds the strip when the click that reaches T2 is the click on the header control', async () => {
    render(asksTree());
    const row = document.getElementById('content')!;
    for (let i = 0; i < 19; i += 1) act(() => row.click());
    await fakeOpenPanel(); // the twentieth engagement click
    act(() => vi.advanceTimersByTime(T2_SETTLE_MS));
    await flush();
    act(() => vi.advanceTimersByTime(10_000));
    await flush();
    expect(deepUseAskThisVisit()).toBe('donate');
    expect(supportStrip()).toBeNull();
    expect(events('donate_prompt')).toEqual([]);
    await fakeEscape();
    expect(supportStrip()).not.toBeNull();
    expect(events('donate_prompt')).toEqual([{ action: 'shown', trigger: 'clicks' }]);
  });

  it('a strip already on screen stays when the panel opens', async () => {
    render(asksTree());
    await reachDeepUse();
    expect(supportStrip()).not.toBeNull();
    await fakeOpenPanel();
    expect(supportStrip()).not.toBeNull();
    expect(events('donate_prompt')).toEqual([{ action: 'shown', trigger: 'time' }]);
  });

  it('the email strip does not arrive beside the panel, and arrives after a pause once it has closed', async () => {
    resetDeepUseAsk(() => EMAIL);
    render(asksTree());
    await fakeOpenPanel();
    await reachDeepUse();
    for (let i = 0; i < 10; i += 1) pause();
    expect(deepUseAskThisVisit()).toBe('email');
    expect(emailStrip()).toBeNull();
    expect(events('email_prompt')).toEqual([]);
    expect(localStorage.getItem(EMAIL_PROMPT_STORAGE_KEY)).toBeNull();
    await fakeEscape();
    pause();
    expect(emailStrip()).not.toBeNull();
    expect(events('email_prompt')).toEqual([{ action: 'shown' }]);
    expect(localStorage.getItem(EMAIL_PROMPT_STORAGE_KEY)).not.toBeNull();
  });

  it('the email strip waits for the panel to close', async () => {
    localStorage.setItem(EMAIL_PROMPT_STORAGE_KEY, `later:${Date.now()}`);
    localStorage.setItem(DONATE_PROMPT_STORAGE_KEY, donatePromptRecord('later', Date.now() - 3 * DAY));
    render(asksTree());
    await fakeOpenPanel();
    await reachDeepUse();
    act(() => vi.advanceTimersByTime(60_000));
    await flush();
    expect(deepUseAskThisVisit()).toBe('waitlist');
    expect(emailStrip()).toBeNull();
    expect(events('email_prompt')).toEqual([]);
    await fakeEscape();
    pause();
    expect(emailStrip()).not.toBeNull();
    expect(events('email_prompt')).toEqual([{ action: 'shown' }]);
  });
});
