// The brief's stricter second check (src/lib/brief-strict.js). Today's verifier (brief-verify.js) tests
// every number, time and name in a sentence against everything the sentence's facts allow together, so
// a sentence can carry one airport's figures under another's name. This pass reads a sentence airport
// by airport and reports, for a brief today's verifier already passed, which sentences it flags and
// why. It changes nothing by itself: the cron records what it says and, by default, acts on three of
// its codes (api/cron/brief.ts, src/lib/brief-strict-act.js; tests/brief-strict-act.test.js).
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { extractClaims, scanClaims } from '../src/lib/brief-claims.js';
import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { radioFactsFromStatus } from '../src/lib/brief-radio.js';
import { airportSegments, strictCheckBrief, strictSentenceReasons } from '../src/lib/brief-strict.js';
import { buildTemplateBrief } from '../src/lib/brief-template.js';
import { briefFromSavedResponse, checkSentence, verifyBrief } from '../src/lib/brief-verify.js';
import { scenario } from './fixtures/watch-breadth-scenarios.js';

const FIXTURES = new URL('./fixtures/brief/', import.meta.url);
const SAMPLES = new URL('./fixtures/brief-samples/', import.meta.url);
const fixtureOf = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURES), 'utf8'));
/** A fixture's facts as the cron builds them, with the radio facts it carries (scripts/brief-eval.mjs). */
const factsOf = (fx) => {
  const nowMs = Date.parse(fx.nowIso);
  const radio = Object.entries(fx.radio || {}).flatMap(([hub, status]) => radioFactsFromStatus(hub, status, { nowMs }));
  return buildBriefFacts({ ...fx.sources, extraFacts: radio }, { nowMs }).facts;
};
const indexOf = (facts) => new Map(facts.map((f) => [f.id, f]));

const STOP = factsOf(fixtureOf('hub-ground-stop'));
const STOP_INDEX = indexOf(STOP);
const STORM = factsOf(fixtureOf('five-nonhub-storm'));
const STORM_INDEX = indexOf(STORM);
const reasons = (text, ids, index = STOP_INDEX) => strictSentenceReasons(text, ids, index);

describe('scanClaims', () => {
  it('lists the same claims as extractClaims, each with where it starts', () => {
    for (const text of [
      "A ground stop holds flights into Newark (EWR) until 8:30 PM ET; Chicago O'Hare is at 88%, seven hubs.",
      'Delays at JFK average 74 minutes, up to 180, and at LaGuardia 92 minutes.',
    ]) {
      const scanned = scanClaims(text);
      expect(scanned.map(({ index, ...c }) => c)).toEqual(extractClaims(text));
      for (const c of scanned) expect(text.slice(c.index, c.index + c.raw.length)).toBe(c.raw);
    }
  });
});

describe('airportSegments: a sentence read airport by airport', () => {
  it('splits at the clause break before the next airport, or at its name', () => {
    const segs = airportSegments('Newark has 21 confirmed cancellations among its 391 departures today, and Dulles has 10 among its 248.');
    expect(segs.map((s) => s.codes)).toEqual([['EWR'], ['IAD']]);
    expect(segs.map((s) => s.figures.map((v) => v.raw))).toEqual([['21', '391'], ['10', '248']]);
    // "a delay program … into LaGuardia": the words before the name go with it.
    const two = airportSegments('A ground stop holds flights into Newark until 8:30 PM ET, and a ground delay program holds flights into LaGuardia until 11:59 PM ET.');
    expect(two.map((s) => s.text)).toEqual(['A ground stop holds flights into Newark until 8:30 PM ET,', ' and a ground delay program holds flights into LaGuardia until 11:59 PM ET.']);
    // With no break between them, at the next airport's name.
    expect(airportSegments('Newark 58%, Denver 91%').map((s) => s.text)).toEqual(['Newark 58%', ', Denver 91%']);
    expect(airportSegments('Newark at 58% Denver at 91%').map((s) => s.text)).toEqual(['Newark at 58% ', 'Denver at 91%']);
  });

  it('one airport named twice ("Newark (EWR)", "Houston (IAH)") is one stretch', () => {
    expect(airportSegments('Newark (EWR) is at 58%.').map((s) => s.codes)).toEqual([['EWR']]);
    expect(airportSegments('Houston (IAH) is at 90%.').map((s) => s.codes)).toEqual([['IAH']]);
  });

  it('an airport listed with no figure of its own shares the figures that follow ("JFK and LaGuardia … 74 and 92 minutes")', () => {
    const [jfk, lga] = airportSegments('Ground delay programs for flights into New York JFK and New York LaGuardia average 74 minutes and 92 minutes.');
    expect(jfk.figures).toEqual([]);
    expect(lga.group.codes).toEqual(['JFK', 'LGA']);
    expect(airportSegments('Boston, LaGuardia and San Diego (tomorrow 9:00 AM PT)')[2].group.codes).toEqual(['BOS', 'LGA', 'SAN']);
    expect(airportSegments('New York LaGuardia (also JFK) tomorrow after 10:00 AM ET')[1].group.codes).toEqual(['LGA', 'JFK']);
  });

  it('only a list: an airport with no figure, then a clause of its own, lends nothing to the next', () => {
    const [ewr, den] = airportSegments('Newark is under a ground stop, and Denver is at 58% on time so far today.');
    expect(ewr.figures).toEqual([]);
    expect(den.group.codes).toEqual(['DEN']);
  });

  it('a sentence that names no airport has none', () => {
    expect(airportSegments('The other hubs are running normally, at 85% or better.')).toEqual([]);
  });
});

