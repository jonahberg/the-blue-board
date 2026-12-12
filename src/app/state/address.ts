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
