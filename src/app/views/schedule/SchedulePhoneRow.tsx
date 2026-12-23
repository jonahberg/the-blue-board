/**
 * One flight on the PHONE board (below `md`): two lines instead of ten columns.
 *
 *   18:48  UA2059  ROC → ORD             [Departed] LIVE  +208m   (eye)
 *   →22:16 N57868 · 757-300 · 16F/…/96Y · ViaSat Ka
 *
 * Line one is what a traveller scans for — the flight, where it goes, and whether it is on
 * time — so the status pill and the delay sit at its right edge where the eye lands; line two
 * is the aircraft, muted. A third line appears only for the rare things that change a
 * passenger's day: an equipment swap, an FAA program, a "seen airborne" override, a special
 * livery.
 *
 * The whole row opens the flight sheet. That is a STRETCHED button (its `after:` box covers
 * the row) rather than an onClick on the `<li>`: the row stays a list item to a screen reader,
 * the button has a real name and keyboard focus, and the controls that do something else sit
 * above it (`relative z-10`) instead of being illegally nested inside: the watch eye, the risk
 * badge, and the flight number, which is a link to its flight page (Nov 2026). Until then the
 * number WAS the sheet button; the sheet is still one tap away on the rest of the row. The
 * button is named by its own `sr-only` words ("UA2059 flight details"), and since it has no
 * visible box its keyboard focus ring is drawn on the row-sized `after:` box instead.
 *
 * The row's other names link too (links everywhere, part 2: the other hub, the tail, the type,
 * the FAA airport codes, ⚡ Starlink), but only for a mouse or a keyboard: on a touch screen they
 * take no taps (`finePointerOnly`), so a tap on them falls through to whatever is under it (the
 * links plan, ruling 3). That is the flight sheet button almost everywhere, with two exceptions
 * where a touch box from line 1 reaches into line 2: the flight number's 44 px box covers the top
 * 12 of line 2's 16 px for the number's width (the tail sits there, so a tap on the tail's upper
 * part opens the flight page), and the risk badge's box does the same at the right end of line 2.
 * The number's box is part 1's and stays: 44 px is the touch floor (DESIGN.md), and a shorter box
 * would trade this for a small target. The links come after the number in the row, so with a
 * mouse each paints over the number's box where they meet.
 *
 * Every text field comes from the row model as built; the wording decisions live in
 * `src/lib/schedule-phone-row.js` with a test. Nothing here re-derives a status or a delay.
 */

import { ChevronRight, Eye, Star, Wifi, Zap } from 'lucide-react';
import { memo } from 'react';

import { Button } from '@/components/ui/button';
import {
  phoneAircraftLine,
  phoneStatusLabel,
  phoneSwapText,
  phoneTimeChange,
} from '@/lib/schedule-phone-row.js';
import { riskControl } from '@/lib/schedule-row-display.js';
import { liveryForTail } from '@/lib/special-livery.js';
import { cn } from '@/lib/utils';
import { TailLink, TypeLink } from '../../features/EntityLinks';
import { FlightLink } from '../../features/FlightLink';
import { SpecialLiveryMarker } from '../../features/SpecialLiveryBadge';
import type { RowModel } from './useBoardModel';
import { DelayFigure } from './DelayFigure';
import { FaaLine, FleetTypeWords, RouteEnds, StarlinkLink } from './RowLinks';
import { STATUS_PILL, SWAP_TONE, riskControlClass } from './tone';

export type SchedulePhoneRowProps = {
  row: RowModel;
  index: number;
  watched: boolean;
  boardAsOf: string;
  /** The board's direction: a runway-time delay is wheels-up on one, touchdown on the other. */
  dir?: 'departures' | 'arrivals';
  onOpenFlight: (row: RowModel) => void;
  onToggleWatch: (row: RowModel) => void;
  onExplainDelay: (context: Record<string, unknown>) => void;
};

/** A middot that is decoration, not content. */
function Sep() {
  return (
    <span aria-hidden="true" className="shrink-0 text-muted-foreground/60">
      ·
    </span>
  );
}

