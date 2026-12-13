// Pure raw-METAR parsers: flight category (VFR/MVFR/IFR/LIFR) and operational
// impact (level/color/gust/temp/phenomena). No DOM — string in, values/object out.
// These are the sole producers of the weatherOpsByHub fields that feed the
// delay-risk engine, so a silent regex break here degrades the risk score.

/**
 * Prevailing visibility from a raw METAR, in statute miles — the one visibility parser the
 * category, the hub card and the explainer share.
 *
 * The group must start at a token boundary (string start or whitespace): an unanchored
 * `\b(\d+)SM` matched the "2SM" inside "1/2SM" (the slash is a word boundary), so half-mile
 * fog read as 2 SM and "M1/4SM" as 4 SM.
 *
 * @param {string|null|undefined} rawMetar
 * @returns {{miles: number, text: string, qualifier: ''|'M'|'P'}|null} `text` is the figure
 *   as reported ("1 1/2", "3/4", "10"); `qualifier` is M (less than) or P (more than).
 *   null when there is no statute-mile group (a metric station, or no observation).
 */
export function parseVisibilitySM(rawMetar) {
  const m = String(rawMetar || '').match(
    /(?:^|\s)([MP])?(?:(\d{1,2}) (\d)\/(\d{1,2})|(\d{1,2})\/(\d{1,2})|(\d{1,3}))SM(?=\s|$)/,
  );
  if (!m) return null;
  const qualifier = /** @type {''|'M'|'P'} */ (m[1] || '');
  if (m[2]) {
    return { miles: Number(m[2]) + Number(m[3]) / Number(m[4]), text: `${m[2]} ${m[3]}/${m[4]}`, qualifier };
  }
  if (m[5]) return { miles: Number(m[5]) / Number(m[6]), text: `${m[5]}/${m[6]}`, qualifier };
  return { miles: Number(m[7]), text: m[7], qualifier };
}

/**
 * Metres to the statute mile for a metric visibility group, at the US reporting table's steps (1600 m
 * is 1 mile, 4800 m is 3, 8000 m is 5), so a metric report falls in the category of the US report of
 * the same step. The exact 1609.344 would put 1600 m under 1 mile and 4800 m under 3.
 */
const METRES_PER_MILE = 1600;

/**
 * Prevailing visibility in statute miles from a raw METAR, in either form: the statute-mile group
 * (parseVisibilitySM, which wins), else the four-digit metric group of reports outside the US
 * ("0800" is 800 m; "9999" and CAVOK are 10 km or more). The metric group is read only where the code
 * puts it, straight after the wind (and its variable-direction group), in the observation: never a
 * time in the remarks ("WSHFT 1715") or a trend forecast ("TEMPO 0800 FG"). Until Dec 2026 a metric
 * report had no visibility at all, so fog at Tokyo Narita with no low cloud read as VFR.
 *
 * The category and the brief's weather words read this; the hub card and its explainer print
 * parseVisibilitySM's statute-mile figure as reported.
 *
 * @param {string|null|undefined} rawMetar
 * @returns {number|null} null when there is no visibility group.
 */
export function visibilityMiles(rawMetar) {
  const sm = parseVisibilitySM(rawMetar);
  if (sm) return sm.miles;
  const m = metarObservedPart(rawMetar).match(
    /(?:^|\s)(?:\d{3}|VRB)\d{2,3}(?:G\d{2,3})?(?:KT|MPS|KMH)(?:\s\d{3}V\d{3})?\s(CAVOK|\d{4})(?:NDV)?(?=\s|$)/,
  );
  if (!m) return null;
  const metres = m[1] === 'CAVOK' || m[1] === '9999' ? 10000 : Number(m[1]);
  return metres / METRES_PER_MILE;
}

/** Sky-cover codes that constitute a ceiling (AIM): broken, overcast, vertical visibility. */
export const CEILING_COVERS = new Set(['BKN', 'OVC', 'VV', 'OVX']);

/**
 * The ceiling layer of a raw METAR: the lowest BKN/OVC/VV group. FEW and SCT are never a
 * ceiling, however low.
 * @param {string|null|undefined} rawMetar
 * @returns {{cover: string, feet: number}|null}
 */
export function parseCeiling(rawMetar) {
  const m = String(rawMetar || '').match(/\b(BKN|OVC|VV)(\d{3})/);
  return m ? { cover: m[1], feet: parseInt(m[2], 10) * 100 } : null;
}

// Compute flight category from raw METAR — strict AIM standard (ceiling + vis only)
export function computeFlightCategory(rawMetar) {
  if (!rawMetar) return null;
  const visSM = visibilityMiles(rawMetar) ?? 99;
  const ceil = parseCeiling(rawMetar);
  const ceiling = ceil ? ceil.feet : 99999;
  // Standard AIM flight category rules
  if (visSM < 1 || ceiling < 500) return 'LIFR';
  if (visSM < 3 || ceiling < 1000) return 'IFR';
  if (visSM <= 5 || ceiling <= 3000) return 'MVFR';
  return 'VFR';
}

