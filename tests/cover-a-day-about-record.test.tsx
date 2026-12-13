// @vitest-environment jsdom
/**
 * The About section's "Cover a day" record (`CoverADay.tsx`), as a visitor reads it, in every support
 * state: the month calendar with each day's number and its label (covered or open, and by whom; what
 * a screen reader says and a mouse shows), the legend, the lines under the calendar, the rule, the
 * line that a name can be added at checkout, and "Who covered which day". It is the supporters'
 * record and keeps its words while every ask around it changes (Dec 12 2026). Only words are pinned:
 * no payment link, no button, no class. The intro and the lines are read from the lib, so this file
 * passes on the live code and on the one ask alike.
 */

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CoverADay } from '../src/app/features/CoverADay';
import { resetSupportStatus } from '../src/app/state/support-status';
import { ABOUT_INTRO_LINE, CENTRAL_TIME_LINE, COVER_RULE_LINE, NAME_LINE } from '../src/lib/cover-a-day.js';
import { DONOR, supportStates } from './fixtures/support-states.js';

// Nov 10 2026, noon Central. November 2026 starts on a Sunday and has 30 days.
const NOW = Date.parse('2026-11-10T18:00:00Z');
const TODAY = 10;

type Words = { covered: [number, number] | null; lead: string; follow: string | null; runs: Array<[string, string]> };
const RECORD: Record<string, Words | null> = {
  'status unknown': null,
  'today open': { covered: null, lead: 'No one has covered a day in November yet. Be the first.', follow: null, runs: [] },
  'today open, an earlier day covered': { covered: [1, 1], lead: 'No one has covered today yet.', follow: '1 of 30 days in November is covered.', runs: [['Nov 1', DONOR]] },
  'today covered, tomorrow open': { covered: [10, 10], lead: `Today is covered by ${DONOR}`, follow: '1 of 30 days in November is covered.', runs: [['Nov 10', DONOR]] },
  'today covered, a later day open (3 days)': { covered: [10, 12], lead: `Today is covered by ${DONOR}`, follow: '3 of 30 days in November are covered.', runs: [['Nov 10–12', DONOR]] },
  'today covered, a later day open (20 days)': { covered: [10, 29], lead: `Today is covered by ${DONOR}`, follow: '20 of 30 days in November are covered.', runs: [['Nov 10–29', DONOR]] },
  'nothing open within a year': { covered: [10, 30], lead: `Today is covered by ${DONOR}`, follow: '21 of 30 days in November are covered.', runs: [['Nov 10–30', DONOR]] },
  'month full': { covered: [1, 30], lead: `Today is covered by ${DONOR}`, follow: 'Every day in November is covered. Thank you.', runs: [['Nov 1–30', DONOR]] },
};

/** Each day's label: what a screen reader says for the cell and a mouse shows over it. */
const dayLabels = (covered: [number, number] | null) =>
  Array.from({ length: 30 }, (_, i) => {
    const day = i + 1;
    const isCovered = covered !== null && day >= covered[0] && day <= covered[1];
    return `November ${day}${day === TODAY ? ', today' : ''}: ${isCovered ? `covered by ${DONOR}` : 'open'}`;
  });

let statusBody: unknown = { configured: false };
const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => statusBody }));
async function flush() {
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', fetchMock);
  resetSupportStatus();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSupportStatus();
});
const words = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the About record reads as it did', () => {
  it('covers every state in the fixture', () => {
    expect(supportStates(NOW).map((s) => s.name).sort()).toEqual(Object.keys(RECORD).sort());
  });

  for (const state of supportStates(NOW)) {
    it(state.name, async () => {
      statusBody = state.body;
      render(<CoverADay active />);
      await flush();
      const section = screen.getByRole('region', { name: 'Cover a day' });
      const paragraphs = [...section.querySelectorAll('p')].map(words);
      const want = RECORD[state.name];
      if (want === null) {
        expect(paragraphs).toEqual([ABOUT_INTRO_LINE, NAME_LINE]);
        expect(screen.queryByRole('list', { name: /day by day/ })).toBeNull();
        expect(section.textContent).not.toContain(DONOR);
        return;
      }
      expect(paragraphs).toEqual([ABOUT_INTRO_LINE, 'November 2026', CENTRAL_TIME_LINE, want.lead, ...(want.follow ? [want.follow] : []), COVER_RULE_LINE, NAME_LINE]);
      const calendar = screen.getByRole('list', { name: 'November 2026, day by day' });
      expect([...calendar.previousElementSibling!.children].map(words)).toEqual(['S', 'M', 'T', 'W', 'T', 'F', 'S']);
      const cells = [...calendar.querySelectorAll('li:not([aria-hidden])')];
      const labels = dayLabels(want.covered);
      expect(cells.map((li) => li.querySelector('[aria-hidden]')!.textContent)).toEqual(labels.map((_, i) => String(i + 1)));
      expect(cells.map((li) => li.querySelector('span:not([aria-hidden])')!.textContent)).toEqual(labels);
      expect(cells.map((li) => li.getAttribute('title'))).toEqual(labels);
      expect([...calendar.nextElementSibling!.querySelectorAll('li')].map(words)).toEqual(['Covered', 'Open', 'Today']);
      if (want.runs.length) {
        const details = screen.getByText('Who covered which day').closest('details')!;
        expect([...details.querySelectorAll('li')].map((li) => [...li.querySelectorAll('span')].map(words))).toEqual(want.runs);
      } else {
        expect(screen.queryByText('Who covered which day')).toBeNull();
      }
    });
  }
});