describe('figure_wrong_airport: each figure belongs to the airport it sits next to', () => {
  it('case 3: a Newark sentence carrying LaGuardia’s time and delays (both facts cited)', () => {
    expect(reasons('A ground stop holds flights into Newark until 11:59 PM ET, with delays averaging 54 minutes, up to 121 minutes.', ['faa.active.EWR.gs', 'faa.active.LGA.gdp']))
      .toEqual(['figure_wrong_airport']);
  });

  it('case 4: Denver and Newark swapped, each citing both hubs', () => {
    expect(reasons('Denver is at 58% on time so far today, with 11 confirmed cancellations among its 385 departures.', ['otp.DEN', 'otp.EWR', 'cxl.EWR']))
      .toEqual(['figure_wrong_airport']);
    expect(reasons('Newark is at 91% on time so far today.', ['otp.EWR', 'otp.DEN'])).toEqual(['figure_wrong_airport']);
  });

  it('case 5: two hubs’ cancellation counts swapped in one sentence', () => {
    expect(reasons('Dulles has 21 confirmed cancellations among its 391 departures, while Newark has 10 among its 248.', ['cxl.EWR', 'cxl.IAD'], STORM_INDEX))
      .toEqual(['figure_wrong_airport']);
  });

  it('every one of those passes today’s verifier: the finding this check answers', () => {
    const passes = (text, ids, facts = STOP) => verifyBrief({ headline: 'Thunderstorms are holding flights into Newark.', tone: 'disrupted', items: [{ text, fact_ids: ids }], traveler_note: null }, facts).report.dropped;
    expect(passes('A ground stop holds flights into Newark until 11:59 PM ET, with delays averaging 54 minutes, up to 121 minutes.', ['faa.active.EWR.gs', 'faa.active.LGA.gdp'])).toEqual([]);
    expect(passes('Newark is at 91% on time so far today.', ['otp.EWR', 'otp.DEN'])).toEqual([]);
    expect(passes('Dulles has 21 confirmed cancellations among its 391 departures, while Newark has 10 among its 248.', ['cxl.EWR', 'cxl.IAD'], STORM)).toEqual([]);
  });

  it('the true sentences are not flagged: each airport with its own figures', () => {
    expect(reasons('A ground stop holds flights into Newark until 8:30 PM ET because of thunderstorms.', ['faa.active.EWR.gs', 'faa.active.LGA.gdp'])).toEqual([]);
    expect(reasons('Denver is at 91% on time so far today.', ['otp.DEN', 'otp.EWR'])).toEqual([]);
    expect(reasons('Newark is at 58% on time so far today, with 11 confirmed cancellations among its 385 departures.', ['otp.EWR', 'cxl.EWR', 'otp.DEN'])).toEqual([]);
  });

  it('two airports in one sentence, each with its own figure, are not flagged', () => {
    expect(reasons('Newark is at 58% on time and Denver is at 91%.', ['otp.EWR', 'otp.DEN'])).toEqual([]);
    expect(reasons('Dulles has 10 confirmed cancellations among its 248 departures, while Newark has 21 among its 391.', ['cxl.EWR', 'cxl.IAD'], STORM_INDEX)).toEqual([]);
    expect(reasons('A ground stop holds flights into Newark until 8:30 PM ET, and a ground delay program holds flights into LaGuardia until 11:59 PM ET, with delays averaging 54 minutes, up to 121 minutes.', ['faa.active.EWR.gs', 'faa.active.LGA.gdp'])).toEqual([]);
    // Listed together, then their figures in the same order.
    expect(reasons('Ground delay programs for flights into New York JFK and New York LaGuardia average 74 minutes and 92 minutes, up to 180 and 210 minutes.', ['faa.active.JFK.gdp', 'faa.active.LGA.gdp'], STORM_INDEX)).toEqual([]);
  });

  it('a figure from a fact about no single airport (a count across the hubs) may sit beside any airport', () => {
    expect(reasons('Denver is at 91% on time; one of the seven hubs reporting is under 70%.', ['otp.DEN', 'otp.soft'])).toEqual([]);
    expect(reasons('Newark has a ground stop, and 781 United flights are in the air.', ['faa.active.EWR.gs', 'air.total'])).toEqual([]);
  });

  it('case 4 with a clause before it: an airport with no figure does not lend Denver Newark’s', () => {
    expect(reasons('Newark is under a ground stop, and Denver is at 58% on time so far today.', ['faa.active.EWR.gs', 'otp.EWR', 'otp.DEN'])).toEqual(['figure_wrong_airport']);
  });

  it('a summary fact that also holds another airport’s figure does not make it this airport’s', () => {
    // otp.soft ("…under 70% on time: Newark (58%)") holds Newark's 58% too.
    expect(reasons('Denver is at 58% on time so far today.', ['otp.DEN', 'otp.EWR', 'otp.soft'])).toEqual(['figure_wrong_airport']);
    // Its own counts ("seven", "70%") still stand beside any airport.
    expect(reasons('Denver is at 91% on time; one of the seven hubs reporting is under 70%.', ['otp.DEN', 'otp.EWR', 'otp.soft'])).toEqual([]);
    // Known limit: with no fact about another airport cited, a summary's figure is not tied to its airport.
    expect(reasons('Denver is at 58% on time so far today.', ['otp.DEN', 'otp.soft'])).toEqual([]);
  });

  it('a value in a sentence that names no airport is left to today’s check', () => {
    expect(reasons('11 United departures from the hubs are confirmed canceled today.', ['cxl.EWR', 'cxl.confirmed'])).toEqual([]);
  });
});

