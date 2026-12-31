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

import { CalendarDays, CloudRain, History, Info, Plane, PlaneTakeoff, Route, Search, Split, X, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { DepartureChoices } from './DepartureChoices';
import { departureLabel } from '@/lib/departure-choices';
import { connectionLeg } from '@/lib/connection-seed';
import { trackFeature, trackSignal } from '@/lib/feature-events';
import { flightSearchOutcome, rankedScheduleMatches } from '@/lib/search-outcome';
import { endSearchAttempt } from '@/lib/search-resolution';
import { flightPagePath, parseFlightIdent } from '@/lib/flight-page.js';
import {
  classifyEmptyState,
  comparisonQuery,
  connectionQuery,
  flightActions,
  normalizeQuery,
  rankLiveFlights,
  travelTools,
} from '@/lib/global-search.js';
import { hubLink } from '@/lib/hub-link.js';
import { FR24_LOOKUP_AVAILABLE } from '@/lib/fr24-lookup.js';
import { useVisibleSignal } from '../hooks/useVisibleSignal';
import { useFeed } from '../state/feed';
import { closeOverlays } from '../state/follow-link';
import { useSchedule } from '../state/schedule';
import { useUi } from '../state/ui';

const MAX_RESULTS = 20;
const TOOL_ICONS: Record<string, typeof Plane> = {
  find: Search, connect: Route, alternatives: CalendarDays, compare: PlaneTakeoff, layovers: Split,
  plan: History, weather: CloudRain, fleet: Plane, starlink: Zap,
};
const TOOL_ACTIONS: Record<string, Parameters<typeof trackFeature>[1]> = {
  connect: 'choose_checker', find: 'flight', alternatives: 'alternatives', compare: 'compare_flights',
  layovers: 'compare_layovers', plan: 'connections', fleet: 'fleet', weather: 'weather', starlink: 'starlink',
};
const SEARCH_LABEL = 'Search by flight number, route, tail number or two connecting flights';

export function SearchPalette() {
  const ui = useUi();
  const { searchOpen, setSearchOpen, select, openFr24, openAircraft, focusOn, seedConnection, followScheduleLink } = ui;
  const visible = useVisibleSignal('search', 'visible', 'search_palette', searchOpen);
  const { flights } = useFeed();
  const { boards, goto, preload, setCurrent } = useSchedule();
  const [query, setQuery] = useState('');
  const lastEdit = useRef(0);
  const [debounced, setDebounced] = useState('');
  // Mobile keyboards can cover most of the layout viewport without changing dvh.
  // Keep every result reachable in the scroller above the keyboard.
  const [viewportHeight, setViewportHeight] = useState<number>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!searchOpen || !viewport) return;
    const resize = () => setViewportHeight(viewport.height);
    resize();
    viewport.addEventListener('resize', resize);
    return () => viewport.removeEventListener('resize', resize);
  }, [searchOpen]);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 150);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!searchOpen) { setQuery(''); setDebounced(''); }
  }, [searchOpen]);

  const { qNorm } = normalizeQuery(debounced) as { q: string; qNorm: string };

  const previousQuery = useRef('');
  useEffect(() => {
    if (!searchOpen) endSearchAttempt('close');
    else if (previousQuery.current && previousQuery.current !== qNorm) endSearchAttempt('edit');
    previousQuery.current = searchOpen ? qNorm : '';
  }, [searchOpen, qNorm]);

  const pair = connectionQuery(debounced);
  const hub = hubLink(qNorm, 'site');
  const route = comparisonQuery(qNorm);
  const groups = pair || hub || route ? [] : travelTools(debounced);
  const direct = Boolean(pair || groups.length);

  const searchable = !direct && (qNorm.length >= 2 || Boolean(parseFlightIdent(qNorm)));
  const matches = useMemo(() => {
    if (!searchable) return [];
    return (rankLiveFlights(flights, qNorm) as typeof flights).slice(0, MAX_RESULTS);
  }, [searchable, flights, qNorm]);

  const scheduleMatches = useMemo(() => searchable
    ? rankedScheduleMatches(boards, qNorm, MAX_RESULTS)
    : [], [searchable, boards, qNorm]);

  const actions = !searchable ? null : flightActions(qNorm, matches);
  const alternatives = actions?.alternatives;
  const lookupIdent = FR24_LOOKUP_AVAILABLE ? actions?.ident : null;
  const outcome = useMemo(() => actions?.ident
    ? flightSearchOutcome(actions.ident, matches, scheduleMatches, boards)
    : null, [actions?.ident, matches, scheduleMatches, boards]);
  const fallback = Boolean(lookupIdent && outcome !== 'match_live' && outcome !== 'match_schedule');

  // A similar flight doesn't answer this query. Share the idle warm-up and
  // its cooldown even if a prefix was already visible in the live feed.
  const [checking, setChecking] = useState(false);
  const needsBoards = searchOpen && searchable && !hub && !route &&
    (outcome ? outcome !== 'match_live' && outcome !== 'match_schedule' : !matches.length && !scheduleMatches.length);
  useEffect(() => {
    let active = true;
    setChecking(false);
    if (needsBoards) preload(pending => {
      setChecking(true);
      const finish = () => { if (active) setChecking(false); };
      void pending.then(finish, finish);
    });
    return () => { active = false; };
  }, [qNorm, needsBoards, preload]);

  // Delay passive results until typing and board loading settle. Ignore feed refreshes
  // for an unchanged query. A quick fallback tap still counts the offered lookup.
  const reported = useRef({ result: false, lookup: false });
  useEffect(() => {
    reported.current = { result: false, lookup: false };
  }, [searchOpen, qNorm]);
  function offerLookup() {
    if (reported.current.lookup) return;
    reported.current.lookup = true;
    trackSignal('search', 'lookup_available', 'search_palette');
  }
  useEffect(() => {
    if (!searchOpen || !outcome || query !== debounced) return;
    // Capture the time to the rendered answer before the reporting delay.
    // Only a bucket leaves the page, and only for exact local matches.
    const elapsed = performance.now() - lastEdit.current;
    const timer = setTimeout(() => {
      if (document.visibilityState === 'hidden') return;
      if (fallback) offerLookup();
      if (!checking && !reported.current.result) {
        reported.current.result = true;
        trackSignal('search', outcome, 'search_palette');
        if (outcome === 'match_live' || outcome === 'match_schedule') {
          trackSignal('search', elapsed < 1000 ? 'result_under_1s' : elapsed < 3000 ? 'result_1_to_3s' : 'result_3s_plus', 'search_palette');
        }
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [searchOpen, query, debounced, checking, fallback, outcome]);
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
    (fallback ? `lookup-${lookupIdent}` : null) ??
    (outcome === 'match_schedule' ? scheduleMatches[0]?.key : null) ??
    matches[0]?.fr24id ??
    scheduleMatches[0]?.key ??
    (hub ? 'hub-board' : null) ??
    (searchable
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
   * `CommandEmpty` only mounts while cmdk counts ZERO items, and the "More options" group
   * below always offers at least the Schedule row — so relying on `CommandEmpty` alone
   * would silently swallow this sentence for every no-match query.
   */
  const emptyMessage =
    !searchable
      ? 'Type a flight number, tail number, or route.'
      : empty.kind === 'flight'
        ? checking
          ? 'Checking departures…'
          : outcome === 'no_coverage'
            ? 'Departure boards unavailable. Try the flight lookup or check its schedule below.'
            : outcome === 'partial_coverage'
              ? 'Only some departures are available. No exact match on those boards.'
              : 'No exact match in the live feed or loaded departures.'
        : empty.kind === 'tail'
          ? `${empty.display} is not in the live feed right now.`
          : 'Nothing airborne matches that.';

  // A keyboard search can begin above another flight. Dismiss its sheet and
  // clear its address when handing off to a tool, even on the current tab.
  function openTab(...args: Parameters<typeof ui.setTab>) {
    closeOverlays(ui, { keepAircraft: false });
    ui.setTab(...args);
  }

  // Keep the top live result selected for Enter. Its actions come before
  // partial matches, without using up any of the 20 live result slots.
  const renderLive = (rows: typeof flights, heading: string) => rows.length > 0 && (
    <CommandGroup heading={heading}>
      {rows.map((flight) => (
        // The shadcn item appends a hidden check icon with its own `ml-auto`; two auto
        // margins split the free space and the aircraft column drifted with the ident
        // length (F66). These rows never show a check, so the icon is hidden.
        <CommandItem
          key={flight.fr24id}
          value={flight.fr24id}
          className="min-h-11 pointer-fine:md:min-h-8"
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
  );

  const lookup = lookupIdent && (
    <CommandItem value={`lookup-${lookupIdent}`} className="min-h-11" onSelect={() => {
      if (fallback) offerLookup();
      trackFeature('search', 'choose_lookup', 'search_palette');
      if (fallback) openFr24(lookupIdent, 'search_miss');
      else openFr24(lookupIdent);
      setSearchOpen(false);
    }}>
      <Search aria-hidden="true" /> Times and gates for {lookupIdent}
    </CommandItem>
  );
  const scheduledRows = (rows: typeof scheduleMatches, heading = 'On a loaded board') => rows.length > 0 && (
    <CommandGroup heading={heading}>
      {rows.map(match => {
        const departure = match.exact && match.from && match.dep ? departureLabel(match.from, match.dep) : '';
        return (
          <CommandItem
            key={match.key}
            value={match.key}
            className="min-h-11"
            onSelect={() => {
              trackFeature('search', 'choose_schedule', 'search_palette');
              goto({ hub: match.hub, dir: match.dir, day: match.day, flight: match.flight, dep: match.dep });
              openTab('schedule');
            }}
          >
            <span className="font-mono">{match.label}</span>
            <span className="ml-auto text-right text-xs text-muted-foreground">
              {(match.dir === 'arrivals' || !departure) && <>
                {match.dir === 'arrivals' && 'Arrival · '}
                {match.day === 0 ? 'Today' : match.day > 0 ? 'Tomorrow' : 'Yesterday'}
              </>}
              {departure && <span className="block">Departs {match.from} · {departure}</span>}
              {match.stale && ' · Older board'}
            </span>
          </CommandItem>
        );
      })}
    </CommandGroup>
  );
  const flightShortcuts = actions && (
    <CommandGroup heading={actions.ident}>
      {!fallback && lookup}
      <CommandItem value="check-flight" onSelect={() => {
        trackFeature('search', 'check_connection', 'search_palette');
        seedConnection(actions.ident, '', connectionLeg(actions.leg?.origin, actions.leg?.dest));
        openTab('myflight', { scrollTo: 'myflight-check' });
      }}>
        <Route aria-hidden="true" /> Check connection after {actions.ident}
      </CommandItem>
      {alternatives && (
        <CommandItem value="alternatives" onSelect={() => {
          trackFeature('search', 'alternatives', 'search_palette');
          window.location.assign(alternatives.href);
        }}>
          <CalendarDays aria-hidden="true" /> Find alternatives
          <span className="font-mono">{alternatives.from} → {alternatives.to}</span>
        </CommandItem>
      )}
    </CommandGroup>
  );

  return (
    <CommandDialog
      open={searchOpen}
      onOpenChange={setSearchOpen}
      title="Find flights and plan a trip"
      description={SEARCH_LABEL}
      className="top-[min(12dvh,4rem)] max-sm:top-2 max-sm:max-w-[calc(100%-1rem)] pointer-coarse:top-2 [&_[data-slot=input-group]]:min-h-11"
    >
      <Command
        ref={visible}
        shouldFilter={false}
        value={selected}
        onValueChange={setSelected}
        label={SEARCH_LABEL}
        className="max-h-[85dvh] [&_[data-slot=command-input-wrapper]]:shrink-0 [&_[data-slot=command-input-wrapper]]:pr-12"
        style={viewportHeight ? { maxHeight: `min(85dvh, ${Math.max(120, viewportHeight - 24)}px)` } : undefined}
      >
        <CommandInput
          className="min-h-11"
          placeholder="Flight, route, tail or pair"
          autoCapitalize="characters"
          spellCheck={false}
          value={query}
          onValueChange={(value) => {
            lastEdit.current = performance.now();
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
        <button type="button" aria-label="Close search" onClick={() => setSearchOpen(false)}
          className="absolute top-2 right-1 flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">
          <X aria-hidden="true" className="size-4" />
        </button>
        {!query && (
          <p className="px-3 pt-2 text-xs text-muted-foreground">
            Try <span className="font-mono">UA123</span>, <span className="font-mono">ORD to LGA</span>,{' '}
            <span className="font-mono">N14534</span> or <span className="font-mono whitespace-nowrap">UA708 / UA43</span>
          </p>
        )}
        <CommandList className="min-h-0 max-h-[min(32rem,68dvh)] [&_[cmdk-item]>svg:last-child]:hidden pointer-coarse:[&_[cmdk-item]]:min-h-11">
          <CommandEmpty>{emptyMessage}</CommandEmpty>

          {pair ? (
            <CommandGroup heading="Connecting flights">
              <CommandItem value="pair" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_connection', 'search_palette');
                seedConnection(pair.inbound, pair.outbound);
                openTab('myflight', { scrollTo: 'myflight-check' });
              }}>
                <Plane aria-hidden="true" />
                Check my connection <span className="font-mono">{pair.inbound} → {pair.outbound}</span>
              </CommandItem>
            </CommandGroup>
          ) : null}

          {groups.map(({ heading, items }) => (
            <CommandGroup key={heading} heading={heading}>
              {items.map(({ id, title, hint, href }) => {
                const Icon = TOOL_ICONS[id];
                return (
                  <CommandItem key={id} value={id} className="min-h-11" onSelect={() => {
                    trackFeature('search', TOOL_ACTIONS[id] ?? 'choose_tool', 'search_palette');
                    if (id === 'connect') openTab('myflight', { scrollTo: 'myflight-check' });
                    else if (id === 'fleet') openTab('fleet', { scrollTo: 'fleet-lookup-zone' });
                    else if (id === 'weather' || id === 'starlink') openTab(id);
                    else if (href) window.location.assign(href);
                  }}>
                    <Icon aria-hidden="true" />
                    <span className="font-medium">{title}</span>{' '}
                    <span className="ml-auto text-right text-xs text-muted-foreground max-[360px]:hidden">{hint}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ))}

          {hub ? (
            <CommandGroup heading={hub.code}>
              <CommandItem value="hub-board" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_airport', 'search_palette');
                setCurrent({ hub: hub.code, dir: 'departures' }, 'link');
                followScheduleLink(hub.code);
                openTab('schedule');
              }}>Departures at {hub.code}</CommandItem>
              <CommandItem value="hub-weather" className="min-h-11" onSelect={() => {
                trackFeature('search', 'choose_airport', 'search_palette');
                openTab('weather', { scrollTo: `hub-card-${hub.code}` });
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

          {fallback && lookupIdent && (
            <>
              <p role="presentation" className="px-3 pt-3 pb-1 text-xs text-muted-foreground">{emptyMessage}</p>
              <CommandGroup>
                {lookup}
                <DepartureChoices key={lookupIdent} ident={lookupIdent} palette />
                <CommandItem value="flight-history" className="min-h-11" onSelect={() => {
                  trackFeature('search', 'flight_page', 'search_palette');
                  window.location.assign(flightPagePath(lookupIdent));
                }}>
                  <History aria-hidden="true" /> Schedule and history for {lookupIdent}
                </CommandItem>
              </CommandGroup>
            </>
          )}
          {outcome === 'match_schedule' && scheduledRows(scheduleMatches.filter(match => match.exact))}
          {renderLive(actions ? matches.slice(0, 1) : matches, actions && outcome !== 'match_live' ? 'Similar live flights' : 'Airborne now')}
          {matches.length > 0 && flightShortcuts}
          {actions && renderLive(matches.slice(1), 'More live flights')}
          {outcome === 'match_live' && scheduledRows(scheduleMatches.filter(match => match.exact))}
          {actions ? scheduledRows(scheduleMatches.filter(match => !match.exact), 'Similar scheduled flights') : scheduledRows(scheduleMatches)}
          {matches.length === 0 && scheduleMatches.length > 0 && flightShortcuts}

          {searchable && !hub && !route && matches.length === 0 && scheduleMatches.length === 0 ? (
            <>
              {/* role=presentation for the same reason cmdk gives its own CommandEmpty one:
                  this sits inside the list's role="listbox" and is not an option. */}
              {!fallback && <p role="presentation" className="px-3 pt-3 pb-1 text-xs text-muted-foreground">
                {emptyMessage}
              </p>}
              {flightShortcuts}
              <CommandGroup heading="More options">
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
                <CommandItem
                  value="goto-schedule"
                  onSelect={() => {
                    trackFeature('search', 'choose_tool', 'search_palette');
                    openTab('schedule');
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
