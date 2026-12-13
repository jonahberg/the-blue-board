// Model briefs that today's verifier publishes and the stricter check flags: every code it can raise,
// in every place it can raise it (headline, item, traveler note), and each known wrong flag on a true
// sentence (tests/brief-strict.test.js) as an item. tests/brief-strict-cron.test.js runs each through
// the cron and compares what is published with what the same code without the check publishes for the
// same input (the digests in brief-stored-baseline.json, `cases`, are made from this file).
// Invented sentences, not stored briefs.
import { readFileSync } from 'node:fs';

import { scenario } from './watch-breadth-scenarios.js';

/** Newark under a ground stop until 8:30 PM ET, LaGuardia under a delay program (54 and 121 minutes). */
const STOP = JSON.parse(readFileSync(new URL('./brief/hub-ground-stop.json', import.meta.url), 'utf8'));
/** 2:30 AM ET: Newark's on-time figure (45%) is from yesterday's board. */
const NIGHT = scenario({ nowIso: '2026-11-11T07:30:00Z', otp: { EWR: 45 } });
/** The same night with a delay program for flights into Newark, so a traveler note may be written. */
const NIGHT_GDP = scenario({
  nowIso: '2026-11-11T07:30:00Z', otp: { EWR: 45 },
  faa: { EWR: [{ type: 'ground_delay', reason: 'WX:Low Ceilings', avgDelay: 40, maxDelay: 90, endTime: '2026-11-11T09:59:00Z' }] },
});

const item = (text, fact_ids) => ({ text, fact_ids });
const GS = ['faa.active.EWR.gs'];
const STOP_HEADLINE = 'Thunderstorms are holding flights into Newark.';
const STOP_ITEMS = [
  item('A ground stop is holding flights into Newark until 8:30 PM ET because of thunderstorms.', GS),
  item('Newark is at 58% on time so far today, with 11 confirmed cancellations among its 385 departures.', ['otp.EWR', 'cxl.EWR']),
];
const STOP_NOTE = item('If you are flying to Newark, check your flight status before leaving for the airport.', GS);
const NIGHT_HEADLINE = "Newark ran behind yesterday; today's figures are not in yet.";
const NIGHT_ITEM = item('Newark was at 45% on time yesterday.', ['otp.EWR']);

const brief = (headline, items, traveler_note = null, tone = 'calm') => ({ headline, tone, items, traveler_note });

/**
 * @returns {Array<{name: string, fx: {nowIso: string, sources: any}, json: any, strict: Array<{where: string, code: string}>}>}
 *   `strict`: the reasons the stricter check records for the brief as published
 */
