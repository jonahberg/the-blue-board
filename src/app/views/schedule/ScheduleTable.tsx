/**
 * The board itself: ten columns, a NOW divider, and one row per flight.
 *
 * Three things in here are load-bearing rather than decorative.
 *
 * **DELAY / RISK is "facts beat predictions".** A row with a known actual-or-estimated delta
 * shows the REAL delay; only a future row without one shows a prediction, and that prediction
 * always carries the word "risk" so it can never be read as a fact. The shipped board once
 * displayed "V.HIGH" next to a flight already running 140 minutes late. Since Nov 2026 LOW is
 * quiet muted text ("low risk") and only MOD and up are pills (`riskControl()`), because a
 * column of 96 identical green pills hid the one that mattered.
 *
 * **The NOW divider sits after the last resolved-past row**, placed on the EFFECTIVE row time
 * (`max(scheduled, estimated)` when there is no real time) so a held flight is never counted
 * as resolved, and one held row can no longer drag the line above hours of departed flights
 * (board-now.js). It only appears on today's board under the default time-ascending sort,
 * because a "now" line halfway down a list sorted by flight number means nothing.
 *
 * **Only a window of rows is painted** (schedule-window.js): a 640-row board laid out in full
 * cost ~360 ms of style + layout every time the tab was shown again. The window opens around
 * NOW, grows on request, and follows "jump to now" and the search palette to rows outside it.
 *
 * **A tail from live tracking says so.** The schedule feed omits registrations constantly; a
 * backfilled tail is real but it is not what the provider sent, and the tooltip says which.
 *
 * The scroll container, not the window, is the scroll parent: `offsetTop` inside it is what
 * "jump to now" and the palette's row highlight measure against.
 *
 * **Below `md` the same window paints a list, not the table** (`compact`). At 390 px the
 * ten-column table was 1,065 px wide: tail, seats, Wi-Fi, status, LIVE and the watch eye were
 * all off-screen with no hint that they existed (audit Oct 3 2026). The phone list
 * (`SchedulePhoneRow`) keeps everything that makes this component work — the painted window,
 * the NOW divider, `data-row-index` / `data-flight-row`, jump-to-now and the palette reveal —
 * and swaps only the markup each row paints. Desktop and tablet keep the table untouched.
 */

import { ArrowDown, ArrowUp, PanelRightOpen, CalendarDays, Clock, Eye, SearchX, Star, TriangleAlert, Zap } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { scrollBehavior } from '@/lib/motion.js';
import { trackSignal } from '@/lib/feature-events';
import { observeVisible } from '@/lib/observe-visible';
import { regDetailParts, regDetailText } from '@/lib/schedule-reg-line.js';
import { riskControl, statusEvidenceNote } from '@/lib/schedule-row-display.js';
import { liveryForTail } from '@/lib/special-livery.js';
import { clampWindow, expandWindow, initialWindow, windowIncluding } from '@/lib/schedule-window.js';
import { cn } from '@/lib/utils';
import type { RowModel, SortColumn } from './useBoardModel';
import { DelayFigure } from './DelayFigure';
import { TailLink, TypeLink } from '../../features/EntityLinks';
import { FlightLink } from '../../features/FlightLink';
import { JargonTerm } from '../../features/JargonTerm';
import { SpecialLiveryBadge } from '../../features/SpecialLiveryBadge';
import { FaaLine, FleetTypeWords, RouteEnds, StarlinkLink } from './RowLinks';
import { SchedulePhoneRow } from './SchedulePhoneRow';
import { STATUS_TONE, SWAP_TONE, riskControlClass } from './tone';

export type ScheduleTableHandle = {
  /** Scroll the container so the NOW divider (or the first future row) sits near the top. */
  scrollToNow: (smooth?: boolean) => void;
  /** Scroll one flight into view and flash it — the search palette's landing. */
  revealFlight: (ident: string, dep?: number) => boolean;
};

