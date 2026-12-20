// @vitest-environment jsdom
/**
 * About opens complete after the ⓘ menu, the strip or the landed toast has shown (Dec 12 2026),
 * as it does on live. None of the three shows anything that depends on the support status, but
 * each still starts the shared read when it shows, under the condition it always had (the menu
 * while it is open, the strip once it is asking, the toast while it is up), so About opened next
 * finds the status in the five-minute memory:
 *   1. per path, with the read answered: About's first frame already has the calendar, nothing in
 *      About changes after it, and About makes no second request;
 *   2. per surface: what it renders (text, labels, addresses, `data-support` names) is the same
 *      before and after the answer lands, and the answer does not re-render it;
 *   3. requests per path: none before the surface shows, one when it shows, and that one shared
 *      with About and the other surfaces, as live's own tests count them.
 * Each path runs alone, so only its own surface can have started the read.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler, useEffect } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const track = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/track.js', () => ({ track }));

import BmacToast from '../src/app/features/BmacToast';
import DisclaimerDialog from '../src/app/features/DisclaimerDialog';
import { LegalMenu } from '../src/app/features/LegalPopover';
import SupportStrip from '../src/app/features/SupportStrip';
import { resetDeepUseAsk } from '../src/app/state/deep-use';
import { resetEngagement } from '../src/app/state/engagement';
import { resetSupportStatus } from '../src/app/state/support-status';
import { UiProvider, useUi } from '../src/app/state/ui';
import { supportStatusFromRows } from '../src/lib/cover-a-day.js';
import { TRIGGER_TIME_MS } from '../src/lib/engagement.js';

// Nov 10 2026, noon Central.
const NOW = Date.parse('2026-11-10T18:00:00Z');
const coveredToday = {
  id: 1,
  amount_cents: 1700,
  currency: 'usd',
  paid_at: '2026-11-10T15:00:00Z',
  refunded: false,
  amount_refunded_cents: 0,
  display_name: 'Dana R.',
  hidden: false,
};
const STATES: Array<[string, () => unknown]> = [
  ['today open', () => supportStatusFromRows([], NOW)],
  ['today covered by Dana R.', () => supportStatusFromRows([coveredToday], NOW)],
];

/** Each status request waits here until the test answers it; every other request fails. */
type Answer = { ok: boolean; status: number; json: () => Promise<unknown> };
let statusBody: unknown = { configured: false };
let pending: Array<() => void> = [];
const fetchMock = vi.fn(
  (url: string) =>
    new Promise<Answer>((resolve) => {
      if (url === '/api/support-status') pending.push(() => resolve({ ok: true, status: 200, json: async () => statusBody }));
      else resolve({ ok: false, status: 404, json: async () => ({}) });
    }),
);
const statusFetches = () => fetchMock.mock.calls.filter(([url]) => url === '/api/support-status').length;

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** Answer every status request made so far, and let the answers land. */
async function answerStatus() {
  for (const answer of pending.splice(0)) answer();
  await flush();
}

let ui: ReturnType<typeof useUi> | null = null;
function Probe() {
  const value = useUi();
  useEffect(() => {
    ui = value;
  });
  return null;
}

type Path = {
  name: string;
  /** The surface's own ask, by its placement. */
  support: string;
  surface: () => ReactNode;
  /** Bring the surface up the way a visitor does. */
  show: () => Promise<void>;
  /** Open About from there, in one synchronous step. */
  openAbout: () => void;
};

const openFromUi = () => act(() => ui!.setDisclaimerOpen(true));

const PATHS: Path[] = [
  {
    name: 'the ⓘ menu',
    support: 'legal-menu',
    surface: () => <LegalMenu />,
    show: async () => {
      fireEvent.click(screen.getByRole('button', { name: /^About, legal and/ }));
      await flush();
    },
    // The menu's own "About" item.
    openAbout: () => fireEvent.click(screen.getByRole('button', { name: 'About' })),
  },
  {
    name: 'the strip',
    support: 'deep-use-prompt',
    surface: () => <SupportStrip />,
    show: async () => {
      act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
      await flush();
    },
    openAbout: openFromUi,
  },
  {
    name: 'the landed toast',
    support: 'landed-toast',
    surface: () => <BmacToast />,
    show: async () => {
      act(() => ui!.showBmacToast('UA1'));
      act(() => vi.advanceTimersByTime(3000));
      await flush();
    },
    openAbout: openFromUi,
  },
];

function mount(surfaces: ReactNode, onCommit: () => void = () => {}) {
  return render(
    <UiProvider>
      <Probe />
      <Profiler id="surface" onRender={onCommit}>
        {surfaces}
      </Profiler>
      <DisclaimerDialog />
    </UiProvider>,
  );
}

const aboutSection = () => document.querySelector('section[aria-labelledby="cover-a-day-heading"]');
const calendarIn = (section: Element) => section.querySelector('ol[aria-label$=", day by day"]');
const surfaceAsk = (path: Path) => document.querySelector<HTMLAnchorElement>(`a[data-support="${path.support}"]`);

/**
 * Open About and read its first frame. The open is one synchronous act, so React commits the
 * first frame before any promise (the status included) could have answered.
 */
function openAboutFirstFrame(path: Path) {
  path.openAbout();
  const section = aboutSection();
  expect(section).not.toBeNull();
  return { calendar: calendarIn(section!) !== null, html: section!.innerHTML };
}

