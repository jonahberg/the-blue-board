// @vitest-environment jsdom
/**
 * The phone's amounts sheet, titled "Donate" (Nov 22 2026). The header's support icon went straight to the
 * any-amount Stripe page: 11 taps from Nov 12 to Nov 22, no payment. It now opens a sheet with the
 * amounts first, in the site's existing words, with the real header, More sheet, About dialog and
 * UI store, and a stubbed /api/support-status:
 *   1. a tap opens it (a button, not a link): `support_open` once, never a `mobile-header` click;
 *   2. its words are the one ask, the same in every state; only the way to About waits for the status;
 *   3. every link is labelled by amount (`mobile-header-5` … `mobile-header-other`), one $17 link;
 *   4. 44 px targets; Escape closes it and focus goes back to the icon; About is one tap away;
 *   5. the More sheet's "Donate" row opens the same sheet, labelled `mobile-more`.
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
const { default: DisclaimerDialog } = await import('../src/app/features/DisclaimerDialog');
const { UiProvider } = await import('../src/app/state/ui');
const { PrefsProvider } = await import('../src/app/state/prefs');
const { resetSupportSheet } = await import('../src/app/state/support-sheet');
const { resetSupportStatus } = await import('../src/app/state/support-status');
const { ASK_LINE, DONATE_LABEL, OTHER_AMOUNT_LABEL, SUPPORT_SHEET_ABOUT_LABEL, SUPPORT_SHEET_TITLE, amountLabel, supportStatusFromRows } = await import('../src/lib/cover-a-day.js');
const { SUPPORT_AMOUNTS, supportAmountUrl, supportUrl } = await import('../src/lib/support-link.js');
const { SUPPORT_CLICK_EVENT, installSupportClickTracking } = await import('../src/lib/support-tracking.js');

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
const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => statusBody }));
const statusFetches = () => fetchMock.mock.calls.filter(([url]) => url === '/api/support-status').length;

const clicks = vi.fn();
beforeAll(() => {
  installSupportClickTracking(document, clicks);
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function mount() {
  return render(
    <TooltipProvider>
      <PrefsProvider>
        <UiProvider>
          <Header onOpenWatch={() => {}} watchOpen={false} onOpenHelp={() => {}} />
          <MobileNav tab="live" onSelect={() => {}} />
          <SupportSheet />
          <DisclaimerDialog />
        </UiProvider>
      </PrefsProvider>
    </TooltipProvider>,
  );
}

/** The phone's icon; the desktop control shares its name, and a browser shows one at a time (jsdom shows both). */
const icon = () => screen.getAllByRole('button', { name: DONATE_LABEL }).find((b) => b.className.split(/\s+/).includes('md:hidden'))!;
const sheet = () => screen.queryByRole('dialog', { name: SUPPORT_SHEET_TITLE });
const opens = () => track.mock.calls.filter(([name]) => name === 'support_open').map(([, data]) => data);
/** A link's words as shown and heard: the $17 also holds its other labels, hidden from both. */
const shown = (a: Element) => {
  const copy = a.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent;
};
/** [words, data-support, href] for every link in the sheet, in order. */
const links = () =>
  within(sheet()!)
    .getAllByRole('link')
    .map((a) => [shown(a), a.getAttribute('data-support'), a.getAttribute('href')]);

