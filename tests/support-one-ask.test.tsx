// @vitest-environment jsdom
/**
 * One ask, every placement, every state (Dec 12 2026). Each dashboard placement is rendered for real,
 * with a stubbed /api/support-status, in every state of `fixtures/support-states.js` (unknown; today
 * open; today covered with the next open day tomorrow, 3 or 20 days out; nothing open within a year;
 * the month full), and every payment link's words, address, target, rel and `data-support` must be:
 *   - a button that can name a day on the live site (the strip, the landed toast, About's button):
 *     "Donate $17", to the fixed $17 link, in every state;
 *   - a link to the any-amount page (the ⓘ menu, the Supporters Wall, "Other amount"): "Donate" or
 *     "Other amount", to that page;
 *   - an amount: its plain sum, to its own fixed link.
 * The words come from the lib (tests/support-voice.test.js pins them); every address from the
 * helpers the live site builds them with (src/lib/support-link.js, unchanged). The strip is shown in
 * every state, including those where the live site kept it down. The flight page and the content
 * pages are checked on the built pages (flight-page-support, support-voice).
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/components/ui/tooltip';

const track = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/track.js', () => ({ track }));
vi.mock('../src/app/state/feed', () => ({ useFeed: () => ({ flights: [], freshness: 'live', countdown: 30 }) }));
vi.mock('../src/app/state/watch', () => ({ useWatch: () => ({ watched: [] }) }));

import BmacToast from '../src/app/features/BmacToast';
import DisclaimerDialog from '../src/app/features/DisclaimerDialog';
import { LegalMenu } from '../src/app/features/LegalPopover';
import SupportSheet from '../src/app/features/SupportSheet';
import SupportStrip from '../src/app/features/SupportStrip';
import { Header } from '../src/app/shell/Header';
import { MobileNav } from '../src/app/shell/MobileNav';
import { resetDeepUseAsk } from '../src/app/state/deep-use';
import { resetEngagement } from '../src/app/state/engagement';
import { PrefsProvider } from '../src/app/state/prefs';
import { resetSupportSheet } from '../src/app/state/support-sheet';
import { resetSupportStatus } from '../src/app/state/support-status';
import { UiProvider, useUi } from '../src/app/state/ui';
import { ASK_LINE, DAILY_COST_USD, DONATE_DAY_LABEL, DONATE_LABEL, OTHER_AMOUNT_LABEL, amountLabel } from '../src/lib/cover-a-day.js';
import { TRIGGER_TIME_MS } from '../src/lib/engagement.js';
import { SUPPORT_AMOUNTS, supportAmountUrl, supportUrl } from '../src/lib/support-link.js';
import { supportStates } from './fixtures/support-states.js';

const NOW = Date.parse('2026-11-10T18:00:00Z');
const STATES = supportStates(NOW);

let statusBody: unknown = { configured: false };
const fetchMock = vi.fn(async (url: string) =>
  url === '/api/support-status' ? { ok: true, status: 200, json: async () => statusBody } : { ok: false, status: 404, json: async () => ({}) },
);

type Link = { support: string | null; href: string | null; target: string | null; rel: string | null; words: string };
const words = (el: Element) => (el.textContent || '').replace(/\s+/g, ' ').trim();
const links = (root: ParentNode): Link[] =>
  [...root.querySelectorAll('[data-support]')].map((a) => ({
    support: a.getAttribute('data-support'),
    href: a.getAttribute('href'),
    target: a.getAttribute('target'),
    rel: a.getAttribute('rel'),
    words: words(a),
  }));
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };
/** The day button: "Donate $17" on the fixed $17 link. */
const day = (support: string): Link => ({ support, href: supportAmountUrl(DAILY_COST_USD, support), ...NEW_TAB, words: DONATE_DAY_LABEL });
/** A link to the any-amount page. */
const anyAmount = (support: string, label = DONATE_LABEL): Link => ({ support, href: supportUrl(support), ...NEW_TAB, words: label });
/** An amount ladder: each amount on its own fixed link, then "Other amount". */
const ladder = (placement: string, amounts = SUPPORT_AMOUNTS): Link[] => [
  ...amounts.map((a) => ({ support: `${placement}-${a}`, href: supportAmountUrl(a, `${placement}-${a}`), ...NEW_TAB, words: amountLabel(a) })),
  anyAmount(`${placement}-other`, OTHER_AMOUNT_LABEL),
];

