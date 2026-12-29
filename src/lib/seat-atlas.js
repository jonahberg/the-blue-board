// A configuration describes installed seats. Never infer inventory or a live assignment.
export const cabinNames = {
  F: 'United First', S: 'Polaris Studio', J: 'Polaris', W: 'Premium Plus', E: 'Economy Plus', Y: 'Economy',
};
export const preferences = ['Window', 'Together', 'Aisle', 'Legroom'];
export const flags = ['noWindow', 'offset', 'limited', 'exit', 'crew', 'rear'];
export const seatCount = p => Object.values(p.counts).reduce((a,b) => a + b, 0);
const section = c => ({ S:'J', E:'Y' })[c] || c;
const cabin = c => c === 'S' ? 'J' : c;
const words = text => new Set(text ? text.split(/\s+/) : []);
const matches = (set, n, id) => set.has(id) || set.has(String(n));

// Only match a unique, complete cabin signature. The two 364-seat 777s need
// a sourced registration list as well. A blank or newly changed fit stays unmapped.
export function planIndex(plans, aircraft) {
  const {seats, tot, r} = aircraft;
  if (!seats || !tot || !r || (seats.PE && seats.PP && seats.PE !== seats.PP)) return -1;
  const options = plans.map((p,i) => {
    const { F=0, S=0, J=0, W=0, E=0, Y=0 } = p.counts;
    if (p.tails && !p.tails.includes(r)) return -1;
    return tot === seatCount(p) && (seats.F || 0) === F && (seats.J || 0) === J + S &&
      (seats.PE || seats.PP || 0) === W && seats['E+'] === E && seats.Y === Y ? i : -1;
  }).filter(i => i >= 0);
  return options.length === 1 ? options[0] : -1;
}

// Row spec: range, slash-separated groups from left to right facing forward,
// then product codes per row, per block (including empty "-" blocks), or per seat.
export function expandPlan(plan) {
  const rows = [], seats = new Map(), counts = {};
  const tags = flags.map(k => [k, words(plan[k])]);
  const notes = (plan.notes || []).map(([ids, copy]) => [words(ids), copy]);
  for (const spec of plan.rows) {
    const [span, letters, codes] = spec.split(' ');
    const [start, end=start] = span.split('-').map(Number);
    const blocks = letters.split('/').map(s => s === '-' ? '' : s);
    const size = blocks.join('').length;
    if (!start || !(start <= end) || !size || ![2,3].includes(blocks.length) ||
        ![1,blocks.length,size].includes(codes.length)) throw Error('Invalid seat row ' + spec);
    for (let n=start; n<=end; n++) {
      if (n <= (rows.at(-1)?.n ?? 0)) throw Error('Rows out of order ' + spec);
      const row = { n, blocks, ids: [], index: rows.length };
      rows.push(row);
      for (const [side, block] of blocks.entries()) {
        for (const [j, letter] of [...block].entries()) {
          const id = n + letter;
          const code = codes.length === 1 ? codes : codes.length === blocks.length ? codes[side] : codes[row.ids.length];
          if (!/^[A-Z]$/.test(letter) || !cabinNames[code] || seats.has(id)) throw Error('Invalid seat ' + id);
          const center = side > 0 && side < blocks.length-1;
          const outer = side === 0 ? j === 0 : j === block.length-1;
          const aisle = center ? j === 0 || j === block.length-1 :
            side === 0 ? j === block.length-1 : j === 0;
          const attrs = Object.fromEntries(tags.map(([key,set]) => [key,matches(set,n,id)]));
          // On abbreviated rows, e.g. 757 exits, an outside seat need not be a window.
          const windowSide = !center && outer && (side === 0 ? letter === 'A' : /[FL]$/.test(letter));
          const seat = { id, n, letter, code, side, center, aisle, windowSide, row,
            block, j, ...attrs, notes: notes.filter(([set]) => matches(set,n,id)).map(([,copy]) => copy) };
          seats.set(id, seat);
          row.ids.push(id);
          row.section = section(code);
          counts[code] = (counts[code] || 0) + 1;
        }
      }
    }
  }
  for (const key of new Set([...Object.keys(counts), ...Object.keys(plan.counts)])) {
    if (counts[key] !== plan.counts[key]) throw Error(plan.name + ' incorrect seat count for ' + key);
  }
  for (const [key,set] of [...tags,...notes.map(([set]) => ['notes',set])]) for (const token of set) {
    if (!seats.has(token) && !rows.some(row => String(row.n) === token)) {
      throw Error(plan.name + ' unknown seat ' + token + ' in ' + key);
    }
  }
  return { plan, rows, seats };
}

