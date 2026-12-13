// The ops brief's deterministic verifier (src/lib/brief-verify.js) and the claim extractor behind it
// (src/lib/brief-claims.js). Contract: nothing the model writes reaches a visitor unless every number,
// percentage, clock time, airport and cause in it appears in the values of the facts that sentence
// cites; a failing item is dropped with its reasons; a headline that smuggles an ungrounded claim is
// replaced by the template headline; tone comes from the facts, not the model.
import { describe, expect, it } from 'vitest';

import { allowanceFromValues, claimFailure, extractClaims } from '../src/lib/brief-claims.js';
import { readFileSync, readdirSync } from 'node:fs';
import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { briefFromSavedResponse, checkSentence, citedFactIds, finalizeSentence, fixDayWordOrder, nonHubLeadReason, tomorrowLeadReason, trimOnTimeDefinition, validateBriefShape, verifyBrief, withoutHubStatus } from '../src/lib/brief-verify.js';
import { templateHeadline } from '../src/lib/brief-template.js';
import { scenario } from './fixtures/watch-breadth-scenarios.js';

const fact = (id, values, extra = {}) => ({
  id, kind: 'otp', statement: `${id} statement`, values, at: null, link: { tab: 'live' }, severity: 5, toneFloor: 'calm', material: id, ...extra,
});

const FACTS = [
  fact('otp.LAX', ['85%', '79', 'LAX', 'Los Angeles'], { hub: 'LAX' }),
  fact('otp.IAH', ['100%', '95', 'IAH', 'Houston', 'Houston Intercontinental'], { hub: 'IAH' }),
  fact('otp.ORD', ['91%', 'ORD', "Chicago O'Hare", "O'Hare", 'Chicago'], { hub: 'ORD' }),
  fact('otp.IAD', ['94%', 'IAD', 'Washington Dulles', 'Dulles', 'Washington'], { hub: 'IAD' }),
  fact('faa.planned.EWR', ['EWR', 'Newark', '9:00 PM ET'], { kind: 'faa_planned', hub: 'EWR', toneFloor: 'watch', severity: 22 }),
  fact('faa.planned.BOS', ['BOS', 'Boston', '7:30 PM ET'], { kind: 'faa_planned' }),
  fact('faa.active.EWR.gs', ['EWR', 'Newark', '8:30 PM ET', 'thunderstorms', 'weather'], { kind: 'faa', hub: 'EWR', toneFloor: 'disrupted', severity: 100 }),
  fact('air.total', ['630'], { kind: 'airborne' }),
  fact('air.starlink', ['280', '630'], { kind: 'airborne' }),
  fact('otp.floor', ['7', 'seven', '85%', 'LAX', 'Los Angeles']),
];

const brief = (items, extra = {}) => ({ headline: 'Calm across the network.', tone: 'calm', items, traveler_note: null, ...extra });
const item = (text, fact_ids) => ({ text, fact_ids });

describe('extractClaims', () => {
  it('reads clock times with and without zones, percentages, numbers and number words', () => {
    const claims = extractClaims('Until 9:00 PM ET, 85% of 1,204 flights; seven hubs; 9 p.m.; noon.');
    expect(claims).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'time', minutes: 21 * 60, zone: 'ET' }),
      expect.objectContaining({ type: 'time', minutes: 21 * 60, zone: null }),
      expect.objectContaining({ type: 'time', minutes: 12 * 60 }),
      expect.objectContaining({ type: 'percent', value: '85' }),
      expect.objectContaining({ type: 'number', value: '1204' }),
      expect.objectContaining({ type: 'number', value: '7' }),
    ]));
    // "9:00" is one time, never also the numbers 9 and 0.
    expect(claims.filter((c) => c.type === 'number').map((c) => c.value).sort()).toEqual(['1204', '7']);
  });

  it('normalises the narrow no-break space Intl puts before PM', () => {
    expect(extractClaims('until 9:00 PM ET')).toEqual([expect.objectContaining({ type: 'time', minutes: 1260, zone: 'ET' })]);
  });

  it('maps airport names, including shared ones, to codes and consumes the longest name first', () => {
    const claims = extractClaims("Chicago O'Hare and Dulles, then Chicago, then New York JFK.");
    const airports = claims.filter((c) => c.type === 'airport');
    expect(airports.map((c) => c.codes)).toEqual([['ORD'], ['IAD'], ['ORD', 'MDW'], ['JFK']]);
  });

  it('treats all-caps three-letter tokens as airports except known acronyms', () => {
    const airports = extractClaims('The FAA says ATC at SEA and BFI.').filter((c) => c.type === 'airport');
    expect(airports.map((c) => c.codes[0])).toEqual(['SEA', 'BFI']);
  });

  it('reads flight numbers, runways and causes', () => {
    const claims = extractClaims('United 2809 landed on runway 22L in thunderstorms and low clouds after de-icing.');
    expect(claims).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'flight', value: 'UA2809' }),
      expect.objectContaining({ type: 'runway', value: '22L' }),
      expect.objectContaining({ type: 'cause', value: 'thunderstorms' }),
      expect.objectContaining({ type: 'cause', value: 'low_clouds' }),
      expect.objectContaining({ type: 'cause', value: 'deicing' }),
    ]));
    expect(claims.some((c) => c.type === 'cause' && c.value === 'ice')).toBe(false);
  });

  it('flags vague quantities that cannot be grounded', () => {
    expect(extractClaims('Hundreds of flights are late.')).toEqual([expect.objectContaining({ type: 'vague' })]);
  });
});

describe('claimFailure', () => {
  const allowed = allowanceFromValues(['85%', '630', '9:00 PM ET', 'EWR', 'Newark']);
  it('lets a bare number repeat a percentage but never builds a percentage from a count', () => {
    expect(claimFailure({ type: 'number', raw: '85', value: '85' }, allowed)).toBeNull();
    expect(claimFailure({ type: 'percent', raw: '630%', value: '630' }, allowed)).toBe('number_not_in_facts:630%');
  });
  it('accepts a time without a zone, rejects one in the wrong zone', () => {
    expect(claimFailure({ type: 'time', raw: '9 PM', minutes: 1260, zone: null }, allowed)).toBeNull();
    expect(claimFailure({ type: 'time', raw: '9:00 PM CT', minutes: 1260, zone: 'CT' }, allowed)).toBe('time_wrong_zone:9:00 PM CT');
  });
});

