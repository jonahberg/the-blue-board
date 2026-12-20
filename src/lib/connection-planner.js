// Pre-booking scenarios have neither a gate assignment nor real flight times.
// Use the watch list's scoring rules, with the airport's fallback walk.
import { classifyConnection, MIN_CONNECTION_TIMES, TERMINAL_WALK_TIMES } from './connection-risk.js';

export const MAX_LAYOVER = 1440;
export const MAX_DELAY = 180;
export const LEGS = {
  dd: 'Domestic → Domestic',
  di: 'Domestic → International',
  id: 'International → Domestic',
  ii: 'International → International',
};

const labels = {
  SAFE: 'Comfortable on paper',
  MODERATE: 'Tight connection',
  HIGH: 'Very tight connection',
  MISSED: 'No time to connect',
};

/** Both inputs are elapsed minutes. The outbound departure stays fixed. */
export function planConnection(hub, legs, minutes, delay) {
  if (!Object.hasOwn(MIN_CONNECTION_TIMES, hub) || !Object.hasOwn(LEGS, legs)
    || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_LAYOVER
    || !Number.isInteger(delay) || delay < 0 || delay > MAX_DELAY) return null;

  const walk = TERMINAL_WALK_TIMES[hub].default;
  const guidance = MIN_CONNECTION_TIMES[hub][legs];
  const target = walk + guidance;
  const remaining = minutes - delay;
  const margin = remaining - target;
  const { risk } = classifyConnection({
    arrMs: delay * 60_000, depMs: minutes * 60_000, mct: guidance, walkTime: walk,
  });
  const advice = margin < 0
    ? `Look for a layover of at least ${target + delay} min to cover this scenario.`
    : margin === 0
      ? 'You’re right at our target. Any extra delay takes you below it.'
      : `Your arrival could slip another ${margin} min and still meet our target.`;
  const afterWalk = remaining - walk;
  const timeLeft = afterWalk > 0
    ? `${afterWalk} min left after walking`
    : remaining <= 0 ? 'Arrival at or after departure' : 'No time left after walking';
  return { walk, guidance, target, remaining, margin, risk, label: labels[risk], advice, timeLeft };
}
