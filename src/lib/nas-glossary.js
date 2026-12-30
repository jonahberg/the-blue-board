// These are explanations of terms in the FAA text. A match never implies that a
// measure is in effect or that it affects a particular flight. No remote lookup.
// FAA Order JO 7210.3, §18-7-4, and NAS Status program descriptions
// https://www.faa.gov/air_traffic/publications/atpubs/foa_html/chap18_section_7.html
// https://www.fly.faa.gov/ois/help
const TERMS = {
  capping: 'Controllers keep a flight below its requested altitude to avoid busy or restricted airspace.',
  tunneling: 'Controllers have an arriving flight descend earlier than usual so it can pass below busy or restricted airspace.',
  'ground stop': 'Affected flights wait at their departure airports until controllers release them to fly to this destination.',
  'ground delay program': 'Controllers assign departure times to space out arrivals. Affected flights wait at the gate or on the ground.',
  'delay program': 'Controllers space out arrivals by assigning departure times to affected flights.',
  'airspace flow program': 'Controllers give flights crossing a busy stretch of airspace departure times that spread out the traffic.',
  'miles in trail': 'Controllers keep a specified distance between successive aircraft on the same route.',
  'minutes in trail': 'Controllers leave a specified number of minutes between successive aircraft on the same route.',
  'coded departure routes': 'Prearranged alternate routes that controllers can assign quickly when the usual path is blocked or busy.',
  'severe weather avoidance': 'Controllers may route flights around storms or use different departure paths to avoid bad weather.',
  // FAA National Playbook entries and the BCT advisory
  // https://www.fly.faa.gov/playbook/playbook?playkey=202610293800
  // https://www.fly.faa.gov/playbook/playbook?playkey=202606036787
  // https://www.fly.faa.gov/adv/adv_otherdis?adv_date=12272026&advn=19
  'ski country routes': 'Routes for flights serving Colorado mountain airports such as Aspen, Eagle and Hayden. They help controllers manage busy ski travel periods.',
  'lake erie routes': 'Alternate routes near Lake Erie that let flights bypass Toronto airspace when it cannot take more traffic.',
  'bct area routes': 'Routes for flights into Boca Raton (BCT) and nearby South Florida airports, such as Fort Lauderdale Executive and Pompano Beach.',
  'area routes': 'Routes for flights serving the named airport and nearby airports. The advisory lists which flights are included.',
  // https://www.fly.faa.gov/playbook/playbook?playkey=202612073602
  // https://www.fly.faa.gov/playbook/playbook?playkey=202611068958
  // https://www.fly.faa.gov/playbook/playbook?playkey=202612073600
  // https://www.fly.faa.gov/playbook/playbook?playkey=20261202824
  mogae: 'MOGAE is a navigation point on an arrival route into Miami. “Via MOGAE” means the route passes through that point.',
  'deep water': 'An offshore route over the Bahamas for international flights arriving at Miami and nearby airports.',
  plump: 'PLUMP is a navigation point on routes into Fort Lauderdale (FLL) and Miami–Opa Locka (OPF).',
  ga: 'General aviation includes private and business flights. A route marked GA applies to that traffic.',
  sats: 'Satellite airports near the main airport. “MIA and SATS” includes Miami International and other Miami-area airports.',
};

const aliases = {
  gdp: 'ground delay program', gs: 'ground stop', afp: 'airspace flow program',
  mit: 'miles in trail', minit: 'minutes in trail', cdrs: 'coded departure routes',
  swap: 'severe weather avoidance', 'ski country': 'ski country routes',
  'bct area': 'bct area routes', 'lake erie': 'lake erie routes',
};

// Vocabulary is fixed and consists only of ASCII letters and spaces. Prefer the
// most specific phrase, and handle the underscores used in playbook names.
const phrases = [...Object.keys(TERMS), ...Object.keys(aliases)]
  .sort((a, b) => b.length - a.length).map(s => s.replaceAll(' ', '[ _\\t-]+'));
const pattern = new RegExp('(?<![a-z0-9])(?:' + phrases.join('|') + ')(?![a-z0-9])', 'gi');

/**
 * Keep the original characters. Unknown and partial words stay ordinary text.
 * @param {string} text
 * @param {Set<string>} seen Terms already explained in this bulletin
 * @returns {Array<{text: string, explanation?: string}>}
 */
export function nasTextParts(text, seen = new Set()) {
  const parts = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const term = match[0].toLowerCase().replace(/[ _\t-]+/g, ' ');
    const key = aliases[term] ?? term;
    if (seen.has(key)) continue;
    seen.add(key);
    if (match.index > cursor) parts.push({ text: text.slice(cursor, match.index) });
    parts.push({ text: match[0], explanation: TERMS[key] });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts;
}
