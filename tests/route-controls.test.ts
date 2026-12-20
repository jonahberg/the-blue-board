// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setupRouteSearch } from '../src/scripts/route-search';
import { initLayovers } from '../src/scripts/compare-layovers';

const built = existsSync('dist/routes.html');
if (!built && process.env.CI) throw new Error('Build the route pages before testing.');
const get = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const field = (key: string) => get<HTMLInputElement>('[name="' + key + '"]');
const click = () => get('[data-compare]').click();
function render(page: string) {
  const parsed = new DOMParser().parseFromString(readFileSync('dist/' + page + '.html', 'utf8'), 'text/html');
  document.body.replaceChildren(document.adoptNode(parsed.querySelector('main')!));
}
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
});
describe.skipIf(!built)('built route controls', () => {
  it('normalizes a deep link, reverses direction and clears stale links while editing', () => {
    render('routes');
    history.replaceState(null, '', '/routes?from=ord&to=lga');
    const listener = vi.fn();
    const va = vi.fn();
    vi.stubGlobal('va', va);
    window.addEventListener('bb:route', listener);
    setupRouteSearch(get('#route-search'));
    expect(get<HTMLAnchorElement>('#guide-shortcut').pathname).toBe('/routes/ord-lga');
    expect(va).not.toHaveBeenCalled();
    get('#swap-airports').click();
    expect(location.search).toBe('?from=LGA&to=ORD');
    expect(get<HTMLAnchorElement>('#guide-shortcut').pathname).toBe('/routes/lga-ord');
    field('from').value = '';
    field('from').dispatchEvent(new Event('input', {bubbles:true}));
    expect(get('#guide-shortcut').hidden).toBe(true);
    expect(listener.mock.lastCall?.[0].detail.from).toBe('');
    field('from').value = 'ord';
    click();
    expect(get('#route-error').textContent).toMatch(/different/);
    field('from').value = 'sfo';
    field('from').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    expect(location.search).toBe('?from=SFO&to=ORD');
    history.replaceState(null, '', '/routes?from=ord&to=%3Cscript%3E');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(field('to').value).toBe('');
    expect(get('#guide-shortcut').hasAttribute('href')).toBe(false);
    // Only a valid swap and the keyboard submission count. No restore, invalid input or Back.
    expect(va).toHaveBeenCalledTimes(2);
    expect(va).toHaveBeenCalledWith('event', {name:'feature_used',data:{feature:'route_compare',action:'submit',surface:'route_page'}});
    window.removeEventListener('bb:route', listener);
  });
  it('reuses the same four legs after time edits and exposes partial coverage without picking a winner', async () => {
    render('routes/compare');
    const fetcher = vi.fn(async (url:string) => {
      const params = new URL(url, location.href).searchParams;
      const from = params.get('from'), to = params.get('to');
      return {ok:to !== 'SEA', json:async()=>({from,to,rows:[],start:'2026-11-22',end:'2026-12-19'})};
    });
    vi.stubGlobal('fetch',fetcher);
    initLayovers(get('#layover-pair'));
    const va = vi.fn();
    vi.stubGlobal('va', va);
    const result = get('#compare-result');
    expect(fetcher).not.toHaveBeenCalled();
    click();
    await vi.waitFor(()=>expect(result.hidden).toBe(false));
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(va.mock.calls.map(([, event]) => event.data.action)).toEqual(['submit', 'results']);
    field('minutes-a').value = '120';
    field('minutes-a').dispatchEvent(new Event('input',{bubbles:true}));
    expect(result.hidden).toBe(true);
    click();
    expect(get('#compare-facts').textContent).toContain('120 min');
    expect(fetcher).toHaveBeenCalledTimes(4);
    field('to').value = 'SEA';
    click();
    await vi.waitFor(()=>expect(get('#compare-notice').textContent).toMatch(/ORD–SEA, DEN–SEA/));
    expect(get('#compare-heading').textContent).toMatch(/ORD or DEN/);
  });
  it('aborts pending work on edit and ignores stale responses', async () => {
    render('routes/compare');
    const fetcher = vi.fn(async (_url:string,_opts:RequestInit) => ({ok:false}));
    vi.stubGlobal('fetch',fetcher);
    initLayovers(get('#layover-pair'));
    click();
    field('to').dispatchEvent(new Event('input',{bubbles:true}));
    expect(fetcher.mock.calls[0][1].signal?.aborted).toBe(true);
    await new Promise(resolve=>setTimeout(resolve, 0));
    expect(get('#compare-result').hidden).toBe(true);
    expect(get('#compare-notice').textContent).toBe('');
  });
});
