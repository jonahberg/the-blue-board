// @vitest-environment jsdom
/**
 * The amounts hold still once they are on screen (Dec 12 2026).
 *
 * The phone's sheet sits on the bottom of the screen and is as tall as what is in it, so a row that
 * arrives BELOW the amounts lifts them. The amounts show at once and the support status arrives a
 * moment later; "See this month's days in About" (a 44 px row) then appeared under them, and the
 * amounts rose 44 px under a finger about to tap. Its row is now kept from the first frame, whatever
 * the status turns out to be. Since the one ask (same day), nothing else in the surface depends on the
 * status: no line about today, and a $17 that reads "$17" in every state, so there is nothing else to
 * hold and no hidden label in any amount.
 *
 * jsdom draws nothing, so these tests check what decides the layout: the same rows, with the same
 * classes (the kept row's height among them), before and after the status, in every state: the
 * status on its way, arrived with the About link, arrived without it (unknown, or the read failed),
 * never arriving, and already in the five-minute memory. They cannot see a line wrapping or a width;
 * those were measured in a real browser (see the commits).
 *
 * Every payment link's address, target and rel are checked against the live site's builders in
 * every state, and the About link keeps the size it had (its classes, and the panel's column).
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
const { ASK_LINE, DONATE_LABEL, OTHER_AMOUNT_LABEL, SUPPORT_SHEET_ABOUT_LABEL, SUPPORT_SHEET_TITLE, amountLabel, supportStatusFromRows } = await import('../src/lib/cover-a-day.js');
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
  { name: 'covered days ahead: the About link arrives', answer: () => ok(supportStatusFromRows([row(3)], NOW)), about: true },
  { name: 'nothing open within a year: the About link arrives', answer: () => ok(supportStatusFromRows([row(400)], NOW)), about: true },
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
/**
 * The phone's icon and the desktop's control are both named "Donate"; a browser shows one at a time
 * (CSS), jsdom shows both, so each is found by its breakpoint.
 */
const supportControl = (phone: boolean) =>
  screen.getAllByRole('button', { name: DONATE_LABEL }).find((b) => b.className.split(/\s+/).includes('md:hidden') === phone)!;

async function openSheet() {
  fireEvent.click(supportControl(true));
  await flush();
  return sheetBody();
}
const sheetBody = () => {
  const sheet = screen.getByRole('dialog', { name: SUPPORT_SHEET_TITLE });
  return screen.getAllByText(SUPPORT_SHEET_TITLE).find((el) => sheet.contains(el))!.parentElement!;
};

/** Open the desktop header's panel; returns the element that holds its rows. */
async function openPanel() {
  fireEvent.click(supportControl(false));
  await flush();
  await tick();
  return document.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
}

/**
 * What decides the layout, row by row: each row's element and classes (its reserved height among
 * them), and inside the ladder each link's classes and anything held hidden in it (nothing, since
 * the one ask).
 */
function rows(body: HTMLElement): string[] {
  const held = (a: Element) => [...a.querySelectorAll('[aria-hidden="true"]')].map((el) => el.textContent).join('/');
  return [...body.children].map((el) => {
    const ladder = el.matches('[data-support-ladder]')
      ? ` [${[...el.querySelectorAll('a')].map((a) => `${a.className} {${held(a)}}`).join(' | ')}]`
      : '';
    return `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}${ladder}`;
  });
}

/** What is shown and heard: the text without anything hidden from assistive technology. */
function visibleText(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent ?? '';
}

/**
 * The $17 reads "$17" in every state (Dec 12 2026): nothing hidden in it, its name what it shows,
 * its target and rel as before.
 */
function expectDayButton(body: HTMLElement, placement: string) {
  const link = body.querySelector<HTMLAnchorElement>(`a[data-support="${placement}-17"]`)!;
  expect(link.querySelectorAll('[aria-hidden="true"]')).toHaveLength(0);
  expect(visibleText(link)).toBe(amountLabel(17));
  expect(within(body).getByRole('link', { name: amountLabel(17) })).toBe(link);
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
}

/** The About link's classes as on the live site (v1.37.25): unchanged. */
const ABOUT_CLASSES = 'inline-flex min-h-11 items-center text-xs text-primary underline underline-offset-2';

/** The rows above the amounts (title, the sentence). */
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
  [...body.querySelectorAll('button')].find((b) => b.textContent === SUPPORT_SHEET_ABOUT_LABEL) ?? null;

describe('the phone\'s amounts sheet: nothing moves once it is open', () => {
  for (const arrival of ARRIVALS) {
    it(`the status on its way, then ${arrival.name}: the same rows before and after`, async () => {
      mount();
      const body = await openSheet();
      expect(pending).toHaveLength(1);
      const before = rows(body);
      expectLiveAddresses(body, 'mobile-header');
      expectDayButton(body, 'mobile-header');
      expect(aboutButton(body)).toBeNull();

      answerStatus(arrival.answer());
      await flush();
      expect(rows(body)).toEqual(before);
      expectLiveAddresses(body, 'mobile-header');
      expectDayButton(body, 'mobile-header');
      // The About link is shown in the same states as before, in the row kept for it, as it was.
      expect(aboutButton(body) !== null).toBe(arrival.about);
      if (arrival.about) {
        expect(aboutButton(body)!.className).toBe(ABOUT_CLASSES);
        // In the sheet the row lets the link keep its own width, as it had there.
        expect(aboutButton(body)!.parentElement!.classList.contains('flex-col')).toBe(false);
      }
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
    expectDayButton(body, 'mobile-header');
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
    fireEvent.click(supportControl(true));
    const body = sheetBody();
    const first = rows(body);
    expect(aboutButton(body)).not.toBeNull();
    await flush();
    expect(rows(body)).toEqual(first);
    expect(first).toEqual(cold);
    expectLiveAddresses(body, 'mobile-header');
    expectDayButton(body, 'mobile-header');
  });
});

describe('the desktop header\'s amounts panel keeps its amounts where they open', () => {
  for (const arrival of ARRIVALS) {
    it(`${arrival.name}: the same rows above the amounts before and after, and the same addresses`, async () => {
      mount();
      const body = await openPanel();
      const before = rows(body);
      expect(rowsAbove(body)).toHaveLength(2);
      expectLiveAddresses(body, 'desktop-header');
      expectDayButton(body, 'desktop-header');

      answerStatus(arrival.answer());
      await flush();
      expect(rows(body)).toEqual(before);
      expectLiveAddresses(body, 'desktop-header');
      expectDayButton(body, 'desktop-header');
      expect(aboutButton(body) !== null).toBe(arrival.about);
      if (arrival.about) {
        expect(aboutButton(body)!.className).toBe(ABOUT_CLASSES);
        // The panel is a column whose rows span its width; the About link's row keeps that, so the
        // link spans it too, as it did when it was the panel's own row (320 px wide at 1280).
        expect(aboutButton(body)!.parentElement!.classList.contains('flex-col')).toBe(true);
      }
    });
  }

  it('with the status in, it reads: the title, the sentence, the amounts, the About link', async () => {
    mount();
    const body = await openPanel();
    answerStatus(ok(supportStatusFromRows([], NOW)));
    await flush();
    const text = [...body.children].map(visibleText);
    expect(text).toEqual([
      SUPPORT_SHEET_TITLE,
      ASK_LINE,
      [...SUPPORT_AMOUNTS.map(amountLabel), OTHER_AMOUNT_LABEL].join(''),
      SUPPORT_SHEET_ABOUT_LABEL,
    ]);
  });
});
