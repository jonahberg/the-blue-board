import { airframes, airframeSvg } from './airframe.js';
import { cabinNames, compareSeat, neighbor, position, preferences, seatCount, seatNotes, suggestions } from './seat-atlas.js';

// All markup is rendered from the local, build-validated plans. Escape labels
// and descriptions here too, so editing a source note never introduces markup.
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;');
const selected = yes => yes ? ' selected' : '';
const option = (id, text, active) => `<option value="${escape(id)}"${selected(active)}>${escape(text)}</option>`;
const button = (act, id, label, active, title, disabled=false) =>
  `<button type="button" data-do="${act}" value="${escape(id)}"${active == null ? '' : ` aria-pressed="${active}"`}${title ? ` aria-label="${escape(title)}"` : ''}${disabled ? ' disabled' : ''}>${label}</button>`;
const label = p => `${p.name} · ${seatCount(p)} seats`;
const type = slug => slug.replace('-dreamliner','').replace('-max-',' MAX ').toUpperCase().replace('NEO','neo');
const naming = (p,code) => p.labels?.[code] || cabinNames[code];
const names = { 'knowmyseat.com':'KnowMySeat', 'aerolopa.com':'AeroLOPA', 'nerdwallet.com':'NerdWallet',
  'seatrecon.com':'SeatRecon', 'linesider.app':'Linesider', 'seatsfrog.com':'SeatsFrog', 'united.com':'United',
  'seatinside.com':'SeatInside', 'aerotime.aero':'AeroTime', 'aviosintelligence.com':'Avios Intelligence' };

export function linksFor(p) {
  return [...new Set([p.source,...(p.sources || [])])].map(url => {
    const host = new URL(url).hostname.replace(/^www\./,'');
    return `<a href="${escape(url)}" rel="noopener noreferrer">${escape(names[host] || host)}</a>`;
  }).join(' · ');
}

function controls(s) {
  const layout = s.maps.length === 1 ? `<strong>${escape(label(s.map.plan))}</strong>` :
    `<label><span>Layout</span><select data-do="layout">${s.maps.map(({plan},i) => option(i,label(plan),s.map.plan === plan)).join('')}</select></label>`;
  return `<div class="sa-line sa-selectors">${layout}
    <label><span>Tail number</span><select data-do="tail">${option('', 'Choose tail', !s.tail)}
    ${Object.entries(s.tails).map(([reg,i]) => option(reg,reg+(i<0?' · Unverified':''),s.tail===reg)).join('')}</select></label></div>`;
}

// The seat strip is schematic. A single physical scale applies to the aircraft
// around it. Leave a visible gap at cabin breaks and retain abbreviated rows.
function overview(map,seat,slug) {
  const frame = airframes[slug], p=map.plan;
  const format = v => Number(v.toFixed(2));
  const diagram = airframeSvg(slug, (start,end,r,unit) => {
    const spans = map.rows.map((row,i) => {
      const pitch = {J:1.72,F:1.24,W:1.22,Y:1}[row.section];
      const gap = i && row.section!==map.rows[i-1].section ? 1.15 :
        i && row.n>map.rows[i-1].n+1 && row.section==='Y' ? .36 : 0;
      return {pitch,gap};
    });
    const scale=(end-start)/spans.reduce((a,b)=>a+b.pitch+b.gap,0);
    let left=start, pin;
    const paths = {};
    const zones=map.rows.map((row,i) => {
      const {pitch,gap}=spans[i];
      const width=scale*pitch;
      left+=scale*gap;
      const cx=left+width/2, multi=row.blocks.length===3;
      for (const id of row.ids) {
        const item=map.seats.get(id), count=item.block.length;
        const center = multi ? [.58,0,-.58][item.side] : [.45,-.45][item.side];
        const step = (multi ? item.center ? .55 : .48 : .74)/count;
        const y=(center-(item.j-(count-1)/2)*step)*r;
        const w=format(width*.77), h=format(step*r*.76);
        paths[item.code] = (paths[item.code] || '') + `M${format(cx-w/2)} ${format(y-h/2)}h${w}v${h}h-${w}z`;
        if (id === seat.id) {
          pin=`<g transform="translate(${format(cx)} 0) scale(${unit})" class="sa-pin">
            <path d="M0 -7V${format(y/unit)}" stroke="#102538" stroke-width=".65"/>
            <path d="M0 -7V${format(y/unit)}" stroke="#fff" stroke-width=".28"/>
            <circle cy="${format(y/unit)}" r=".63" fill="white" stroke="#132536" stroke-width=".22"/>
            <rect x="-3.45" y="-10.8" width="6.9" height="4" rx="1" fill="#102538" stroke="#a2d6ff" stroke-width=".2"/>
            <text y="-8.07" font-size="2.28" font-weight="680" fill="white" text-anchor="middle">${seat.id}</text>
          </g>`;
        }
      }
      const hit=`<rect data-row="${row.n}" x="${format(left-scale*gap)}" y="-${format(5*unit)}" width="${format(width+scale*gap)}" height="${format(10*unit)}" fill="transparent"/>`;
      left+=width;
      return hit;
    });
    return Object.entries(paths).map(([code,d]) => `<path data-cabin="${code}" fill="var(--tone)" d="${d}"/>`).join('')+pin+zones.join('');
  });
  const legend = Object.keys(p.counts).map(code => {
    const text = `<i data-cabin="${code}"></i>${escape(naming(p,code))} <b>${p.counts[code]}</b>`;
    return button('cabin',code,text,seat.code === code);
  }).join('');
  const name = p.name==='XLR' ? 'A321XLR' : type(slug);
  return `<div class="sa-overview"><div class="sa-figure">
    <div class="sa-scale"><strong>${escape(name)}</strong><span>Length ${frame.length.toFixed(2)} m</span>
      <span>Span ${frame.span.toFixed(2)} m</span></div>
    ${diagram}<span class="sa-hint">Tap a row<br>or choose a cabin</span></div>
    <div class="sa-cabins" role="group" aria-label="Jump to cabin">${legend}</div></div>`;
}

