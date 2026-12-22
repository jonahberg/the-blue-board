import { describe, expect, it } from 'vitest';

import { checkerHref, checkerSeed, connectionLeg } from '../src/lib/connection-seed';
import { flightActions } from '../src/lib/flight-actions';
import type { Flight, FlightTimes } from '../src/app/data/types';

const dep = Date.parse('2026-12-21T02:55:00Z') / 1000;
const leg = { from: 'ORD', to: 'SFO', dep };
const url = (href: string) => new URL(href, 'https://theblueboard.co');

describe('checking a connection from one selected flight', () => {
  it('prefills just that leg without sending its details on the dashboard request', () => {
    const address = url(checkerHref('UA231', leg));
    expect(address.search).toBe('?tab=myflight&section=connection');
    expect(checkerSeed(address, dep)).toEqual({ inbound: 'UA231', outbound: '', leg });
    expect(checkerSeed(url(checkerHref('UA231')), dep)?.inbound).toBe('UA231');
    expect(checkerSeed(url(checkerHref('UA231', connectionLeg('ORD', 'SFO'))), dep)?.leg).toEqual({ from: 'ORD', to: 'SFO' });
    expect(checkerSeed(address, dep + 4 * 86400)).toBeNull();
    expect(checkerSeed(url(checkerHref('UA231X', leg)), dep)).toBeNull();
    expect(checkerSeed(url('/?tab=myflight&section=connection#connect-UA231-ORD-ORD'), dep)).toBeNull();
  });

  it('keeps a different live sector separate from the scheduled one', () => {
    const live = { origin: 'ORD', dest: 'SFO', onGround: false } as Flight;
    const other = {
      success: true, origin: { iata: 'SFO' }, destination: { iata: 'LAX' },
      cancelled: true, departure: { gate: { scheduled: new Date(dep * 1000).toISOString() } },
    } as FlightTimes;
    expect(flightActions('UA231', live, other, [], dep)).toMatchObject({
      leg: { from: 'ORD', to: 'SFO' }, compare: { href: '/routes?from=ORD&to=SFO' }, alternatives: false,
    });
    expect(flightActions('UA231', live, other, [], dep).leg?.dep).toBeUndefined();
    expect(flightActions('UA231', { ...live, dest: '' }, other, [], dep)).toMatchObject({ leg: undefined, compare: null });
  });

  it('offers alternatives on a delay and the same tail approaching the origin, never after departure', () => {
    const times = {
      success: true, origin: { iata: 'ORD' }, destination: { iata: 'SFO' }, registration: 'N-12345',
      departure: { gate: { scheduled: new Date(dep * 1000).toISOString(), estimated: new Date((dep + 900) * 1000).toISOString() } },
    } as FlightTimes;
    const inbound = { reg: 'N12345', flightIATA: 'UA777', dest: 'ORD', onGround: false } as Flight;
    expect(flightActions('UA231', null, times, [inbound], dep - 60)).toMatchObject({ inbound, leg, alternatives: true });
    times.departure.gate.actual = new Date(dep * 1000).toISOString();
    expect(flightActions('UA231', null, times, [inbound], dep + 60)).toMatchObject({ inbound: null, alternatives: false });
  });
});
