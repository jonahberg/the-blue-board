/**
 * The Live map's key: what each aircraft colour and size means.
 *
 * Added in v1.14.0 because a visitor "couldn't figure out the meaning of the color-coding of
 * the aircraft icons" — there was no key at all, only a desktop-only "Starlink-equipped" chip.
 *
 * Every swatch is the marker itself: `PLANE_LEGEND` (src/lib/plane-icon.js) runs each row's
 * flags through `planeIconSpec`, so the fill and size here are the ones the map draws and the
 * two cannot drift. Rows the map is not drawing (long-haul or Starlink with its highlight off)
 * are left out by `visibleLegendRows`.
 *
 * The hub ring gets the last row while the Hubs layer is on (Oct 2026). A reader asked why
 * "some flights have a blue circle over them": planes parked at a hub sit under the ring. Its
 * swatch is drawn from `HUB_RING`, the same style LiveMap gives the ring.
 *
 * A disclosure, not a Popover: on a tablet or desktop the key is simply open in the map's
 * bottom-left corner (the Leaflet controls live bottom-right). Below `md` it starts closed —
 * a "Key" button, 36 px with a 44 px hit box — so it never covers a phone's map until asked for.
 */

import { Info } from 'lucide-react';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { HUB_LEGEND_ROW, HUB_RING, PLANE_PATH, visibleLegendRows } from '@/lib/plane-icon.js';
import { WX_LEGEND } from '@/lib/weather-cards.js';
import { cn } from '@/lib/utils';
import { useMediaQuery } from '../../state/hooks';
import { MAP_BUTTON } from './MapControls';

type LegendRow = { id: string; label: string; fill: string; size: number };

/** A phone on its side (global.css `@custom-variant landscape-phone`). */
export const LANDSCAPE_PHONE_QUERY = '(pointer: coarse) and (orientation: landscape) and (max-height: 500px)';

export function MapLegend({
  longhaulLayer,
  starlinkLayer,
  hubsLayer = false,
  watching = true,
  weather,
  aside,
  className,
}: {
  /** Rendered beside the Key button, bottom-aligned with it (LiveView's airborne chip). */
  aside?: ReactNode;
  /** The Hubs layer is on, so the hub rings are on the map. */
  hubsLayer?: boolean;
  watching?: boolean;
  weather?: 'loading' | 'ready' | 'unavailable';
  /** The Long-haul layer is on, so amber markers can appear. */
  longhaulLayer: boolean;
  /** The Starlink roster has tails, so violet markers can appear. */
  /** The Starlink highlight is on (v1.16.0: off by default). */
  starlinkLayer: boolean;
  className?: string;
}) {
  // Open from `md`, except on a phone on its side (844 × 390 is past `md`), where the open key
  // covered most of a 184 px map (Nov 2026). Keep in step with global.css `landscape-phone`.
  const wide = useMediaQuery('(min-width: 768px)');
  const landscapePhone = useMediaQuery(LANDSCAPE_PHONE_QUERY);
  const roomy = wide && !landscapePhone;
  // Follows the breakpoint until the viewer chooses; their choice then sticks for the visit.
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? roomy;
  const panelId = useId();
  const rows = visibleLegendRows({ longhaulLayer, starlinkLayer }) as LegendRow[];

  return (
    <div className={cn('flex flex-col items-start gap-1', className)}>
      {weather && (
        <span className={cn('rounded-md border bg-background px-2 py-1 text-xs font-medium',
          weather === 'unavailable' && 'text-bb-warn')}>
          {weather === 'unavailable' ? 'Radar incomplete' : weather === 'ready' ? 'U.S. radar' : 'Loading radar…'}
          {hubsLayer && <span className="text-muted-foreground"> · Hub METARs</span>}
        </span>
      )}
      <div
        id={panelId}
        role="group"
        aria-label="Map key"
        hidden={!open}
        className="pointer-events-auto max-h-[42svh] overflow-y-auto rounded-md border bg-background px-2 py-1.5 text-[11px]"
      >
        <ul className="space-y-1">
          {rows.filter(row => watching || row.id !== 'watched').map((row) => (
            <li key={row.id} className="flex items-center gap-2" data-legend={row.id}>
              {/* A 16 px cell holds every size, so the labels line up while each plane keeps
                  its real on-map size (watched 16, long-haul 14, default 10, Express 8.5). */}
              <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                <svg
                  width={row.size}
                  height={row.size}
                  viewBox="0 0 256 256"
                  fill={row.fill}
                  style={{ filter: `drop-shadow(0 0 2px ${row.fill})` }}
                >
                  <path d={PLANE_PATH} />
                </svg>
              </span>
              <span>{row.label}</span>
            </li>
          ))}
          {hubsLayer ? (
            <li className="flex items-center gap-2" data-legend={HUB_LEGEND_ROW.id}>
              <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16">
                  <circle
                    cx="8"
                    cy="8"
                    r="7"
                    fill={HUB_RING.fillColor}
                    fillOpacity={HUB_RING.fillOpacity}
                    stroke={HUB_RING.color}
                    strokeWidth={HUB_RING.weight}
                  />
                </svg>
              </span>
              <span>{HUB_LEGEND_ROW.label}</span>
            </li>
          ) : null}
        </ul>
        {weather && hubsLayer && (
          <div className="mt-2 border-t pt-1.5">
            <p className="font-medium">Hub flight conditions</p>
            <ul className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 font-mono">
              {WX_LEGEND.map(({ cat, color }) => (
                <li key={cat} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ backgroundColor: color }} />{cat}</li>
              ))}
            </ul>
            <p className="mt-1 text-muted-foreground">— No current report</p>
          </div>
        )}
        {/* With the Starlink highlight on, most Express jets draw violet (about 3 in 4 are
            Starlink aircraft), so size is the Express cue that survives (plane-icon.js). With it
            off, Express has its own colour and the note would only add noise. */}
        {starlinkLayer ? (
          <p className="mt-1 text-muted-foreground">Smaller icon = United Express</p>
        ) : null}
      </div>
      {/* The key's button and whatever rides beside it share a row, so a wide open key
          above never pushes the neighbour away from the button. */}
      <div className="flex items-end gap-2">
        <Button
          variant="outline"
          // A map control like the toolbar's: 36 px, 44 px to a finger (MapControls).
          className={cn(MAP_BUTTON, 'pointer-events-auto gap-1.5 px-2.5')}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setChoice(!open)}
        >
          <Info aria-hidden="true" /> {open ? 'Hide key' : 'Key'}
        </Button>
        {aside}
      </div>
    </div>
  );
}