function finder(s) {
  const choices = preferences.map(p => button('goal',p,p,s.goal===p)).join('');
  const recs = suggestions(s.map,s.goal).map(({seat,pair}) => {
    const code = seat.id + (pair?' + '+pair.id:'');
    return button('pick',seat.id,`<strong>${code}</strong> ${escape(naming(s.map.plan,seat.code))}`,
      s.id === seat.id || s.id === pair?.id);
  });
  return `<div class="sa-finder"><div class="sa-options" aria-label="Seat preference" role="group">${choices}</div>
    <div class="sa-recs">${recs.join('') || '<p>No matching seats in this layout.</p>'}</div>
    <p>Suggestions by position and cabin. Check availability with United.</p></div>`;
}

function padLabel(item,active,pair) {
  const more = [item.exit && 'Exit',item.rear && 'Rear-facing',item.limited && 'Limited recline',
    item.offset && 'Offset window',item.crew && 'Possible crew seat',pair && 'Companion'].filter(Boolean);
  const flag = item.crew ? '•' : item.rear ? '↓' : item.code === 'S' ? '✦' : item.code === 'E' ? '+' : '';
  const content = `<span class="sa-chair" data-cabin="${item.code}"${pair?' data-pair':''}${item.rear?' data-rear':''}>
    <span aria-hidden="true">${flag}</span>${item.id}</span>`;
  return button('seat',item.id,content,active,[item.id,cabinNames[item.code],position(item),...more].join(', '));
}

function sectionRows(map,seat) {
  const rows = map.rows.filter(r => r.section === seat.row.section);
  const start = Math.min(Math.floor(rows.indexOf(seat.row)/4)*4, Math.max(0,rows.length-4));
  return rows.slice(start,start+4);
}

function detailMap(s,seat,pair) {
  const {rows,seats} = s.map;
  const nearby = sectionRows(s.map,seat);
  const widths = seat.row.blocks.map((_,j) => Math.max(1,...nearby.map(r => r.blocks[j].length)));
  const count = widths.reduce((n,m)=>n+m,0);
  const options = rows.map(row => option(row.n,'Row '+row.n,row===seat.row)).join('');
  const step = `<div class="sa-line sa-step"><span>↑ Front</span><div>
    ${button('prev','', '‹', null,'Previous row',seat.row.index===0)}
    <select aria-label="Row number" data-do="row">${options}</select>
    ${button('next','', '›', null,'Next row',seat.row.index===rows.length-1)}</div></div>`;
  const grid = nearby.map(row => {
    const groups = row.blocks.map((block,i) => {
      const side = i===0?'Left':i===row.blocks.length-1?'Right':'Center';
      const chairs = [...block].map(k => padLabel(seats.get(row.n+k),row.n+k===s.id,row.n+k===pair?.id)).join('');
      return `<div class="sa-group" data-side="${side}">${chairs || '<span class="sa-empty">—</span>'}</div>`;
    }).join('');
    return `<div class="sa-row"${row===seat.row?' data-current':''} style="--columns:${widths.map(w=>w+'fr').join(' ')}">${groups}</div>`;
  }).join('');
  return `<div class="sa-map">${step}<div class="sa-bay ${count>8?'sa-wide':''} ${count>5?'sa-full':''}" role="group" aria-label="Seat positions facing forward">${grid}</div>
    <div class="sa-key"><b>✓ ${seat.id}${pair ? ' + '+pair.id : ''}</b>
    ${seat.row.section==='Y'?'<span>+ Economy Plus</span>':''}
    ${seat.row.section==='J' && s.map.plan.counts.S?'<span>✦ Studio</span>':''}
    ${s.map.plan.rear && seat.code==='F'?'<span>↓ Rear-facing</span>':''}
    ${nearby.some(r=>r.ids.some(id=>seats.get(id).crew))?'<span>• Possible crew use</span>':''}</div></div>`;
}

