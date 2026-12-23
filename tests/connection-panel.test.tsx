// @vitest-environment jsdom
/**
 * "Check a connection" (My Flights).
 *
 * F1: with the payloads /api/flight-times now returns (board gate times + FR24 live overlay), the
 * audit's own pair UA2106 → UA2278 at SFO gets a real verdict instead of "NO DATA".
 * F63: the inputs are 16px on phones (iOS zooms into anything smaller on focus) and their
 * placeholders fit a ~126px input.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The result card's hub names are dashboard links; where a click lands is tested elsewhere.
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));

const payloads = vi.hoisted(() => ({ byFlight: {} as Record<string, unknown> }));
vi.mock('../src/app/data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/data/api')>()),
  fetchFlightTimes: async (flight: string, _signal?: AbortSignal, from?: string) =>
    payloads.byFlight[from ? `${flight}@${from}` : flight],
}));

import { ManualConnectionCheck } from '../src/app/views/myflight/ConnectionPanel';

const triple = (scheduled = '', estimated = '', actual = '') => ({ scheduled, estimated, actual });
function payload(o: {
  flight: string; from: string; to: string; fromTerminal: string; toTerminal: string;
  depSched: string; depEst: string; arrSched: string; arrEst: string; source: string; status: string;
}) {
  return {
    success: true,
    flight: o.flight,
    origin: { iata: o.from, name: '', terminal: o.fromTerminal, gate: '', tz: '' },
    destination: { iata: o.to, name: '', terminal: o.toTerminal, gate: '', tz: '' },
    departure: { gate: triple(o.depSched, o.depEst), takeoff: triple() },
    arrival: { landing: triple(), gate: triple(o.arrSched, o.arrEst) },
    aircraft: 'Airbus A321 NEO', registration: 'N14512', status: o.status,
    cancelled: false, diverted: false, source: o.source, cached: false,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ManualConnectionCheck', () => {
  it('counts one start and distinguishes rejected attempts without submitting or sharing flight numbers', () => {
    const va = vi.fn();
    vi.stubGlobal('va', va);
    render(<ManualConnectionCheck initial={{ inbound: 'UA1215', outbound: '' }} />);
    expect(va).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const outbound = screen.getByLabelText('Outbound flight number');
    fireEvent.change(outbound, { target: { value: 'x' } });
    fireEvent.change(outbound, { target: { value: 'xxx' } });
    fireEvent.keyDown(outbound, { key: 'Enter' });
    expect(va.mock.calls).toEqual([
      ['event', { name: 'feature_used', data: { feature: 'connection', action: 'start', surface: 'my_flights' } }],
      ['event', { name: 'feature_signal', data: { feature: 'connection', action: 'validation_missing', surface: 'my_flights' } }],
      ['event', { name: 'feature_signal', data: { feature: 'connection', action: 'validation_invalid', surface: 'my_flights' } }],
    ]);
  });

  it('accepts the selected pair from search and explains incomplete edits', () => {
    render(<ManualConnectionCheck initial={{ inbound: 'UA1215', outbound: 'UA786' }} />);
    expect(screen.getByDisplayValue('UA1215')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Compare flights' }).getAttribute('href')).toBe('/routes');
    fireEvent.change(screen.getByDisplayValue('UA786'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText(/Enter both United flight numbers/)).toBeTruthy();
  });

  it('answers the audit repro with a verdict, not NO DATA (F1)', async () => {
    // Values from the real board rows in tests/fixtures/schedule-board-rows.json.
    payloads.byFlight = {
      UA2106: payload({
        flight: 'UA2106', from: 'ORD', to: 'SFO', fromTerminal: '1', toTerminal: '3',
        depSched: '2026-09-27T02:40:00.000Z', depEst: '',
        arrSched: '2026-09-27T07:30:00.000Z', arrEst: '2026-09-27T07:29:00.000Z',
        source: 'schedule-cache+fr24', status: 'en-route',
      }),
      UA2278: payload({
        flight: 'UA2278', from: 'SFO', to: 'ORD', fromTerminal: '2', toTerminal: '1',
        depSched: '2026-09-27T05:35:00.000Z', depEst: '2026-09-27T05:35:00.000Z',
        arrSched: '2026-09-27T09:44:00.000Z', arrEst: '2026-09-27T09:28:00.000Z',
        source: 'schedule-cache', status: 'scheduled',
      }),
    };
    render(<ManualConnectionCheck />);
    fireEvent.change(screen.getByLabelText('Inbound flight number'), { target: { value: 'UA2106' } });
    fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: 'UA2278' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));

    expect(await screen.findByText(/Inbound arrives after outbound departs/)).toBeTruthy();
    expect(screen.queryByText(/NO DATA/i)).toBeNull();
  });

  it('uses 16px inputs on phones and compact ones from md up, with placeholders that fit (F63)', () => {
    render(<ManualConnectionCheck />);
    for (const label of ['Inbound flight number', 'Outbound flight number']) {
      const input = screen.getByLabelText(label) as HTMLInputElement;
      const classes = input.className.split(/\s+/);
      expect(classes).toContain('text-base');
      expect(classes).toContain('md:text-[11px]');
      expect(classes).not.toContain('text-[11px]');
      expect(input.placeholder.length).toBeLessThanOrEqual(12);
    }
  });

  it('re-asks for the outbound leg departing the connection hub before saying "doesn\'t connect" (D2)', async () => {
    // Live audit Sep 28 2026: UA1215 (ALB→ORD) + UA786 read "UA786 departs from ICT" — UA786
    // flies ICT→ORD, then ORD→LGA from the O'Hare departures board.
    payloads.byFlight = {
      UA1215: payload({
        flight: 'UA1215', from: 'ALB', to: 'ORD', fromTerminal: '', toTerminal: '1',
        depSched: '2026-09-28T13:55:00.000Z', depEst: '',
        arrSched: '2026-09-28T16:29:00.000Z', arrEst: '2026-09-28T16:25:00.000Z',
        source: 'schedule-cache+fr24', status: 'en-route',
      }),
      UA786: payload({
        flight: 'UA786', from: 'ICT', to: 'ORD', fromTerminal: '', toTerminal: '1',
        depSched: '2026-09-28T14:30:00.000Z', depEst: '',
        arrSched: '2026-09-28T16:20:00.000Z', arrEst: '',
        source: 'schedule-cache', status: 'departed',
      }),
      'UA786@ORD': payload({
        flight: 'UA786', from: 'ORD', to: 'LGA', fromTerminal: '1', toTerminal: 'B',
        depSched: '2026-09-28T17:20:00.000Z', depEst: '',
        arrSched: '2026-09-28T19:25:00.000Z', arrEst: '',
        source: 'schedule-cache', status: 'scheduled',
      }),
    };
    render(<ManualConnectionCheck />);
    fireEvent.change(screen.getByLabelText('Inbound flight number'), { target: { value: 'UA1215' } });
    fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: 'UA786' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));

    // The title's hub is a link to its board, so the words span two elements.
    const hub = await screen.findByRole('link', { name: 'ORD' });
    expect(hub.closest('span')!.textContent).toMatch(/^Connection at ORD/);
    expect(screen.getByText('LGA')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Compare flights ORD → LGA' }).getAttribute('href')).toBe('/routes?from=ORD&to=LGA');
    expect(screen.queryByText(/departs from ICT/)).toBeNull();
  });
});

const leg = (flight: string, from: string, to: string, dep: string, arr: string) => payload({
  flight, from, to, fromTerminal: '', toTerminal: '',
  depSched: '2026-12-20T' + dep + ':00Z', arrSched: '2026-12-20T' + arr + ':00Z',
  depEst: '', arrEst: '', source: 'schedule-cache', status: 'scheduled',
});

it('finds the inbound continuation of a through flight and prints the day on both legs', async () => {
  payloads.byFlight = {
    UA2663: leg('UA2663', 'ORD', 'EGE', '16:55', '17:57'),
    'UA2663@EGE': leg('UA2663', 'EGE', 'DEN', '19:10', '20:27'),
    UA1715: leg('UA1715', 'DEN', 'EWR', '21:30', '23:50'),
  };
  render(<ManualConnectionCheck initial={{ inbound: 'UA2663', outbound: 'UA1715' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Check' }));
  const legLink = await screen.findByRole('link', { name: 'UA2663' });
  expect(legLink.getAttribute('href')).toBe('/flight/UA2663?from=EGE&to=DEN&date=2026-12-20');
  expect(screen.getAllByText('Sun, Dec 20')).toHaveLength(2);
});

it('resolves both preceding legs only when the onward flight follows the inbound at the same airport', async () => {
  payloads.byFlight = {
    UA5116: leg('UA5116', 'DEN', 'RKS', '15:00', '16:15'),
    'UA5116@RKS': leg('UA5116', 'RKS', 'DEN', '17:10', '18:39'),
    UA1587: leg('UA1587', 'IAD', 'DEN', '14:10', '18:10'),
    'UA1587@DEN': leg('UA1587', 'DEN', 'IAH', '20:23', '22:52'),
  };
  render(<ManualConnectionCheck initial={{ inbound: 'UA5116', outbound: 'UA1587' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Check' }));
  expect((await screen.findByRole('link', { name: 'UA5116' })).getAttribute('href')).toContain('from=RKS&to=DEN');
  expect(screen.getByRole('link', { name: 'UA1587' }).getAttribute('href')).toContain('from=DEN&to=IAH');
  payloads.byFlight['UA1587@DEN'] = leg('UA1587', 'DEN', 'IAH', '16:23', '18:52');
  fireEvent.click(screen.getByRole('button', { name: 'Check' }));
  expect(await screen.findByText(/don't connect/)).toBeTruthy();
});

it('swaps the selected leg without losing the typed number and rejects a different service date', async () => {
  const dep = Date.parse('2026-12-20T21:30:00Z') / 1000;
  payloads.byFlight = {
    UA2663: leg('UA2663', 'EGE', 'DEN', '19:10', '20:27'),
    'UA1715@DEN': leg('UA1715', 'DEN', 'EWR', '21:30', '23:50'),
  };
  render(<ManualConnectionCheck initial={{ inbound: 'UA1715', outbound: '', leg: { from: 'DEN', to: 'EWR', dep } }} />);
  fireEvent.change(screen.getByLabelText('Outbound flight number'), { target: { value: '2663' } });
  fireEvent.click(screen.getByRole('button', { name: 'Use as second flight' }));
  expect((screen.getByLabelText('Inbound flight number') as HTMLInputElement).value).toBe('2663');
  expect((screen.getByLabelText('Outbound flight number') as HTMLInputElement).value).toBe('UA1715');
  fireEvent.click(screen.getByRole('button', { name: 'Check' }));
  expect(await screen.findByRole('link', { name: 'UA1715' })).toBeTruthy();
  const other = leg('UA1715', 'DEN', 'EWR', '21:30', '23:50');
  other.departure.gate.scheduled = '2026-12-21T21:30:00Z';
  payloads.byFlight['UA1715@DEN'] = other;
  fireEvent.click(screen.getByRole('button', { name: 'Check' }));
  expect(await screen.findByText(/verify the selected leg/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'UA1715' })).toBeNull();
});
