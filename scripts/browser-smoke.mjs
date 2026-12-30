// Run after the Astro build. Playwright fulfills the whole site in memory.
// No local server, credentials, production data or paid lookups are needed.
import { chromium } from 'playwright';
import { shell } from '../api/_traffic-shell.js';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { renderFlightShell } from '../src/lib/flight-page-seo.js';
import { inAirCase, payloadFor, historyRows } from '../tests/fixtures/flight-page-fixtures.js';

const root = resolve('dist');
const origin = 'https://board.test';
const {row, nowSec} = inAirCase();
const now = nowSec * 1000;
const when = min => new Date(now + min * 60000).toISOString();
const history = historyRows(['2026-11-08','2026-11-09','2026-11-10']);
const page929 = renderFlightShell(readFileSync('dist/flight.html','utf8'),'UA929',null,history,'2026-11-11');
assert.ok(page929.ok && page929.html.includes('data-fp-archive'));
const feed = { full_count:1, version:4,
  '3a1b2c':['A1B2C3',39.4,-98,270,35000,450,'2341','F-KORD1','B39M','N37502',nowSec,'ORD','SFO','UA123',0,0,'UAL123',0,'UAL'] };
function times(flight, fresh) {
  const first = flight === 'UA1';
  return { flight, success:true, status:'scheduled', boardUpdatedAt:now - (fresh ? 0 : 60000),
    source:'schedule-cache', origin:{iata:first?'LGA':'ORD',terminal:'1'},
    destination:{iata:first?'ORD':'DEN',terminal:'1'},
    departure:{gate:{scheduled:when(first?60:300)},takeoff:{}},
    arrival:{gate:first && !fresh ? {} : {scheduled:when(first?180:450)},landing:{}} };
}

