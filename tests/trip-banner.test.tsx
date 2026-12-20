// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TripAlertProvider, TripBanner, usePublishTripAlert } from '../src/app/state/trip-alert';

const ui = vi.hoisted(() => ({ tab: 'live', setTab: vi.fn(), announce: vi.fn() }));
vi.mock('../src/app/state/ui', () => ({ useUi: () => ui }));
afterEach(cleanup);

it('stays dismissed during refreshes, then returns once on escalation with the right trip', () => {
  const id = 'connection-UA1215-UA786';
  function View({ level }: { level: string }) {
    usePublishTripAlert(level ? { key: id + level, message: 'ORD · ' + level, id } : null);
    return <TripBanner />;
  }
  const show = (level: string) => <TripAlertProvider><View level={level} /></TripAlertProvider>;
  const { rerender } = render(show('Tight'));
  fireEvent.click(screen.getByText('Dismiss'));
  rerender(show('Tight'));
  expect(screen.queryByText('View trip')).toBeNull();
  rerender(show('Very tight'));
  fireEvent.click(screen.getByText('View trip'));
  expect(ui.setTab).toHaveBeenCalledWith('myflight', { scrollTo: id });
  expect(ui.announce).toHaveBeenCalledTimes(2);
  rerender(show(''));
  expect(screen.queryByText('View trip')).toBeNull();
});
