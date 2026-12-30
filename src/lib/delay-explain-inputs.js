// ═══ DELAY EXPLANATION: WHAT EACH SURFACE HANDS THE FACT SHEET ═══
// Three surfaces open the AI explanation: the Schedule board's risk badge, the flight page's
// "The read" card and a My Flights card. Each one hands buildDelayExplainFacts() the inputs its own
// risk score was computed from, so the explanation is told exactly what the score was told: the
// same two airports for every lookup, the same FAA records, weather readings, hub figures and
// planned FAA actions, the same times, and the same answer to "do today's conditions apply to this
// flight?" (delay-risk.js liveConditionsApply, called with the engine's own arguments).

import { useArrivalDelay } from './schedule-plausibility.js';
import { buildDelayExplainFacts, flightHasGone, toEpochSec } from './delay-explain-facts.js';
import { getScheduleRiskContext } from './delay-explain-context.js';
import { liveConditionsApply } from './delay-risk.js';
import { airportTz } from './time-format.js';

/**
 * The facts for one schedule row, from the inputs board-risk.js computeScheduleRowRisk (and the
 * board's own computeRisk in useBoardModel.ts) gives the engine: `depHub` is the origin and
 * `arrHub` the destination for every lookup, and the sheet names the row's `origCode`/`destCode`.
 *
 * @param {Object} input
 * @param {{origCode?: string, destCode?: string, depHub?: string, arrHub?: string}} input.riskContext
 *   delay-explain-context.js getScheduleRiskContext().
 * @param {{real?: {departure?: any, arrival?: any}, scheduled?: {departure?: any, arrival?: any}, estimated?: {departure?: any, arrival?: any}}} [input.rowTime]
 *   the row's `time` (epoch seconds or ISO strings).
 * @param {any} input.risk  the risk model the score came from (label, score, components).
 * @param {number|string} [input.scheduledTime]  the time the engine was given as `scheduledTime`;
 *   by default riskTimesForRow's (the scheduled departure, else the scheduled arrival).
 * @param {number} [input.nowMs]  the clock the engine was given.
 * @param {boolean} [input.faaAvailable]  true only when the FAA feed has loaded and is current.
 * @param {Record<string, any>} [input.faaIndex]
 * @param {Array|null} [input.plannedTmis]  `nas.planned`, as the engine is given it.
 * @param {Record<string, any>} [input.weatherOpsByHub]
 * @param {Record<string, any>} [input.iropsHubRates]
 * @param {Record<string, number>} [input.hubOtp]
 * @param {Object} [input.inbound]  buildDelayExplainFacts's `inbound`.
 * @param {Object} [input.connection]  buildDelayExplainFacts's `connection`.
 * @returns {Object} buildDelayExplainFacts()'s result.
 */
export function scheduleRowExplainFacts({
  riskContext,
  rowTime,
  risk,
  scheduledTime,
  nowMs = Date.now(),
  faaAvailable = false,
  faaIndex,
  plannedTmis,
  weatherOpsByHub,
  iropsHubRates,
  hubOtp,
  inbound,
  connection,
  otherLeg,
}) {
  const { origCode, destCode, depHub, arrHub } = riskContext || {};
  const scheduled = rowTime?.scheduled || {};
  const estimated = rowTime?.estimated || {};
  const engineScheduled = scheduledTime ?? (scheduled.departure || scheduled.arrival || '');
  return buildDelayExplainFacts({
    originCode: origCode,
    destCode,
    times: {
      schedDep: scheduled.departure,
      schedArr: scheduled.arrival,
      // Ignore timetable echoes when the only delay signal is the arrival.
      estDep: !rowTime?.real?.departure && !rowTime?.real?.arrival &&
        useArrivalDelay(toEpochSec(scheduled.departure), toEpochSec(estimated.departure),
          toEpochSec(scheduled.arrival), toEpochSec(estimated.arrival)) ? undefined : estimated.departure,
      estArr: estimated.arrival,
    },
    risk,
    liveApplies: liveConditionsApply(engineScheduled, nowMs, airportTz(depHub) || 'UTC'),
    // Only a feed that has loaded and is current: with it, an airport with nothing listed reads
    // "nothing listed right now"; without it the sheet says the status could not be read.
    faaAvailable: faaAvailable === true,
    originFaa: faaIndex?.[depHub],
    destinationFaa: faaIndex?.[arrHub],
    plannedTmis: plannedTmis || null,
    originWeather: weatherOpsByHub?.[depHub],
    destinationWeather: weatherOpsByHub?.[arrHub],
    originOps: iropsHubRates?.[depHub],
    destinationOps: iropsHubRates?.[arrHub],
    originOtp: hubOtp?.[depHub],
    destinationOtp: hubOtp?.[arrHub],
    inbound,
    connection,
    otherLeg,
  });
}