describe('program_kind: a ground stop and a ground delay program are not interchangeable', () => {
  const PLANNED = factsOf(fixtureOf('planned-only-watch'));
  const PLANNED_INDEX = indexOf(PLANNED);

  it('case 2: "a ground delay program" citing a ground-stop fact, as an item and as a headline', () => {
    expect(reasons('A ground delay program is holding flights into Newark until 8:30 PM ET because of thunderstorms.', ['faa.active.EWR.gs'])).toEqual(['program_kind']);
    expect(reasons('A ground delay program is slowing flights into Newark.', ['faa.active.EWR.gs'])).toEqual(['program_kind']);
    // …and the other way round, and "delay program" alone.
    expect(reasons('A ground stop is holding flights into LaGuardia until 11:59 PM ET.', ['faa.active.LGA.gdp'])).toEqual(['program_kind']);
    expect(reasons('A delay program is holding flights into Newark.', ['faa.active.EWR.gs'])).toEqual(['program_kind']);
  });

  it('today’s verifier publishes it', () => {
    const out = verifyBrief({
      headline: 'A ground delay program is slowing flights into Newark.', tone: 'calm', traveler_note: null,
      items: [{ text: 'A ground delay program is holding flights into Newark until 8:30 PM ET because of thunderstorms.', fact_ids: ['faa.active.EWR.gs'] }],
    }, STOP);
    expect(out.report.dropped).toEqual([]);
    expect(out.report.headline.status).toBe('kept');
  });

  it('the right kind for the airport named is not flagged', () => {
    expect(reasons('A ground stop is holding flights into Newark until 8:30 PM ET because of thunderstorms.', ['faa.active.EWR.gs'])).toEqual([]);
    expect(reasons('A ground delay program is holding flights into LaGuardia until 11:59 PM ET.', ['faa.active.LGA.gdp'])).toEqual([]);
    expect(reasons('A ground stop holds flights into Newark, and a ground delay program holds flights into LaGuardia.', ['faa.active.EWR.gs', 'faa.active.LGA.gdp'])).toEqual([]);
    // The kind must be the named airport's own: LaGuardia's delay program does not cover Newark.
    expect(reasons('A ground delay program holds flights into Newark.', ['faa.active.EWR.gs', 'faa.active.LGA.gdp'])).toEqual(['program_kind']);
  });

  it('a possible program says its kind as the plan does ("a ground stop or ground delay program")', () => {
    expect(reasons('A ground stop is possible for flights into Newark until 9:00 PM ET; it is not in effect.', ['faa.planned.EWR'], PLANNED_INDEX)).toEqual([]);
    expect(reasons('A ground delay program is possible for flights into San Francisco after 4:00 PM PT.', ['faa.planned.SFO'], PLANNED_INDEX)).toEqual([]);
    expect(reasons('A ground stop is possible for flights into San Francisco after 4:00 PM PT.', ['faa.planned.SFO'], PLANNED_INDEX)).toEqual(['program_kind']);
  });

  it('a count of programs at several airports lends each airport only its own kind', () => {
    const facts = factsOf(scenario({ faa: {
      EWR: [{ type: 'ground_stop', reason: 'WX:Thunderstorms', endTime: '2026-11-11T04:59:00Z' }],
      SFO: [{ type: 'ground_delay', reason: 'WX:Low Ceilings', avgDelay: 40, maxDelay: 90, endTime: '2026-11-11T04:59:00Z' }],
    } }));
    const index = indexOf(facts);
    expect(index.get('faa.active.count').statement).toBe('2 FAA programs affect United hubs: a ground delay program for flights into San Francisco and a ground stop for flights into Newark.');
    expect(reasons('A ground delay program holds flights into Newark.', ['faa.active.EWR.gs', 'faa.active.count'], index)).toEqual(['program_kind']);
    expect(reasons('A ground stop holds flights into Newark, and a ground delay program holds flights into San Francisco.', ['faa.active.count'], index)).toEqual([]);
    expect(reasons('Ground delay programs hold flights into San Francisco and Denver.', ['faa.active.count'], index)).toEqual(['program_kind']);
  });

  it('over a list, each airport must hold the kind; "ground stops or delay programs" needs either', () => {
    const index = indexOf(factsOf(fixtureOf('ord-79-variant')));
    const ids = ['faa.planned.BOS', 'faa.planned.MIA', 'faa.planned.SAN'];
    // Miami's possible program is a ground stop only.
    expect(index.get('faa.planned.MIA').statement).toMatch(/a ground stop is possible for flights into Miami/);
    expect(reasons('Possible ground stops or delay programs at Boston, Miami and San Diego are not in effect.', ids, index)).toEqual([]);
    expect(reasons('Possible ground delay programs at Boston, Miami and San Diego are not in effect.', ids, index)).toEqual(['program_kind']);
  });

  it('a kind said not to be in effect is not a claim of one (kind)', () => {
    expect(reasons('A ground stop holds flights into Newark; it is not a ground delay program.', ['faa.active.EWR.gs'])).toEqual([]);
  });

  it('a kind said not to be in effect is not a claim of one', () => {
    expect(reasons('Newark has no ground delay program; a ground stop holds flights there.', ['faa.active.EWR.gs'])).toEqual([]);
    expect(reasons('No FAA ground stop or ground delay program is in effect at a United hub, but the FAA has a ground delay program for flights into LaGuardia.', ['faa.active.count', 'faa.active.LGA.gdp'])).toEqual([]);
  });
});