describe('verifyBrief: items', () => {
  it('accepts a grounded brief and keeps every item', () => {
    const out = verifyBrief(brief([
      item('Every hub is at 85% on time or better; Los Angeles is the low mark and Houston is at 100%.', ['otp.floor', 'otp.IAH']),
      item('The FAA says a ground stop is possible at Newark until 9:00 PM ET and at Boston until 7:30 PM ET. Neither is in effect.', ['faa.planned.EWR', 'faa.planned.BOS']),
      item('630 United flights are in the air, 280 of them with Starlink.', ['air.starlink']),
    ], { tone: 'watch', headline: 'Ground stops at Newark and Boston.' }), FACTS.filter((f) => f.id !== 'faa.active.EWR.gs'));
    expect(out.ok).toBe(true);
    expect(out.report.itemsKept).toBe(3);
    expect(out.report.dropped).toEqual([]);
    // The headline rests on the items' facts but need not repeat their "possible": item-only rules.
    expect(out.report.headline.status).toBe('kept');
    expect(out.brief.headline).toBe('Ground stops at Newark and Boston.');
  });

  it('drops an item whose number is not in the facts it cites (wrong number)', () => {
    const out = verifyBrief(brief([
      item('Los Angeles is the low mark at 84%.', ['otp.LAX']),
      item('630 United flights are in the air.', ['air.total']),
    ]), FACTS);
    expect(out.report.itemsKept).toBe(1);
    expect(out.report.dropped).toEqual([expect.objectContaining({ index: 0, reasons: ['number_not_in_facts:84%'] })]);
  });

  it('drops an item that names an airport none of its facts carries (uncited airport)', () => {
    const out = verifyBrief(brief([item('Los Angeles is at 85% and Denver is fine.', ['otp.LAX']), item('630 United flights are in the air.', ['air.total'])]), FACTS);
    expect(out.report.dropped[0].reasons).toEqual(['uncited_airport:Denver']);
  });

  it('drops an item that cites the right number from the WRONG fact', () => {
    // 85% exists in the fact set, but not in the fact this item cites.
    const out = verifyBrief(brief([item('Houston is at 85%.', ['otp.IAH']), item('630 United flights are in the air.', ['air.total'])]), FACTS);
    expect(out.report.dropped[0].reasons).toEqual(['number_not_in_facts:85%']);
  });

  it('drops an item with a clock time that is not in the facts', () => {
    const out = verifyBrief(brief([item('A ground stop is possible at Newark until 10:00 PM ET.', ['faa.planned.EWR']), item('630 United flights are in the air.', ['air.total'])]), FACTS);
    expect(out.report.dropped[0].reasons).toEqual(['time_not_in_facts:10:00 PM ET']);
  });

  it('accepts city-name synonyms for a cited airport (Chicago for ORD, Dulles and Washington for IAD)', () => {
    const out = verifyBrief(brief([
      item("Chicago is at 91%; O'Hare is steady.", ['otp.ORD']),
      item('Dulles is at 94%, the best in Washington.', ['otp.IAD']),
    ]), FACTS);
    expect(out.report.itemsKept).toBe(2);
  });

  it('a shared city name in a fact\u2019s values does not vouch for that city\u2019s other airports', () => {
    const index = new Map([
      ['faa.planned.EWR', fact('faa.planned.EWR', ['EWR', 'Newark', 'New York', '9:00 PM ET'], { kind: 'faa_planned' })],
      ['otp.ORD', FACTS.find((f) => f.id === 'otp.ORD')],
    ]);
    expect(checkSentence('A ground stop is possible at New York\u2019s Newark until 9:00 PM ET.', ['faa.planned.EWR'], index)).toEqual([]);
    expect(checkSentence('A ground stop is possible at LGA until 9:00 PM ET.', ['faa.planned.EWR'], index)).toEqual(['uncited_airport:LGA']);
    expect(checkSentence('A ground stop is possible at LaGuardia until 9:00 PM ET.', ['faa.planned.EWR'], index)).toEqual(['uncited_airport:LaGuardia']);
    expect(checkSentence('Midway is at 91%.', ['otp.ORD'], index)).toEqual(['uncited_airport:Midway']);
    expect(checkSentence('Chicago is at 91%.', ['otp.ORD'], index)).toEqual([]);
  });

  it('rejects a synonym that cannot mean any cited airport', () => {
    const out = verifyBrief(brief([item('New York is calm at 91%.', ['otp.ORD']), item('630 United flights are in the air.', ['air.total'])]), FACTS);
    expect(out.report.dropped[0].reasons).toEqual(['uncited_airport:New York']);
  });

  it('rejects unknown fact ids, empty citations, causes not in the facts and first-person voice', () => {
    expect(checkSentence('630 flights are airborne.', ['air.nope'], new Map(FACTS.map((f) => [f.id, f])))).toContain('unknown_fact_id:air.nope');
    expect(checkSentence('630 flights are airborne.', [], new Map())).toContain('no_fact_ids');
    expect(checkSentence('Thunderstorms hit Los Angeles, now at 85%.', ['otp.LAX'], new Map(FACTS.map((f) => [f.id, f])))).toEqual(['cause_not_in_facts:Thunderstorms']);
    expect(checkSentence('Our 630 flights are airborne.', ['air.total'], new Map(FACTS.map((f) => [f.id, f])))).toEqual(['first_person']);
  });

  it('drops an item that states a PLANNED program as if it were happening (prompt rule 2)', () => {
    const index = new Map(FACTS.map((f) => [f.id, f]));
    expect(checkSentence('Newark has a ground stop until 9:00 PM ET.', ['faa.planned.EWR'], index)).toEqual(['planned_not_hedged']);
    expect(checkSentence('A ground stop is possible at Newark until 9:00 PM ET.', ['faa.planned.EWR'], index)).toEqual([]);
    expect(checkSentence('The FAA may stop flights into Newark until 9:00 PM ET; nothing is in effect yet.', ['faa.planned.EWR'], index)).toEqual([]);
  });

  it('lets "weather" stand for any weather cause a cited fact carries', () => {
    expect(checkSentence('Weather has stopped arrivals at Newark until 8:30 PM ET.', ['faa.active.EWR.gs'], new Map(FACTS.map((f) => [f.id, f])))).toEqual([]);
  });

  it('caps items at four and drops the rest', () => {
    const items = Array.from({ length: 5 }, () => item('630 United flights are in the air.', ['air.total']));
    const out = verifyBrief(brief(items), FACTS);
    expect(out.report.itemsKept).toBe(4);
    expect(out.report.dropped).toEqual([expect.objectContaining({ index: 4, reasons: ['over_item_limit'] })]);
  });

  it('is not ok when no item survives, so the caller publishes the template', () => {
    const out = verifyBrief(brief([item('Los Angeles is at 12%.', ['otp.LAX'])]), FACTS);
    expect(out.ok).toBe(false);
    expect(out.brief).toBeNull();
    expect(out.report.itemsKept).toBe(0);
  });
});

describe('verifyBrief: headline, tone, traveler note', () => {
  const items = [item('630 United flights are in the air, 280 of them with Starlink.', ['air.starlink'])];

  it('replaces a headline that smuggles a number not in the surviving items’ facts', () => {
    const out = verifyBrief(brief(items, { headline: '630 flights up, 85% on time.' }), FACTS.filter((f) => f.toneFloor === 'calm'));
    expect(out.ok).toBe(true);
    expect(out.report.headline.status).toBe('replaced');
    expect(out.report.headline.reasons).toEqual(['number_not_in_facts:85%']);
    expect(out.brief.headline).toBe('United is running smoothly right now.');
  });

  it('checks the headline against SURVIVING items only: a dropped item cannot ground it', () => {
    const out = verifyBrief(brief([
      item('Los Angeles is at 84%.', ['otp.LAX']), // dropped
      ...items,
    ], { headline: 'Los Angeles lags.' }), FACTS.filter((f) => f.toneFloor === 'calm'));
    expect(out.report.itemsKept).toBe(1);
    expect(out.report.headline).toEqual(expect.objectContaining({ status: 'replaced', reasons: ['uncited_airport:Los Angeles'] }));
  });

  it('keeps a grounded headline and warns past twelve words', () => {
    const out = verifyBrief(brief(items, { headline: 'United is calm right now, with lots of Starlink flights in the air tonight.' }), FACTS.filter((f) => f.toneFloor === 'calm'));
    expect(out.report.headline.status).toBe('kept');
    expect(out.report.warnings).toContain('headline:over_12_words');
  });

  it('replaces a headline that calls a non-calm operation calm, smooth, quiet or "running normally"', () => {
    const watchFacts = FACTS.filter((f) => f.id !== 'faa.active.EWR.gs'); // computed tone: watch
    for (const headline of ['United operations look calm.', 'Flights are running smoothly.', 'A smooth day so far.', 'A quiet afternoon at the hubs.', 'Hubs are running normally.', 'Calmly through the evening.']) {
      const out = verifyBrief(brief(items, { headline }), watchFacts);
      expect(out.brief.tone, headline).toBe('watch');
      expect(out.report.headline, headline).toEqual({ status: 'replaced', reasons: ['headline:calm_when_not_calm'], original: headline });
      // The hand-built list keeps a watch floor on a possible program (built facts no longer carry
      // one, Nov 22 2026); with no impaired hub the template's watch line names no airport.
      expect(out.brief.headline).toBe("Delays are up across United's network right now.");
    }
    // Calm words in a calm brief, and words that merely contain them, are fine.
    expect(verifyBrief(brief(items, { headline: 'United operations look calm.' }), FACTS.filter((f) => f.toneFloor === 'calm')).report.headline.status).toBe('kept');
    expect(verifyBrief(brief(items, { headline: 'Smoother than yesterday at the hubs.' }), watchFacts).report.headline.status).toBe('kept');
  });

  it('replaces a headline past fourteen words with the template headline', () => {
    // 16 words, the length of a real Nov 11 headline that shipped with only a warning.
    const long = 'United is calm right now, with lots of Starlink flights in the air across the country.';
    const out = verifyBrief(brief(items, { headline: long }), FACTS.filter((f) => f.toneFloor === 'calm'));
    expect(out.report.headline).toEqual({ status: 'replaced', reasons: ['headline_too_long'], original: long });
    expect(out.brief.headline).toBe('United is running smoothly right now.');
    const fourteen = 'United is calm right now, with lots of Starlink flights in the air today.';
    expect(verifyBrief(brief(items, { headline: fourteen }), FACTS.filter((f) => f.toneFloor === 'calm')).report.headline.status).toBe('kept');
  });

  it('computes the tone from the facts and overrides the model', () => {
    const out = verifyBrief(brief(items, { tone: 'calm' }), FACTS);
    expect(out.report.tone).toEqual({ model: 'calm', computed: 'disrupted', final: 'disrupted', overridden: true });
    expect(out.brief.tone).toBe('disrupted');
  });

  it('drops a traveler note unless the final tone is disrupted', () => {
    const note = item('A ground stop is possible at Newark, so check your flight before leaving.', ['faa.planned.EWR']);
    const calm = verifyBrief(brief(items, { traveler_note: note }), FACTS.filter((f) => f.id !== 'faa.active.EWR.gs'));
    expect(calm.report.travelerNote).toEqual({ status: 'dropped', reasons: ['tone_is_watch'] });
    expect(calm.brief.traveler_note).toBeNull();
    const disrupted = verifyBrief(brief(items, { traveler_note: item('Flying through Newark? Check your flight before 8:30 PM ET.', ['faa.active.EWR.gs']) }), FACTS);
    expect(disrupted.report.travelerNote.status).toBe('kept');
    expect(disrupted.brief.traveler_note.fact_ids).toEqual(['faa.active.EWR.gs']);
  });

  it('keeps a traveler note on a "watch" brief while a ground delay program is in effect at a hub', () => {
    const gdp = fact('faa.active.SFO.gdp', ['SFO', 'San Francisco', '12:59 PM PT', 'low clouds', 'weather', '62 minutes', '132 minutes'], { kind: 'faa', hub: 'SFO', toneFloor: 'watch', severity: 85 });
    const facts = [...FACTS.filter((f) => f.toneFloor !== 'disrupted'), gdp];
    const note = item('Flying into San Francisco? Check your flight before you leave.', ['faa.active.SFO.gdp']);
    const out = verifyBrief(brief([item('A ground delay program is holding flights into San Francisco until 12:59 PM PT.', ['faa.active.SFO.gdp'])], { tone: 'watch', traveler_note: note }), facts);
    expect(out.brief.tone).toBe('watch');
    expect(out.report.travelerNote.status).toBe('kept');
    // The same program away from the hubs (no `hub`) allows one too since Nov 2026: United flies there.
    const away = [...FACTS.filter((f) => f.toneFloor !== 'disrupted'), { ...gdp, id: 'faa.active.BOS.gdp', hub: undefined, values: ['BOS', 'Boston'], toneFloor: 'calm' }];
    const out2 = verifyBrief(brief([item('630 United flights are in the air.', ['air.total'])], { traveler_note: item('Flying into Boston? Check your flight.', ['faa.active.BOS.gdp']) }), away);
    expect(out2.report.travelerNote).toEqual({ status: 'kept', reasons: [] });
    // A possible program is not one in effect: no note.
    const out3 = verifyBrief(brief([item('630 United flights are in the air.', ['air.total'])], { traveler_note: item('Flying into Boston? Check your flight.', ['faa.planned.BOS']) }), FACTS.filter((f) => f.toneFloor === 'calm'));
    expect(out3.report.travelerNote).toEqual({ status: 'dropped', reasons: ['planned_not_hedged', 'tone_is_calm'] });
  });

  it('records style warnings (jargon, exclamation) without dropping', () => {
    const out = verifyBrief(brief([item('No GDP anywhere! 630 United flights are in the air.', ['air.total'])]), FACTS);
    expect(out.report.itemsKept).toBe(1);
    expect(out.report.warnings).toEqual(expect.arrayContaining(['items[0]:jargon:GDP', 'items[0]:exclamation']));
  });
});

