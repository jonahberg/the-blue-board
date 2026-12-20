// @vitest-environment jsdom
/**
 * The phone "More" sheet carries About and Support (v1.11.3, audit Oct 3 2026).
 *
 * The ⓘ menu (About, Disclaimer, Donate, the Supporters Wall behind About) lives in the
 * attribution strip, which is hidden below `md:`. On a phone the More sheet listed Fleet,
 * Starlink, Stats and Sources and nothing else, so the About dialog — with the "do not use this
 * for operational or safety-critical decisions" line — and every donate link were unreachable
 * for roughly a third of visitors.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import DisclaimerDialog from '../src/app/features/DisclaimerDialog';
import { DONATE_LABEL } from '../src/lib/donations.js';
import { MobileNav } from '../src/app/shell/MobileNav';
import { PrefsProvider } from '../src/app/state/prefs';
import { UiProvider } from '../src/app/state/ui';

afterEach(cleanup);

function mount() {
  // PrefsProvider: the sheet's Home hub row reads and sets the home hub (Nov 2026).
  return render(
    <PrefsProvider>
      <UiProvider>
        <MobileNav tab="live" onSelect={() => {}} />
        <DisclaimerDialog />
      </UiProvider>
    </PrefsProvider>,
  );
}

function openMore() {
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  return screen.getByRole('dialog', { name: 'More' });
}

describe('MobileNav More sheet', () => {
  it('lists About and the "Donate" row next to the overflow tabs', () => {
    mount();
    const sheet = openMore();
    expect(within(sheet).getByRole('button', { name: 'Sources' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'About' })).toBeTruthy();

    // Since Nov 22 2026 the row opens the "Donate" sheet (amounts first) instead of linking
    // to Stripe; tests/support-sheet.test.tsx follows it into the sheet.
    expect(within(sheet).queryByRole('link', { name: DONATE_LABEL })).toBeNull();
    const support = within(sheet).getByRole('button', { name: DONATE_LABEL });
    expect(support.hasAttribute('href')).toBe(false);
    expect(support.hasAttribute('data-support')).toBe(false);
  });

  it('gives both new rows the same 44px touch target as the tab rows', () => {
    mount();
    const sheet = openMore();
    for (const el of [
      within(sheet).getByRole('button', { name: 'About' }),
      within(sheet).getByRole('button', { name: DONATE_LABEL }),
    ]) {
      expect(el.className).toMatch(/\bmin-h-11\b/);
      expect(el.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('credits Jonah Berg with a link to jonahberg.com (the attribution strip is hidden below md:)', () => {
    mount();
    const sheet = openMore();
    const credit = within(sheet).getByRole('link', { name: /Built by Jonah Berg/ });
    expect(credit.getAttribute('href')).toBe('https://jonahberg.com');
    expect(credit.getAttribute('target')).toBe('_blank');
    expect(credit.getAttribute('rel')).toBe('noopener noreferrer');
    expect(credit.className).toMatch(/\bmin-h-11\b/);
    expect(credit.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('links directly to route planning and the news from the phone menu', () => {
    mount();
    const sheet = openMore();
    const routes = within(sheet).getByRole('link', { name: 'Compare flights' });
    expect(routes.getAttribute('href')).toBe('/routes');
    expect(routes.className).toMatch(/\bmin-h-11\b/);
    const news = within(sheet).getByRole('link', { name: 'News' });
    expect(news.getAttribute('href')).toBe('/news');
    expect(news.className).toMatch(/\bmin-h-11\b/);
    expect(news.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('About closes the sheet and opens the About dialog with the safety line', async () => {
    mount();
    const sheet = openMore();
    await act(async () => {
      fireEvent.click(within(sheet).getByRole('button', { name: 'About' }));
    });
    const about = await screen.findByRole('dialog', { name: /About The Blue Board/ });
    expect(about.textContent).toMatch(/Do not use this dashboard for operational or safety-critical decisions/);
    expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull();
  });

  it('never opens anything by itself', () => {
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('carries "What is this dashboard?" (the header gives its phone slot to Support)', () => {
    let opened = 0;
    render(
      <PrefsProvider>
        <UiProvider>
          <MobileNav tab="live" onSelect={() => {}} onOpenHelp={() => { opened += 1; }} />
        </UiProvider>
      </PrefsProvider>,
    );
    const sheet = openMore();
    fireEvent.click(within(sheet).getByRole('button', { name: 'What is this dashboard?' }));
    expect(opened).toBe(1);
  });
});