async function journeys(browser, viewport) {
  const phone = viewport.width < 600;
  const context = await browser.newContext({viewport, hasTouch:phone, isMobile:phone,
    reducedMotion:'reduce', timezoneId:'America/Chicago', serviceWorkers:'block'});
  const repairs = [];
  const mapScripts = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    if (/^\/_astro\/(LiveView|basemap)\..+\.js$/.test(path)) mapScripts.push(path);
    if (path === '/flight/UA929') return route.fulfill({contentType:'text/html; charset=utf-8',body:page929.html});
    if (path === '/api/flight' && url.searchParams.get('ident') === 'UA929')
      return route.fulfill({json:payloadFor(row,{boardAt:nowSec})});
    if (path === '/api/starlink-data' && url.searchParams.get('fields') === 'roster' && route.request().frame().url().endsWith('/starlink'))
      return route.fulfill({json:{aircraft:[{tail:'N76265',fleet:'Mainline'}],syncedAt:when(0)}});
    if (path === '/api/fr24-feed') return route.fulfill({json:feed});
    if (path === '/api/flight-times') {
      const flight = url.searchParams.get('flight');
      const fresh = url.searchParams.get('fresh') === '1';
      if (fresh) repairs.push(Object.fromEntries(url.searchParams));
      if (['UA1','UA2'].includes(flight)) return route.fulfill({json:times(flight,fresh)});
    }
    if (path.startsWith('/api/')) return route.fulfill({status:503,json:{error:'unavailable'}});
    const file = resolve(root,'.'+(path === '/' ? '/index.html' : ['/flight','/hubs','/starlink'].includes(path) ? path+'.html' : path));
    if (file.startsWith(root+sep) && existsSync(file) && !file.endsWith(sep) && /\.\w+$/.test(file))
      return route.fulfill({path:file});
    return route.fulfill({status:404,body:''});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(now);
  await page.addInitScript(() => {
    localStorage.setItem('bb-onboarded','true');
    localStorage.setItem('bb-visited','true');
    // A delayed tip must not change layout between the two map measurements.
    localStorage.setItem('bb_tips_dismissed',String(Date.now()));
  });
  const go = path => page.goto(origin+path,{waitUntil:'domcontentloaded'});
  try {
    await go('/starlink');
    const check = page.getByLabel('United flight or tail number');
    await check.fill('n76265');
    await check.press('Enter');
    await page.locator('#result-detail[href="/?aircraft=N76265"]').waitFor();
    assert.match(await page.locator('#result-title').innerText(), /Starlink listed/);
    await check.fill('UA929');
    await check.press('Enter');
    await page.locator('#result-detail[href="/flight/UA929"]').waitFor();
    assert.match(await page.locator('#result-title').innerText(), /ORD.*LHR/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await go('/hubs');
    await page.locator('[data-hub-select="den"][aria-pressed="false"]').click();
    await page.locator('#map-den:visible').waitFor();
    assert.equal(await page.locator('#map-ord').isVisible(), false);
    await page.locator('[data-hub-select="nrt"]:visible').click();
    await page.locator('#map-nrt:visible').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log(viewport.width,'Starlink lookup and hub map passed');

    await go('/flight');
    await page.locator('[data-flight-page][data-state="lookup"]').waitFor();
    const finder = page.locator('#fp-lookup-input');
    await finder.fill('UA929');
    await finder.press('Enter');
    await page.waitForURL(origin+'/flight/UA929');
    await page.locator('[data-flight-page][data-state="live"]').waitFor();
    assert.match(await page.locator('[data-fp-title]').innerText(),/UA929/);
    assert.match(await page.locator('[data-fp-route]').innerText(),/ORD|Chicago/);
    console.log(viewport.width,'flight lookup passed');

    mapScripts.length = 0;
    await go('/?tab=myflight&section=connection');
    await page.getByLabel('Inbound flight number',{exact:true}).fill('UA1');
    await page.getByLabel('Outbound flight number',{exact:true}).fill('UA2');
    await page.getByRole('button',{name:'Check',exact:true}).click();
    await page.getByText(/120min connection/).first().waitFor();
    assert.equal(repairs.length,1);
    assert.deepEqual(repairs[0],{flight:'UA1',from:'LGA',dep:String(nowSec+3600),officialFallback:'0',fresh:'1'});
    assert.deepEqual(mapScripts, [], 'A direct connection check must not fetch the Live map');
    assert.equal(await page.locator('[data-tab-panel="live"]').count(), 0);
    console.log(viewport.width,'stored connection recovery passed');

    await go('/?tab=live');
    const plane = page.locator('.bb-plane-marker[aria-label^="UA123 "]');
    await plane.waitFor();
    const map = page.locator('.leaflet-container').first();
    const before = await map.boundingBox();
    if (phone) {
      // The header and the two status rows take 44 + 28 + 28 px. Inside
      // Live only the compact trip strip (44 + 12 + 1 px) sits below the map.
      const live = await page.locator('[data-tab-panel="live"]').boundingBox();
      assert.ok(before.y <= 101 && before.width >= viewport.width - 1,
        'Live map lost space above or on the sides');
      assert.ok(live.height - before.height <= 58, 'Live map lost space to an extra row');
    }
    if (phone) await plane.tap(); else await plane.click();
    const selected = page.locator('.bb-plane-marker.bb-plane-selected');
    await selected.waitFor();
    assert.equal(await selected.count(),1);
    assert.equal(await selected.evaluate(el=>getComputedStyle(el,'::after').borderTopStyle),'solid');
    if (phone) {
      const peek = page.locator('[data-slot="sheet-content"][data-peek="true"]');
      const watch = peek.getByRole('button', { name:'Watch', exact:true });
      await watch.tap({trial:true});
      const box = await peek.boundingBox();
      assert.ok(box.height <= viewport.height * 0.40 + 1 && box.y >= viewport.height * 0.60 - 1,
        'Flight preview covered more than the bottom 40% of the screen');
      assert.ok((await watch.boundingBox()).height >= 44, 'Watch must keep its phone touch target');
      const watched = () => page.evaluate(() =>
        JSON.parse(localStorage.getItem('bb_watched_flights') || '[]').map(item => item.flight));
      await watch.tap();
      const undo = peek.getByRole('button', { name:'Watching', exact:true, pressed:true });
      await undo.waitFor();
      assert.deepEqual(await watched(), ['UA123']);
      await undo.tap();
      await watch.waitFor();
      assert.deepEqual(await watched(), []);
      console.log('Mobile map and flight preview', { before, peek:box });
    }
    // A real hit test accounts for both the map bounds and the overlaid sheet.
    await selected.click({trial:true});
    const after = await map.boundingBox();
    assert.ok(after.height >= before.height-1 && after.width >= before.width-1);
    console.log(viewport.width,'map selection passed');

    await go('/?waitlist=1');
    const modal = page.getByRole('dialog',{name:/Stay in the loop/});
    const email = modal.locator('input[type="email"]');
    await email.click();
    assert.ok(await email.evaluate(el => document.activeElement === el));
    const overlay = page.locator('[data-slot="dialog-overlay"]').last();
    const z = locator => locator.evaluate(el=>Number(getComputedStyle(el).zIndex));
    assert.ok(await z(overlay)>50 && await z(modal)>=await z(overlay));
    assert.ok((await modal.boundingBox()).width <= viewport.width);
    await page.keyboard.press('Escape');
    await modal.waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
    console.log(viewport.width,'dialog layering and keyboard dismissal passed');

    await page.route('**/api/nas', route => route.fulfill({json:{active:[],planned:[
      {type:'terminal',event:'AFTER 1500 -SFO GROUND STOP EXPECTED',affectedAirports:['SFO']},
      {type:'enroute',event:'AFTER 1100 -CAPPING/TUNNELING PROBABLE'},
      {type:'enroute',event:'AFTER 0200 -GA TO MIA AND SATS VIA MOGAE ROUTES EXPECTED'},
    ]}}));
    await go('/?tab=weather&section=nas');
    const nas = page.locator('#nas-section');
    const term = nas.getByRole('button',{name:/^tunneling$/i});
    await term.waitFor();
    assert.match(await nas.innerText(), /outlook/i);
    assert.doesNotMatch(await nas.innerText(), /in effect/i);
    assert.ok(await nas.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (phone) await term.tap();
    else await term.hover();
    // Leaflet's persistent hub labels also have the tooltip role.
    const definition = phone ? page.getByRole('dialog',{name:/^tunneling$/i})
      : page.locator('[data-slot="tooltip-content"]').filter({hasText:/descend earlier/i});
    await definition.waitFor();
    assert.match(await definition.textContent(), /descend earlier/i);
    await page.keyboard.press('Escape');
    await definition.waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
    console.log(viewport.width,'NAS glossary and planned ground stop passed');
  } catch (error) {
    console.error(page.url(),errors,(await page.locator('body').innerText()).slice(0,1200));
    throw error;
  } finally { await context.close(); }
}

async function traffic(browser, viewport) {
  const page = await browser.newPage({ viewport });
  try {
    await page.route('**/*', route => {
      const request = route.request();
      const asset = new URL(request.url());
      if (asset.origin === origin && (asset.pathname === '/ops-theme.css' || /^\/_astro\/[\w.-]+\.(css|woff2)$/.test(asset.pathname)))
        return route.fulfill({ path:resolve(root,'.'+asset.pathname) });
      if (request.url() === origin + '/ops-traffic.js')
        return route.fulfill({ path:resolve(root, 'ops-traffic.js'), contentType:'text/javascript' });
      if (!request.url().startsWith(origin + '/api/ops/traffic')) return route.abort();
      if (request.headers().accept !== 'application/json')
        return route.fulfill({ contentType:'text/html', body:shell });
      const asOf = Date.now();
      return route.fulfill({ json:{asOf,hours:48,mode:'observe',enabled:true,guard:true,cap:1500,
        costs:[{feature:'brief',usd:0.02,calls:1}],top:[{subject:'UA929',n:33}],
        counts:[{surface:'flight',bucket:new Date(asOf).toISOString(),audience:'profile',signal:'internal',n:33,credits:0}]} });
    });
    await page.goto(origin + '/api/ops/traffic');
    await page.getByText('UA929',{exact:true}).waitFor({timeout:5000});
    assert.ok(await page.getByText(/Observation only/).isVisible());
    assert.ok(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()));
    await page.evaluate(()=>document.fonts.ready);
    assert.ok(await page.evaluate(()=>[...document.fonts].some(f=>f.family.includes('Geist Mono') && f.status==='loaded')));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.evaluate(()=>localStorage.length),0);
  } finally { await page.close(); }
}

