// Private data stays in the current document. No storage, third-party assets,
// analytics or HTML interpolation. All database values become text nodes.
const stamp = document.getElementById('stamp');
const root = document.getElementById('report');
const fmt = n => Number(n).toLocaleString('en-US');
const time = t => new Date(t).toISOString().slice(5,16).replace('T',' ');
function el(parent, tag, value = '', cls = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = value;
  parent.append(node);
  return node;
}
function panel(parent, name) {
  const box = el(parent, 'section');
  el(box,'h2',name);
  return box;
}
function line(box, name, value) {
  const row = el(box,'div','','line');
  el(row,'span',name);
  el(row,'b',typeof value === 'number' ? fmt(value) : value);
}
function render({ counts, top, costs, units, hours, mode, enabled, asOf, cap, guard }) {
  document.querySelector('a[href="?hours=' + hours + '"]').setAttribute('aria-current','page');
  stamp.textContent = time(asOf) + ' UTC · ' + hours + 'h window · ' + (mode === 'observe' ? 'Observation only' : 'Enforcing') + ' · Original guard ' + (guard ? 'on' : 'off');
  const total = (rows, predicate = () => true, key = 'n') => rows.reduce((a,r) => a + (predicate(r) ? Number(r[key]) : 0),0);
  const pages = counts.filter(r => ['flight','home','content','discovery'].includes(r.surface));
  const upstream = counts.filter(r => r.audience === 'upstream');
  const joins = counts.filter(r => r.audience === 'shared');
  const lookup = counts.filter(r => !['flight','home','content','discovery'].includes(r.surface) && !['upstream','shared'].includes(r.audience));
  const protectedCount = total(lookup,r => r.signal.startsWith('guard-') || r.signal === 'restricted');
  const errors = total(upstream,r => r.signal !== 'ok');
  const activeRisk = total(lookup,r => r.audience === 'active' && (r.signal === 'excluded' || r.signal.startsWith('guard-')));
  const calls = Number(costs.find(r => r.feature === 'fr24-summary')?.calls || 0);
  const issues = [];
  if (!enabled || !counts.length) issues.push('No active observation data. Check the collector before making a policy decision.');
  if (activeRisk) issues.push(fmt(activeRisk) + ' requests with activity hints need review.');
  if (total(upstream,r => r.signal === 'quota' || r.signal === 'throttle')) issues.push('FR24 returned a quota or rate-limit response in this window.');
  if (cap && calls >= cap * .8) issues.push('Summary calls have reached 80% of the configured daily reference.');
  if (errors >= 5 && errors / total(upstream) >= .05) issues.push('Upstream failures exceeded 5%.');
  el(root,'div',issues.join(' ') || 'No alert thresholds reached in the recorded data. ' + (mode === 'observe' ? 'New rules have no effect on responses.' : ''),'note' + (issues.length ? ' warn' : ''));
  const cards = el(root,'div','','grid cards');
  for (const [name,n,sub] of [
    ['Page requests',total(pages),fmt(total(pages,r => r.surface === 'flight')) + ' flight pages'],
    ['Would restrict',total(lookup,r => r.signal === 'would-restrict'),fmt(protectedCount) + ' already limited'],
    ['FR24 requests',total(upstream),fmt(errors) + ' errors or declines'],
    ['Est. credits saved',total(joins,undefined,'credits'),fmt(total(joins)) + ' concurrent joins'],
  ]) {
    const card = el(cards,'article');
    el(card,'div',name,'label'); el(card,'strong',fmt(n)); el(card,'small',sub);
  }
  const chart = panel(root,'Page requests over time');
  const groups = [['Activated','var(--primary)'],['Known profile','var(--color-bb-warn)'],['Named crawler','var(--color-bb-info)'],['Other','var(--chart-2)']];
  const width = hours === 1 ? 900000 : hours === 168 ? 14400000 : 3600000;
  const end = Math.floor(asOf / width) * width;
  const start = Math.floor((Math.floor(asOf/900000)*900000 - hours*3600000 + 900000)/width)*width;
  const bins = new Map();
  for (let i=start;i<=end;i+=width) bins.set(i,[0,0,0,0]);
  for (const r of pages) {
    const bin = bins.get(Math.floor(Date.parse(r.bucket)/width)*width);
    if (bin) bin[r.audience === 'activated' ? 0 : r.audience === 'profile' ? 1 : ['search','ai','other-bot'].includes(r.audience) ? 2 : 3] += Number(r.n);
  }
  const peak = Math.max(1,...[...bins.values()].map(x=>x.reduce((a,b)=>a+b,0)));
  const legend = el(chart,'div','','legend');
  for (const [i,[name,color]] of groups.entries()) el(legend,'b',name+' '+fmt([...bins.values()].reduce((n,x)=>n+x[i],0))).style.setProperty('--ink',color);
  const plot = el(chart,'div','','plot');
  const table = el(chart,'details');
  el(table,'summary','View time intervals');
  for (const [t,values] of bins) {
    const bar = el(plot,'div','','bar');
    const detail = values.map((x,i)=>groups[i][0]+' '+fmt(x)).join(' · ');
    bar.title = time(t)+' UTC · '+detail;
    for (let i=0;i<4;i++) Object.assign(el(bar,'span').style,{height:100*values[i]/peak+'%',background:groups[i][1]});
    line(table,time(t),detail);
  }
  const axis = el(chart,'div','','row');
  el(axis,'small',time(start)); el(axis,'small','UTC · '+width/60000+' min'); el(axis,'small',time(end));
  chart.append(table);
  el(chart,'p','Browser activation suggests interaction. Profile matches and crawler names are unverified. Other includes unknowns and prefetches.');
  const grid = el(root,'div','','grid');
  const ref = panel(grid,'Search & answer engines');
  for (const [name,match] of [
    ['Search crawler requests',r=>r.audience==='search'],['AI crawler requests',r=>r.audience==='ai'],
    ['Search referrals',r=>r.signal==='search-referral'],['AI referrals',r=>r.signal==='ai-referral'],
    ['Sitemap & AI text requests',r=>r.surface==='discovery'],['Watch links',r=>r.signal==='watch-link'],
  ]) line(ref,name,total(pages,match));
  el(ref,'p','Referrals use a short list of known domains. Direct or hidden referrers cannot be attributed.');
  const policy = panel(grid,'Lookup decisions');
  for (const [name,match] of [
    ['Activity or returning Watch',r=>r.audience==='active'],['Rotating addresses',r=>r.signal==='rotation'||r.signal==='guard-burst'],
    ['Prefetch or named crawler',r=>['guard-prefetch','guard-crawler'].includes(r.signal)],
    ['Original guard',r=>r.signal.startsWith('guard-')],['New restrictions applied',r=>r.signal==='restricted'],
    ['Activity conflicts',r=>r.audience==='active' && (r.signal==='excluded'||r.signal.startsWith('guard-'))],
  ]) line(policy,name,total(lookup,match));
  el(policy,'p','Signals can overlap. Investigate activity conflicts before promoting a rule.');
  for (const [name,prefix] of [['Flight numbers · suspected traffic','UA'],['Aircraft · suspected traffic','N']]) {
    const box = panel(grid,name);
    box.classList.add('targets');
    const rows = top.filter(r=>r.subject.startsWith(prefix) && r.n>=2);
    if (!rows.length) el(box,'p','No repeated targets in this window.');
    for (const row of rows) line(box,row.subject,row.n);
  }
  const paid = panel(root,'FR24 usage by feature');
  const summary = el(paid,'table');
  const header = el(summary,'tr');
  for (const s of ['Source','Calls','Cached','Joined','Est. credits']) el(header,'th',s);
  for (const [key,label] of [['flight-times','Flight times'],['aircraft-history','Tail history'],['fr24-flight','Flight lookup'],['live-position','Live position'],['schedule','Schedules']]) {
    const row=el(summary,'tr'), match=r=>r.surface===key;
    el(row,'td',label);
    for (const value of [total(upstream,match),['schedule','live-position'].includes(key)?null:total(lookup,r=>match(r)&&r.signal==='cached'),total(joins,match),total(upstream,match,'credits')]) el(row,'td',value===null?'—':fmt(value));
  }
  el(paid,'p','Application cache hits only. Credit estimates use returned rows at 2 credits per recent summary or 8 per full position, 1 for an empty result. Savings count shared work only. CDN hits and hypothetical guard savings are excluded.');
  const costsBox=panel(root,'Provider counters today · UTC');
  costsBox.style.marginTop='.75rem';
  line(costsBox,'FR24 summary calls',fmt(calls)+' / '+fmt(cap)+' reference');
  line(costsBox,'AeroDataBox units',units ?? 'No report');
  for (const c of costs.filter(c=>c.feature!=='fr24-summary')) line(costsBox,c.feature,fmt(c.calls)+' calls · $'+Number(c.usd).toFixed(3));
  el(root,'p','Best-effort 15-minute aggregates. Partial intervals and missing writes can undercount. Page requests exclude static bundles. No visitor histories are stored.');
}
fetch(location.href,{headers:{Accept:'application/json'},cache:'no-store',credentials:'same-origin',redirect:'error'})
  .then(r => { if (!r.ok) throw Error(); return r.json(); })
  .then(render).catch(()=>{stamp.textContent='Report unavailable. Refresh to retry.';});
