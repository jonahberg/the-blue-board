// @vitest-environment jsdom
/**
 * The "cover a day" status after a visitor pays (Dec 2026), and the calendar's time zone:
 *   - the page keeps the status for five minutes (`state/support-status.ts`). A click on a support
 *     link and the tab becoming visible again drop it, so a visitor back from the payment tab is
 *     not told "No one has covered today yet." for the rest of those five minutes; a surface still
 *     open (About, left open while paying) reads it again at once;
 *   - "today" is the US Central date the status was made for. The calendar rings that day whatever
 *     the visitor's own clock says, and says once that days are US Central time.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/data/api', () => ({ fetchSupportStats: () => Promise.reject(new Error('offline')) }));

import { CoverADay } from '../src/app/features/CoverADay';
import { loadSupportStatus, resetSupportStatus } from '../src/app/state/support-status';
import { supportStatusFromRows } from '../src/lib/cover-a-day.js';
import { supportUrl } from '../src/lib/support-link.js';

// Sat Dec 12 2026, 8:30 PM in Honolulu = Sun Dec 13, 12:30 AM US Central.
const NOW = Date.parse('2026-12-13T06:30:00Z');
const payment = (id: number, paidAt: string, name: string) => ({
  id,
  amount_cents: 1700,
  currency: 'usd',
  paid_at: paidAt,
  refunded: false,
  amount_refunded_cents: 0,
  display_name: name,
  hidden: false,
});
// Dec 1 is covered, so About leads with the line about today rather than the empty month.
const DEC_1 = payment(1, '2026-12-01T18:00:00Z', 'Dana R.');

let statusBody: unknown = { configured: false };
const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => statusBody }));
const statusFetches = () => fetchMock.mock.calls.filter(([url]) => url === '/api/support-status').length;

let hidden = false;

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function setVisibility(nextHidden: boolean) {
  hidden = nextHidden;
  document.dispatchEvent(new Event('visibilitychange'));
}

function link(href: string, label?: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = href;
  if (label) a.setAttribute('data-support', label);
  a.target = '_blank';
  a.textContent = 'a link';
  // jsdom does not navigate; keep it from trying.
  a.addEventListener('click', (event) => event.preventDefault());
  document.body.appendChild(a);
  return a;
}

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
});

afterAll(() => {
  delete (document as { visibilityState?: string }).visibilityState;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  resetSupportStatus();
  hidden = false;
  statusBody = supportStatusFromRows([], NOW);
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSupportStatus();
});

describe('the cached status is dropped when the visitor may have just paid', () => {
  it('a click on a support link: the next look asks the server again', async () => {
    await loadSupportStatus();
    await loadSupportStatus();
    expect(statusFetches()).toBe(1);

    fireEvent.click(link(supportUrl('about-other'), 'about-other'));
    await loadSupportStatus();
    expect(statusFetches()).toBe(2);
  });

  it('a middle-click on a support link too', async () => {
    await loadSupportStatus();
    fireEvent(link(supportUrl('about-other'), 'about-other'), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    await loadSupportStatus();
    expect(statusFetches()).toBe(2);
  });

  it('a click on any other link keeps it', async () => {
    await loadSupportStatus();
    fireEvent.click(link('/about'));
    fireEvent.click(link('https://example.com/elsewhere'));
    await loadSupportStatus();
    expect(statusFetches()).toBe(1);
  });

  it('the tab becoming visible again drops it; the tab going hidden does not', async () => {
    await loadSupportStatus();
    setVisibility(true);
    await loadSupportStatus();
    expect(statusFetches()).toBe(1);

    setVisibility(false);
    await loadSupportStatus();
    expect(statusFetches()).toBe(2);
  });

  it('About, left open while paying in the payment tab, shows the new truth on the way back', async () => {
    statusBody = supportStatusFromRows([DEC_1], NOW);
    render(<CoverADay active />);
    await flush();
    expect(screen.getByText('No one has covered today yet.')).toBeTruthy();
    expect(document.querySelector('a[data-support="about"]')!.textContent).toBe('Cover today · $17');

    // The visitor taps "Cover today · $17" (a new tab) and pays there; the payment covers today.
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!);
    setVisibility(true);
    statusBody = supportStatusFromRows([DEC_1, payment(2, '2026-12-13T06:20:00Z', 'Lee K.')], NOW);
    await flush();
    // Back on the dashboard's tab, About still open.
    setVisibility(false);
    await flush();

    expect(screen.getByText('Today is covered by Lee K.')).toBeTruthy();
    expect(screen.queryByText('No one has covered today yet.')).toBeNull();
    expect(document.querySelector('a[data-support="about"]')!.textContent).toBe('Cover tomorrow · $17');
  });
});

describe('the calendar is US Central', () => {
  const deviceZone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'Pacific/Honolulu';
  });
  afterAll(() => {
    if (deviceZone === undefined) delete process.env.TZ;
    else process.env.TZ = deviceZone;
  });

  it('rings the status\'s own day, not the visitor\'s, and says once that days are US Central time', async () => {
    // The visitor's own date is still Dec 12; US Central has moved on to Dec 13.
    expect(new Date(NOW).getDate()).toBe(12);
    // Dec 12 was covered (3 PM Central); Dec 13 is open.
    statusBody = supportStatusFromRows([payment(1, '2026-12-12T21:00:00Z', 'Dana R.')], NOW);
    render(<CoverADay active />);
    await flush();

    const cal = screen.getByRole('list', { name: 'December 2026, day by day' });
    const ringed = within(cal).getAllByRole('listitem').filter((cell) => cell.className.includes('ring-2'));
    expect(ringed).toHaveLength(1);
    expect(ringed[0].textContent).toContain('December 13, today: open');
    expect(screen.getByText('No one has covered today yet.')).toBeTruthy();

    const notes = screen.getAllByText('Days are counted in US Central time.');
    expect(notes).toHaveLength(1);
    // Read by a screen reader too (the legend above it is hidden from one).
    expect(notes[0].closest('[aria-hidden="true"]')).toBeNull();
  });

  it('says nothing about time zones when there is no calendar to show', async () => {
    statusBody = { configured: false };
    render(<CoverADay active />);
    await flush();
    expect(screen.queryByText(/US Central/)).toBeNull();
  });
});
