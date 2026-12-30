// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NasText } from '../src/app/views/weather/NasTerm';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const definition = 'Departures to this airport are temporarily held.';

function mount(coarse = false) {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: coarse && media === '(pointer: coarse)', addEventListener() {}, removeEventListener() {},
  }));
  render(<p><NasText parts={[
    { text: 'EWR ' }, { text: 'ground stop', explanation: definition }, { text: ' possible.' },
  ]} /></p>);
  return screen.getByRole('button', { name: 'ground stop' });
}

describe('inline NAS definitions', () => {
  it('preserves the original sentence and renders feed text as text', () => {
    const term = mount();
    expect(term.parentElement?.textContent).toBe('EWR ground stop possible.');
    expect(term.className).toContain('decoration-dotted');
    expect(term.className).toContain('whitespace-normal');
    const { container } = render(<NasText parts={[{ text: '<img src=x>' }]} />);
    expect(container.textContent).toBe('<img src=x>');
    expect(container.children).toHaveLength(0);
  });

  it('explains a term on mouse hover or keyboard focus and dismisses on Escape', async () => {
    const term = mount();
    fireEvent.pointerMove(term, { pointerType: 'mouse' });
    expect((await screen.findByRole('tooltip')).textContent).toContain(definition);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(term);
    expect((await screen.findByRole('tooltip')).id).toBe(term.getAttribute('aria-describedby'));
    fireEvent.blur(term);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('keeps a touch definition anchored without moving focus or blocking page scroll', async () => {
    const term = mount(true);
    expect(term.className).toContain('min-h-11');
    term.focus();
    fireEvent.click(term);
    const bubble = await screen.findByRole('dialog', { name: 'ground stop' });
    expect(bubble.textContent).toBe(definition);
    expect(bubble.className).toContain('80vw');
    expect(term.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(term);
    fireEvent.scroll(window);
    expect(screen.getByRole('dialog')).toBe(bubble);
    fireEvent.click(term);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(term);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(term);
    await screen.findByRole('dialog');
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    fireEvent.click(document.body);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
