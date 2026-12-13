// @vitest-environment jsdom
/**
 * The dashboard header's search button is the only search entry point on a phone. v1.8.0 hid
 * its visible label with `display:none` below `sm`, which also removed it from the accessibility
 * tree, and it announced as a bare "button" (axe button-name, critical). An aria-label fixed
 * that, but over the visible "Find a flight ⌘K" it announced different words from the ones on
 * screen (axe label-content-name-mismatch, WCAG 2.5.3, Nov 2026). The name now comes from the
 * label itself, which is `sr-only` below `sm` — never `hidden`.
 *
 * jsdom does not apply Tailwind, so `getByRole(..., { name })` would pass even with a `hidden`
 * label. The class that keeps the label in the tree at every width is what is asserted.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/components/ui/tooltip';
import { DONATE_LABEL } from '@/lib/cover-a-day.js';

/**
 * The phone's icon and the desktop's control are both named "Donate" (Dec 12 2026). A browser shows
 * one at a time (`md:hidden` / `hidden md:inline-flex`), so a person meets one name; jsdom applies no
 * CSS and sees both, so these find each by its breakpoint.
 */
const supportControls = () => screen.getAllByRole('button', { name: DONATE_LABEL });
const phoneSupport = () => supportControls().find((b) => b.className.split(/\s+/).includes('md:hidden'))!;
const desktopSupport = () => supportControls().find((b) => !b.className.split(/\s+/).includes('md:hidden'))!;
import { SUPPORT_CLICK_EVENT, installSupportClickTracking } from '@/lib/support-tracking.js';

vi.mock('../src/app/state/feed', () => ({
  useFeed: () => ({ flights: [], freshness: 'live', countdown: 30 }),
}));
const watch = vi.hoisted(() => ({ watched: [] as { flight: string }[] }));
vi.mock('../src/app/state/watch', () => ({
  useWatch: () => watch,
}));

const { Header } = await import('../src/app/shell/Header');
const { UiProvider } = await import('../src/app/state/ui');
const { PrefsProvider } = await import('../src/app/state/prefs');
const { resetSupportSheet } = await import('../src/app/state/support-sheet');

function renderHeader() {
  return render(
    <TooltipProvider>
      <UiProvider>
        <PrefsProvider>
          <Header onOpenWatch={() => {}} watchOpen={false} onOpenHelp={() => {}} />
        </PrefsProvider>
      </UiProvider>
    </TooltipProvider>,
  );
}

afterEach(() => {
  cleanup();
  watch.watched = [];
  // A click on the desktop control opens the "Cover a day" panel in the module store.
  resetSupportSheet();
});

// Nov 2026: the phone header is 44 px, so its controls are 36 px surfaces whose `after:` box
// reaches 4 px past the border on every side (5 px from inside the 1 px border, where a
// pseudo-element is measured) — a 44 × 44 hit area that does not make the header taller.
// `relative` anchors the box; `z-10` keeps it above the brief row's hit area from below.
const HIT_BOX_44 = ['relative', 'z-10', 'h-9', 'min-w-9', 'after:absolute', 'after:-inset-[5px]'];