// The parts of a My Flights score that come from the flight-times payload's own clock: the posted
// delay, the hour it leaves, and how soon its aircraft could be turned around.
const OTHER_LEG_PART_IDS = new Set(['actual-delay', 'time-of-day', 'inbound-turn', 'inbound-cruise', 'inbound-origin-weather']);

/**
 * The leg a flight-times payload describes, when it is not the leg the card is about: `null` when
 * the payload names no airports or the same ones.
 *
 * @param {string} origCode  the card's origin.
 * @param {string} destCode  the card's destination.
 * @param {any} td  the flight-times payload.
 * @returns {{origin: string, destination: string}|null}
 */
export function myFlightOtherLeg(origCode, destCode, td) {
  const upper = (v) => String(v || '').trim().toUpperCase();
  const origin = upper(td?.origin?.iata);
  const destination = upper(td?.destination?.iata);
  if (!origin || !destination || !upper(origCode) || !upper(destCode)) return null;
  return origin === upper(origCode) && destination === upper(destCode) ? null : { origin, destination };
}

/**
 * The time inputs a My Flights card's own score gives the engine (MyFlightsView.tsx
 * computeDelayRiskModel), from the /api/flight-times payload `td`:
 *  - `scheduledTime`: the scheduled gate departure, else its estimate;
 *  - `comparisonTime`: the actual gate departure, else its estimate. The posted delay is the
 *    departure against scheduled departure, or an arrival-only delay against scheduled arrival;
 *  - `scheduledArrivalTime`: the scheduled gate arrival, which a destination ground delay program's
 *    scheduled end is read against;
 *  - `timesDescribeOtherLeg`: true when the payload names other airports than the card (one flight
 *    number, several legs a day: myFlightOtherLeg). Its times are then that leg's, and the engine
 *    reads no program end against them.
 *
 * @param {string} origCode  the card's origin.
 * @param {string} destCode  the card's destination.
 * @param {any} td  the flight-times payload.
 * @returns {{scheduledTime: string, comparisonTime: string, scheduledArrivalTime: string,
 *   delayBaseTime?: string, delayBasis: 'departure'|'arrival'|'', timesDescribeOtherLeg: boolean}}
 */
export function myFlightRiskTimes(origCode, destCode, td) {
  const dep = td?.departure?.gate || {};
  const arr = td?.arrival?.gate || {};
  const comparisonTime = dep.actual || dep.estimated || '';
  const otherLeg = myFlightOtherLeg(origCode, destCode, td) !== null;
  if (!otherLeg && !dep.actual && !arr.actual && dep.scheduled &&
      useArrivalDelay(toEpochSec(dep.scheduled), toEpochSec(dep.estimated), toEpochSec(arr.scheduled), toEpochSec(arr.estimated))) {
    return { scheduledTime: dep.scheduled, scheduledArrivalTime: arr.scheduled, comparisonTime: arr.estimated,
      delayBaseTime: arr.scheduled, delayBasis: 'arrival', timesDescribeOtherLeg: false };
  }
  return {
    scheduledTime: dep.scheduled || dep.estimated || '',
    comparisonTime,
    scheduledArrivalTime: arr.scheduled || '',
    delayBasis: dep.scheduled && comparisonTime ? 'departure' : '',
    timesDescribeOtherLeg: otherLeg,
  };
}

