import { describe, expect, it } from 'vitest';
import { bulletinStamp, bulletinTime, hubGroundPrograms } from '../src/lib/nas-bulletin.js';
import { currentFaaPicture } from '../src/lib/faa-freshness.js';

const AS_OF = Date.parse('2026-12-30T06:18:00Z');
const PACIFIC = 'America/Los_Angeles';

describe('hubGroundPrograms', () => {
  it('uses only the requested hubs, showing each program once even if mirrored in delays', () => {
    const gdp = { type: 'ground_delay', avgDelay: 325, reason: 'WX:Wind', endTime: '2026-12-30T07:59:00Z' };
    const gs = { type: 'ground_stop', reason: 'Low visibility' };
    const index = {
      SFO: { programs: [gdp, gs], delays: [gdp, gs], avgDelay: 400, groundDelay: true, groundStop: true },
      BOS: { programs: [gs] },
    };
    expect(hubGroundPrograms(index, ['SFO', 'SFO'])).toEqual([
      { hub: 'SFO', kind: 'GS', label: 'Ground stop', reason: 'Low visibility', avgDelay: null, delayLabel: '', endTime: '' },
      { hub: 'SFO', kind: 'GDP', label: 'Ground delay program', reason: 'WX:Wind', avgDelay: 325,
        delayLabel: '5h 25m avg delay', endTime: '2026-12-30T07:59:00Z' },
    ]);
  });

  it('retains a reported zero, legacy record and flag-only program without borrowing another delay', () => {
    const index = {
      EWR: { groundStop: true, delays: [{ type: 'arrival_delay', avgDelay: 21, reason: 'WX' }] },
      ORD: { delays: [{ type: 'Ground Delay', avgDelay: 0, endTime: '1500' }] },
      IAD: { programs: [{ type: 'ground_delay', avgDelay: '60' }] },
    };
    expect(hubGroundPrograms(index, ['ORD', 'IAD', 'EWR'])).toMatchObject([
      { hub: 'ORD', avgDelay: 0, delayLabel: '0m avg delay', endTime: '1500' },
      { hub: 'IAD', avgDelay: 60, delayLabel: '1h avg delay' },
      { hub: 'EWR', avgDelay: null, delayLabel: '', reason: '', endTime: '' },
    ]);
  });

  it('keeps missing or malformed data out of the bulletin', () => {
    expect(hubGroundPrograms(null, ['EWR'])).toEqual([]);
    expect(hubGroundPrograms({ EWR: { delays: [null], groundStop: 'false' } }, ['EWR'])).toEqual([]);
    for (const avgDelay of [null, '', ' ', -1, true, NaN, Infinity]) {
      const index = { EWR: { programs: [{ type: 'ground_delay', avgDelay }] } };
      expect(hubGroundPrograms(index, ['EWR'])[0]).toMatchObject({ avgDelay: null, delayLabel: '' });
    }
  });

  it('does not reintroduce expired or stale programs filtered by the weather provider', () => {
    const airports = [
      { airportCode: 'SFO', groundStop: true, programs: [{ type: 'ground_stop', endTime: '2026-12-30T06:19:00Z' }] },
      { airportCode: 'ORD', groundDelay: true },
    ];
    const at = (minutes) => currentFaaPicture(airports, AS_OF, AS_OF + minutes * 60000).index;
    expect(hubGroundPrograms(at(20), ['SFO', 'ORD']).map((r) => r.hub)).toEqual(['ORD']);
    expect(hubGroundPrograms(at(30), ['SFO', 'ORD'])).toEqual([]);
  });
});

describe('bulletin times', () => {
  it('stamps only a known timestamp in UTC', () => {
    expect(bulletinStamp(AS_OF)).toBe('30 DEC 0618Z');
    expect(bulletinStamp(0)).toBe('01 JAN 0000Z');
    for (const ms of [null, undefined, NaN, Infinity, 1e20]) expect(bulletinStamp(ms)).toBe('');
  });

  it('shows the true local day when a zoned end time crosses midnight, in either direction', () => {
    expect(bulletinTime('2026-12-30T07:59:00Z', PACIFIC)).toEqual({
      prefix: '', zulu: '0759Z', local: 'Tue 11:59 PM PST', shortLocal: '11:59 PM',
    });
    expect(bulletinTime('2026-12-30T22:30:00-08:00', PACIFIC)).toMatchObject({
      zulu: '0630Z', local: 'Wed 10:30 PM PST',
    });
    expect(bulletinTime('2026-12-30T23:00:00Z', 'Pacific/Guam')).toMatchObject({
      zulu: '2300Z', local: expect.stringMatching(/^Thu 9:00 AM /),
    });
  });

  it('converts plan clocks across midnight without assigning a weekday', () => {
    expect(bulletinTime('AFTER 0200Z', PACIFIC, AS_OF)).toEqual({
      prefix: 'After', zulu: '0200Z', local: '6:00 PM PST', shortLocal: '6:00 PM',
    });
    expect(bulletinTime('until 0000', PACIFIC, AS_OF)).toMatchObject({
      prefix: 'Until', zulu: '0000Z', local: '4:00 PM PST',
    });
    expect(bulletinTime('15:00Z', PACIFIC, Date.parse('2026-07-01T09:00Z'))).toMatchObject({
      prefix: '', zulu: '1500Z', local: '8:00 AM PDT',
    });
  });

  it('keeps Zulu alone when the local zone, season or DST offset is uncertain', () => {
    const utcOnly = { prefix: 'After', zulu: '1500Z', local: '', shortLocal: '' };
    expect(bulletinTime('After 1500Z', 'Invalid/Zone', AS_OF)).toEqual(utcOnly);
    expect(bulletinTime('After 1500Z', undefined, AS_OF)).toEqual(utcOnly);
    expect(bulletinTime('After 1500Z', PACIFIC)).toEqual(utcOnly);
    expect(bulletinTime('After 1500Z', PACIFIC, Date.parse('2026-03-08T06:00Z'))).toEqual(utcOnly);
  });

  it('leaves ranges, unzoned end times and malformed values as raw text for the caller', () => {
    for (const value of ['1500', '2000Z-0200Z', 'AFTER 2460Z', '2026-12-30T07:59', '2026-02-30T07:59Z', 'TBD', '', null, {}]) {
      expect(bulletinTime(value, PACIFIC, AS_OF)).toBeNull();
    }
  });
});
