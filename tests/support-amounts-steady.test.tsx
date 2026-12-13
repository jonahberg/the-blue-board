// @vitest-environment jsdom
/**
 * The "Cover a day" amounts hold still once they are on screen (Dec 12 2026).
 *
 * The phone's sheet sits on the bottom of the screen and is as tall as what is in it, so a row that
 * arrives BELOW the amounts lifts them. The amounts show at once and the support status arrives a
 * moment later; "See this month's days in About" (a 44 px row) then appeared under them, and the
 * amounts rose 44 px under a finger about to tap: a tap meant for $5, $10 or $17 could land on $100.
 * When the status came back unknown, the line above the amounts, which holds its place while the
 * status loads, closed instead. The desktop header's panel hangs from the top of the screen, so there
 * a row ABOVE the amounts moves them: the same line closing lifted its amounts 28 px.
 *
 * Both rows now hold their place from the moment the surface opens, in every state: the status on
 * its way, arrived with the About link, arrived without it (unknown, or the read failed), never
 * arriving, and already in the five-minute memory. jsdom draws nothing, so these tests check what
 * decides the layout: the same rows, with the same classes (their reserved heights among them), are
 * there before and after the status. They cannot see a line of text wrapping to a second line, or a
 * wider "$17" label reflowing the ladder; those were measured in a real browser (see the commit).
 *
 * Every payment link's address is checked against the helpers the live site builds them with, in
 * every state, and nothing the visitor reads changed.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/components/ui/tooltip';

const track = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/track.js', () => ({ track }));
vi.mock('../src/app/state/feed', () => ({
  useFeed: () => ({ flights: [], freshness: 'live', countdown: 30 }),
}));
vi.mock('../src/app/state/watch', () => ({
  useWatch: () => ({ watched: [] }),
}));

const { Header } = await import('../src/app/shell/Header');
const { default: SupportSheet } = await import('../src/app/features/SupportSheet');
const { UiProvider } = await import('../src/app/state/ui');
const { PrefsProvider } = await import('../src/app/state/prefs');
const { resetSupportSheet } = await import('../src/app/state/support-sheet');
const { loadSupportStatus, resetSupportStatus } = await import('../src/app/state/support-status');
const { HELP_COVER_LABEL, supportStatusFromRows } = await import('../src/lib/cover-a-day.js');
const { SUPPORT_AMOUNTS, supportAmountUrl, supportUrl } = await import('../src/lib/support-link.js');

// Nov 10 2026, noon Central.
const NOW = Date.parse('2026-11-10T18:00:00Z');
const row = (days: number, extra: Record<string, unknown> = {}) => ({
  id: Math.random(),
  amount_cents: 1700 * days,
  currency: 'usd',
  paid_at: '2026-11-10T15:00:00Z',
  refunded: false,
  amount_refunded_cents: 0,
  display_name: 'Dana R.',
  hidden: false,
  ...extra,
});

/** How /api/support-status answers, per state. */
type Answer = { ok: boolean; status: number; json: () => Promise<unknown> };
const ok = (body: unknown): Answer => ({ ok: true, status: 200, json: async () => body });
const ARRIVALS: Array<{ name: string; answer: () => Answer; about: boolean }> = [
  { name: 'today open: the About link arrives', answer: () => ok(supportStatusFromRows([], NOW)), about: true },
  { name: 'today covered: the About link arrives', answer: () => ok(supportStatusFromRows([row(1)], NOW)), about: true },
  { name: 'status unknown: no About link', answer: () => ok({ configured: false }), about: false },
  { name: 'the read fails: no About link', answer: () => ({ ok: false, status: 503, json: async () => ({}) }), about: false },
];

/** Each status request waits here until the test answers it (or never does). */
let pending: Array<(answer: Answer) => void> = [];
const fetchMock = vi.fn(
  (url: string) =>
    new Promise<Answer>((resolve) => {
      if (url === '/api/support-status') pending.push(resolve);
      else resolve({ ok: false, status: 404, json: async () => ({}) });
    }),
);
const answerStatus = (answer: Answer) => {
  for (const resolve of pending.splice(0)) resolve(answer);
};

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** The zero timeouts Radix runs on (the panel's outside-click listener). */
async function tick() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  pending = [];
  track.mockClear();
  resetSupportSheet();
  resetSupportStatus();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSupportSheet();
  resetSupportStatus();
});

function mount() {
  return render(
    <TooltipProvider>
      <PrefsProvider>
        <UiProvider>
          <Header onOpenWatch={() => {}} watchOpen={false} onOpenHelp={() => {}} />
          <SupportSheet />
        </UiProvider>
      </PrefsProvider>
    </TooltipProvider>,
  );
}

/** Open the phone's sheet from the header icon; returns the element that holds its rows. */
async function openSheet() {
  fireEvent.click(screen.getByRole('button', { name: 'Cover a day of The Blue Board' }));
  await flush();
  const sheet = screen.getByRole('dialog', { name: 'Cover a day' });
  return screen.getAllByText('Cover a day').find((el) => sheet.contains(el))!.parentElement!;
}

