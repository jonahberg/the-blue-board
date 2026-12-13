/**
 * The IROPS bar — how disrupted the network is right now, in one line.
 *
 * Two paths, and which one is showing is never ambiguous (inventory §24, F002):
 *
 *  - SERVER (`/api/irops`): the nine hubs (one still on its previous day's board is left out once
 *    another hub's day began more than 12 h after it), one direction, held-flight aware. This
 *    is the authoritative writer. Once it has answered, the client recompute may not touch
 *    the bar, the announcer or the ticker's score.
 *  - CLIENT FALLBACK: today's DEPARTURES boards this session happens to have loaded,
 *    labelled `est · loaded boards` so it can never masquerade as the network-wide figure.
 *
 * The headline is a severity WORD, not the index (points per 100 flights due so far): the number was not helpful to
 * anyone but the model that produces it. The index still exists — the ticker gates on it —
 * and the `?` tooltip states the exact weights, so the word is auditable rather than opaque.
 *
 * The level-change announcement is deliberately NOT here: `shell/IropsAnnouncer` owns it,
 * because it is mounted on every tab and this section is not (§17, §30).
 */

import { useEffect, useMemo } from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { IROPS_CANCELLATION_TOOLTIP } from '@/lib/cancellation-display.js';
import { iropsCoverageLine, iropsLeftOutNote } from '@/lib/hub-health.js';
import { classifySchedStatus } from '@/lib/schedule-status.js';
import { countIropsFromBoards } from '@/lib/irops-client.js';
import { IROPS_BANDS_TEXT, IROPS_DIVISOR_FLOOR, iropsScore, iropsScoreCls, iropsScoreLabel } from '@/lib/irops-score.js';
import { faaAlertLines } from '@/lib/weather-cards.js';
import { cn } from '@/lib/utils';
import { JargonTerm } from '../../features/JargonTerm';
import { useIrops } from '../../state/irops';
import { useBoardsForTheirDay, useSchedule } from '../../state/schedule';
import { useWeather } from '../../state/weather';

const SCORE_TONE: Record<string, string> = {
  low: 'border-bb-ok/40 bg-bb-ok/15 text-bb-ok',
  med: 'border-bb-warn/40 bg-bb-warn/15 text-bb-warn',
  high: 'border-destructive/40 bg-destructive/15 text-destructive',
};

// The bands come from irops-score.js (IROPS_BANDS_TEXT), never retyped here — v1.12.0 moved them.
// The cancellation sentence comes from cancellation-display.js: the Canceled figure and the score
// both count confirmed cancellations only. Since Dec 2026 the server divides by the flights due so
// far, counting nothing before its scheduled time (a cancellation known early included), never fewer
// than the smaller of IROPS_DIVISOR_FLOOR and every row on the counted boards, and leaves out a hub
// still on its previous day's board once another hub's day began more than 12 h after it (a line
// under the coverage line names it). The client fallback still divides by every row on the today
// departure boards it has loaded, due or not (irops-client.js), and its words say so.
const SERVER_TOOLTIP = `Network-wide severity across United's hubs, weighting cancellations (×3), diversions (×2), 60min+ delays (×2) and 30–60min delays (×1) — including flights held past schedule — per 100 flights due so far (a flight counts once its scheduled departure time has come, a canceled one too; while fewer than ${IROPS_DIVISOR_FLOOR} are due, per ${IROPS_DIVISOR_FLOOR}, or per every flight on the counted boards if they hold fewer): ${IROPS_BANDS_TEXT}. A hub still on its previous day's board is left out once another hub's day began more than 12 hours after it; the line below names it. ${IROPS_CANCELLATION_TOOLTIP}`;

const CLIENT_TOOLTIP = `Estimated from today's departure boards loaded in your session (server IROPS feed unavailable). Severity weights cancellations (×3), diversions (×2), 60min+ delays (×2) and 30–60min delays (×1) per 100 flights scheduled today on those boards, due or not: ${IROPS_BANDS_TEXT}. ${IROPS_CANCELLATION_TOOLTIP}`;

type Counts = {
  cancellations: number | null;
  delayed30: number;
  delayed60: number;
  diversions: number;
  total: number;
};

