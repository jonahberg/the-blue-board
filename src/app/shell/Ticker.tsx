import { trackFeature } from '@/lib/feature-events';
/**
 * The one-line row under the canopy: the brief's headline when there is a current brief, the
 * rotating ticker when there is not.
 *
 * THE BRIEF ROW. On every tab, one line: the tone (calm plain; watch and disrupted with an icon,
 * a word and a status colour) and the brief's headline, truncated with an ellipsis. It is a
 * button: below `lg`, and on every tab but Live at `lg`+, it opens the full brief as a sheet
 * (`features/BriefSheet`); on Live at `lg`+, where the full brief already sits open at the top of
 * the sidebar, it brings that panel into view and focuses it. Same 28 px as the ticker row it
 * replaces, so the page does not move; on a coarse pointer its hit area reaches 8 px up into the
 * header's bottom padding (36 px), never down into the hub chips. Not a live region.
 *
 * AN EMERGENCY SQUAWK IS NEVER HIDDEN BY THE BRIEF. The ticker's squawk lines (the items
 * `buildTickerItems` marks `critical`) take the row's text while they last — the tone word stays,
 * the row still opens the brief, and its name says both (`briefAlertLine`, `briefRowParts`). The
 * ops-health advisory line is not carried over: the brief covers it.
 *
 * THE FALLBACK. No brief yet, or one that is no longer current (src/lib/brief-view.js) → today's
 * ticker, unchanged: a 5-second fade rotation. The old marquee is gone — it only ever ran
 * above 768 px AND when the ticker sat outside the header, which stopped being true once the
 * strip moved into the canopy, so every real visitor has been seeing the fade for a long time.
 *
 * `aria-live="off"` is deliberate and load-bearing (inventory §2, §17). A strip that rotates
 * every five seconds would interrupt a screen-reader user continuously; the ONE polite
 * announcer on the page is `IropsAnnouncer`, which speaks only when the network state
 * actually changes. Item priority — advisory, counts, emergency squawks, the green line only
 * when nothing above it is an advisory — lives in `src/lib/ticker.js`.
 */

import { ChevronRight, History } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { faaUnknownLine } from '@/lib/faa-freshness.js';
import { decodeSquawk, isOnGround } from '@/lib/flight-phase.js';
import { networkInputs } from '@/lib/hub-health.js';
import { deriveOpsHealth } from '@/lib/ops-health.js';
import { buildTickerItems } from '@/lib/ticker.js';
import { cn } from '@/lib/utils';
import { BRIEF_TONE_WORD, briefAlertLine, briefRowParts, pictographRuns } from '@/lib/brief-view.js';
import { ToneMark } from '../features/BriefTone';
import { useBrief } from '../state/brief';
import type { BriefReady } from '../state/brief';
import { useFeed } from '../state/feed';
import { useFleet } from '../state/fleet';
import { useIrops } from '../state/irops';
import { HUB_ORDER } from '../state/schedule';
import { useMediaQuery } from '../state/hooks';
import { useUi } from '../state/ui';
import { useWeather } from '../state/weather';

const ROTATE_MS = 5000;
const FADE_MS = 400;

type TickerItem = { text: string; cls: string };

export function Ticker({ monitor = false }: { monitor?: boolean }) {
  const { view } = useBrief();
  const items = useTickerItems();
  return view.status === 'ready' ? (
    <BriefRow monitor={monitor} view={view} alert={briefAlertLine(items)} />
  ) : (
    <RotatingTicker monitor={monitor} items={items} />
  );
}

/** The ticker's lines, in priority order (src/lib/ticker.js). */
function useTickerItems(): TickerItem[] {
  const feed = useFeed();
  const { fleetDb, starlink } = useFleet();
  const irops = useIrops();
  const weather = useWeather();

  return useMemo<TickerItem[]>(() => {
    const squawks = feed.flights
      .map((flight) => {
        const decoded = decodeSquawk(flight.squawk) as { text: string; cls: string } | null;
        if (!decoded || decoded.cls !== 'squawk-alert') return null;
        return {
          text: decoded.text,
          callsign: flight.callsign || flight.flightIATA || '',
          squawk: String(flight.squawk ?? ''),
        };
      })
      .filter((entry): entry is { text: string; callsign: string; squawk: string } =>
        Boolean(entry),
      );

    // The same inputs the hub strip's chip reads (networkInputs), so the advisory line and the chip
    // follow one level.
    const opsHealth = deriveOpsHealth(
      networkInputs({
        hubMetrics: irops.data?.hubMetrics ?? null,
        faaIndex: weather.faaIndex,
        // The client fallback fills this when /api/irops is dark — see `state/irops.tsx`.
        iropsScore: irops.score,
        nowMs: Date.now(),
        hubCodes: HUB_ORDER as string[],
      }),
    ) as { level: string; text: string; note?: string };

    return buildTickerItems({
      opsHealth,
      // Same definition as the stat bar and the 24-hour graph (isOnGround), not the raw feed
      // flag: a parked jet with no ground flag, or a flagged one at altitude, counted differently.
      airborne: feed.flights.filter((f) => !isOnGround(f)).length,
      total: feed.flights.length,
      fleetCount: fleetDb.length,
      starlinkCount: starlink.tails.size,
      squawks,
      // A stale FAA answer leaves faaIndex empty, which looks like a calm day: say "unknown".
      faaUnknown: Number.isFinite(weather.faaUnknownSince) ? faaUnknownLine(weather.faaUnknownSince as number) : null,
    }) as TickerItem[];
  }, [feed.flights, fleetDb.length, starlink.tails, weather.faaIndex, weather.faaUnknownSince, irops.score, irops.data]);
}