/**
 * The facts for a My Flights card. Its risk comes from one of two places (MyFlightsView.tsx), and
 * the facts follow the one that scored it:
 *  - its own score (computeDelayRiskModel on the /api/flight-times payload `td`): the card's route,
 *    the gate times in `td` as that engine call compares them, and its own
 *    `scheduledTime` (scheduled gate departure, else the estimated one) in the origin's zone;
 *  - a board's score for the same flight number (board-risk.js findBoardRiskEntryForFlight, used when
 *    `td` has no departure time): that board row's facts, as the Schedule board builds them.
 * The aircraft coming in for it and the reader's connection are added either way.
 *
 * @param {Object} input
 * @param {string} input.origCode
 * @param {string} input.destCode
 * @param {any} [input.td]  the flight-times payload.
 * @param {string} [input.status]  the card's status word (flight-status-resolve.js), which is also
 *   what the request sends as `status`: for a flight that has gone the times sent are what happened.
 * @param {any} input.risk
 * @param {{row: any, hub: string, dir: string}|null} [input.boardEntry]  set when the board scored it.
 * @param {number} [input.nowMs]
 * @param {boolean} [input.faaAvailable]
 * @param {Record<string, any>} [input.faaIndex]
 * @param {Array|null} [input.plannedTmis]
 * @param {Record<string, any>} [input.weatherOpsByHub]
 * @param {Record<string, any>} [input.iropsHubRates]
 * @param {Record<string, number>} [input.hubOtp]
 * @param {{flightIATA?: string, origin?: string}|null} [input.inbound]  my-flights.js findInboundAircraft().
 * @param {{flightNumber?: string, origin?: string}|null} [input.inboundLanded]  journey.js landedInboundLeg().
 * @param {Object|null} [input.connection]  connection-pairing.js buildConnectionIndex() entry.
 * @returns {Object}
 */
export function myFlightExplainFacts({
  origCode,
  destCode,
  td,
  status = '',
  risk,
  boardEntry = null,
  nowMs = Date.now(),
  faaAvailable = false,
  faaIndex,
  plannedTmis,
  weatherOpsByHub,
  iropsHubRates,
  hubOtp,
  inbound = null,
  inboundLanded = null,
  connection = null,
}) {
  const shared = {
    risk,
    nowMs,
    faaAvailable,
    faaIndex,
    plannedTmis,
    weatherOpsByHub,
    iropsHubRates,
    hubOtp,
    // findInboundAircraft only returns an aircraft that is in the air. With none, the leg that
    // brought the plane to this origin and has landed (journey.js landedInboundLeg) says it is here.
    inbound: inbound?.flightIATA
      ? { flight: inbound.flightIATA, from: inbound.origin, airborne: true }
      : inboundLanded?.flightNumber
        ? { flight: inboundLanded.flightNumber, from: inboundLanded.origin, airborne: false, landed: true }
        : undefined,
    connection: connection || undefined,
  };
  if (boardEntry?.row) {
    return scheduleRowExplainFacts({
      ...shared,
      riskContext: getScheduleRiskContext(boardEntry.row, boardEntry.hub, boardEntry.dir),
      rowTime: boardEntry.row.time,
    });
  }
  // One flight number, several legs a day: the card keeps the route the visitor watched
  // (my-flights.js resolveMyFlightRoute), while the times poll follows the leg in the air
  // (useFlightTimes.ts). When the payload names other airports, its times, its status and the parts
  // of the score that came from them describe that other leg. They are left out, and the sheet says
  // which leg the site's times are for.
  const otherLeg = myFlightOtherLeg(origCode, destCode, td);
  if (otherLeg) {
    return scheduleRowExplainFacts({
      ...shared,
      risk: risk ? { ...risk, components: (risk.components || []).filter((c) => !OTHER_LEG_PART_IDS.has(c?.id)) } : risk,
      riskContext: { origCode, destCode, depHub: origCode, arrHub: destCode },
      rowTime: {},
      scheduledTime: '',
      // The connection was timed from the payload too (connection-pairing.js): the other leg's.
      connection: undefined,
      otherLeg,
    });
  }
  const dep = td?.departure?.gate || {};
  const arr = td?.arrival?.gate || {};
  // Give the explanation exactly the comparison the model saw.
  const gone = flightHasGone(status);
  const times = myFlightRiskTimes(origCode, destCode, td);
  const comparedDep = gone ? dep.actual || dep.estimated : times.delayBasis === 'arrival' ? undefined : times.comparisonTime;
  const arrival = gone ? arr.actual || arr.estimated : times.delayBasis ? arr.estimated : undefined;
  return scheduleRowExplainFacts({
    ...shared,
    riskContext: { origCode, destCode, depHub: origCode, arrHub: destCode },
    rowTime: {
      scheduled: { departure: dep.scheduled, arrival: arr.scheduled },
      estimated: { departure: comparedDep, arrival },
    },
    scheduledTime: dep.scheduled || dep.estimated || '',
  });
}
