import { expect, it, vi } from 'vitest';
import { directory } from '../src/lib/flight-directory.js';
import { addDays } from '../src/lib/flight-page.js';
import handler from '../api/flight-sitemap.ts';

const get = vi.hoisted(()=>vi.fn());
vi.mock('../api/_schedule-snapshots.js',()=>({getSupabaseAdmin:get}));

it('backs off during failure, publishes verified canonical URLs and reuses a good build', async()=>{
  vi.useFakeTimers();
  try {
    const res = {setHeader:vi.fn(), status:vi.fn().mockReturnThis(),send:vi.fn(),end:vi.fn()};
    const req = {method:'GET',headers:{}};
    get.mockResolvedValue(null);
    await handler(req,res);
    expect(res.status).toHaveBeenLastCalledWith(503);
    vi.advanceTimersByTime(61000);
    const today = new Date().toISOString().slice(0,10);
    const from = vi.fn(()=>({
      select(){return this},in(_,ids){this.ids=ids;return this},gte(){return this},lt(){return this},
      limit(){return this},retry(){return this},abortSignal(){
        return Promise.resolve({data:directory.filter(f=>this.ids.includes(f.ident)).flatMap(f=>
          [1,2,3].map(n=>({...f,flight_no:f.ident,service_date:addDays(today,-n),
            outcome:'operated',dep_basis:'gate',sched_dep:500,dep_at:510})))});
      }
    }));
    get.mockResolvedValue({from});
    await handler(req,res);
    expect(res.status).toHaveBeenLastCalledWith(200);
    const xml = res.send.mock.calls[0][0];
    expect(xml.match(/<loc>https:\/\/theblueboard\.co\/flight\/UA\d+<\/loc>/g)).toHaveLength(450);
    await handler(req,res);
    expect(from).toHaveBeenCalledTimes(9);
    get.mockResolvedValue(null);
    vi.advanceTimersByTime(3700_000);
    await handler(req,res);
    expect(res.send).toHaveBeenLastCalledWith(xml);
    vi.advanceTimersByTime(86400_000);
    await handler(req,res);
    expect(res.status).toHaveBeenLastCalledWith(503);
  } finally {vi.useRealTimers()}
});
