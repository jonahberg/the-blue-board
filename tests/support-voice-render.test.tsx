// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BmacToast from '../src/app/features/BmacToast';
import DisclaimerDialog from '../src/app/features/DisclaimerDialog';
import { LegalMenu } from '../src/app/features/LegalPopover';
import { UiProvider, useUi } from '../src/app/state/ui';
import { ASK_LINE, SUGGESTED_DONATION_USD, SUGGESTED_DONATION_LABEL, DONATE_LABEL, LANDED_TOAST_LINE, WALL_CAPTION_LINE } from '../src/lib/donations.js';
import { supportAmountUrl, supportUrl } from '../src/lib/support-link.js';

const NOW = Date.parse('2026-11-10T18:00:00Z');
/** The old words, which no ask uses any more. */
const OLD = /cover a day|one day at a time|support the project|server costs?|\bconsider\b|chip in|coffee/i;

const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => ({}) }));
const statusFetches = () => fetchMock.mock.calls.filter(([url]) => url === '/api/support-status').length;

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

let ui: ReturnType<typeof useUi> | null = null;
function Probe() {
  const value = useUi();
  useEffect(() => {
    ui = value;
  });
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  ui = null;
});

async function landed() {
  render(
    <UiProvider>
      <Probe />
      <BmacToast />
    </UiProvider>,
  );
  act(() => ui!.showBmacToast('UA1'));
  expect(statusFetches()).toBe(0);
  act(() => vi.advanceTimersByTime(3000));
  await flush();
}

const toastLink = () => document.querySelector<HTMLAnchorElement>('a[data-support="landed-toast"]')!;

describe('the landed toast', () => {
  it('keeps the fixed donation link without reading calendar data', async () => {
    await landed();
    expect(screen.getByRole('status').querySelector('p')!.textContent).toBe(LANDED_TOAST_LINE);
    expect(LANDED_TOAST_LINE).toBe(`Glad you landed ✈️ ${ASK_LINE}`);
    expect(toastLink().textContent).toBe(SUGGESTED_DONATION_LABEL);
    expect(toastLink().getAttribute('href')).toBe(supportAmountUrl(SUGGESTED_DONATION_USD, 'landed-toast'));
    expect(statusFetches()).toBe(0);
  });
});

describe('the ⓘ menu', () => {
  it('says the sentence and "Donate", and its trigger is named in the same word', async () => {
    render(
      <UiProvider>
        <LegalMenu />
      </UiProvider>,
    );
    const trigger = screen.getByRole('button', { name: `About, legal and ${DONATE_LABEL.toLowerCase()} links` });
    expect(trigger.getAttribute('title')).toBe(`About · Legal · ${DONATE_LABEL}`);
    fireEvent.click(trigger);
    await flush();
    // The cost bars' request fails here, and the sentence is there anyway.
    expect(screen.getByText(ASK_LINE)).toBeTruthy();
    const link = document.querySelector<HTMLAnchorElement>('a[data-support="legal-menu"]')!;
    expect(link.textContent).toBe(DONATE_LABEL);
    expect(link.getAttribute('href')).toBe(supportUrl('legal-menu'));
    expect(link.closest('div')!.textContent).not.toMatch(OLD);
    expect(statusFetches()).toBe(0);
  });
});

describe('the Supporters Wall', () => {
  it('preserves the wall and all gift options without promising daily credits', async () => {
    render(
      <UiProvider>
        <Probe />
        <DisclaimerDialog />
      </UiProvider>,
    );
    act(() => ui!.setDisclaimerOpen(true));
    await flush();
    const link = document.querySelector<HTMLAnchorElement>('a[data-support="about-wall"]')!;
    expect(link.textContent).toBe(DONATE_LABEL);
    expect(link.getAttribute('href')).toBe(supportUrl('about-wall'));
    expect(link.parentElement!.textContent).toBe(`${WALL_CAPTION_LINE} ${DONATE_LABEL}`);
    expect(statusFetches()).toBe(0);
    expect(document.body.textContent).not.toMatch(/cover a day|which day|days in About|add a name at checkout/i);
    expect(document.querySelector('[data-support="about"]')?.getAttribute('href')).toBe(supportAmountUrl(17, 'about'));
    expect([...document.querySelectorAll('[data-support-ladder] a')].map(a => a.textContent)).toEqual(['$5', '$10', '$100', 'Other amount']);
    for (const a of document.querySelectorAll('[data-support]')) {
      expect(a.textContent, a.getAttribute('data-support')!).not.toMatch(OLD);
    }
  });
});
