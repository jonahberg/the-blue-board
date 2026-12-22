// A connection starts with one selected leg. Never silently substitute the next
// flight using the same number. This hint is independent of the watch list.
import { FLIGHT_IDENT_RE } from './flight-page.js';
import { CHECK_CONNECTION_HREF } from './tab-links.js';
import { WATCH_DEP_FUTURE_SEC, WATCH_DEP_PAST_SEC } from './watch-link.js';

export type ConnectionLeg = { from: string; to: string; dep?: number };
export type ConnectionSeed = { inbound: string; outbound: string; leg?: ConnectionLeg };

export function connectionLeg(from?: string, to?: string, dep?: number): ConnectionLeg | undefined {
  if (!from || !to || !/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to) return;
  return dep && Number.isSafeInteger(dep) && dep > 0 ? { from, to, dep } : { from, to };
}

// A fragment never travels to the server. The dashboard replaces it with
// #myflight at startup. Send one published leg only, never a second flight.
export function checkerHref(ident: string, leg?: ConnectionLeg) {
  if (!FLIGHT_IDENT_RE.test(ident)) return CHECK_CONNECTION_HREF;
  const suffix = leg ? '-' + leg.from + '-' + leg.to + (leg.dep ? '-' + leg.dep : '') : '';
  return CHECK_CONNECTION_HREF + '#connect-' + ident + suffix;
}

export function checkerSeed({ search, hash }: { search: string; hash: string }, nowSec: number): ConnectionSeed | null {
  if (!hash.startsWith('#connect-')) return null;
  const params = new URLSearchParams(search);
  if (params.get('tab') !== 'myflight' || params.get('section') !== 'connection' || params.has('watch')) return null;
  const match = /^#connect-(UA[1-9]\d{0,3})(?:-([A-Z]{3})-([A-Z]{3})(?:-(\d{9,11}))?)?$/.exec(hash);
  if (!match) return null;
  const [, inbound, from, to, epoch] = match;
  const dep = Number(epoch);
  if (epoch && (dep < nowSec - WATCH_DEP_PAST_SEC || dep > nowSec + WATCH_DEP_FUTURE_SEC)) return null;
  const leg = connectionLeg(from, to, dep);
  if (from && !leg) return null;
  return { inbound, outbound: '', leg };
}