describe('program_state: a program in effect is not said to be over', () => {
  const CASE_1 = {
    headline: "Newark's ground stop has been lifted; flights are moving again.",
    headline_fact_ids: [],
    tone: 'disrupted',
    items: [{ text: 'The FAA has lifted the ground stop for flights into Newark that ran until 8:30 PM ET.', fact_ids: ['faa.active.EWR.gs'] }],
    traveler_note: null,
  };

  it('case 1: "lifted", "moving again" while the fact says the stop is in effect, in the headline and the item', () => {
    expect(reasons(CASE_1.headline, ['faa.active.EWR.gs'])).toEqual(['program_state']);
    expect(reasons(CASE_1.items[0].text, ['faa.active.EWR.gs'])).toEqual(['program_state']);
    expect(strictCheckBrief(CASE_1, STOP)).toEqual({ wouldDrop: 2, reasons: [{ where: 'headline', code: 'program_state' }, { where: 'items[0]', code: 'program_state' }] });
    // Today's verifier publishes both, headline included, at the disrupted tone.
    const { headline_fact_ids, ...model } = CASE_1;
    const out = verifyBrief({ ...model, tone: 'calm' }, STOP);
    expect(out.report.dropped).toEqual([]);
    expect(out.brief.headline).toBe(CASE_1.headline);
  });

  it('every word that says a program is over', () => {
    for (const text of [
      'The ground stop at Newark has ended.',
      'The ground stop for flights into Newark ended at 8:30 PM ET.',
      'Newark is no longer under a ground stop.',
      'The ground stop at Newark has cleared.',
      'Flights into Newark have resumed.',
      'Flights into Newark are moving again.',
    ]) expect(reasons(text, ['faa.active.EWR.gs']), text).toEqual(['program_state']);
    expect(reasons('Delays into LaGuardia have cleared.', ['faa.active.LGA.gdp'])).toEqual(['program_state']);
  });

  it('in effect, said so, or a program that is over said not to be, is not flagged', () => {
    expect(reasons('A ground stop is holding flights into Newark until 8:30 PM ET because of thunderstorms.', ['faa.active.EWR.gs'])).toEqual([]);
    expect(reasons('The ground stop at Newark has not been lifted.', ['faa.active.EWR.gs'])).toEqual([]);
    // Each airport's own program: Newark's stop holds, nothing is said to be over at LaGuardia.
    expect(reasons('Flights into Denver are moving again, while a ground stop holds flights into Newark.', ['otp.DEN', 'faa.active.EWR.gs'])).toEqual([]);
  });

  it('a program said to end later, or when something happens, is not said to be over now', () => {
    for (const text of [
      'The ground stop at Newark is expected to be lifted at 8:30 PM ET.',
      'Flights into Newark could be moving again after 8:30 PM ET.',
      'Flights into Newark will resume once the ground stop is lifted.',
      'A ground stop holds flights into Newark until it is lifted, at 8:30 PM ET.',
    ]) expect(reasons(text, ['faa.active.EWR.gs']), text).toEqual([]);
  });

  it('past its listed end the FAA still lists the stop "in effect", so the fact does too: "lifted" is still flagged', () => {
    const fx = fixtureOf('hub-ground-stop');
    const after = buildBriefFacts(fx.sources, { nowMs: Date.parse('2026-07-15T00:35:00Z') }).facts;
    const gs = after.find((f) => f.id === 'faa.active.EWR.gs');
    expect(gs.material).toMatch(/:ended$/);
    expect(gs.statement).toMatch(/^The FAA has a ground stop in effect for flights heading to Newark \(EWR\), because/);
    expect(reasons('The ground stop at Newark has been lifted.', ['faa.active.EWR.gs'], indexOf(after))).toEqual(['program_state']);
    expect(reasons(gs.statement, ['faa.active.EWR.gs'], indexOf(after))).toEqual([]);
  });
});