async function flush() {
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
}
async function tick() {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
let ui: ReturnType<typeof useUi> | null = null;
function Probe() {
  const value = useUi();
  useEffect(() => { ui = value; });
  return null;
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  localStorage.setItem('bb-visited', '1'); // Returning visit for the timed strip.
  resetSupportStatus();
  resetSupportSheet();
  track.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSupportStatus();
  resetSupportSheet();
  ui = null;
});

describe('the strip and the landed toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    resetDeepUseAsk(() => 0);
    resetEngagement();
  });
  for (const s of STATES) {
    it(`strip, ${s.name}: shown, the sentence, "Donate $17" on the fixed $17 link`, async () => {
      statusBody = s.body;
      render(<UiProvider><SupportStrip /></UiProvider>);
      act(() => vi.advanceTimersByTime(TRIGGER_TIME_MS as number));
      await flush();
      const strip = document.querySelector('[data-no-engagement]')!;
      expect(strip, 'the strip').not.toBeNull();
      expect(words(strip.querySelector('p')!)).toBe(`${ASK_LINE}${ASK_LINE}`); // the phone's span and the wide one
      expect(links(document)).toEqual([day('deep-use-prompt')]);
    });
    it(`landed toast, ${s.name}: "Donate $17" on the fixed $17 link`, async () => {
      statusBody = s.body;
      render(<UiProvider><Probe /><BmacToast /></UiProvider>);
      act(() => ui!.showBmacToast('UA1'));
      act(() => vi.advanceTimersByTime(3000));
      await flush();
      expect(links(document)).toEqual([day('landed-toast')]);
    });
  }
});

describe('the ⓘ menu, the amounts and About', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  const mountShell = () =>
    render(
      <TooltipProvider>
        <PrefsProvider>
          <UiProvider>
            <Probe />
            <Header onOpenWatch={() => {}} watchOpen={false} onOpenHelp={() => {}} />
            <MobileNav tab="live" onSelect={() => {}} />
            <SupportSheet />
            <DisclaimerDialog />
          </UiProvider>
        </PrefsProvider>
      </TooltipProvider>,
    );
  /** The phone's icon or the desktop's control, both "Donate"; jsdom shows both (a browser one). */
  const control = (phone: boolean) =>
    screen.getAllByRole('button', { name: DONATE_LABEL }).find((b) => b.className.split(/\s+/).includes('md:hidden') === phone)!;

  for (const s of STATES) {
    it(`ⓘ menu, ${s.name}: "Donate" on the any-amount link`, async () => {
      statusBody = s.body;
      render(<UiProvider><LegalMenu /></UiProvider>);
      fireEvent.click(screen.getByText('ⓘ'));
      await flush();
      expect(links(document)).toEqual([anyAmount('legal-menu')]);
    });
    it(`phone sheet, ${s.name}: every amount on its own link`, async () => {
      statusBody = s.body;
      mountShell();
      fireEvent.click(control(true));
      await flush();
      expect(links(document.querySelector('[data-slot="sheet-content"]')!)).toEqual(ladder('mobile-header'));
    });
    it(`More row's sheet, ${s.name}: every amount on its own link`, async () => {
      statusBody = s.body;
      mountShell();
      fireEvent.click(screen.getByRole('button', { name: /^More/ }));
      await flush();
      fireEvent.click(screen.getAllByRole('button', { name: DONATE_LABEL }).find((b) => !b.closest('header'))!);
      await flush();
      expect(links(document.querySelector('[data-slot="sheet-content"]')!)).toEqual(ladder('mobile-more'));
    });
    it(`desktop panel, ${s.name}: every amount on its own link`, async () => {
      statusBody = s.body;
      mountShell();
      fireEvent.click(control(false));
      await flush();
      await tick();
      expect(links(document.querySelector('[data-slot="popover-content"]')!)).toEqual(ladder('desktop-header'));
    });
    it(`About, ${s.name}: "Donate $17", the amounts without the $17, the Wall's "Donate"`, async () => {
      statusBody = s.body;
      mountShell();
      act(() => ui!.setDisclaimerOpen(true));
      await flush();
      const byLabel = new Map(links(document.querySelector('[role="dialog"]')!).map((l) => [l.support, l]));
      expect(byLabel.get('about')).toEqual(day('about'));
      for (const l of ladder('about', [5, 10, 100])) expect(byLabel.get(l.support)).toEqual(l);
      expect(byLabel.has('about-17')).toBe(false);
      expect(byLabel.get('about-wall')).toEqual(anyAmount('about-wall'));
    });
  }
});
