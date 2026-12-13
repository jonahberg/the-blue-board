// ═══ STALE LIVE-FEED LABELS ═══
// The header's feed chip turns from "● LIVE" to "▲ STALE" once the newest flight data is more than
// three minutes old (`feedFreshness` in feed-health.js, read through state/feed.tsx). The panels on
// other tabs that report from the same feed (the Fleet tab's "Live Fleet Status", the Starlink
// tab's airborne chip, its departures board and source line) used to keep saying live. They now
// ask this module, so they turn stale exactly when the chip does and say so in its words.

/**
 * Whether a panel that reports from the live feed should read stale, and the newest data's time.
 *
 * The rule is the header chip's: flights on screen and a feed that is not live. With no flights
 * (the chip reads LOADING or NO DATA) it is neither: `none` is true, and a label that would say
 * "live" about airborne data says nothing about it instead.
 * `asOf` is the newest data's time as "HH:MMZ" (UTC, the dashboard's clock): it comes from the
 * data, never from the clock, so a label built from it changes only when the feed does.
 *
 * @param {{flightCount: number, freshness?: string, lastGoodTs?: number|null}} feed
 *   `flightCount` is `useFeed().flights.length`; `freshness` and `lastGoodTs` are the provider's.
 * @returns {{stale: boolean, asOf: string|null, none: boolean}}
 */
export function feedStaleness({ flightCount, freshness, lastGoodTs }) {
  if (!(flightCount > 0)) return { stale: false, asOf: null, none: true };
  if (freshness === 'live') return { stale: false, asOf: null, none: false };
  const asOf = Number.isFinite(lastGoodTs) ? `${new Date(lastGoodTs).toISOString().slice(11, 16)}Z` : null;
  return { stale: true, asOf, none: false };
}