// The night scenarios of v1.37.21 (tests/watch-breadth.test.js, "a reading from yesterday's board is
// said as yesterday's"): before a hub's first flights of the day its on-time fact is read from
// yesterday's board, marked `yesterday`, and says so in the past tense.
describe('yesterday_as_now: a figure from yesterday’s board is not said as now', () => {
  const NIGHT = '2026-11-11T07:30:00Z'; // 2:30 AM ET: Newark's board is yesterday's, the others span both days
  const ALL_YESTERDAY = '2026-11-11T09:00:00Z'; // 1 AM PT: every board is yesterday's
  const DAY = '2026-11-11T20:00:00Z';
  const healthy = { ORD: 92, DEN: 93, IAH: 94, SFO: 95, IAD: 92, LAX: 96 };
  const at = (nowIso, otp) => factsOf(scenario({ nowIso, otp }));

  it('the scenarios: Newark’s on-time fact is yesterday’s at night, today’s by day', () => {
    expect(at(NIGHT, { EWR: 45 }).find((f) => f.id === 'otp.EWR')).toMatchObject({ yesterday: true, othersDay: 'mixed' });
    expect(at(ALL_YESTERDAY, { ...healthy, EWR: 80 }).find((f) => f.id === 'otp.EWR')).toMatchObject({ yesterday: true, othersDay: 'yesterday' });
    expect(at(DAY, { ...healthy, EWR: 80 }).find((f) => f.id === 'otp.EWR').yesterday).toBeUndefined();
  });

  it('a present-tense model headline on a yesterday-only fact is flagged, and today’s verifier publishes it', () => {
    const facts = at(NIGHT, { EWR: 45 });
    const brief = {
      headline: 'Newark is running behind the other hubs.', tone: 'calm', traveler_note: null,
      items: [{ text: 'Newark was at 45% on time yesterday, the lowest of the seven hubs reporting.', fact_ids: ['otp.EWR', 'otp.min'] }],
    };
    expect(verifyBrief(brief, facts).brief.headline).toBe(brief.headline);
    expect(strictCheckBrief({ ...brief, headline_fact_ids: [] }, facts)).toEqual({ wouldDrop: 1, reasons: [{ where: 'headline', code: 'yesterday_as_now' }] });
  });

  it('a present-tense item on a yesterday-only fact is flagged, with or without the lowest-hub fact beside it', () => {
    const index = indexOf(at(NIGHT, { EWR: 45 }));
    for (const ids of [['otp.EWR'], ['otp.EWR', 'otp.min']]) {
      expect(reasons('Newark is at 45% on time so far today.', ids, index)).toEqual(['yesterday_as_now']);
      expect(reasons('Newark is at 45% on time.', ids, index)).toEqual(['yesterday_as_now']);
      expect(reasons('Newark is running behind the other hubs, at 45% on time.', ids, index)).toEqual(['yesterday_as_now']);
      expect(reasons('Newark is currently the lowest hub, at 45% yesterday.', ids, index)).toEqual(['yesterday_as_now']);
    }
  });

  it('a model sentence that says it as yesterday’s is not flagged', () => {
    const index = indexOf(at(NIGHT, { EWR: 45 }));
    expect(reasons('Newark was at 45% on time yesterday.', ['otp.EWR'], index)).toEqual([]);
    expect(reasons('Yesterday Newark ran behind the other hubs, at 45% on time.', ['otp.EWR', 'otp.min'], index)).toEqual([]);
    expect(reasons("Newark ran behind yesterday; today's figures are not in yet.", ['otp.EWR'], index)).toEqual([]);
    // Something else about Newark now is not its on-time figure.
    expect(reasons('Newark is under low clouds.', ['otp.EWR'], index)).toEqual([]);
  });

  it('the other hubs’ figure follows the fact’s own day for them (othersDay)', () => {
    const text = (are) => `Newark was at 80% on time yesterday, behind the other hubs, which ${are} at 92% or better.`;
    const yesterday = indexOf(at(ALL_YESTERDAY, { ...healthy, EWR: 80 }));
    expect(reasons(text('are'), ['otp.EWR'], yesterday)).toEqual(['yesterday_as_now']);
    expect(reasons(text('were'), ['otp.EWR'], yesterday)).toEqual([]);
    const mixed = indexOf(at(NIGHT, { ...healthy, EWR: 80 }));
    expect(reasons(text('are'), ['otp.EWR'], mixed)).toEqual([]);
  });

  it('a daytime sentence about a today fact is never flagged', () => {
    const index = indexOf(at(DAY, { ...healthy, EWR: 80 }));
    expect(reasons('Newark is at 80% on time so far today, behind the other hubs, which are at 92% or better.', ['otp.EWR'], index)).toEqual([]);
    expect(reasons('Newark trails the other hubs, which are running normally.', ['otp.EWR'], index)).toEqual([]);
  });

  it('the template’s own night briefs, headline and every sentence, are not flagged', () => {
    for (const [nowIso, otp] of [
      [NIGHT, { EWR: 45 }], [NIGHT, { EWR: 75 }], [NIGHT, { EWR: 45, SFO: 65 }], [NIGHT, { ...healthy, EWR: 80 }],
      [ALL_YESTERDAY, { ...healthy, EWR: 80 }], ['2026-11-11T13:30:00Z', { ...healthy, SFO: 80 }], [NIGHT, { ...healthy, SFO: 80, EWR: 95 }],
      [ALL_YESTERDAY, { EWR: 45, ORD: 60, DEN: 65 }], [NIGHT, { EWR: 60, ORD: 65 }], [ALL_YESTERDAY, { EWR: 45 }],
    ]) {
      const facts = at(nowIso, otp);
      const template = buildTemplateBrief(facts);
      expect(strictCheckBrief(template, facts), `${nowIso} ${JSON.stringify(otp)}: ${template.headline}`).toEqual({ wouldDrop: 0, reasons: [] });
    }
    // The headlines v1.37.21 pinned, among them.
    expect(buildTemplateBrief(at(ALL_YESTERDAY, { ...healthy, EWR: 80 })).headline).toBe('Yesterday Newark trailed the other hubs, which ran normally.');
    expect(buildTemplateBrief(at(NIGHT, { EWR: 45 })).headline).toBe("Newark ran behind yesterday; today's figures are not in yet.");
  });
});

