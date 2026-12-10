/**
 * One board, from raw provider rows to the exact things the table paints.
 *
 * The whole pipeline is a single memo chain so that ONE server-anchored "now" drives the
 * filter, the sort, every row badge and the stat strip. The shipped dashboard called
 * `schedNow()` per classify — per row and per sort comparison — which could straddle a
 * one-second tick and disagree with itself inside a single frame.
 *
 * Two caches do real work here rather than being micro-optimisation. `matchesScheduleFilters`
 * calls `ctx.classify` up to three times per row and `ctx.computeRisk` once, and the risk
 * model is a few hundred lines of signal collection; on a 700-row ORD board that is the
 * difference between a filter change being instant and being visibly laggy.
 *
 * The live-feed overlay is applied INSIDE this chain (inventory §20): every consumer — the
 * visible rows, the stat counts, the filters — funnels through here, so what the viewer sees
 * and what the strip counts are reconciled by construction. The RAW rows stay un-overlaid in
 * the store, because hub health, IROPS and swap detection must read provider truth.
 */

import { useMemo } from 'react';

import type { FlightLeg, RowAircraft } from '../../state/ui';
import { rowAircraftLine } from '@/lib/schedule-phone-row.js';

import { INTL_AIRPORTS } from '@/lib/airport-metadata.js';
import { computeScheduleStatCounts } from '@/lib/board-stats.js';
import { effectiveRowTime, firstFutureIndex, nowDividerIndex } from '@/lib/board-now.js';
import { getScheduleRiskContext } from '@/lib/delay-explain-context.js';
import { HUB_COORDINATES, HUB_RISK_PROFILES, computeDelayRiskModel, riskTimesForRow } from '@/lib/delay-risk.js';
import { getTypicalFleetStats } from '@/lib/equipment-swaps.js';
import { faaContextText } from '@/lib/faa-context.js';
import { HUB_TZ } from '@/lib/hubTz.js';
import { withFleetType } from '@/lib/aircraft-type.js';
import { applySightingsToBoard, sightingsFromLiveFeed } from '@/lib/reg-overlay.js';
import { withholdOtpWhenStatusFiltered } from '@/lib/ask-apply.js';
import { matchesScheduleFilters } from '@/lib/schedule-board-filters.js';
import { hubTzAbbrev } from '@/lib/schedule-load.js';
import { regMatchesModel } from '@/lib/schedule-reg-guard.js';
import { getScheduleFleetFamily } from '@/lib/schedule-filters.js';
import { buildScheduleRow, scheduleFaaParts, uniqueRowKeys } from '@/lib/schedule-row-model.js';
import { classifySchedStatus } from '@/lib/schedule-status.js';
import { analyzeSwapImpact } from '@/lib/swap-impact.js';
import { formatSchedTime } from '@/lib/schedule-row-model.js';
import type { EquipmentSwap } from '../../state/schedule';
import type { ExpressAircraft, FaaIndex, FleetAircraft, Flight, NasData } from '../../data/types';
import type { WeatherOps } from '../../state/weather';
import type { IropsHubRate } from '../../state/irops';

export { formatSchedTime };

export type ScheduleRow = Record<string, unknown>;

export type SortColumn = 'time' | 'flight' | 'route' | 'aircraft' | 'reg' | 'status';

export type BoardFilters = {
  status: string;
  aircraft: string;
  fleetFamily: string;
  routeType: string;
  starlink: string;
  timeRange: string;
  risk: string;
  search: string;
};

export const EMPTY_FILTERS: BoardFilters = {
  status: '',
  aircraft: '',
  fleetFamily: '',
  routeType: '',
  starlink: '',
  timeRange: '',
  risk: '',
  search: '',
};

/** The delay-risk model's public shape, as `computeDelayRiskModel()` returns it. */
export type RiskModel = {
  score: number;
  label: string;
  color: string;
  /** Human-readable factor sentences, in the order the model scored them. */
  factors: string[];
  components: { points: number }[];
};

export type StatusModel = {
  key: string;
  cls: string;
  text: string;
  presumed: boolean;
  asOf: boolean;
  live: boolean;
  /** Provider said Likely Canceled; the live feed saw it fly (v1.12.0). */
  seen?: boolean;
  /**
   * A Landed* the live feed proved: airborne on this leg, then on the ground at the destination
   * (v1.13.0). Still `presumed` (no provider landing time) but never "no live update".
   */
  seenLanded?: boolean;
};

