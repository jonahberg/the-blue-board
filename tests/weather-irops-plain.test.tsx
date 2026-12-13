// @vitest-environment jsdom
/**
 * Nothing inside the IROPS block's polite live region is a link or a new button (links everywhere,
 * ruling 7): a link's name would be re-read with every change of the region. So the two places it
 * prints hub codes stay text: the client fallback's FAA lines ("EWR: Ground Stop · LGA: Ground
 * Delay Program") and the server path's coverage line ("LAX board 3 h old"). The hubs they name
 * are linked elsewhere on the tab (the NAS panel's tags, the hub cards).
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/components/ui/tooltip';

const NOW_SEC = 1_794_434_400;
const H = 3600;

const st = vi.hoisted(() => ({ data: null as unknown, fetchedAt: null as number | null, fallbackTotal: 120 }));

vi.mock('../src/app/state/irops', () => ({
  useIrops: () => ({
    data: st.data,
    fetchedAt: st.fetchedAt,
    loading: false,
    error: null,
    refresh: () => {},
    hubRates: {},
    score: null,
    reportClientScore: () => {},
  }),
}));
vi.mock('../src/app/state/schedule', () => ({
  useSchedule: () => ({ boards: {} }),
  useBoardsForTheirDay: (boards: unknown) => boards,
}));
vi.mock('../src/app/state/weather', () => ({
  useWeather: () => ({
    faaIndex: {
      EWR: { delays: [{ type: 'ground_stop', reason: 'WX' }] },
      LGA: { delays: [{ type: 'ground_delay', reason: 'VOL' }] },
    },
  }),
}));
// The fallback path shows only with loaded boards behind it; its counts are not under test here.
vi.mock('../src/lib/irops-client.js', () => ({
  countIropsFromBoards: () => ({
    cancellations: 2,
   
   
    delayed30: 3,
    delayed60: 1,
    diversions: 0,
    total: st.fallbackTotal,
  }),
}));

const { IropsSection } = await import('../src/app/views/weather/IropsSection');

const renderCard = () =>
  render(
    <TooltipProvider>
      <IropsSection />
    </TooltipProvider>,
  );

/**
 * The links inside the live region, and its buttons. Since Dec 2026 the region holds only what the card
 * says about its boards (the coverage line; on the fallback, the FAA lines; the loading and unavailable
 * states): the band label and the row it sits in (IROPS, "?") are outside it, so the announcer alone
 * speaks band changes.
 */
function controlsInLiveRegion() {
  const region = document.getElementById('irops-content') as HTMLElement;
  expect(region?.getAttribute('aria-live')).toBe('polite');
  return {
    links: region.querySelectorAll('a').length,
    buttons: [...region.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.textContent),
  };
}

afterEach(() => {
  cleanup();
  st.data = null;
  st.fetchedAt = null;
  st.fallbackTotal = 120;
});

describe('IROPS block: hub codes in its live region stay text', () => {
  it('the client fallback prints its FAA lines as text', () => {
    renderCard();
    expect(screen.getByText(/EWR: Ground Stop/)).toBeTruthy();
    expect(screen.getByText(/LGA: Ground Delay Program/)).toBeTruthy();
    expect(controlsInLiveRegion()).toEqual({ links: 0, buttons: [] });
  });

  it('the server path prints its coverage line as text', () => {
    const hub = (ageH: number) => ({
      total: 300, operated: 150, onTime: 130, cancellations: 1,
      delayed30: 10, delayed60: 4, diversions: 0,
      generatedAt: NOW_SEC - ageH * H, dataAgeSec: ageH * H, ageSec: ageH * H,
      coverageGapSec: ageH * H, boardDayOffset: 0, boardDayEndSec: NOW_SEC + 6 * H,
      departureTimesSeen: 200, departedWithoutTime: 0, pastDueUntimed: 0, holdsInferred: true,
    });
    st.data = {
      score: 8.4, cancellations: 3,
      delayed30: 30, delayed60: 12, diversions: 0, totalFlights: 900,
      hubMetrics: { ORD: hub(0.5), DEN: hub(0.5), LAX: hub(4) },
    };
    st.fetchedAt = NOW_SEC * 1000;
    renderCard();
    expect(screen.getByText(/LAX board/)).toBeTruthy();
    expect(controlsInLiveRegion()).toEqual({ links: 0, buttons: [] });
  });
});

