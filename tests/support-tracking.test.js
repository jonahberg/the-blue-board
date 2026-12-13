// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

import { supportUrl } from '../src/lib/support-link.js';
import { track } from '../src/lib/track.js';
import {
  SUPPORT_CLICK_EVENT,
  SUPPORT_OPEN_EVENT,
  installSupportClickTracking,
  isSupportUrl,
  supportPlacement,
  trackSupportOpen,
} from '../src/lib/support-tracking.js';

describe('track — Vercel Web Analytics custom events via the script tag', () => {
  it('calls va as a FUNCTION with the event payload (the script has no va.track)', () => {
    const va = vi.fn();
    track('support_click', { from: 'footer' }, { va });
    expect(va).toHaveBeenCalledWith('event', { name: 'support_click', data: { from: 'footer' } });
  });

  it('omits data when none is given', () => {
    const va = vi.fn();
    track('ping', undefined, { va });
    expect(va).toHaveBeenCalledWith('event', { name: 'ping' });
  });

  it('queues into vaq when the deferred script has not loaded yet', () => {
    const win = {};
    track('support_click', { from: 'about' }, win);
    expect(typeof win.va).toBe('function');
    expect(win.vaq).toHaveLength(1);
    expect(Array.from(win.vaq[0])).toEqual(['event', { name: 'support_click', data: { from: 'about' } }]);
  });

  it('regression: the old object-with-.track shape is not what it relies on', () => {
    // Before the fix the dashboard called window.va.track(); with the script, va is a function
    // and .track is undefined, so every event vanished. A function va must receive the call.
    const va = Object.assign(vi.fn(), { track: vi.fn() });
    track('news_banner_click', { slug: 'x' }, { va });
    expect(va).toHaveBeenCalledTimes(1);
    expect(va.track).not.toHaveBeenCalled();
  });

  it('never throws, whatever window looks like', () => {
    expect(() => track('x', undefined, undefined)).not.toThrow();
    expect(() => track('x', undefined, { va: () => { throw new Error('boom'); } })).not.toThrow();
    expect(() => track('', undefined, { va: vi.fn() })).not.toThrow();
  });
});

describe('support click tracking', () => {
  it('recognises the Stripe donation link and nothing that merely looks like one', () => {
    expect(isSupportUrl(supportUrl('footer'))).toBe(true);
    expect(isSupportUrl('https://buy.stripe.com/cNidR80z90krbKi4gggEg05')).toBe(true);
    expect(isSupportUrl('https://buy.stripe.com.evil.example/cNidR80z90krbKi4gggEg05')).toBe(false);
    expect(isSupportUrl('https://notbuy.stripe.com/x')).toBe(false);
    expect(isSupportUrl('https://stripe.com/')).toBe(false);
  });

  it('still recognises Buy Me a Coffee URLs (monthly memberships stay there)', () => {
    expect(isSupportUrl('https://buymeacoffee.com/notjbg')).toBe(true);
    expect(isSupportUrl('https://www.buymeacoffee.com/notjbg/membership')).toBe(true);
    expect(isSupportUrl('https://buymeacoffee.com.evil.example/notjbg')).toBe(false);
    expect(isSupportUrl('https://notbuymeacoffee.com/')).toBe(false);
    expect(isSupportUrl('/fleet')).toBe(false);
    expect(isSupportUrl('not a url')).toBe(false);
  });

  it('labels a click by data-support, falling back to "other"', () => {
    const a = document.createElement('a');
    a.href = supportUrl('footer');
    expect(supportPlacement(a)).toBe('other');
    a.setAttribute('data-support', 'footer');
    expect(supportPlacement(a)).toBe('footer');
    const other = document.createElement('a');
    other.href = 'https://github.com/jonahberg/the-blue-board';
    other.setAttribute('data-support', 'footer');
    expect(supportPlacement(other)).toBeNull();
    expect(supportPlacement(null)).toBeNull();
  });

  it('sends one event per support click, including clicks on a child of the link', () => {
    document.body.innerHTML = `
      <a id="donate" href="${supportUrl('landed-toast')}" data-support="landed-toast"><span id="inner">Donate</span></a>
      <a id="member" href="https://buymeacoffee.com/notjbg/membership" data-support="about-membership">Member</a>
      <a id="gh" href="https://github.com/jonahberg/the-blue-board">GitHub</a>`;
    const send = vi.fn();
    installSupportClickTracking(document, send);
    installSupportClickTracking(document, send); // idempotent: a second install must not double-count

    const prevent = (e) => e.preventDefault(); // jsdom would otherwise try to navigate
    document.addEventListener('click', prevent);
    document.getElementById('inner').click();
    document.getElementById('member').click();
    document.getElementById('gh').click();
    document.removeEventListener('click', prevent);

    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(1, SUPPORT_CLICK_EVENT, { from: 'landed-toast' });
    expect(send).toHaveBeenNthCalledWith(2, SUPPORT_CLICK_EVENT, { from: 'about-membership' });
  });

  it('counts a middle-click on a support link (a new tab), never a right-click (a menu)', () => {
    // A document of its own: the install above marked the shared one, so a second install on it
    // would be a no-op and this test would see nothing for the wrong reason.
    const doc = document.implementation.createHTMLDocument('support');
    doc.body.innerHTML = `<a id="donate" href="${supportUrl('footer')}" data-support="footer"><span id="inner">Donate</span></a>`;
    const send = vi.fn();
    installSupportClickTracking(doc, send);
    const inner = doc.getElementById('inner');

    inner.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2 }));
    expect(send).not.toHaveBeenCalled();

    inner.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(SUPPORT_CLICK_EVENT, { from: 'footer' });

    // A left click counts as before.
    inner.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('trackSupportOpen — opening the phone\'s "Cover a day" sheet (Nov 22 2026)', () => {
  it('sends support_open with the opener\'s label and nothing else', () => {
    expect(SUPPORT_OPEN_EVENT).toBe('support_open');
    const send = vi.fn();
    trackSupportOpen('mobile-header', send);
    trackSupportOpen('  mobile-more  ', send);
    expect(send.mock.calls).toEqual([
      ['support_open', { from: 'mobile-header' }],
      ['support_open', { from: 'mobile-more' }],
    ]);
  });

  it('labels a missing opener "other" and caps the label at 40 characters, like a placement', () => {
    const send = vi.fn();
    trackSupportOpen('', send);
    trackSupportOpen('x'.repeat(60), send);
    expect(send.mock.calls[0][1]).toEqual({ from: 'other' });
    expect(send.mock.calls[1][1].from).toHaveLength(40);
  });
});