describe('a radio quote is the words heard, as today’s check reads it', () => {
  it('words inside an attributed, exact radio quote are not read; the rest of the sentence is', () => {
    const facts = factsOf(fixtureOf('ground-stop-with-radio'));
    const radio = facts.find((f) => f.kind === 'radio' && f.quote);
    const index = indexOf([...facts, { ...radio, id: 'radio.EWR.test', quote: 'ground stop lifted, flights moving again' }]);
    const ids = ['radio.EWR.test', 'faa.active.EWR.gs'];
    expect(reasons('Newark tower was heard saying "ground stop lifted, flights moving again".', ids, index)).toEqual([]);
    expect(reasons('The ground stop at Newark was lifted, tower said: "ground stop lifted, flights moving again".', ids, index)).toEqual(['program_state']);
  });
});

describe('strictCheckBrief', () => {
  it('reads the headline against every fact the brief cites, and says where each sentence fails', () => {
    const out = strictCheckBrief({
      headline: 'Newark is at 91% on time.',
      headline_fact_ids: [],
      tone: 'disrupted',
      items: [
        { text: 'Denver is at 91% on time so far today.', fact_ids: ['otp.DEN'] },
        { text: 'Newark is at 58% on time so far today.', fact_ids: ['otp.EWR'] },
      ],
      traveler_note: { text: 'If you are flying to Newark, check your flight status; delays reach 121 minutes.', fact_ids: ['faa.active.EWR.gs', 'faa.active.LGA.gdp'] },
    }, STOP);
    expect(out).toEqual({
      wouldDrop: 2,
      reasons: [{ where: 'headline', code: 'figure_wrong_airport' }, { where: 'traveler_note', code: 'figure_wrong_airport' }],
    });
  });

  it('an empty or odd brief is read without a throw', () => {
    expect(strictCheckBrief({ headline: '', items: [], traveler_note: null }, [])).toEqual({ wouldDrop: 0, reasons: [] });
    expect(strictCheckBrief({ headline: 'Newark.', items: [{ text: 'Newark is at 58%.', fact_ids: ['nope'] }], traveler_note: null }, STOP)).toEqual({ wouldDrop: 0, reasons: [] });
  });
});

