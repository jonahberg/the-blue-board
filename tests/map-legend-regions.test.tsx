// @vitest-environment jsdom
/**
 * v1.14.0 Live-map chrome: the map key and the region chooser.
 *
 *  - The key's swatches are the markers' own fills and sizes (PLANE_LEGEND), it starts closed
 *    below md so it never covers a phone's map, and open from md up.
 *  - The region menu lists every preset, re-picking the checked region still asks for a move
 *    (a recentre after panning away), and a touch only opens it on click — never on the
 *    pointerdown that starts a sideways swipe of the toolbar.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RegionMenu } from '../src/app/views/live/MapControls';
import { MapLegend } from '../src/app/views/live/MapLegend';
import { MAP_REGIONS } from '../src/lib/map-regions.js';
import { HUB_RING, PLANE_COLORS, PLANE_LEGEND } from '../src/lib/plane-icon.js';

function stubWidth(px: number) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    return {
      matches: min ? px >= Number(min[1]) : false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    };
  }) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  cleanup();
  // @ts-expect-error — jsdom has no matchMedia by default; restore that.
  delete window.matchMedia;
});

describe('MapLegend', () => {
  it('starts closed on a phone: only the Key button shows, 36 px with a 44 px hit box', () => {
    stubWidth(390);
    render(<MapLegend longhaulLayer={false} starlinkLayer />);
    const button = screen.getByRole('button', { name: 'Key' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    // 36 px drawn, and an `after:` box 4 px past the border on every side: 44 × 44 to a finger.
    const classes = button.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['relative', 'h-9', 'min-w-9', 'after:absolute', 'after:-inset-[5px]']));
    expect(classes).toContain('pointer-fine:md:after:hidden');
    const panel = document.getElementById(button.getAttribute('aria-controls')!);
    expect(panel).not.toBeNull();
    expect(panel!.hidden).toBe(true);
  });

  it('opens and closes on tap', () => {
    stubWidth(390);
    render(<MapLegend longhaulLayer={false} starlinkLayer />);
    fireEvent.click(screen.getByRole('button', { name: 'Key' }));
    const hide = screen.getByRole('button', { name: 'Hide key' });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('group', { name: 'Map key' }).hidden).toBe(false);
    fireEvent.click(hide);
    expect(screen.getByRole('button', { name: 'Key' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('starts open from md up', () => {
    stubWidth(1280);
    render(<MapLegend longhaulLayer starlinkLayer />);
    expect(screen.getByRole('group', { name: 'Map key' }).hidden).toBe(false);
    expect(screen.getByRole('button', { name: 'Hide key' })).toBeTruthy();
  });

  it('draws each swatch with the exact fill and size the marker uses', () => {
    stubWidth(1280);
    const { container } = render(<MapLegend longhaulLayer starlinkLayer />);
    const items = container.querySelectorAll('[data-legend]');
    expect(items).toHaveLength(PLANE_LEGEND.length);
    for (const row of PLANE_LEGEND) {
      const item = container.querySelector(`[data-legend="${row.id}"]`)!;
      expect(item.textContent).toBe(row.label);
      const icon = item.querySelector('img')!;
      expect(icon.getAttribute('src')).toBe(row.src);
      expect(decodeURIComponent(row.src)).toContain(row.fill);
      expect(Number(icon.getAttribute('width'))).toBe(row.size);
      expect(Number(icon.getAttribute('height'))).toBe(row.size);
    }
    const express = container.querySelector('[data-legend="express"] img')!;
    expect(decodeURIComponent(express.getAttribute('src')!)).toContain(PLANE_COLORS.express);
    // With the Starlink highlight on, size is the Express cue that survives violet, and the key
    // says so in words.
    expect(screen.getByText('Smallest jets = United Express')).toBeTruthy();
  });

  it('by default (no highlights) is mainline vs Express, with no size footnote', () => {
    stubWidth(1280);
    const { container } = render(<MapLegend longhaulLayer={false} starlinkLayer={false} />);
    const ids = [...container.querySelectorAll('[data-legend]')].map((el) => el.getAttribute('data-legend'));
    expect(ids).toEqual(['watched', 'express', 'airborne', 'ground']);
    expect(screen.queryByText('Smallest jets = United Express')).toBeNull();
  });

  it('adds a highlight row only while that highlight is on', () => {
    stubWidth(1280);
    const { container } = render(<MapLegend longhaulLayer={false} starlinkLayer />);
    const ids = [...container.querySelectorAll('[data-legend]')].map((el) => el.getAttribute('data-legend'));
    expect(ids).toEqual(['watched', 'starlink', 'express', 'airborne', 'ground']);
  });

  it('names the hub ring while the Hubs layer is on, drawn in the ring’s own style', () => {
    stubWidth(1280);
    const { container } = render(<MapLegend longhaulLayer={false} starlinkLayer={false} hubsLayer />);
    const ids = [...container.querySelectorAll('[data-legend]')].map((el) => el.getAttribute('data-legend'));
    expect(ids).toEqual(['watched', 'express', 'airborne', 'ground', 'hub']);
    const hub = container.querySelector('[data-legend="hub"]')!;
    expect(hub.textContent).toBe('United hub');
    const circle = hub.querySelector('circle')!;
    expect(circle.getAttribute('stroke')).toBe(HUB_RING.color);
    expect(circle.getAttribute('fill')).toBe(HUB_RING.fillColor);
    expect(Number(circle.getAttribute('fill-opacity'))).toBe(HUB_RING.fillOpacity);
  });

  it('leaves the hub row out with the Hubs layer off', () => {
    stubWidth(1280);
    const { container } = render(<MapLegend longhaulLayer={false} starlinkLayer={false} hubsLayer={false} />);
    expect(container.querySelector('[data-legend="hub"]')).toBeNull();
  });

  it('leaves out long-haul and Starlink with both highlights off', () => {
    stubWidth(1280);
    const { container } = render(<MapLegend longhaulLayer={false} starlinkLayer={false} />);
    const ids = [...container.querySelectorAll('[data-legend]')].map((el) => el.getAttribute('data-legend'));
    expect(ids).toEqual(['watched', 'express', 'airborne', 'ground']);
  });
});

function trigger() {
  return screen.getByRole('button', { name: /Map region/ });
}

describe('RegionMenu', () => {
  it('names the current region in the trigger', () => {
    render(<RegionMenu region="oceania" onRegion={() => {}} />);
    expect(trigger().textContent).toContain('Oceania');
    cleanup();
    render(<RegionMenu region="pacific" onRegion={() => {}} />);
    expect(trigger().textContent).toContain('Pacific');
  });

  it('falls back to the US for an unknown region id (edge case)', () => {
    render(<RegionMenu region="atlantis" onRegion={() => {}} />);
    expect(trigger().textContent).toContain('US');
  });

  it('opens from the keyboard and lists every preset with the current one checked', async () => {
    render(<RegionMenu region="europe" onRegion={() => {}} />);
    await act(async () => {
      fireEvent.keyDown(trigger(), { key: 'Enter' });
    });
    const menu = screen.getByRole('menu');
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items.map((item) => item.textContent)).toEqual(MAP_REGIONS.map((region) => region.label));
    const checked = items.filter((item) => item.getAttribute('aria-checked') === 'true');
    expect(checked.map((item) => item.textContent)).toEqual(['Atlantic & Europe']);
  });

  it('asks for a move on every pick — including the region already checked', async () => {
    const onRegion = vi.fn();
    render(<RegionMenu region="europe" onRegion={onRegion} />);
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        fireEvent.keyDown(trigger(), { key: 'Enter' });
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('menuitemradio', { name: 'Atlantic & Europe' }));
      });
    }
    expect(onRegion).toHaveBeenCalledTimes(2);
    expect(onRegion).toHaveBeenNthCalledWith(2, 'europe');
  });

  it('does not open on a touch pointerdown (a toolbar swipe), only on the tap’s click', async () => {
    render(<RegionMenu region="us" onRegion={() => {}} />);
    await act(async () => {
      fireEvent.pointerDown(trigger(), { pointerType: 'touch', button: 0 });
    });
    expect(screen.queryByRole('menu')).toBeNull();
    await act(async () => {
      fireEvent.pointerUp(trigger(), { pointerType: 'touch', button: 0 });
      fireEvent.click(trigger());
    });
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('keeps press-to-open for a mouse', async () => {
    render(<RegionMenu region="us" onRegion={() => {}} />);
    await act(async () => {
      fireEvent.pointerDown(trigger(), { pointerType: 'mouse', button: 0 });
    });
    expect(screen.getByRole('menu')).toBeTruthy();
  });
});

it('keeps a radar failure visible even with the key closed and decodes hub categories when opened', () => {
  stubWidth(390);
  const { rerender } = render(<MapLegend longhaulLayer={false} starlinkLayer={false} hubsLayer weather="unavailable" />);
  expect(screen.getByText('Radar incomplete')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Key' }));
  for (const code of ['VFR', 'MVFR', 'IFR', 'LIFR']) expect(screen.getByText(code)).toBeTruthy();
  rerender(<MapLegend longhaulLayer={false} starlinkLayer={false} hubsLayer weather="ready" />);
  expect(screen.queryByText('Radar incomplete')).toBeNull();
  expect(screen.getByText('U.S. radar')).toBeTruthy();
  rerender(<MapLegend longhaulLayer={false} starlinkLayer={false} hubsLayer />);
  expect(screen.queryByText('U.S. radar')).toBeNull();
  expect(screen.queryByText('IFR')).toBeNull();
});
