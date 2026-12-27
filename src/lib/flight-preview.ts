import type { FlightTimes } from '../app/data/types';
import { formatTimeWithTz } from './time-format.js';
import { inLiveLegWindow, legDay } from './flight-leg.js';
import { parseFlightIdent } from './flight-page.js';

export type ScheduleLeg = { from: string; to: string; dep: number; date: string };

export function sameFlightNumber(a: string, b: string) {
  if (a === b) return true;
  const canonical = parseFlightIdent(a)?.ident;
  return Boolean(canonical && canonical === parseFlightIdent(b)?.ident);
}

// Even a partial answer can contradict a live selection by a full day.
// For a board selection use the requested leg, including dates outside the live window.
export function inconsistentFlightTimes(
  ident: string, pin: ScheduleLeg | null | undefined, live: boolean, data: FlightTimes | null, nowSec: number,
) {
  if (!data) return false;
  if (data.flight && !sameFlightNumber(ident, data.flight)) return true;
  if (pin) return !matchesBoardLeg(pin, data);
  const dep = Math.floor(Date.parse(data.departure?.gate?.scheduled ?? '') / 1000);
  return live && Number.isFinite(dep) && !inLiveLegWindow(dep, nowSec);
}

// On a through flight, matching the number alone can return the other sector.
// The request pins departure in seconds, matching the schedule's precision.
export function matchesBoardLeg(leg: ScheduleLeg, data: FlightTimes) {
  if (data.origin?.iata !== leg.from || data.destination?.iata !== leg.to) return false;
  const dep = Math.floor(Date.parse(data.departure?.gate?.scheduled ?? '') / 1000);
  return Number.isFinite(dep) && (leg.dep ? dep === leg.dep : legDay(leg.from, dep) === leg.date);
}

// The small space between the airport links used to hold just an arrow.
// Never fill it with a touchdown time, or an implied gate time on diversion.
export function gatePreview(data: FlightTimes | null, zone?: string) {
  if (!data || data.cancelled || data.diverted || data.timesUnavailable || !zone) return null;
  const gate = data.arrival?.gate;
  const stamp = gate?.actual || gate?.estimated || gate?.scheduled;
  if (!stamp) return null;
  const time = formatTimeWithTz(stamp, zone);
  if (!time || time.endsWith('your time')) return null;
  const kind = gate?.actual ? 'At gate' : gate?.estimated ? 'Est. gate arrival' : 'Sched. arrival';
  return { kind, time };
}
