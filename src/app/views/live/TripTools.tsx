/** The right rail on a laptop, below the map on a phone. No new data request on mount. */
import { ArrowRight, ChevronDown, MoveRight, PlaneTakeoff, Route, Search, Split } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { trackFeature } from '@/lib/feature-events';
import { CHECK_CONNECTION_HREF } from '@/lib/tab-links.js';
import { cn } from '@/lib/utils';
import { STORAGE_KEYS, readString, writeString } from '../../state/storage';
import { useUi } from '../../state/ui';
import { useWatch } from '../../state/watch';
import { MAP_BUTTON } from './MapControls';

const VIEW_KEY = STORAGE_KEYS.liveTools;

// Remember explicit choices only. Short landscape windows open with the map unobstructed.
export function useTripTools(short: boolean) {
  const [collapsed, setCollapsed] = useState(() => readString(VIEW_KEY) === 'map');
  const [shortOpen, setShortOpen] = useState(false);
  const restoreFocus = useRef(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const show = short ? shortOpen : !collapsed;
  const change = useCallback(() => {
    restoreFocus.current = true;
    if (short) setShortOpen(!shortOpen);
    else {
      writeString(VIEW_KEY, collapsed ? 'tools' : 'map');
      setCollapsed(!collapsed);
    }
  }, [collapsed, short, shortOpen]);
  useEffect(() => {
    if (restoreFocus.current && (!short || !show)) toggle.current?.focus({ preventScroll: true });
    restoreFocus.current = false;
  }, [show, short]);
  useEffect(() => { if (!short) setShortOpen(false); }, [short]);
  return { show, change, toggle, short };
}

type Controls = ReturnType<typeof useTripTools>;

export function OpenTripTools({ controls, phone }: { controls: Controls; phone?: boolean }) {
  return (
    <Button type="button" variant="outline" ref={controls.toggle} aria-expanded="false"
      onClick={controls.change}
      className={phone
        ? cn(MAP_BUTTON, 'pointer-events-auto shrink-0 gap-1 px-2')
        : 'mb-2 min-h-11 w-full justify-start gap-2 text-sm pointer-fine:md:min-h-8'}>
      <Route aria-hidden="true" className={phone ? 'max-[420px]:hidden' : 'size-4'} />
      Trip tools
      {!phone && <ChevronDown aria-hidden="true" className="ml-auto size-4" />}
    </Button>
  );
}

const actions = [
  { title: 'Compare flights', action: 'compare_flights', icon: PlaneTakeoff, href: '/routes', detail: 'Times, aircraft and backup options' },
  { title: 'Compare layovers', action: 'compare_layovers', icon: Split, href: '/routes/compare', detail: 'Choose between two itineraries' },
  { title: 'Check my connection', action: 'check_connection', icon: Route, href: CHECK_CONNECTION_HREF, detail: 'Check two booked flights' },
] as const;

export function TripTools({ controls }: { controls: Controls }) {
  const titleId = useId();
  const closeSheet = () => { if (controls.short) controls.change(); };
  const { setTab, setSearchOpen } = useUi();
  const { watched } = useWatch();
  return (
    <section aria-labelledby={titleId} data-trip-tools=""
      className="shrink-0 border-t bg-card px-3 pb-2 lg:-mx-3 lg:-mt-3 lg:mb-3 lg:border-t-0 lg:border-b lg:pb-2">
      <div className="flex min-h-11 items-center justify-between gap-1 pointer-fine:md:min-h-10">
        <h2 className="min-w-0 truncate text-sm font-semibold tracking-tight lg:text-base" id={titleId}>
          {watched.length ? (
            <button type="button" className="flex min-h-11 max-w-full items-center gap-2 text-primary hover:underline pointer-fine:md:min-h-8"
              aria-label={'My flights, ' + watched[0].flight + (watched.length > 1 ? ' and ' + (watched.length - 1) + ' more' : '')}
              onClick={() => { closeSheet(); setTab('myflight'); }}>
              <span className="shrink-0">My flights</span>
              <span className="truncate font-mono text-xs font-medium text-foreground">
                {watched[0].flight}{watched.length > 1 ? ' +' + (watched.length - 1) : ''}
              </span>
              <MoveRight className="size-4 shrink-0" aria-hidden="true" />
            </button>
          ) : 'Plan or check a trip'}
        </h2>
        <button type="button" ref={controls.short ? undefined : controls.toggle} onClick={controls.change} aria-expanded="true"
          aria-label="Hide trip tools" title="Hide trip tools"
          className="-mr-1 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground pointer-fine:md:min-h-8">
          Hide <ChevronDown aria-hidden="true" className="size-4 lg:rotate-180" />
        </button>
      </div>
      <button type="button" aria-haspopup="dialog" onClick={() => { trackFeature('trip_tools', 'search', 'live'); closeSheet(); setSearchOpen(true); }}
        className="flex min-h-11 w-full items-center gap-2 rounded-md border border-primary/55 bg-primary/10 px-3 text-left text-sm font-medium hover:bg-primary/20 pointer-fine:md:min-h-10">
        <Search className="size-4 shrink-0 text-primary" aria-hidden="true" />
        Flight, route, tail or connection
        <ArrowRight aria-hidden="true" className="ml-auto size-4 shrink-0 text-primary max-[355px]:hidden" />
      </button>
      <div className="mt-1.5 grid grid-cols-3 divide-x lg:mt-1 lg:grid-cols-1 lg:divide-x-0 lg:divide-y">
        {actions.map(({ title, action, href, icon: Icon, detail }) => (
          <a key={href} href={href} aria-label={title}
            onClick={(event) => {
              trackFeature('trip_tools', action, 'live');
              if (href !== CHECK_CONNECTION_HREF || event.button || event.metaKey || event.ctrlKey ||
                  event.shiftKey || event.altKey) return;
              event.preventDefault();
              closeSheet();
              setTab('myflight', { scrollTo: 'myflight-check' });
            }}
            className="group flex min-h-11 flex-col items-center justify-center gap-1 px-1 py-1.5 text-center text-xs font-medium hover:bg-accent lg:flex-row lg:justify-start lg:gap-3 lg:px-1.5 lg:text-left lg:text-sm">
            <Icon aria-hidden="true" className="size-4 shrink-0 text-primary" />
            <span className="max-lg:max-w-[6.6rem] max-lg:text-balance">
              {title}
              <span className="hidden text-xs font-normal text-muted-foreground lg:block [@media(min-width:1024px)_and_(max-height:785px)]:!hidden">{detail}</span>
            </span>
            <ArrowRight aria-hidden="true" className="ml-auto hidden size-3.5 text-muted-foreground group-hover:text-foreground lg:block" />
          </a>
        ))}
      </div>
    </section>
  );
}
