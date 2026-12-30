import { describe, expect, it } from 'vitest';
import { flightPageView } from '../src/lib/flight-page-view.js';
import { flightCardModel } from '../src/lib/flight-page-card.js';
import { boardRowForLeg } from '../src/lib/flight-page-data.js';
import { inAirCase, payloadFor } from './fixtures/flight-page-fixtures.js';

// Production, 2026-12-30. The ORD arrivals board indicated a delay before RSW did.
const now = 1798654885;
const D = 1798659300;
const A = 1798671600;
function flight(boardAt = 1798653628, dep = D, arr = A + 21 * 60) {
  const row = {
    identification: { number: { default: 'UA2462' } },
    status: { text: 'expected', live: false, generic: { status: { text: 'scheduled' } } },
    time: { scheduled: { departure: D, arrival: A }, real: {}, estimated: { departure: dep, arrival: arr } },
    airport: { origin: { code: { iata: 'RSW' } }, destination: { code: { iata: 'ORD' } } },
  };
  return { ...payloadFor(row, { boardAt }), ident: 'UA2462' };
}
const status = p => flightCardModel(p, now).status.map(s => s.text).join('');

describe('UA2462 — agree across the headline, tab, timeline and shared card', () => {
  it('reports an arrival-only delay without inventing a late departure', () => {
    const data = flight();
    const view = flightPageView(data, now);
    expect(view.state).toBe('delayed');
    expect(view.verdict.text).toMatch(/arrival.*21 minutes late/i);
    expect(view.verdict.text).toContain('5:21 PM CST');
    expect(view.verdict.text).toContain('5:00 PM CST');
    expect(view.verdict.text).not.toMatch(/on time|leave.*late/i);
    expect(view.trip.connectionNote).toContain('21 minutes less');
    expect(view.trip.steps.some(s => s.label === 'Scheduled arrival')).toBe(true);
    expect(status(data)).toMatch(/arrival.*21 minutes late/i);
    expect(view.stamp).toContain('times may have moved');
    expect(status(data)).toContain('Last arrival estimate');
    expect(flightCardModel(data, now).line).toContain('Check United');
    expect(status(flight(now))).not.toContain('Last arrival estimate');
    expect(view.unitedHref).toBe('https://www.united.com/en/us/flightstatus/details/2462/2026-12-30/RSW/ORD/UA');
  });
  it('keeps the last arrival estimate when departure passes without a sighting', () => {
    const data = flight(D - 365, D, A + 27 * 60);
    const view = flightPageView(data, D + 60);
    expect(view.state).toBe('overdue');
    expect(view.verdict.text).toMatch(/Departure unconfirmed.*5:27 PM CST.*27 minutes late/);
    expect(flightCardModel(data, D + 60).line).toMatch(/5:27 PM CST.*27 minutes late/);
  });
  it('updates both estimates when the 43-minute revision comes in', () => {
    const data = flight(now, D + 43 * 60, A + 43 * 60);
    const view = flightPageView(data, now);
    expect(view.verdict.text).toMatch(/43 minutes.*3:18 PM EST.*5:43 PM CST/);
    expect(view.trip.connectionNote).toContain('43 minutes less');
    expect(status(data)).toContain('43 minutes');
  });
  it('keeps small arrival slips visible, including without a departure estimate', () => {
    for (const dep of [D, null]) {
      const data = flight(now, dep, A + 9 * 60);
      expect(status(data)).toContain('9 minutes late');
      expect(flightPageView(data, now).verdict.text).not.toMatch(/on time/i);
    }
  });
  it('expires positive claims, including unknown ages and stale in-flight estimates', () => {
    expect(status(flight(now - 899, D, A))).toMatch(/on time/i);
    for (const stamp of [now - 900, 0, null, now + 100]) {
      expect(status(flight(stamp, D, A))).not.toMatch(/on time/i);
      expect(flightPageView(flight(stamp, D, A), now).verdict.text).toMatch(/update/i);
    }
    const air = inAirCase();
    const stale = flightPageView(payloadFor(air.row), air.nowSec);
    expect(stale.verdict.text).not.toMatch(/on time/i);
  });
  it('does not give a whole-flight assurance from a departure estimate alone', () => {
    expect(status(flight(now, D, null))).not.toMatch(/on time/i);
    const p = flight(now, D, A + 21 * 60);
    p.leg.row.status.text = 'Boarding';
    expect(flightPageView(p, now).verdict.text).toMatch(/Boarding.*21 minutes late/);
    expect(flightCardModel(flight(), now).asOf).toContain('1:00 PM EST');
  });
  it('respects explicit provider delay even without revised times', () => {
    const p = flight(now, D, A);
    p.leg.row.status.text = 'Delayed';
    expect(status(p)).toMatch(/delay/i);
    expect(status(p)).not.toMatch(/on time/i);
  });
  it('uses newer estimates on either board and never mutates the stored boards', () => {
    const old = flight(now - 3600, D, A).leg.row;
    const updated = flight(now, D + 43 * 60, A + 43 * 60).leg.row;
    for (const dir of ['arrivals','departures']) {
      const boards = ['departures','arrivals'].map(side => ({
        dir: side, hub: side === 'arrivals' ? 'ORD' : 'RSW',
        data: { flights: [side === dir ? updated : old], meta: { generatedAt: side === dir ? now : now - 3600 } },
      }));
      const result = boardRowForLeg(boards, { ident: 'UA2462', origin: 'RSW', dest: 'ORD', schedDepSec: D }, now);
      expect(result.row.time.estimated).toEqual(updated.time.estimated);
      expect(old.time.estimated).toEqual({ departure: D, arrival: A });
    }
  });
});
