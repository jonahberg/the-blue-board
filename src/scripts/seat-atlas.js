import { track } from '../lib/track.js';
import { cabinNames, expandPlan, suggestions } from '../lib/seat-atlas.js';
import { atlasView } from '../lib/seat-atlas-view.js';

export function installAtlas(root) {
  const { slug, plans, tails } = JSON.parse(root.dataset.seatAtlas);
  const maps = plans.map(expandPlan);
  const panel = root.querySelector('[data-atlas-panel]');
  const s = { slug, maps, tails, map: maps[0], id: maps[0].rows[0].ids[0], tail:'',
    mode:'Explore', goal:'Window', choices:null, other:0 };

  // No seat IDs, registrations or query values. Count an explicit seat
  // choice, not the default selection or a repaint on layout changes.
  const report = action => {
    const code = s.tail && tails[s.tail] < 0 ? null : s.map.seats.get(s.id)?.code;
    const cabin = Object.hasOwn(cabinNames, code) ? cabinNames[code] : 'unknown';
    const mode = s.mode === 'Seat Finder' ? 'finder' : s.mode === 'Swap Check' ? 'swap' : 'explore';
    track('seat_map', { action, mode, cabin });
  };
  const actions = { seat:'select', pick:'recommendation', cabin:'cabin', row:'row', prev:'row', next:'row',
    goal:'preference', mode:'mode', layout:'layout', compare:'compare', tail:'tail_layout', clear:'clear' };
  function paint(control) {
    // Only compiled configuration data is displayed. No URL, form string, or
    // external feed becomes markup. Preserve focus as controls are replaced.
    const {value,dataset} = control;
    const move = panel.contains(document.activeElement);
    const open = panel.querySelector('.sa-sources')?.open;
    panel.innerHTML = atlasView(s);
    const details = panel.querySelector('.sa-sources');
    if (details && open) details.open = true;
    if (dataset.do==='seat' || dataset.do==='pick') {
      const facts=panel.querySelector('.sa-facts,.sa-comparison');
      if (facts && facts.getBoundingClientRect().bottom>innerHeight)
        facts.scrollIntoView({block:'nearest',behavior:'instant'});
    }
    if (!move) return;
    const next = [...panel.querySelectorAll('[data-do]')].find(e =>
      e.dataset.do === dataset.do && !e.disabled && (e.tagName==='SELECT'||e.value===value));
    (next || panel.querySelector('[data-do=row]') || panel.querySelector('[data-do=tail]'))?.focus({preventScroll:true});
  }
  function jump(row) {
    if (row) s.id = row.ids.find(id => id.endsWith(s.id.slice(-1))) || row.ids[0];
  }
  function recommend() {
    const pick = suggestions(s.map,s.goal)[0];
    if (pick) s.id = pick.seat.id;
  }
  function layout(index) {
    if (!maps[index]) { s.mode = "Explore"; return; }
    s.map = maps[index];
    if (!s.map.seats.has(s.id)) {
      const previous = s.map.rows.find(row=>row.n===parseInt(s.id,10));
      s.id = (previous || s.map.rows[0]).ids[0];
    }
    if (s.mode === 'Seat Finder') recommend();
    s.choices = null;
    if (s.mode === 'Swap Check') s.mode = 'Explore';
  }
  function handle(el) {
    const row = s.map.seats.get(s.id).row;
    const value = el.value;
    switch(el.dataset.do) {
      case 'mode':
        s.mode = value;
        if (s.mode === 'Seat Finder') recommend();
        if (s.mode === 'Swap Check' && !s.choices) {
          const origin = s.map;
          import('../data/seat-atlas/index.js').then(({seatPlans}) => {
            if (s.mode !== 'Swap Check' || s.map !== origin) return;
            const options = Object.entries(seatPlans).flatMap(([key,layouts]) =>
              layouts.map(plan => ({slug:key,plan})));
            const preference = key => key===slug?0:key.slice(0,3)===slug.slice(0,3)?1:2;
            s.choices = options.filter(o => !(o.slug===slug && o.plan.name===s.map.plan.name))
              .sort((a,b) => preference(a.slug)-preference(b.slug) || a.slug.localeCompare(b.slug))
              .map(({slug,plan}) => ({slug,map:expandPlan(plan)}));
            s.other = 0;
            paint(panel.querySelector('[data-do=mode][aria-pressed=true]'));
          }).catch(() => {
            const msg = panel.querySelector('[role=status]');
            if (s.mode==='Swap Check' && msg && origin===s.map)
              msg.textContent='Could not load other layouts. Choose Swap Check to retry.';
          });
        }
        break;
      case 'goal': s.goal = value; recommend(); break;
      case 'layout': s.tail=''; layout(Number(value)); break;
      case 'tail': s.tail=value; if (value) layout(tails[value]); break;
      case 'clear': s.tail=''; break;
      case 'compare': s.other=Number(value); break;
      case 'row': jump(s.map.rows.find(r=>r.n===Number(value))); break;
      case 'prev': jump(s.map.rows[row.index-1]); break;
      case 'next': jump(s.map.rows[row.index+1]); break;
      case 'pick':
      case 'seat': if (s.map.seats.has(value)) s.id=value; break;
      case 'cabin': s.id=[...s.map.seats.values()].find(item=>item.code===value).id; break;
      default: return;
    }
    report(actions[el.dataset.do]);
    paint(el);
  }
  const requested = new URLSearchParams(root.ownerDocument.location?.search).get('tail');
  if (requested && Object.hasOwn(tails, requested)) {
    s.tail = requested;
    layout(tails[requested]);
    paint({ dataset: { do: 'tail' } });
  }
  panel.addEventListener('click',e=>{
    const btn=e.target.closest('button[data-do]');
    if (btn && !btn.disabled) handle(btn);
    else if (e.target.dataset.row) {
      jump(s.map.rows.find(r => r.n===Number(e.target.dataset.row)));
      report('row');
      paint(e.target);
    }
  });
  panel.addEventListener('change',e=>{
    if (e.target.matches('select[data-do]')) handle(e.target);
  });
  root.dataset.ready='true';
}

for (const root of document.querySelectorAll('[data-seat-atlas]')) installAtlas(root);
