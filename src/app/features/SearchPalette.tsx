/**
 * ⌘K — find flights, routes, aircraft and trip tools.
 *
 * `shouldFilter={false}` on the inner `Command`: cmdk's own fuzzy filter would re-rank
 * results that `rankLiveFlights()` in `src/lib/global-search.js` has already matched and
 * ranked (exact ident, then prefix, then route, then substring — F2), and its scoring does not
 * understand flight numbers or route pairs ("ORD DEN", "ORDDEN", "ORD to DEN" all have to
 * behave the same). The 20-row cap is applied AFTER ranking, so an airborne exact match can
 * never be sliced off.
 *
 * The highlighted row is controlled here (F7). Results land 150 ms after the keystroke, and
 * cmdk picks its "first item" against the rows still on screen from the previous query, then
 * never re-picks when those unmount — which left Enter bound to a row that no longer existed.
 *
 * When nothing airborne matches a query that LOOKS like a flight number, the palette offers
 * a schedule lookup rather than a dead end — a flight that has not taken off yet is the
 * single most common reason for an empty result.
 */

import { CalendarDays, Info, Plane, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { trackFeature } from '@/lib/feature-events';
import {
  FR24_LOOKUP_RE,
  classifyEmptyState,
  comparisonQuery,
  connectionQuery,
  matchScheduleFlights,
  normalizeQuery,
  rankLiveFlights,
  travelTools,
} from '@/lib/global-search.js';
import { hubLink } from '@/lib/hub-link.js';
import { boardIsForDay } from '@/lib/schedule-load.js';
import { FR24_LOOKUP_AVAILABLE } from '@/lib/fr24-lookup.js';
import { useFeed } from '../state/feed';
import { useSchedule } from '../state/schedule';
import { useUi } from '../state/ui';

const MAX_RESULTS = 20;
const SEARCH_LABEL = 'Search by flight number, route, tail number or two connecting flights';

/** One schedule row a query matched, as `matchScheduleFlights()` shapes it. */
type ScheduleMatch = {
  label: string;
  flight: {
    identification?: { number?: { default?: string } };
    airport?: { origin?: { code?: { iata?: string } } };
  };
};

export function SearchPalette() {
  const { searchOpen, setSearchOpen, select, openFr24, openAircraft, setTab, focusOn, seedConnection, followScheduleLink } = useUi();
  const { flights } = useFeed();
  const { boards, goto, preload, setCurrent } = useSchedule();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 150);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!searchOpen) { setQuery(''); setDebounced(''); }
  }, [searchOpen]);

  const { qNorm } = normalizeQuery(debounced) as { q: string; qNorm: string };

  const pair = connectionQuery(debounced);
  const hub = hubLink(qNorm, 'site');
  const route = comparisonQuery(qNorm);
  const groups = pair || hub || route ? [] : travelTools(debounced);
  const direct = Boolean(pair || groups.length);

  const matches = useMemo(() => {
    if (direct || qNorm.length < 2) return [];
    return (rankLiveFlights(flights, qNorm) as typeof flights).slice(0, MAX_RESULTS);
  }, [direct, flights, qNorm]);

  /**
   * Scheduled-but-not-airborne matches (inventory §4). A flight that has not taken off yet
   * is the single most common reason a search comes back empty, so the boards already loaded
   * are searched too and each hit navigates to its row rather than just to the tab.
   */
  const scheduleMatches = useMemo(() => {
    if (direct || qNorm.length < 2)
      return [] as { key: string; label: string; hub: string; day: number; flight: string }[];
    const seen = new Set<string>();
    const found: { key: string; label: string; hub: string; day: number; flight: string }[] = [];
    const nowMs = Date.now();
    for (const board of Object.values(boards)) {
      if (board.dir !== 'departures') continue;
      // The day this board was fetched for, as the dashboard names it now (boardIsForDay): past the
      // hub's midnight a board still kept under Today is Yesterday's. A board for none of the three
      // days the dashboard offers is not offered.
      const day = [-1, 0, 1].find((offset) => boardIsForDay(board, board.hub, offset, nowMs));
      if (day === undefined) continue;
      for (const match of matchScheduleFlights(board.rows, qNorm) as ScheduleMatch[]) {
        const ident = match.flight.identification?.number?.default || '';
        if (!ident || seen.has(ident)) continue;
        seen.add(ident);
        found.push({
          key: `${board.hub}-${ident}`,
          label: match.label,
          hub: match.flight.airport?.origin?.code?.iata || board.hub,
          // The board the match was found ON, not the viewer's current day: before a hub's
          // local rollover their day is -1, where this row does not exist.
          day,
          flight: ident,
        });
        if (found.length >= MAX_RESULTS) return found;
      }
    }
    return found;
  }, [direct, boards, qNorm]);

  /**
   * F043: the boards only populate once someone opens the Schedule tab or the idle warm-up
   * runs. A query that finds nothing anywhere kicks the preload so the same search a moment
   * later can answer — `preload()` is itself TTL-guarded, so this cannot stampede.
   */
  useEffect(() => {
    if (direct || hub || route?.href || qNorm.length < 2) return;
    if (matches.length || scheduleMatches.length) return;
    preload();
  }, [qNorm, direct, hub?.code, route?.href, matches.length, scheduleMatches.length, preload]);

  /**
   * A bare number means a UA flight number — "1234" and "UA1234" are the same query.
   * Null while the lookup cannot answer (see `FR24_LOOKUP_AVAILABLE`): the palette must not
   * offer a row that opens nothing.
   */
  const lookupIdent =
    FR24_LOOKUP_AVAILABLE && FR24_LOOKUP_RE.test(qNorm)
      ? qNorm.startsWith('UA')
        ? qNorm
        : `UA${qNorm}`
      : null;
  const empty = classifyEmptyState(qNorm) as { kind: string; display: string };
  /**
   * D5 (live audit Sep 28 2026): a registration that is not airborne (N14534 at the gate)
   * gets the aircraft dialog — what `?aircraft=` opens — before the Schedule tab.
   */
  const tailReg = empty.kind === 'tail' ? empty.display.toUpperCase() : null;

  // The row Enter acts on: always the first result of the CURRENT result set (F7).
  const firstValue =
    (pair ? 'pair' : groups[0]?.items[0]?.id) ??
    (route ? 'route' : null) ??
    matches[0]?.fr24id ??
    scheduleMatches[0]?.key ??
    (hub ? 'hub-board' : null) ??
    (qNorm.length >= 2
      ? tailReg
        ? `aircraft-${tailReg}`
        : lookupIdent
          ? `lookup-${lookupIdent}`
          : 'goto-schedule'
      : '');
  const [selected, setSelected] = useState('');
  useEffect(() => {
    setSelected(firstValue);
  }, [firstValue, qNorm]);

  /**
   * The contextual empty state (inventory §4). It is rendered in two places on purpose:
   * `CommandEmpty` only mounts while cmdk counts ZERO items, and the "Not airborne" group
   * below always offers at least the Schedule row — so relying on `CommandEmpty` alone
   * would silently swallow this sentence for every no-match query.
   */
  const emptyMessage =
    qNorm.length < 2
      ? 'Type a flight number, tail number, or route.'
      : empty.kind === 'flight'
        ? `${empty.display} is not airborne right now — ${
            FR24_LOOKUP_AVAILABLE
              ? 'try the schedule lookup below, or the Schedule tab.'
              : 'check the Schedule tab for its board.'
          }`
        : empty.kind === 'tail'
          ? `${empty.display} is not in the live feed right now.`
          : 'Nothing airborne matches that.';

  return (
    <CommandDialog
      open={searchOpen}
      onOpenChange={setSearchOpen}
      title="Find flights and plan a trip"
      description={SEARCH_LABEL}
      className="top-[12dvh] max-sm:top-4 [&_[data-slot=input-group]]:min-h-11"
    >
      <Command
        shouldFilter={false}
        value={selected}
        onValueChange={setSelected}
        label={SEARCH_LABEL}
      >
        <CommandInput
          className="min-h-11"
          placeholder="Flight, route, tail or two flights"
          value={query}
          onValueChange={(value) => {
            setQuery(value);
            if (!value || connectionQuery(value)) setDebounced(value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && query !== debounced) {
              event.preventDefault();
              event.stopPropagation();
              setDebounced(query);
            }
          }}
        />
        {!query && (
          <p className="px-3 pt-2 text-xs text-muted-foreground">
            Try <span className="font-mono">UA123</span>, <span className="font-mono">ORD to LGA</span>,{' '}
            <span className="font-mono">N14534</span> or <span className="font-mono whitespace-nowrap">UA708 / UA43</span>
          </p>
        )}
        <CommandList className="max-h-[min(26rem,60dvh)] pointer-coarse:[&_[cmdk-item]]:min-h-11">
          <CommandEmpty>{emptyMessage}</CommandEmpty>

          {pair ? (
            <CommandGroup heading="Connecting flights">
              <CommandItem value="pair" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_connection', 'search_palette');
                seedConnection(pair.inbound, pair.outbound);
                setTab('myflight', { scrollTo: 'myflight-check' });
                setSearchOpen(false);
              }}>
                <Plane aria-hidden="true" />
                Check my connection <span className="font-mono">{pair.inbound} → {pair.outbound}</span>
              </CommandItem>
            </CommandGroup>
          ) : null}

          {groups.map(({ heading, items }) => (
            <CommandGroup key={heading} heading={heading}>
              {items.map(({ id, title, hint, href }) => (
                <CommandItem key={id} value={id} className="min-h-11 [&>svg:last-child]:hidden" onSelect={() => {
                  trackFeature('search', 'choose_tool', 'search_palette');
                  setSearchOpen(false);
                  if (id === 'connect') setTab('myflight', { scrollTo: 'myflight-check' });
                  if (href) window.location.assign(href);
                  if (id === 'weather' || id === 'starlink') setTab(id);
                }}>
                  <span className="font-medium">{title}</span>{' '}
                  <span className="ml-auto text-right text-xs text-muted-foreground">{hint}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          ))}

          {hub ? (
            <CommandGroup heading={hub.code}>
              <CommandItem value="hub-board" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_airport', 'search_palette');
                setCurrent({ hub: hub.code, dir: 'departures' }, 'link');
                followScheduleLink(hub.code);
                setTab('schedule');
                setSearchOpen(false);
              }}>Departures at {hub.code}</CommandItem>
              <CommandItem value="hub-weather" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_airport', 'search_palette');
                setTab('weather', { scrollTo: `hub-card-${hub.code}` });
                setSearchOpen(false);
              }}>{hub.code} weather and FAA delays</CommandItem>
              <CommandItem value="hub-compare" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_airport', 'search_palette');
                window.location.assign(`/routes?from=${hub.code}`);
              }}>
                Compare flights from {hub.code}
              </CommandItem>
              <CommandItem value="hub-plan" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_airport', 'search_palette');
                window.location.assign(`/connections?hub=${hub.code}`);
              }}>
                Test a delay at {hub.code}
              </CommandItem>
              <CommandItem value="hub-guide" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_airport', 'search_palette');
                window.location.assign(hub.href);
              }}>
                {hub.code} airport guide
              </CommandItem>
            </CommandGroup>
          ) : null}

          {route ? (
            <CommandGroup heading="Plan this route">
              <CommandItem value="route" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_route', 'search_palette');
                window.location.assign(route.href);
              }}>
                Compare flights <span className="font-mono">{route.from} → {route.to}</span>
              </CommandItem>
            </CommandGroup>
          ) : null}

          {matches.length > 0 ? (
            <CommandGroup heading="Airborne now">
              {matches.map((flight) => (
                // The shadcn item appends a hidden check icon with its own `ml-auto`; two auto
                // margins split the free space and the aircraft column drifted with the ident
                // length (F66). These rows never show a check, so the icon is hidden.
                <CommandItem
                  key={flight.fr24id}
                  value={flight.fr24id}
                  className="[&>svg:last-child]:hidden"
                  onSelect={() => {
                    trackFeature('search', 'choose_live', 'search_palette');
                    select({ kind: 'flight', flight });
                    // An airborne result goes to the map, centred on the flight (legacy parity).
                    if (Number.isFinite(flight.lat) && Number.isFinite(flight.lon)) {
                      focusOn(flight.lat, flight.lon);
                    }
                    setSearchOpen(false);
                  }}
                >
                  <Plane aria-hidden="true" />
                  {/* Fixed-width ident so the route column starts in the same place for
                      UA19 and UA1844 (7ch also fits a UAL callsign fallback). */}
                  <span className="w-[7ch] shrink-0 font-mono font-medium">
                    {flight.flightIATA || flight.callsign}
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground">
                    {flight.origin || '?'} → {flight.dest || '?'}
                  </span>
                  <span className="ml-auto text-right font-mono text-xs text-muted-foreground tabular-nums">
                    {flight.acType} {flight.reg}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}

          {scheduleMatches.length > 0 ? (
            <CommandGroup heading="On a loaded board">
              {scheduleMatches.map((match) => (
                <CommandItem
                  key={match.key}
                  value={match.key}
                  onSelect={() => {
                    trackFeature('search', 'choose_schedule', 'search_palette');
                    goto({ hub: match.hub, dir: 'departures', day: match.day, flight: match.flight });
                    setTab('schedule');
                    setSearchOpen(false);
                  }}
                >
                  <span className="font-mono text-muted-foreground">{match.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}

          {!direct && !hub && !route && qNorm.length >= 2 && matches.length === 0 && scheduleMatches.length === 0 ? (
            <>
              {/* role=presentation for the same reason cmdk gives its own CommandEmpty one:
                  this sits inside the list's role="listbox" and is not an option. */}
              <p role="presentation" className="px-3 pt-3 pb-1 text-xs text-muted-foreground">
                {emptyMessage}
              </p>
              <CommandGroup heading="Not airborne">
                {tailReg ? (
                  <CommandItem
                    value={`aircraft-${tailReg}`}
                    onSelect={() => {
                      trackFeature('search', 'choose_aircraft', 'search_palette');
                      openAircraft(tailReg);
                      setSearchOpen(false);
                    }}
                  >
                    <Info aria-hidden="true" />
                    Open aircraft details for{' '}
                    <span className="font-mono font-medium">{tailReg}</span>
                  </CommandItem>
                ) : null}
                {lookupIdent ? (
                  <CommandItem
                    value={`lookup-${lookupIdent}`}
                    onSelect={() => {
                      trackFeature('search', 'choose_lookup', 'search_palette');
                      openFr24(lookupIdent);
                      setSearchOpen(false);
                    }}
                  >
                    <Search aria-hidden="true" />
                    Look up <span className="font-mono font-medium">{lookupIdent}</span> times and
                    gates
                  </CommandItem>
                ) : null}
                <CommandItem
                  value="goto-schedule"
                  onSelect={() => {
                    trackFeature('search', 'choose_tool', 'search_palette');
                    setTab('schedule');
                    setSearchOpen(false);
                  }}
                >
                  <CalendarDays aria-hidden="true" />
                  Open the Schedule tab
                </CommandItem>
              </CommandGroup>
            </>
          ) : null}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
