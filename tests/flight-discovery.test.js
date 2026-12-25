import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { directory } from '../src/lib/flight-directory.js';
import { activeNumbers, flightRecord } from '../src/lib/flight-record.js';
import { renderFlightShell } from '../src/lib/flight-page-seo.js';
import { needsGateRepair, withNewestBoard } from '../src/lib/connection-refresh.js';
import { computeConnectionRisk } from '../src/lib/connection-pairing.js';

const today = '2026-12-25';
const shell = readFileSync('dist/flight.html','utf8');
const rows = [22,23,24].map(d => ({ service_date:'2026-12-'+d, flight_no:'UA310',
  origin:'DEN', dest:'BUF', outcome:'operated', dep_basis:'gate', sched_dep:600, dep_at:640 }));
describe('searchable archive', () => {
  it('links the entire original sample and renders a dated flight before JS', () => {
    expect(new Set(directory.map(r=>r.ident)).size).toBe(450);
    const linked = new Set([...shell.matchAll(/href="\/flight\/(UA\d+)"/g)].map(m=>m[1]));
    expect(directory.every(r=>linked.has(r.ident))).toBe(true);
    const {html} = renderFlightShell(shell,'UA310',null,rows,today);
    expect(html).toContain('<title>United UA310 Flight Status — Denver to Buffalo</title>');
    expect(html).toContain('On time 0 of 3 days');
    expect(html).toContain('2026-12-24 · 40 min after schedule');
    expect(html).toContain('Compare DEN to BUF');
    expect(html).not.toContain('id="flight-directory"');
    expect(renderFlightShell(shell,'UA310',{from:'DEN',to:'BUF',date:today},rows,today).html)
      .not.toContain('data-fp-archive');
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

describe('partial connection readings', () => {
  const now = Date.parse(today+'T14:00Z');
  const inbound = {success:true,flight:'UA1',origin:{iata:'ORD'},destination:{iata:'DEN'},
    departure:{gate:{scheduled:today+'T12:00Z'}},boardsReadAt:[now]};
  const complete = {...inbound,boardsReadAt:[now,now-1000],arrival:{gate:{actual:today+'T14:00Z'}}};
  const score = td => computeConnectionRisk({hub:'DEN',inbound:{td},outbound:{td:{
    departure:{gate:{scheduled:today+'T15:00Z'}}}}},now);
  it('fills a missing gate from the same departure and keeps stale or disrupted results separate',()=>{
    expect(score(inbound).missing).toBe('arrival');
    expect(score(withNewestBoard(inbound,complete)).connectionMin).toBe(60);
    expect(score({...complete,boardUpdatedAt:now-7200000}).risk).toBe('STALE');
    expect(needsGateRepair({...inbound,cancelled:true},'arrival')).toBe(false);
    expect(needsGateRepair({...inbound,departure:{}},'arrival')).toBe(false);
    expect(withNewestBoard(inbound,{...complete,flight:'UA2'})).toBe(inbound);
    expect(withNewestBoard(inbound,{...complete,boardsReadAt:[now-1]})).toBe(inbound);
  });
});
