import { planeFamily, planeImage } from './plane-silhouettes.js';

// Flight status determines colour. Airframe determines shape even when a
// highlight overrides the colour. Map markers and key share the same images.
/** Marker fills, one per state. The only sanctioned hex for the map's aircraft. */
export const PLANE_COLORS = Object.freeze({
  watched: '#22c55e',
  starlink: '#A78BFA',
  longhaul: '#fbbf24',
  /** --foreground (oklch(0.985 0 0)) as hex. */
  express: '#FAFAFA',
  ground: '#64748B',
  airborne: '#6BAAED',
});

/**
 * The ring LiveMap draws on each United hub while the Hubs layer is on (on by default), and the
 * map key's swatch for it. Planes parked at a hub sit under it, which reads as "a blue circle
 * over that flight" unless the key says what it is (reader question, Oct 7 2026).
 */
export const HUB_RING = Object.freeze({
  radius: 8,
  color: '#005DAA',
  fillColor: '#005DAA',
  fillOpacity: 0.3,
  weight: 2,
});

/** The key row for the hub ring, shown only while the Hubs layer is on. */
export const HUB_LEGEND_ROW = Object.freeze({ id: 'hub', label: 'United hub' });

/** Default edge lengths in CSS pixels. Highlights only enlarge a marker. */
export const PLANE_SIZES = Object.freeze({
  express: 11, default: 14, widebody: 17, longhaul: 16, watched: 18,
});

/**
 * @param {number|null|undefined} hdg Track in degrees, snapped to 5°.
 * @param {{acType?: string, longhaul?: boolean, phase?: string, watched?: boolean, starlink?: boolean, express?: boolean}} flags
 */
export function planeIconSpec(hdg, { acType, longhaul, phase, watched, starlink, express } = {}) {
  const hdgRounded = Math.round((hdg || 0) / 5) * 5;
  const ground = phase === 'Ground';
  const fill = watched ? PLANE_COLORS.watched
    : starlink ? PLANE_COLORS.starlink
    : longhaul ? PLANE_COLORS.longhaul
    : express && !ground ? PLANE_COLORS.express
    : (ground ? PLANE_COLORS.ground : PLANE_COLORS.airborne);
  const family = planeFamily(acType, express);
  const base = family === 'rearJet' || family === 'eJet' ? PLANE_SIZES.express
    : family === 'b767' || family === 'b777' || family === 'b787' ? PLANE_SIZES.widebody
    : PLANE_SIZES.default;
  const size = watched ? PLANE_SIZES.watched : longhaul ? Math.max(PLANE_SIZES.longhaul, base) : base;
  const key = [hdgRounded, family, size, fill].join('|');
  return { size, fill, family, src: planeImage(family, fill), key, hdgRounded };
}

/**
 * The map key: every marker state, in precedence order, with the flags that produce it.
 * `fill` and `size` are computed by planeIconSpec from `flags` — never typed twice.
 *
 * @type {ReadonlyArray<{id: 'watched'|'starlink'|'longhaul'|'express'|'airborne'|'ground',
 *   label: string, flags: object, fill: string, size: number, src: string}>}
 */
export const PLANE_LEGEND = Object.freeze(
  [
    { id: 'watched', label: 'Watching', flags: { watched: true } },
    { id: 'starlink', label: 'Starlink Wi-Fi', flags: { starlink: true } },
    { id: 'longhaul', label: 'Long-haul (> 2,500 nm)', flags: { longhaul: true, acType: 'B789' } },
    { id: 'express', label: 'United Express', flags: { express: true, acType: 'CRJ7' } },
    { id: 'airborne', label: 'Mainline, airborne', flags: {} },
    { id: 'ground', label: 'On the ground', flags: { phase: 'Ground' } },
  ].map((row) => {
    const { fill, size, src } = planeIconSpec(0, row.flags);
    return Object.freeze({ ...row, flags: Object.freeze(row.flags), fill, size, src });
  }),
);

/**
 * The legend rows that can appear on the map right now. By default the map draws mainline vs
 * United Express (plus ground and anything you watch); Starlink violet and long-haul amber are
 * highlights you switch on, so their rows appear only while that highlight is on — a key row for
 * a colour the map is not drawing would just be a puzzle.
 *
 * @param {{longhaulLayer?: boolean, starlinkLayer?: boolean}} state
 * @returns {Array<(typeof PLANE_LEGEND)[number]>}
 */
export function visibleLegendRows({ longhaulLayer = false, starlinkLayer = false } = {}) {
  return PLANE_LEGEND.filter((row) =>
    row.id === 'longhaul' ? longhaulLayer : row.id === 'starlink' ? starlinkLayer : true,
  );
}