export type SwapModel = {
  oldType: string;
  newType: string;
  reg: string;
  impacts: { text: string; cls: string }[];
  tone: 'downgrade' | 'upgrade' | 'lateral';
};

/** What kind of time a delay figure is measured to (src/lib/board-delay.js). */
export type DelayBasis = 'gate' | 'runway' | 'actual' | 'estimate' | 'derived' | 'live' | 'sighting';

export type DelayCell =
  | { kind: 'none' }
  | {
      kind: 'delta';
      /** Already carries the bound glyph: "≥+66m" is at least, "≤+12m" at most. */
      text: string;
      minutes: number;
      title: string;
      /** What the figure measured (board-delay.js). Absent on a plain provider delta. */
      basis?: DelayBasis;
      /** The true delay is at least ('lower') / at most ('upper') this. */
      bound?: 'lower' | 'upper';
    }
  | { kind: 'risk'; risk: RiskModel; context: Record<string, unknown> };

/** One FAA program in a row's FAA line, its airport code apart (`scheduleFaaParts`). */
export type FaaPart = { lead: string; code: string; tail: string; kind: 'weather' | 'nas' };

/** One end of a row's route as printed, and the hub it links to (null: plain). `routeEnds`. */
export type RouteEnd = { text: string; hub: string | null };

export type RowModel = {
  /** The provider's flight number, raw: the row key, the watch target, the deep link. */
  ident: string;
  /** What the board PRINTS: a provider letter suffix stripped ("UA526H" → "UA526"). */
  identDisplay: string;
  /** The leg this row is (src/lib/flight-leg.js `boardRowLeg`): its link and sheet carry it. */
  leg: FlightLeg | null;
  key: string;
  raw: ScheduleRow;
  timeText: string;
  /** A row carried over from a previous hub-local date — "06:52" must not read as today's. */
  dateChip: string | null;
  actualLine: { text: string; early: boolean } | null;
  /** The provider had no scheduled time and the board derived one from the actual. */
  derivedActual: boolean;
  /**
   * The provider's actual on the board's side is a RUNWAY time (wheels-up / touchdown) with no
   * separate gate time, so the delay includes the taxi-out (or stops before the taxi-in).
   */
  actualFromRunway: boolean;
  routeLine: string;
  routeSub: string | null;
  /** The route's ends: the board's own hub is plain, another hub links to its board. */
  routeEnds: { from: RouteEnd; to: RouteEnd };
  acCode: string;
  acText: string;
  acShort: string;
  /** The fleet type the row's type links to, by the tail only (`fleetTypeCodeFor`); null: plain. */
  typeCode: string | null;
  reg: string;
  /** The tail came from live tracking, not the schedule feed — the row says so. */
  regFromLive: boolean;
  /** No tail yet on a flight that has not operated: "Not in our feed yet", not a dash. */
  regPending?: boolean;
  gate: string;
  status: StatusModel;
  /**
   * `source` says which list answered: the fleet database, or — for a United Express tail it does
   * not know — the Starlink roster, when `badge` is the literal 'Starlink' and there is no cabin.
   */
  fleet: { badge: string; starlink: boolean; enrich: string; source: 'fleet' | 'express' | 'starlink-roster' } | null;
  /** The row's ⚡ Starlink mark links here (the Starlink tab); null when the tail has none. */
  starlinkHref: string | null;
  swap: SwapModel | null;
  special: string | null;
  faaContext: string | null;
  /** `faaContext` as parts, each airport code apart with the status link it takes. */
  faaParts: FaaPart[];
  delay: DelayCell;
  watchRoute: string;
  effectiveTime: number;
};

/**
 * The flight panel's selection for a tapped row: that row's number, its leg, and its aircraft line
 * as the row prints it (so the panel says what the row says). Null with no number.
 */
export function rowFlightSelection(
  row: Pick<RowModel, 'ident' | 'leg' | 'reg' | 'acCode' | 'acShort' | 'fleet'> & { regPending?: boolean },
): { kind: 'ident'; ident: string; leg: FlightLeg | null; aircraft: RowAircraft | null } | null {
  if (!row.ident || row.ident === '—') return null;
  return { kind: 'ident', ident: row.ident, leg: row.leg, aircraft: rowAircraftLine(row) as RowAircraft | null };
}

