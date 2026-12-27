/**
 * Schedule — the departure and arrival boards for the nine tracked hubs (inventory §20).
 *
 * The store owns loading policy and the raw rows; this view owns everything a viewer can
 * change and everything derived from it. A few decisions worth stating:
 *
 *  - The filters that feed the derived model are DEBOUNCED (120 ms) while the inputs stay
 *    controlled and instant. Typing into "Find in board" on a 700-row ORD board otherwise
 *    reclassifies and re-risk-scores the whole thing on every keystroke.
 *  - Changing hub, direction or day resets the four contextual filters (route type, wifi,
 *    time range, delay risk) and nothing else. Those four describe a board; a status filter
 *    or a search term describes what the viewer is looking for, and silently dropping it on
 *    a hub switch is the more annoying failure.
 *  - The board loads from an effect keyed on the selection, so a deep link (`?hub=DEN`), the
 *    search palette's `goto` and a click on the hub select all take the same path.
 *  - A hub link that ARRIVES here from another tab or an overlay (`scheduleLink`, a new `seq`)
 *    clears every filter, both copies, so the board lands where a cold load of
 *    `/?tab=schedule&hub=DEN` lands (the links plan, ruling 9). It also puts the sort back to Time ascending, where a cold load starts: the
 *    one sort with the NOW line and the scroll to it (Fleet keeps its sort, which anchors
 *    nothing). The follow has already set the board itself. A hub link followed while Schedule is
 *    showing does not bump `seq`: the status, type and search filters and the sort stay (ruling
 *    2), and a new board resets its four contextual filters as any board change does.
 *  - AeroDataBox is credited before any other provider in the footer — the schedules are
 *    theirs, and crediting Flightradar24 here was a ToS violation. FR24 credit belongs to
 *    live aircraft positions only.
 */

