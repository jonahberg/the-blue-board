import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  METAR_SHARED_COPY_STATIONS,
  METAR_SHARED_FRESH_MS_DEFAULT,
  METAR_SHARED_READ_TIMEOUT_MS_DEFAULT,
  keepsSharedCopy,
  metarSharedFreshMs,
  metarSharedReadTimeoutMs,
  metarRecordKey,
  usableSharedCopy,
  sharedCopyIsFresh,
  sharedCopyCanBackfill,
  planMetarAsks,
} from '../src/lib/metar-shared.js';
import { HUB_STATIONS, collectMetarStations } from '../src/lib/weather-cards.js';

const NOW = Date.UTC(2026, 11, 12, 18, 0, 0);
const MIN = 60 * 1000;
const SIX_HOURS = 6 * 60 * MIN;
const rec = (id, extra = {}) => ({ icaoId: id, stationId: id, id, rawOb: `METAR ${id} 121751Z`, ...extra });
const copy = (id, ageMs, extra) => ({ rec: rec(id, extra), savedAt: NOW - ageMs });

describe('which airports keep a shared copy: the nine hubs only', () => {
  // The refresh-metar job's hub string as it was before the list moved here; its warm request must
  // stay byte-identical (the page's first /api/metar request is the same string).
  const JOB_HUB_STRING = 'KEWR,KIAH,KORD,KDEN,KSFO,KLAX,KIAD,RJAA,PGUM';

  it('the list is the job\'s nine hubs, in the order the job asks for them', () => {
    expect(METAR_SHARED_COPY_STATIONS.join(',')).toBe(JOB_HUB_STRING);
  });

  it('the list is the page\'s hub order (HUB_STATIONS, and the hub part of collectMetarStations)', () => {
    expect([...METAR_SHARED_COPY_STATIONS]).toEqual(Object.values(HUB_STATIONS));
    expect(collectMetarStations({ getStation: () => '' }).stations).toEqual([...METAR_SHARED_COPY_STATIONS]);
  });

  it('keepsSharedCopy is true for each hub and false for any other airport or value', () => {
    for (const id of METAR_SHARED_COPY_STATIONS) expect(keepsSharedCopy(id), id).toBe(true);
    for (const id of ['KBOS', 'KD51', 'KXYZ', 'kord', ' KORD', 'KORD ', 'ORD', '', null, undefined, 42]) {
      expect(keepsSharedCopy(id), String(id)).toBe(false);
    }
  });

  it('the list cannot be changed at run time', () => {
    expect(Object.isFrozen(METAR_SHARED_COPY_STATIONS)).toBe(true);
  });

  it('the list lives in its own module: neither it nor the weather functions import weather-cards.js', () => {
    const root = resolve(__dirname, '..');
    for (const file of ['src/lib/metar-shared.js', 'api/_metar-shared.ts', 'api/metar.ts', 'api/cron/refresh-metar.ts']) {
      expect(readFileSync(resolve(root, file), 'utf8'), file).not.toMatch(/(?:from|import)\s*\(?\s*['"][^'"]*weather-cards/);
    }
  });
});

describe('shared weather copy settings', () => {
  it('defaults: fresh for 6 minutes, one 300 ms limit on the whole read', () => {
    expect(METAR_SHARED_FRESH_MS_DEFAULT).toBe(6 * MIN);
    expect(METAR_SHARED_READ_TIMEOUT_MS_DEFAULT).toBe(300);
    expect(metarSharedFreshMs({})).toBe(6 * MIN);
    expect(metarSharedReadTimeoutMs({})).toBe(300);
    expect(metarSharedFreshMs(undefined)).toBe(6 * MIN);
    expect(metarSharedReadTimeoutMs(undefined)).toBe(300);
  });

  it('the operator can override both', () => {
    expect(metarSharedFreshMs({ METAR_SHARED_FRESH_MS: '120000' })).toBe(120000);
    expect(metarSharedReadTimeoutMs({ METAR_SHARED_READ_TIMEOUT_MS: '150' })).toBe(150);
  });

  it('the freshness window is capped at 30 minutes', () => {
    expect(metarSharedFreshMs({ METAR_SHARED_FRESH_MS: String(7 * 60 * MIN) })).toBe(30 * MIN);
    expect(metarSharedFreshMs({ METAR_SHARED_FRESH_MS: String(30 * MIN) })).toBe(30 * MIN);
    expect(metarSharedFreshMs({ METAR_SHARED_FRESH_MS: String(30 * MIN - 1) })).toBe(30 * MIN - 1);
  });

  it('a freshness window of 0 means no airport is ever answered from the copy', () => {
    expect(metarSharedFreshMs({ METAR_SHARED_FRESH_MS: '0' })).toBe(0);
    expect(sharedCopyIsFresh(copy('KORD', 1), NOW, 0)).toBe(false);
  });

  it('an unusable value falls back to the default', () => {
    for (const raw of ['', '  ', 'abc', '-1', 'Infinity', 'NaN']) {
      expect(metarSharedFreshMs({ METAR_SHARED_FRESH_MS: raw }), raw).toBe(6 * MIN);
      expect(metarSharedReadTimeoutMs({ METAR_SHARED_READ_TIMEOUT_MS: raw }), raw).toBe(300);
    }
    expect(metarSharedReadTimeoutMs({ METAR_SHARED_READ_TIMEOUT_MS: '0' })).toBe(300);
  });
});

describe('metarRecordKey', () => {
  it('is the upper-cased id the endpoint files a record under', () => {
    expect(metarRecordKey({ icaoId: 'kord' })).toBe('KORD');
    expect(metarRecordKey({ stationId: 'KDEN' })).toBe('KDEN');
    expect(metarRecordKey({ id: 'pgum' })).toBe('PGUM');
    expect(metarRecordKey(null)).toBe('');
  });
});

describe('usableSharedCopy (the cache can hold values this code did not write)', () => {
  it('accepts { rec, savedAt } whose record is the airport asked for', () => {
    const value = copy('KORD', MIN);
    expect(usableSharedCopy(value, 'KORD')).toEqual(value);
  });

  it('ignores a record whose id is not the key asked for', () => {
    expect(usableSharedCopy(copy('KDEN', MIN), 'KORD')).toBeNull();
    expect(usableSharedCopy({ rec: { rawOb: 'METAR' }, savedAt: NOW }, 'KORD')).toBeNull();
  });

  it('ignores malformed values', () => {
    const bad = [
      null, undefined, 'KORD', 42, [], [copy('KORD', MIN)],
      {}, { rec: rec('KORD') }, { savedAt: NOW },
      { rec: 'METAR KORD', savedAt: NOW }, { rec: [rec('KORD')], savedAt: NOW },
      { rec: rec('KORD'), savedAt: String(NOW) }, { rec: rec('KORD'), savedAt: NaN },
      { rec: rec('KORD'), savedAt: Infinity }, { rec: rec('KORD'), savedAt: 0 }, { rec: rec('KORD'), savedAt: -5 },
    ];
    for (const value of bad) expect(usableSharedCopy(value, 'KORD'), JSON.stringify(value)).toBeNull();
  });

  it('ignores a stored record that already carries the stale marker (this code never saves one)', () => {
    expect(usableSharedCopy(copy('KORD', MIN, { stale: true }), 'KORD')).toBeNull();
    expect(usableSharedCopy(copy('KORD', MIN, { cachedAt: NOW }), 'KORD')).toBeNull();
  });
});

describe('how old a copy may be', () => {
  it('fresh: saved at most the freshness window ago', () => {
    expect(sharedCopyIsFresh(copy('KORD', 0), NOW, 6 * MIN)).toBe(true);
    expect(sharedCopyIsFresh(copy('KORD', 6 * MIN), NOW, 6 * MIN)).toBe(true);
    expect(sharedCopyIsFresh(copy('KORD', 6 * MIN + 1), NOW, 6 * MIN)).toBe(false);
  });

  it('a fallback: saved at most 6 hours ago', () => {
    expect(sharedCopyCanBackfill(copy('KORD', 7 * MIN), NOW, SIX_HOURS)).toBe(true);
    expect(sharedCopyCanBackfill(copy('KORD', SIX_HOURS), NOW, SIX_HOURS)).toBe(true);
    expect(sharedCopyCanBackfill(copy('KORD', SIX_HOURS + 1), NOW, SIX_HOURS)).toBe(false);
  });

  it('a copy dated after now (another server\'s clock) is trusted for neither', () => {
    const future = copy('KORD', -1);
    expect(sharedCopyIsFresh(future, NOW, 6 * MIN)).toBe(false);
    expect(sharedCopyCanBackfill(future, NOW, SIX_HOURS)).toBe(false);
  });

  it('no copy is neither fresh nor a fallback', () => {
    expect(sharedCopyIsFresh(null, NOW, 6 * MIN)).toBe(false);
    expect(sharedCopyCanBackfill(undefined, NOW, SIX_HOURS)).toBe(false);
  });
});

describe('planMetarAsks: which airports still need asking', () => {
  it('answers the airports with a fresh copy and asks for the rest, in request order', () => {
    const copies = new Map([
      ['KDEN', copy('KDEN', MIN)],
      ['KEWR', copy('KEWR', 10 * MIN)],
    ]);
    const plan = planMetarAsks(['KORD', 'KDEN', 'KEWR', 'KIAH'], copies, NOW, 6 * MIN);
    expect([...plan.fresh.keys()]).toEqual(['KDEN']);
    expect(plan.fresh.get('KDEN')).toEqual(copies.get('KDEN').rec);
    expect(plan.ask).toEqual(['KORD', 'KEWR', 'KIAH']);
  });

  it('with no copies at all (the read failed), asks for every airport', () => {
    const plan = planMetarAsks(['KORD', 'KDEN'], null, NOW, 6 * MIN);
    expect(plan.fresh.size).toBe(0);
    expect(plan.ask).toEqual(['KORD', 'KDEN']);
  });

  it('every airport fresh: asks for none', () => {
    const copies = new Map([['KORD', copy('KORD', 0)], ['KDEN', copy('KDEN', 5 * MIN)]]);
    const plan = planMetarAsks(['KORD', 'KDEN'], copies, NOW, 6 * MIN);
    expect(plan.ask).toEqual([]);
    expect([...plan.fresh.keys()]).toEqual(['KORD', 'KDEN']);
  });
});
