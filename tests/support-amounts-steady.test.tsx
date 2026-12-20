// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SupportAmounts } from '../src/app/features/SupportAmounts';
import { ASK_LINE, SUPPORT_SHEET_TITLE } from '../src/lib/donations.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(['desktop-header', 'mobile-header', 'mobile-more'] as const)(
  '%s renders the amounts immediately with no reserved row below them',
  (placement) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { container } = render(
      <SupportAmounts
        placement={placement}
        Title={({ children }) => <h2>{children}</h2>}
        Core={({ children }) => <p>{children}</p>}
      />,
    );
    const ladder = screen.getByRole('link', { name: '$17' }).closest('[data-support-ladder]');
    expect(ladder).not.toBeNull();
    expect([...container.children]).toEqual([
      screen.getByRole('heading', { name: SUPPORT_SHEET_TITLE }),
      screen.getByText(ASK_LINE),
      ladder,
    ]);
    expect(fetch).not.toHaveBeenCalled();
  },
);