/** Escape, then the zero timeout on which Radix's FocusScope hands focus back. */
async function escape() {
  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function openFromHeader() {
  fireEvent.click(icon());
  await flush();
  return sheet()!;
}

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

describe('SupportSheet — opened by the phone header\'s icon', () => {
  it('opens on a tap, titled "Donate", reports support_open once, and reads the status only then', async () => {
    mount();
    expect(sheet()).toBeNull();
    expect(statusFetches()).toBe(0);
    const dialog = await openFromHeader();
    expect(dialog).not.toBeNull();
    expect(within(dialog).getByText(SUPPORT_SHEET_TITLE)).toBeTruthy();
    expect(statusFetches()).toBe(1);
    expect(opens()).toEqual([{ from: 'mobile-header' }]);
    // The icon is not a support link, so the delegated listener counted nothing.
    expect(clicks).not.toHaveBeenCalled();
  });

  // Dec 12 2026: the one ask in every state; nothing in the sheet but the way to About depends on
  // the status.
  for (const [name, body, about] of [
    ['status unknown', () => ({ configured: false }), false],
    ['today open', () => supportStatusFromRows([pay(17)], NOW), true],
    ['today covered', () => supportStatusFromRows([pay(17, { display_name: 'Dana R.', paid_at: '2026-11-10T15:00:00Z' })], NOW), true],
    ['today and the next 14 days covered', () => supportStatusFromRows([pay(17 * 15, { paid_at: '2026-11-10T15:00:00Z' })], NOW), true],
  ] as const) {
    it(`${name}: the sentence, every amount labelled by amount, ${about ? 'and' : 'no'} way to About`, async () => {
      statusBody = body();
      mount();
      const dialog = await openFromHeader();
      expect(dialog.textContent).toContain(ASK_LINE);
      expect(dialog.textContent).not.toMatch(/covered|Dana/);
      expect(links()).toEqual([
        ...SUPPORT_AMOUNTS.map((a) => [amountLabel(a), `mobile-header-${a}`, supportAmountUrl(a, `mobile-header-${a}`)]),
        [OTHER_AMOUNT_LABEL, 'mobile-header-other', supportUrl('mobile-header-other')],
      ]);
      expect(within(dialog).queryByRole('button', { name: SUPPORT_SHEET_ABOUT_LABEL }) !== null).toBe(about);
      for (const a of within(dialog).getAllByRole('link')) {
        expect(a.getAttribute('target')).toBe('_blank');
        expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      }
    });
  }

  it('a tap on an amount is a support_click with its amount\'s label; no link says bare "mobile-header"', async () => {
    mount();
    const dialog = await openFromHeader();
    const labels = within(dialog)
      .getAllByRole('link')
      .map((a) => a.getAttribute('data-support'));
    expect(labels).not.toContain('mobile-header');
    expect(document.querySelector('[data-support="mobile-header"]')).toBeNull();
    const prevent = (e: Event) => e.preventDefault(); // jsdom would otherwise try to navigate
    document.addEventListener('click', prevent);
    fireEvent.click(within(dialog).getByRole('link', { name: '$10' }));
    document.removeEventListener('click', prevent);
    expect(clicks.mock.calls).toEqual([[SUPPORT_CLICK_EVENT, { from: 'mobile-header-10' }]]);
  });

  it('gives every link and the About button a 44 px target', async () => {
    statusBody = supportStatusFromRows([pay(17)], NOW);
    mount();
    const dialog = await openFromHeader();
    const targets = [...within(dialog).getAllByRole('link'), within(dialog).getByRole('button', { name: "See this month's days in About" })];
    for (const el of targets) {
      const classes = el.className.split(/\s+/);
      expect(classes, el.textContent ?? '').toContain('min-h-11');
      expect(classes.some((c) => /^(sm|md|lg):(min-)?h-/.test(c))).toBe(false);
    }
  });

  it('closes on Escape and gives focus back to the icon', async () => {
    mount();
    await openFromHeader();
    // The sheet itself has focus (announced by its title), not the first amount.
    expect(document.activeElement?.getAttribute('role')).toBe('dialog');
    await escape();
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(icon());
  });

  it('opens the same placement twice as two opens, one per tap', async () => {
    mount();
    await openFromHeader();
    await escape();
    await openFromHeader();
    expect(opens()).toEqual([{ from: 'mobile-header' }, { from: 'mobile-header' }]);
  });

  it('"See this month\'s days in About" closes the sheet and opens About, where the calendar is', async () => {
    statusBody = supportStatusFromRows([pay(17)], NOW);
    mount();
    const dialog = await openFromHeader();
    fireEvent.click(within(dialog).getByRole('button', { name: "See this month's days in About" }));
    await flush();
    expect(sheet()).toBeNull();
    const about = screen.getByRole('dialog', { name: /About The Blue Board/ });
    expect(within(about).getByRole('heading', { name: 'Cover a day' })).toBeTruthy();
  });
});

describe('SupportSheet — opened by the More sheet\'s "Donate"', () => {
  it('opens the same sheet labelled mobile-more, reports it, and gives focus back to More', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const more = screen.getByRole('dialog', { name: 'More' });
    fireEvent.click(within(more).getByRole('button', { name: DONATE_LABEL }));
    await flush();
    expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull();
    expect(sheet()).not.toBeNull();
    expect(opens()).toEqual([{ from: 'mobile-more' }]);
    expect(links().map(([, label]) => label)).toEqual([
      'mobile-more-5',
      'mobile-more-10',
      'mobile-more-17',
      'mobile-more-100',
      'mobile-more-other',
    ]);
    await escape();
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More' }));
  });
});
