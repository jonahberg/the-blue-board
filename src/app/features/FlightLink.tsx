/**
 * A printed flight number: a link to its flight page (/flight/UA576) when it has one, plain body
 * text when it does not (`flightLink()` in src/lib/flight-link.js decides).
 *
 * Link colour means link. The Schedule board printed "UA576" in `text-primary` as a plain cell;
 * the owner clicked it expecting the flight page and nothing happened (Nov 2026). So a flight
 * number is either a real `<a href>` — same tab, the global focus ring, middle-click and "copy
 * link" for free — or it is body text.
 *
 * `tone` (link-style.ts): `identity` (default) where the number is what the row is about, `quiet`
 * where it is a second name in a row about something else ("inbound on UA3508").
 *
 * `hit` is the touch target: `box` (default), `inline` or `none`, as described in link-style.ts.
 *
 * `leg` (a Schedule row's, src/lib/flight-leg.js) makes the link name that leg of the number —
 * /flight/UA564?from=ORD&to=IAH&date=2026-12-10 — so the page shows the leg that was clicked.
 */

import { trackFeature } from '@/lib/feature-events';
import type { ReactNode } from 'react';

import { flightLegHref } from '@/lib/flight-leg.js';
import { flightLink } from '@/lib/flight-link.js';
import { cn } from '@/lib/utils';
import { LINK_HIT, LINK_TONE } from './link-style';
import type { LinkHit, LinkTone } from './link-style';

export type FlightLinkProps = {
  /** The flight number exactly as it is printed. */
  ident: string;
  /** Keep click analytics separate from row opens and passive list refreshes. */
  source?: 'schedule' | 'nonstop_flight' | 'one_stop_flight' | 'nearby_flight';
  /** Classes for both renderings (font, size, weight). */
  className?: string;
  /** Classes for the link only. */
  linkClassName?: string;
  tone?: LinkTone;
  hit?: LinkHit;
  /** Printed instead of `ident` (rare: the ident still decides the link). */
  children?: ReactNode;
  /** Which leg of the number the link names; none: the plain flight page. */
  leg?: { from: string; to: string; date: string } | null;
};

export function FlightLink({ ident, source, className, linkClassName, tone = 'identity', hit = 'box', children, leg = null }: FlightLinkProps) {
  // The link is decided by `ident` as the row knows it: a provider letter-suffix number (UA526H)
  // is a different flight from UA526 and has no page, so it prints (as `children`) with no link.
  function follow(event: React.MouseEvent) {
    if (!source || event.defaultPrevented || (event.button !== 0 && event.button !== 1)) return;
    if (source === 'schedule') trackFeature('flight_detail', 'flight_page', 'schedule');
    else trackFeature('recovery', source, 'my_flights');
  }
  const href = flightLegHref(ident, leg);
  if (!href) return <span className={className}>{children ?? ident}</span>;
  return (
    <a
      href={href}
      onClick={source ? follow : undefined}
      onAuxClick={source ? follow : undefined}
      data-flight-link={flightLink(ident)?.ident}
      className={cn(LINK_TONE[tone], LINK_HIT[hit], className, linkClassName)}
    >
      {children ?? ident}
    </a>
  );
}

export default FlightLink;
