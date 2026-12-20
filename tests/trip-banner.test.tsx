// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TripAlertProvider, TripBanner, usePublishTripAlert } from '../src/app/state/trip-alert';
import { TripBriefs } from '../src/app/views/myflight/TripBriefs';

const ui = vi.hoisted(() => ({ pendingScroll: null as string | null, tab: 'live', setTab: vi.fn(), announce: vi.fn() }));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ui }));
vi.mock('../src/app/state/follow-link', () => ({ useFollowDeepLink: () => () => {} }));
vi.mock('../src/app/state/watch', () => ({ useWatch: () => ({ watched: [] }) }));
vi.mock('../src/app/state/feed', () => ({ useFeed: () => ({ freshness: 'live' }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  ui.tab = 'live';
  ui.pendingScroll = null;
});

it('stays dismissed during refreshes, then returns once on escalation with the right trip', () => {
  const id = 'connection-UA1215-UA786';
  function View({ level }: { level: string }) {
    usePublishTripAlert(level ? { key: id + level, message: 'ORD · ' + level, id } : null);
    return <TripBanner />;
  }
  const show = (level: string) => <TripAlertProvider><View level={level} /></TripAlertProvider>;
  const { rerender } = render(show('Tight'));
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss connection alert' }));
  rerender(show('Tight'));
  expect(screen.queryByText('View trip')).toBeNull();
  rerender(show('Very tight'));
  fireEvent.click(screen.getByText('View trip'));
  expect(ui.setTab).toHaveBeenCalledWith('myflight', { scrollTo: id });
  expect(ui.announce).toHaveBeenCalledTimes(2);
  rerender(show(''));
  expect(screen.queryByText('View trip')).toBeNull();
});

it('shows the layover once, escalates when the gap disappears and reopens the matching backups', () => {
  const now = Date.now();
  const iso = (n: number) => new Date(now + n * 60_000).toISOString();
  function show(gap: number) {
    const conn = {
      hub: 'ORD',
      inbound: { w: { flight: 'UA1215' }, td: {
        origin: { iata: 'ALB' }, destination: { iata: 'ORD' },
        arrival: { gate: { scheduled: iso(10), estimated: iso(60 - gap) } },
      } },
      outbound: { w: { flight: 'UA786' }, td: {
        origin: { iata: 'ORD' }, destination: { iata: 'LGA' }, departure: { gate: { scheduled: iso(60) } },
      } },
    };
    return <TripAlertProvider>
      <TripBanner />
      <TripBriefs connections={[conn]} cards={[]} active={false} minute={Math.floor(now / 60000)} />
    </TripAlertProvider>;
  }
  const { rerender } = render(show(24));
  expect(screen.getByText('UA786 · 24 min layover')).toBeTruthy();
  rerender(show(18));
  expect(screen.getByText('UA786 · 18 min layover')).toBeTruthy();
  expect(ui.announce).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss connection alert' }));
  rerender(show(-4));
  expect(screen.getByText('UA786 due out 4 min before arrival')).toBeTruthy();
  expect(ui.announce).toHaveBeenCalledTimes(2);
  const backups = screen.getByRole('button', { name: 'Backup flights to LGA' });
  fireEvent.click(backups);
  expect(backups.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: /See backups/ }));
  expect(ui.setTab).toHaveBeenCalledWith('myflight', { scrollTo: 'connection-UA1215-UA786-backups' });
  ui.pendingScroll = ui.setTab.mock.calls[0][1].scrollTo;
  ui.tab = 'myflight';
  rerender(show(-4));
  expect(document.getElementById(ui.pendingScroll!)?.getAttribute('aria-expanded')).toBe('true');
  expect(screen.queryByText('See backups')).toBeNull();
});
