/** The map stays mounted. This panel and its observation log load only on demand. */
import { useState } from 'react';

import { trackFeature } from '@/lib/feature-events';
import { cn } from '@/lib/utils';
import { useMediaQuery } from '../../state/hooks';
import type { Flight } from '../../data/types';
import { MonitorFleet } from './MonitorFleet';
import { MonitorHubs } from './MonitorHubs';
import { MonitorTraffic } from './MonitorTraffic';
import { MonitorWeather } from './MonitorWeather';

const panels = { hubs: 'Hubs', traffic: 'Traffic', metar: 'METAR', fleet: 'Fleet' } as const;
type Panel = keyof typeof panels;
type Props = {
  hub: string;
  onHub: (code: string) => void;
  aircraft: string;
  onAircraft: (code: string) => void;
  flights: Flight[];
  inScope: Flight[];
  filtered: Flight[];
};

export default function OpsMonitor({ hub, onHub, aircraft, onAircraft, flights, inScope, filtered }: Props) {
  const desktop = useMediaQuery('(min-width: 768px)');
  const [panel, setPanel] = useState<Panel>('hubs');
  const [expanded, setExpanded] = useState(false);

  return (
    <aside aria-label="Operations panels" className={cn(
      'flex min-h-0 shrink-0 flex-col border-t bg-card md:w-[clamp(18.125rem,25vw,29.375rem)] md:border-t-0 md:border-l',
      expanded && 'max-md:h-[52%]',
    )}>
      <div role="group" aria-label="Monitor view" className="flex shrink-0 border-b">
        {(Object.keys(panels) as Panel[]).map(key => (
          <button type="button" key={key} aria-pressed={desktop ? panel === key : undefined}
            aria-expanded={desktop ? undefined : expanded && panel === key}
            className={cn('min-h-11 flex-1 border-b-2 text-sm font-semibold hover:bg-accent 2xl:min-h-14 2xl:text-base',
              panel === key ? 'border-primary text-primary' : 'border-transparent text-muted-foreground')}
            onClick={() => {
              setExpanded(panel !== key || !expanded);
              setPanel(key);
              trackFeature('ops_monitor', key, 'ops_monitor');
            }}>{panels[key]}</button>
        ))}
      </div>
      <div className={cn('min-h-0 flex-1', !expanded && 'max-md:hidden')}>
        {panel === 'hubs' && <MonitorHubs hub={hub} onHub={onHub} />}
        {panel === 'metar' && <MonitorWeather hub={hub} onHub={onHub} />}
        {panel === 'fleet' && <MonitorFleet flights={inScope} aircraft={aircraft} onAircraft={onAircraft} />}
        {/* Keep observing fresh feed transitions even while the user is watching a different panel. */}
        <div hidden={panel !== 'traffic'} className="h-full"><MonitorTraffic hub={hub} flights={flights} scope={filtered} /></div>
      </div>
    </aside>
  );
}