export type BoardModel = {
  rows: RowModel[];
  /** Index the NOW divider is spliced in at, or -1 when it does not belong on this board. */
  dividerIndex: number;
  dividerLabel: string;
  /** Index of the first future row — what "Jump to now" targets when there is no divider. */
  firstFutureIndex: number;
  /** `computeScheduleStatCounts()` (src/lib/board-stats.js) — every row in exactly one bucket. */
  stats: {
    total: number;
    operated: number;
    otp: number | null;
    onTime: number;
    late: number;
    /** The board says Departed / Landed, but no actual time was reported: never scored. */
    untimed: number;
    /** Arrivals only: left the origin, not yet landed here. */
    inAir: number;
    /** Every cancellation, unconfirmed ("Likely Canceled") included — what IROPS counts. */
    canceled: number;
    canceledUncertain: number;
    /** `canceled` minus the unconfirmed: what a figure labelled "Canceled" shows. */
    canceledConfirmed: number;
    upcoming: number;
    presumed: number;
    uncategorized: number;
    /**
     * A status filter (the Status select, or an ask for late / on time) is narrowing the rows, so
     * `otp` is null: a percentage of rows picked by outcome is no verdict on the hub.
     */
    otpWithheld?: boolean;
  };
  hubTz: string;
  tzAbbrev: string;
  nowSec: number;
};

export type BoardModelInput = {
  rows: ScheduleRow[];
  hub: string;
  dir: 'departures' | 'arrivals';
  day: number;
  dayStartSec: number;
  nowSec: number;
  meta: { hubDisruptionMinutes?: number } | null;
  filters: BoardFilters;
  sort: { column: SortColumn; asc: boolean };
  swaps: EquipmentSwap[];
  liveFlights: Flight[];
  liveFeedTs: number | null;
  lookupReg: (
    flight: string,
    depSec?: number,
    arrSec?: number,
    origin?: string,
    dest?: string,
  ) => string | null;
  fleetDb: FleetAircraft[];
  fleetByReg: Record<string, FleetAircraft>;
  starlinkTails: Set<string>;
  /**
   * The United Express fleet by registration — the Fleet cell answers from it when the mainline
   * database misses (`fleetCell`). Optional: absent, Express rows read as before.
   */
  expressByReg?: Record<string, ExpressAircraft>;
  special: Map<string, { name: string }>;
  faaIndex: FaaIndex;
  /**
   * The FAA feed has loaded and its answer is current (weather store: `faaAsOf !== null &&
   * !faaStale`). Only then may the AI explanation read an empty `faaIndex` entry as "nothing
   * listed"; otherwise it says the FAA status could not be read. Absent means false.
   */
  faaAvailable?: boolean;
  weatherOpsByHub: Record<string, WeatherOps>;
  nas: NasData | null;
  hubOtp: Record<string, number>;
  iropsHubRates: Record<string, IropsHubRate>;
  /**
   * "Ask the board" (⌘K): one extra row test for what the board's own filters cannot express
   * (src/lib/ask-apply.js makeScheduleAskPredicate). Applied with them, so the rows, the NOW line and
   * the stat strip all count the same set.
   */
  askFilter?: ((row: ScheduleRow, ctx: { classify: (row: ScheduleRow) => StatusModel }) => boolean) | null;
  /** The ask filter picks rows by status (late / on time), so the on-time verdict is withheld. */
  askNarrowsStatus?: boolean;
};


type FlightShape = {
  identification?: { number?: { default?: string }; callsign?: string };
  aircraft?: { model?: { code?: string; text?: string }; registration?: string; regSource?: string };
  airport?: {
    origin?: { code?: { iata?: string }; name?: string; info?: { terminal?: string; gate?: string } };
    destination?: {
      code?: { iata?: string };
      name?: string;
      info?: { terminal?: string; gate?: string };
    };
  };
  time?: {
    scheduled?: { departure?: number; arrival?: number };
    real?: { departure?: number; arrival?: number };
    estimated?: { departure?: number; arrival?: number };
  };
  _source?: { scheduleTimeDerivedFromActual?: { departure?: unknown; arrival?: unknown } };
};


