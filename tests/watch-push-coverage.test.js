// The watch panel's sentence about the server's limit (Dec 2026).
//
// The browser keeps up to 20 watched flights (MAX_WATCHED); the server's background alerts follow
// at most 10 (api/push-subscribe.ts MAX_WATCHES). Past 10, "Background alerts on — you'll be
// notified even when this tab is closed" is not true of every flight, so the panel says how many it
// covers and how many are watched. It names no flight: which ten the server holds depends on the
// last list post that reached it, which the tab cannot know (a post can fail).

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { MAX_WATCHED } from '../src/lib/watch-utils.js';
import { PUSH_MAX_WATCHES, backgroundAlertsLimitText } from '../src/lib/watch-push-coverage.js';

const list = (n) => Array.from({ length: n }, (_, i) => ({ flight: `UA${101 + i}`, route: '', status: '', ts: 1 }));

describe('the limits', () => {
  it('the sentence\'s limit is the server\'s own MAX_WATCHES', () => {
    const api = readFileSync(new URL('../api/push-subscribe.ts', import.meta.url), 'utf8');
    const server = Number(/^const MAX_WATCHES = (\d+);$/m.exec(api)?.[1]);
    expect(server).toBe(10);
    expect(PUSH_MAX_WATCHES).toBe(server);
  });

  it('the browser keeps more than the server follows', () => {
    expect(MAX_WATCHED).toBe(20);
    expect(MAX_WATCHED).toBeGreaterThan(PUSH_MAX_WATCHES);
  });
});

describe('backgroundAlertsLimitText', () => {
  it('nothing for 0 or 10 watched flights', () => {
    expect(backgroundAlertsLimitText([])).toBe('');
    expect(backgroundAlertsLimitText(list(10))).toBe('');
  });

  it('11, 12 and 20 watched flights: the limit and the count, no flight named', () => {
    expect(backgroundAlertsLimitText(list(11))).toBe("Background alerts cover up to 10 flights. You're watching 11.");
    expect(backgroundAlertsLimitText(list(12))).toBe("Background alerts cover up to 10 flights. You're watching 12.");
    expect(backgroundAlertsLimitText(list(20))).toBe("Background alerts cover up to 10 flights. You're watching 20.");
  });

  it('nothing for a value that is not a list', () => {
    expect(backgroundAlertsLimitText(null)).toBe('');
    expect(backgroundAlertsLimitText(undefined)).toBe('');
    expect(backgroundAlertsLimitText({ length: 12 })).toBe('');
    expect(backgroundAlertsLimitText('UA101,UA102')).toBe('');
  });
});