describe('validateBriefShape', () => {
  it('accepts the schema and rejects everything else', () => {
    expect(validateBriefShape(brief([item('x', ['a'])])).ok).toBe(true);
    expect(validateBriefShape(null)).toEqual({ ok: false, errors: ['not_an_object'] });
    expect(validateBriefShape({ ...brief([item('x', ['a'])]), extra: 1 }).errors).toContain('unexpected_key:extra');
    expect(validateBriefShape(brief([])).errors).toContain('items_empty');
    expect(validateBriefShape(brief([item('x', ['a'])], { tone: 'fine' })).errors).toContain('tone_invalid');
    expect(validateBriefShape(brief([{ text: 'x', fact_ids: 'a' }])).errors).toContain('items[0]_fact_ids_invalid');
    const { traveler_note, ...noNote } = brief([item('x', ['a'])]);
    expect(validateBriefShape(noNote).errors).toContain('traveler_note_missing');
  });

  it('an invalid shape is not ok and says why', () => {
    const out = verifyBrief({ headline: 'x' }, FACTS);
    expect(out.ok).toBe(false);
    expect(out.report.shapeErrors).toEqual(expect.arrayContaining(['tone_invalid', 'items_not_an_array']));
  });
});

describe('briefFromSavedResponse (the eval harness --check)', () => {
  const good = brief([item('630 United flights are in the air, 280 of them with Starlink.', ['air.starlink'])]);
  const calmFacts = FACTS.filter((f) => f.toneFloor === 'calm');

  it('reads a bare brief and a Messages API body the same way, and publishes the verified brief', () => {
    const bare = briefFromSavedResponse(JSON.stringify(good), calmFacts);
    const message = briefFromSavedResponse(JSON.stringify({
      content: [{ type: 'thinking', thinking: '…' }, { type: 'text', text: JSON.stringify(good) }], stop_reason: 'end_turn',
    }), calmFacts);
    for (const out of [bare, message]) {
      expect(out).toEqual(expect.objectContaining({ source: 'model', templateReason: null }));
      expect(out.report.itemsKept).toBe(1);
      expect(out.brief.items[0].fact_ids).toEqual(['air.starlink']);
    }
  });

  it('falls back to the template with the cron’s reasons', () => {
    expect(briefFromSavedResponse('not json {', calmFacts)).toEqual(expect.objectContaining({ source: 'template', templateReason: 'invalid_json', report: null }));
    expect(briefFromSavedResponse(JSON.stringify({ content: [], stop_reason: 'max_tokens' }), calmFacts).templateReason).toBe('model_truncated');
    expect(briefFromSavedResponse(JSON.stringify({ headline: 'x' }), calmFacts).templateReason).toBe('invalid_shape');
    const none = briefFromSavedResponse(JSON.stringify(brief([item('Los Angeles is at 12%.', ['otp.LAX'])])), calmFacts);
    expect(none.templateReason).toBe('no_items_survived');
    expect(none.brief.headline).toBe('United is running smoothly right now.');
  });
});

describe('citedFactIds', () => {
  it('collects items, headline and traveler-note citations once each', () => {
    expect(citedFactIds({ items: [item('a', ['x', 'y']), item('b', ['y'])], headline_fact_ids: ['z'], traveler_note: item('c', ['x']) })).toEqual(['x', 'y', 'z']);
  });
});

