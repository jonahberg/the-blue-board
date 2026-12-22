import { Maximize, Minimize, Radio, Search, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { Button } from '@/components/ui/button';
import { trackFeature } from '@/lib/feature-events';
import { cn } from '@/lib/utils';
import { useFeed } from '../state/feed';
import { useNow } from '../state/hooks';
import type { MonitorControls } from '../state/monitor';
import { useUi } from '../state/ui';

/** Age always refers to the last good payload, including any server-side stale age. */
function FeedClock() {
  const { lastGoodTs, failed, freshness, retrying, flights } = useFeed();
  const now = useNow();
  const age = lastGoodTs == null ? null : Math.max(0, Math.floor((now - lastGoodTs) / 1000));
  const stale = freshness !== 'live';
  const state = !flights.length ? (failed ? 'No data' : 'Loading') : stale ? 'Stale' : 'Live';
  return (
    <div className="ml-auto flex shrink-0 items-center gap-2 font-mono text-xs tabular-nums sm:gap-4 lg:text-base 2xl:text-xl">
      <span className={cn('flex items-center gap-1.5 font-semibold uppercase', state === 'Live' ? 'text-bb-ok' :
        state === 'Loading' ? 'text-muted-foreground' : 'text-bb-warn')}>
        <Radio className="hidden size-4 sm:block" aria-hidden="true" />{state}
      </span>
      {age !== null && <span className="hidden text-muted-foreground sm:block" title="Age of flight positions">
        {age < 60 ? age + 's' : Math.floor(age / 60) + 'm'} ago{retrying && ' · Retrying'}
      </span>}
      <time className="hidden font-medium tracking-wide min-[460px]:block" dateTime={new Date(now).toISOString()}>
        {new Date(now).toISOString().slice(11, 19)}Z
      </time>
    </div>
  );
}

export function MonitorHeader({ controls }: { controls: MonitorControls }) {
  const { setSearchOpen } = useUi();
  const exit = useRef<HTMLButtonElement>(null);
  useEffect(() => { exit.current?.focus({ preventScroll: true }); }, []);
  const Fullscreen = controls.fullscreen ? Minimize : Maximize;
  const label = controls.fullscreen ? 'Leave fullscreen' : 'Fullscreen';
  return (
    <header className="flex shrink-0 items-center gap-1 border-b px-2 py-1 sm:gap-3 sm:px-4 lg:py-2 2xl:py-3">
      <span className="hidden border-r pr-3 text-sm font-bold tracking-tight uppercase md:block 2xl:text-xl">The Blue Board</span>
      <h2 className="whitespace-nowrap text-sm font-semibold tracking-tight sm:text-base 2xl:text-xl">Ops Monitor</h2>
      <FeedClock />
      <div className="flex items-center gap-0.5 sm:ml-2 sm:border-l sm:pl-3">
        <Button variant="ghost" size="icon" className="size-11" aria-haspopup="dialog" aria-label="Search flights and aircraft" title="Search flights and aircraft" onClick={() => { trackFeature('search', 'open', 'ops_monitor'); setSearchOpen(true); }}>
          <Search aria-hidden="true" />
        </Button>
        {controls.available && <Button variant="ghost" className="min-h-11 gap-2 max-lg:size-11 max-lg:p-0" title={label} aria-label={label}
          onClick={() => { if (!controls.fullscreen) trackFeature('ops_monitor', 'fullscreen', 'ops_monitor'); controls.toggleFullscreen(); }}>
          <Fullscreen aria-hidden="true" /><span className="hidden lg:inline">{label}</span>
        </Button>}
        <Button ref={exit} variant="outline" className="min-h-11 gap-1.5 px-2 sm:px-3" aria-label="Exit Ops Monitor" title="Exit Ops Monitor (Esc)"
          onClick={() => { trackFeature('ops_monitor', 'exit', 'ops_monitor'); controls.exit(); }}>
          <X aria-hidden="true" /><span className="hidden sm:inline">Exit</span>
        </Button>
      </div>
    </header>
  );
}
