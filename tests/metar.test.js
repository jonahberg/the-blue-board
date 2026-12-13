import { describe, it, expect, vi, beforeEach } from 'vitest';
import handler, { __resetMetarCacheForTests } from '../api/metar.js';

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function ok(records) {
  return { ok: true, json: async () => ({ data: records }) };
}
function station(id, raw) {
  return { station_id: id, raw_text: raw || `METAR ${id} 182351Z 28005KT 10SM`, flight_category: 'vfr' };
}
const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

describe('metar API', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    __resetMetarCacheForTests();
  });

  it('rejects non-GET requests', async () => {
    const res = createRes();
    await handler({ method: 'POST', headers: {}, query: {} }, res);
    expect(res.statusCode).toBe(405);
  });

  it('rejects forbidden origins', async () => {
    const res = createRes();
    await handler({ method: 'GET', headers: { origin: 'https://evil.com' }, query: {} }, res);
    expect(res.statusCode).toBe(403);
  });

  it('allows the production origin (https://theblueboard.co) — the cron/SPA caller', async () => {
    // The refresh-metar cron and the live SPA both send this exact Origin. A typo in the
    // allowlist literal would 403 production while the localhost/evil.com tests stayed green.
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok([station('KORD')]));
    const res = createRes();
    await handler({
      method: 'GET',
      headers: { origin: 'https://theblueboard.co' },
      query: { ids: 'KORD' },
    }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.map((r) => r.icaoId)).toContain('KORD');
  });

  it('rejects invalid airport IDs', async () => {
    const res = createRes();
    await handler({
      method: 'GET',
      headers: { origin: 'http://localhost:3000' },
      query: { ids: 'DROP TABLE' },
    }, res);
    expect(res.statusCode).toBe(400);
  });

  it('input checks: a malformed id or an over-long list is a 400 (no-store) before any upstream request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok([]));
    const tooMany = Array.from({ length: 41 }, (_, i) => `K${String(i).padStart(3, '0')}`).join(',');
    for (const ids of ['A,B,C', 'KORD,KD', 'KORD,KDENX', tooMany]) {
      const res = createRes();
      await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids } }, res);
      expect(res.statusCode, ids).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid airport IDs' });
      expect(res.headers['Cache-Control'], ids).toBe('no-store');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('input checks: a repeated station makes one upstream request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const id = String(url).match(/ids=([A-Z0-9]+)/)?.[1] || '';
      return ok([station(id)]);
    });
    const res = createRes();
    await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KORD,kord,KDEN,KORD' } }, res);
    expect(res.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.body.map((r) => r.icaoId).sort()).toEqual(['KDEN', 'KORD']);
  });

  it("input checks: the site's own requests are served as before (nine hubs; a full 36-station chunk)", async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const id = String(url).match(/ids=([A-Z0-9]+)/)?.[1] || '';
      return ok([station(id)]);
    });
    const hubs = 'KEWR,KIAH,KORD,KDEN,KSFO,KLAX,KIAD,RJAA,PGUM';
    let res = createRes();
    await handler({ method: 'GET', headers: { origin: 'https://theblueboard.co' }, url: `/api/metar?ids=${hubs}` }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toHaveLength(9);
    // The flight page encodes the commas (src/lib/flight-page-read.js).
    res = createRes();
    await handler({ method: 'GET', headers: {}, url: `/api/metar?ids=${encodeURIComponent(hubs)}` }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toHaveLength(9);
    const chunk = Array.from({ length: 36 }, (_, i) => `K${String(i).padStart(3, '0')}`).join(',');
    fetchMock.mockClear();
    res = createRes();
    await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: chunk } }, res);
    expect(res.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(36);
    expect(res.headers['Cache-Control']).toBe('s-maxage=300, stale-while-revalidate=600');
  });

  it('a repeated ids param uses its first value instead of failing', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const id = String(url).match(/ids=([A-Z0-9]+)/)?.[1] || '';
      return ok([station(id)]);
    });
    const res = createRes();
    await handler({ method: 'GET', headers: {}, url: '/api/metar?ids=KORD&ids=KDEN' }, res);
    expect(res.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.body.map((r) => r.icaoId)).toEqual(['KORD']);
  });

  it('returns weather data on success', async () => {
    const mockData = {
      data: [{
        station_id: 'kord',
        raw_text: 'METAR KORD 182351Z 28005KT 10SM BKN250 06/M01 A3001',
        flight_category: 'vfr',
        visibility: '10+',
        wind_dir_degrees: '280',
        wind_speed_kt: '5',
        temperature_c: '6.1',
        sky_condition: [{ sky_cover: 'BKN', altitude_ft_agl: 25000 }],
      }],
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => mockData });

    const res = createRes();
    await handler({
      method: 'GET',
      headers: { origin: 'http://localhost:3000' },
      query: { ids: 'KORD' },
    }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject([{
      icaoId: 'KORD',
      stationId: 'KORD',
      id: 'KORD',
      rawOb: 'METAR KORD 182351Z 28005KT 10SM BKN250 06/M01 A3001',
      fltCat: 'VFR',
      visib: '10+',
      wdir: 280,
      wspd: 5,
      temp: 6.1,
      clouds: [{ cover: 'BKN', base: 25000 }],
    }]);
    expect(res.headers['Cache-Control']).toContain('s-maxage=300');
  });

  it('accepts comma-separated airport IDs', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const id = String(url).match(/ids=([A-Z]+)/)?.[1] || 'KORD';
      return ok([station(id)]);
    });

    const res = createRes();
    await handler({
      method: 'GET',
      headers: { origin: 'http://localhost:3000' },
      query: { ids: 'KORD,KDEN,KEWR' },
    }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.map((r) => r.icaoId).sort()).toEqual(['KDEN', 'KEWR', 'KORD']);
  });

  // ── Resilience: a slow/failed upstream must never blank the whole weather panel ──

  it('returns a partial 200 when one station times out but others succeed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const id = String(url).match(/ids=([A-Z]+)/)?.[1] || '';
      if (id === 'KEWR') throw abortError(); // EWR upstream stalls past the per-station timeout
      return ok([station(id)]);
    });

    const res = createRes();
    await handler({
      method: 'GET',
      headers: { origin: 'http://localhost:3000' },
      query: { ids: 'KORD,KDEN,KEWR' },
    }, res);

    expect(res.statusCode).toBe(200); // NOT 504 — the panel stays up
    const ids = res.body.map((r) => r.icaoId);
    expect(ids).toContain('KORD');
    expect(ids).toContain('KDEN');
    expect(ids).not.toContain('KEWR'); // timed out, no prior obs -> omitted (hub shows placeholder)
    expect(res.body.length).toBe(2);
  });

  it('serves last-known-good for a station that fails after a prior success', async () => {
    // First request: KORD answers -> cached as last-known-good
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok([station('KORD', 'METAR KORD GOOD OBS')]));
    let res = createRes();
    await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KORD' } }, res);
    expect(res.body[0].rawOb).toBe('METAR KORD GOOD OBS');

    // Second request: KORD now times out -> served stale instead of vanishing
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError());
    res = createRes();
    await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KORD' } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.length).toBe(1);
    expect(res.body[0].rawOb).toBe('METAR KORD GOOD OBS'); // stale, but present — no blackout
  });

  it('returns 200 with an empty array (not 502/504) when the only station fails with no cached obs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 500 });
    const res = createRes();
    await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KORD' } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]); // dashboard degrades to its existing "weather unavailable" state
  });

  it('returns 200 (not 504) when a station times out with no cached obs', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError());
    const res = createRes();
    await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KORD' } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
  });

  // F040: last-known-good backfills must carry a staleness marker and expire after 6h instead of
  // being served forever with no age signal.
  it('marks a last-known-good backfill stale with a cachedAt epoch', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok([station('KORD', 'METAR KORD GOOD OBS')]));
    let res = createRes();
    await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KORD' } }, res);
    expect(res.body[0].stale).toBeFalsy();

    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError());
    res = createRes();
    await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KORD' } }, res);

    expect(res.body[0].stale).toBe(true);
    expect(typeof res.body[0].cachedAt).toBe('number');
  });

  it('bounds the last-known-good store, evicting the oldest station under enumeration pressure', async () => {
    // A caller can request many distinct valid ICAO ids; without a size cap the store grows with
    // every station ever queried on a warm instance. With the cap, the oldest entry is evicted so
    // a once-queried station is no longer backfilled after it falls out of the working set.
    process.env.METAR_LKG_MAX = '3';
    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        const id = String(url).match(/ids=([A-Z]+)/)?.[1] || '';
        return ok([station(id)]);
      });

      // Prime KAAA as last-known-good.
      let res = createRes();
      await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KAAA' } }, res);
      expect(res.body[0].icaoId).toBe('KAAA');

      // Fill the store past the cap (3) with distinct fresh stations, evicting KAAA.
      res = createRes();
      await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KBBB,KCCC,KDDD' } }, res);

      // KAAA now fails upstream. If it were still cached it would backfill stale; because it was
      // evicted by the size cap, it is omitted entirely.
      vi.restoreAllMocks();
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError());
      res = createRes();
      await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KAAA' } }, res);
      expect(res.body).toEqual([]);
    } finally {
      delete process.env.METAR_LKG_MAX;
    }
  });

  it('stops backfilling a last-known-good observation once it is older than 6h', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok([station('KORD', 'METAR KORD GOOD OBS')]));
      let res = createRes();
      await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KORD' } }, res);
      expect(res.body[0].rawOb).toBe('METAR KORD GOOD OBS');

      vi.advanceTimersByTime(6 * 60 * 60 * 1000 + 1000); // just past the 6h backfill ceiling
      vi.restoreAllMocks();
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError());
      res = createRes();
      await handler({ method: 'GET', headers: { origin: 'http://localhost:3000' }, query: { ids: 'KORD' } }, res);

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual([]); // too old to backfill -> omitted, not silently stale forever
    } finally {
      vi.useRealTimers();
    }
  });
});