function facts(map,seat,pair) {
  const layout=seat.row.blocks.map(b=>b.length).join('–');
  const notes=seatNotes(seat,map.plan);
  if (pair) {
    const extra=seatNotes(pair,map.plan).filter(line=>!notes.includes(line));
    if(extra.length) notes.push(pair.id+' · '+extra.join(' '));
  }
  const id=pair ? seat.id+' + '+pair.id : seat.id;
  return `<div class="sa-facts" aria-live="polite" aria-atomic="true">
    <div class="sa-id"><strong>${id}</strong><div><h3>${escape(naming(map.plan,seat.code))}</h3>
    <p>${pair?'Together · no aisle between':position(seat)}</p></div></div>
    <p>${escape(notes.join(' '))}</p>
    <dl>${!seat.exit && map.plan.pitch?.[seat.code] ? `<div><dt>Typical seat pitch</dt><dd>${map.plan.pitch[seat.code]}″</dd></div>` : ''}
    <div><dt>Row layout</dt><dd>${layout}</dd></div>
    <div><dt>Seats in this group</dt><dd>${[...seat.block].map(k=>seat.n+k).join(' · ')}</dd></div></dl></div>`;
}

function compare(s,seat) {
  if (!s.choices) return '<p role="status">Loading aircraft…</p>';
  const next = s.choices[s.other], second = next.map;
  const choices = s.choices.map(({slug,map},i) =>
    option(i,type(slug)+' · '+label(map.plan),i===s.other)).join('');
  const other=second.seats.get(s.id);
  const cards=[s.map,second].map((map,i)=>{
    const match=map.seats.get(s.id);
    const row=map.rows.find(r=>r.n===seat.n);
    const blocks = row?.blocks.map(b => `<span>${[...b].map(k=>seat.n+k===s.id?`<b>${k}</b>`:k).join('') || '–'}</span>`);
    return `<div class="sa-version"><span>${escape(type(i?next.slug:s.slug)+' · '+map.plan.name)}</span>
      <strong>${seat.id} · ${match?escape(naming(map.plan,match.code)):'Missing'}</strong>
      <div class="sa-cross">${blocks?.join('') || 'No row '+seat.n}</div>
      <span>${position(match)}</span></div>`;
  }).join('');
  return `<div class="sa-comparison"><label>Compare with<select data-do="compare">${choices}</select></label>
    <div class="sa-versions">${cards}</div>
    <p aria-live="polite">${escape(compareSeat(seat,other,s.map.plan,second.plan))}</p>
    <details><summary>Other aircraft sources</summary>${linksFor(second.plan)}</details></div>`;
}

export function atlasView(s) {
  const {map,mode} = s, seat = map.seats.get(s.id);
  const top = controls(s);
  if (s.tail && s.tails[s.tail] < 0) {
    return top+`<p role="status">No confirmed layout for ${escape(s.tail)}. Check your reservation with United or browse the published layouts.</p>
      ${button('clear','','Browse published layouts')}`;
  }
  const modes = ['Explore','Seat Finder','Swap Check'].map(m=>button('mode',m,m,mode===m)).join('');
  const partner = mode==='Seat Finder' && s.goal==='Together' ? neighbor(map,seat) : null;
  return top+`<div class="sa-modes" role="group" aria-label="Seat map tools">${modes}</div>
    ${mode==='Seat Finder'?finder(s):mode==='Explore'?overview(map,seat,s.slug):''}
    <div class="sa-body">${detailMap(s,seat,partner)}
      ${mode==='Swap Check'?compare(s,seat):facts(map,seat,partner)}</div>
    ${map.plan.description?`<p class="sa-description">${escape(map.plan.description)}</p>`:''}
    <details class="sa-sources"><summary>Seat map sources</summary>
      ${linksFor(map.plan)}
      <div>Aircraft dimensions · <a rel="noopener noreferrer" href="${escape(airframes[s.slug].source)}">${s.slug.startsWith('a')?'Airbus':'Boeing'} planning guide</a>
        ${airframes[s.slug].tip === 'blended' ? ' · <a rel="noopener noreferrer" href="https://www.boeing.com/content/dam/boeing/v2/airports/faq/wingletspans.pdf">Winglet spans</a>':''}</div>
      <p>Model illustration. Winglets and engines can vary by aircraft. Seat locations are schematic.</p>
    </details>`;
}
