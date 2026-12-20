// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import BmacToast from '../src/app/features/BmacToast';
import { LegalMenu } from '../src/app/features/LegalPopover';
import { UiProvider, useUi } from '../src/app/state/ui';
import { SUGGESTED_DONATION_USD, SUGGESTED_DONATION_LABEL, DONATE_LABEL } from '../src/lib/donations.js';
import { supportAmountUrl, supportUrl } from '../src/lib/support-link.js';

const fetchMock = vi.fn(async (_url: string) => ({ ok: false, status: 404 }));
beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  vi.stubGlobal('fetch', fetchMock.mockClear());
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function expectDonation(placement: string, name: string, href: string | null) {
  const link = screen.getByRole('link', { name });
  expect(document.querySelectorAll('[data-support]')).toHaveLength(1);
  expect(link.getAttribute('data-support')).toBe(placement);
  expect(link.getAttribute('href')).toBe(href);
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain('/api/support-status');
}

function Landing() {
  const { showBmacToast } = useUi();
  return <button onClick={() => showBmacToast('UA1')}>Land</button>;
}

it('offers one fixed $17 donation after landing', () => {
  vi.useFakeTimers();
  render(<UiProvider><Landing /><BmacToast /></UiProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Land' }));
  act(() => vi.advanceTimersByTime(3000));
  expectDonation('landed-toast', SUGGESTED_DONATION_LABEL, supportAmountUrl(SUGGESTED_DONATION_USD, 'landed-toast'));
});

it('keeps the custom donation link available when menu cost figures fail to load', async () => {
  render(<UiProvider><LegalMenu /></UiProvider>);
  await act(async () => { fireEvent.click(screen.getByText('ⓘ')); });
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/support-stats']);
  expectDonation('legal-menu', DONATE_LABEL, supportUrl('legal-menu'));
});