// Nov 12 2026: the rules the 5:00 PM and 5:20 PM PT specimens of Nov 11 asked for.
describe('verifyBrief: Nov 12 2026 rules', () => {
  const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
  const factsOf = (name) => { const fx = fixture(name); return buildBriefFacts(fx.sources, { nowMs: Date.parse(fx.nowIso) }).facts; };

  describe('a headline never leads with a program at an airport that is not a hub', () => {
    const calm = factsOf('nonhub-gdp-calm');
    const watch = factsOf('nonhub-gdp-specimen');
    const sea = item('A ground delay program is holding flights into Seattle until 9:59 PM PT.', ['faa.active.SEA.gdp']);
    it('replaces the real headlines of Nov 11 that did, in either tone', () => {
      // Rows 21-25 of ops_briefs (Boston for Seattle in row 21: the same shape).
      for (const [headline, facts] of [
        ['Ground delays are holding flights into Seattle; hubs look normal.', calm],
        ['A ground delay program is holding flights into Seattle.', calm],
        ['Ground delay program for flights into Seattle.', calm],
        ['Seattle has a ground delay program; no United hub is under one.', calm],
        ['Ground delays are holding flights into Seattle; hubs look normal.', watch],
        ['Seattle has a ground delay program; no United hub is under one.', watch],
      ]) {
        const out = verifyBrief(brief([sea], { headline }), facts);
        expect(out.report.headline, headline).toEqual({ status: 'replaced', reasons: ['headline:leads_with_non_hub_program'], original: headline });
      }
      expect(verifyBrief(brief([sea], { headline: 'A ground delay program is holding flights into Seattle.' }), calm).brief.headline)
        .toBe("United's hubs are running normally; a delay program is slowing Seattle arrivals.");
    });
    it('keeps the hubs-first shape, a calm headline that leaves the program to the items, and a hub story', () => {
      for (const headline of [
        "United's hubs are running normally; a delay program is slowing Seattle arrivals.",
        "United's hubs are running normally; a delay program is slowing flights into Seattle.",
        'United is running smoothly; Seattle arrivals are slowed by a delay program.',
        'United is running smoothly right now.',
      ]) expect(verifyBrief(brief([sea], { headline }), calm).report.headline.status, headline).toBe('kept');
      // The 5:20 PM shape the owner liked: the hub story leads, Seattle rides in an item.
      const ord = factsOf('ord-79-variant');
      expect(nonHubLeadReason("Chicago O'Hare is running behind other hubs; no ground stops are active.", 'watch', ord)).toBeNull();
      // No program away from the hubs: the rule does not apply.
      expect(nonHubLeadReason('Delays are light everywhere.', 'calm', factsOf('calm-afternoon'))).toBeNull();
    });
  });

  // ord-79-variant on a watch day. Since Nov 22 2026 the index at 20.3 alone is calm, so O'Hare is at
  // 66% today (impaired) beside the index at 31: one impaired hub and the index at 30 or more.
  const ordWatch = () => {
    const fx = fixture('ord-79-variant');
    const hubMetrics = { ...fx.sources.irops.hubMetrics, ORD: { ...fx.sources.irops.hubMetrics.ORD, onTime: Math.round(fx.sources.irops.hubMetrics.ORD.operated * 0.66) } };
    return buildBriefFacts({ ...fx.sources, irops: { ...fx.sources.irops, score: 31, hubMetrics } }, { nowMs: Date.parse(fx.nowIso) }).facts;
  };

  it('a watch headline may say the OTHER hubs are running normally once it has named the problem (the 5:20 PM shape)', () => {
    const ord = ordWatch();
    const lead = item("Chicago O'Hare is the lowest hub, at 66% on time so far today (460 departed).", ['otp.ORD']);
    for (const headline of ["Chicago O'Hare is running behind; the other hubs are running normally.", 'Chicago O\'Hare lags; the remaining United hubs look normal.']) {
      expect(verifyBrief(brief([lead], { tone: 'watch', headline }), ord).report.headline.status, headline).toBe('kept');
    }
    // Not when a hub with a problem goes unnamed: on the storm day O'Hare (48%, a delay program) and
    // Houston (departure delays) are not "running normally".
    const storm = factsOf('storm-day');
    const gs = item('The FAA has a ground stop in effect for flights heading to Newark (EWR) until 5:15 PM ET.', ['faa.active.EWR.gs']);
    expect(verifyBrief(brief([gs], { tone: 'disrupted', headline: 'A ground stop is holding flights into Newark; the other hubs are running normally.' }), storm).report.headline.reasons)
      .toEqual(['headline:calm_when_not_calm']);
    // Calling the whole operation calm on a watch day is still replaced, and so is a lead that does.
    for (const headline of ["United's hubs are running normally; Chicago O'Hare is lowest.", 'Other hubs are running normally; Chicago O\'Hare lags.']) {
      expect(verifyBrief(brief([lead], { tone: 'watch', headline }), ord).report.headline.reasons, headline).toEqual(['headline:calm_when_not_calm']);
    }
  });

  describe('a single hub’s on-time percentage on a day every hub is healthy', () => {
    const facts = factsOf('nonhub-gdp-specimen');
    it('the specimen’s item 4 (otp.floor + otp.EWR) is replaced by the summary, and counted', () => {
      const out = verifyBrief(brief([
        item('A ground delay program is holding flights into Seattle (SEA) until 9:59 PM PT, with delays averaging 32 minutes and up to 82 minutes.', ['faa.active.SEA.gdp']),
        item('All 7 hubs with an on-time reading are at 84% or better, and Newark is at 96%.', ['otp.floor', 'otp.EWR']),
      ], { tone: 'watch', headline: 'FAA action is possible at Newark tomorrow; none is in effect.' }), facts);
      expect(out.report.healthyHubOnTime).toBe(1);
      expect(out.report.summaryInserted).toBe(true);
      expect(out.report.dropped[0].reasons).toEqual(['unknown_fact_id:otp.EWR', 'uncited_airport:Newark', 'number_not_in_facts:96%', 'hub_on_time_on_healthy_day']);
      expect(out.brief.items.map((i) => i.text)).toEqual([
        'A ground delay program is holding flights into Seattle (SEA) until 9:59 PM PT, with delays averaging 32 minutes and up to 82 minutes.',
        'All seven United hubs reporting so far today are at 84% on time or better.',
      ]);
    });
    it('a grounded sentence that pins the summary’s floor on one hub is dropped too; the summary itself is kept', () => {
      const out = verifyBrief(brief([
        item('All seven United hubs reporting so far today are at 84% on time or better.', ['otp.floor']),
        item('Newark is at 84% or better, and a ground stop or delay program is possible there tomorrow after 10:00 AM ET.', ['otp.floor', 'faa.planned.EWR']),
      ], { tone: 'watch', headline: 'FAA action is possible at Newark tomorrow; none is in effect.' }), facts);
      expect(out.report.dropped).toEqual([expect.objectContaining({ index: 1, reasons: ['hub_on_time_on_healthy_day'] })]);
      expect(out.report.summaryInserted).toBe(false); // the summary is already there
      expect(out.brief.items).toHaveLength(1);
    });
    it('a hub named in another sentence than the percentage is not a hub’s figure (Haiku sample, Nov 12)', () => {
      const text = 'The seven United hubs reporting so far today are at 84% on time or better, and no ground stop or ground delay program is in effect at any hub. The FAA\'s plan says one is possible for flights into Newark tomorrow after 10:00 AM ET and for San Francisco tomorrow after 7:00 AM PT; neither is in effect.';
      const out = verifyBrief(brief([item(text, ['otp.floor', 'faa.active.count', 'faa.planned.EWR', 'faa.planned.SFO'])], { tone: 'watch', headline: 'FAA action is possible at Newark tomorrow; none is in effect.' }), facts);
      expect(out.report.dropped).toEqual([]);
      expect(out.report.healthyHubOnTime).toBe(0);
    });
    it('the on-time summary may carry the definition: any on-time fact grounds "within 30 minutes of schedule"', () => {
      const index = new Map(facts.map((f) => [f.id, f]));
      expect(checkSentence('All seven United hubs reporting so far today are at 84% on time or better, where on time means within 30 minutes of schedule.', ['otp.floor'], index)).toEqual([]);
      // Not for a fact that is not about on-time.
      expect(checkSentence('Seattle delays reach 30 minutes.', ['faa.active.SEA.gdp'], index)).toEqual(['number_not_in_facts:30']);
    });
    it('not on a day a hub is below 80%: naming the lowest hub is the news then', () => {
      const ord = factsOf('ord-79-variant');
      const out = verifyBrief(brief([item("Chicago O'Hare is the soft spot, with 79% of departures leaving within 30 minutes of schedule so far today (460 departed).", ['otp.ORD'])], { tone: 'watch' }), ord);
      expect(out.report.dropped).toEqual([]);
      expect(out.report.healthyHubOnTime).toBe(0);
    });
  });

  describe('a time whose fact carries its day keeps it', () => {
    const facts = factsOf('nonhub-gdp-specimen');
    it('drops "after 10:00 AM ET" for a program tomorrow, keeps "tomorrow after 10:00 AM ET"', () => {
      const bare = 'The FAA says a ground stop or delay program is possible for flights into Newark after 10:00 AM ET; none is in effect.';
      const index = new Map(facts.map((f) => [f.id, f]));
      expect(checkSentence(bare, ['faa.planned.EWR'], index)).toEqual(['time_without_day:tomorrow 10:00 AM ET']);
      expect(checkSentence(bare.replace('after 10:00', 'tomorrow after 10:00'), ['faa.planned.EWR'], index)).toEqual([]);
      // The 5:20 PM specimen's item 4, verbatim.
      const item4 = "The FAA's operations plan says a ground stop or ground delay program is possible for Newark (EWR) after 10:00 AM ET and San Francisco (SFO) after 7:00 AM PT. Neither is in effect.";
      expect(checkSentence(item4, ['faa.planned.EWR', 'faa.planned.SFO'], index)).toEqual(['time_without_day:tomorrow 10:00 AM ET', 'time_without_day:tomorrow 7:00 AM PT']);
      // A time later today needs no day word.
      const evening = new Map(factsOf('plan-times-evening').map((f) => [f.id, f]));
      expect(checkSentence('A ground delay program is possible for flights into San Francisco until 9:00 PM PT; it is not in effect.', ['faa.planned.SFO'], evening)).toEqual([]);
    });
  });

  describe('words a person would put differently', () => {
    it('a note naming three or more airports becomes "one of those airports", citations kept (five-nonhub-storm samples)', () => {
      const facts = factsOf('five-nonhub-storm');
      const ids = ['faa.active.BOS.gs', 'faa.active.JFK.gdp', 'faa.active.LGA.gdp', 'faa.active.other'];
      const out = verifyBrief(brief([item('A ground stop is holding flights into Boston until 9:30 PM ET.', ['faa.active.BOS.gs'])], {
        tone: 'watch', headline: 'Thunderstorms are slowing Newark; Boston has a ground stop.',
        traveler_note: item('If you are flying into Boston, New York JFK or LaGuardia, Philadelphia or Washington Reagan, check your flight status before leaving for the airport.', ids),
      }), facts);
      expect(out.brief.traveler_note).toEqual({ text: 'If you are flying to one of those airports, check your flight status before leaving for the airport.', fact_ids: ids });
      expect(out.report.trimmed).toEqual([expect.objectContaining({ item: 'traveler_note', reason: 'note_three_or_more_airports' })]);
      // Two stay named.
      const two = verifyBrief(brief([item('A ground stop is holding flights into Boston until 9:30 PM ET.', ['faa.active.BOS.gs'])], {
        tone: 'watch', headline: 'Thunderstorms are slowing Newark; Boston has a ground stop.',
        traveler_note: item('If you are flying into Boston or LaGuardia, check your flight status before leaving for the airport.', ['faa.active.BOS.gs', 'faa.active.LGA.gdp']),
      }), facts);
      expect(two.brief.traveler_note.text).toBe('If you are flying into Boston or LaGuardia, check your flight status before leaving for the airport.');
    });
    it('"after tomorrow 1:00 PM ET" (a Haiku sample) becomes "tomorrow after 1:00 PM ET"', () => {
      expect(fixDayWordOrder('possible for flights into Boston after tomorrow 1:00 PM ET, and Miami after tomorrow 1:00 PM ET.'))
        .toBe('possible for flights into Boston tomorrow after 1:00 PM ET, and Miami tomorrow after 1:00 PM ET.');
      expect(fixDayWordOrder('in effect until tomorrow 2:00 PM ET.')).toBe('in effect until 2:00 PM ET tomorrow.');
      expect(fixDayWordOrder('possible tomorrow after 10:00 AM ET.')).toBe('possible tomorrow after 10:00 AM ET.');
      const facts = factsOf('nonhub-gs-calm');
      const text = 'The FAA\'s operations plan lists possible programs, none in effect: Boston after tomorrow 1:00 PM ET and San Diego after tomorrow 9:00 AM PT.';
      const out = verifyBrief(brief([item(text, ['faa.planned.BOS', 'faa.planned.SAN'])], { headline: 'United is running smoothly right now.' }), facts);
      expect(out.report.dropped).toEqual([]);
      expect(out.brief.items[0].text).toBe('The FAA\'s operations plan lists possible programs, none in effect: Boston tomorrow after 1:00 PM ET and San Diego tomorrow after 9:00 AM PT.');
    });
  });

  describe('the on-time definition is stated once', () => {
    it('trims the repeat after the first item that states it (the 5:20 PM specimen, items 1 and 2)', () => {
      const facts = factsOf('ord-79-variant');
      const first = "Chicago O'Hare is the soft spot, with 79% of departures leaving within 30 minutes of schedule so far today (460 departed).";
      const second = 'The other United hubs are running normally, at 89% or better on departures within 30 minutes of schedule.';
      const out = verifyBrief(brief([
        item(first, ['otp.ORD']),
        item(second, ['otp.LAX']),
      ], { tone: 'watch', headline: "Chicago O'Hare is running behind the other hubs." }), facts);
      expect(out.report.dropped).toEqual([]);
      expect(out.brief.items.map((i) => i.text)).toEqual([first, 'The other United hubs are running normally, at 89% or better on time.']);
      expect(out.report.trimmed).toEqual([{ item: 1, from: second, to: 'The other United hubs are running normally, at 89% or better on time.', reason: 'on_time_definition_repeated' }]);
    });
    it('trims only the definition, in its usual shapes, and leaves a sentence without one alone', () => {
      expect(trimOnTimeDefinition('Denver has 91% of departures leaving within 30 minutes of schedule.')).toBe('Denver has 91% of departures on time.');
      expect(trimOnTimeDefinition('Denver is at 91% on time, within 30 minutes of schedule.')).toBe('Denver is at 91% on time.');
      expect(trimOnTimeDefinition('Delays average 30 minutes at Seattle.')).toBeNull();
    });
  });
});

