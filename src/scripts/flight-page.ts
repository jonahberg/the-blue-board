/**
 * The flight page (src/pages/flight/index.astro; served per flight by api/flight-page.ts).
 *
 * Bundled by Astro into `_astro/` from the page's relative `<script src>`, so the CSP keeps
 * `script-src 'self'` with no inline script. Reads `/api/flight?ident=…` — stored data only,
 * CDN-cached for a minute — and paints what `flightPageView()` (src/lib/flight-page-view.js) says,
 * with `textContent` only (never innerHTML). Other flights' numbers (the tail's recent legs, the
 * inbound aircraft's flight in the timeline) link to their own flight pages (./flight-link.ts).
 *
 * Two optional reads, both of endpoints the dashboard already shares through the CDN:
 *   - `/api/fr24-feed?airline=UAL` (the dashboard's own URL, so the same cached object) ONLY while
 *     this flight is in the air, for its live position on the progress track;
 *   - the AI read's inputs and `/api/delay-explain`, ONLY when the reader presses that button.
 * The support line under the cards is the page's own markup, the same in every state (Dec 12 2026):
 * the script only shows it, and reads no support status.
 *
 * "Watch this flight" is a link to the dashboard's `?watch=UA929` deep link (src/lib/watch-link.js):
 * the dashboard adds the flight through its own watch store (so the push subscription and the
 * first-watch alert prompt follow) and opens My Flights. This page only READS the watch list, to
 * say "Watching" on the button; it never writes it.
 */

import { trackFeature } from '../lib/feature-events';
import { LINK_TONE } from '../app/features/link-style';
import { readWatched } from '../lib/watch-utils.js';
import { checkerHref, connectionLeg } from '../lib/connection-seed';
import { watchLinkHref } from '../lib/watch-link.js';
import { parseFlightIdent, flightPagePath } from '../lib/flight-page.js';
import { flightLegPath, legQuery, liveFlightIsLeg, parseLegPin } from '../lib/flight-leg.js';
import { findUnitedAircraft } from '../lib/united-aircraft.js';
import { aircraftView, flightPageView, STEP_CLASSES, TONE_TEXT } from '../lib/flight-page-view.js';
import { applySightingsToBoard, sightingsFromLiveFeed } from '../lib/reg-overlay.js';
import { findLiveFlight } from '../lib/my-flights.js';
import { parseFr24Feed } from '../lib/feed-health.js';
import { replaceChildrenKeepingFocus, setFlightLink, splitFlightIdents } from './flight-link';

type Payload = Record<string, any> & { status?: string; ident?: string };
type View = ReturnType<typeof flightPageView>;
type End = { code: string; href: string | null };

const REFRESH_MS = 60_000;
const FETCH_TIMEOUT_MS = 8_000;

/**
 * A flight number inside a timeline sentence. Inline in running text, so the 44 px touch target is
 * an `after:` box (16 px line + 14 px above and below); the timeline has no other control for it
 * to cover.
 */
const STEP_FLIGHT_LINK =
  'relative font-medium text-primary underline-offset-2 after:absolute after:-inset-x-1 after:-inset-y-3.5 hover:underline';

/*
 * The other names the page links (src/lib/flight-page-view.js decides which): hub route ends, the
 * tail, the type, Starlink Wi-Fi. The look is the dashboard's (src/app/features/link-style.ts): the
 * tail is the aircraft card's one link-coloured link, the rest are body colour with a quiet
 * underline. A code keeps its size and an `after:` box gives it 44 px on touch and 24 px for a
 * mouse at md+ (DESIGN.md: a link in a compact list a mouse uses is at least 24 px); the narrow box
 * in "Its recent flights" stays clear of the flight number's own box beside it. The type and the
 * Wi-Fi line sit one above the other, so they grow their own line to 44 px on touch instead of
 * overlapping boxes.
 */
const HIT_BOX =
  'relative after:absolute after:top-1/2 after:left-1/2 after:h-11 after:w-[max(calc(100%+0.5rem),2.75rem)] after:-translate-x-1/2 after:-translate-y-1/2 pointer-fine:md:after:h-6';
