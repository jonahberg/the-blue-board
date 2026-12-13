import { describe, it, expect } from 'vitest';
import { chunkMetarStationIds, parseMetarStationIds, METAR_MAX_STATIONS_PER_REQUEST } from '../src/lib/metar.js';
import { collectMetarStations } from '../src/lib/weather-cards.js';
import { getMetarStationForIata, IATA_TO_ICAO_OVERRIDES, US_AIRPORTS } from '../src/lib/airport-metadata.js';

const HUBS = 'KEWR,KIAH,KORD,KDEN,KSFO,KLAX,KIAD,RJAA,PGUM';

describe('parseMetarStationIds (input checks for /api/metar)', () => {
  it('accepts the nine-hub list the crons, the brief and the flight page send, unchanged', () => {
    expect(parseMetarStationIds(HUBS)).toEqual(HUBS.split(','));
  });

  it('upper-cases, removes duplicates and ignores empty tokens, keeping request order', () => {
    expect(parseMetarStationIds('kord,KDEN,KORD,,kden,')).toEqual(['KORD', 'KDEN']);
  });

  it('refuses any id that is not exactly four letters or digits', () => {
    for (const ids of ['A', 'KOR', 'KORDX', 'K-RD', 'KORD,A', 'KORD,KDEN,KO', 'KORD KDEN', 'DROP TABLE']) {
      expect(parseMetarStationIds(ids), ids).toBeNull();
    }
  });

  it('refuses ids shorter than four characters', () => {
    expect(parseMetarStationIds('A,B,C')).toBeNull();
  });

  it(`caps a request at ${METAR_MAX_STATIONS_PER_REQUEST} distinct stations`, () => {
    const ids = (n) => Array.from({ length: n }, (_, i) => `K${String(i).padStart(3, '0')}`);
    expect(METAR_MAX_STATIONS_PER_REQUEST).toBe(40);
    expect(parseMetarStationIds(ids(40).join(','))).toHaveLength(40);
    expect(parseMetarStationIds(ids(41).join(','))).toBeNull();
  });

  it('refuses a value that is not a string', () => {
    for (const raw of [undefined, null, 42, ['KORD'], {}]) expect(parseMetarStationIds(raw)).toBeNull();
  });

  it("accepts every request the Weather tab can build: all producible stations, chunked as the dashboard chunks them", () => {
    // Every IATA code the dashboard can turn into a station (watch-list routes and board rows go
    // through getMetarStationForIata), on one board, so the chunker emits its largest requests.
    const iatas = [...US_AIRPORTS, ...Object.keys(IATA_TO_ICAO_OVERRIDES)];
    const rows = iatas.map((iata) => ({ airport: { origin: { code: { iata } }, destination: { code: { iata: 'ORD' } } } }));
    const { stations } = collectMetarStations({ routes: [], rows, getStation: getMetarStationForIata });
    const chunks = chunkMetarStationIds(stations);
    expect(chunks.length).toBeGreaterThan(1);
    const sizes = chunks.map((chunk) => chunk.split(',').length);
    // The dashboard's own largest request: 180 characters of four-character ids = 36 stations.
    expect(Math.max(...sizes)).toBe(36);
    for (const chunk of chunks) expect(parseMetarStationIds(chunk), chunk).toEqual(chunk.split(','));
  });
});
