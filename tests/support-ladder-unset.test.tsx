// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/support-link.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/support-link.js')>();
  const NONE = Object.freeze({ 5: null, 10: null, 17: null, 100: null });
  return {
    ...real,
    SUPPORT_AMOUNT_LINKS: NONE,
    supportAmountUrl: (amount: number, placement: string, opts: { medium?: 'site' | 'email' | 'github'; links?: Record<number, string | null> } = {}) =>
      real.supportAmountUrl(amount, placement, { ...opts, links: opts.links ?? NONE }),
  };
});

import { SupportAmounts } from '../src/app/features/SupportAmounts';
import { DONATE_LABEL, donationHref, donationLabel, supportLadder } from '../src/lib/donations.js';
import { supportUrl } from '../src/lib/support-link.js';

afterEach(cleanup);

describe('no fixed-amount links set', () => {
  it('the lib offers no ladder, and the donation button says "Donate" on the any-amount link', () => {
    expect(supportLadder('about')).toBeNull();
    expect(donationLabel()).toBe(DONATE_LABEL);
    expect(donationHref('about')).toBe(supportUrl('about'));
  });

  it('shows one custom amount link with the correct placement', () => {
    render(<SupportAmounts placement="mobile-header" Title={({ children }) => <h2>{children}</h2>} Core={({ children }) => <p>{children}</p>} />);
    const link = screen.getByRole('link', { name: DONATE_LABEL });
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(link.getAttribute('data-support')).toBe('mobile-header-other');
    expect(link.getAttribute('href')).toBe(supportUrl('mobile-header-other'));
    expect(document.querySelector('[data-support-ladder]')).toBeNull();
  });
});
