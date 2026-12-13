// @vitest-environment jsdom
/**
 * "Cover a day" in the About dialog (`CoverADay.tsx`) and the ⓘ menu's cost meter
 * (`SupportMeter.tsx`), against a stubbed /api/support-status:
 *   - configured: a month calendar (covered filled, open dashed, today ringed, each cell with its
 *     own sentence), the month in a sentence, the line of truth, the rule: the record;
 *   - unknown: no calendar and no claim about today;
 *   - in every state the ask is the same (Dec 12 2026): the sentence and what the site costs above,
 *     "Donate $17" to the fixed $17 link, the amounts under it without the $17, and the line that a
 *     name can be added at checkout beside the record;
 *   - nothing fetched until the surface is opened.
 */

import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/data/api', () => ({ fetchSupportStats: () => Promise.reject(new Error('offline')) }));

import { CoverADay } from '../src/app/features/CoverADay';
import { SupportMeter } from '../src/app/features/SupportMeter';
import { resetSupportStatus } from '../src/app/state/support-status';
import {
  ABOUT_INTRO_LINE,
  COVER_RULE_LINE,
  DAILY_COST_USD,
  DONATE_DAY_LABEL,
  DONATE_MONTHLY_LABEL,
  NAME_LINE,
  OTHER_AMOUNT_LABEL,
  amountLabel,
  supportStatusFromRows,
} from '../src/lib/cover-a-day.js';
import { STRIPE_MONTHLY_URL, supportAmountUrl, supportUrl } from '../src/lib/support-link.js';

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

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  resetSupportStatus();
  statusBody = { configured: false };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSupportStatus();
});

const button = () => document.querySelector<HTMLAnchorElement>('a[data-support="about"]')!;
const ladderTexts = () => [...document.querySelectorAll('[data-support-ladder] a')].map((a) => a.textContent);
/** The ask, the same in every state: "Donate $17" on the fixed $17 link, then $5, $10, $100 and "Other amount". */
function expectTheAsk() {
  expect(screen.getByText(ABOUT_INTRO_LINE)).toBeTruthy();
  expect(button().textContent).toBe(DONATE_DAY_LABEL);
  expect(button().getAttribute('href')).toBe(supportAmountUrl(DAILY_COST_USD, 'about'));
  expect(button().getAttribute('data-support')).toBe('about');
  expect(ladderTexts()).toEqual([...[5, 10, 100].map(amountLabel), OTHER_AMOUNT_LABEL]);
  expect(screen.getByText(NAME_LINE)).toBeTruthy();
}

describe('CoverADay (About)', () => {
  it('fetches nothing until the dialog is open', async () => {
    render(<CoverADay active={false} />);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('unknown status: the ask, no calendar, no claim about today', async () => {
    render(<CoverADay active />);
    await flush();
    expectTheAsk();
    expect(screen.queryByRole('list', { name: /day by day/ })).toBeNull();
    expect(screen.queryByText(/Today is|No one has covered/)).toBeNull();
  });

  it('not covered: the calendar with three covered days, today ringed and open, the lines; the same ask', async () => {
    statusBody = supportStatusFromRows([pay(51, { display_name: 'Dana R.', paid_at: '2026-11-01T15:00:00Z' })], NOW);
    render(<CoverADay active />);
    await flush();
    const cal = screen.getByRole('list', { name: 'November 2026, day by day' });
    const cells = within(cal).getAllByRole('listitem');
    expect(cells).toHaveLength(30); // Nov 1 2026 is a Sunday: no leading blanks
    expect(cells[0].textContent).toContain('November 1: covered by Dana R.');
    expect(cells[0].className).toContain('bg-primary-fill');
    expect(cells[3].className).toContain('border-dashed');
    expect(cells[9].textContent).toContain('November 10, today: open');
    expect(cells[9].className).toContain('ring-2');
    expect(screen.getByText('3 of 30 days in November are covered.')).toBeTruthy();
    expect(screen.getByText('No one has covered today yet.')).toBeTruthy();
    expect(screen.getByText(COVER_RULE_LINE)).toBeTruthy();
    expectTheAsk();
    // Who covered which day, for touch screens.
    expect(screen.getByText('Who covered which day')).toBeTruthy();
    expect(screen.getByText('Nov 1–3')).toBeTruthy();
  });

  it("covered: the record names today's supporter; the same ask", async () => {
    statusBody = supportStatusFromRows([pay(17, { display_name: 'Dana R.', paid_at: '2026-11-10T15:00:00Z' })], NOW);
    render(<CoverADay active />);
    await flush();
    expect(screen.getByText('Today is covered by Dana R.')).toBeTruthy();
    expect(screen.getByText('1 of 30 days in November is covered.')).toBeTruthy();
    expectTheAsk();
  });

  it('the whole month covered, and nothing open within a year: the record says so; the same ask', async () => {
    for (const days of [30, 400]) {
      resetSupportStatus();
      statusBody = supportStatusFromRows([pay(17 * days, { paid_at: '2026-11-01T15:00:00Z' })], NOW);
      const { unmount } = render(<CoverADay active />);
      await flush();
      expect(screen.getByText('Every day in November is covered. Thank you.')).toBeTruthy();
      expectTheAsk();
      unmount();
    }
  });

  it('the month with nobody yet is an opening, not a score, said once in the bold slot', async () => {
    statusBody = supportStatusFromRows([], NOW);
    render(<CoverADay active />);
    await flush();
    const month = screen.getByText('No one has covered a day in November yet. Be the first.');
    expect(month.className).toContain('font-semibold');
    expect(screen.queryByText('No one has covered today yet.')).toBeNull();
    expect(screen.queryByText(/0 of 30/)).toBeNull();
    expectTheAsk();
  });

  it('the ladder: one button per amount with a link but the $17, each with its own label, then Other amount', async () => {
    render(<CoverADay active />);
    await flush();
    const links = [...document.querySelectorAll<HTMLAnchorElement>('[data-support-ladder] a')];
    expect(links.map((a) => a.getAttribute('data-support'))).toEqual(['about-5', 'about-10', 'about-100', 'about-other']);
    for (const [i, amount] of [5, 10, 100].entries()) {
      expect(links[i].getAttribute('href')).toBe(supportAmountUrl(amount, `about-${amount}`));
    }
    expect(links[3].getAttribute('href')).toBe(supportUrl('about-other'));
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      expect(a.className).toContain('min-h-11');
    }
  });

  it('offers no monthly option while STRIPE_MONTHLY_URL is empty', async () => {
    expect(STRIPE_MONTHLY_URL).toBe('');
    render(<CoverADay active />);
    await flush();
    expect(screen.queryByText(DONATE_MONTHLY_LABEL)).toBeNull();
  });
});

describe('SupportMeter (ⓘ menu)', () => {
  it('shows the cost bars alone: nothing when they fail, and no line about today in any state', async () => {
    for (const body of [{ configured: false }, supportStatusFromRows([], NOW), supportStatusFromRows([pay(17, { paid_at: '2026-11-10T15:00:00Z' })], NOW)]) {
      statusBody = body;
      resetSupportStatus();
      const { container, unmount } = render(<SupportMeter active />);
      await flush();
      expect(container.innerHTML).toBe('');
      unmount();
    }
    // It shows nothing from the support status, but starts the shared read while the menu is open,
    // as live does (once per open here, the memory being cleared between them), so About opens
    // complete.
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/support-status')).toHaveLength(3);
  });
});