describe('verifyBrief: Nov 12 2026, round 2', () => {
  const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
  const factsOf = (name) => { const fx = fixture(name); return buildBriefFacts(fx.sources, { nowMs: Date.parse(fx.nowIso) }).facts; };
  const specimen = factsOf('nonhub-gdp-specimen'); // calm since round 2
  const sea = item('A ground delay program is holding flights into Seattle until 9:59 PM PT.', ['faa.active.SEA.gdp']);

  it('a calm night\'s headline may not lead with something only possible tomorrow', () => {
    for (const headline of [
      'FAA action is possible at Newark tomorrow; none is in effect.',
      'Newark and San Francisco could see ground delays tomorrow.',
      'Possible ground stops at Newark and San Francisco after 10:00 AM ET.',
    ]) {
      const out = verifyBrief(brief([sea], { headline }), specimen);
      expect(out.report.headline.reasons, headline).toContain('headline:leads_with_tomorrow');
      expect(out.brief.headline).toBe("United's hubs are running normally; a delay program is slowing Seattle arrivals.");
    }
    for (const headline of [
      "United's hubs are running normally; a delay program is slowing Seattle arrivals.",
      'Hubs run normally; delay programs may hit Newark and San Francisco tomorrow.',
      'A delay program is slowing Seattle arrivals; Newark may see one tomorrow.',
    ]) expect(tomorrowLeadReason(headline, 'calm', specimen), headline).toBeNull();
    // Not a calm night: the rule does not apply (the watch rules do).
    expect(tomorrowLeadReason('FAA action is possible at Newark tomorrow; none is in effect.', 'watch', specimen)).toBeNull();
  });

  it('the calm-headline guard catches "run normally" and "hubs are steady / fine / normal" on a watch day', () => {
    // ord-79-variant on a watch day: O'Hare at 66% today beside the index at 31 (since Nov 22 2026
    // the index at 20.3 alone is calm).
    const fx = fixture('ord-79-variant');
    const hubMetrics = { ...fx.sources.irops.hubMetrics, ORD: { ...fx.sources.irops.hubMetrics.ORD, onTime: Math.round(fx.sources.irops.hubMetrics.ORD.operated * 0.66) } };
    const ord = buildBriefFacts({ ...fx.sources, irops: { ...fx.sources.irops, score: 31, hubMetrics } }, { nowMs: Date.parse(fx.nowIso) }).facts;
    const lead = item("Chicago O'Hare is the lowest hub, at 66% on time so far today (460 departed).", ['otp.ORD']);
    for (const headline of ['Hubs run normally; Seattle has a delay program.', 'Hubs are steady; possible ground delay programs at Newark and San Francisco.', "United's hubs are normal tonight.", 'The hubs look fine this evening.', 'Hubs are running normally.']) {
      expect(verifyBrief(brief([lead], { tone: 'watch', headline }), ord).report.headline.reasons, headline).toContain('headline:calm_when_not_calm');
    }
    for (const headline of ["Chicago O'Hare is running behind; the other hubs are running normally.", "Chicago O'Hare trails; the other hubs are steady.", "Chicago O'Hare lags the other hubs, which run normally."]) {
      expect(verifyBrief(brief([lead], { tone: 'watch', headline }), ord).report.headline.status, headline).toBe('kept');
    }
  });

  describe('whether an airport is a United hub (prompt rule 9)', () => {
    it('cuts the clause when the rest stands, keeps ours, drops what cannot be cut', () => {
      expect(withoutHubStatus('A ground delay program holds flights into Boston until 7:59 PM ET; Boston is not counted among the United hubs.'))
        .toBe('A ground delay program holds flights into Boston until 7:59 PM ET.');
      expect(withoutHubStatus('The FAA has a ground delay program for flights into Boston until 7:59 PM ET. Boston is not a United hub.'))
        .toBe('The FAA has a ground delay program for flights into Boston until 7:59 PM ET.');
      expect(withoutHubStatus('Two more programs are in effect, into Philadelphia and Washington Reagan; none is at a United hub.'))
        .toBe('Two more programs are in effect, into Philadelphia and Washington Reagan.');
      expect(withoutHubStatus('Boston, which is not a United hub, has a ground stop until 9:30 PM ET.')).toBe('Boston has a ground stop until 9:30 PM ET.');
      expect(withoutHubStatus('Boston is not a United hub but has a ground stop until 9:30 PM ET.')).toBeNull();
      const ours = 'No FAA ground stop or ground delay program is in effect at any United hub.';
      expect(withoutHubStatus(ours)).toBe(ours);
      expect(withoutHubStatus('No FAA program is in effect at a United hub.')).toBe('No FAA program is in effect at a United hub.');
    });
    it('in a brief: the cut is recorded, an uncuttable item is dropped', () => {
      const facts = factsOf('five-nonhub-storm');
      const text = 'The FAA has ground stop and ground delay programs in effect for flights into Boston, New York JFK and LaGuardia; none is at a United hub.';
      const out = verifyBrief(brief([item(text, ['faa.active.BOS.gs', 'faa.active.JFK.gdp', 'faa.active.LGA.gdp'])], { tone: 'watch', headline: 'Storms are slowing Newark.' }), facts);
      expect(out.brief.items[0].text).toBe('The FAA has ground stop and ground delay programs in effect for flights into Boston, New York JFK and LaGuardia.');
      expect(out.report.trimmed).toEqual([expect.objectContaining({ reason: 'says_whether_hub' })]);
      const bad = verifyBrief(brief([item('Boston is not a United hub but has a ground stop until 9:30 PM ET.', ['faa.active.BOS.gs']), item('Storms are slowing Newark.', ['wx.EWR'])], { tone: 'watch', headline: 'Storms are slowing Newark.' }), facts);
      expect(bad.report.dropped).toEqual([expect.objectContaining({ index: 0, reasons: ['says_whether_hub'] })]);
    });
  });

  it('a note sending travelers out of an airport under a stop or delay program is replaced by the template\'s', () => {
    for (const text of ['If you fly out of Seattle, check your flight status first.', 'If you are flying to or from Seattle, check your flight status.', 'Travelers flying from Seattle should check their flight status.']) {
      const out = verifyBrief(brief([sea], { headline: "United's hubs are running normally; a delay program is slowing Seattle arrivals.", traveler_note: item(text, ['faa.active.SEA.gdp']) }), specimen);
      expect(out.brief.traveler_note, text).toEqual({ text: "If you are flying to Seattle, check your flight's status before you leave for the airport.", fact_ids: ['faa.active.SEA.gdp'] });
      expect(out.report.trimmed, text).toEqual([expect.objectContaining({ item: 'traveler_note', reason: 'note_direction' })]);
    }
    const into = verifyBrief(brief([sea], { headline: "United's hubs are running normally; a delay program is slowing Seattle arrivals.", traveler_note: item('If you are flying into Seattle, check your flight status before leaving for the airport.', ['faa.active.SEA.gdp']) }), specimen);
    expect(into.report.trimmed).toEqual([]);
  });

  it('a healthy day allows the trailing hub\'s own figure, and still no other hub\'s', () => {
    const facts = factsOf('ord-80-specimen');
    const ok = verifyBrief(brief([item("Chicago O'Hare is at 80% on time so far today (460 departed), behind the other hubs, which are at 89% or better.", ['otp.ORD'])], { tone: 'watch', headline: "Chicago O'Hare is running behind; the other hubs are running normally." }), facts);
    expect(ok.report.dropped).toEqual([]);
    expect(ok.report.headline.status).toBe('kept');
    const no = verifyBrief(brief([item("Chicago O'Hare is at 80% on time so far today (460 departed), behind the other hubs, which are at 89% or better.", ['otp.ORD']), item('Newark is at 95% on time.', ['otp.floor', 'otp.EWR'])], { tone: 'watch', headline: "Chicago O'Hare is running behind." }), facts);
    expect(no.report.dropped[0].reasons).toContain('hub_on_time_on_healthy_day');
  });
});