export const SchedulePhoneRow = memo(function SchedulePhoneRow({
  row,
  index,
  watched,
  boardAsOf,
  dir = 'departures',
  onOpenFlight,
  onToggleWatch,
  onExplainDelay,
}: SchedulePhoneRowProps) {
  const change = phoneTimeChange(row.actualLine);
  const aircraft = phoneAircraftLine(row);
  const status = phoneStatusLabel(row.status);
  const swapText = phoneSwapText(row.swap);
  const hasIdent = row.ident !== '—';
  const notes = Boolean(swapText || row.faaContext || row.status.seen || row.special);
  const risk =
    row.delay.kind === 'risk'
      ? { label: row.delay.risk.label, control: riskControl(row.delay.risk.label, row.identDisplay) }
      : null;

  return (
    <li
      data-row-index={index}
      data-flight-row={row.ident}
      className="relative flex items-center border-b last:border-b-0 data-[highlight=on]:bg-primary/20"
    >
      {/* The sheet button: no box of its own, so it is a direct child of the row (which has no
          gap) and its `after:` box covers the row. First, so a keyboard reaches it before the
          flight number's link. */}
      {hasIdent ? (
        <button
          type="button"
          onClick={() => onOpenFlight(row)}
          className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-sm focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
        >
          <span className="sr-only">{row.identDisplay} flight details</span>
        </button>
      ) : null}
      <div className="flex min-w-0 flex-1 gap-2 py-1.5 pl-2">
        {/* Time column: scheduled on top, the changed time (or the carried-over date) under it. */}
        <div className="w-11 shrink-0 font-mono text-xs leading-5 tabular-nums">
          <span className="block">{row.timeText}</span>
          {change ? (
            <span
              className={cn('block text-[10px] leading-4', change.early ? 'text-bb-ok' : 'text-muted-foreground')}
            >
              <span className="sr-only">{row.status.key === 'scheduled' ? 'estimated ' : 'now '}</span>→{change.stamp}
            </span>
          ) : row.dateChip ? (
            <span className="block text-[10px] leading-4 text-muted-foreground">{row.dateChip}</span>
          ) : row.derivedActual ? (
            <span className="block text-[10px] leading-4 text-muted-foreground">actual</span>
          ) : null}
        </div>

        <div className="min-w-0 flex-1">
          {/* Line 1 — flight, route, then the status and the delay where the eye lands. */}
          <div className="flex min-w-0 items-center gap-1.5 leading-5">
            {hasIdent ? (
              <FlightLink
                source="schedule"
                ident={row.ident}
                leg={row.leg}
                className="z-10 shrink-0 font-mono text-xs font-semibold"
                linkClassName="relative"
              >
                {row.identDisplay}
              </FlightLink>
            ) : (
              <span className="shrink-0 font-mono text-xs text-muted-foreground">—</span>
            )}
            <RouteEnds ends={row.routeEnds} finePointerOnly className="shrink-0 font-mono text-xs" />

            {/* The risk button's 44 px hit box extends into line two. Keep it off the arrow. */}
            <span className={cn('ml-auto flex min-w-0 items-center gap-1', hasIdent && risk && 'mr-5')}>
              <span
                className={cn(
                  'min-w-0 truncate rounded-sm border px-1 text-[10px] leading-4 font-medium',
                  STATUS_PILL[row.status.cls] ?? STATUS_PILL.unknown,
                )}
                title={[status.note, row.status.asOf ? `as of ${boardAsOf}` : ''].filter(Boolean).join(' · ') || undefined}
              >
                {status.label}
                {status.note ? <span className="sr-only"> ({status.note})</span> : null}
                {row.status.asOf && boardAsOf ? <span className="sr-only"> (as of {boardAsOf})</span> : null}
              </span>
              {row.status.live ? (
                <span className="shrink-0 rounded-sm bg-secondary px-1 text-[9px] leading-4 font-semibold tracking-wide text-secondary-foreground">
                  LIVE
                </span>
              ) : null}
              {row.delay.kind === 'delta' ? (
                <DelayFigure
                  delay={row.delay}
                  dir={dir}
                  actualFromRunway={row.actualFromRunway}
                  className="shrink-0 font-mono text-xs font-semibold tabular-nums"
                />
              ) : risk ? (
                <button
                  type="button"
                  data-risk-explain={risk.label}
                  onClick={() => onExplainDelay((row.delay as { context: Record<string, unknown> }).context)}
                  title="Tap for AI analysis"
                  aria-label={risk.control.ariaLabel}
                  // 44 px of hit area from the `after:` box, so the control keeps the row's height.
                  // LOW is quiet text, MOD and up keep the pill (schedule-row-display.js).
                  className={cn(
                    'relative z-10 shrink-0 font-mono leading-4',
                    risk.control.quiet ? 'text-[10px]' : 'text-[9px]',
                    'after:absolute after:-inset-x-1 after:-inset-y-3.5',
                    riskControlClass(risk.label, risk.control.quiet),
                  )}
                >
                  {risk.control.text}
                </button>
              ) : null}
            </span>
          </div>

          {/* Line 2 — the aircraft, muted. The seat layout is the part that truncates, so the
              Wi-Fi (the thing the site is known for) is never the part cut off. */}
          <div className="flex min-w-0 items-center gap-1 text-[10px] leading-4 text-muted-foreground">
            {aircraft.tail ? (
              // A link to the aircraft dialog for a mouse or a keyboard. A tail backfilled from live
              // tracking has no dotted underline any more (it read as a link that did nothing); the
              // title and the sr-only words say where it came from.
              <span
                className="shrink-0 font-mono"
                title={row.regFromLive ? 'Tail from live flight tracking (not in the schedule feed)' : undefined}
              >
                <TailLink reg={aircraft.tail} tone="quiet" finePointerOnly className="z-10" />
                {row.regFromLive ? <span className="sr-only"> (tail from live flight tracking, not in the schedule feed)</span> : null}
              </span>
            ) : row.regPending ? (
              <span className="shrink-0" title="Our schedule feed names the aircraft 1–2 hours before departure; United may have assigned it already">
                Tail not in feed yet
              </span>
            ) : null}
            {/* Inert inside the stretched row button: icon + sr-only words, never a control. */}
            {aircraft.tail ? <SpecialLiveryMarker livery={liveryForTail(row.reg)} /> : null}
            {(aircraft.tail || row.regPending) && aircraft.type ? <Sep /> : null}
            {aircraft.type ? (
              // Linked by the tail's fleet type only (`typeCode`), never by these words.
              <TypeLink typeCode={row.typeCode} finePointerOnly className="z-10 shrink-0">
                {aircraft.type}
                <FleetTypeWords typeCode={row.typeCode} printed={aircraft.type} />
              </TypeLink>
            ) : null}
            {aircraft.seats ? (
              <>
                <Sep />
                <span className="min-w-0 truncate font-mono">{aircraft.seats}</span>
              </>
            ) : null}
            {aircraft.wifi ? (
              <>
                <Sep />
                {aircraft.starlink ? (
                  <span className="flex shrink-0 items-center gap-0.5 font-medium text-bb-starlink">
                    {row.starlinkHref ? (
                      <StarlinkLink
                        href={row.starlinkHref}
                        label="Starlink"
                        finePointerOnly
                        iconClassName="size-3"
                        className="flex items-center gap-0.5"
                      />
                    ) : (
                      <>
                        <Zap aria-hidden="true" className="size-3" />
                        Starlink
                      </>
                    )}
                  </span>
                ) : (
                  <span className="flex shrink-0 items-center gap-0.5">
                    <Wifi aria-hidden="true" className="size-3" />
                    {aircraft.wifi}
                  </span>
                )}
              </>
            ) : null}
            {hasIdent ? (
              <ChevronRight aria-hidden="true" className="pointer-events-none ml-auto size-3.5 min-w-0" />
            ) : null}
          </div>

          {notes ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[10px] leading-4">
              {swapText ? (
                <span className={cn('rounded-sm border px-1', SWAP_TONE[row.swap!.tone])}>{swapText}</span>
              ) : null}
              {row.status.seen ? <span className="text-muted-foreground">seen airborne</span> : null}
              {row.faaContext ? (
                <span className="text-bb-warn">
                  {row.faaParts?.length ? <FaaLine parts={row.faaParts} finePointerOnly /> : row.faaContext}
                </span>
              ) : null}
              {row.special ? (
                <span className="flex items-center gap-0.5 text-muted-foreground">
                  <Star aria-hidden="true" className="size-3" />
                  {row.special}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {hasIdent ? (
        <Button
          variant="ghost"
          size="icon"
          // Above the stretched row button, and a full 44 px on every pointer: this list only
          // renders below `md`, where the visitor is on a phone.
          className="relative z-10 size-11 shrink-0"
          aria-label={`Watch ${row.identDisplay}`}
          aria-pressed={watched}
          title={`${watched ? 'Stop watching' : 'Watch'} ${row.identDisplay}`}
          onClick={() => onToggleWatch(row)}
        >
          <Eye aria-hidden="true" className={watched ? 'text-primary' : 'text-muted-foreground'} />
        </Button>
      ) : (
        <span className="size-11 shrink-0" />
      )}
    </li>
  );
});
