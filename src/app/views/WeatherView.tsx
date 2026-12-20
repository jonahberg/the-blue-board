/**
 * Delays · Weather · Hubs.
 *
 * Two panels on a wide screen: the radar on the left, everything textual on the right in one
 * scroll — network disruption, NAS programs, then the nine hub stations. That order is a
 * priority order, not a layout accident: the broadest fact (is the network having a day?) comes
 * first and the most specific (what is the ceiling at GUM?) comes last. Below 1024 px the two panels stack, radar first, because on a phone the map is
 * the thing you can read at a glance.
 *
 * The map and the cards are two views of ONE model: `buildHubCardModel()` decides each hub's
 * colours once. The radar dot takes the flight-category colour the legend explains (with a ⚠
 * in its label when there is an ops impact on top); the card's top border takes the worst-of
 * ops colour, explained by the status line printed under it. Clicking a marker scrolls to that
 * card and flashes it, which is what makes them feel like one thing rather than a map beside
 * a list.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { trackFeature } from '@/lib/feature-events';
import { scrollBehavior } from '@/lib/motion.js';
import {
  assignJargonFirsts,
  buildHubCardModel,
  radarMarkers,
  radarTitle,
  WX_HUBS,
} from '@/lib/weather-cards.js';
import { useUi } from '../state/ui';
import { useWeather } from '../state/weather';
import type { RadarHub } from '../map/RadarMap';
import { HubCards } from './weather/HubCards';
import type { HubCardModel } from './weather/HubCard';
import { IropsSection } from './weather/IropsSection';
import { NasPanel } from './weather/NasPanel';
import { RadarPanel } from './weather/RadarPanel';

/** How long a card stays ringed after its radar marker is clicked. */
const HIGHLIGHT_MS = 1500;

export default function WeatherView() {
  const { metarByHub, faaIndex, faaAsOf, faaStale, nas, loading, metarFailed, refresh } = useWeather();
  const { pendingScroll, clearPendingScroll } = useUi();
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const highlightTimer = useRef<number | undefined>(undefined);
  const panelRef = useRef<HTMLDivElement>(null);

  const models = useMemo(() => {
    // When observations fail, keep any active FAA cards (and their deep links) beside Retry.
    const hubs = WX_HUBS.some((hub) => metarByHub[hub])
      ? WX_HUBS
      : WX_HUBS.filter((hub) => faaIndex[hub]?.delays?.length || faaIndex[hub]?.deicing);
    const built = (hubs as string[]).map((hub) =>
      buildHubCardModel({
        hub,
        metar: metarByHub[hub] ?? null,
        faa: faaIndex[hub] ?? null,
        faaUnknown: faaAsOf === null || faaStale,
      }),
    );
    // The jargon gate is a pure fold over the ordered cards, so a re-render can never move
    // a tooltip from the first card that surfaces a term to a later one.
    return assignJargonFirsts(built) as HubCardModel[];
  }, [metarByHub, faaIndex, faaAsOf, faaStale]);

  const radarHubs = useMemo<RadarHub[]>(() => radarMarkers(models.filter((model) => !model.savedWeather)) as RadarHub[], [models]);

  const selectHub = useCallback((hub: string) => {
    document
      .getElementById(`hub-card-${hub}`)
      ?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    setHighlighted(hub);
    window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlighted(null), HIGHLIGHT_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(highlightTimer.current), []);

  // A link that names a spot on this tab lands there: `?tab=irops` on the disruption bar,
  // `?tab=weather&hub=EWR` on that hub's card (ringed, as a radar click does), `section=nas` on
  // the NAS panel (state/deep-links.ts, and the brief's chips). Consumed once — leaving it set
  // would yank the panel back on every later render. Skeleton cards carry no id and the NAS panel
  // renders nothing until /api/nas answers, so the request waits for its target while the data
  // is still loading, and is dropped if the data settles without one.
  useEffect(() => {
    if (!pendingScroll || pendingScroll === 'myflight-check' || pendingScroll.startsWith('connection-')) return;
    const target = document.getElementById(pendingScroll);
    if (!target) {
      if (!loading) clearPendingScroll();
      return;
    }
    const hubCard = pendingScroll.match(/^hub-card-([A-Z]{3})$/);
    // The panel may have just been mounted by the tab switch; let it lay out before scrolling.
    requestAnimationFrame(() => {
      if (hubCard) selectHub(hubCard[1]);
      else target.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    });
    clearPendingScroll();
  }, [pendingScroll, clearPendingScroll, loading, models, nas, selectHub]);

  // "Hub Stations ↓" — a hint that there is more below the fold, which removes itself the
  // moment the cards are actually in view rather than nagging about what you can already see.
  const [hintVisible, setHintVisible] = useState(true);
  const cardsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const cards = cardsRef.current;
    const root = panelRef.current;
    if (!cards || !root) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setHintVisible(!entry.isIntersecting),
      { root, threshold: 0.1 },
    );
    observer.observe(cards);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:p-4">
      <div className="min-h-[320px] lg:min-h-0">
        <RadarPanel title={radarTitle(null) as string} hubs={radarHubs} onSelectHub={(hub) => {
          trackFeature('weather', 'radar_station', 'weather');
          selectHub(hub);
        }} />
      </div>

      <div ref={panelRef} className="relative min-h-0 space-y-3 lg:overflow-y-auto lg:pr-1">
        <IropsSection />
        <NasPanel nas={nas} />

        <div
          aria-hidden="true"
          className={`flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted-foreground transition-opacity duration-300 ${
            hintVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span>Hub Stations</span>
          <span>↓</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        <div ref={cardsRef}>
          <HubCards
            models={models}
            loading={loading}
            failed={metarFailed && !loading}
            highlighted={highlighted}
            onRetry={refresh}
          />
        </div>
      </div>
    </div>
  );
}