describe('Header search button', () => {
  it('is named by its own label, kept in the accessibility tree at every width', () => {
    renderHeader();
    const button = screen.getByRole('button', { name: 'Find a flight' });
    // No aria-label to drift from the visible words (WCAG 2.5.3).
    expect(button.getAttribute('aria-label')).toBeNull();
    const label = [...button.querySelectorAll('span')].find((el) => el.textContent === 'Find a flight')!;
    const classes = label.className.split(/\s+/);
    // Below `sm` the label is visually hidden but still read: sr-only, never display:none.
    expect(classes).toContain('max-sm:sr-only');
    expect(classes.some((c) => /^(max-sm:)?hidden$/.test(c))).toBe(false);
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('hides the ⌘K glyph from assistive tech (the shortcut is exposed via aria-keyshortcuts)', () => {
    renderHeader();
    const button = screen.getByRole('button', { name: 'Find a flight' });
    expect(button.querySelector('kbd')?.getAttribute('aria-hidden')).toBe('true');
    expect(button.getAttribute('aria-keyshortcuts')).toMatch(/Meta\+K/);
  });

  it('keeps a 44px hit area on coarse pointers at every width (only a fine pointer relaxes it)', () => {
    renderHeader();
    for (const name of ['Find a flight', 'Watched flights', 'What is this dashboard?']) {
      const classes = screen.getByRole('button', { name }).className.split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining(HIT_BOX_44));
      // Width is not input type: the box only comes off for a mouse at md+.
      expect(classes).toContain('pointer-fine:md:after:hidden');
      expect(classes.some((c) => /^md:(after:hidden|min-h-0|min-w-0)$/.test(c))).toBe(false);
    }
  });

  it('on phones swaps the "?" for a labelled support button; the "?" returns from md: up', () => {
    renderHeader();
    // The site-wide "cover a day" wording (Nov 2026); an icon-only control, so the name is its label.
    // Since Nov 22 2026 it opens the "Cover a day" sheet rather than linking to Stripe
    // (tests/support-sheet.test.tsx): a button, with no address and no `data-support`.
    expect(screen.queryByRole('link', { name: DONATE_LABEL })).toBeNull();
    const support = phoneSupport();
    expect(support.tagName).toBe('BUTTON');
    expect(support.getAttribute('title')).toBe(DONATE_LABEL);
    expect(support.hasAttribute('href')).toBe(false);
    expect(support.hasAttribute('data-support')).toBe(false);
    expect(support.getAttribute('aria-haspopup')).toBe('dialog');
    // A neutral "support" icon, not the old coffee cup; the name comes from aria-label.
    expect(support.querySelector('svg')?.getAttribute('class')).toContain('lucide-hand-heart');
    expect(support.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const supportClasses = support.className.split(/\s+/);
    expect(supportClasses).toContain('md:hidden');
    expect(supportClasses).toEqual(expect.arrayContaining(HIT_BOX_44));
    const help = screen.getByRole('button', { name: 'What is this dashboard?' }).className.split(/\s+/);
    expect(help).toContain('hidden');
    expect(help).toContain('md:inline-flex');
  });
});

// Nov 22 2026: desktop (two thirds of visitors) had no visible way to give before the
// five-minute strip. From `md:` up the header carries a labelled control, words from 1081 px,
// icon + tooltip below that (measured: the words ran into the wordmark at 1024 px). Until Dec 2
// 2026 it was a link to the any-amount Stripe page (`desktop-header`: about 8 clicks from Nov 22
// to Dec 2, no payment); it is now a button that opens the "Cover a day" panel, the amounts first
// (tests/support-panel.test.tsx). Its look, words, breakpoint and tooltip are unchanged.
describe('Header desktop support control', () => {
  const BANNED = /cover a day|support the project|server costs?|\bconsider\b|chip in|coffee/i;
  const desktopControl = desktopSupport;

  it('is a button that opens a dialog, named by its own words, with no address and no label', () => {
    renderHeader();
    const control = desktopControl();
    expect(control.tagName).toBe('BUTTON');
    expect(control.getAttribute('type')).toBe('button');
    expect(control.getAttribute('aria-haspopup')).toBe('dialog');
    expect(control.getAttribute('aria-expanded')).toBe('false');
    expect(control.hasAttribute('href')).toBe(false);
    expect(control.hasAttribute('data-support')).toBe(false);
    // No link goes straight to Stripe from the header any more, and nothing carries the bare label.
    expect(screen.queryByRole('link', { name: DONATE_LABEL })).toBeNull();
    expect(document.querySelector('[data-support="desktop-header"]')).toBeNull();
    // No aria-label over the visible words (WCAG 2.5.3); the words are the shared constant.
    expect(control.getAttribute('aria-label')).toBeNull();
    expect(control.textContent).toBe(DONATE_LABEL);
    expect(control.textContent).not.toMatch(BANNED);
    expect(control.querySelector('svg')?.getAttribute('class')).toContain('lucide-hand-heart');
    expect(control.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows from md: up, where the phone icon is hidden, with the header controls\' 44px touch box', () => {
    renderHeader();
    const classes = desktopControl().className.split(/\s+/);
    expect(classes).toContain('hidden');
    expect(classes).toContain('md:inline-flex');
    expect(classes).toEqual(expect.arrayContaining(HIT_BOX_44));
    expect(classes).toContain('pointer-fine:md:after:hidden');
    // Quiet like its neighbours: a ghost control in muted text, never a filled button.
    expect(desktopControl().getAttribute('data-variant')).toBe('ghost');
    expect(classes).toContain('text-muted-foreground');
    expect(classes).toEqual(expect.arrayContaining(['px-0', 'text-xs', 'min-[1081px]:gap-1.5', 'min-[1081px]:px-2']));
    // Below 1081 px the words are sr-only (still the name), never display:none.
    const label = desktopControl().querySelector('span')!.className.split(/\s+/);
    expect(label).toContain('max-[1081px]:sr-only');
    expect(label.some((c) => /^([\w-]+:|max-\[\d+px\]:|min-\[\d+px\]:)?hidden$/.test(c))).toBe(false);
    // The phone icon is its own control, hidden from md: up. Since Nov 22 2026 it is a button
    // that opens the "Cover a day" sheet (tests/support-sheet.test.tsx), so no element carries
    // the bare `mobile-header` label any more.
    const phone = phoneSupport();
    expect(phone).not.toBe(desktopControl());
    expect(phone.className.split(/\s+/)).toContain('md:hidden');
    expect(document.querySelector('[data-support="mobile-header"]')).toBeNull();
  });

  it('is not a support link, so a click on it is no support_click', () => {
    renderHeader();
    const send = vi.fn();
    installSupportClickTracking(document, send);
    fireEvent.click(desktopControl());
    expect(send).not.toHaveBeenCalledWith(SUPPORT_CLICK_EVENT, expect.anything());
  });

  it('says its words in a tooltip only while they are not on screen', async () => {
    // Radix positions the tooltip with floating-ui, which needs a ResizeObserver jsdom lacks.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    renderHeader();
    // jsdom has no matchMedia, so this is the narrow case: focus opens the tooltip.
    fireEvent.focus(desktopControl());
    expect((await screen.findByRole('tooltip')).textContent).toBe(DONATE_LABEL);
    cleanup();

    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 1081px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      renderHeader();
      fireEvent.focus(desktopControl());
      expect(screen.queryByRole('tooltip')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Header wordmark', () => {
  it('is named by its own words plus its purpose, with no aria-label over different text (WCAG 2.5.3)', () => {
    renderHeader();
    const home = screen.getByRole('link', { name: /^The Blue Board\b.*back to the live map$/ });
    expect(home.getAttribute('href')).toBe('#live');
    expect(home.getAttribute('aria-label')).toBeNull();
    // The capitals are CSS: a screen reader reads a name, not an acronym.
    const word = [...home.querySelectorAll('span')].find((el) => el.textContent === 'The Blue Board')!;
    expect(word.className.split(/\s+/)).toContain('uppercase');
  });
});

describe('Header watch button', () => {
  it('is named by its words with the count it shows among them, not an aria-label over the count (WCAG 2.5.3)', () => {
    watch.watched = [{ flight: 'UA1' }, { flight: 'UA2' }];
    renderHeader();
    const button = screen.getByRole('button', { name: 'Watched flights 2' });
    expect(button.getAttribute('aria-label')).toBeNull();
    expect(button.getAttribute('aria-controls')).toBe('watch-panel');
  });
});
