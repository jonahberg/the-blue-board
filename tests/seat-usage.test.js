// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { installAtlas } from '../src/scripts/seat-atlas.js';

it('records only explicit seat decisions with bounded action, tool and cabin labels', () => {
  const page = new DOMParser().parseFromString(readFileSync('dist/fleet/787-9-dreamliner.html','utf8'), 'text/html');
  const root = document.importNode(page.querySelector('[data-seat-atlas]'), true);
  document.body.append(root);
  const send = vi.fn();
  vi.stubGlobal('va',send);
  try {
    installAtlas(root);
    expect(send).not.toHaveBeenCalled();
    root.querySelector('[data-do=cabin][value=E]').click();
    root.querySelector('[data-do=seat][aria-pressed=true]').click();
    root.querySelector('[data-do=mode][value="Seat Finder"]').click();
    expect(send.mock.calls.map(([, event]) => event.data.action)).toEqual(['cabin','select','mode']);
    expect(send.mock.calls[1][1]).toEqual({name:'seat_map',data:{action:'select',mode:'explore',cabin:'Economy Plus'}});
    expect(send.mock.calls[2][1].data.mode).toBe('finder');
  } finally { vi.unstubAllGlobals(); root.remove(); }
});