// Dec 2026: the server index divides by the flights due so far (never fewer than the smaller of 200
// and the counted boards' flights), the client fallback still by every row on the boards it has
// loaded; each "?" says which.
describe('IROPS block: the "?" says what the index is per 100 of', () => {
  beforeAll(() => {
    // Radix positions the explanation with floating-ui, which needs a ResizeObserver jsdom lacks.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  async function tooltipText() {
    await act(async () => {
      fireEvent.focus(screen.getByRole('button', { name: 'What does this mean?' }));
    });
    return screen.getByRole('tooltip').textContent || '';
  }

  it('the server index: per 100 flights due so far, its floor stated truly', async () => {
    st.data = {
      score: 24.1, cancellations: 3, delayed30: 30, delayed60: 12, diversions: 0,
      totalFlights: 1800, dueFlights: 640, hubMetrics: {},
    };
    renderCard();
    const text = await tooltipText();
    expect(text).toContain('per 100 flights due so far (a flight counts once its scheduled departure time has come, a canceled one too; while fewer than 200 are due, per 200, or per every flight on the counted boards if they hold fewer)');
    expect(text).not.toContain('at least 200');
    expect(text).not.toContain('scheduled flights');
    // Dec 2026: not "all United hubs": a hub still on its previous day's board can be left out.
    expect(text).not.toContain('all United hubs');
    expect(text).toContain("A hub still on its previous day's board is left out once another hub's day began more than 12 hours after it; the line below names it.");
  });

  it('the client fallback: per 100 flights scheduled today on the loaded boards, due or not (what it computes)', async () => {
    renderCard();
    const text = await tooltipText();
    expect(text).toContain("Estimated from today's departure boards loaded in your session");
    expect(text).toContain('per 100 flights scheduled today on those boards, due or not');
  });

  const hubAt = (dayOffset: number, ageSec = 600) => ({
    total: 300, operated: 150, onTime: 130, cancellations: 1, delayed30: 10, delayed60: 4, diversions: 0,
    generatedAt: NOW_SEC - ageSec, dataAgeSec: ageSec, ageSec, coverageGapSec: dayOffset === -1 ? 0 : ageSec, boardDayOffset: dayOffset,
    boardDayEndSec: dayOffset === -1 ? NOW_SEC - 3600 : NOW_SEC + 12 * H,
    departureTimesSeen: 200, departedWithoutTime: 0, pastDueUntimed: 0, holdsInferred: true,
  });
  const region = () => document.getElementById('irops-content') as HTMLElement;

  it("names the hubs the server's index leaves out on a line of its own, outside the live region", () => {
    st.data = {
      score: 6.2, cancellations: 3, delayed30: 30, delayed60: 12, diversions: 0, totalFlights: 900, dueFlights: 240,
      indexHubs: ['EWR', 'IAD'], hubMetrics: { EWR: hubAt(0), IAD: hubAt(0, 4 * H), LAX: hubAt(-1), SFO: hubAt(-1) },
    };
    st.fetchedAt = NOW_SEC * 1000;
    renderCard();
    const leftOut = screen.getByText("LAX and SFO on yesterday's board, left out of the index");
    const coverage = screen.getByText('3 of 4 hub boards current · IAD board 4 h old');
    expect(region().contains(coverage)).toBe(true);
    expect(region().contains(leftOut)).toBe(false);
    // Read in order: the label, the coverage line, then the hubs left out.
    const label = screen.getByText('NORMAL OPERATIONS');
    expect(region().contains(label)).toBe(false);
    expect(label.compareDocumentPosition(coverage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(coverage.compareDocumentPosition(leftOut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Same look as the coverage line, and inside the same card.
    expect(leftOut.className).toBe(coverage.className);
    expect(leftOut.parentElement?.closest('.rounded-lg')).toBe(coverage.closest('.rounded-lg'));
  });

  it('the live region says nothing new when only the band label changes', () => {
    const data = (score: number) => ({
      score, cancellations: 3, delayed30: 30, delayed60: 12, diversions: 0, totalFlights: 900, dueFlights: 240,
      indexHubs: ['EWR', 'IAD'], hubMetrics: { EWR: hubAt(0), IAD: hubAt(0, 4 * H) },
    });
    st.data = data(19.5);
    st.fetchedAt = NOW_SEC * 1000;
    const { rerender } = renderCard();
    const before = region().textContent;
    expect(screen.getByText('NORMAL OPERATIONS')).toBeTruthy();
    st.data = data(20.5);
    rerender(<TooltipProvider><IropsSection /></TooltipProvider>);
    expect(screen.getByText('MINOR DISRUPTION')).toBeTruthy();
    expect(region().textContent).toBe(before);
    expect(before).toBe('1 of 2 hub boards current · IAD board 4 h old');
  });

  it('keeps the loading and unavailable states in the live region', () => {
    st.fallbackTotal = 0;
    renderCard();
    expect(region().textContent).toContain('Loading schedule data');
  });

  it('reads an answer cached before Dec 2026 (no dueFlights, no indexHubs) as before', () => {
    st.data = { score: 8.4, cancellations: 3, delayed30: 30, delayed60: 12, diversions: 0, totalFlights: 900, hubMetrics: {} };
    renderCard();
    expect(screen.getByText('NORMAL OPERATIONS')).toBeTruthy();
    expect(screen.getByText('900')).toBeTruthy();
  });
});
