// ═══ WEATHER TAB: HUB CARD MODELS ═══
// Everything the Delays · Weather · Hubs tab decides about a hub BEFORE any markup
// exists: which station to ask for, which flight category to believe, what colour the
// card border and the radar marker take, which status line wins, and which single card
// carries each jargon tooltip.
//
// Extracted from src/dashboard/main.js (:3170-3395 initWeatherTab's card loop,
// :4862-4944 _doPreloadWeatherAndFAA's station collection). The parsers themselves stay
// where they are — this module composes ./metar-explain.js, ./metar-category.js,
// ./faa-context.js and ./delay-explain-context.js, and re-implements none of them.
//
// The colours live here rather than in the TSX because they are DATA (the shipped
// palette, pinned by tests), not presentation choices a Tailwind token could express.

import { describeFaaProgram } from './delay-explain-context.js';
import { cleanRunwayConfig, explainFAAStatus, faaTypeLabel } from './faa-context.js';
import { computeFlightCategory, computeOpsImpact } from './metar-category.js';
import {
  CAT_COLORS,
  explainMETAR,
  hasRenderableMetarData,
  parseMetarQuick,
  worstCategory,
} from './metar-explain.js';

/**
 * Hub → METAR station. This order is the card order AND the radar-marker order; it is
 * deliberately NOT `HUB_ORDER` (which is the hub-health strip's order).
 * @type {Record<string, string>}
 */
export const HUB_STATIONS = {
  EWR: 'KEWR', IAH: 'KIAH', ORD: 'KORD', DEN: 'KDEN', SFO: 'KSFO',
  LAX: 'KLAX', IAD: 'KIAD', NRT: 'RJAA', GUM: 'PGUM',
};

/** The nine hubs, in card order. */
export const WX_HUBS = Object.keys(HUB_STATIONS);

/** @type {Record<string, string>} */
export const HUB_NAMES = {
  EWR: 'Newark Liberty',
  IAH: 'Houston Intercontinental',
  ORD: "O'Hare International",
  DEN: 'Denver International',
  SFO: "San Francisco Int'l",
  LAX: "Los Angeles Int'l",
  IAD: 'Washington Dulles',
  NRT: 'Tokyo Narita',
  GUM: "Guam Int'l",
};

/** Radar marker colour before any METAR has landed. */
export const NEUTRAL_MARKER_COLOR = '#334155';

/** Card/marker colour for a category outside VFR/MVFR/IFR/LIFR. */
export const UNKNOWN_CAT_COLOR = '#64748b';

/** The legend, top (best) to bottom (worst) — same four colours the markers use. */
export const WX_LEGEND = [
  { cat: 'VFR', color: CAT_COLORS.VFR },
  { cat: 'MVFR', color: CAT_COLORS.MVFR },
  { cat: 'IFR', color: CAT_COLORS.IFR },
  { cat: 'LIFR', color: CAT_COLORS.LIFR },
];

/**
 * Split a watch-list `route` ("ORD→DEN") into its two airport codes.
 * The stored separator is U+2192; a plain "-" or "/" is tolerated because older entries
 * and hand-typed routes both exist in the wild.
 *
 * @param {string|null|undefined} route
 * @returns {string[]} zero, one or two upper-cased codes.
 */
export function routeAirports(route) {
  return String(route || '')
    .split(/[→/>-]/)
    .map((part) => part.trim().toUpperCase())
    .filter((code) => /^[A-Z]{3}$/.test(code));
}

/**
 * Route strings off the PRE-`bb_watched_flights` watch list (the bare `watchedFlights` key).
 *
 * The shipped dashboard fell back to that key in exactly ONE place — this station
 * collection (`main.js:5869`) — so a visitor who last starred a flight before the rename
 * still got their origin and destination airports onto the METAR batch. The watch list
 * itself never read it, and nothing in this codebase writes it; it is a read-only
 * migration path (inventory §29).
 *
 * The legacy read sat inside a single `try {} catch {}`, so anything unparseable simply
 * produced no extra airports rather than costing the tab its weather. Same tolerance here,
 * per entry: a non-array, a non-object entry or an entry with no `route` is skipped.
 * Splitting is left to `routeAirports()` — one splitter for both keys.
 *
 * @param {string|null|undefined} raw  the raw localStorage value.
 * @returns {string[]} the stored `route` strings, in order; `[]` for anything malformed.
 */