function Metric({ label, value }: { label: string; value: number | string }) {
  // Counts are facts, not verdicts: the score beside them carries the severity, so the
  // numbers stay in body colour instead of five decorative hues (audit F72).
  return (
    <div className="flex flex-col items-center justify-start px-0.5 sm:px-2">
      <span className="font-mono text-sm font-semibold tabular-nums text-foreground">{value}</span>
      <span className="text-[9px] uppercase tracking-wide text-muted-foreground">{label}</span>
    </div>
  );
}

function Placeholder({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-card/40 px-3 py-2">
      <span className="font-mono text-sm text-muted-foreground">—</span>
      <span className="text-[11px] text-muted-foreground">{label}</span>
    </div>
  );
}

export function IropsSection() {
  const irops = useIrops();
  // Past a hub's midnight its loaded today board is the day before's: not counted (boardIsForDay).
  const boards = useBoardsForTheirDay(useSchedule().boards);
  const { faaIndex } = useWeather();
  const { reportClientScore } = irops;

  // `boards` is `Record<key, Board>`; the counter wants the rows themselves. `serverNowMs`
  // and `meta.hubDisruptionMinutes` come off the board that produced each row, so the
  // operated-inference grace matches what the Schedule tab would classify — a browser with
  // a skewed clock must not mint phantom cancellations here.
  const fallback = useMemo(() => {
    const rowsByKey: Record<string, Record<string, unknown>[]> = {};
    const nowByKey: Record<string, number> = {};
    const optsByKey: Record<string, { hubDisruptionMinutes: number }> = {};
    for (const [key, board] of Object.entries(boards)) {
      rowsByKey[key] = board.rows;
      nowByKey[key] = Math.floor((board.serverNowMs ?? Date.now()) / 1000);
      const disruption = Number(board.meta?.hubDisruptionMinutes);
      optsByKey[key] = {
        hubDisruptionMinutes: Number.isFinite(disruption) && disruption > 0 ? disruption : 0,
      };
    }
    return countIropsFromBoards(rowsByKey, {
      classify: (flight, dir, key) =>
        classifySchedStatus(flight, dir as 'departures' | 'arrivals', nowByKey[key], optsByKey[key]),
    }) as Counts & { cancellations: number };
  }, [boards]);

  const server = irops.data;
  const usingServer = Boolean(server);
  const { fetchedAt } = irops;
  const hasFallbackRows = fallback.total > 0;

  const counts: Counts | null = usingServer
    ? {
        cancellations: server!.cancellations ?? null,
        delayed30: server!.delayed30,
        delayed60: server!.delayed60,
        diversions: server!.diversions,
        total: server!.totalFlights,
      }
    : hasFallbackRows
      ? fallback
      : null;

  const score = usingServer
    ? server!.score
    : hasFallbackRows
      ? (iropsScore(fallback) as number | string)
      : null;
  const scoreLabel = score === null ? null : (iropsScoreLabel(score) as string);
  const scoreCls = score === null ? null : (iropsScoreCls(score) as string);

  // Single writer: only the client path reports a score, and only while the server has none.
  useEffect(() => {
    if (usingServer) return;
    reportClientScore(hasFallbackRows ? Number(score) : null);
  }, [usingServer, hasFallbackRows, score, reportClientScore]);

  // The level-change announcement is NOT made here: it belongs to `shell/IropsAnnouncer`,
  // which is mounted on every tab. See that file for why.

  const faaLines = useMemo(() => faaAlertLines(faaIndex) as string[], [faaIndex]);


  // v1.28.0: how many hub boards behind the score are current ("8 of 9 hub boards current · LAX
  // board 3 h old"). Server path only, and only from a payload that carries the coverage fields
  // (src/lib/hub-health.js). The clock is the fetch time, so this line in a polite region changes
  // when the data does, not on a minute tick.
  const hubMetrics = server?.hubMetrics;
  const coverage = useMemo(
    () =>
      hubMetrics
        ? (iropsCoverageLine(hubMetrics, fetchedAt ? Math.floor(fetchedAt / 1000) : undefined) as string | null)
        : null,
    [hubMetrics, fetchedAt],
  );
  // Dec 2026: the hubs the index leaves out (`indexHubs`; absent from older answers, which counted
  // every hub), on a line of their own.
  const indexHubs = server?.indexHubs;
  const leftOut = useMemo(
    () => (hubMetrics ? (iropsLeftOutNote(hubMetrics, indexHubs) as string | null) : null),
    [hubMetrics, indexHubs],
  );

  return (
    <section id="irops-section" aria-labelledby="irops-label" className="scroll-mt-4">
      <h3 id="irops-label" className="sr-only">
        Network disruption index
      </h3>
      {counts === null || scoreLabel === null ? (
        // Nothing loaded yet vs nothing to load: the server erroring with no boards is a
        // dead feed, not a slow one, and saying "loading" forever would be a lie.
        <div id="irops-content" aria-live="polite">
          <Placeholder
            label={irops.error && !hasFallbackRows ? 'IROPS unavailable' : 'Loading schedule data…'}
          />
        </div>
      ) : (
        <div className="rounded-lg border bg-card/40">
          <div className="flex flex-wrap items-center gap-x-1 gap-y-2 px-3 py-2">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 pr-2 text-[11px]">
              <JargonTerm term="irops">IROPS</JargonTerm>
              <span
                className={cn(
                  'rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold whitespace-nowrap',
                  SCORE_TONE[scoreCls ?? 'low'],
                )}
              >
                {scoreLabel}
              </span>
              {/* Names the measure: the brief row above can say DISRUPTED for an FAA program
                  while United's own cancels and delays are still in the normal band. */}
              <span className="font-mono text-[10px] text-muted-foreground max-sm:order-last max-sm:basis-full">
                index {Number(score).toFixed(1)} · United cancels + delays
              </span>
              {!usingServer ? (
                <span className="font-mono text-[9px] text-muted-foreground">
                  est · loaded boards
                </span>
              ) : null}
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* The GLYPH stays 16 px — it sits inside a dense metric bar — while
                      the TAP AREA is 44 px below `md:`. Padding the hit box rather than
                      growing the circle keeps both promises at once. */}
                  <button
                    type="button"
                    aria-label="What does this mean?"
                    className="flex min-h-11 min-w-11 items-center justify-center pointer-fine:md:min-h-0 pointer-fine:md:min-w-0"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-4 items-center justify-center rounded-full border text-[9px] text-muted-foreground"
                    >
                      ?
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="max-w-[min(320px,80vw)]">
                  {usingServer ? SERVER_TOOLTIP : CLIENT_TOOLTIP}
                </TooltipContent>
              </Tooltip>
            </span>

            {/* A phone spreads the five figures across the card; from `sm` they sit right,
                ruled apart. */}
            <div className="flex w-full items-start justify-between sm:ml-auto sm:w-auto sm:items-stretch sm:justify-end sm:divide-x sm:divide-border">
              <Metric label="Canceled" value={counts.cancellations ?? '—'} />
              <Metric label=">30m" value={counts.delayed30} />
              <Metric label=">60m" value={counts.delayed60} />
              <Metric label="Diversions" value={counts.diversions} />
              <Metric label="Total Flights" value={counts.total} />
            </div>
          </div>

          {/* Dec 2026: the live region is what the card says about its boards. The band label above
              sits outside it, so IropsAnnouncer alone speaks band changes (DESIGN.md "One IROPS
              announcer"); a plain block, so the lines look as they did. */}
          <div id="irops-content" aria-live="polite">
            {usingServer && coverage ? (
              <p className="border-t px-3 py-1.5 text-[10px] text-muted-foreground">{coverage}</p>
            ) : null}

            {/* Only the client path carried this strip: the server payload has no per-airport
                FAA detail, and duplicating it under an authoritative bar implies it came from
                the same computation. */}
            {!usingServer && faaLines.length ? (
              <p className="border-t px-3 py-1.5 font-mono text-[10px] text-muted-foreground">
                {faaLines.join(' · ')}
              </p>
            ) : null}
          </div>

          {/* Outside the live region: it changes with the hubs' clocks through the day. */}
          {usingServer && leftOut ? (
            <p className="border-t px-3 py-1.5 text-[10px] text-muted-foreground">{leftOut}</p>
          ) : null}
        </div>
      )}
    </section>
  );
}

export default IropsSection;
