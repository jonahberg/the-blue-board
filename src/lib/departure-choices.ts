import { addDays, FLIGHT_IDENT_RE } from './flight-page.js';
import { flightLegPath, legDay, legDayWords, parseLegPin } from './flight-leg.js';
import { airportTz } from './time-format.js';

export function departureLabel(from: string, dep: number, now = Date.now()) {
  if (!Number.isSafeInteger(dep) || dep <= 0 || dep > 8640000000000) return '';
  const date = legDay(from, dep);
  const today = legDay(from, now / 1000);
  if (!date || !today) return '';
  const relative = date === today ? 'Today' : date === addDays(today, 1) ? 'Tomorrow'
    : date === addDays(today, -1) ? 'Yesterday' : '';
  const time = new Date(dep * 1000).toLocaleTimeString('en-US', {
    timeZone: airportTz(from), hour: 'numeric', minute: '2-digit', hour12: true,
  });
  return [relative, legDayWords(date), time].filter(Boolean).join(' · ');
}

// Pin only a recorded departure. Arrival-day boards and the browser clock
// can both be on a different date from the ticket.
export function departureChoices(ident: string, body: any, now = Date.now()) {
  if (!FLIGHT_IDENT_RE.test(ident) || body?.ident !== ident || !Array.isArray(body.legs)) return [];
  const seen = new Set<string>();
  const choices: { href: string; route: string; label: string; dep: number }[] = [];
  for (const row of body.legs) {
    if (!row || typeof row.from !== 'string' || typeof row.to !== 'string' || typeof row.date !== 'string') continue;
    const leg = parseLegPin(row);
    if (!leg || !Number.isSafeInteger(row.dep) || Math.abs(row.dep - now / 1000) > 72 * 3600) continue;
    const label = departureLabel(leg.from, row.dep, now);
    const today = legDay(leg.from, now / 1000);
    if (!label || legDay(leg.from, row.dep) !== leg.date ||
        leg.date < addDays(today, -1) || leg.date > addDays(today, 1)) continue;
    const href = flightLegPath(ident, leg);
    if (seen.has(href)) continue;
    seen.add(href);
    choices.push({ href, label, route: leg.from + ' → ' + leg.to, dep: row.dep });
  }
  return choices.sort((a,b) => Number(a.dep < now/1000) - Number(b.dep < now/1000)
    || Math.abs(a.dep - now/1000) - Math.abs(b.dep - now/1000));
}