const COLUMNS: { key: SortColumn | null; label: string; className?: string; srLabel?: string }[] = [
  { key: 'time', label: 'Time', className: 'min-w-[6.5rem]' },
  { key: 'flight', label: 'Flight' },
  { key: 'route', label: 'Route', className: 'min-w-[8.5rem]' },
  { key: 'aircraft', label: 'Aircraft' },
  { key: 'reg', label: 'Reg' },
  { key: null, label: 'Term / Gate' },
  // Capped: an uncapped presumed note set the whole column to ~313 px of mostly empty space
  // while the Reg enrichment line beside it was truncated (F64).
  { key: 'status', label: 'Status', className: 'w-[9rem] min-w-[8rem]' },
  // Right-aligned like the values under it (tailwind-merge lets this beat the base text-left).
  { key: null, label: 'Delay / Risk', className: 'min-w-[5.5rem] text-right' },
  { key: null, label: 'Fleet' },
  { key: null, label: 'watch', srLabel: 'Watch' },
];

const HIGHLIGHT_MS = 2000;

const noop = () => {};

/**
 * 44 px of hit area below `md:` for the risk badge, a button INSIDE a row (the tails and the
 * Starlink mark take the same height as links, `hit="inline"`). Rows already wrap to two lines
 * on a phone, so the taller target costs no density there and none at all on a desktop, where it
 * collapses back to the text height.
 */
const TAP_TARGET = 'inline-flex min-h-11 items-center pointer-fine:md:min-h-0';

