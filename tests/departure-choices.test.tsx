// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DepartureChoices } from '../src/app/features/DepartureChoices';
import { departureChoices } from '../src/lib/departure-choices';

const now = Date.parse('2026-12-31T06:00Z'); // Dec 30 at SFO, Dec 31 at EWR.
const west = { from:'SFO', to:'EWR', date:'2026-12-30', dep: now/1000 + 3600 };
const east = { from:'EWR', to:'SFO', date:'2027-01-01', dep: now/1000 + 86400 };
const data = { ident:'UA71', status:'ok', legs:[east,west,west] };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('uses departure-local dates, keeps distinct legs and rejects stale or mismatched records', () => {
  const choices = departureChoices('UA71',data,now);
  expect(choices.map(c => c.href)).toEqual(['/flight/UA71?from=SFO&to=EWR&date=2026-12-30',
    '/flight/UA71?from=EWR&to=SFO&date=2027-01-01']);
  expect(choices[0].label).toContain('Today · Wed, Dec 30 · 11:00 PM');
  expect(choices[1].label).toContain('Tomorrow · Fri, Jan 1');
  expect(departureChoices('UA7',data,now)).toEqual([]);
  expect(departureChoices('UA71',data,now+4*86400000)).toEqual([]);
  expect(departureChoices('UA71',{...data, legs:[null, {...west,date:'2026-12-31'}, {...west,from:'ZZZ'}]},now)).toEqual([]);
});

it('only reads the archive on demand and supports retry without metered lookups', async () => {
  vi.spyOn(Date,'now').mockReturnValue(now);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({}, {status:503})).mockResolvedValueOnce(Response.json(data));
  vi.stubGlobal('fetch', fetch);
  render(<DepartureChoices ident="UA71" />);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(await screen.findByText(/Try again/));
  const results = await screen.findAllByRole('link');
  expect(results[0].getAttribute('href')).toBe('/flight/UA71?from=SFO&to=EWR&date=2026-12-30');
  expect(fetch.mock.calls.map(c=>c[0])).toEqual(['/api/flight?ident=UA71','/api/flight?ident=UA71']);
});