const HIT_BOX_NARROW =
  'relative after:absolute after:top-1/2 after:left-1/2 after:h-11 after:w-[calc(100%+0.5rem)] after:-translate-x-1/2 after:-translate-y-1/2 pointer-fine:md:after:h-6';
const HIT_LINE = 'inline-flex min-h-11 items-center pointer-fine:md:min-h-0';
const QUIET = LINK_TONE.quiet;
const IDENTITY = LINK_TONE.identity;

/** `text` as a link to `href` with `className`, or plain text when it has none. */
function linkOrText(text: string, href: string | null | undefined, className: string): Node {
  if (!href) return document.createTextNode(text);
  const a = document.createElement('a');
  a.className = className;
  a.href = href;
  a.textContent = text;
  return a;
}

/** "ORD → LHR": each hub end a quiet link, the arrow decoration (a screen reader hears "ORD to LHR"). */
function routeNodes(route: { origin: End; dest: End }, box: string): Node[] {
  const arrow = el('span', '', ' → ');
  arrow.setAttribute('aria-hidden', 'true');
  return [
    linkOrText(route.origin.code, route.origin.href, `${QUIET} ${box}`),
    arrow,
    el('span', 'sr-only', ' to '),
    linkOrText(route.dest.code, route.dest.href, `${QUIET} ${box}`),
  ];
}

const root = document.querySelector<HTMLElement>('[data-flight-page]');