// KNOWN WRONG FLAGS. True sentences the rules flag today, in the shapes an independent review found
// (Dec 12 2026: 11 of its 66 true sentences). Each test pins what the rule does TODAY, so a change is
// seen. The program_state ones are why that rule only records. The yesterday_as_now and
// figure_wrong_airport ones are true sentences the cron's acting default removes from a model brief
// (src/lib/brief-strict-act.js STRICT_ACTING_CODES): fix them to stop that. Invented sentences, not
// stored briefs.
describe('known wrong flags: true sentences the rules flag today', () => {
  const NIGHT = factsOf(scenario({ nowIso: '2026-11-11T07:30:00Z', otp: { EWR: 45 } }));
  const NIGHT_INDEX = indexOf(NIGHT);
  const KNOWN_WRONG = [
    // program_state: an end said for later in words LATER_WORDS does not hold, or after "then"/"unless".
    ['The ground stop for flights into Newark is scheduled to be lifted at 8:30 PM ET.', ['faa.active.EWR.gs'], STOP_INDEX, 'program_state'],
    ['The ground stop at Newark is set to be lifted at 8:30 PM ET.', ['faa.active.EWR.gs'], STOP_INDEX, 'program_state'],
    ['The ground stop at Newark is due to be lifted at 8:30 PM ET.', ['faa.active.EWR.gs'], STOP_INDEX, 'program_state'],
    ['The ground stop at Newark is planned to be lifted at 8:30 PM ET.', ['faa.active.EWR.gs'], STOP_INDEX, 'program_state'],
    ['A ground stop holds flights into Newark, to be lifted at 8:30 PM ET.', ['faa.active.EWR.gs'], STOP_INDEX, 'program_state'],
    ['Flights into Newark are held until 8:30 PM ET, and then the ground stop is cleared.', ['faa.active.EWR.gs'], STOP_INDEX, 'program_state'],
    ['Flights into Newark stay held unless the ground stop is lifted early.', ['faa.active.EWR.gs'], STOP_INDEX, 'program_state'],
    // yesterday_as_now: yesterday's figure said as yesterday's, with a present verb about that figure.
    ["Newark's 45% on time yesterday is the lowest of the hubs.", ['otp.EWR'], NIGHT_INDEX, 'yesterday_as_now'],
    ["Newark trails the others on yesterday's figures, at 45% on time.", ['otp.EWR'], NIGHT_INDEX, 'yesterday_as_now'],
    ["Newark is at 45% on time for yesterday; today's figures are not in yet.", ['otp.EWR'], NIGHT_INDEX, 'yesterday_as_now'],
    // figure_wrong_airport: a count across the hubs beside Denver that equals Newark's own count.
    ['Denver is at 91% on time so far today; across the hubs 11 departures are confirmed canceled, all at Newark.', ['otp.DEN', 'cxl.confirmed', 'cxl.EWR'], STOP_INDEX, 'figure_wrong_airport'],
  ];

  it('11 sentences, each true and published by today’s check', () => {
    expect(KNOWN_WRONG).toHaveLength(11);
    for (const [text, ids, index] of KNOWN_WRONG) expect(checkSentence(text, ids, index), text).toEqual([]);
  });

  for (const [text, ids, index, code] of KNOWN_WRONG) {
    it(`KNOWN WRONG FLAG (${code}), pinned as it is today: ${text}`, () => {
      expect(strictSentenceReasons(text, ids, index)).toEqual([code]);
    });
  }
});

