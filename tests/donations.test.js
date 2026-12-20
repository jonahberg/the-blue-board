import { describe, expect, it } from 'vitest';
import {
  ASK_LINE, SUGGESTED_DONATION_USD, SUGGESTED_DONATION_LABEL, DONATE_LABEL, OTHER_AMOUNT_LABEL, aboutLadder,
  amountLabel, donationHref, donationLabel, flightPageSupportCopy, supportLadder, supportStripCopy,
} from '../src/lib/donations.js';
import { SUPPORT_AMOUNTS, SUPPORT_AMOUNT_LINKS, supportAmountUrl, supportUrl } from '../src/lib/support-link.js';
import { personalCountLine } from '../src/lib/usage-count.js';

describe('donation links', () => {
  it('the donation button: "Donate $17" on the fixed $17 link, labelled with its placement, in every state', () => {
    expect(donationLabel()).toBe(SUGGESTED_DONATION_LABEL);
    const day = new URL(donationHref('about'));
    expect(day.origin + day.pathname).toBe(SUPPORT_AMOUNT_LINKS[17]);
    expect(day.searchParams.get('utm_content')).toBe('about');
    expect(day.searchParams.get('client_reference_id')).toBe('about');
    expect(donationHref('about')).toBe(supportAmountUrl(17, 'about'));
    expect(donationHref('deep-use-prompt')).toBe(supportAmountUrl(17, 'deep-use-prompt'));
  });

  it('only if the $17 link were unset: "Donate", on the any-amount link', () => {
    const links = { ...SUPPORT_AMOUNT_LINKS, 17: null };
    expect(donationLabel({ links })).toBe(DONATE_LABEL);
    expect(donationHref('about', { links })).toBe(supportUrl('about'));
  });

  it('strip: the sentence and the donation button', () => {
    expect(supportStripCopy()).toEqual({ lead: null, text: ASK_LINE, button: SUGGESTED_DONATION_LABEL });
  });

  it("strip: leads with the visitor's own count only from five flights up", () => {
    expect(supportStripCopy({ flightsThisMonth: 4 }).lead).toBeNull();
    expect(supportStripCopy({ flightsThisMonth: 23 }).lead).toBe(personalCountLine(23));
  });

  it('flight page: the sentence and the donation button', () => {
    expect(flightPageSupportCopy()).toEqual({ text: ASK_LINE, link: SUGGESTED_DONATION_LABEL });
  });

});

describe('the amount ladder', () => {
  it('words each amount as its plain sum', () => {
    expect(SUPPORT_AMOUNTS.map(amountLabel)).toEqual(SUPPORT_AMOUNTS.map((a) => `$${a}`));
  });

  it('lists every amount that has a link, smallest first, each with its own label, then "Other amount"', () => {
    const ladder = supportLadder('fleet-end', { other: 'fleet-end' });
    expect(ladder.amounts.map((a) => [a.text, a.placement])).toEqual(SUPPORT_AMOUNTS.map((a) => [amountLabel(a), `fleet-end-${a}`]));
    for (const step of ladder.amounts) {
      expect(step.href).toBe(supportAmountUrl(step.amount, step.placement));
      const url = new URL(step.href);
      expect(url.origin + url.pathname).toBe(SUPPORT_AMOUNT_LINKS[step.amount]);
      expect(url.searchParams.get('utm_content')).toBe(step.placement);
      expect(url.searchParams.get('client_reference_id')).toBe(step.placement);
    }
    expect(ladder.other).toEqual({ text: OTHER_AMOUNT_LABEL, placement: 'fleet-end', href: supportUrl('fleet-end') });
    expect(supportLadder('about').other.placement).toBe('about-other');
  });

  it('marks the suggested amount primary, and leaves out what it is told to', () => {
    const ladder = supportLadder('fleet-end', { other: 'fleet-end' });
    expect(ladder.amounts.filter((a) => a.primary).map((a) => a.amount)).toEqual([SUGGESTED_DONATION_USD]);
    expect(supportLadder('about', { without: [17] }).amounts.map((a) => a.amount)).toEqual([5, 10, 100]);
  });

  it('About: the $17 is its "Donate $17" button, so the ladder under it leaves the $17 out, in every state', () => {
    expect(aboutLadder().amounts.map((a) => [a.text, a.placement])).toEqual([5, 10, 100].map((a) => [amountLabel(a), `about-${a}`]));
    expect(aboutLadder().other.placement).toBe('about-other');
    expect(aboutLadder({ links: { 5: null, 10: null, 17: 'https://buy.stripe.com/x', 100: null } })).toBeNull();
  });

  it('leaves out an amount with no link, and is null when none has one', () => {
    const some = supportLadder('about', { links: { 5: null, 10: null, 17: 'https://buy.stripe.com/test17', 100: '' } });
    expect(some.amounts.map((a) => a.amount)).toEqual([17]);
    expect(supportLadder('about', { links: { 5: null, 10: null, 17: null, 100: null } })).toBeNull();
    expect(supportLadder('about', { links: {} })).toBeNull();
  });
});
