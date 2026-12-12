import { normalizeFr24Query } from '@/lib/fr24-lookup.js';

/**
 * Take a link's parameters out of the address bar once the visitor has closed what they opened
 * (the waitlist dialog's `?waitlist=1`, the flight lookup's `?flight=` / `?q=`), so a reload or a
 * copied link does not reopen it. Everything else in the address stays, and no history entry is
 * added. Until the visitor closes it, the parameter stays, so a reload (the one in ErrorBoundary.tsx
 * included) tries the link again.
 *
 * A browser that refuses the history call (Safari past its rate limit) keeps the old address, and
 * nothing throws.
 */
export function removeFromAddress(keys: readonly string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (!keys.some((key) => url.searchParams.has(key))) return;
    for (const key of keys) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, '', url);
  } catch {
    // Refused: the address keeps the parameters.
  }
}

/**
 * The flight lookup for `lookupQuery` is closing, by the visitor: take the flight link (`?flight=`,
 * or `?q=`) out of the address when it names that flight, so a reload does not reopen the lookup.
 * A link naming another flight stays. One rule for every way the lookup is closed: its own ✕,
 * Escape, outside click or tail link (Fr24LookupDialog.tsx), and a followed link that closes it
 * (`closeOverlays`, follow-link.tsx).
 */
export function removeFlightLinkFor(lookupQuery: string): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const linked = params.get('flight') ?? params.get('q');
  if (linked && normalizeFr24Query(linked) === normalizeFr24Query(lookupQuery)) {
    removeFromAddress(['flight', 'q']);
  }
}