// Every rewrite goes through finalizeSentence: the transformation runs first, then the FINAL text
// alone is validated, so no rewrite can publish text the checks would refuse (security review,
// Nov 12 2026).
describe('verifyBrief: one validation path for every rewrite', () => {
  const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
  const factsOf = (name) => { const fx = fixture(name); return buildBriefFacts(fx.sources, { nowMs: Date.parse(fx.nowIso) }).facts; };
  const facts = factsOf('five-nonhub-storm');
  const index = new Map(facts.map((f) => [f.id, f]));
  const cut = [{ reason: 'says_whether_hub', apply: withoutHubStatus }];
  const ok = item('Thunderstorms are slowing Newark, with wind gusting to 32 knots.', ['wx.EWR']);
  const run = (text, ids = ['faa.active.BOS.gs']) => verifyBrief(brief([item(text, ids), ok], { tone: 'watch', headline: 'Storms are slowing Newark.' }), facts);

  it('a rewrite whose output carries markup is dropped, and so is one that cut the markup out', () => {
    const kept = run('A ground stop holds flights into Boston until <b>9:30 PM ET</b>; Boston is not a United hub.');
    expect(kept.report.dropped).toEqual([expect.objectContaining({ index: 0, reasons: expect.arrayContaining(['markup_or_url']) })]);
    expect(kept.report.rewritesRejected).toBe(1);
    const cutOut = finalizeSentence('A ground stop holds flights into Boston until 9:30 PM ET; <i>Boston is not a United hub</i>.', ['faa.active.BOS.gs'], index, { rewrites: cut });
    expect(cutOut.text).toBe('A ground stop holds flights into Boston until 9:30 PM ET.');
    expect(cutOut.reasons).toEqual(['markup_or_url']);
  });

  it('a cut that leaves a number the cited facts do not carry is dropped', () => {
    const out = run('A ground stop holds flights into Boston until 9:30 PM ET for about 45 minutes; Boston is not a United hub.');
    expect(out.report.dropped).toEqual([expect.objectContaining({ index: 0, reasons: ['number_not_in_facts:45'] })]);
    expect(out.report.rewritesRejected).toBe(1);
    expect(out.brief.items.map((i) => i.text)).toEqual([ok.text]);
  });

  it('a cut that leaves too few words or a dangling conjunction is dropped', () => {
    const short = run('Boston held. Boston is not a United hub.');
    expect(short.report.dropped[0].reasons).toEqual(['too_short']);
    const dangling = run('A ground stop holds flights into Boston until 9:30 PM ET and; none is at a United hub.');
    expect(dangling.report.dropped[0].reasons).toEqual(['dangling']);
    for (const text of ['A ground stop holds flights into Boston; .', 'A ground stop holds flights into Boston,', '; A ground stop holds flights into Boston.']) {
      expect(finalizeSentence(text, ['faa.active.BOS.gs'], index).reasons, text).toContain('dangling');
    }
    // A sentence a person would write is not "dangling".
    expect(finalizeSentence('A ground stop holds flights into Boston, and, at LaGuardia, a delay program.', ['faa.active.BOS.gs', 'faa.active.LGA.gdp'], index).reasons).toEqual([]);
  });

  it('the summary, a replacement headline and a replacement note take the same path', () => {
    // The on-time summary standing in for a dropped item is itself checked.
    const specimen = factsOf('nonhub-gdp-specimen');
    const out = verifyBrief(brief([item('All 7 hubs with an on-time reading are at 84% or better, and Newark is at 96%.', ['otp.floor', 'otp.EWR'])], { headline: 'United is running smoothly right now.' }), specimen);
    expect(out.report.summaryInserted).toBe(true);
    expect(finalizeSentence(out.brief.items[0].text, ['otp.floor'], new Map(specimen.map((f) => [f.id, f]))).reasons).toEqual([]);
    // A replacement note is checked like the model's own.
    const sea = verifyBrief(brief([item('A ground delay program is holding flights into Seattle until 9:59 PM PT.', ['faa.active.SEA.gdp'])], {
      headline: "United's hubs are running normally; a delay program is slowing Seattle arrivals.",
      traveler_note: item('If you fly out of Seattle, check your flight.', ['faa.active.SEA.gdp']),
    }), specimen);
    expect(sea.report.travelerNote.status).toBe('kept');
    expect(sea.report.trimmed).toEqual([expect.objectContaining({ item: 'traveler_note', reason: 'note_direction' })]);
  });

  // Every Haiku sample of round 2 (tests/fixtures/brief-samples, copied from the eval evidence):
  // what was published passes the verifier again, unchanged, on its own.
  const SAMPLES = new URL('./fixtures/brief-samples/', import.meta.url);
  for (const file of readdirSync(SAMPLES).filter((f) => f.endsWith('.json')).sort()) {
    it(`${file}: the published brief re-verifies unchanged`, () => {
      const facts2 = factsOf(file.replace(/\.\d+\.json$/, ''));
      const first = briefFromSavedResponse(readFileSync(new URL(file, SAMPLES), 'utf8'), facts2);
      expect(first.source).toBe('model');
      const b = first.brief;
      const again = verifyBrief({ headline: b.headline, tone: b.tone, items: b.items, traveler_note: b.traveler_note }, facts2);
      expect(again.report.dropped).toEqual([]);
      expect(again.report.headline.status).toBe('kept');
      expect(again.report.trimmed).toEqual([]);
      expect(again.brief.items).toEqual(b.items);
      expect(again.brief.headline).toBe(b.headline);
      expect(again.brief.traveler_note?.text ?? null).toBe(b.traveler_note?.text ?? null);
    });
  }
});

// Nov 13 2026, the nationwide ground stop: the 1:30 PM PT brief was model-written with the fact
// "47% fewer than usual" in front of it, led with the O'Hare ground stop and never mentioned it.
describe('verifyBrief: far fewer flights in the air than usual leads the brief', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/brief/nationwide-stop-2026-11-13.json', import.meta.url), 'utf8'));
  const factsWith = (airborne) => buildBriefFacts({ ...fx.sources, air: { airborne, starlink: null }, airNormal: { median: 651, days: 7 } }, { nowMs: Date.parse(fx.nowIso) }).facts;
  const facts = factsWith(174);
  const statement = (id) => facts.find((f) => f.id === id).statement;
  const sfo = item(statement('faa.active.SFO.gdp'), ['faa.active.SFO.gdp']);
  const ewr = item(statement('faa.planned.EWR'), ['faa.planned.EWR']);
  const lax = item(statement('otp.LAX'), ['otp.LAX']);
  const wx = item(statement('wx.EWR'), ['wx.EWR']);
  const shortfall = item('Only 174 United flights are in the air, 73% fewer than usual for this time of day.', ['air.normal']);
  const SHORTFALL_STATEMENT = 'The 174 United flights in the air are 73% fewer than usual for this time of day: over the past 7 days, the median at this hour was 651.';

  it('a brief that ignores the shortfall gets the fact as its first item and the template headline', () => {
    const out = verifyBrief(brief([sfo, ewr, lax], { tone: 'watch', headline: 'A ground delay program is holding flights into San Francisco.' }), facts);
    expect(out.ok).toBe(true);
    expect(out.brief.tone).toBe('disrupted');
    expect(out.brief.items[0]).toEqual({ text: SHORTFALL_STATEMENT, fact_ids: ['air.normal'] });
    expect(out.brief.items.slice(1).map((i) => i.fact_ids[0])).toEqual(['faa.active.SFO.gdp', 'faa.planned.EWR', 'otp.LAX']);
    expect(out.report.shortfallLed).toBe(true);
    expect(out.report.headline).toMatchObject({ status: 'replaced', reasons: ['headline:misses_network_shortfall'] });
    expect(out.brief.headline).toBe('Far fewer United flights are in the air than usual right now.');
    expect(out.brief.headline_fact_ids).toEqual(['air.normal']);
  });

  it('the traveler note speaks to every traveler, whatever the model wrote or left out', () => {
    const NOTE = "Whichever airport you are flying to, check your flight's status before you leave for the airport.";
    const named = { text: 'If you are flying to San Francisco, check your flight status before leaving for the airport.', fact_ids: ['faa.active.SFO.gdp'] };
    const head = { tone: 'disrupted', headline: 'Far fewer United flights are in the air than usual.' };
    const withNote = verifyBrief(brief([shortfall, sfo], { ...head, traveler_note: named }), facts);
    expect(withNote.brief.traveler_note).toEqual({ text: NOTE, fact_ids: ['air.normal'] });
    expect(withNote.report.trimmed).toEqual([expect.objectContaining({ item: 'traveler_note', reason: 'note_for_every_traveler', from: named.text, to: NOTE })]);
    const without = verifyBrief(brief([shortfall, sfo], head), facts);
    expect(without.brief.traveler_note).toEqual({ text: NOTE, fact_ids: ['air.normal'] });
    expect(without.report.trimmed).toEqual([]);
    // At the watch level the model's own note stands.
    const watch = verifyBrief(brief([sfo], { tone: 'watch', headline: 'A ground delay program is holding flights into San Francisco.', traveler_note: named }), factsWith(420));
    expect(watch.brief.traveler_note.text).toBe(named.text);
  });

  it('three Haiku samples on these facts: each leads with the count, gives no cause, and gets the note for every traveler', () => {
    for (const n of [1, 2, 3]) {
      const out = briefFromSavedResponse(readFileSync(new URL(`./fixtures/brief-samples/nationwide-stop-2026-11-13.${n}.json`, import.meta.url), 'utf8'), facts);
      expect(out.source).toBe('model');
      expect(out.brief.tone).toBe('disrupted');
      expect(out.brief.headline).toBe('Far fewer United flights are in the air than usual right now.');
      expect(out.brief.items[0].fact_ids).toEqual(['air.normal']);
      expect(out.brief.items).toHaveLength(4);
      expect(out.brief.traveler_note.fact_ids).toEqual(['air.normal']);
      const text = [out.brief.headline, ...out.brief.items.map((i) => i.text), out.brief.traveler_note.text].join(' ');
      expect(text).not.toMatch(/nationwide|national|outage|all airports/i);
    }
  });

  it('at the item limit the last item makes room, and the report says so', () => {
    const out = verifyBrief(brief([sfo, ewr, lax, wx], { tone: 'watch', headline: 'A ground delay program is holding flights into San Francisco.' }), facts);
    expect(out.brief.items.map((i) => i.fact_ids[0])).toEqual(['air.normal', 'faa.active.SFO.gdp', 'faa.planned.EWR', 'otp.LAX']);
    expect(out.report.dropped).toEqual([expect.objectContaining({ fact_ids: ['wx.EWR'], reasons: ['displaced_by_network_shortfall'] })]);
    expect(out.report.itemsKept).toBe(4);
  });

  it('an item that cites the shortfall further down moves to the front, in the model’s own words', () => {
    const out = verifyBrief(brief([sfo, shortfall, ewr], { tone: 'disrupted', headline: 'Far fewer United flights are flying than usual.' }), facts);
    expect(out.brief.items.map((i) => i.fact_ids[0])).toEqual(['air.normal', 'faa.active.SFO.gdp', 'faa.planned.EWR']);
    expect(out.brief.items[0].text).toBe(shortfall.text);
    expect(out.report.shortfallLed).toBe(true);
    expect(out.report.headline.status).toBe('kept');
    expect(out.report.dropped).toEqual([]);
  });

  it('a brief that already leads with it is left alone', () => {
    const out = verifyBrief(brief([shortfall, sfo], { tone: 'disrupted', headline: 'Far fewer United flights are in the air than usual.' }), facts);
    expect(out.brief.items.map((i) => i.fact_ids[0])).toEqual(['air.normal', 'faa.active.SFO.gdp']);
    expect(out.report.shortfallLed).toBeUndefined();
    expect(out.report.headline.status).toBe('kept');
  });

  it('a number the fact does not carry is still refused', () => {
    const wrong = item('Only 174 United flights are in the air, 80% fewer than usual.', ['air.normal']);
    const out = verifyBrief(brief([wrong, sfo], { tone: 'disrupted', headline: 'Far fewer United flights are in the air than usual.' }), facts);
    expect(out.report.dropped[0].index).toBe(0);
    expect(out.brief.items[0]).toEqual({ text: SHORTFALL_STATEMENT, fact_ids: ['air.normal'] });
  });

  it('a watch-level shortfall (35% fewer) changes nothing here: the model’s order and headline stand', () => {
    const watchFacts = factsWith(420);
    const out = verifyBrief(brief([sfo, ewr], { tone: 'watch', headline: 'A ground delay program is holding flights into San Francisco.' }), watchFacts);
    expect(out.brief.tone).toBe('watch');
    expect(out.brief.items.map((i) => i.fact_ids[0])).toEqual(['faa.active.SFO.gdp', 'faa.planned.EWR']);
    expect(out.report.headline.status).toBe('kept');
    expect(out.report.shortfallLed).toBeUndefined();
  });
});