function SortableHead({
  column,
  label,
  className,
  sort,
  onSort,
}: {
  column: SortColumn;
  label: string;
  className?: string;
  sort: { column: SortColumn; asc: boolean };
  onSort: (column: SortColumn) => void;
}) {
  const active = sort.column === column;
  return (
    <TableHead
      scope="col"
      aria-sort={active ? (sort.asc ? 'ascending' : 'descending') : 'none'}
      className={cn('cursor-pointer select-none p-0', className)}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className="flex min-h-11 w-full items-center gap-1 px-2 text-left text-[10px] uppercase tracking-wide pointer-fine:md:min-h-8"
      >
        {label}
        <span aria-hidden="true" className={active ? 'text-primary' : 'text-muted-foreground'}>
          {active ? (sort.asc ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </TableHead>
  );
}

/** Why a board paints no rows — each says something different to the viewer (F14). */
export type EmptyReason = 'filtered' | 'deferred' | 'upstream' | 'none';

export const ScheduleTable = forwardRef<
  ScheduleTableHandle,
  {
    rows: RowModel[];
    dividerIndex: number;
    dividerLabel: string;
    firstFutureIndex: number;
    sort: { column: SortColumn; asc: boolean };
    onSort: (column: SortColumn) => void;
    isWatched: (flight: string) => boolean;
    onToggleWatch: (row: RowModel) => void;
    onExplainDelay: (context: Record<string, unknown>) => void;
    boardAsOf: string;
    /** Changes whenever the board, its filters or its sort change: the painted window resets. */
    windowKey: string;
    emptyReason: EmptyReason;
    /** "Tomorrow's arrivals at EWR" — used by the empty states. */
    emptySubject: string;
    onClearFilters: () => void;
    /** Paint the phone list instead of the table (below `md`). */
    compact?: boolean;
    /** Local key of the active board. Never sent to analytics. */
    visibleBoard?: string;
    /** Open the sheet without losing the board, its filters or scroll position. */
    onOpenFlight?: (row: RowModel) => void;
    /** The board's direction: a runway-time delay is wheels-up on one, touchdown on the other. */
    dir?: 'departures' | 'arrivals';
  }
>(function ScheduleTable(
  {
    rows,
    dividerIndex,
    dividerLabel,
    firstFutureIndex,
    sort,
    onSort,
    isWatched,
    onToggleWatch,
    onExplainDelay,
    boardAsOf,
    windowKey,
    emptyReason,
    emptySubject,
    onClearFilters,
    compact = false,
    visibleBoard,
    onOpenFlight,
    dir = 'departures',
  },
  ref,
) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // The `<tbody>` on a desktop, the `<ol>` on a phone: both carry the same row attributes.
  const bodyRef = useRef<HTMLElement>(null);

  // The painted window: reset around NOW whenever the board/filter/sort identity changes, and
  // only clamped (never reset) when the same board just re-derives on a clock tick.
  const anchor = dividerIndex >= 0 ? dividerIndex : firstFutureIndex;
  const [windowState, setWindowState] = useState(() => ({ key: windowKey, ...initialWindow(rows.length, anchor) }));
  let win = windowState;
  if (windowState.key !== windowKey) {
    win = { key: windowKey, ...initialWindow(rows.length, anchor) };
    setWindowState(win);
  }
  const { start, end } = clampWindow(win, rows.length);
  // Observe the viewport, not the long list. A changed sort, a refresh or scrolling through
  // another window of rows is still the same opportunity to choose a flight.
  const populated = compact && rows.some((row, i) => i >= start && i < end && row.ident && row.ident !== '—');
  useEffect(() => {
    const node = scrollRef.current;
    if (!node || !visibleBoard || !populated) return;
    return observeVisible(node, () => trackSignal('schedule', 'compact_visible', 'schedule'));
  }, [visibleBoard, populated]);
  const setWin = (next: { start: number; end: number }) => setWindowState({ key: windowKey, ...next });

  // A scroll/reveal that targets a row outside the window grows the window first and finishes
  // after that render commits.
  const pending = useRef<{ kind: 'now'; smooth: boolean } | { kind: 'flight'; rowKey: string } | null>(null);
  // Growing the window upward pushes the rows the viewer is looking at down; keep them put.
  const prependAnchor = useRef<number | null>(null);

  const rowElement = (index: number) =>
    bodyRef.current?.querySelector<HTMLElement>(`[data-row-index="${index}"]`) ?? null;

  const scrollToElement = (target: HTMLElement, smooth: boolean) => {
    const container = scrollRef.current;
    if (!container) return;
    // 60 px clears the desktop table's sticky header and shows the row before NOW; the phone
    // list has no header, so it only needs room for the NOW divider itself.
    const top = Math.max(0, target.offsetTop - (compact ? 28 : 60));
    requestAnimationFrame(() => {
      if (typeof container.scrollTo === 'function') {
        container.scrollTo({ top, behavior: smooth ? scrollBehavior() : 'auto' });
      } else {
        container.scrollTop = top;
      }
    });
  };

  const highlight = (row: HTMLElement) => {
    row.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
    row.dataset.highlight = 'on';
    setTimeout(() => {
      delete row.dataset.highlight;
    }, HIGHLIGHT_MS);
  };

  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (prependAnchor.current !== null && container) {
      container.scrollTop += container.scrollHeight - prependAnchor.current;
      prependAnchor.current = null;
    }
    const job = pending.current;
    if (!job) return;
    pending.current = null;
    if (job.kind === 'now') {
      const target = rowElement(anchor);
      if (target) scrollToElement(target, job.smooth);
    } else {
      const row = rowElement(rows.findIndex(item => item.key === job.rowKey));
      if (row) highlight(row);
    }
  });

  // Keep `pending` from surviving a board switch.
  useEffect(() => {
    pending.current = null;
  }, [windowKey]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToNow(smooth = true) {
        if (anchor < 0) return;
        const target = rowElement(anchor);
        if (target) {
          scrollToElement(target, smooth);
          return;
        }
        pending.current = { kind: 'now', smooth };
        setWin(windowIncluding({ start, end }, rows.length, anchor));
      },
      revealFlight(ident: string, dep?: number) {
        if (!ident) return false;
        // Repeated numbers and overnight stragglers can share one board.
        // Check the raw schedule even for rows whose airport zone is unknown.
        const index = rows.findIndex(row => row.ident === ident && (!dep ||
          dep === (row.leg?.dep || (row.raw.time as { scheduled?: { departure?: number } })?.scheduled?.departure)));
        if (index < 0) return false;
        const painted = rowElement(index);
        if (painted) {
          highlight(painted);
          return true;
        }
        pending.current = { kind: 'flight', rowKey: rows[index].key };
        setWin(windowIncluding({ start, end }, rows.length, index));
        return true;
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [anchor, rows, start, end, windowKey],
  );

  const openFlight = onOpenFlight ?? noop;

  const showEarlier = () => {
    prependAnchor.current = scrollRef.current?.scrollHeight ?? null;
    setWin(expandWindow({ start, end }, rows.length, 'earlier'));
  };
  const showLater = () => setWin(expandWindow({ start, end }, rows.length, 'later'));
  const showAll = () => {
    prependAnchor.current = scrollRef.current?.scrollHeight ?? null;
    setWin(expandWindow({ start, end }, rows.length, 'all'));
  };

  const moreRow = (key: string, count: number, label: string, onMore: () => void, withShowAll: boolean) => (
    <TableRow key={key} className="hover:bg-transparent">
      <TableCell colSpan={10} className="p-1">
        <span className="sticky left-0 flex flex-wrap items-center gap-2 px-1">
          <Button variant="outline" size="sm" className="min-h-11 text-[10px] pointer-fine:md:min-h-0" onClick={onMore}>
            {label} ({count})
          </Button>
          {withShowAll ? (
            <Button variant="ghost" size="sm" className="min-h-11 text-[10px] pointer-fine:md:min-h-0" onClick={showAll}>
              Show all {rows.length}
            </Button>
          ) : null}
        </span>
      </TableCell>
    </TableRow>
  );

  const emptyContent =
    emptyReason === 'filtered' ? (
      <>
        <SearchX aria-hidden="true" className="mx-auto mb-1 size-6" />
        No flights match your filters
        <span className="mt-1 block text-[10px]">
          Try adjusting status, search or the advanced filters
        </span>
        <Button variant="outline" size="sm" className="mt-2 min-h-11 text-[10px] pointer-fine:md:min-h-0" onClick={onClearFilters}>
          Clear filters
        </Button>
      </>
    ) : emptyReason === 'deferred' ? (
      <>
        <Clock aria-hidden="true" className="mx-auto mb-1 size-6" />
        Still waiting on {emptySubject}
        <span className="mt-1 block text-[10px]">
          The schedule provider is paced to a daily limit — try Retry in a little while
        </span>
      </>
    ) : emptyReason === 'upstream' ? (
      <>
        <TriangleAlert aria-hidden="true" className="mx-auto mb-1 size-6" />
        Couldn't load {emptySubject} from the schedule provider
        <span className="mt-1 block text-[10px]">Try Retry in a moment</span>
      </>
    ) : (
      <>
        <CalendarDays aria-hidden="true" className="mx-auto mb-1 size-6" />
        No United flights listed for {emptySubject} yet
        <span className="mt-1 block text-[10px]">
          The provider publishes a day's board as it approaches
        </span>
      </>
    );

  if (compact) {
    const moreItem = (key: string, count: number, label: string, onMore: () => void, withShowAll: boolean) => (
      <li key={key} className="flex flex-wrap items-center gap-2 border-b p-1">
        <Button variant="outline" size="sm" className="min-h-11 text-xs" onClick={onMore}>
          {label} ({count})
        </Button>
        {withShowAll ? (
          <Button variant="ghost" size="sm" className="min-h-11 text-xs" onClick={showAll}>
            Show all {rows.length}
          </Button>
        ) : null}
      </li>
    );
    return (
      <div
        ref={scrollRef}
        tabIndex={0}
        data-schedule-scroller=""
        aria-label="Flight list, scrollable region"
        // Fills what the phone column leaves (ScheduleView is height-locked below `md`).
        className="relative min-h-48 flex-1 basis-0 overflow-y-auto rounded-md border bg-card/30"
      >
        {rows.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-muted-foreground">{emptyContent}</div>
        ) : (
          // `role="list"` is explicit because Safari drops list semantics from a list with
          // `list-style: none`, which is every Tailwind list.
          <ol ref={bodyRef as React.RefObject<HTMLOListElement>} role="list" aria-label="Flights">
            {start > 0 ? moreItem('sched-more-earlier', start, 'Show earlier flights', showEarlier, end >= rows.length) : null}
            {rows.slice(start, end).flatMap((row, offset) => {
              const index = start + offset;
              const items = [
                <SchedulePhoneRow
                  key={row.key}
                  row={row}
                  index={index}
                  watched={isWatched(row.ident)}
                  boardAsOf={boardAsOf}
                  dir={dir}
                  onOpenFlight={openFlight}
                  onToggleWatch={onToggleWatch}
                  onExplainDelay={onExplainDelay}
                />,
              ];
              if (index === dividerIndex) {
                items.unshift(
                  <li
                    key="sched-now-divider"
                    aria-label="Current time marker"
                    // Body colour on the primary tint: link colour means link (links everywhere).
                    className="border-b bg-primary/10 px-2 py-1 font-mono text-[10px] tracking-wide text-foreground"
                  >
                    ── NOW · {dividerLabel} ──
                  </li>,
                );
              }
              return items;
            })}
            {end < rows.length ? moreItem('sched-more-later', rows.length - end, 'Show later flights', showLater, true) : null}
          </ol>
        )}
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      tabIndex={0}
      aria-label="Schedule table, scrollable region"
      // `Table` wraps itself in an `overflow-x-auto` div. Left alone that div is a second
      // scrollport INSIDE this one, which is where the sticky header would stick (to a
      // container that never scrolls) and what `offsetTop` would be measured against.
      // Flattening it leaves exactly one scroll container for both axes.
      className={cn(
        'relative max-h-[65dvh] overflow-auto rounded-md border md:max-h-[calc(100dvh-20rem)]',
        '[&>[data-slot=table-container]]:overflow-visible',
      )}
    >
      <Table className="text-[11px]">
        {/* The sticky offset goes on the cells, not the `<thead>`: a background painted on
            a sticky `<thead>` does not cover the rows scrolling beneath it in every engine,
            and a half-visible row bleeding through the header reads as a rendering fault. */}
        <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card">
          <TableRow>
            {COLUMNS.map((column) =>
              column.key ? (
                <SortableHead
                  key={column.label}
                  column={column.key}
                  label={column.label}
                  className={column.className}
                  sort={sort}
                  onSort={onSort}
                />
              ) : (
                <TableHead
                  key={column.label}
                  scope="col"
                  className={cn('text-[10px] uppercase tracking-wide', column.className)}
                >
                  {column.srLabel ? (
                    <>
                      <Eye aria-hidden="true" className="size-3.5" />
                      <span className="sr-only">{column.srLabel}</span>
                    </>
                  ) : (
                    column.label
                  )}
                </TableHead>
              ),
            )}
          </TableRow>
        </TableHeader>
        <TableBody ref={bodyRef as React.RefObject<HTMLTableSectionElement>}>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={10} className="py-10 text-center text-muted-foreground">
                {emptyContent}
              </TableCell>
            </TableRow>
          ) : (
            [
              ...(start > 0 ? [moreRow('sched-more-earlier', start, 'Show earlier flights', showEarlier, end >= rows.length)] : []),
              ...rows.slice(start, end).flatMap((row, offset) => {
              const index = start + offset;
              const cells = [
                <TableRow
                  key={row.key}
                  data-row-index={index}
                  data-flight-row={row.ident}
                  className="align-top data-[highlight=on]:bg-primary/20"
                >
                  <TableCell className="font-mono whitespace-nowrap">
                    {row.timeText}
                    {row.dateChip ? (
                      <span className="ml-1 rounded-sm border px-1 text-[9px] text-muted-foreground">
                        {row.dateChip}
                      </span>
                    ) : null}
                    {row.derivedActual ? (
                      <span className="block text-[9px] text-muted-foreground">actual</span>
                    ) : null}
                    {row.actualLine ? (
                      <span
                        className={cn(
                          'block text-[9px]',
                          row.actualLine.early ? 'text-bb-ok' : 'text-muted-foreground',
                        )}
                      >
                        {row.actualLine.text}
                      </span>
                    ) : null}
                  </TableCell>

                  {/* The printed number drops a provider suffix ("UA526H" → "UA526"); the row
                      attributes, the watch toggle and the palette keep the raw `ident`. The
                      number is a link to its flight page (Nov 2026: it was blue and did nothing). */}
                  <TableCell className="font-mono font-semibold">
                    <div className="flex items-center gap-1">
                      <FlightLink source="schedule" ident={row.ident} leg={row.leg} hit="inline">
                        {row.identDisplay}
                      </FlightLink>
                      {onOpenFlight && row.ident && row.ident !== '—' && (
                        <button type="button" title="Preview flight here"
                          aria-label={`Preview ${row.identDisplay} flight details`}
                          onClick={() => openFlight(row)}
                          className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-fine:size-6">
                          <PanelRightOpen className="size-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </TableCell>

                  {/* The board's own hub is plain; the other end links to its board when it is a hub. */}
                  <TableCell>
                    <RouteEnds ends={row.routeEnds} className="font-mono" />
                    {row.routeSub ? (
                      <span className="block text-[9px] text-muted-foreground">{row.routeSub}</span>
                    ) : null}
                  </TableCell>

                  <TableCell>
                    {/* The type links to the Fleet tab by the TAIL's fleet type (`typeCode`), never by
                        this ICAO code: B739 is the 737-900 and the 737-900ER. */}
                    <span className="font-mono" title={row.acText}>
                      {row.acCode !== '—' ? (
                        <TypeLink typeCode={row.typeCode}>
                          {row.acCode}
                          <FleetTypeWords typeCode={row.typeCode} printed={row.acCode} />
                        </TypeLink>
                      ) : (
                        row.acCode
                      )}
                    </span>
                    {row.acShort ? (
                      <span className="block text-[9px] text-muted-foreground">{row.acShort}</span>
                    ) : null}
                    {row.swap ? (
                      <span className="mt-0.5 block">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-sm border px-1 py-0.5 text-[9px]',
                            SWAP_TONE[row.swap.tone],
                          )}
                        >
                          {/* Lucide, not 🔴/🟢/⚠️ (DESIGN.md: badges are lucide). An arrow carries the
                              direction in its shape as well as the pill's colour; the word is for
                              screen readers, as the phone row prints it. */}
                          {row.swap.tone === 'downgrade' ? (
                            <ArrowDown aria-hidden="true" className="size-3" />
                          ) : row.swap.tone === 'upgrade' ? (
                            <ArrowUp aria-hidden="true" className="size-3" />
                          ) : (
                            <TriangleAlert aria-hidden="true" className="size-3" />
                          )}
                          <span className="sr-only">
                            {row.swap.tone === 'downgrade' ? 'Downgrade:' : row.swap.tone === 'upgrade' ? 'Upgrade:' : 'Swap:'}
                          </span>
                          {row.swap.oldType} → {row.swap.newType}
                          {/* The type names come from an ICAO lookup and stay plain (ruling 5); the
                              new tail opens its aircraft dialog. */}
                          {row.swap.reg ? <TailLink reg={row.swap.reg} tone="quiet" hit="inline" /> : null}
                        </span>
                        {row.swap.impacts.length ? (
                          <span className="mt-0.5 flex flex-wrap gap-1">
                            {row.swap.impacts.map((impact) => (
                              <span
                                key={impact.text}
                                className={cn(
                                  'rounded-sm border px-1 text-[9px]',
                                  SWAP_TONE[impact.cls] ?? SWAP_TONE.lateral,
                                )}
                              >
                                {impact.text}
                              </span>
                            ))}
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                  </TableCell>

                  <TableCell className="max-w-48 font-mono text-[10px]">
                    {/* The tail opens its aircraft dialog in place: a real link, quiet like every
                        name in the row but the flight number. One from live tracking looks the same
                        (the dotted underline read as a second kind of link); its tooltip sits on a
                        wrapper, because the link takes no ref, and the words are there for a
                        screen reader too. */}
                    {row.reg ? (
                      row.regFromLive ? (
                        <>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span>
                                <TailLink reg={row.reg} tone="quiet" hit="inline" />
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>
                              Tail from live flight tracking (not in the schedule feed)
                            </TooltipContent>
                          </Tooltip>
                          <span className="sr-only"> (tail from live flight tracking, not in the schedule feed)</span>
                        </>
                      ) : (
                        <TailLink reg={row.reg} tone="quiet" hit="inline" />
                      )
                    ) : row.regPending ? (
                      // A term, not a title=: a touch screen never shows a title (Nov 2026).
                      <JargonTerm
                        description="United usually assigns the aircraft about a day ahead, but our schedule feed only names it 1–2 hours before departure. It shows here then, or as soon as the plane appears on live tracking. United's own flight status may already have it."
                        className="font-sans text-muted-foreground"
                      >
                        Not in our feed yet
                      </JargonTerm>
                    ) : (
                      '—'
                    )}
                    {row.reg ? (
                      <SpecialLiveryBadge livery={liveryForTail(row.reg)} variant="icon" className="ml-0.5" />
                    ) : null}
                    {row.special ? (
                      <Badge variant="secondary" className="ml-1 px-1 py-0 text-[9px]">
                        <Star aria-hidden="true" /> {row.special}
                      </Badge>
                    ) : null}
                    {row.fleet?.enrich
                      ? (() => {
                          // Starlink once, with the phone row's Zap mark (schedule-reg-line.js).
                          const parts = regDetailParts(row.fleet.enrich);
                          const at = row.starlinkHref ? parts.findIndex((part) => part.starlink) : -1;
                          if (at < 0) {
                            return (
                              <span
                                className="block truncate text-[9px] text-muted-foreground"
                                title={regDetailText(parts)}
                              >
                                {parts.map((part, i) => (
                                  <span key={part.text}>
                                    {i > 0 ? ' · ' : null}
                                    {part.starlink ? (
                                      <span className="text-bb-starlink">
                                        <Zap aria-hidden="true" className="mr-0.5 inline size-2.5 align-[-1px]" />
                                        {part.text}
                                      </span>
                                    ) : (
                                      part.text
                                    )}
                                  </span>
                                ))}
                              </span>
                            );
                          }
                          // The row's one Starlink link (`starlinkHref`, its first mention; the
                          // Fleet cell's repeat stays plain). It never truncates: the words either
                          // side of it do, so a narrow cell clips the seats or the operator, not
                          // the link (an Express line ends in Starlink).
                          // Its touch target must not make the row taller (on a touch tablet the
                          // table is this one). After words on its line it takes a `box`, which
                          // starts clear of the tail above; opening the line (a roster-only tail)
                          // a box would sit over the tail's, so it is the 44 px element there.
                          const before = parts.slice(0, at).map((part) => part.text).join(' · ');
                          const after = parts.slice(at + 1).map((part) => part.text).join(' · ');
                          return (
                            <span
                              className="flex min-w-0 items-center whitespace-pre text-[9px] text-muted-foreground"
                              title={regDetailText(parts)}
                            >
                              {before ? <span className="min-w-0 truncate">{before}</span> : null}
                              <span className="shrink-0 text-bb-starlink">
                                {before ? <span className="text-muted-foreground"> · </span> : null}
                                <StarlinkLink
                                  href={row.starlinkHref!}
                                  label={parts[at].text}
                                  hit={before ? 'box' : 'inline'}
                                  iconClassName="mr-0.5 inline size-2.5 align-[-1px]"
                                />
                                {after ? <span className="text-muted-foreground"> · </span> : null}
                              </span>
                              {after ? <span className="min-w-0 shrink-[100] truncate">{after}</span> : null}
                            </span>
                          );
                        })()
                      : null}
                  </TableCell>

                  <TableCell className="font-mono whitespace-nowrap">{row.gate}</TableCell>

                  <TableCell className="max-w-36">
                    <span className={cn('font-medium', STATUS_TONE[row.status.cls] ?? STATUS_TONE.unknown)}>
                      {row.status.text}
                      {row.status.presumed ? '*' : ''}
                    </span>
                    {row.status.live ? (
                      <Badge variant="secondary" className="ml-1 px-1 py-0 text-[9px]">
                        LIVE
                      </Badge>
                    ) : null}
                    {(() => {
                      // seen landing → seen airborne → presumed (schedule-row-display.js).
                      const evidence = statusEvidenceNote(row.status);
                      return evidence ? (
                        <span className="block text-[9px] text-muted-foreground" title={evidence.title}>
                          {evidence.text}
                          {evidence.note.startsWith(evidence.text) && evidence.note !== evidence.text ? (
                            <span className="sr-only">{evidence.note.slice(evidence.text.length)}</span>
                          ) : null}
                        </span>
                      ) : null;
                    })()}
                    {row.status.asOf ? (
                      <span className="block text-[9px] text-muted-foreground">as of {boardAsOf}</span>
                    ) : null}
                    {/* Each airport code links to where its FAA status is shown. */}
                    {row.faaContext ? (
                      <span className="block text-[9px] text-bb-warn">
                        {row.faaParts?.length ? <FaaLine parts={row.faaParts} /> : row.faaContext}
                      </span>
                    ) : null}
                  </TableCell>

                  <TableCell className="text-right font-mono tabular-nums">
                    {row.delay.kind === 'delta' ? (
                      <DelayFigure delay={row.delay} dir={dir} actualFromRunway={row.actualFromRunway} />
                    ) : row.delay.kind === 'risk' ? (
                      (() => {
                        // LOW is quiet text, MOD and up keep the pill (schedule-row-display.js).
                        const control = riskControl(row.delay.risk.label, row.identDisplay);
                        return (
                          <button
                            type="button"
                            data-risk-explain={row.delay.risk.label}
                            onClick={() => onExplainDelay((row.delay as { context: Record<string, unknown> }).context)}
                            className={cn(
                              'py-0.5',
                              control.quiet ? 'text-[10px]' : 'text-[9px]',
                              TAP_TARGET,
                              riskControlClass(row.delay.risk.label, control.quiet),
                            )}
                            aria-label={control.ariaLabel}
                            title="Click for AI analysis"
                          >
                            {control.text}
                          </button>
                        );
                      })()
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>

                  <TableCell className="max-w-28">
                    {row.fleet ? (
                      <span className="block truncate text-[10px]" title={row.fleet.badge}>
                        {row.fleet.starlink ? (
                          <Zap aria-hidden="true" className="inline size-3 align-[-2px]" />
                        ) : (
                          <span aria-hidden="true">✓</span>
                        )}{' '}
                        {row.fleet.badge}
                      </span>
                    ) : row.reg ? (
                      <span className="text-muted-foreground">—</span>
                    ) : null}
                  </TableCell>

                  <TableCell>
                    {row.ident !== '—' ? (
                      // A toggle: one name per flight, the state in aria-pressed (F18) — a
                      // column of identical "Watch flight" buttons told a screen reader nothing.
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-11 pointer-fine:md:size-7"
                        aria-label={`Watch ${row.identDisplay}`}
                        aria-pressed={isWatched(row.ident)}
                        title={`${isWatched(row.ident) ? 'Stop watching' : 'Watch'} ${row.identDisplay}`}
                        onClick={() => onToggleWatch(row)}
                      >
                        <Eye
                          aria-hidden="true"
                          className={isWatched(row.ident) ? 'text-primary' : 'text-muted-foreground'}
                        />
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>,
              ];

              if (index === dividerIndex) {
                cells.unshift(
                  <TableRow
                    key="sched-now-divider"
                    aria-label="Current time marker"
                    className="bg-primary/10 hover:bg-primary/10"
                  >
                    <TableCell colSpan={10} className="p-0">
                      {/* Pinned to the left edge of the scrollport: centred across a table
                          that is ~1400 px wide, the label sits off-screen on a phone and the
                          divider reads as an unexplained empty band. */}
                      <span className="sticky left-0 block px-2 py-1 font-mono text-[10px] tracking-wide text-foreground">
                        ── NOW · {dividerLabel} ──
                      </span>
                    </TableCell>
                  </TableRow>,
                );
              }
              return cells;
            }),
              ...(end < rows.length ? [moreRow('sched-more-later', rows.length - end, 'Show later flights', showLater, true)] : []),
            ]
          )}
        </TableBody>
      </Table>
    </div>
  );
});