function q<T extends Element>(scope: ParentNode, sel: string): T | null {
  return scope.querySelector<T>(sel);
}
function el(tag: string, className = '', text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function srOnly(text: string) {
  return el('span', 'sr-only', text);
}
function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
async function getJson(url: string): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${url} → ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** The flight this address names: /flight/UA929, or the static fallback's /flight?f=UA929. */
function identFromLocation(): { raw: string; parsed: ReturnType<typeof parseFlightIdent> } {
  const fromAttr = root?.dataset.flightIdent || '';
  const m = /^\/flight\/([^/]+)\/?$/.exec(window.location.pathname);
  const raw = fromAttr || (m ? decodeURIComponent(m[1]) : '') || new URLSearchParams(window.location.search).get('f') || '';
  return { raw, parsed: raw ? parseFlightIdent(raw) : null };
}

if (root) {
  const title = q<HTMLElement>(root, '[data-fp-title]');
  const routeEl = q<HTMLElement>(root, '[data-fp-route]');
  const verdictEl = q<HTMLElement>(root, '[data-fp-verdict]');
  const stampEl = q<HTMLElement>(root, '[data-fp-stamp]');
  const noteEl = q<HTMLElement>(root, '[data-fp-note]');
  const actions = q<HTMLElement>(root, '[data-fp-actions]');
  const watchLink = q<HTMLAnchorElement>(root, '[data-fp-watch]');
  const shareBtn = q<HTMLButtonElement>(root, '[data-fp-share]');
  const shareStatus = q<HTMLElement>(root, '[data-fp-share-status]');
  const lookup = q<HTMLElement>(root, '[data-fp-lookup]');
  const trip = q<HTMLElement>(root, '[data-fp-trip]');
  const cards = q<HTMLElement>(root, '[data-fp-cards]');
  const support = q<HTMLElement>(root, '[data-fp-support]');
  const historyCard = q<HTMLElement>(root, '[data-fp-history]');
  const aircraftCard = q<HTMLElement>(root, '[data-fp-aircraft]');
  const readCard = q<HTMLElement>(root, '[data-fp-read]');
  const legsNav = q<HTMLElement>(root, '[data-fp-legs]');
  const legsLabel = q<HTMLElement>(root, '[data-fp-legs-label]');
  const legsList = q<HTMLElement>(root, '[data-fp-legs-list]');

  const { raw, parsed } = identFromLocation();
  const ident = parsed?.ident || '';
  // Which leg of the number the address names (/flight/UA564?from=ORD&to=IAH&date=2026-12-10):
  // the page asks for that leg and shows only it. None: the page's own rule picks.
  const legParams = legQuery(parseLegPin(new URLSearchParams(window.location.search)));
  let payload: Payload | null = null;
  let live: any = null;
  let livePayload: Payload | null = null;
  let lastLoad = 0;
  let loading = false;
  let currentView: View | null = null;

  const setVerdict = (parts: { text: string; tone?: string | null }[]) => {
    if (!verdictEl) return;
    verdictEl.replaceChildren(
      ...parts.map((p) => (p.tone ? el('span', (TONE_TEXT as Record<string, string>)[p.tone] || '', p.text) : document.createTextNode(p.text))),
    );
  };

  // ── Lookup (no flight in the address, one that is not a flight number, or one we do not have) ──
  const lookupError = q<HTMLElement>(root, '[data-fp-lookup-error]');
  const lookupInput = q<HTMLInputElement>(root, '[data-fp-lookup-form] input');
  const go = () => {
    const next = parseFlightIdent(lookupInput?.value || '');
    if (!next) {
      if (lookupError) {
        lookupError.textContent = 'That is not a United flight number. Try one like UA929 or 5103.';
        lookupError.hidden = false;
      }
      lookupInput?.setAttribute('aria-invalid', 'true');
      lookupInput?.focus();
      return;
    }
    trackFeature('flight_lookup', 'submit', 'flight_page');
    window.location.assign(flightPagePath(next.ident));
  };
  q<HTMLButtonElement>(root, '[data-fp-lookup-go]')?.addEventListener('click', go);
  lookupInput?.addEventListener('input', () => {
    if (lookupError) lookupError.hidden = true;
    lookupInput.removeAttribute('aria-invalid');
  });
  lookupInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      go();
    }
  });
  const showLookup = () => {
    root.dataset.state = raw && !parsed ? 'invalid' : 'lookup';
    if (lookup) lookup.hidden = false;
    if (raw && !parsed) {
      setVerdict([{ text: `"${raw.slice(0, 24)}" is not a United flight number. Try one like UA929.` }]);
    }
  };

  // ── Painting ──
  const paintTrip = (view: View) => {
    if (!trip) return;
    const t = view.trip;
    if (!t) {
      trip.hidden = true;
      return;
    }
    const f = (name: string) => q<HTMLElement>(trip, `[data-f="${name}"]`);
    const checker = q<HTMLAnchorElement>(trip, '[data-fp-connection]');
    if (checker) checker.href = checkerHref(ident, connectionLeg(
      t.origin.code, t.dest.code, Number(payload?.leg?.row?.time?.scheduled?.departure),
    ));
    // A hub end links to its hub page; any other airport is text.
    replaceChildrenKeepingFocus(f('origin')!, [linkOrText(t.origin.code, t.origin.href, `${QUIET} ${HIT_BOX}`)]);
    f('origin-city')!.textContent = t.origin.city;
    f('origin-time')!.textContent = t.origin.time;
    replaceChildrenKeepingFocus(f('dest')!, [linkOrText(t.dest.code, t.dest.href, `${QUIET} ${HIT_BOX}`)]);
    f('dest-city')!.textContent = t.dest.city;
    f('dest-time')!.textContent = t.dest.time;
    const fill = f('track-fill');
    const dot = f('track-dot');
    const note = f('track-note');
    const track = f('track');
    if (t.progress) {
      const pct = `${(t.progress.fraction * 100).toFixed(1)}%`;
      if (fill) fill.style.width = pct;
      if (dot) {
        dot.style.left = pct;
        dot.hidden = false;
      }
      if (note) note.textContent = t.progress.note;
      track?.setAttribute('role', 'img');
      track?.setAttribute('aria-label', `About ${Math.round(t.progress.fraction * 100)}% of the way (${t.progress.source === 'live' ? 'live position' : 'estimated from the clock'})`);
    } else {
      if (fill) fill.style.width = '0';
      if (dot) dot.hidden = true;
      if (note) note.textContent = '';
      track?.removeAttribute('role');
      track?.removeAttribute('aria-label');
    }
    const list = f('timeline');
    const template = q<HTMLTemplateElement>(trip, 'template[data-fp-step]');
    if (list && template) {
      replaceChildrenKeepingFocus(
        list,
        t.steps.map((step) => {
          const li = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
          li.classList.replace('border-border', STEP_CLASSES[step.state]);
          q<HTMLElement>(li, '[data-f="time"]')!.textContent = step.time;
          const label = q<HTMLElement>(li, '[data-f="label"]')!;
          // "Aircraft arrived from Tulsa (UA5442)": the inbound flight's number links to its page.
          label.replaceChildren(
            ...splitFlightIdents(step.label).map((part) => {
              if (!part.href || part.href === flightPagePath(ident) || !t.inboundHref) return document.createTextNode(part.text);
              const a = el('a', STEP_FLIGHT_LINK, part.text) as HTMLAnchorElement;
              a.href = t.inboundHref;
              return a;
            }),
          );
          if (step.state === 'now') label.prepend(srOnly('Now: '));
          return li;
        }),
      );
    }
    for (const [name, text] of [['inbound-note', t.inboundNote], ['connection-note', t.connectionNote]]) {
      const line = f(name);
      if (line) {
        line.textContent = text;
        line.hidden = !text;
      }
    }
    const backup = f('backup');
    if (backup) {
      backup.hidden = !t.backup;
      if (t.backup) {
        f('backup-title')!.textContent = t.backup.title;
        f('backup-note')!.textContent = t.backup.note;
        f('backup-link')!.setAttribute('href', t.backup.compare);
        const options = t.backup.flights.map(({ text, href }) => {
          const li = el('li');
          li.dataset.key = href;
          li.append(linkOrText(text, href, 'inline-flex min-h-11 items-center text-primary underline underline-offset-4'));
          return li;
        });
        replaceChildrenKeepingFocus(f('backup-list')!, options);
      }
    }
    trip.hidden = false;
  };

  const paintHistory = (view: View) => {
    if (!historyCard) return;
    const h = view.history;
    if (!h) {
      historyCard.hidden = true;
      return;
    }
    const f = (name: string) => q<HTMLElement>(historyCard, `[data-f="${name}"]`);
    f('title')!.textContent = h.title;
    const period = f('period');
    if (period) period.textContent = h.period;
    replaceChildrenKeepingFocus(f('route')!, routeNodes(h.route, HIT_BOX_NARROW));
    const strip = f('strip') as HTMLOListElement;
    const template = q<HTMLTemplateElement>(historyCard, 'template[data-fp-day]');
    if (strip && template) {
      strip.setAttribute('aria-label', h.stripLabel || 'No days recorded yet');
      strip.replaceChildren(
        ...h.days.map((day) => {
          const li = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
          li.className = `${li.className} ${day.cls}`;
          li.title = day.sr;
          q<HTMLElement>(li, '[data-f="glyph"]')!.textContent = day.glyph;
          q<HTMLElement>(li, '[data-f="sr"]')!.textContent = day.sr;
          return li;
        }),
      );
      strip.hidden = h.days.length === 0;
    }
    const key = f('key');
    key?.replaceChildren(
      ...h.key.map((k) => {
        const item = el('li', 'inline-flex items-center gap-1');
        const swatch = el('span', `inline-flex size-3.5 items-center justify-center rounded-sm border text-[11px] leading-none ${k.cls}`, k.glyph);
        item.append(swatch, document.createTextNode(`${k.count} ${k.label}`));
        return item;
      }),
    );
    f('count')!.textContent = h.count;
    const typical = f('typical')!;
    typical.textContent = h.typical;
    typical.hidden = !h.typical;
    f('note')!.textContent = h.note;
    historyCard.hidden = false;
  };

  const ship = aircraftCard?.querySelector<HTMLDetailsElement>('[data-f="ship"]');
  let lookupKey = '';
  let lookupId = 0;
  let fleet: unknown;
  const mapLink = (map: { text: string; href: string }) =>
    linkOrText(map.text, map.href, 'inline-flex min-h-11 items-center text-primary underline underline-offset-4');
  const clearShip = () => {
    lookupId++;
    ship?.querySelector('[role="status"]')?.replaceChildren();
  };
  ship?.addEventListener('input', clearShip);
  ship?.querySelector('input')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) ship.querySelector('button')?.click();
  });
  ship?.querySelector('button')?.addEventListener('click', async () => {
    const types = currentView?.aircraft?.lookupTypes;
    if (!types?.length || ship.hidden) return;
    const id = ++lookupId;
    const entry = ship.querySelector('input')!.value;
    const result = ship.querySelector<HTMLElement>('[role="status"]')!;
    result.textContent = 'Checking the fleet…';
    try {
      fleet ??= await getJson('/data/fleet.json');
      if (lookupId !== id) return;
      const row = findUnitedAircraft(fleet, entry, types);
      if (!row) {
        result.textContent = 'No unique match for this aircraft type. Check the aircraft number and flight date with United.';
        return;
      }
      const match = aircraftView({
        reg: row.r, type: row.t, typeCode: row.t, seats: row.seats, total: row.tot, source: 'fleet',
      }, null, { ident, origin: '', dest: '', schedDepMin: 0 });
      result.replaceChildren(
        el('p', 'font-medium', `Your entry · #${row.a} · ${row.r} · ${match.summary}`),
        el('p', '', match.cabinLine), ...match.seatMaps.map(mapLink),
        el('p', 'text-xs text-muted-foreground', 'Aircraft can change. Confirm your seat with United.'),
      );
    } catch {
      if (lookupId === id) result.textContent = 'Couldn’t load the fleet. Please try again.';
    }
  });

  const paintAircraft = (view: View) => {
    if (!aircraftCard) return;
    const a = view.aircraft;
    if (!a) {
      aircraftCard.hidden = true;
      return;
    }
    const f = (name: string) => q<HTMLElement>(aircraftCard, `[data-f="${name}"]`);
    // The tail opens the dashboard's aircraft dialog (the card's one link-coloured link); the type
    // its fleet page; Starlink the dashboard's Starlink tab. What links is the view's decision.
    replaceChildrenKeepingFocus(f('reg')!, [linkOrText(a.reg, a.regHref, `${IDENTITY} ${HIT_BOX}`)]);
    replaceChildrenKeepingFocus(f('summary')!, a.summaryParts.map((part) => linkOrText(part.text, part.href, `${QUIET} ${HIT_LINE}`)));
    replaceChildrenKeepingFocus(f('seat-maps')!, a.seatMaps.map(mapLink));
    if (ship) {
      const key = JSON.stringify([view.unitedHref, a.lookupTypes, a.reg]);
      if (key !== lookupKey) {
        lookupKey = key;
        clearShip();
        ship.open = false;
        ship.querySelector('input')!.value = '';
      }
      ship.hidden = !view.unitedHref || !a.lookupTypes.length;
      if (view.unitedHref) ship.querySelector<HTMLAnchorElement>('[data-f="ship-link"]')!.href = view.unitedHref;
    }
    const wifi = f('wifi')!;
    if (a.wifi) {
      replaceChildrenKeepingFocus(f('wifi-text')!, [linkOrText(a.wifi.text, a.wifi.href, `${QUIET} ${HIT_LINE}`)]);
      const icon = aircraftCard.querySelector<SVGElement>('[data-f="starlink-icon"]');
      if (icon) icon.style.display = a.wifi.starlink ? '' : 'none';
      wifi.hidden = false;
    } else {
      wifi.hidden = true;
    }
    const bar = f('cabin-bar')!;
    bar.replaceChildren(
      ...a.cabins.map((c) => {
        const seg = el('span', 'h-full');
        seg.style.flexGrow = String(c.count);
        seg.style.flexBasis = '0';
        seg.style.backgroundColor = c.color;
        return seg;
      }),
    );
    bar.hidden = a.cabins.length === 0;
    f('cabins')!.textContent = a.cabinLine;
    const legsBlock = f('legs-block')!;
    const legs = f('legs')!;
    const template = q<HTMLTemplateElement>(aircraftCard, 'template[data-fp-leg]');
    if (template) {
      replaceChildrenKeepingFocus(
        legs,
        a.legs.map((leg) => {
          const li = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
          // How a refresh finds this leg again for a keyboard reader (flight-link.ts).
          li.dataset.key = leg.key;
          // The aircraft's other flights link to their pages; this page's own number stays text.
          setFlightLink(q<HTMLElement>(li, '[data-f="flight"]')!, leg.flight, ident);
          q<HTMLElement>(li, '[data-f="route"]')!.replaceChildren(...routeNodes(leg.route, HIT_BOX_NARROW));
          const result = q<HTMLElement>(li, '[data-f="result"]')!;
          result.textContent = leg.result;
          result.className = `${result.className} ${leg.tone ? (TONE_TEXT as Record<string, string>)[leg.tone] : 'text-muted-foreground'}`;
          return li;
        }),
      );
    }
    legsBlock.hidden = a.legs.length === 0;
    f('note')!.textContent = a.note;
    aircraftCard.hidden = false;
  };

  const paintRead = (view: View) => {
    if (!readCard) return;
    const r = view.read;
    if (!r) {
      readCard.hidden = true;
      return;
    }
    q<HTMLElement>(readCard, '[data-f="intro"]')!.textContent = r.intro;
    q<HTMLElement>(readCard, '[data-f="ask-block"]')!.hidden = !r.eligible;
    readCard.hidden = false;
  };

  const paintWatch = (view: View) => {
    if (!watchLink || !view.watch) return;
    watchLink.href = watchLinkHref(view.watch);
    const watched = readWatched(storage() ?? { getItem: () => null }).some((e: { flight: string }) => e.flight === view.watch!.flight);
    const label = q<HTMLElement>(watchLink, '[data-f="watch-label"]');
    if (label) label.textContent = watched ? 'Watching: open My Flights' : 'Watch this flight';
  };

  /** The number's other legs, each a link to its own page. */
  const paintLegs = (view: View) => {
    if (!legsNav || !legsList) return;
    const legs = view.otherLegs || [];
    legsNav.hidden = legs.length === 0;
    if (legsLabel) legsLabel.textContent = `Other flights numbered ${ident}`;
    // A refresh repaints the list: keep keyboard focus on the link it was on.
    replaceChildrenKeepingFocus(
      legsList,
      legs.map((leg: { text: string; href: string }) => {
        const item = el('li');
        item.append(linkOrText(leg.text, leg.href, `${QUIET} ${HIT_LINE}`));
        return item;
      }),
    );
  };

  const render = () => {
    if (!payload) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const view = flightPageView(livePayload ?? payload, nowSec, { live });
    currentView = view;
    if (title) title.textContent = ident;
    // A flight we do not have prints the last route it flew in codes; its hub ends link.
    if (routeEl) {
      if (view.route) replaceChildrenKeepingFocus(routeEl, routeNodes(view.route, HIT_BOX_NARROW));
      else routeEl.textContent = view.routeLine;
    }
    setVerdict(view.verdict.parts);
    if (stampEl) stampEl.textContent = view.stamp;
    const united = q<HTMLAnchorElement>(root, '[data-fp-united]');
    if (united) {
      united.hidden = !view.unitedHref;
      if (view.unitedHref) united.href = view.unitedHref;
      else united.removeAttribute('href');
    }
    if (noteEl) {
      noteEl.textContent = view.note || '';
      noteEl.hidden = !view.note;
    }
    // A flight we do not have: offer to look up another, right here.
    if (lookup) lookup.hidden = view.status === 'ok';
    if (actions) actions.hidden = false;
    if (watchLink) watchLink.hidden = !view.watch;
    paintWatch(view);
    paintTrip(view);
    paintLegs(view);
    paintHistory(view);
    const archive = q<HTMLElement>(root, '[data-fp-archive]');
    const displayedRoute = view.trip || view.route;
    if (archive && displayedRoute) {
      const copy = q<HTMLElement>(archive, '[data-fp-history-copy]');
      if (copy) copy.hidden = Boolean(view.history);
      archive.hidden = archive.dataset.route !== displayedRoute.origin.code + '-' + displayedRoute.dest.code ||
        (Boolean(view.history) && !archive.querySelector('nav'));
    }
    paintAircraft(view);
    paintRead(view);
    if (cards) cards.hidden = !(view.history || view.aircraft || view.read);
    if (support) support.hidden = false;
    root.dataset.state = view.status === 'ok' ? 'live' : view.status;
    if (!archive || archive.dataset.route !== view.trip?.origin.code + '-' + view.trip?.dest.code) document.title = view.status === 'ok' && view.trip
      ? `${ident} ${view.trip.origin.code} to ${view.trip.dest.code}: ${view.verdict.status.map((p) => p.text).join('')} | The Blue Board`
      : document.title;
  };

  /** Recheck an overdue leg against the same shared feed as the map. */
  const loadLive = async () => {
    const view = currentView;
    if (!view || view.status !== 'ok' || !['in-air', 'arrival-unconfirmed', 'gate-return'].includes(view.state ?? '') || !view.trip) {
      live = null;
      return;
    }
    try {
      const flights = parseFr24Feed(await getJson('/api/fr24-feed?airline=UAL'));
      const row = findLiveFlight(flights, ident) as (typeof flights)[number] | null;
      // One matcher (src/lib/flight-leg.js): a page for one leg is strict (this leg's route, while
      // it could be flying); a plain page keeps its lenient route-only rule.
      const leg = {
        from: view.trip.origin.code,
        to: view.trip.dest.code,
        dep: Number((payload as any)?.leg?.row?.time?.scheduled?.departure) || 0,
      };
      const now = Date.now();
      const base = payload?.leg?.row;
      if (!row || !base || !payload) return;
      // Progress can tolerate missing route data. Changing a verdict cannot.
      if (view.state === 'in-air' && liveFlightIsLeg(row, leg, now / 1000, { lenient: !legParams })) live = row;
      // The overlay checks route, registration and the delayed departure window.
      if (!row.positionAt || row.positionEstimated || !row.origin || !row.dest ||
          now - row.positionAt > 5 * 60000) return;
      const fixes = sightingsFromLiveFeed([row], row.positionAt);
      const updated = applySightingsToBoard({ dir: 'arrivals', flights: [base] }, fixes, now).flights[0];
      if (updated.live && updated !== base) {
        live = row;
        livePayload = { ...payload, leg: { ...payload.leg, row: updated } };
      }
    } catch {
      live = null;
    }
  };

  const load = async () => {
    if (loading || !ident) return;
    loading = true;
    try {
      const next = (await getJson(`/api/flight?ident=${encodeURIComponent(ident)}${legParams ? `&${legParams}` : ''}`)) as Payload;
      // A failed refresh never blanks a flight already on screen.
      if (next?.status === 'ok' || !payload || payload.status !== 'ok') payload = next;
      lastLoad = Date.now();
    } catch {
      if (!payload) {
        payload = { v: 1, ident, status: 'unavailable' };
      }
    }
    // Do not reuse a live fix from the prior refresh or a different dated leg.
    live = null;
    livePayload = null;
    try {
      render();
      await loadLive();
      if (live) render();
    } finally {
      loading = false;
    }
  };

  // ── Actions ──
  shareBtn?.addEventListener('click', async () => {
    // The leg this page was asked for, so the link opens the same leg.
    const url = `${window.location.origin}${flightLegPath(ident, parseLegPin(new URLSearchParams(legParams)))}`;
    const text = currentView?.verdict?.text || `${ident} flight status`;
    const say = (message: string) => {
      if (shareStatus) shareStatus.textContent = message;
    };
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: `${ident} on The Blue Board`, text, url });
        trackFeature('flight_detail', 'share', 'flight_page');
        say('');
        return;
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(url);
      trackFeature('flight_detail', 'share', 'flight_page');
      say('Link copied.');
    } catch {
      say(`Copy this link: ${url}`);
    }
  });

  const readAsk = readCard ? q<HTMLButtonElement>(readCard, '[data-f="ask"]') : null;
  readAsk?.addEventListener('click', async () => {
    if (!payload || payload.status !== 'ok' || !readCard) return;
    const label = q<HTMLElement>(readCard, '[data-f="ask-label"]');
    const riskEl = q<HTMLElement>(readCard, '[data-f="risk"]')!;
    const answer = q<HTMLElement>(readCard, '[data-f="answer"]')!;
    trackFeature('flight_detail', 'explain_delay', 'flight_page');
    readAsk.disabled = true;
    if (label) label.textContent = 'Asking…';
    try {
      const [{ buildFlightRead, readInputUrls, riskLine }, { currentFaaAirportsOrNull, faaAnswerAsOf }] = await Promise.all([
        import('../lib/flight-page-read.js'),
        import('../lib/faa-freshness.js'),
      ]);
      const urls = readInputUrls();
      const settle = (url: string) => getJson(url).catch(() => null);
      // /api/faa may serve its last good answer up to 30 min old (X-BB-FAA-Stale). The dashboard's
      // rule applies here too: an old answer's programs are not current, so they never reach the
      // score or the model (src/lib/faa-freshness.js). An old answer is no answer (null), so the
      // explanation says the FAA status could not be read rather than that nothing is listed.
      const settleFaa = async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        try {
          const res = await fetch(urls.faa, { signal: controller.signal, headers: { Accept: 'application/json' } });
          if (!res.ok) return null;
          const now = Date.now();
          const asOf = faaAnswerAsOf(now, res.headers.get('X-BB-FAA-Stale'), res.headers.get('Age'));
          return currentFaaAirportsOrNull(await res.json(), asOf, now);
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };
      const [faa, nas, irops, metar] = await Promise.all([settleFaa(), settle(urls.nas), settle(urls.irops), settle(urls.metar)]);
      const { risk, body } = buildFlightRead(payload.leg.row, {
        hub: payload.leg.hub,
        dir: payload.leg.dir,
        ident,
        nowMs: Date.now(),
        bodies: { faa, nas, irops, metar },
      });
      if (!risk || !body) {
        answer.textContent = 'The board has no delay prediction for this flight right now, so there is nothing for the AI to explain.';
        answer.hidden = false;
        return;
      }
      riskEl.textContent = riskLine(risk);
      riskEl.hidden = false;
      const res = await fetch('/api/delay-explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      answer.textContent = res.ok && data?.explanation ? String(data.explanation) : 'The AI read is not available right now. The board risk above still stands.';
      answer.hidden = false;
    } catch {
      answer.textContent = 'The AI read is not available right now.';
      answer.hidden = false;
    } finally {
      readAsk.disabled = false;
      if (label) label.textContent = 'Ask again';
    }
  });

  // ── Start ──
  if (!ident) {
    showLookup();
  } else {
    if (lookup) lookup.hidden = true;
    // The static ?f= fallback uses the finder document without the server's substitutions.
    const guide = q<HTMLElement>(root, '[data-fp-guide]');
    if (guide) guide.hidden = true;
    root.dataset.state = 'loading';
    if (title) title.textContent = ident;
    if (verdictEl && !root.querySelector('[data-fp-archive]')) setVerdict([{ text: `Loading the latest on ${ident}…` }]);
    void load();
    let timerId: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timerId === null) timerId = setInterval(load, REFRESH_MS);
    };
    const stop = () => {
      if (timerId !== null) clearInterval(timerId);
      timerId = null;
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stop();
        return;
      }
      if (Date.now() - lastLoad > REFRESH_MS / 2) void load();
      else render();
      start();
    });
    if (!document.hidden) start();
  }
}

export {};
