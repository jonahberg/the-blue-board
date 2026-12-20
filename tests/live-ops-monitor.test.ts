// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useOpsMonitor } from '../src/app/views/live/useOpsMonitor';

const restore: Array<() => void> = [];
function browserProperty(target: object, key: string, get: () => unknown) {
  const prior = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, get });
  restore.push(() => {
    if (prior) Object.defineProperty(target, key, prior);
    else Reflect.deleteProperty(target, key);
  });
}

function fullscreenBrowser() {
  let element: Element | null = null;
  function change(next: Element | null) {
    element = next;
    document.dispatchEvent(new Event('fullscreenchange'));
  }
  const request = vi.fn(async () => change(document.documentElement));
  const leave = vi.fn(async () => change(null));
  browserProperty(document, 'fullscreenEnabled', () => true);
  browserProperty(document, 'fullscreenElement', () => element);
  browserProperty(document.documentElement, 'requestFullscreen', () => request);
  browserProperty(document, 'exitFullscreen', () => leave);
  return { request, leave, change };
}
const mount = (initialProps = true) => renderHook(useOpsMonitor, { initialProps });
const escape = () => fireEvent.keyDown(window, { key: 'Escape' });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const revert of restore.splice(0)) revert();
  history.replaceState(null, '', '/');
});

it('reads a Live bookmark once, preserves history state and changes only the monitor parameter', () => {
  const va = vi.fn();
  browserProperty(window, 'va', () => va);
  const browser = fullscreenBrowser();
  history.replaceState({ key: 1 }, '', '/?tab=live&hub=ORD&monitor=1#live');
  const length = history.length;
  const { result, rerender } = mount();
  expect(result.current.active).toBe(true);
  expect(result.current.fullscreen).toBe(false);
  expect(browser.request).not.toHaveBeenCalled();
  act(result.current.exit);
  expect(location.search + location.hash).toBe('?tab=live&hub=ORD#live');
  history.replaceState(history.state, '', '/?tab=live&hub=DEN&monitor=1#live');
  rerender(true);
  expect(result.current.active).toBe(false);
  history.replaceState(history.state, '', '/?tab=live&hub=DEN#live');
  act(result.current.enter);
  expect(location.search + location.hash).toBe('?tab=live&hub=DEN&monitor=1#live');
  expect(history.length).toBe(length);
  expect(history.state).toEqual({ key: 1 });
  expect(va.mock.calls).toEqual([['event', { name: 'feature_used', data: {
    feature: 'ops_monitor', action: 'open', surface: 'monitor_link',
  } }]]);
  rerender(false);
  expect(result.current.active).toBe(false);
  expect(location.search + location.hash).toBe('?tab=live&hub=DEN#live');
  rerender(true);
  expect(result.current.active).toBe(false);
});

it('leaves other tabs and ordinary visits alone, even when fullscreen and history are unavailable', () => {
  history.replaceState(null, '', '/?monitor=1#fleet');
  const { result, rerender } = mount(false);
  act(result.current.enter);
  rerender(true);
  expect(result.current.active).toBe(false);
  history.replaceState(null, '', '/');
  vi.spyOn(history, 'replaceState').mockImplementation(() => { throw new Error('blocked'); });
  expect(result.current.available).toBe(false);
  act(result.current.enter);
  act(result.current.toggleFullscreen);
  expect(result.current.active).toBe(true);
  escape();
  expect(result.current.active).toBe(false);
});

it('keeps Escape local to overlays, ignores handled/repeated Escape and releases the next one', () => {
  const { result } = mount();
  act(result.current.enter);
  for (const role of ['dialog', 'alertdialog', 'menu', 'listbox']) {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', role);
    document.body.append(overlay);
    escape();
    overlay.remove();
    expect(result.current.active).toBe(true);
  }
  fireEvent.keyDown(window, { key: 'Escape', repeat: true });
  window.addEventListener('keydown', (event) => event.preventDefault(), { once: true, capture: true });
  escape();
  expect(result.current.active).toBe(true);
  escape();
  expect(result.current.active).toBe(false);
  expect(location.search).toBe('');
});

it('keeps the in-window monitor after denial or native Escape and leaves fullscreen on tab switch', async () => {
  const browser = fullscreenBrowser();
  browser.request.mockRejectedValueOnce(new Error('denied'));
  const { result, rerender } = mount();
  act(result.current.enter);
  await act(async () => result.current.toggleFullscreen());
  expect(result.current).toMatchObject({ active: true, fullscreen: false, available: true });
  await act(async () => result.current.toggleFullscreen());
  expect(result.current.fullscreen).toBe(true);
  escape();
  act(() => browser.change(null));
  expect(result.current).toMatchObject({ active: true, fullscreen: false });
  await act(async () => result.current.toggleFullscreen());
  rerender(false);
  expect(browser.leave).toHaveBeenCalledOnce();
  expect(result.current).toMatchObject({ active: false, fullscreen: false });
});

it('returns a late native grant after unmount and leaves unrelated fullscreen alone', async () => {
  const browser = fullscreenBrowser();
  let grant!: () => void;
  browser.request.mockImplementationOnce(() => new Promise<void>((resolve) => {
    grant = () => { browser.change(document.documentElement); resolve(); };
  }));
  const { result, unmount } = mount();
  act(result.current.enter);
  act(result.current.toggleFullscreen);
  act(result.current.toggleFullscreen);
  expect(browser.request).toHaveBeenCalledOnce();
  unmount();
  expect(location.search).toBe('');
  await act(async () => grant());
  expect(browser.leave).toHaveBeenCalledOnce();
  browser.change(document.body);
  const another = mount();
  act(another.result.current.enter);
  another.unmount();
  expect(browser.leave).toHaveBeenCalledOnce();
});

it('locks only visible native fullscreen, reacquires on return and releases a late lock', async () => {
  fullscreenBrowser();
  let visible = true;
  const release = vi.fn(async () => {});
  const request = vi.fn(async () => ({ release }));
  browserProperty(navigator, 'wakeLock', () => ({ request }));
  browserProperty(document, 'visibilityState', () => visible ? 'visible' : 'hidden');
  const { result } = mount();
  act(result.current.enter);
  expect(request).not.toHaveBeenCalled();
  await act(async () => result.current.toggleFullscreen());
  expect(request).toHaveBeenCalledWith('screen');
  visible = false;
  fireEvent(document, new Event('visibilitychange'));
  expect(release).toHaveBeenCalledOnce();
  visible = true;
  let grant!: () => void;
  request.mockImplementationOnce(() => new Promise((resolve) => {
    grant = () => resolve({ release });
  }));
  fireEvent(document, new Event('visibilitychange'));
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => result.current.toggleFullscreen());
  expect(result.current.fullscreen).toBe(false);
  await act(async () => grant());
  expect(release).toHaveBeenCalledTimes(2);
  fireEvent(document, new Event('visibilitychange'));
  expect(request).toHaveBeenCalledTimes(2);
});