export function strictCases() {
  return [
    // figure_wrong_airport
    { name: 'figure_wrong_airport in the headline', fx: STOP,
      json: brief('Newark is at 91% on time.', [STOP_ITEMS[0], item('Denver is at 91% on time so far today.', ['otp.DEN', 'otp.EWR'])]),
      strict: [{ where: 'headline', code: 'figure_wrong_airport' }] },
    { name: 'figure_wrong_airport in an item', fx: STOP,
      json: brief(STOP_HEADLINE, [STOP_ITEMS[0], item('A ground stop holds flights into Newark until 11:59 PM ET, with delays averaging 54 minutes, up to 121 minutes.', ['faa.active.EWR.gs', 'faa.active.LGA.gdp']), STOP_ITEMS[1]]),
      strict: [{ where: 'items[1]', code: 'figure_wrong_airport' }] },
    { name: 'figure_wrong_airport in the traveler note', fx: STOP,
      json: brief(STOP_HEADLINE, STOP_ITEMS, item('If you are flying to Newark, check your flight status; delays there reach 121 minutes.', ['faa.active.EWR.gs', 'faa.active.LGA.gdp'])),
      strict: [{ where: 'traveler_note', code: 'figure_wrong_airport' }] },
    // program_kind
    { name: 'program_kind in the headline', fx: STOP,
      json: brief('A ground delay program is slowing flights into Newark.', STOP_ITEMS),
      strict: [{ where: 'headline', code: 'program_kind' }] },
    { name: 'program_kind in an item', fx: STOP,
      json: brief(STOP_HEADLINE, [item('A ground delay program is holding flights into Newark until 8:30 PM ET because of thunderstorms.', GS), STOP_ITEMS[1]]),
      strict: [{ where: 'items[0]', code: 'program_kind' }] },
    { name: 'program_kind in the traveler note', fx: STOP,
      json: brief(STOP_HEADLINE, STOP_ITEMS, item('If you are flying to Newark, where a ground delay program is in effect, check your flight status before leaving for the airport.', GS)),
      strict: [{ where: 'traveler_note', code: 'program_kind' }] },
    // program_state
    { name: 'program_state in the headline', fx: STOP,
      json: brief("Newark's ground stop has been lifted; flights are moving again.", STOP_ITEMS),
      strict: [{ where: 'headline', code: 'program_state' }] },
    { name: 'program_state in an item', fx: STOP,
      json: brief(STOP_HEADLINE, [item('The FAA has lifted the ground stop for flights into Newark that ran until 8:30 PM ET.', GS), STOP_ITEMS[1]]),
      strict: [{ where: 'items[0]', code: 'program_state' }] },
    { name: 'program_state in the traveler note', fx: STOP,
      json: brief(STOP_HEADLINE, STOP_ITEMS, item('If you are flying to Newark, the ground stop has been lifted, but check your flight status before leaving for the airport.', GS)),
      strict: [{ where: 'traveler_note', code: 'program_state' }] },
    // yesterday_as_now
    { name: 'yesterday_as_now in the headline', fx: NIGHT,
      json: brief('Newark is running behind the other hubs.', [NIGHT_ITEM]),
      strict: [{ where: 'headline', code: 'yesterday_as_now' }] },
    { name: 'yesterday_as_now in an item', fx: NIGHT,
      json: brief(NIGHT_HEADLINE, [item('Newark is at 45% on time so far today.', ['otp.EWR'])]),
      strict: [{ where: 'items[0]', code: 'yesterday_as_now' }] },
    { name: 'yesterday_as_now in the traveler note', fx: NIGHT_GDP,
      json: brief(NIGHT_HEADLINE, [NIGHT_ITEM, item('A ground delay program is holding flights into Newark.', ['faa.active.EWR.gdp'])],
        item('If you are flying to Newark, which is at 45% on time, check your flight status before leaving for the airport.', ['faa.active.EWR.gdp', 'otp.EWR'])),
      strict: [{ where: 'traveler_note', code: 'yesterday_as_now' }] },
    // The known wrong flags on true sentences, each as an item.
    ...[
      'The ground stop for flights into Newark is scheduled to be lifted at 8:30 PM ET.',
      'The ground stop at Newark is set to be lifted at 8:30 PM ET.',
      'The ground stop at Newark is due to be lifted at 8:30 PM ET.',
      'The ground stop at Newark is planned to be lifted at 8:30 PM ET.',
      'A ground stop holds flights into Newark, to be lifted at 8:30 PM ET.',
      'Flights into Newark are held until 8:30 PM ET, and then the ground stop is cleared.',
      'Flights into Newark stay held unless the ground stop is lifted early.',
    ].map((text) => ({ name: `known wrong flag: ${text}`, fx: STOP, json: brief(STOP_HEADLINE, [item(text, GS), STOP_ITEMS[1]]), strict: [{ where: 'items[0]', code: 'program_state' }] })),
    ...[
      "Newark's 45% on time yesterday is the lowest of the hubs.",
      "Newark trails the others on yesterday's figures, at 45% on time.",
      "Newark is at 45% on time for yesterday; today's figures are not in yet.",
    ].map((text) => ({ name: `known wrong flag: ${text}`, fx: NIGHT, json: brief(NIGHT_HEADLINE, [item(text, ['otp.EWR'])]), strict: [{ where: 'items[0]', code: 'yesterday_as_now' }] })),
    { name: 'known wrong flag: Denver is at 91% on time so far today; across the hubs 11 departures are confirmed canceled, all at Newark.', fx: STOP,
      json: brief(STOP_HEADLINE, [STOP_ITEMS[0], item('Denver is at 91% on time so far today; across the hubs 11 departures are confirmed canceled, all at Newark.', ['otp.DEN', 'cxl.confirmed', 'cxl.EWR'])]),
      strict: [{ where: 'items[1]', code: 'figure_wrong_airport' }] },
  ];
}
