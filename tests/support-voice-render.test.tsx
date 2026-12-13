// @vitest-environment jsdom
/**
 * The dashboard's other donation surfaces, rendered, in the one ask (Dec 12 2026; the strip and
 * the About section have their own files):
 *   - the landed toast: "Glad you landed ✈️", the sentence, and "Donate $17" to the fixed $17 link,
 *     in every state; while it is up it starts the shared support-status read (so About opens
 *     complete), and its words and link never use the answer;
 *   - the ⓘ menu: the sentence, whether or not the cost bars load, and "Donate";
 *   - the Supporters Wall caption: the wall is from before days were counted; no promise of a place
 *     on it; its link says "Donate".
 * Every `data-support` label and href is checked against the helpers that build them.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BmacToast from '../src/app/features/BmacToast';
import DisclaimerDialog from '../src/app/features/DisclaimerDialog';
import { LegalMenu } from '../src/app/features/LegalPopover';
import { resetSupportStatus } from '../src/app/state/support-status';
import { UiProvider, useUi } from '../src/app/state/ui';
import { ASK_LINE, DAILY_COST_USD, DONATE_DAY_LABEL, DONATE_LABEL, LANDED_TOAST_LINE, WALL_CAPTION_LINE, supportStatusFromRows } from '../src/lib/cover-a-day.js';
import { supportAmountUrl, supportUrl } from '../src/lib/support-link.js';

const NOW = Date.parse('2026-11-10T18:00:00Z');
/** The old words, which no ask uses any more. */
const OLD = /cover a day|one day at a time|support the project|server costs?|\bconsider\b|chip in|coffee/i;

let statusBody: unknown = { configured: false };
const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => statusBody }));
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
  resetSupportStatus();
  statusBody = { configured: false };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSupportStatus();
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
  const pay = (days: number) => [
    { id: 1, amount_cents: 1700 * days, currency: 'usd', paid_at: '2026-11-10T15:00:00Z', refunded: false, amount_refunded_cents: 0, display_name: 'Dana R.', hidden: false },
  ];
  for (const [name, body] of [
    ['status unknown', { configured: false }],
    ['today open', supportStatusFromRows([], NOW)],
    ['today covered', supportStatusFromRows(pay(1), NOW)],
    ['nothing open within a year', supportStatusFromRows(pay(400), NOW)],
  ] as const) {
    it(`${name}: the greeting and the sentence, "Donate $17" on the fixed $17 link, whatever the status says`, async () => {
      statusBody = body;
      await landed();
      expect(screen.getByRole('status').querySelector('p')!.textContent).toBe(LANDED_TOAST_LINE);
      expect(LANDED_TOAST_LINE).toBe(`Glad you landed ✈️ ${ASK_LINE}`);
      expect(toastLink().textContent).toBe(DONATE_DAY_LABEL);
      expect(toastLink().getAttribute('href')).toBe(supportAmountUrl(DAILY_COST_USD, 'landed-toast'));
      // It started the shared status read when it showed, as live does; its words did not use it.
      expect(statusFetches()).toBe(1);
    });
  }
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
    // It says nothing about the day, but it starts the shared status read while open, as live
    // does, so About opened from it has its calendar in its first frame.
    expect(statusFetches()).toBe(1);
  });
});

describe('the Supporters Wall', () => {
  it('says the wall is from before days were counted, and offers "Donate" instead of a place on it', async () => {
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
    for (const a of document.querySelectorAll('[data-support]')) {
      expect(a.textContent, a.getAttribute('data-support')!).not.toMatch(OLD);
    }
  });
});