import { CalendarDays, Plane, RotateCw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { trackFeature, trackWatch } from '@/lib/feature-events';
import { getTypicalFleetStats } from '@/lib/equipment-swaps.js';
import { faaFeedCurrent } from '@/lib/faa-freshness.js';
import { getHubDayLabel } from '@/lib/hubTz.js';
import {
  boardAsOfMs,
  boardConditionAt,
  boardIsForDay,
  boardLoadMessage,
  emptyBoardReason,
  formatBoardAsOf,
  shouldAutoScroll,
} from '@/lib/schedule-load.js';
import { analyzeSwapImpact } from '@/lib/swap-impact.js';
import { trackHubView } from '@/lib/view-tracking.js';
import { useFeed } from '../state/feed';
import { useFleet } from '../state/fleet';
import { useMediaQuery, usePageVisible } from '../state/hooks';
import { useIrops } from '../state/irops';
import { boardKey, useHubHealth, useSchedule } from '../state/schedule';
import type { BoardDirection, EquipmentSwap } from '../state/schedule';
import { useUi } from '../state/ui';
import { useWatch } from '../state/watch';
import { useWeather } from '../state/weather';
import { ScheduleControls } from './schedule/ScheduleControls';
import { ScheduleStats } from './schedule/ScheduleStats';
import { ScheduleTable } from './schedule/ScheduleTable';
import type { EmptyReason, ScheduleTableHandle } from './schedule/ScheduleTable';
import { StalenessBanner } from './schedule/StalenessBanner';
import type { BoardCondition } from './schedule/StalenessBanner';
import { SwapSummary } from './schedule/SwapSummary';
import { EMPTY_FILTERS, aircraftOptions, useBoardModel } from './schedule/useBoardModel';
import type { BoardFilters, RowModel, SortColumn } from './schedule/useBoardModel';

/** How long a filter change waits before the board is recomputed. */
const RENDER_DEBOUNCE_MS = 120;

/** The board's opening sort: the only one with the NOW divider and the scroll to it. */
const DEFAULT_SORT: { column: SortColumn; asc: boolean } = { column: 'time', asc: true };

/** Contextual filters describe a BOARD, so they reset when the board changes. */
const CONTEXTUAL_FILTERS = {
  routeType: '',
  starlink: '',
  timeRange: '',
  risk: '',
} satisfies Partial<BoardFilters>;

export default function ScheduleView() {
  const schedule = useSchedule();
  const { current, boards, loading, errors, load, refresh, nowSec } = schedule;
  const { hub, dir, day } = current;

  const feed = useFeed();
  const fleet = useFleet();
  const weather = useWeather();
  const irops = useIrops();
  const watch = useWatch();
  const ui = useUi();
  const hubHealth = useHubHealth();
  const desktop = useMediaQuery('(min-width: 768px)');
  const pageVisible = usePageVisible();

  const [filters, setFilters] = useState<BoardFilters>(EMPTY_FILTERS);
  const [debouncedFilters, setDebouncedFilters] = useState<BoardFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<{ column: SortColumn; asc: boolean }>(DEFAULT_SORT);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const tableRef = useRef<ScheduleTableHandle>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedFilters(filters), RENDER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [filters]);

  // One load path for every way the selection can change: the controls, a deep link, and the
  // search palette's `goto` all just set `current`.
  //
  // A board held in memory is shown only for the hub day it was fetched for (boardIsForDay): at the
  // hub's midnight the same key names the next day. Such a board is replaced once, by the load a
  // reload would make, when the tab renders while it is being looked at; a view kept mounted behind
  // another tab, or on a hidden page, renders too, and asks nothing until it is shown. Meanwhile
  // the tab shows its loading state, or its error state if that load fails, and never the old day.
  // There is no timer.
  const nowMs = Date.now();
  const key = boardKey(hub, dir, day);
  const stored = boards[key];
  const board = boardIsForDay(stored, hub, day, nowMs) ? stored : undefined;
  const otherDay = Boolean(stored) && !board;
  const replaceOtherDay = otherDay && ui.tab === 'schedule' && pageVisible;
  const isLoading = Boolean(loading[key]);
  const error = errors[key];
  useEffect(() => {
    if (!hub) return;
    if (board || loading[key]) return;
    if (otherDay && (!replaceOtherDay || errors[key])) return;
    void load(hub, dir, day);
    // `boards`/`loading`/`errors` are read, not depended on: a board landing must not re-trigger a
    // load, and the guard above already reads their current values. `stored` is a dependency: a
    // board asked for just before the hub's midnight that lands after it is the old day's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub, dir, day, key, load, stored, replaceOtherDay]);

  // A hub counts as viewed when the Schedule tab shows its board, with why it shows it. A board
  // set while another tab shows (`/?hub=DEN` on Live) counts when Schedule opens; a board with no
  // reason (a search result, a hub set without a `how`) sends nothing.
  const { hubHow } = schedule;
  useEffect(() => {
    if (ui.tab === 'schedule' && hub && hubHow) trackHubView(hub, hubHow);
  }, [ui.tab, hub, hubHow]);

  // Reset the four board-shaped filters whenever the board changes.
  useEffect(() => {
    setFilters((prev) => ({ ...prev, ...CONTEXTUAL_FILTERS }));
  }, [hub, dir, day]);

  // A hub link arrived from another tab (`scheduleLink`; contract: act on a new `seq` only, keyed
  // on `seq`, never `hub`). Every filter goes, both copies, not only status, type and search: on
  // a board already showing that hub, Departures and its default day, nothing else resets the four
  // contextual filters. The sort goes back to Time ascending, where a cold load starts and the only
  // sort with the NOW line.
  //
  // A cold load of today's board scrolls to NOW, and so does an arrival. The store raises that
  // scroll itself only when a board loads fresh (`autoScroll`, the effect below), so an arrival at a
  // board already loaded this session asks for it here (`arrivalScroll`): once, on the commit after
  // this reset, when the default sort and the empty filters are the ones on screen. A board that is
  // not loaded yet loads fresh and the store's own scroll runs, so the arrival adds none.
  //
  // The effect's first run skips the reset. The view is new then: the first arrival mounts it in
  // the same commit, or the error boundary's "Try again" remounts it. Its filters are empty by
  // construction, so there is nothing to reset. It still asks for the scroll: a first visit
  // through a hub link to a board the idle preload already loaded (it raises no scroll) must land
  // on NOW as a cold load does. A
  // remount replays the last `seq`, so "Try again" on today's board may also scroll to NOW once;
  // that is accepted (it is where a fresh view of that board starts).
  const { scheduleLink } = ui;
  const seenLinkSeq = useRef(0);
  const linkEffectRan = useRef(false);
  const [arrivalScroll, setArrivalScroll] = useState<{ key: string } | null>(null);
  useEffect(() => {
    const fresh = !linkEffectRan.current;
    linkEffectRan.current = true;
    if (!scheduleLink || scheduleLink.seq === seenLinkSeq.current) return;
    seenLinkSeq.current = scheduleLink.seq;
    if (boards[key]) setArrivalScroll({ key });
    if (fresh) return;
    setFilters(EMPTY_FILTERS);
    setDebouncedFilters(EMPTY_FILTERS);
    setSort(DEFAULT_SORT);
  }, [scheduleLink]);

  // The rows are dated against the day the board on screen was fetched for, which is the day the
  // selected offset means now (a memo on [hub, day] kept the old day past the hub's midnight).
  const dayStartSec = board?.dayStartSec ?? 0;

  const rows = board?.rows ?? [];
  const swaps = board?.swaps ?? [];

  const model = useBoardModel({
    rows,
    hub,
    dir,
    day,
    dayStartSec,
    nowSec: nowSec(),
    meta: board?.meta ?? null,
    filters: debouncedFilters,
    sort,
    swaps,
    liveFlights: feed.flights,
    liveFeedTs: feed.lastGoodTs,
    lookupReg: feed.lookupReg,
    fleetDb: fleet.fleetDb,
    fleetByReg: fleet.fleetByReg,
    starlinkTails: fleet.starlink.tails,
    expressByReg: fleet.expressByReg,
    special: fleet.special,
    faaIndex: weather?.faaIndex ?? {},
    faaAvailable: faaFeedCurrent(weather),
    weatherOpsByHub: weather?.weatherOpsByHub ?? {},
    nas: weather?.nas ?? null,
    hubOtp: hubHealth.byHub,
    iropsHubRates: irops.hubRates,
  });

  // The rows' "as of" note, formatted against the clock at this render, not inside a memo: a board
  // from another hub-local day carries its date ("Dec 11, 3:10 PM CST"), and one left on screen
  // past the hub's midnight gains it on the next render (formatBoardAsOf).
  const asOfMs = board ? (boardAsOfMs(board.meta, board.fetchedAt) as number) : 0;
  const asOf = board ? (formatBoardAsOf(asOfMs, model.hubTz, nowMs) as string) : '';

  // The count is the board's RAW row total, not `model.rows.length`: the shipped line
  // reported what the cached response carried, and a filtered view must not make the
  // cached board look smaller than it is.
  const cacheNote = useMemo(
    () => (board ? (boardLoadMessage({ fromCache: board.fromCache, count: board.rows.length }) as string) : ''),
    [board],
  );

  // When this board object was first shown. The staleness banner is an alert region and the view
  // re-renders every second, so its age, tone and stamp are judged at this moment and held while
  // the board stays on screen; a new board object (a load, a refresh, a search jump, another
  // board picked) is judged afresh. The quiet "data as of" label follows the clock
  // (boardConditionAt).
  const shownAtMs = useMemo(() => Date.now(), [board]);

  const condition: BoardCondition = board
    ? (boardConditionAt(board, { asOfMs, timeZone: model.hubTz, shownAtMs, nowMs }) as BoardCondition)
    : { kind: 'none', message: '', suffix: '', tone: 'muted', icon: '' };

  // One-shot: anchor a freshly loaded TODAY board at NOW, never on a filter re-render and
  // never while the viewer is on another tab. `shouldAutoScroll` also checks that the signal
  // was raised BY the board on screen — a slow load for a board the viewer has since
  // navigated away from still completes, and must not drag this one to a NOW line.
  const { pendingGoto, clearGoto } = schedule;
  const jumpingToRow = pendingGoto?.board === key;
  const lastAnchored = useRef(0);
  useEffect(() => {
    if (ui.tab !== 'schedule') return;
    if (model.firstFutureIndex < 0 && !jumpingToRow) return;
    if (!shouldAutoScroll(schedule.autoScroll, key, lastAnchored.current)) return;
    lastAnchored.current = schedule.autoScroll!.n;
    // Consume the default scroll without queuing a frame that undoes a search jump.
    if (!jumpingToRow) tableRef.current?.scrollToNow(false);
  }, [schedule.autoScroll, key, ui.tab, model.firstFutureIndex, jumpingToRow]);

  // An arrival at a board already loaded this session (set by the `scheduleLink` effect above):
  // scroll to NOW once, on the commit where the arrival's reset is on screen, then never again for
  // it, whatever lands later. Nothing to scroll to on a board with no NOW line (not today's).
  useEffect(() => {
    if (!arrivalScroll) return;
    setArrivalScroll(null);
    if (arrivalScroll.key !== key || ui.tab !== 'schedule' || model.firstFutureIndex < 0) return;
    tableRef.current?.scrollToNow(false);
  }, [arrivalScroll, key, ui.tab, model.firstFutureIndex]);

  // Wait for the requested board, then reveal the row if it still exists.
  useEffect(() => {
    if (!pendingGoto) return;
    if (pendingGoto.board !== key) { clearGoto(); return; }
    if (isLoading) return;
    const found = tableRef.current?.revealFlight(pendingGoto.flight, pendingGoto.dep);
    if (!found && board && Object.values(debouncedFilters).some(Boolean)) {
      // A filter from the last board may hide the selected row. Clear it
      // only on a failed jump, then reveal the precise departure once.
      setFilters(EMPTY_FILTERS);
      setDebouncedFilters(EMPTY_FILTERS);
      return;
    }
    clearGoto();
  }, [pendingGoto, key, isLoading, board, model.rows, debouncedFilters, clearGoto]);

  const impactsFor = useCallback(
    (swap: EquipmentSwap) =>
      analyzeSwapImpact(swap.oldAc, swap.newAc, swap.reg || '', {
        getTypicalFleetStats: (code: string) =>
          getTypicalFleetStats(code, fleet.fleetDb, fleet.starlink.tails),
        fleetByReg: fleet.fleetByReg,
        starlinkTails: fleet.starlink.tails,
      }) as { cls: string }[],
    [fleet.fleetDb, fleet.fleetByReg, fleet.starlink.tails],
  );

  const onFilters = useCallback(
    (patch: Partial<BoardFilters>) => setFilters((prev) => ({ ...prev, ...patch })),
    [],
  );

  const onSort = useCallback((column: SortColumn) => {
    setSort((prev) => (prev.column === column ? { column, asc: !prev.asc } : { column, asc: true }));
  }, []);

  const onToggleWatch = useCallback(
    (row: RowModel) => {
      trackWatch(watch.toggle(row.ident, row.watchRoute, row.status.text), 'schedule');
    },
    [watch],
  );

  // Both layouts keep the selected board row’s leg, even if its flight number repeats.
  const { select } = ui;
  const onOpenFlight = useCallback(
    (row: RowModel) => {
      if (!row.ident || row.ident === '—') return;
      trackFeature('flight_detail', 'open', 'schedule');
      select({ kind: 'ident', ident: row.ident, source: 'schedule', leg: row.leg });
    },
    [select],
  );

  const aircraft = useMemo(
    () => aircraftOptions(rows).map((option) => ({ value: option.code, label: option.label })),
    [rows],
  );

  const dayLabel = (getHubDayLabel(hub || 'ORD', day) as string) ?? '';
  const showJumpToNow = day === 0 && model.firstFutureIndex >= 0;

  // F14: an empty table is not always "your filters". A 200 with no rows and partial:true is
  // the provider failing (the banner above already says so) — unless the server says it held the
  // fetch back for budget (meta.providerDeferred), which is "not loaded yet"; with no filters and
  // a clean response, the day simply has no published board yet.
  const emptyReason = emptyBoardReason({
    rawCount: rows.length,
    partial: board?.partial,
    deferred: Boolean(board?.meta?.providerDeferred),
  }) as EmptyReason;
  const dayWord = ['Yesterday', 'Today', 'Tomorrow'][day + 1] ?? dayLabel;
  const emptySubject = `${dayWord.toLowerCase()}'s ${hub} ${dir} (${dayLabel})`;
  const windowKey = `${key}|${JSON.stringify(debouncedFilters)}|${sort.column}:${sort.asc}`;
  const onClearFilters = useCallback(() => {
    setFilters(EMPTY_FILTERS);
    setDebouncedFilters(EMPTY_FILTERS);
  }, []);

  return (
    // From `md` up there is no `h-full`: the toolbar and the seven stat cards are tall enough
    // that a height-locked column would squeeze the table, so the tab area scrolls and the
    // table keeps its own scroll height. Below `md` the controls and stats are compact, so the
    // column IS height-locked and the flight list takes exactly the space that is left — one
    // scroller, nothing hidden under the bottom chrome (the list keeps a 12rem floor, and the
    // tab area scrolls on a screen too short for even that).
    // `data-link-self`: the board's own hub prints plain in its rows (ruling 1), and the link audit
    // reads it here (src/lib/link-guard.js).
    <div data-link-self={hub || undefined} className="flex min-h-0 flex-col gap-2 p-2 max-md:h-full md:p-3">
      <ScheduleControls
        hub={hub}
        dir={dir}
        day={day}
        filters={filters}
        aircraftOptions={aircraft}
        drawerOpen={drawerOpen}
        desktop={desktop}
        loading={isLoading}
        showJumpToNow={showJumpToNow}
        onHub={(next) => schedule.setCurrent({ hub: next }, 'chosen')}
        onDir={(next: BoardDirection) => schedule.setCurrent({ dir: next })}
        onDay={(next) => schedule.setCurrent({ day: next })}
        onFilters={onFilters}
        onDrawerOpen={setDrawerOpen}
        onRefresh={refresh}
        onJumpToNow={() => tableRef.current?.scrollToNow(true)}
      />

      {!hub ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
          <CalendarDays aria-hidden="true" className="size-6" />
          <p className="text-xs">Select a hub to load schedule data</p>
        </div>
      ) : error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <TriangleAlert aria-hidden="true" className="size-6" />
          <p className="text-xs">Error loading schedule: {error}</p>
          <p className="text-[10px] text-muted-foreground">Try again in a moment</p>
          <Button size="sm" onClick={refresh}>
            <RotateCw aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : (isLoading && !board) || otherDay ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            <Plane aria-hidden="true" className="mr-1 inline size-3.5 align-[-2px]" />
            Loading {hub} {dir} for {dayLabel}…
          </p>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <>
          <SwapSummary swaps={swaps} impactsFor={impactsFor} onOpenFilters={() => setDrawerOpen(true)} />
          <ScheduleStats
            compact={!desktop}
            // The board's age and the cache line ride on the strip's one meta line rather than
            // stacking a line each under it. "data as of …" takes a capital when it opens the line.
            footnote={
              cacheNote || condition.kind === 'age-chip' ? (
                <>
                  {cacheNote ? <span data-testid="sched-cache-note">{cacheNote}</span> : null}
                  {cacheNote && condition.kind === 'age-chip' ? ' · ' : null}
                  {condition.kind === 'age-chip' ? (
                    // Unbroken, so a wrap never splits "1:59 PM CST" from "data as of".
                    <span data-testid="sched-age-chip" className="whitespace-nowrap">
                      {cacheNote
                        ? condition.message
                        : condition.message.charAt(0).toUpperCase() + condition.message.slice(1)}
                    </span>
                  ) : null}
                </>
              ) : undefined
            }
            stats={model.stats}
            dir={dir}
            dayLabel={dayLabel}
            hub={hub}
            hubDisruptionMinutes={
              board?.meta?.hubDisruptionMinutes != null ? Number(board.meta.hubDisruptionMinutes) : null
            }
          />
          {condition.kind === 'banner' ? <StalenessBanner condition={condition} onRetry={refresh} /> : null}
          <ScheduleTable
            ref={tableRef}
            rows={model.rows}
            dividerIndex={model.dividerIndex}
            dividerLabel={model.dividerLabel}
            firstFutureIndex={model.firstFutureIndex}
            sort={sort}
            onSort={onSort}
            isWatched={watch.isWatched}
            onToggleWatch={onToggleWatch}
            onExplainDelay={(context) => {
              trackFeature('schedule', 'explain_delay', 'schedule');
              ui.openDelayExplain(context);
            }}
            boardAsOf={asOf}
            windowKey={windowKey}
            emptyReason={emptyReason}
            emptySubject={emptySubject}
            onClearFilters={onClearFilters}
            compact={!desktop}
            visibleBoard={ui.tab === 'schedule' ? key : undefined}
            onOpenFlight={onOpenFlight}
            dir={dir}
          />
          <p className="text-center text-[9px] text-muted-foreground">
            Schedule data via{' '}
            <a
              href="https://aerodatabox.com"
              target="_blank"
              rel="noopener noreferrer"
              // Primary like every other link; bb-ok green reads as a status (DESIGN.md Colour).
              className="text-primary underline"
            >
              AeroDataBox
            </a>{' '}
            · United flights only · All times {hub || 'selected hub'} local (
            <b>{model.tzAbbrev}</b>)
          </p>
        </>
      )}
    </div>
  );
}
