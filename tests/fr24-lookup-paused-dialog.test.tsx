// @vitest-environment jsdom
/**
 * The lookup dialog when live lookups are paused until the daily reset (FR24_SUMMARY_LIMIT_MODE=
 * ceiling): it says so, with the reset in the visitor's own time, instead of "try again in a
 * moment". Any other failure keeps the message it always had.
 */

import { cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => ({ answer: null as unknown, error: null as unknown }));
const ui = vi.hoisted(() => ({ fr24Query: 'UA2278', openFr24: () => {}, openAircraft: () => {}, announce: vi.fn() }));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ui }));
const fleet = vi.hoisted(() => ({ fleetDb: [], fleetByReg: {} }));
vi.mock('../src/app/state/fleet', () => ({ useFleet: () => fleet }));
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
vi.mock('../src/app/data/api', () => ({
  fetchFr24Flight: async () => {
    if (lookup.error) throw lookup.error;
    return lookup.answer;
  },
}));

import Fr24LookupDialog from '../src/app/features/Fr24LookupDialog';

const deviceZone = process.env.TZ;

beforeAll(() => {
  // The visitor's device is in Honolulu; the count resets at 00:00 UTC.
  process.env.TZ = 'Pacific/Honolulu';
});

afterAll(() => {
  if (deviceZone === undefined) delete process.env.TZ;
  else process.env.TZ = deviceZone;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 10:00 AM in Honolulu on Dec 12: the 2:00 PM reset is later the same day.
  vi.setSystemTime(Date.parse('2026-12-12T20:00:00Z'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  lookup.answer = null;
  lookup.error = null;
  ui.announce.mockClear();
});

describe('Fr24LookupDialog when live lookups are paused', () => {
  it('says lookups are paused until the reset, in local time, and that schedule times still work', async () => {
    lookup.answer = {
      success: false,
      error: 'Flight lookup temporarily unavailable',
      reason: 'daily-ceiling',
      resetsAt: '2026-12-13T00:00:00.000Z',
    };
    render(<Fr24LookupDialog />);
    const message = 'Live flight lookups are paused until 2:00 PM. Schedule times still work.';
    expect(await screen.findByText(message)).toBeTruthy();
    expect(ui.announce).toHaveBeenCalledWith(message);
    expect(screen.queryByText(/try again/)).toBeNull();
  });

  it('says "tomorrow" when the reset falls on the next local day', async () => {
    vi.setSystemTime(Date.parse('2026-12-13T01:00:00Z')); // 3:00 PM in Honolulu on Dec 12
    lookup.answer = {
      success: false,
      error: 'Flight lookup temporarily unavailable',
      reason: 'daily-ceiling',
      resetsAt: '2026-12-14T00:00:00.000Z',
    };
    render(<Fr24LookupDialog />);
    const message = 'Live flight lookups are paused until 2:00 PM tomorrow. Schedule times still work.';
    expect(await screen.findByText(message)).toBeTruthy();
    expect(ui.announce).toHaveBeenCalledWith(message);
  });

  it('a reset already past gets the plain failure line, not a wrong day', async () => {
    vi.setSystemTime(Date.parse('2026-12-13T00:30:00Z'));
    lookup.answer = {
      success: false,
      error: 'Flight lookup temporarily unavailable',
      reason: 'daily-ceiling',
      resetsAt: '2026-12-13T00:00:00.000Z',
    };
    render(<Fr24LookupDialog />);
    expect(await screen.findByText('Lookup failed for UA2278 — try again in a moment.')).toBeTruthy();
    expect(screen.queryByText(/paused/)).toBeNull();
  });

  it('any other failed request keeps the old message', async () => {
    lookup.error = Object.assign(new Error('/api/fr24-flight?flight=UA2278 → HTTP 503'), { status: 503 });
    render(<Fr24LookupDialog />);
    expect(await screen.findByText('Lookup failed for UA2278 — try again in a moment.')).toBeTruthy();
    expect(screen.queryByText(/paused/)).toBeNull();
  });

  it('an answer without that reason keeps the old message', async () => {
    lookup.answer = { success: false, error: 'Flight lookup temporarily unavailable' };
    render(<Fr24LookupDialog />);
    expect(
      await screen.findByText(
        'Flight lookup temporarily unavailable — the flight may not be active right now. Check the Schedule tab for gate status.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/paused/)).toBeNull();
  });

  it('a reset time that cannot be read keeps the old message', async () => {
    lookup.answer = { success: false, error: 'Flight lookup temporarily unavailable', reason: 'daily-ceiling', resetsAt: 'soon' };
    render(<Fr24LookupDialog />);
    expect(await screen.findByText(/^Flight lookup temporarily unavailable — /)).toBeTruthy();
    expect(screen.queryByText(/paused/)).toBeNull();
  });
});
