import { ArrowRight, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Input } from '@/components/ui/input';
import { normalizeQuery, rankLiveFlights } from '@/lib/global-search.js';
import { filterLiveFlights, liveAircraftTypes } from '@/lib/live-filters.js';
import type { Flight } from '../../data/types';
import { trackFeature } from '@/lib/feature-events';
import { useUi } from '../../state/ui';

type Props = { flights: Flight[]; aircraft: string; onAircraft: (code: string) => void };
const pageSize = 40;
const byNumber = new Intl.Collator('en', { numeric: true });
const ident = (flight: Flight) => flight.flightIATA || flight.callsign || flight.reg || '';

function TypeFlights({ flights, aircraft }: Pick<Props, 'flights' | 'aircraft'>) {
  const { select, focusOn } = useUi();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const scoped = useMemo(() => (filterLiveFlights(flights, { aircraftType: aircraft }) as Flight[])
    .sort((a, b) => byNumber.compare(ident(a), ident(b))), [flights, aircraft]);
  const { qNorm } = normalizeQuery(search);
  const matches = useMemo(() => qNorm ? rankLiveFlights(scoped, qNorm) as Flight[] : scoped, [scoped, qNorm]);

  if (!scoped.length) return (
    <p className="flex-1 px-[4cqw] py-4 text-sm text-muted-foreground">
      No {aircraft} flights match the current filters. Select {aircraft} again to show all types.
    </p>
  );

  return (
    <>
      <div className="relative mx-[4cqw] my-2 shrink-0">
        <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" placeholder="Flight, tail or route" aria-label={'Search ' + aircraft + ' flights'}
          className="h-11 pl-9 md:text-[clamp(0.875rem,4cqw,1.125rem)]"
          value={search} onChange={(event) => { setSearch(event.target.value); setLimit(pageSize); }} />
      </div>
      <div key={qNorm} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {!matches.length && <p className="px-[4cqw] py-3 text-sm text-muted-foreground">No matching {aircraft} flights.</p>}
        <ul aria-label={aircraft + ' flights'}>
          {matches.slice(0, limit).map((flight) => (
            <li key={flight.fr24id}>
              <button type="button" className="flex min-h-11 w-full items-center justify-between gap-1 border-t px-[4cqw] py-[2cqw] font-mono text-[clamp(0.875rem,4.8cqw,1.375rem)] tabular-nums hover:bg-accent focus-visible:-outline-offset-2"
                onClick={() => {
                  trackFeature('flight_detail', 'open', 'ops_monitor');
                  select({ kind: 'flight', flight });
                  if (Number.isFinite(flight.lat) && Number.isFinite(flight.lon)) focusOn(flight.lat, flight.lon);
                }}>
                <span className="sr-only">Show on map</span>
                <span className="w-[8ch] truncate text-left font-semibold">{flight.flightIATA || flight.callsign || '—'}</span>
                <span className="shrink-0">{flight.origin || '—'} → {flight.dest || '—'}</span>
                <span className="w-[8ch] truncate text-right text-muted-foreground">{flight.reg || '—'}</span>
              </button>
            </li>
          ))}
        </ul>
        {matches.length > limit && (
          <button type="button" className="min-h-11 w-full border-t text-sm font-medium text-primary hover:bg-accent"
            onClick={() => setLimit(limit + pageSize)}>Show more · {limit} of {matches.length}</button>
        )}
      </div>
    </>
  );
}

/** The parent applies the hub and phase filters. Keep all types in that scope for comparison. */
export function MonitorFleet({ flights, aircraft, onAircraft }: Props) {
  const { setTab } = useUi();
  const types = useMemo(() => liveAircraftTypes(flights, aircraft).sort((a, b) => b.count - a.count), [flights, aircraft]);
  const selected = types.find(({ code }) => code === aircraft.trim().toUpperCase());
  const total = selected?.count ?? flights.length;
  const missing = flights.length - types.reduce((n, type) => n + type.count, 0);
  const largest = types[0]?.count || 1;

  return (
    <section aria-label="Aircraft mix" className="flex h-full min-h-0 flex-col [container-type:size]">
      <div className="flex h-[clamp(2.75rem,8cqh,4.5rem)] shrink-0 items-center justify-between px-[4cqw]">
        <h2 className="text-[clamp(0.875rem,5cqw,1.5rem)] font-semibold tracking-tight">
          {selected ? 'Flights by type' : 'Aircraft mix'}
        </h2>
        <span className="text-[clamp(0.8125rem,4.2cqw,1.25rem)] tabular-nums text-muted-foreground">
          {total.toLocaleString('en-US')} {total === 1 ? 'flight' : 'flights'}
        </span>
      </div>
      {/* Keep the selected button mounted so keyboard focus survives both directions. */}
      <ul className={selected ? 'shrink-0' : 'min-h-0 flex-1 overflow-y-auto overscroll-contain'}>
        {(selected ? [selected] : types).map(({ code, label, count }) => (
          <li key={code}>
            <button type="button" aria-pressed={!!selected} onClick={() => onAircraft(selected ? '' : code)}
              className="grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-[3cqw] gap-y-[1.5cqw] border-t px-[4cqw] py-[2cqw] text-left hover:bg-accent focus-visible:-outline-offset-2 aria-pressed:bg-primary/10">
              <span className="font-mono text-[clamp(1rem,5.4cqw,1.625rem)] leading-tight font-semibold">{code}</span>
              <span className="text-[clamp(0.8125rem,4.6cqw,1.375rem)] leading-tight">{label || 'Model unavailable'}</span>
              {selected ? (
                <><X aria-hidden="true" className="size-5" /><span className="sr-only">Clear aircraft filter</span></>
              ) : (
                <>
                  <span className="font-mono text-[clamp(1rem,5.4cqw,1.625rem)] leading-tight font-semibold tabular-nums">{count}</span>
                  <span aria-hidden="true" className="col-span-full h-[clamp(0.25rem,1.3cqw,0.375rem)] overflow-hidden rounded-xs bg-muted">
                    <span className="block h-full min-w-px bg-primary" style={{ width: count / largest * 100 + '%' }} />
                  </span>
                  <span className="sr-only">Filter map by type</span>
                </>
              )}
            </button>
          </li>
        ))}
        {!selected && (missing > 0 || !flights.length) && (
          <li className="border-t px-[4cqw] py-3 text-sm text-muted-foreground">
            {missing ? 'Type unreported on ' + missing + (missing === 1 ? ' flight' : ' flights') : 'No flights in this view.'}
          </li>
        )}
      </ul>
      {selected && <TypeFlights key={selected.code} flights={flights} aircraft={selected.code} />}
      <div className="grid shrink-0 grid-cols-2 divide-x border-t text-[clamp(0.875rem,4.4cqw,1.25rem)] font-medium">
        {(['fleet', 'starlink'] as const).map(tab => (
          <button key={tab} type="button" className="flex min-h-11 items-center justify-center gap-2 py-[2.5cqw] text-primary hover:bg-accent"
            onClick={() => setTab(tab)}>
            {tab === 'fleet' ? 'Full fleet' : 'Starlink'} <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        ))}
      </div>
    </section>
  );
}