export function legacyWatchedRoutes(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((entry) => String(entry?.route || '')).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Every ICAO station the METAR batch should ask for: the nine hubs first, then the
 * non-hub airports reachable from the watch list and the loaded schedule boards.
 *
 * Hubs go first so a truncated/failed later chunk can never cost the tab its hub cards.
 * A code with no known station (`getStation` returns '') is skipped rather than guessed.
 *
 * @param {Object} input
 * @param {string[]} [input.routes]  watch-list `route` strings.
 * @param {Array<Object>} [input.rows]  loaded schedule-board rows.
 * @param {(iata: string) => string} input.getStation  getMetarStationForIata.
 * @returns {{stations: string[], stationToKey: Record<string, string>}}
 *   `stationToKey` maps an ICAO station back to the hub code or non-hub IATA it stands for.
 */
export function collectMetarStations({ routes = [], rows = [], getStation }) {
  /** @type {Record<string, string>} */
  const stationToKey = {};
  const stations = [];
  for (const hub of WX_HUBS) {
    stations.push(HUB_STATIONS[hub]);
    stationToKey[HUB_STATIONS[hub]] = hub;
  }

  const extras = new Map();
  const addExtra = (iata) => {
    const code = String(iata || '').trim().toUpperCase();
    if (!code || code.length !== 3 || HUB_STATIONS[code]) return;
    if (extras.has(code)) return;
    const station = getStation(code);
    if (!station) return;
    extras.set(code, station);
  };

  for (const route of routes) for (const code of routeAirports(route)) addExtra(code);
  for (const row of rows) {
    addExtra(row?.airport?.origin?.code?.iata);
    addExtra(row?.airport?.destination?.code?.iata);
  }

  for (const [code, station] of extras) {
    if (stationToKey[station]) continue;
    stations.push(station);
    stationToKey[station] = code;
  }

  return { stations, stationToKey };
}

/**
 * Index a normalized METAR list by the hub/airport key each station stands for.
 *
 * @param {Array<Object>} records  normalizeMetarPayload() output.
 * @param {Record<string, string>} stationToKey  from collectMetarStations().
 * @returns {Record<string, Object>}
 */
export function indexMetarByKey(records, stationToKey) {
  /** @type {Record<string, Object>} */
  const byKey = {};
  for (const record of records || []) {
    if (!record) continue;
    const station = record.icaoId || record.stationId || record.id;
    const key = stationToKey[station];
    if (key) byKey[key] = record;
  }
  return byKey;
}

/**
 * The METAR-derived ops descriptor the delay-risk engine reads off `weatherOpsByHub`.
 * Shape is a contract with src/lib/delay-risk.js — every field there is read by name.
 *
 * @param {Object} ops  computeOpsImpact() output.
 * @param {string} cat  the resolved flight category.
 */
export function weatherOpsEntry(ops, cat) {
  return {
    level: ops.level,
    reasons: ops.reasons,
    fltCat: cat,
    hasThunderstorms: Boolean(ops.hasThunderstorms),
    hasFreezingPrecip: Boolean(ops.hasFreezingPrecip),
    hasSnow: Boolean(ops.hasSnow),
    hasFog: Boolean(ops.hasFog),
    gustKt: ops.gustKt || 0,
    tempC: ops.tempC === undefined ? null : ops.tempC,
  };
}

/**
 * Resolve one airport's category + ops impact from its METAR record.
 * Used for the hub cards AND for the non-hub airports that only feed `weatherOpsByHub`.
 *
 * @param {Object|null} metar
 * @returns {{raw: string, cat: string, catColor: string, ops: Object, weatherOps: Object, borderColor: string}}
 */
export function resolveWeather(metar) {
  const raw = metar ? metar.rawOb || '' : '';
  const apiCat = metar ? metar.fltCat || metar.fltcat || 'UNK' : 'UNK';
  const cat = worstCategory(apiCat, computeFlightCategory(raw));
  const catColor = CAT_COLORS[cat] || UNKNOWN_CAT_COLOR;
  const ops = computeOpsImpact(raw, cat);
  return {
    raw,
    cat,
    catColor,
    ops,
    weatherOps: weatherOpsEntry(ops, cat),
    // Worst-of: an ops impact always outranks the bare category colour.
    borderColor: ops.level !== 'normal' ? ops.color : catColor,
  };
}

/**
 * @typedef {Object} StatusPart
 * @property {string} [text]  a bare string part (unmapped program, or a raw `delays[]` entry).
 * @property {string} [label]  describeFaaProgram()'s label.
 * @property {string} [window]  describeFaaProgram()'s ` (avg 30m)` clause.
 * @property {string[]} [extras]
 * @property {'gdp'|'groundstop'|null} [jargon]  which tooltip this part may carry.
 */

/**
 * One hub card, fully decided. Nothing in here is markup: the view maps `status.parts`
 * and `metrics` onto components, and `jargon` says which card owns which tooltip.
 *
 * Status precedence (inventory §23): active FAA programs > severe > warning > caution >
 * "✓ Normal Operations".
 *
 * @param {Object} input
 * @param {string} input.hub
 * @param {Object|null} [input.metar]
 * @param {boolean} [input.faaUnknown]  no current FAA reading is available
 * @param {Object|null} [input.faa]  the airport's entry in buildFaaIndex() output.
 */
export function buildHubCardModel({ hub, metar = null, faa = null, faaUnknown = false }) {
  const { raw, cat, catColor, ops, weatherOps, borderColor } = resolveWeather(metar);
  const metrics = parseMetarQuick(metar || raw);
  const hasDelay = Boolean(faa && faa.delays && faa.delays.length > 0);

  /** @type {{tone: 'delay'|'caution'|'normal', prefix: string, parts: StatusPart[]}} */
  let status;
  if (hasDelay) {
    /** @type {StatusPart[]} */
    const parts = [];
    if (faa.programs && faa.programs.length) {
      for (const prog of faa.programs) {
        const { label, window, extras } = describeFaaProgram(prog);
        // Unknown program type with no mapped label → fall back to its raw reason/type.
        if (label === 'Delay' && !prog.type) {
          parts.push({ text: String(prog.reason || prog.type || 'Delay') });
          continue;
        }
        // The jargon gate keys off the PROGRAM TYPE, not the rendered label. main.js
        // compared `label === 'GDP'` / `label === 'Ground Stop'` against
        // describeFaaProgram()'s 'Ground delay program' / 'Ground stop', so neither
        // tooltip could ever fire — inventory §17 lists both call sites, so they are
        // wired to the field that actually identifies the program.
        const jargon =
          prog.type === 'ground_delay' ? 'gdp' : prog.type === 'ground_stop' ? 'groundstop' : null;
        parts.push({ label, window, extras, jargon });
      }
    } else {
      for (const d of faa.delays) parts.push({ text: String(d.reason || d.type || 'Delay') });
    }
    status = { tone: 'delay', prefix: '⚠', parts };
  } else if (ops.level === 'severe') {
    status = { tone: 'delay', prefix: '⚠', parts: [{ text: `Severe Weather Impact — ${ops.reasons.join(', ')}` }] };
  } else if (ops.level === 'warning') {
    status = { tone: 'delay', prefix: '⚠', parts: [{ text: `Weather Advisory — ${ops.reasons.join(', ')}` }] };
  } else if (ops.level === 'caution') {
    status = { tone: 'caution', prefix: '⚠', parts: [{ text: `Weather Caution — ${ops.reasons.join(', ')}` }] };
  } else if (!hasRenderableMetarData(metar) || metar?.stale || faaUnknown) {
    const text = faaUnknown ? 'FAA status unavailable' : 'Current weather unavailable';
    status = { tone: 'caution', prefix: '—', parts: [{ text }] };
  } else {
    status = { tone: 'normal', prefix: '✓', parts: [{ text: 'Normal Operations' }] };
  }

  const rc = faa && faa.runwayConfig;
  const runway =
    rc && rc.arrivalRate > 0
      ? `RWY: ${cleanRunwayConfig(rc.arrivalRunways)}/${cleanRunwayConfig(rc.departureRunways)} · ${rc.arrivalRate}/hr`
      : '';

  const explainer = raw ? explainMETAR(raw, hub, cat) : '';
  const faaExplainer = faa ? explainFAAStatus(hub, faa.delays || [], faa) : '';
  const advisoryUrls = faa && faa.programs
    ? faa.programs.map((p) => p.advisoryUrl).filter(Boolean)
    : [];
  const notam = faa && faa.notam ? String(faa.notam) : '';

  return {
    hub,
    name: HUB_NAMES[hub] || hub,
    cat,
    catColor,
    borderColor,
    ops,
    weatherOps,
    metrics,
    runway,
    deice: Boolean(faa && faa.deicing),
    status,
    explainer,
    faaExplainer,
    advisoryUrls,
    notam,
    raw,
    /** No renderable observation at all — the card says so instead of showing "--" four times. */
    unavailable: !hasRenderableMetarData(metar),
    savedWeather: Boolean(metar?.stale),
    hasDetail: Boolean(explainer || faaExplainer || raw || advisoryUrls.length || notam),
    /**
     * The radar's permanent label after the bold hub code: the category ("IFR"), plus a ⚠ when
     * the observation carries an ops impact the category does not (rain, gusts, fog on a VFR
     * field). The full ops reason used to ride in it too ("MVFR (marginal ceilings/
     * visibility)"), and a label that wide centred over EWR covered IAD's (audit Sep 2026).
     * The reason is the label's hover title (`markerDetail`) and the hub card's status line.
     */
    // A no-break space: the label wraps per word on a phone, and a ⚠ alone on a third line
    // read as a separate marker.
    markerLabel: opsBeyondCategory(cat, ops.level) ? `${cat}\u00a0⚠` : cat,
    markerDetail: ops.level !== 'normal' ? String(ops.reasons[0] || ops.level) : '',
    /**
     * The radar dot is the FLIGHT CATEGORY colour — what the legend under the map explains
     * and what the label beside the dot says. It used to take `borderColor`, the worst-of
     * ops colour, and `OPS_COLORS.caution` is the same hex as `CAT_COLORS.MVFR`: a VFR hub
     * with light rain (IAD 040052Z `-RA`) or a misread remark (IAH 032353Z) wore the MVFR
     * yellow under a "VFR" label, so the yellow looked like it had landed on the wrong hub
     * (phone QA, Oct 3 2026). The ops impact is the ⚠ in the label instead.
     */
    markerColor: catColor,
    jargon: { metar: false },
  };
}

/**
 * Does the ops impact say more than the category already does? `computeOpsImpact()` bumps
 * MVFR to caution, IFR to warning and LIFR to severe on its own, so only a level ABOVE the
 * category's own is news (VFR + rain, MVFR + thunderstorms).
 * @param {string} cat
 * @param {string} level
 */
function opsBeyondCategory(cat, level) {
  const rank = { normal: 0, caution: 1, warning: 2, severe: 3 };
  const own = { VFR: 0, MVFR: 1, IFR: 2, LIFR: 3 }[cat] ?? 0;
  return (rank[level] ?? 0) > own;
}

/**
 * The radar's markers, one per hub, KEYED by hub. The map recolours each marker by looking
 * its hub up in this list, never by position, so the order of `models` cannot move a colour
 * from one airport to another.
 *
 * @param {Array<{hub: string, markerColor: string, markerLabel: string, markerDetail: string}>} models
 * @returns {Array<{hub: string, color: string, label: string, detail: string}>}
 */
export function radarMarkers(models) {
  return (models || []).map((m) => ({
    hub: m.hub,
    color: m.markerColor,
    label: m.markerLabel,
    detail: m.markerDetail,
  }));
}

/**
 * Where each hub's permanent radar label sits relative to its marker. Leaflet does no
 * collision detection, and EWR and IAD are ~35 px apart at zoom 4, as are SFO and LAX at
 * phone zooms: those pairs point away from each other. Everything else sits on top.
 * @type {Record<string, {direction: 'top'|'bottom'|'right'|'left', offset: [number, number]}>}
 */
export const RADAR_LABEL_PLACEMENT = {
  EWR: { direction: 'right', offset: [8, 0] },
  IAD: { direction: 'bottom', offset: [0, 8] },
  LAX: { direction: 'bottom', offset: [0, 8] },
};

/** @param {string} hub */
export function radarLabelPlacement(hub) {
  return RADAR_LABEL_PLACEMENT[hub] || { direction: 'top', offset: [0, -8] };
}

/**
 * The hubs the radar frames on load: the mainland seven. NRT and GUM are off the NEXRAD
 * mosaic entirely, so fitting them would zoom the map out to the Pacific.
 */
export const RADAR_FIT_HUBS = WX_HUBS.filter((hub) => hub !== 'NRT' && hub !== 'GUM');

/**
 * Padding for fitBounds, in px: room above each marker for its label, and at the sides for
 * the widest label ("EWR MVFR") so a coastal hub's label is never cut off.
 */
export const RADAR_FIT_PADDING = { topLeft: [48, 40], bottomRight: [72, 28] };

/**
 * Gate each jargon tooltip to its FIRST occurrence across the panel (inventory §17).
 *
 * A pure fold over the ordered cards rather than component state: the same card list
 * always produces the same gating, and re-rendering can never move a tooltip.
 *
 * @param {Array<Object>} models  buildHubCardModel() output, in card order.
 * @returns {Array<Object>} new models with `jargon.metar` and each part's `jargon` set
 *   only on the first card/part that surfaces the term.
 */
export function assignJargonFirsts(models) {
  const used = { metar: false, gdp: false, groundstop: false };
  return (models || []).map((model) => {
    const wantsMetar = Boolean(model.raw) && !used.metar;
    if (wantsMetar) used.metar = true;
    const parts = model.status.parts.map((part) => {
      if (!part.jargon) return part;
      if (used[part.jargon]) return { ...part, jargon: null };
      used[part.jargon] = true;
      return part;
    });
    return { ...model, jargon: { metar: wantsMetar }, status: { ...model.status, parts } };
  });
}

/**
 * The one-line FAA alert strip under the client-fallback IROPS bar.
 * @param {Record<string, Object>} faaIndex
 * @returns {string[]} "ORD: Ground Stop" style lines, in index order.
 */
export function faaAlertLines(faaIndex) {
  const lines = [];
  for (const [code, data] of Object.entries(faaIndex || {})) {
    if (!data || !data.delays || !data.delays.length) continue;
    for (const d of data.delays) lines.push(`${code}: ${faaTypeLabel(d.type) || d.reason || 'Delay'}`);
  }
  return lines;
}

/**
 * The radar panel's heading: `NEXRAD Radar — HH:MM:SSZ`, refreshed each cycle. No rain emoji: the
 * panel draws a lucide icon beside the words (DESIGN.md Components), and an emoji renders per OS.
 *
 * UTC, and SAID to be UTC by the trailing Z: aviation weather is quoted in Zulu everywhere
 * else on the page, and a radar frame stamped in the viewer's local time is unusable next
 * to a METAR. Extracted from src/dashboard/main.js (:3812, 4079-4081), where it was
 * `new Date().toUTCString().slice(17,25)` — the same nine characters, without the reliance
 * on a fixed-width date string.
 *
 * @param {number|Date|null|undefined} at  epoch ms, or a Date. Falsy → the bare title.
 * @returns {string}
 */
export function radarTitle(at) {
  if (!at && at !== 0) return 'NEXRAD Radar';
  const date = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(date.getTime())) return 'NEXRAD Radar';
  const pad = (n) => String(n).padStart(2, '0');
  const hms = `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
  return `NEXRAD Radar — ${hms}Z`;
}