/**
 * The part of a METAR that describes the weather AT the station NOW: everything before the
 * remarks (`RMK`) and before any trend forecast (`BECMG`, `TEMPO`, `NOSIG`).
 *
 * Remarks report weather that is somewhere else or already over — KIAH 032353Z carried
 * `RMK … SHRA SW-W` (showers to the south-west) on a dry VFR observation, and the old
 * whole-string scan read that as rain on the field: a caution-level ops impact, which painted
 * IAH's radar dot the same yellow as MVFR under a label that said VFR (phone QA, Oct 3 2026).
 * A trend group is a forecast, not an observation.
 *
 * @param {string|null|undefined} rawMetar
 * @returns {string}
 */
export function metarObservedPart(rawMetar) {
  const raw = String(rawMetar || '');
  const cut = raw.search(/\s(?:RMK|BECMG|TEMPO|NOSIG)(?=\s|$)/);
  return cut === -1 ? raw : raw.slice(0, cut);
}

// Compute operational impact — considers wind, precip, phenomena beyond just ceiling/vis
// Returns: {level: 'normal'|'caution'|'warning'|'severe', reasons: string[], color: string}
export const OPS_COLORS = {normal:'#22c55e',caution:'#eab308',warning:'#ef4444',severe:'#c026d3'};
export function computeOpsImpact(rawMetar, fltCat) {
  const reasons = [];
  let level = 'normal';
  const bump = (to) => {
    const rank = {normal:0,caution:1,warning:2,severe:3};
    if (rank[to] > rank[level]) level = to;
  };

  if (!rawMetar) return {level, reasons, color: OPS_COLORS[level]};

  // Flight category impact
  if (fltCat === 'LIFR') { bump('severe'); reasons.push('very low ceilings/visibility'); }
  else if (fltCat === 'IFR') { bump('warning'); reasons.push('instrument conditions'); }
  else if (fltCat === 'MVFR') { bump('caution'); reasons.push('marginal ceilings/visibility'); }

  // Wind/gusts
  const wm = rawMetar.match(/\b\d{3}(\d{2,3})(G(\d{2,3}))?KT\b/);
  if (wm) {
    const spd = parseInt(wm[1]), gust = wm[3] ? parseInt(wm[3]) : spd;
    if (gust >= 40) { bump('warning'); reasons.push(`gusts ${gust}kt`); }
    else if (gust >= 30) { bump('caution'); reasons.push(`gusts ${gust}kt`); }
  }

  // Weather phenomena — parse ALL groups, not just first — from the observation only: a
  // remark ("SHRA SW-W", "TS DSNT") or a TEMPO forecast is not weather on the field.
  // The trailing space lets the last body group match the `(?=\s)` lookahead.
  const observed = `${metarObservedPart(rawMetar)} `;
  const wxAll = [...observed.matchAll(/\s([+-]?(?:VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS)+)(?=\s)/g)];
  const wxCombined = wxAll.map(m => m[1]).join(' ');
  if (wxCombined.includes('TS')) { bump('warning'); reasons.push('thunderstorms'); }
  if (wxCombined.includes('FZ')) { bump('warning'); reasons.push('freezing precipitation'); }
  if (wxCombined.includes('SN')) { bump('caution'); reasons.push('snow'); }
  if (wxCombined.match(/\+/) && (wxCombined.includes('RA') || wxCombined.includes('SN'))) { bump('warning'); reasons.push('heavy precipitation'); }
  else if (wxCombined.includes('RA') || wxCombined.includes('DZ') || wxCombined.includes('SH')) { bump('caution'); reasons.push('precipitation'); }
  if (wxCombined.includes('FG')) { bump('caution'); reasons.push('fog'); }

  // Low clouds + active precip (even if not technically ceiling)
  const allClouds = [...observed.matchAll(/(FEW|SCT|BKN|OVC)(\d{3})/g)];
  const lowestAlt = allClouds.length ? parseInt(allClouds[0][2]) * 100 : 99999;
  if (lowestAlt <= 1500 && wxAll.length > 0 && level === 'normal') {
    bump('caution'); reasons.push('low clouds with active weather');
  }

  // Extract gust speed for delay risk engine
  const gustMatch = rawMetar.match(/\b\d{3}\d{2,3}G(\d{2,3})KT\b/);
  const gustKt = gustMatch ? parseInt(gustMatch[1]) : 0;

  // Extract temperature for de-icing awareness
  const tempMatch = rawMetar.match(/\b(M?\d{2})\/M?\d{2}\b/);
  const tempC = tempMatch ? parseInt(tempMatch[1].replace('M', '-')) : null;

  // Deduplicate reasons
  const unique = [...new Set(reasons)];
  return {level, reasons: unique, color: OPS_COLORS[level], gustKt, tempC,
    hasThunderstorms: unique.includes('thunderstorms'),
    hasFreezingPrecip: unique.includes('freezing precipitation'),
    hasSnow: unique.includes('snow'),
    hasFog: unique.includes('fog'),
  };
}
