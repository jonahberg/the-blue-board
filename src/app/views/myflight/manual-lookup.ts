// /flight-times uses an HTTP 404 for an empty result. A rejected request
// otherwise means the service did not answer, not that a flight is absent.
import { parseFlightIdent } from '@/lib/flight-page.js';
import { ApiError, fetchFlightTimes, fetchStoredGates } from '../../data/api';
import type { FlightTimes } from '../../data/types';

type Answer = FlightTimes | undefined | null; // found, not found, unavailable

export async function lookupConnectionFlight(
  flight: string, signal: AbortSignal, from?: string, boardsOnly = false, dep?: number,
): Promise<Answer> {
  // Bound every request, including the optional through-flight lookups. Editing
  // either field cancels the current request and prevents further retries.
  if (signal.aborted) return null;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 12_000);
  try {
    let answer: FlightTimes;
    try {
      answer = await fetchFlightTimes(flight, controller.signal, from, dep, boardsOnly);
    } catch (error) {
      // The negative cache can outlive a new board. A selected, dated leg
      // permits one stored-only read with the exact same pin. No paid retry.
      if (!(error instanceof ApiError && error.status === 404 && from && dep) || controller.signal.aborted) throw error;
      answer = await fetchStoredGates(flight, from, dep, controller.signal);
    }
    if (!answer?.success) return undefined;
    if (answer.flight && parseFlightIdent(answer.flight)?.ident !== flight) return undefined;
    return answer;
  } catch (error) {
    return error instanceof ApiError && error.status === 404 ? undefined : null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