// Nov 18 2026: fewer flights in the air, in line with a lighter schedule today (src/lib/brief-schedule.js).
describe('verifyBrief: a lighter schedule', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/brief/light-schedule-calm.json', import.meta.url), 'utf8'));
  const facts = buildBriefFacts(fx.sources, { nowMs: Date.parse(fx.nowIso) }).facts;
  const floor = facts.find((f) => f.id === 'otp.floor');
  const normal = facts.find((f) => f.id === 'air.normal');

  it('is not the headline: one saying fewer flights are flying is replaced', () => {
    for (const headline of ['Fewer United flights than usual are in the air right now.', 'Far fewer flights are flying today.']) {
      const out = verifyBrief(brief([item(floor.statement, ['otp.floor']), item(normal.statement, ['air.normal'])], { headline }), facts);
      expect(out.report.headline, headline).toEqual({ status: 'replaced', reasons: ['headline:fewer_in_line_with_schedule'], original: headline });
      expect(out.brief.headline).toBe('United is running smoothly right now.');
      expect(out.brief.tone).toBe('calm');
      expect(out.report.dropped).toEqual([]);
    }
  });

  it('the headline rule follows the fact\'s own words: a calm fact that does not say "in line" is not under it', () => {
    // 34% fewer flying on a schedule 12% lighter: calm, but the schedule does not account for it.
    const neutral = buildBriefFacts({ ...fx.sources, air: { airborne: 423, starlink: null }, airSchedule: { today: 620, prior: Array(7).fill(705) } }, { nowMs: Date.parse(fx.nowIso) }).facts;
    const f = neutral.find((x) => x.id === 'air.normal');
    expect(f).toMatchObject({ toneFloor: 'calm', lighterSchedule: true });
    expect(f.inLineWithSchedule).toBeUndefined();
    const headline = 'Fewer United flights than usual are in the air right now.';
    const out = verifyBrief(brief([item(f.statement, ['air.normal'])], { headline }), neutral);
    expect(out.report.headline.reasons ?? []).not.toContain('headline:fewer_in_line_with_schedule');
  });

  it('at watch with a lighter schedule, "Far fewer" overstates it: the headline is replaced', () => {
    // 55% fewer than usual on a day 30% lighter: 36% short of the expected count, a watch.
    const stop = JSON.parse(readFileSync(new URL('./fixtures/brief/nationwide-stop-2026-11-13.json', import.meta.url), 'utf8'));
    const watchFacts = buildBriefFacts({ ...stop.sources, air: { airborne: 290, starlink: null }, airSchedule: { today: 490, prior: Array(7).fill(700) } }, { nowMs: Date.parse(stop.nowIso) }).facts;
    const f = watchFacts.find((x) => x.id === 'air.normal');
    expect(f).toMatchObject({ toneFloor: 'watch', lighterSchedule: true });
    const headline = 'Far fewer United flights are in the air than usual right now.';
    const out = verifyBrief(brief([item(f.statement, ['air.normal'])], { tone: 'watch', headline }), watchFacts);
    expect(out.report.headline).toMatchObject({ status: 'replaced', reasons: ['headline:far_fewer_with_lighter_schedule'] });
    expect(out.brief.headline).not.toMatch(/far fewer/i);
    // "Fewer" without "far" stands.
    const plain = verifyBrief(brief([item(f.statement, ['air.normal'])], { tone: 'watch', headline: 'Fewer United flights than usual are in the air right now.' }), watchFacts);
    expect(plain.report.headline.status).toBe('kept');
  });

  it('the schedule as the reason needs the fact that measured it', () => {
    const own = item('Fewer flights are flying than usual, in line with a lighter schedule today.', ['air.normal']);
    const borrowed = item('The 405 flights in the air reflect a lighter schedule today.', ['air.total']);
    const out = verifyBrief(brief([own, borrowed]), facts);
    expect(out.report.dropped).toEqual([expect.objectContaining({ index: 1, reasons: ['cause_not_in_facts:lighter schedule'] })]);
    expect(out.brief.items).toEqual([own]);
    // On a day the fact says nothing about the schedule, the claim is refused there too.
    const plain = buildBriefFacts(JSON.parse(readFileSync(new URL('./fixtures/brief/calm-afternoon.json', import.meta.url), 'utf8')).sources, { nowMs: Date.parse(fx.nowIso) }).facts;
    const claim = item('630 United flights are in the air; fewer flights were scheduled today.', ['air.normal']);
    expect(verifyBrief(brief([claim]), plain).report.dropped).toEqual([expect.objectContaining({ reasons: ['cause_not_in_facts:fewer flights were scheduled'] })]);
  });
});

// Nov 26 2026, Thanksgiving (tests/fixtures/thanksgiving-2026-rows.js): from 5 PM PT the schedule was
// too thin to use, the holiday fallback held the tone at calm, and the model still headlined "Far
// fewer United flights are in the air than usual right now." five times.
describe('verifyBrief: Thanksgiving', () => {
  // Row 886 (7:40 PM PT): 160 in the air against 491 usual, 120 scheduled against 706.
  const row886 = buildBriefFacts({ air: { airborne: 160, starlink: 18 }, airNormal: { median: 491, days: 7 }, airSchedule: { today: 120, prior: Array(7).fill(706) } }, { nowMs: Date.parse('2026-11-27T03:40:04Z') }).facts;
  const normal886 = row886.find((f) => f.id === 'air.normal');

  it('a sentence that names the holiday, or the light schedule the fact states, is grounded by the fact', () => {
    // Without 'lighter schedule' in the values the last two would be dropped (cause_not_in_facts).
    expect(normal886).toMatchObject({ lightScheduleDay: true, toneFloor: 'calm' });
    for (const text of [
      'Only 160 United flights are in the air, 67% fewer than usual, on a light Thanksgiving Day schedule.',
      'Fewer flights are scheduled than usual for Thanksgiving, so 160 United flights are in the air.',
      "The 160 United flights in the air reflect Thanksgiving's lighter schedule.",
    ]) {
      const out = verifyBrief(brief([item(text, ['air.normal'])]), row886);
      expect(out.report.dropped, text).toEqual([]);
    }
    // The fact's own statement passes as an item (the template and the shortfall lead print it verbatim).
    expect(verifyBrief(brief([item(normal886.statement, ['air.normal'])]), row886).report.dropped).toEqual([]);
  });
});

