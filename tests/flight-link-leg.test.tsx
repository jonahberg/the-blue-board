// @vitest-environment jsdom
// A Schedule row's flight number links to ITS leg of the number (src/lib/flight-leg.js), and a row
// whose flight has no page of its own links nowhere.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { FlightLink } from '../src/app/features/FlightLink';
import { rowFlightSelection } from '../src/app/views/schedule/useBoardModel';

afterEach(cleanup);

describe('FlightLink with a leg', () => {
  it('names the leg in the address; without one it is the plain flight page', () => {
    render(<FlightLink ident="UA564" leg={{ from: 'ORD', to: 'IAH', date: '2026-12-10' }} />);
    expect(screen.getByRole('link', { name: 'UA564' }).getAttribute('href')).toBe('/flight/UA564?from=ORD&to=IAH&date=2026-12-10');
    cleanup();
    render(<FlightLink ident="UA564" leg={null} />);
    expect(screen.getByRole('link', { name: 'UA564' }).getAttribute('href')).toBe('/flight/UA564');
  });

  it("a row whose number carries the provider's letter (UA526H) prints UA526 and links nowhere", () => {
    render(<FlightLink ident="UA526H" leg={{ from: 'ORD', to: 'DEN', date: '2026-12-10' }}>UA526</FlightLink>);
    expect(screen.getByText('UA526').closest('a')).toBeNull();
  });
});

describe('a Schedule row hands its leg to the flight panel', () => {
  it('the phone tap selects the row\'s own leg', () => {
    const leg = { from: 'ORD', to: 'IAH', date: '2026-12-10', dep: 1796903100 };
    const row = { ident: 'UA564', leg, reg: '', acCode: 'A320', acShort: 'A320', fleet: null, regPending: true };
    expect(rowFlightSelection(row)).toEqual({ kind: 'ident', ident: 'UA564', leg, aircraft: { tail: '', pending: true, type: 'A320' } });
    expect(rowFlightSelection({ ...row, ident: '—', leg: null })).toBeNull();
  });
});