/** Open the desktop header's panel; returns the element that holds its rows. */
async function openPanel() {
  fireEvent.click(screen.getByRole('button', { name: HELP_COVER_LABEL }));
  await flush();
  await tick();
  return document.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
}

/**
 * What decides the layout, row by row: each row's element and classes (its reserved height among
 * them), and inside the ladder each link's classes. Not the words, which may change ("$17 · one day"
 * becomes "Cover today · $17") within the same row.
 */
function rows(body: HTMLElement): string[] {
  return [...body.children].map((el) => {
    const ladder = el.matches('[data-support-ladder]')
      ? ` [${[...el.querySelectorAll('a')].map((a) => a.className).join(' | ')}]`
      : '';
    return `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}${ladder}`;
  });
}

/** The rows above the amounts (title, core line, the line about today). */
function rowsAbove(body: HTMLElement): string[] {
  const all = rows(body);
  return all.slice(0, all.findIndex((r) => r.includes('[')));
}

/** Every payment link's label and address, as the live site builds them for this placement. */
function expectLiveAddresses(body: HTMLElement, placement: string) {
  const links = [...body.querySelectorAll<HTMLAnchorElement>('a[data-support]')].map((a) => [a.getAttribute('data-support'), a.getAttribute('href')]);
  expect(links).toEqual([
    ...SUPPORT_AMOUNTS.map((amount) => [`${placement}-${amount}`, supportAmountUrl(amount, `${placement}-${amount}`)]),
    [`${placement}-other`, supportUrl(`${placement}-other`)],
  ]);
}

const aboutButton = (body: HTMLElement) =>
  [...body.querySelectorAll('button')].find((b) => b.textContent === "See this month's days in About") ?? null;

describe('the phone\'s "Cover a day" sheet: nothing moves once it is open', () => {
  for (const arrival of ARRIVALS) {
    it(`the status on its way, then ${arrival.name}: the same rows before and after`, async () => {
      mount();
      const body = await openSheet();
      expect(pending).toHaveLength(1);
      const before = rows(body);
      expectLiveAddresses(body, 'mobile-header');
      expect(aboutButton(body)).toBeNull();

      answerStatus(arrival.answer());
      await flush();
      expect(rows(body)).toEqual(before);
      expectLiveAddresses(body, 'mobile-header');
      // The About link is shown in the same states as before, in the row kept for it.
      expect(aboutButton(body) !== null).toBe(arrival.about);
    });
  }

  it('the status never arrives: the same rows, still no About link', async () => {
    mount();
    const body = await openSheet();
    const before = rows(body);
    await flush();
    await flush();
    expect(pending).toHaveLength(1);
    expect(rows(body)).toEqual(before);
    expect(aboutButton(body)).toBeNull();
    expectLiveAddresses(body, 'mobile-header');
  });

  it('the status already in the five-minute memory: the same rows as a cold open, from the first frame', async () => {
    // A cold open first, to see its rows while the status is on its way.
    mount();
    const cold = rows(await openSheet());
    cleanup();
    resetSupportSheet();

    // Warm the memory, then open again: the status is there on the first render.
    const warm = loadSupportStatus();
    answerStatus(ok(supportStatusFromRows([], NOW)));
    await warm;
    fetchMock.mockClear();
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Cover a day of The Blue Board' }));
    const sheet = screen.getByRole('dialog', { name: 'Cover a day' });
    const body = screen.getAllByText('Cover a day').find((el) => sheet.contains(el))!.parentElement!;
    const first = rows(body);
    expect(aboutButton(body)).not.toBeNull();
    await flush();
    expect(rows(body)).toEqual(first);
    expect(first).toEqual(cold);
    expectLiveAddresses(body, 'mobile-header');
  });
});

describe('the desktop header\'s "Cover a day" panel keeps its amounts where they open', () => {
  for (const arrival of ARRIVALS) {
    it(`${arrival.name}: the same rows above the amounts before and after, and the same addresses`, async () => {
      mount();
      const body = await openPanel();
      const before = rowsAbove(body);
      expect(before).toHaveLength(3);
      expectLiveAddresses(body, 'desktop-header');

      answerStatus(arrival.answer());
      await flush();
      expect(rowsAbove(body)).toEqual(before);
      expectLiveAddresses(body, 'desktop-header');
      expect(aboutButton(body) !== null).toBe(arrival.about);
    });
  }

  it('with the status in, it reads as it did: title, core line, the line about today, the amounts, the name line, the About link', async () => {
    mount();
    const body = await openPanel();
    answerStatus(ok(supportStatusFromRows([], NOW)));
    await flush();
    const text = [...body.children].map((el) => el.textContent);
    expect(text).toEqual([
      'Cover a day',
      'The Blue Board is free because flyers cover it, one day at a time.',
      'No one has covered today yet.',
      '$5$10Cover today · $17$100 · nearly six daysOther amount',
      'You can add a name at checkout to show on the day you cover.',
      "See this month's days in About",
    ]);
  });
});