export function useBoardModel(input: BoardModelInput): BoardModel {
  const {
    rows,
    hub,
    dir,
    day,
    dayStartSec,
    nowSec,
    meta,
    filters,
    sort,
    swaps,
    liveFlights,
    liveFeedTs,
    lookupReg,
    fleetDb,
    fleetByReg,
    starlinkTails,
    expressByReg,
    special,
    faaIndex,
    faaAvailable = false,
    weatherOpsByHub,
    nas,
    hubOtp,
    iropsHubRates,
    askFilter,
    askNarrowsStatus,
  } = input;

  const hubTz = (HUB_TZ as Record<string, string>)[hub] || 'America/Chicago';

  return useMemo(() => {
    // One clock for the risk engine and for the AI explanation's facts built from the same inputs.
    const nowMs = Date.now();
    const classifyOpts = {
      hubDisruptionMinutes:
        Number.isFinite(Number(meta?.hubDisruptionMinutes)) && Number(meta?.hubDisruptionMinutes) > 0
          ? Number(meta?.hubDisruptionMinutes)
          : 0,
    };

    // The board's rows are re-applied against the browser's OWN live feed. A clean board can
    // sit on the CDN for hours, so the server's live flags are usually past the status
    // engine's recency gate by the time they reach this tab — but the feed here is 30 s old.
    let boardRows = rows;
    if (rows.length && liveFlights.length && liveFeedTs) {
      // One feed row per flight number (reg-overlay.js): its position too, so an arrivals row
      // airborne right now gets `live.etaSec` and the delay can measure to the live-position ETA
      // (board-delay.js) instead of a provider estimate the aircraft has already left behind.
      // Only an AIRBORNE aircraft is proof a Likely Canceled flight flew: the same isOnGround rule
      // the server's sightings writer uses.
      const sightings = sightingsFromLiveFeed(liveFlights, liveFeedTs);
      if (sightings.size) {
        // `dir` lets the seen-airborne override run here too (v1.12.0): a Likely Canceled flight
        // this browser's feed has in the air flips to Departed · LIVE without waiting for the CDN.
        const out = applySightingsToBoard({ flights: rows }, sightings, Date.now(), { dir }) as {
          flights: ScheduleRow[];
        };
        boardRows = out.flights;
      }
    }

    /** The raw classifier's own class, used to decide whether a row wants an FAA line. */
    const displayCls = (status: StatusModel & { cls?: string }) => status.cls;

    const statusCache = new Map<ScheduleRow, StatusModel>();
    const classify = (row: ScheduleRow): StatusModel => {
      const hit = statusCache.get(row);
      if (hit) return hit;
      const computed = classifySchedStatus(row, dir, nowSec, classifyOpts) as StatusModel;
      statusCache.set(row, computed);
      return computed;
    };

    const regCache = new Map<ScheduleRow, string>();
    const regFor = (row: ScheduleRow): string => {
      const hit = regCache.get(row);
      if (hit !== undefined) return hit;
      const flight = row as FlightShape;
      const modelCode = flight.aircraft?.model?.code || '';
      // F15: a tail backfilled from live tracking (server merge or this browser's ledger) is
      // only kept when it can be the aircraft the row is scheduled on — a flight-number-only
      // ledger once pinned a SAN→SFO 737 onto the SFO→ORD A321neo. The ledger is now keyed
      // per leg too, and the row's leg is this board's hub plus the row's other airport.
      const fits = (reg: string) => regMatchesModel(reg, modelCode, fleetByReg) as boolean;
      const providerReg = flight.aircraft?.registration || '';
      const provider =
        providerReg && flight.aircraft?.regSource === 'live_feed' && !fits(providerReg) ? '' : providerReg;
      const ledger = provider
        ? ''
        : lookupReg(
            flight.identification?.number?.default || '',
            flight.time?.scheduled?.departure,
            flight.time?.scheduled?.arrival,
            dir === 'departures' ? hub : flight.airport?.origin?.code?.iata || '',
            dir === 'arrivals' ? hub : flight.airport?.destination?.code?.iata || '',
          ) || '';
      const value = provider || (ledger && fits(ledger) ? ledger : '');
      regCache.set(row, value);
      return value;
    };

    const riskCache = new Map<ScheduleRow, RiskModel | null>();
    const computeRisk = (row: ScheduleRow): RiskModel | null => {
      if (riskCache.has(row)) return riskCache.get(row) ?? null;
      const flight = row as FlightShape;
      const status = classify(row);
      // Only not-yet-departed rows get a prediction: a flight that has operated has facts.
      if (status.key !== 'scheduled' && status.key !== 'estimated' && status.key !== 'delayed') {
        riskCache.set(row, null);
        return null;
      }
      const { depHub, arrHub } = getScheduleRiskContext(row, hub, dir) as {
        depHub: string;
        arrHub: string;
      };
      // Departure against departure, arrival against arrival (riskTimesForRow): the old
      // fallback measured an arrival estimate against the scheduled departure.
      const { scheduledTime, comparisonTime, delayBaseTime, scheduledArrivalTime, delayBasis } = riskTimesForRow(flight) as {
        scheduledTime: number | string;
        comparisonTime: number | string;
        delayBaseTime: number | string;
        scheduledArrivalTime: number | string;
        delayBasis: 'departure' | 'arrival' | '';
      };
      const result = computeDelayRiskModel({
        currentFlightNumber: flight.identification?.number?.default || '',
        nowMs,
        scheduledTime,
        comparisonTime,
        delayBaseTime,
        scheduledArrivalTime,
        delayBasis,
        originHub: depHub,
        destinationHub: arrHub,
        originFaa: faaIndex[depHub],
        destinationFaa: faaIndex[arrHub],
        originWeather: weatherOpsByHub[depHub],
        destinationWeather: weatherOpsByHub[arrHub],
        originOtp: hubOtp[depHub],
        timeZone: (HUB_TZ as Record<string, string>)[depHub] || 'America/Chicago',
        originCoordinates: (HUB_COORDINATES as Record<string, unknown>)[depHub],
        hubProfile: (HUB_RISK_PROFILES as Record<string, unknown>)[depHub],
        originIrops: iropsHubRates[depHub],
        destinationIrops: iropsHubRates[arrHub],
        plannedTmis: nas?.planned || null,
      }) as unknown as RiskModel;
      const value = result.score === 0 ? null : result;
      riskCache.set(row, value);
      return value;
    };

    // A blank provider type code comes from our own fleet databases by tail (aircraft-type.js):
    // UA146 read "—" beside N653UA, a 767-300ER. Filled once here so the Aircraft cell, filter
    // and sort all read the same code. The copy keeps its resolved tail.
    const typedRows = boardRows.map((row) => {
      const reg = regFor(row);
      const typed = withFleetType(row, reg, fleetByReg, expressByReg) as ScheduleRow;
      if (typed !== row) regCache.set(typed, reg);
      return typed;
    });

    const filtered = typedRows.filter((row) =>
      matchesScheduleFilters(
        row,
        {
          statusFilter: filters.status,
          aircraftFilter: filters.aircraft,
          fleetFamilyFilter: filters.fleetFamily,
          routeTypeFilter: filters.routeType,
          starlinkFilter: filters.starlink,
          timeRangeFilter: filters.timeRange,
          riskFilter: filters.risk,
          searchFilter: filters.search.toLowerCase().trim(),
        },
        {
          dir,
          hubTz,
          intlAirports: INTL_AIRPORTS,
          starlinkTails,
          classify,
          fleetFamily: getScheduleFleetFamily,
          regFor,
          computeRisk,
        },
      ) && (!askFilter || askFilter(row, { classify })),
    );

    const direction = sort.asc ? 1 : -1;
    const isDep = dir === 'departures';
    const sorted = [...filtered].sort((a, b) => {
      const fa = a as FlightShape;
      const fb = b as FlightShape;
      switch (sort.column) {
        case 'time': {
          const ta = (isDep ? fa.time?.scheduled?.departure : fa.time?.scheduled?.arrival) || 0;
          const tb = (isDep ? fb.time?.scheduled?.departure : fb.time?.scheduled?.arrival) || 0;
          return (ta - tb) * direction;
        }
        case 'flight':
          return (
            (fa.identification?.number?.default || '').localeCompare(
              fb.identification?.number?.default || '',
            ) * direction
          );
        case 'route': {
          const ra = isDep
            ? fa.airport?.destination?.code?.iata || ''
            : fa.airport?.origin?.code?.iata || '';
          const rb = isDep
            ? fb.airport?.destination?.code?.iata || ''
            : fb.airport?.origin?.code?.iata || '';
          return ra.localeCompare(rb) * direction;
        }
        case 'aircraft':
          return (
            (fa.aircraft?.model?.code || '').localeCompare(fb.aircraft?.model?.code || '') * direction
          );
        case 'reg':
          return regFor(a).localeCompare(regFor(b)) * direction;
        case 'status':
          return classify(a).key.localeCompare(classify(b).key) * direction;
        default:
          return 0;
      }
    });

    const swapByFlight = new Map(swaps.map((swap) => [swap.flight, swap]));
    const impactDeps = {
      getTypicalFleetStats: (code: string) => getTypicalFleetStats(code, fleetDb, starlinkTails),
      fleetByReg,
      starlinkTails,
    };

    const built: RowModel[] = sorted.map((row, index) => {
      const status = classify(row);
      const reg = regFor(row);
      // The delay cell only reaches for a prediction when there is no fact to show, so the
      // risk model is only asked for on rows that could actually use one.
      const risk = computeRisk(row);
      const riskContext = getScheduleRiskContext(row, hub, dir) as {
        origCode: string;
        destCode: string;
        depHub: string;
        arrHub: string;
      };
      const change = swapByFlight.get(
        (row as FlightShape).identification?.number?.default || '',
      );
      // The FAA line as parts, so each airport code in it can link to where its status is shown.
      const faaParts =
        displayCls(status) === 'delayed'
          ? (scheduleFaaParts(
              faaIndex as Record<string, object>,
              (row as FlightShape).airport?.origin?.code?.iata || '',
              (row as FlightShape).airport?.destination?.code?.iata || '',
            ) as FaaPart[])
          : [];
      const faaContext = faaParts.length ? (faaContextText(faaParts) as string) : null;

      return buildScheduleRow(row, {
        hub,
        dir,
        dayStartSec,
        timeZone: hubTz,
        index,
        reg,
        status,
        risk,
        riskContext,
        swapChange: change ?? null,
        swapImpacts: change
          ? (analyzeSwapImpact(change.oldAc, change.newAc, reg, impactDeps) as {
              text: string;
              cls: string;
            }[])
          : [],
        fleetByReg,
        starlinkTails,
        expressByReg,
        special,
        faaContext,
        faaParts,
        hubOtp,
        weatherOpsByHub,
        iropsHubRates,
        // The rest of what the engine was given (computeRisk above), for the explanation's facts.
        faaIndex,
        faaAvailable,
        plannedTmis: nas?.planned || null,
        nowMs,
        effectiveTime: effectiveRowTime({
          scheduled: isDep
            ? (row as FlightShape).time?.scheduled?.departure
            : (row as FlightShape).time?.scheduled?.arrival,
          real: isDep
            ? (row as FlightShape).time?.real?.departure
            : (row as FlightShape).time?.real?.arrival,
          estimated: isDep
            ? (row as FlightShape).time?.estimated?.departure
            : (row as FlightShape).time?.estimated?.arrival,
        }) as number,
      }) as RowModel;
    });
    // A provider can list the same flight twice at the same minute (EWR UA3772): React keys
    // must still be unique, or a stale row survives the next board (v1.11.3).
    const models = uniqueRowKeys(built) as RowModel[];

    // The NOW divider belongs on today's board under the default time-ascending sort only —
    // it is meaningless halfway down a list sorted by flight number.
    let dividerIndex = -1;
    let futureIndex = -1;
    let dividerLabel = '';
    if (day === 0 && sort.column === 'time' && sort.asc) {
      const times = models.map((model) => model.effectiveTime);
      futureIndex = firstFutureIndex(times, nowSec) as number;
      dividerIndex = nowDividerIndex(times, nowSec) as number;
      if (dividerIndex >= 0) {
        dividerLabel = `${formatSchedTime(nowSec, hubTz)} ${hubTzAbbrev(hubTz) as string}`.trim();
      }
    }

    const counts = withholdOtpWhenStatusFiltered(
      computeScheduleStatCounts(filtered, {
        dir,
        nowSec,
        classify: (flight: object) => classify(flight as ScheduleRow),
      }) as BoardModel['stats'],
      { statusFilter: filters.status, askStatus: Boolean(askNarrowsStatus) },
    ) as BoardModel['stats'];

    const tzAbbrev = hubTzAbbrev(hubTz) as string;

    return {
      rows: models,
      dividerIndex,
      dividerLabel,
      firstFutureIndex: futureIndex,
      stats: counts,
      hubTz,
      tzAbbrev,
      nowSec,
    };
  }, [
    rows,
    hub,
    dir,
    day,
    dayStartSec,
    nowSec,
    meta,
    filters,
    sort,
    swaps,
    liveFlights,
    liveFeedTs,
    lookupReg,
    fleetDb,
    fleetByReg,
    starlinkTails,
    expressByReg,
    special,
    faaIndex,
    faaAvailable,
    weatherOpsByHub,
    nas,
    hubOtp,
    iropsHubRates,
    hubTz,
    askFilter,
    askNarrowsStatus,
  ]);
}

/** Every aircraft type present on the board, for the Aircraft select. */
export function aircraftOptions(rows: ScheduleRow[]): { code: string; label: string }[] {
  const types: Record<string, string> = {};
  for (const row of rows) {
    const model = (row as FlightShape).aircraft?.model;
    if (model?.code) types[model.code] = model.text || model.code;
  }
  return Object.entries(types)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([code, label]) => ({ code, label: `${code} — ${label}` }));
}
