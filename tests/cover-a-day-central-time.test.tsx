// @vitest-environment jsdom
/**
 * The About section's calendar is US Central (Dec 2026). "Today" is the US Central date the
 * status was made for (`COVER_TIME_ZONE`), so the calendar rings that day whatever the visitor's
 * own clock says, and says once, under the calendar, that days are US Central time.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/data/api', () => ({ fetchSupportStats: () => Promise.reject(new Error('offline')) }));

import { CoverADay } from '../src/app/features/CoverADay';
import { resetSupportStatus } from '../src/app/state/support-status';
import { CENTRAL_TIME_LINE, supportStatusFromRows } from '../src/lib/cover-a-day.js';

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function answer(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body })));
}

const deviceZone = process.env.TZ;

beforeAll(() => {
  // The visitor's device is in Honolulu.
  process.env.TZ = 'Pacific/Honolulu';
});

afterAll(() => {
  if (deviceZone === undefined) delete process.env.TZ;
  else process.env.TZ = deviceZone;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  resetSupportStatus();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSupportStatus();
});

describe('the calendar is US Central', () => {
  it('rings the status\'s own day, not the visitor\'s, and says once that days are US Central time', async () => {
    // Sat Dec 12, 8:30 PM in Honolulu = Sun Dec 13, 12:30 AM US Central. Dec 12 was covered.
    const now = Date.parse('2026-12-13T06:30:00Z');
    vi.setSystemTime(now);
    expect(new Date(now).getDate()).toBe(12);
    answer(
      supportStatusFromRows(
        [{ id: 1, amount_cents: 1700, currency: 'usd', paid_at: '2026-12-12T21:00:00Z', refunded: false, amount_refunded_cents: 0, display_name: 'Dana R.', hidden: false }],
        now,
      ),
    );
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

  it('takes the sentence from src/lib/cover-a-day.js, like every other word of that section', () => {
    expect(CENTRAL_TIME_LINE).toBe('Days are counted in US Central time.');
    const source = readFileSync(join(process.cwd(), 'src/app/features/CoverADay.tsx'), 'utf8');
    expect(source).not.toContain('Days are counted');
    expect(source).toMatch(/\bCENTRAL_TIME_LINE\b[\s\S]*from '@\/lib\/cover-a-day\.js'/);
  });

  it('says nothing about time zones when there is no calendar to show', async () => {
    answer({ configured: false });
    render(<CoverADay active />);
    await flush();
    expect(screen.queryByText(/US Central/)).toBeNull();
  });
});
