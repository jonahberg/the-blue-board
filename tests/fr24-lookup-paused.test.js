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

/** The message for a refusal at `nowIso` (UTC), whose count resets at the start of the next UTC day. */
function pausedAt(timeZone, nowIso) {
  const answer = { ...PAUSED, resetsAt: nextUtcDayStart(nowIso.slice(0, 10)) };
  return fr24PausedMessage(answer, { timeZone, nowMs: Date.parse(nowIso) });
}

describe('the paused message', () => {
  it('names the reset in the visitor\'s own time and nothing more', () => {
    expect(FR24_LOOKUPS_PAUSED).toBe('daily-ceiling');
    const nowMs = Date.parse('2026-12-12T18:00:00Z');
    expect(fr24PausedMessage(PAUSED, { timeZone: 'America/Los_Angeles', nowMs })).toBe(
      'Live flight lookups are paused until 4:00 PM. Schedule times still work.',
    );
    expect(fr24PausedMessage(PAUSED, { timeZone: 'America/New_York', nowMs })).toBe(
      'Live flight lookups are paused until 7:00 PM. Schedule times still work.',
    );
    expect(fr24PausedMessage(PAUSED, { timeZone: 'Asia/Tokyo', nowMs })).toBe(
      'Live flight lookups are paused until 9:00 AM. Schedule times still work.',
    );
  });

  it('says "tomorrow" when the reset falls on the next calendar day in the visitor\'s zone, and only then', () => {
    const tomorrow = (clock) => `Live flight lookups are paused until ${clock} tomorrow. Schedule times still work.`;
    const today = (clock) => `Live flight lookups are paused until ${clock}. Schedule times still work.`;
    // Los Angeles (reset 4:00 PM): reached at 6:00 PM and at 9:00 AM local.
    expect(pausedAt('America/Los_Angeles', '2026-12-13T02:00:00Z')).toBe(tomorrow('4:00 PM'));
    expect(pausedAt('America/Los_Angeles', '2026-12-12T17:00:00Z')).toBe(today('4:00 PM'));
    // Honolulu (reset 2:00 PM): reached at 3:00 PM and at 10:00 AM local.
    expect(pausedAt('Pacific/Honolulu', '2026-12-13T01:00:00Z')).toBe(tomorrow('2:00 PM'));
    expect(pausedAt('Pacific/Honolulu', '2026-12-12T20:00:00Z')).toBe(today('2:00 PM'));
    // Tokyo (reset 9:00 AM): reached at 8:00 PM and at 7:00 AM local.
    expect(pausedAt('Asia/Tokyo', '2026-12-12T11:00:00Z')).toBe(tomorrow('9:00 AM'));
    expect(pausedAt('Asia/Tokyo', '2026-12-12T22:00:00Z')).toBe(today('9:00 AM'));
    // London in winter (reset at local midnight): reached at 3:00 PM local.
    expect(pausedAt('Europe/London', '2026-12-12T15:00:00Z')).toBe(tomorrow('12:00 AM'));
  });

  it('is null for a reset already past or more than one calendar day ahead', () => {
    const resetMs = Date.parse(PAUSED.resetsAt);
    for (const nowMs of [resetMs, resetMs + 60_000]) {
      expect(fr24PausedMessage(PAUSED, { timeZone: 'America/Los_Angeles', nowMs }), String(nowMs)).toBeNull();
    }
    const twoDaysOn = { ...PAUSED, resetsAt: '2026-12-15T00:00:00.000Z' };
    expect(fr24PausedMessage(twoDaysOn, { timeZone: 'America/Los_Angeles', nowMs: Date.parse('2026-12-12T17:00:00Z') })).toBeNull();
  });

  it('measures from the current time when none is given', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.parse('2026-12-13T02:00:00Z'));
      expect(fr24PausedMessage({ ...PAUSED, resetsAt: '2026-12-14T00:00:00.000Z' }, { timeZone: 'America/Los_Angeles' })).toBe(
        'Live flight lookups are paused until 4:00 PM tomorrow. Schedule times still work.',
      );
    } finally {
      vi.useRealTimers();
    }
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
      expect(
        fr24PausedMessage(answer, { timeZone: 'America/Los_Angeles', nowMs: Date.parse('2026-12-12T17:00:00Z') }),
        JSON.stringify(answer),
      ).toBeNull();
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