/** Everything a surface shows: the page's markup, and each ask's words and address, by name. */
function rendered() {
  return {
    html: document.body.innerHTML,
    asks: [...document.querySelectorAll<HTMLAnchorElement>('a[data-support]')].map((a) => ({
      support: a.getAttribute('data-support'),
      text: a.textContent,
      href: a.getAttribute('href'),
      target: a.getAttribute('target'),
      rel: a.getAttribute('rel'),
    })),
  };
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  pending = [];
  track.mockClear();
  localStorage.clear();
  localStorage.setItem('bb-visited', '1'); // Returning visit for the timed strip.
  resetDeepUseAsk(() => 0);
  resetEngagement();
  resetSupportStatus();
  statusBody = { configured: false };
  ui = null;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetDeepUseAsk();
  resetEngagement();
  resetSupportStatus();
  localStorage.clear();
  ui = null;
});

describe('About opens complete after the ⓘ menu, the strip or the landed toast has shown', () => {
  for (const path of PATHS) {
    for (const [state, body] of STATES) {
      it(`${path.name}, ${state}: About's first frame has the calendar, nothing in About moves after it, and About asks for nothing more`, async () => {
        statusBody = body();
        mount(path.surface());
        await path.show();
        await answerStatus();
        expect(surfaceAsk(path)).not.toBeNull();

        const first = openAboutFirstFrame(path);
        expect(first.calendar).toBe(true);

        // Whatever About itself asks for is answered too; nothing in it changes.
        await answerStatus();
        act(() => vi.advanceTimersByTime(5000));
        await flush();
        expect(aboutSection()!.innerHTML).toBe(first.html);
        expect(statusFetches()).toBe(1);
      });
    }
  }
});

describe('the three surfaces start the read and never use the answer', () => {
  for (const path of PATHS) {
    it(`${path.name}: the same words, labels, addresses and names before and after the status arrives, and no re-render when it does`, async () => {
      // Today covered by Dana R.: the day live's surfaces used to name.
      statusBody = supportStatusFromRows([coveredToday], NOW);
      let commits = 0;
      mount(path.surface(), () => {
        commits += 1;
      });
      await path.show();
      expect(surfaceAsk(path)).not.toBeNull();
      // The surface has started the read, and its answer is on its way.
      expect(statusFetches()).toBe(1);
      expect(pending).toHaveLength(1);
      // The counter sees commits (so a zero below is a measurement).
      expect(commits).toBeGreaterThan(0);

      const before = rendered();
      commits = 0;
      await answerStatus();
      expect(commits).toBe(0);
      expect(rendered()).toEqual(before);
      expect(statusFetches()).toBe(1);
    });
  }
});

describe('requests: one shared read, at the moments live makes it', () => {
  it('the ⓘ menu: none before it opens, one when it opens, none more on reopening or for About, one more after five minutes', async () => {
    statusBody = supportStatusFromRows([], NOW);
    mount(<LegalMenu />);
    await flush();
    expect(statusFetches()).toBe(0);
    await PATHS[0].show();
    expect(statusFetches()).toBe(1);
    await answerStatus();
    // Close and open it again: the status is in memory.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await flush();
    await PATHS[0].show();
    expect(statusFetches()).toBe(1);
    PATHS[0].openAbout();
    await answerStatus();
    expect(statusFetches()).toBe(1);
    // Five minutes on, the memory has lapsed: opening the menu reads again, as it did on live.
    act(() => ui!.setDisclaimerOpen(false));
    await flush();
    act(() => vi.advanceTimersByTime(5 * 60_000 + 1000));
    await PATHS[0].show();
    expect(statusFetches()).toBe(2);
  });

  it('the strip: none before it is due, one when it shows, none more for About', async () => {
    statusBody = supportStatusFromRows([], NOW);
    mount(<SupportStrip />);
    act(() => vi.advanceTimersByTime((TRIGGER_TIME_MS as number) - 1000));
    await flush();
    expect(statusFetches()).toBe(0);
    act(() => vi.advanceTimersByTime(1000));
    await flush();
    expect(statusFetches()).toBe(1);
    await answerStatus();
    expect(surfaceAsk(PATHS[1])).not.toBeNull();
    openFromUi();
    await answerStatus();
    expect(statusFetches()).toBe(1);
  });

  it('the landed toast: none at the landing, one when it shows three seconds later, none more for About', async () => {
    statusBody = supportStatusFromRows([], NOW);
    mount(<BmacToast />);
    act(() => ui!.showBmacToast('UA1'));
    await flush();
    expect(statusFetches()).toBe(0);
    act(() => vi.advanceTimersByTime(3000));
    await flush();
    expect(statusFetches()).toBe(1);
    await answerStatus();
    expect(surfaceAsk(PATHS[2])).not.toBeNull();
    openFromUi();
    await answerStatus();
    expect(statusFetches()).toBe(1);
  });

  it('the cold path, About with nothing shown first: one request, when it opens', async () => {
    statusBody = supportStatusFromRows([], NOW);
    mount(null);
    await flush();
    expect(statusFetches()).toBe(0);
    openFromUi();
    expect(statusFetches()).toBe(1);
    await answerStatus();
    expect(statusFetches()).toBe(1);
  });

  it('all three in one visit, then About: one request, made by the first to show', async () => {
    statusBody = supportStatusFromRows([], NOW);
    mount(
      <>
        <LegalMenu />
        <SupportStrip />
        <BmacToast />
      </>,
    );
    await PATHS[1].show();
    expect(statusFetches()).toBe(1);
    await answerStatus();
    await PATHS[2].show();
    await PATHS[0].show();
    PATHS[0].openAbout();
    await answerStatus();
    expect(statusFetches()).toBe(1);
  });
});
