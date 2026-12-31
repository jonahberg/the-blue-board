import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { directory } from '../src/lib/flight-directory.js';
import { activeNumbers, flightRecord } from '../src/lib/flight-record.js';
import { renderFlightShell } from '../src/lib/flight-page-seo.js';

const today = '2026-12-25';
const shell = readFileSync('dist/flight.html','utf8');
const rows = [22,23,24].map(d => ({ service_date:'2026-12-'+d, flight_no:'UA310',
  origin:'DEN', dest:'BUF', outcome:'operated', dep_basis:'gate', sched_dep:600, dep_at:640 }));
describe('searchable archive', () => {
  it('links the entire original sample and renders a dated flight before JS', () => {
    expect(directory.length).toBeGreaterThan(0);
    expect(new Set(directory.map(r=>r.ident)).size).toBe(directory.length);
    for (const {ident,origin,dest} of directory) {
      expect(shell.includes('href="/flight/'+ident+'">'+ident+' · '+origin+' → '+dest+'</a>'), ident).toBe(true);
    }
    const {html} = renderFlightShell(shell,'UA310',null,rows,today);
    expect(html).toContain('<title>United UA310 Flight Status — Denver to Buffalo</title>');
    expect(html).toContain('On time 0 of 3 days');
    expect(html).toMatch(/data-fp-verdict[^>]*>On UA310 from DEN to BUF, 0 of 3 recorded departures/);
    expect(html).toContain('Median delay when late ≈ 40 min');
    expect(html).toContain('/fleet/737-800');
    expect(html).toContain('Dec 11–24, 2026 sample');
    expect(html).toContain('2026-12-24 · 40 min after schedule');
    expect(html).toContain('Compare DEN to BUF');
    expect(html).toContain('https://schema.org/BreadcrumbList');
    expect(html).toContain('href="/hubs/den"');
    expect(html).not.toContain('href="/hubs/buf"');
    const example = renderFlightShell(shell,'UA310',null,rows.map(r => ({...r, dest:'LAX'})),today).html;
    expect(example).toContain('href="/routes/den-lax"');
    expect(example).toContain('href="/connections?hub=LAX"');
    expect(example).toContain('href="/flight/UA310" aria-current="page"');
    expect(html).not.toContain('id="flight-directory"');
    expect(renderFlightShell(shell,'UA310',{from:'DEN',to:'BUF',date:today},rows,today).html)
      .not.toContain('data-fp-archive');
  });
  it('keeps the directory payload off individual flight pages', () => {
    // Initial gzip sizes were 14.5 KB for the directory and 7.4 KB for a flight.
    const {html} = renderFlightShell(shell,'UA310',null,rows,today);
    expect(gzipSync(shell).length).toBeLessThan(20 * 1024);
    expect(gzipSync(html).length).toBeLessThan(10 * 1024);
  });

  it('rejects changed routes, stale service, duplicate days and estimates', () => {
    expect(activeNumbers(rows,today)).toEqual(['UA310']);
    for (const set of [[...rows,{...rows[2],dest:'ORD',service_date:today}],
      rows.map(r=>({...r,dep_basis:'estimated'})),[rows[2],rows[2],rows[2]],[]]) {
      expect(flightRecord('UA310',set,today)).toBeNull();
      expect(activeNumbers(set,today)).toEqual([]);
    }
    expect(activeNumbers(rows,'2027-01-01')).toEqual([]);
  });
});