function BriefRow({ monitor, view, alert }: { monitor: boolean; view: BriefReady; alert: string | null }) {
  const { tab } = useUi();
  const { sheetOpen, setSheetOpen, revealPanel } = useBrief();
  // Keep in step with LiveView's sidebar query (DESIGN.md: the class and the query move together).
  const desktop = useMediaQuery('(min-width: 1024px)');
  const panelShowing = !monitor && desktop && tab === 'live';

  // Named by its own content (WCAG 2.5.3): the tone word and the headline (or the squawk) it
  // prints, plus sr-only words for the rest — "Watch: <headline>. Open the full brief." An
  // aria-label over the printed words announced something different from what was on screen.
  const parts = briefRowParts(view.tone, view.headline, panelShowing ? 'reveal' : 'open', alert);
  const shown = pictographRuns(parts.shown).map((run, i) =>
    run.glyph ? (
      <span key={i} aria-hidden="true">
        {run.text}
      </span>
    ) : (
      run.text
    ),
  );

  return (
    <div className={cn("flex h-7 shrink-0 border-b bg-card/40", monitor && "sm:h-11 2xl:h-12")}>
      <button
        type="button"
        onClick={() => {
          if (tab === 'live') trackFeature('brief', 'open', monitor ? 'ops_monitor' : 'live_map');
          if (panelShowing) revealPanel();
          else setSheetOpen(true);
        }}
        aria-haspopup={panelShowing ? undefined : 'dialog'}
        aria-expanded={panelShowing ? undefined : sheetOpen}
        aria-controls={panelShowing ? 'brief-panel' : undefined}
        className={cn(
          'relative flex min-w-0 flex-1 items-center gap-2 px-3 text-left text-[11px] transition-colors duration-100 hover:bg-accent/50 md:px-4',
          monitor && 'text-xs sm:text-sm xl:text-base 2xl:text-lg',
          'pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-top-2 pointer-coarse:after:bottom-0',
        )}
      >
        {view.tone === 'calm' ? (
          <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            {BRIEF_TONE_WORD.calm}
          </span>
        ) : (
          <ToneMark tone={view.tone} className="font-mono text-[10px] uppercase tracking-wider" />
        )}
        {/* The spaces are plain text between the spans: inside an sr-only span they would be
            trimmed out of the computed name ("Watch:Running normally."). */}
        <span className="sr-only">{parts.lead}</span>{' '}
        {alert ? (
          // The squawk wins the row's text while it lasts; the headline is one tap away.
          <span className="min-w-0 flex-1 truncate font-medium text-destructive">{shown}</span>
        ) : (
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{shown}</span>
        )}
        {parts.end ? <span className="sr-only">{parts.end}</span> : null}{' '}
        <span className="sr-only">{parts.rest}</span>
        {/* Decorative: the sr-only tail already says what pressing the row does. */}
        <span aria-hidden="true" className="hidden shrink-0 text-muted-foreground sm:inline">
          {panelShowing ? 'In the sidebar' : 'Full brief'}
        </span>
        <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </div>
  );
}

function RotatingTicker({ items, monitor }: { monitor: boolean; items: TickerItem[] }) {
  const [index, setIndex] = useState(0);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    setIndex(0);
  }, [items.length]);

  useEffect(() => {
    if (items.length <= 1) return undefined;
    const timer = setInterval(() => {
      setFading(true);
      setTimeout(() => {
        setIndex((current) => (current + 1) % items.length);
        setFading(false);
      }, FADE_MS);
    }, ROTATE_MS);
    return () => clearInterval(timer);
  }, [items.length]);

  if (items.length === 0) return null;
  const item = items[Math.min(index, items.length - 1)];

  return (
    <div
      // Never "polite": see the file header.
      aria-live="off"
      className={cn("flex h-7 shrink-0 items-center overflow-hidden border-b bg-card/40 px-3 md:px-4", monitor && "sm:h-11 2xl:h-12")}
    >
      <p
        className={cn(
          'flex min-w-0 items-center gap-1.5 text-[11px] transition-opacity duration-300 motion-reduce:transition-none',
          monitor && 'text-xs sm:text-sm xl:text-base 2xl:text-lg',
          fading ? 'opacity-0' : 'opacity-100',
          item.cls === 'advisory' && 'text-bb-warn',
          item.cls === 'critical' && 'font-medium text-destructive',
          // "FAA status unknown since …": neutral, with an icon, never a status colour.
          (item.cls === 'disclaimer' || item.cls === 'unknown') && 'text-muted-foreground',
        )}
      >
        {item.cls === 'unknown' ? <History aria-hidden="true" className="size-3 shrink-0" /> : null}
        <span className="truncate">{item.text}</span>
      </p>
    </div>
  );
}
