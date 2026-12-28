import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { detector, observeLookup, policyMode } from '../api/_traffic-policy.js';
import { count, pageObservation } from '../src/lib/traffic-observation.js';
import { measured, sharePaid } from '../api/_share-paid.js';
import traffic from '../api/ops/traffic.js';

const rpc = vi.hoisted(() => vi.fn(() => ({ abortSignal: async () => ({ data: { counts: [], top: [], costs: [] } }) })));
vi.mock('../api/_schedule-snapshots.js', () => ({ getSupabaseAdmin: async () => ({ rpc }) }));
vi.mock('@vercel/functions', () => ({ waitUntil: () => {} }));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const req = (i, extra={}) => ({headers:{'user-agent':'Chrome/160.0','x-real-ip':'192.0.2.'+i,...extra}});
const auto = {'x-board-context':'automation'};
const mismatch = {'sec-ch-ua':'"Chromium";v="126"'};

describe('additional paid lookup policy', () => {
  it('requires independent evidence and expires the rotating window', () => {
    const check = detector();
    for(let i=0;i<15;i++) expect(check(req(1,auto),'flight-times',0).candidate).toBe(false);
    for(let i=2;i<=4;i++) expect(check(req(i,auto),'flight-times',i).candidate).toBe(false);
    expect(check(req(5,auto),'flight-times',5).candidate).toBe(true);
    expect(check(req(6,auto),'flight-times',90005).candidate).toBe(false);
    expect(check(req(8,mismatch),'flight-times',90006).candidate).toBe(false);
    expect(check(req(10,{...auto,...mismatch}),'schedule').candidate).toBe(false);
    expect(check(req(11,{...auto,...mismatch,'x-board-lookup':'interactive'}),'flight-times').candidate).toBe(false);
  });
  it('defaults to observation, with independent rollbacks and cached answers', () => {
    vi.stubEnv('FR24_CRAWLER_GUARD','on');
    vi.stubEnv('BOARD_TRAFFIC_MODE','');
    const r = req(1,{...auto,...mismatch});
    expect(detector()(r,'flight-times').candidate).toBe(true);
    expect(observeLookup(r,'flight-times',null)).toBe(false);
    vi.stubEnv('BOARD_TRAFFIC_MODE','enforce');
    expect(observeLookup(r,'flight-times',null)).toBe(true);
    expect(observeLookup(r,'flight-times',null,'',true)).toBe(false);
    vi.stubEnv('FR24_CRAWLER_GUARD','off');
    expect(policyMode()).toBe('observe');
  });
  it.each(['Googlebot','bingbot','GPTBot','OAI-SearchBot','ClaudeBot','PerplexityBot'])('keeps %s discovery separate', ua => {
    const headers = new Headers({'user-agent':ua,'referer':'https://www.google.com/search?q=private'});
    for(const path of ['/','/flight/UA929','/fleet','/airports','/sitemap.xml','/llms.txt']) {
      const observation = pageObservation(new URL('https://board.test'+path+'?watch=UA929'), headers);
      expect(['search','ai']).toContain(observation.audience);
      expect(JSON.stringify(observation)).not.toMatch(/private|UA929/);
    }
  });
  it('keeps identifying input out of the counter RPC and handles a failed writer', () => {
    vi.stubEnv('VERCEL_ENV','production');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://db.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','fake');
    const send = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', send);
    count('home','unknown','internal','sensitive query');
    expect(JSON.parse(send.mock.calls[0][1].body)).toStrictEqual({
      p_surface:'home',p_audience:'unknown',p_signal:'internal',p_subject:'',p_credits:0,
    });
    vi.stubEnv('VERCEL_ENV','preview');
    count('home','unknown','internal');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('concurrent paid work', () => {
  it('shares a single job per key and cleans up on success and rejection', async () => {
    vi.stubEnv('FR24_SUMMARY_LIMIT_MODE','count');
    const work = vi.fn(async()=>({credits:2}));
    const job = key=>sharePaid('flight-times',key,work);
    await Promise.all([...Array.from({length:50},()=>job('UA1:ORD')),job('UA1:EWR')]);
    expect(work).toHaveBeenCalledTimes(2);
    work.mockRejectedValueOnce(new Error('timeout'));
    await expect(job('UA1:ORD')).rejects.toThrow('timeout');
    await job('UA1:ORD');
    expect(work).toHaveBeenCalledTimes(4);
    vi.stubEnv('FR24_SUMMARY_LIMIT_MODE','enforce');
    await Promise.all([job('UA1:ORD'),job('UA1:ORD')]);
    expect(work).toHaveBeenCalledTimes(6);
    expect(measured('flight-times',200,{data:[]})).toBe(1);
    expect(measured('aircraft-history',200,{data:[{},{}]})).toBe(4);
    expect(measured('live-position',200,{data:[{}]})).toBe(8);
    expect(measured('fr24-flight',429)).toBe(0);
  });
});

describe('private report', () => {
  const pass = 'a'.repeat(43);
  async function ask(password, accept='application/json', url=undefined, ip='192.0.2.28') {
    const headers = {accept,'x-real-ip':ip,authorization:'Basic '+Buffer.from('board:'+password).toString('base64')};
    const res = { headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},
      end(){},send(s){this.body=s;},json(s){this.body=s;} };
    await traffic({headers, url, method:'GET', query:{hours:'999999'}},res);
    return res;
  }
  it('limits before validation and never reads the report when throttled', async () => {
    vi.stubEnv('BOARD_TRAFFIC_PASSWORD',pass);
    const attempt = p => ask(p,'application/json',undefined,'192.0.2.29');
    for (let i=0;i<40;i++) expect((await attempt('incorrect')).code).toBe(401);
    expect((await attempt(pass)).code).toBe(429);
    expect((await attempt('incorrect')).code).toBe(429);
    expect(rpc).not.toHaveBeenCalled();
    expect((await ask(pass)).code).toBe(200);
  });
  it('fails closed, never caches HTML or data, limits the report and excludes offline storage', async () => {
    vi.stubEnv('BOARD_TRAFFIC_PASSWORD','');
    expect((await ask('')).code).toBe(401);
    vi.stubEnv('BOARD_TRAFFIC_PASSWORD',pass);
    const denied=await ask('b'.repeat(43));
    expect(denied.code).toBe(401);
    expect(denied.headers['Cache-Control']).toContain('no-store');
    const shell = await ask(pass,'text/html');
    expect(shell.headers['X-Robots-Tag']).toContain('noindex');
    expect(shell.body).not.toContain(pass);
    expect(rpc).not.toHaveBeenCalled();
    const data = await ask(pass);
    expect(data.code).toBe(200);
    expect(data.headers['Cache-Control']).toContain('no-store');
    expect(rpc).toHaveBeenCalledWith('board_traffic_report',{p_hours:48});
    await ask(pass,'application/json','/api/ops/traffic?hours=24');
    expect(rpc).toHaveBeenLastCalledWith('board_traffic_report',{p_hours:24});
    expect(readFileSync('public/sw.js','utf8')).toContain("if (url.pathname.startsWith('/api/ops/')) return;");
  });
});
