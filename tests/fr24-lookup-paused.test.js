// When the daily ceiling on flight-summary calls is reached in ceiling mode
// (FR24_SUMMARY_LIMIT_MODE=ceiling), /api/fr24-flight's 503 says why and when the count resets, and
// the lookup dialog says that lookups are paused until then, in the visitor's own time. Any other
// failure reads as it always has.
import { describe, it, expect, vi, afterEach } from 'vitest';

import { nextUtcDayStart } from '../src/lib/flight-lookup-checks.js';
import { FR24_LOOKUPS_PAUSED, fr24PausedMessage, isFr24LookupPaused } from '../src/lib/fr24-lookup.js';
import { ApiError, fetchFr24Flight } from '../src/app/data/api';

const PAUSED = Object.freeze({
  success: false,
  error: 'Flight lookup temporarily unavailable',
  reason: 'daily-ceiling',
  resetsAt: '2026-12-13T00:00:00.000Z',
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('nextUtcDayStart', () => {
  it('is the start of the UTC day after the one given', () => {
    expect(nextUtcDayStart('2026-12-12')).toBe('2026-12-13T00:00:00.000Z');
    expect(nextUtcDayStart('2026-12-31')).toBe('2027-01-01T00:00:00.000Z');
    expect(nextUtcDayStart('2028-02-28')).toBe('2028-02-29T00:00:00.000Z');
  });

  it('is empty for anything that is not a day', () => {
    for (const day of ['', 'today', '2026-13-01', undefined, null]) expect(nextUtcDayStart(day), String(day)).toBe('');
  });
});

describe('the paused message', () => {
  it('names the reset in the visitor\'s own time and nothing more', () => {
    expect(FR24_LOOKUPS_PAUSED).toBe('daily-ceiling');
    expect(fr24PausedMessage(PAUSED, 'America/Los_Angeles')).toBe(
      'Live flight lookups are paused until 4:00 PM. Schedule times still work.',
    );
    expect(fr24PausedMessage(PAUSED, 'America/New_York')).toBe(
      'Live flight lookups are paused until 7:00 PM. Schedule times still work.',
    );
    expect(fr24PausedMessage(PAUSED, 'Asia/Tokyo')).toBe(
      'Live flight lookups are paused until 9:00 AM. Schedule times still work.',
    );
  });

  it('only for that reason with a readable reset time', () => {
    expect(isFr24LookupPaused(PAUSED)).toBe(true);
    for (const answer of [
      null,
      undefined,
      { success: false, error: 'Flight lookup temporarily unavailable' },
      { error: 'offline' },
      { ...PAUSED, reason: 'something-else' },
      { ...PAUSED, resetsAt: '' },
      { ...PAUSED, resetsAt: 'soon' },
      { reason: 'daily-ceiling' },
    ]) {
      expect(isFr24LookupPaused(answer), JSON.stringify(answer)).toBe(false);
      expect(fr24PausedMessage(answer, 'America/Los_Angeles'), JSON.stringify(answer)).toBeNull();
    }
  });
});

describe('fetchFr24Flight', () => {
  const respond = (status, body) => {
    const fetchSpy = vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        if (typeof body === 'string') throw new SyntaxError('Unexpected token');
        return body;
      },
    }));
    vi.stubGlobal('fetch', fetchSpy);
    return fetchSpy;
  };

  it('asks for the flight as before', async () => {
    const fetchSpy = respond(200, { success: true, flight: { flightNumber: 'UA1' } });
    await expect(fetchFr24Flight('UA 1')).resolves.toEqual({ success: true, flight: { flightNumber: 'UA1' } });
    expect(fetchSpy).toHaveBeenCalledWith('/api/fr24-flight?flight=UA%201', { headers: { Accept: 'application/json' } });
  });

  it('hands back a paused answer instead of failing', async () => {
    respond(503, PAUSED);
    await expect(fetchFr24Flight('UA1')).resolves.toEqual(PAUSED);
  });

  it('every other failure still fails as before, with its status', async () => {
    for (const [status, body] of [
      [503, { success: false, error: 'Flight lookup temporarily unavailable' }],
      [503, { error: 'offline' }],
      [503, 'Service Unavailable'],
      [503, { ...PAUSED, resetsAt: 'soon' }],
      [404, { success: false, error: 'No data found for UA1' }],
      [429, { success: false, error: 'Rate limited — max 10 requests/minute' }],
      [500, PAUSED],
    ]) {
      respond(status, body);
      const error = await fetchFr24Flight('UA1').catch((e) => e);
      expect(error, `${status} ${JSON.stringify(body)}`).toBeInstanceOf(ApiError);
      expect(error.status).toBe(status);
      expect(error.message).toBe(`/api/fr24-flight?flight=UA1 → HTTP ${status}`);
    }
  });
});
