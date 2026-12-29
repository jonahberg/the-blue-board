// Coalesce quick map picks before the request can reach the paid provider.
// The map only keeps the last three timestamps, without flight or visitor IDs.
export function nextMapLookup(previous: readonly number[], now: number) {
  const recent = previous.filter(at => now - at < 12_000);
  return {
    delayMs: recent.length >= 3 ? 2_500 : 0,
    recent: [...recent.slice(-2), now],
  };
}