export function position(s) {
  if (!s) return 'No matching seat';
  if (s.noWindow) return 'No window';
  if (s.windowSide) return s.aisle ? 'Window · Direct aisle' : 'Window side';
  if (s.aisle) return s.center ? 'Center · Aisle' : 'Aisle';
  return s.center || s.j > 0 && s.j < s.block.length-1 ? 'Middle' : 'Outside';
}

export function seatNotes(s, plan) {
  const lines = [];
  if (s.crew) lines.push('United may reserve this seat for crew rest.');
  if (s.rear) lines.push('Faces the rear of the aircraft.');
  if (s.noWindow) lines.push('There is no window at this seat.');
  if (s.offset) lines.push('The window may be offset from this seat.');
  if (s.limited) lines.push('Recline may be limited.');
  if (s.exit) lines.push('Exit row. Check eligibility with United.');
  if (s.code === 'J' && plan.doors) lines.push('A private suite with a sliding door.');
  if (s.code === 'E' && !s.exit) lines.push('Extra legroom compared with standard Economy.');
  if (s.block.length === 2 && !s.center) lines.push('Two seats on this side, with no middle seat.');
  if (!s.aisle) {
    const distance = s.center ? Math.min(s.j,s.block.length-1-s.j) : s.side === 0 ? s.block.length-1-s.j : s.j;
    lines.push(distance === 1 ? 'One neighbor between you and the aisle.' : 'Two neighbors between you and the aisle.');
  }
  if (s.code === 'J' && s.center && s.block.length === 2) lines.push('A center pair with a separate aisle for each traveler.');
  if (s.code === 'J' && s.block.length === 1 && !plan.doors) lines.push('Direct aisle access without crossing another seat.');
  if (!lines.length && !s.notes.length) lines.push('You can step straight into the aisle.');
  return [...lines,...s.notes];
}

export function neighbor(map,s) {
  if (!s || s.crew) return;
  for (const j of [s.j+1,s.j-1]) {
    const other = map.seats.get(s.n + s.block[j]);
    if (other && other.code === s.code && !other.crew && other.rear === s.rear) return other;
  }
}

// Choose one useful example per cabin. Prefer pairs without a third seat,
// avoid reported drawbacks, and never suggest crew seats or presume availability.
export function suggestions(map, goal) {
  const best = new Map();
  for (const s of map.seats.values()) {
    if (s.crew || s.limited || s.noWindow || s.rear) continue;
    const pair = goal === 'Together' ? neighbor(map,s) : undefined;
    if (goal === 'Together' && (!pair || pair.limited || pair.noWindow)) continue;
    if (goal === 'Window' && (!s.windowSide || s.offset)) continue;
    if (goal === 'Aisle' && !s.aisle) continue;
    if (goal === 'Legroom' && s.code !== 'E') continue;
    const cost = (s.exit || pair?.exit ? 8 : 0) + s.notes.length + (pair?.notes.length || 0) +
      (pair ? (s.block.length-2)*5 : 0) + (s.offset || pair?.offset ? 2 : 0) +
      (s.code === 'J' && s.n % 2 === 0 && !map.plan.doors && goal !== 'Aisle' ? 0.5 : 0);
    const key = cabin(s.code);
    if (!best.has(key) || best.get(key).cost > cost) best.set(key,{seat:s, pair, cost});
  }
  return [...best.values()];
}

export function compareSeat(a, b, before, after) {
  if (!b) return 'This seat number is missing on the other layout. Check your new assignment with United.';
  const changes = [];
  if (a.code !== b.code) changes.push(cabinNames[a.code] + ' → ' + cabinNames[b.code]);
  if (a.code === 'J' && b.code === 'J' && !!before.doors !== !!after.doors &&
      before.doors != null && after.doors != null) changes.push(after.doors ? 'Adds a sliding door' : 'Loses the sliding door');
  if (position(a) !== position(b)) changes.push(position(a) + ' → ' + position(b));
  if (a.block.length !== b.block.length) changes.push('Seat group of ' + a.block.length + ' → ' + b.block.length);
  for (const [key,name] of [['rear','Rear-facing'],['exit','Exit row'],['limited','Limited recline'],['offset','Offset window'],['crew','Possible crew use']]) {
    if (a[key] !== b[key]) changes.push(name + (b[key] ? ' on the new aircraft' : ' on the original aircraft'));
  }
  const oldPitch = !a.exit && before.pitch?.[a.code], newPitch = !b.exit && after.pitch?.[b.code];
  if (oldPitch && newPitch && oldPitch !== newPitch) changes.push(oldPitch+'″ → '+newPitch+'″ seat pitch');
  return changes.join(' · ') || 'Same cabin and seat position. Confirm the assignment with United.';
}