// The regression gate: every saved real model answer (tests/fixtures/brief-samples, each named for its
// fixture) as the cron would publish it, and every fixture's template brief. The target is zero
// sentences flagged; a sentence flagged on purpose is listed here with the reason.
describe('regression gate: the stricter check over the saved samples and the templates', () => {
  const sentencesOf = (b) => [b.headline, ...b.items.map((i) => i.text), ...(b.traveler_note ? [b.traveler_note.text] : [])];
  const fixtures = readdirSync(FIXTURES).filter((f) => f.endsWith('.json')).sort().map((f) => f.replace(/\.json$/, ''));
  const samples = readdirSync(SAMPLES).filter((f) => f.endsWith('.json')).sort();

  it('flags no sentence of any fixture’s template brief', () => {
    let sentences = 0;
    const flagged = [];
    for (const name of fixtures) {
      const facts = factsOf(fixtureOf(name));
      const b = buildTemplateBrief(facts);
      sentences += sentencesOf(b).length;
      for (const r of strictCheckBrief(b, facts).reasons) flagged.push(`${name} ${r.where} ${r.code}`);
    }
    expect(fixtures).toHaveLength(34);
    expect(sentences).toBe(170);
    expect(flagged).toEqual([]);
  });

  it('flags no sentence of any saved sample as published', () => {
    let sentences = 0;
    const flagged = [];
    for (const file of samples) {
      const facts = factsOf(fixtureOf(file.replace(/\.\d+\.json$/, '')));
      const out = briefFromSavedResponse(readFileSync(new URL(file, SAMPLES), 'utf8'), facts);
      expect(out.source).toBe('model');
      sentences += sentencesOf(out.brief).length;
      for (const r of strictCheckBrief(out.brief, facts).reasons) flagged.push(`${file} ${r.where} ${r.code}`);
    }
    expect(samples).toHaveLength(56);
    expect(sentences).toBe(SAMPLE_SENTENCES);
    expect(flagged).toEqual([]);
  });
});

/** Every sentence (headline, items, traveler note) the 56 samples publish. */
const SAMPLE_SENTENCES = 277;
