// Every airport a leg can start or end at needs a time zone: without one a board row has no day
// (src/lib/flight-leg.js), so it gets no leg and its link falls back to the plain flight page.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { AIRPORT_TZ, airportTz } from '../src/lib/time-format.js';

const isZone = (tz) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

describe('airport time zones', () => {
  it('the Guam network, the Japanese cities it serves and four Midwest airports have their zones', () => {
    expect(Object.fromEntries(['SPN', 'ROR', 'FUK', 'NGO', 'CTS', 'TKK', 'PNI', 'KSA', 'KWA', 'MAJ', 'EVV', 'LAN', 'AZO', 'BMI'].map((c) => [c, airportTz(c)]))).toEqual({
      SPN: 'Pacific/Saipan', ROR: 'Pacific/Palau', FUK: 'Asia/Tokyo', NGO: 'Asia/Tokyo', CTS: 'Asia/Tokyo',
      TKK: 'Pacific/Chuuk', PNI: 'Pacific/Pohnpei', KSA: 'Pacific/Kosrae', KWA: 'Pacific/Kwajalein', MAJ: 'Pacific/Majuro',
      EVV: 'America/Chicago', LAN: 'America/Detroit', AZO: 'America/Detroit', BMI: 'America/Chicago',
    });
  });

  it('Brisbane, Nadi, Bengaluru, Amman, Guayaquil, Manchester and Yap have their zones', () => {
    // Checked with Intl in June and December 2026: BNE +10 both (no daylight time), NAN +12, BLR +5:30,
    // AMM +3 (all year since 2022), GYE -5, MAN +0/+1, YAP +10 (Yap keeps Chuuk's clock).
    expect(Object.fromEntries(['BNE', 'NAN', 'BLR', 'AMM', 'GYE', 'MAN', 'YAP'].map((c) => [c, airportTz(c)]))).toEqual({
      BNE: 'Australia/Brisbane', NAN: 'Pacific/Fiji', BLR: 'Asia/Kolkata', AMM: 'Asia/Amman',
      GYE: 'America/Guayaquil', MAN: 'Europe/London', YAP: 'Pacific/Chuuk',
    });
  });

  it('every zone in the table is a real IANA zone', () => {
    for (const [code, tz] of Object.entries(AIRPORT_TZ)) expect(isZone(tz), `${code} ${tz}`).toBe(true);
  });

  it('every origin and destination in the recorded board fixtures has a zone', () => {
    const files = [];
    const walk = (d) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (f.endsWith('.json')) files.push(p);
      }
    };
    walk(join(__dirname, 'fixtures'));
    const missing = new Set();
    let seen = 0;
    const visit = (o) => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) return o.forEach(visit);
      for (const end of ['origin', 'destination']) {
        const code = o.airport?.[end]?.code?.iata;
        if (typeof code === 'string' && /^[A-Z]{3}$/.test(code)) {
          seen++;
          if (!airportTz(code)) missing.add(code);
        }
      }
      Object.values(o).forEach(visit);
    };
    for (const f of files) visit(JSON.parse(readFileSync(f, 'utf8')));
    expect(seen).toBeGreaterThan(20);
    expect([...missing]).toEqual([]);
  });
});