describe('verifyBrief: "Far fewer" only beside a disrupted shortfall; no "fewer flights" headline on the holiday', () => {
  const fixtureOf = (name) => JSON.parse(readFileSync(new URL(`./fixtures/brief/${name}.json`, import.meta.url), 'utf8'));
  const factsOf = (fx) => buildBriefFacts(fx.sources, { nowMs: Date.parse(fx.nowIso) }).facts;
  const statementItem = (facts, id) => item(facts.find((f) => f.id === id).statement, [id]);
  const FAR = 'Far fewer United flights are in the air than usual right now.';
  const FEWER = 'Fewer United flights than usual are in the air right now.';
  /**
   * The final brief, and that it re-verifies as published (every existing check passes on it). The
   * re-verify reads the headline against the items alone, so the items cite what it names.
   */
  const publish = (candidate, facts) => {
    const out = verifyBrief(candidate, facts);
    const b = out.brief;
    const again = verifyBrief({ headline: b.headline, tone: b.tone, items: b.items, traveler_note: b.traveler_note }, facts);
    expect(again.report.headline.status, b.headline).toBe('kept');
    expect(out.report.headline.fallback, b.headline).toBeUndefined();
    return out;
  };

  const capped = fixtureOf('thanksgiving-2026-evening-capped');
  const cappedFacts = factsOf(capped);
  // As the stored row 886's model items: the count, the weather at both hubs, the on-time summary.
  const cappedItems = [statementItem(cappedFacts, 'air.normal'), item('Very low clouds and rain are slowing Washington Dulles, and low visibility and rain are slowing Newark.', ['wx.IAD', 'wx.EWR']), statementItem(cappedFacts, 'otp.floor')];

  it('(a) row 886: calm, the holiday fact, "Far fewer…" is replaced by a calm headline about the hubs', () => {
    const out = publish(brief(cappedItems, { tone: 'disrupted', headline: FAR }), cappedFacts);
    expect(out.report.headline).toEqual({ status: 'replaced', reasons: ['headline:fewer_on_light_schedule_day'], original: FAR });
    expect(out.brief.tone).toBe('calm');
    expect(out.brief.headline).toBe('Weather is slowing Washington Dulles and Newark; the other hubs are normal.');
    expect(out.report.dropped).toEqual([]);
  });

  it('(a) the same with nothing at the hubs, where the in-the-air fact is the most severe: the calm line', () => {
    const { sources } = scenario({ nowIso: capped.nowIso });
    const facts = factsOf({ nowIso: capped.nowIso, sources: { ...sources, air: { airborne: 160, starlink: 18 }, airNormal: { median: 491, days: 7 }, airSchedule: capped.sources.airSchedule } });
    expect([...facts].sort((x, y) => y.severity - x.severity)[0]).toMatchObject({ id: 'air.normal', severity: 20, lightScheduleDay: true });
    // The template headline for these facts is not itself a "fewer flights" line.
    expect(templateHeadline(facts, 'calm').headline).toBe('United is running smoothly right now.');
    const out = publish(brief([statementItem(facts, 'otp.floor'), statementItem(facts, 'air.normal')], { headline: FAR }), facts);
    expect(out.report.headline.status).toBe('replaced');
    expect(out.brief.headline).toBe('United is running smoothly right now.');
    expect(out.brief.tone).toBe('calm');
  });

  it('(b) row 886 with "Fewer United flights than usual…": replaced too', () => {
    const out = publish(brief(cappedItems, { headline: FEWER }), cappedFacts);
    expect(out.report.headline).toEqual({ status: 'replaced', reasons: ['headline:fewer_on_light_schedule_day'], original: FEWER });
    expect(out.brief.headline).not.toMatch(/fewer/i);
    // A headline about the holiday that is not about fewer flights stands.
    const kept = verifyBrief(brief(cappedItems, { headline: 'Weather is slowing Washington Dulles on a light Thanksgiving evening.' }), cappedFacts);
    expect(kept.report.headline.status).toBe('kept');
  });

  it('(c) row 887: watch from one impaired hub and the index, "Far fewer…" is replaced by the watch headline', () => {
    const facts = factsOf(fixtureOf('thanksgiving-2026-evening-one-hub-watch'));
    const items = [statementItem(facts, 'otp.IAD'), statementItem(facts, 'net.index'), statementItem(facts, 'air.normal')];
    const out = publish(brief(items, { tone: 'disrupted', headline: FAR }), facts);
    expect(out.report.headline.reasons).toEqual(['headline:fewer_on_light_schedule_day']);
    expect(out.brief.tone).toBe('watch');
    expect(out.brief.headline).toBe('Washington Dulles is running behind; delays are up across the network.');
  });

  it('(d) row 871 after the taper: calm on a readable lighter schedule, 59% fewer, "Far fewer…" is replaced', () => {
    const facts = factsOf(fixtureOf('thanksgiving-2026-afternoon-lighter'));
    expect(facts.find((f) => f.id === 'air.normal')).toMatchObject({ toneFloor: 'calm', lighterSchedule: true });
    const out = publish(brief([statementItem(facts, 'otp.floor'), statementItem(facts, 'air.normal')], { tone: 'watch', headline: FAR }), facts);
    expect(out.report.headline).toEqual({ status: 'replaced', reasons: ['headline:far_fewer_without_shortfall'], original: FAR });
    expect(out.brief.headline).toBe('United is running smoothly right now.');
    expect(out.brief.tone).toBe('calm');
  });

  it('a watch-level shortfall with no schedule read: "Far fewer…" is replaced by the watch shortfall line', () => {
    const stop = fixtureOf('nationwide-stop-2026-11-13');
    const facts = buildBriefFacts({ ...stop.sources, air: { airborne: 420, starlink: null } }, { nowMs: Date.parse(stop.nowIso) }).facts;
    expect(facts.find((f) => f.id === 'air.normal').toneFloor).toBe('watch');
    const out = verifyBrief(brief([statementItem(facts, 'air.normal'), statementItem(facts, 'faa.active.SFO.gdp')], { tone: 'watch', headline: FAR }), facts);
    expect(out.report.headline.reasons).toEqual(['headline:far_fewer_without_shortfall']);
    // The watch template leads with the hub's delay program; it says nothing about "far fewer".
    expect(out.brief.headline).toBe('A ground delay program is holding flights into San Francisco.');
    // Without the program the watch template's own line is the shortfall's, without "far".
    const bare = factsOf(scenario({ airborne: 400 }));
    expect(bare.find((f) => f.id === 'air.normal').toneFloor).toBe('watch');
    const plain = verifyBrief(brief([statementItem(bare, 'air.normal')], { tone: 'watch', headline: FAR }), bare);
    expect(plain.report.headline.reasons).toEqual(['headline:far_fewer_without_shortfall']);
    expect(plain.brief.headline).toBe(FEWER);
  });

  it('the Haiku samples (v1.34.1 prompt): the holiday evening and the morning after never headline fewer flights; the halt leads with it', () => {
    const sample = (name) => briefFromSavedResponse(readFileSync(new URL(`./fixtures/brief-samples/${name}.1.json`, import.meta.url), 'utf8'), factsOf(fixtureOf(name)));
    for (const [name, tone] of [['thanksgiving-2026-evening-capped', 'calm'], ['thanksgiving-2026-evening-one-hub-watch', 'watch'], ['thanksgiving-2026-morning-after', 'calm']]) {
      const out = sample(name);
      expect(out.source, name).toBe('model');
      expect(out.brief.tone, name).toBe(tone);
      expect(out.brief.headline, name).not.toMatch(/fewer/i);
      expect(out.brief.items.find((i) => i.fact_ids.includes('air.normal'))?.text, name).toMatch(/Thanksgiving/);
    }
    const halt = sample('thanksgiving-2026-halt-light-schedule');
    expect(halt.brief).toMatchObject({ tone: 'disrupted', headline: FAR });
    expect(halt.brief.items[0].fact_ids).toEqual(['air.normal']);
  });

  it('(e) a disrupted shortfall still leads with "Far fewer…": the Nov 13 stop, and a halt on a light day', () => {
    for (const name of ['nationwide-stop-2026-11-13', 'thanksgiving-2026-halt-light-schedule']) {
      const facts = factsOf(fixtureOf(name));
      const out = verifyBrief(brief([statementItem(facts, 'air.normal'), statementItem(facts, 'otp.floor')], { tone: 'disrupted', headline: FAR }), facts);
      expect(out.report.headline.status, name).toBe('kept');
      expect(out.brief.headline, name).toBe(FAR);
      expect(out.brief.tone, name).toBe('disrupted');
      // A headline that leaves the shortfall out is still replaced by it.
      const missed = verifyBrief(brief([statementItem(facts, 'otp.floor')], { tone: 'disrupted', headline: 'United is having a hard afternoon.' }), facts);
      expect(missed.report.headline.reasons, name).toEqual(['headline:misses_network_shortfall']);
      expect(missed.brief.headline, name).toBe(FAR);
    }
    // On the light day "Fewer…" without "far" is about the shortfall too, and stands.
    const halt = factsOf(fixtureOf('thanksgiving-2026-halt-light-schedule'));
    expect(verifyBrief(brief([statementItem(halt, 'air.normal')], { tone: 'disrupted', headline: FEWER }), halt).report.headline.status).toBe('kept');
  });
});

// Dec 12 2026 review: the claim checker compares numbers and ignores units, so a long maximum delay is
// kept in minutes only (a fact carrying "9 hours" as well let "up to 9 minutes" through). These are
// the review's cases; the hours wording waits for a checker that reads durations with their units.
describe('verifyBrief: a long maximum delay allows its own figure, not a figure in other units', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/brief/calm-afternoon.json', import.meta.url), 'utf8'));
  const gdpFact = (avgDelay, maxDelay) => {
    const facts = buildBriefFacts({
      ...fx.sources,
      faa: [
        ...fx.sources.faa.filter((a) => a.airportCode !== 'EWR'),
        { airportCode: 'EWR', programs: [{ type: 'ground_delay', reason: 'other', avgDelay, maxDelay }], groundDelay: true, delays: [] },
      ],
    }, { nowMs: Date.parse(fx.nowIso) }).facts;
    return { facts, gdp: facts.find((f) => f.id === 'faa.active.EWR.gdp') };
  };
  const dropped = ({ facts, gdp }, text) => verifyBrief(brief([item(text, [gdp.id])], { headline: 'Newark has a ground delay program; the other hubs are running normally.' }), facts).report.dropped;
  const lead = 'A ground delay program is holding flights into Newark, with delays';

  it('against a 132-minute maximum: "132 minutes" stands; 12, 2 and "two hours" are dropped', () => {
    const f = gdpFact(62, 132);
    expect(f.gdp.statement).toMatch(/up to 132 minutes\.$/);
    expect(dropped(f, f.gdp.statement)).toEqual([]);
    expect(dropped(f, `${lead} of up to 132 minutes.`)).toEqual([]);
    for (const wrong of ['up to 12 minutes', 'up to 2 minutes', 'up to two hours']) {
      expect(dropped(f, `${lead} of ${wrong}.`), wrong).toEqual([expect.objectContaining({ reasons: [expect.stringMatching(/^number_not_in_facts:/)] })]);
    }
  });

  it('against a 540-minute maximum: "540 minutes" stands; "9 minutes" is dropped', () => {
    const f = gdpFact(38, 540);
    expect(dropped(f, `${lead} averaging 38 minutes and up to 540 minutes.`)).toEqual([]);
    expect(dropped(f, `${lead} averaging 38 minutes and up to 9 minutes.`)).toEqual([expect.objectContaining({ reasons: ['number_not_in_facts:9'] })]);
  });
});