// Exercise the built guide, including the separately loaded comparison module.
// All assets stay on the test origin. No fleet feeds or external pages are fetched.
async function seatMaps(browser, viewport) {
  const phone = viewport.width < 600;
  const page = await browser.newPage({viewport, isMobile:phone,hasTouch:phone,serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(6500);
  await page.route('**/*',route=>{
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    if (path.startsWith('/api/')) return route.fulfill({status:503,json:{}});
    const file = resolve(root,'.'+(path.startsWith('/fleet/')?path+'.html':path));
    if (file.startsWith(root+sep) && existsSync(file) && /\.\w+$/.test(file))
      return route.fulfill({path:file});
    return route.abort();
  });
  try {
    const atlas = page.locator('[data-seat-atlas][data-ready=true]');
    const check = async () => {
      const problems = await atlas.evaluate(el=>{
        const problems=[];
        const plane=el.querySelector('.sa-plane');
        if (plane) {
          const {width,height}=plane.viewBox.baseVal, shape=plane.querySelector('[data-airframe]').getBBox();
          const {a,d}=plane.getScreenCTM();
          // One metre of clearance on all sides. A broken path can render
          // without a JS exception, so check the painted extents, too.
          if (Math.abs(a-d)>.001 || Math.abs(shape.width-width+2)>.04 || Math.abs(shape.height-height+2)>.04 ||
            [...plane.querySelectorAll('[data-row]')].length!==el.querySelector('[data-do=row]').options.length)
            problems.push(['airframe',shape.width,shape.height,width,height,a,d]);
        }
        for (const item of [el,...el.querySelectorAll('button,select,summary,.sa-group,.sa-body')]) {
          const box=item.getBoundingClientRect();
          if (!box.width) continue;
          if (box.left < -1 || box.right>innerWidth+1 || (item.matches('button,select,summary') && (box.width<43.9 || box.height<43.9)))
            problems.push([item.tagName,item.dataset.do,box.x,box.width,box.height]);
        }
        return problems;
      });
      assert.deepEqual(problems,[]);
    };
    for(const slug of ['787-9-dreamliner','737-800','777-200','a321neo']) {
      await page.goto(origin+'/fleet/'+slug,{waitUntil:'domcontentloaded'});
      await atlas.waitFor();
      await check();
      await atlas.locator('[data-do=cabin][value=E]').click();
      await check();
      await atlas.locator('[data-do=mode][value="Seat Finder"]').click();
      await atlas.locator('[data-do=goal][value=Together]').click();
      assert.ok(await atlas.locator('[data-pair]').isVisible());
      await check();
      if(slug==='787-9-dreamliner'){
        await atlas.locator('[data-do=tail]').selectOption('N61101');
        await atlas.locator('[data-do=row]').selectOption('34');
        await atlas.locator('[data-do=seat][value="34L"]').click();
        await atlas.locator('[data-do=mode][value="Swap Check"]').click();
        await atlas.locator('[data-do=compare]').waitFor();
        assert.match(await atlas.locator('.sa-comparison p').innerText(),/34″ → 31″/);
        await check();
        await atlas.locator('[data-do=tail]').selectOption('N71117');
        assert.equal(await atlas.locator('[data-do=seat]').count(),0);
        await atlas.locator('[data-do=clear]').click();
        await atlas.locator('[data-do=seat][aria-pressed=true]').waitFor();
      }
    }
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
}

const browser = await chromium.launch();
try {
  for (const viewport of [{width:390,height:844},{width:1440,height:900}]) {
    await journeys(browser,viewport);
    await traffic(browser,viewport);
    await seatMaps(browser,viewport);
  }
} finally { await browser.close(); }
