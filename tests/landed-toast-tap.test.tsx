// @vitest-environment jsdom
/**
 * The "Glad you landed" toast (`features/BmacToast.tsx`) remembers a tap on its link (Dec 2026).
 * It used to record only a dismiss, so a visitor who tapped through to pay was thanked and asked
 * again on the next landing. A tap is now stored like a tap on the support strip's button and
 * keeps the toast away for the same 90 days (`bmacEligible`, src/lib/engagement.js).
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BmacToast from '../src/app/features/BmacToast';
import { UiProvider, useUi } from '../src/app/state/ui';

const NOW = Date.parse('2026-11-10T18:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

let ui: ReturnType<typeof useUi> | null = null;
function Probe() {
  const value = useUi();
  useEffect(() => {
    ui = value;
  });
  return null;
}

/** One page load on which a watched flight lands. */
function landed() {
  render(
    <UiProvider>
      <Probe />
      <BmacToast />
    </UiProvider>,
  );
  act(() => ui!.setWaitlistOpen(true));
  act(() => ui!.setWaitlistOpen(false));
  act(() => ui!.showBmacToast('UA1'));
  act(() => vi.advanceTimersByTime(3000));
  expect(ui!.waitlistOpen).toBe(false);
}

const toastLink = () => document.querySelector<HTMLAnchorElement>('a[data-support="landed-toast"]');
// jsdom does not navigate; keep the link from trying.
const noNavigation = (event: Event) => event.preventDefault();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  document.addEventListener('click', noNavigation);
});

afterEach(() => {
  cleanup();
  document.removeEventListener('click', noNavigation);
  vi.useRealTimers();
  localStorage.clear();
  ui = null;
});

describe('the landed toast remembers a tap on its link', () => {
  it('stores the tap, and the next landing does not ask again', () => {
    landed();
    const tappedAt = Date.now();
    fireEvent.click(toastLink()!);
    expect(Number(localStorage.getItem('bb-bmac-tapped'))).toBe(tappedAt);
    cleanup();

    // A later page load, a week on: another watched flight lands.
    vi.setSystemTime(NOW + 7 * DAY);
    landed();
    expect(toastLink()).toBeNull();
  });

  it('a middle-click (opening the link in a new tab) counts as a tap; a right-click does not', () => {
    landed();
    fireEvent(toastLink()!, new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    expect(localStorage.getItem('bb-bmac-tapped')).toBeNull();
    const tappedAt = Date.now();
    fireEvent(toastLink()!, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(Number(localStorage.getItem('bb-bmac-tapped'))).toBe(tappedAt);
  });

  it('asks again once the 90 days are over', () => {
    localStorage.setItem('bb-bmac-tapped', String(NOW - 91 * DAY));
    landed();
    expect(toastLink()).not.toBeNull();
  });

  it('a dismiss is still the 14-day record it always was', () => {
    landed();
    const dismissedAt = Date.now();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(Number(localStorage.getItem('bb-bmac-dismissed'))).toBe(dismissedAt);
    expect(localStorage.getItem('bb-bmac-tapped')).toBeNull();
  });
});
