// @vitest-environment jsdom
/** Both phone placements open the amount picker, track the selection and restore focus. */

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
const { UiProvider } = await import('../src/app/state/ui');
const { PrefsProvider } = await import('../src/app/state/prefs');
const { resetSupportSheet } = await import('../src/app/state/support-sheet');
const { ASK_LINE, DONATE_LABEL, OTHER_AMOUNT_LABEL, SUPPORT_SHEET_TITLE, amountLabel } = await import('../src/lib/donations.js');
const { SUPPORT_AMOUNTS, supportAmountUrl, supportUrl } = await import('../src/lib/support-link.js');
const { SUPPORT_CLICK_EVENT, installSupportClickTracking } = await import('../src/lib/support-tracking.js');

const fetchMock = vi.fn();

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
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  track.mockClear();
  clicks.mockClear();
  resetSupportSheet();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetSupportSheet();
});

describe('SupportSheet — opened by the phone header\'s icon', () => {
  it('opens on a tap, titled "Donate", reports support_open once, and makes no status request', async () => {
    mount();
    expect(sheet()).toBeNull();
    const dialog = await openFromHeader();
    expect(dialog).not.toBeNull();
    expect(within(dialog).getByText(SUPPORT_SHEET_TITLE)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(opens()).toEqual([{ from: 'mobile-header' }]);
    // The icon is not a support link, so the delegated listener counted nothing.
    expect(clicks).not.toHaveBeenCalled();
  });

  it('labels each amount and opens checkout in a new tab', async () => {
    mount();
    const dialog = await openFromHeader();
    expect(dialog.textContent).toContain(ASK_LINE);
    expect(within(dialog).queryByRole('button', { name: /About/ })).toBeNull();
    expect(links()).toEqual([
      ...SUPPORT_AMOUNTS.map((a) => [amountLabel(a), `mobile-header-${a}`, supportAmountUrl(a, `mobile-header-${a}`)]),
      [OTHER_AMOUNT_LABEL, 'mobile-header-other', supportUrl('mobile-header-other')],
    ]);
    for (const a of within(dialog).getAllByRole('link')) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });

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

  it('gives every donation link a 44 px target', async () => {
    mount();
    const dialog = await openFromHeader();
    const targets = within(dialog).getAllByRole('link');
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
