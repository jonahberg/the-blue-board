import { Newspaper, SlidersHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';

import { trackFeature } from '@/lib/feature-events';
import { cn } from '@/lib/utils';
import { BriefSidebarPanel } from '../../features/BriefPanel';
import { useBrief } from '../../state/brief';

/** Keep both scroll positions. A new brief must not replace a filter the reader is using. */
export function LiveRail({ children, count }: { children: ReactNode; count: number }) {
  const { view, filtersOpen, setFiltersOpen } = useBrief();
  const ready = view.status === 'ready';
  const brief = ready && !filtersOpen;
  const control = 'flex min-h-11 items-center justify-center gap-2 border-b-2 px-3 text-sm font-medium transition-colors hover:bg-accent';
  const active = 'border-primary text-primary';
  const inactive = 'border-transparent text-muted-foreground';
  return (
    <>
      <div role="group" aria-label="Live sidebar" className="grid shrink-0 grid-cols-[3fr_2fr] border-b bg-card">
        <button type="button" className={cn(control, brief ? active : inactive, 'disabled:opacity-60')}
          disabled={!ready} aria-pressed={brief} aria-controls="live-brief"
          onClick={() => {
            if (brief) return;
            trackFeature('brief', 'open', 'live_map');
            setFiltersOpen(false);
          }}>
          <Newspaper aria-hidden="true" className="size-4" /> Network brief
        </button>
        <button type="button" className={cn(control, !brief ? active : inactive)}
          aria-pressed={!brief} aria-controls="live-filters"
          onClick={() => {
            if (!filtersOpen) trackFeature('map_filters', 'filters', 'live_map');
            setFiltersOpen(true);
          }}>
          <SlidersHorizontal aria-hidden="true" className="size-4" /> Filters
          {count > 0 && <span className="rounded bg-muted px-1.5 font-mono text-xs text-foreground">{count}</span>}
        </button>
      </div>
      <div id="live-brief" hidden={!brief} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
        {ready && <BriefSidebarPanel />}
      </div>
      <div id="live-filters" hidden={brief} className="min-h-0 flex-1 p-3"
        onFocusCapture={() => { if (!ready) setFiltersOpen(true); }}>
        {children}
      </div>
    </>
  );
}
