// @vitest-environment jsdom
import { lazy, useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AfterFirstOpen from '../src/app/features/AfterFirstOpen';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it('loads only the requested overlay and leaves it mounted to handle close and reopen', async () => {
  const mount = vi.fn();
  const unmount = vi.fn();
  function Dialog({ open }: { open: boolean }) {
    useEffect(() => { mount(); return () => { unmount(); }; }, []);
    return <span>{open ? 'open' : 'closed'}</span>;
  }
  const load = vi.fn(async () => ({ default: Dialog }));
  const unused = vi.fn(async () => ({ default: Dialog }));
  const One = lazy(load);
  const Two = lazy(unused);
  const tree = (open: boolean) => <>
    <AfterFirstOpen open={open} onDismiss={vi.fn()}><One open={open} /></AfterFirstOpen>
    <AfterFirstOpen open={false} onDismiss={vi.fn()}><Two open={false} /></AfterFirstOpen>
  </>;
  const { rerender } = render(tree(false));
  expect(load).not.toHaveBeenCalled();
  await act(async () => rerender(tree(true)));
  expect(screen.getByText('open')).toBeDefined();
  rerender(tree(false));
  expect(screen.getByText('closed')).toBeDefined();
  rerender(tree(true));
  expect(load).toHaveBeenCalledTimes(1);
  expect(mount).toHaveBeenCalledTimes(1);
  expect(unmount).not.toHaveBeenCalled();
  expect(unused).not.toHaveBeenCalled();
});

it('opens directly from the initial address without waiting for a later click', async () => {
  const DeepLink = lazy(async () => ({ default: () => <div>UA1234</div> }));
  await act(async () => { render(<AfterFirstOpen open onDismiss={vi.fn()}><DeepLink /></AfterFirstOpen>); });
  expect(screen.getByText('UA1234')).toBeDefined();
});

it('can dismiss a failed import offline and reload after reconnecting without losing the board', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const reload = vi.fn();
  vi.stubGlobal('location', { ...window.location, reload });
  const Broken = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
  function Board() {
    const [open, setOpen] = useState(true);
    return <>
      <button onClick={() => setOpen(true)}>Open panel</button>
      <AfterFirstOpen open={open} onDismiss={() => setOpen(false)}><Broken /></AfterFirstOpen>
    </>;
  }
  await act(async () => { render(<Board />); });
  expect(screen.getByRole('dialog').textContent).toContain('offline');
  const retry = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Reload page' });
  expect(retry().disabled).toBe(true);
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open panel' }));
  online.mockReturnValue(true);
  fireEvent(window, new Event('online'));
  expect(retry().disabled).toBe(false);
  fireEvent.click(retry());
  expect(reload).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
