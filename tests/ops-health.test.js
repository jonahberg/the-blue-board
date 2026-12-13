import { describe, it, expect } from 'vitest';
import { buildFaaIndex } from '../src/lib/faa-context.js';
import { deriveOpsHealth, extractHubPrograms, hubProgramMarker, networkStatus } from '../src/lib/ops-health.js';
import { iropsScoreCls, iropsScoreLabel } from '../src/lib/irops-score.js';
import { serverFaaResponse } from './fixtures/faa-server-shape.js';

const HUBS = ['ORD', 'DEN', 'IAH', 'EWR', 'SFO', 'IAD', 'LAX', 'NRT', 'GUM'];

describe('extractHubPrograms', () => {
  it('detects ground stops via the boolean flag and via delays[].type', () => {
    const faa = {
      EWR: { groundStop: true },
      ORD: { delays: [{ type: 'ground_stop', avgDelay: 45 }] },
      DEN: { delays: [{ type: 'ground_stop' }] },
    };
    const programs = extractHubPrograms(faa, HUBS);
    expect(programs.map((p) => `${p.hub}:${p.kind}`).sort()).toEqual(['DEN:GS', 'EWR:GS', 'ORD:GS']);
  });

  it('detects GDPs from delays[].type and carries avgDelay', () => {
    // No groundDelay boolean here: the snake_case type alone must be enough.
    const faa = { SFO: { delays: [{ type: 'ground_delay', avgDelay: 72 }] } };
    expect(extractHubPrograms(faa, HUBS)).toEqual([{ hub: 'SFO', kind: 'GDP', avgDelay: 72 }]);
  });

  it('reads the real /api/faa response (EWR ground stop, LGA GDP avg 18)', async () => {
    const index = buildFaaIndex(await serverFaaResponse());
    expect(extractHubPrograms(index, ['EWR', 'LGA', 'BOS'])).toEqual([
      { hub: 'EWR', kind: 'GS', avgDelay: null },
      { hub: 'LGA', kind: 'GDP', avgDelay: 18 },
    ]);
  });

  it('ignores non-hub airports and malformed entries', () => {
    const faa = { ATL: { groundStop: true }, ORD: null, DEN: 'nope' };
    expect(extractHubPrograms(faa, HUBS)).toEqual([]);
    expect(extractHubPrograms(undefined, HUBS)).toEqual([]);
  });
});

describe('deriveOpsHealth', () => {
  it('is normal when hubs are healthy, no programs, and IROPS is quiet', () => {
    const h = deriveOpsHealth({ hubOtps: { ORD: 82, DEN: 91 }, faaIndex: {}, hubCodes: HUBS, iropsScore: 3.2 });
    expect(h.level).toBe('normal');
  });

  it('goes amber with the worst hub fact when any hub OTP < 50%', () => {
    const h = deriveOpsHealth({ hubOtps: { ORD: 42, DEN: 88, EWR: 61 }, faaIndex: {}, hubCodes: HUBS, iropsScore: 4 });
    expect(h.level).toBe('advisory');
    expect(h.text).toBe('Disrupted: ORD on-time 42%');
  });

  // Dec 2026: at 2:30 AM ET Newark's finished Friday board at 45% read "Disrupted: EWR on-time 45%"
  // in the present tense.
  it('a hub under 50% on yesterday’s board is not "Disrupted" now; today’s worst hub is the one named', () => {
    const yesterday = deriveOpsHealth({ hubOtps: { EWR: 45, ORD: 88, DEN: 90 }, hubDayOffsets: { EWR: -1 }, faaIndex: {}, hubCodes: HUBS, iropsScore: 12 });
    expect(yesterday).toEqual({ level: 'normal', text: '' });
    const both = deriveOpsHealth({ hubOtps: { EWR: 45, ORD: 48, DEN: 90 }, hubDayOffsets: { EWR: -1 }, faaIndex: {}, hubCodes: HUBS, iropsScore: 12 });
    expect(both.text).toBe('Disrupted: ORD on-time 48%');
  });

  it('a ground stop at a UA hub always disrupts, even with healthy OTP', () => {
    const h = deriveOpsHealth({
      hubOtps: { ORD: 90 },
      faaIndex: { EWR: { groundStop: true } },
      hubCodes: HUBS,
      iropsScore: 2,
    });
    expect(h.level).toBe('advisory');
    expect(h.text).toBe('Disrupted: ground stop for flights into EWR');
  });

  it('a GDP at a UA hub is advisory with the avg delay, worded as the header pill ("Some Delays") and the right way round', () => {
    // Nov 22 2026: one hub's program is not network-wide; a second impaired hub makes it so.
    const opts = {
      hubOtps: { EWR: 66 },
      faaIndex: { SFO: { delays: [{ type: 'ground_delay', avgDelay: 72 }] } },
      hubCodes: HUBS,
      iropsScore: null,
    };
    const h = deriveOpsHealth(opts);
    expect(h.level).toBe('advisory');
    expect(networkStatus(opts).label).toBe('Some Delays');
    expect(h.text).toBe('Some delays: ground delay program for flights into SFO (avg 72 min)');
  });

  it('one GDP alone is not an advisory (Nov 22 2026): the network is Smooth Ops and the note names the program', () => {
    const opts = { hubOtps: { ORD: 90 }, faaIndex: { SFO: { delays: [{ type: 'ground_delay', avgDelay: 72 }] } }, hubCodes: HUBS, iropsScore: 22 };
    expect(networkStatus(opts).label).toBe('Smooth Ops');
    expect(deriveOpsHealth(opts)).toEqual({ level: 'normal', text: '', note: 'Ground delay program for flights into SFO (avg 72 min)' });
  });

  it('a GDP says "Disrupted:" only when the network level is (the level logic is unchanged)', () => {
    const opts = { hubOtps: { ORD: 88 }, faaIndex: { SFO: { groundDelay: true } }, hubCodes: HUBS, iropsScore: 56.7 };
    expect(networkStatus(opts).label).toBe('Disrupted');
    expect(deriveOpsHealth(opts).text).toBe('Disrupted: ground delay program for flights into SFO');
  });

  it('a stop or delay program listed only under programs[] is worded the same way', () => {
    const gs = deriveOpsHealth({ hubOtps: { ORD: 90 }, faaIndex: { EWR: { programs: [{ type: 'ground_stop' }] } }, hubCodes: HUBS, iropsScore: 2 });
    expect(gs.text).toBe('Disrupted: ground stop for flights into EWR');
    // A second hub's program makes the network "Some Delays" (Nov 22 2026).
    const gdp = deriveOpsHealth({ hubOtps: { ORD: 90 }, faaIndex: { SFO: { programs: [{ type: 'ground_delay' }] }, IAH: { programs: [{ type: 'ground_delay' }] } }, hubCodes: HUBS, iropsScore: 2 });
    expect(gdp.text).toBe('Some delays: ground delay program for flights into IAH');
  });

  it('never reports normal when the IROPS index is red (>= 40)', () => {
    // The live contradiction: ticker green while IROPS showed 56.7 red.
    const h = deriveOpsHealth({ hubOtps: { ORD: 75 }, faaIndex: {}, hubCodes: HUBS, iropsScore: 56.7 });
    expect(h.level).toBe('advisory');
    expect(h.text).toBe('Elevated irregular ops — IROPS index 56.7');
  });

  it('prefers the ground-stop fact over the OTP fact when both apply', () => {
    const h = deriveOpsHealth({
      hubOtps: { DEN: 38 },
      faaIndex: { ORD: { groundStop: true } },
      hubCodes: HUBS,
      iropsScore: 60,
    });
    expect(h.level).toBe('advisory');
    expect(h.text).toContain('ground stop');
  });

  it('the IROPS index in its minor band alone is not an advisory (Nov 22 2026); beside an impaired hub at 30+ it is', () => {
    // The index sits at 20–40 most ordinary evenings; the IROPS card still labels it MINOR on its own scale.
    expect(deriveOpsHealth({ hubOtps: { ORD: 88 }, faaIndex: {}, hubCodes: HUBS, iropsScore: 28.4 })).toEqual({ level: 'normal', text: '' });
    const h = deriveOpsHealth({ hubOtps: { ORD: 88, IAH: 64 }, faaIndex: {}, hubCodes: HUBS, iropsScore: 31.2 });
    expect(h).toEqual({ level: 'advisory', text: 'Some delays: IAH on-time 64% — IROPS index 31.2' });
  });

  it('a calm night (IROPS 18, every hub green, no programs) reads normal (v1.12.0)', () => {
    // Sat Oct 3 2026: hub on-time 83–96%, no FAA programs, zero confirmed cancellations — read
    // "SIGNIFICANT DISRUPTION" under the old ≥15 band.
    const h = deriveOpsHealth({ hubOtps: { ORD: 83, DEN: 96, EWR: 88 }, faaIndex: {}, hubCodes: HUBS, iropsScore: 18 });
    expect(h).toEqual({ level: 'normal', text: '' });
  });

  it('does not say "all systems normal" while the network chip says Some Delays', () => {
    const h = deriveOpsHealth({ hubOtps: { ORD: 62, DEN: 66 }, faaIndex: {}, hubCodes: HUBS, iropsScore: 2 });
    expect(h.level).toBe('advisory');
    expect(h.text).toBe('Some delays — hub on-time averaging 64%');
  });

  it('names a closure the strip chip is flagging, and departure delays when they are long and network-wide', () => {
    expect(deriveOpsHealth({ faaIndex: { SFO: { closure: true } }, hubCodes: HUBS, iropsScore: 30 }).text)
      .toBe('Disrupted: Airport closure at SFO');
    // Nov 22 2026: a bare departure-delay flag (no lower bound) never impairs a hub; delays from 45
    // minutes at two hubs are "Some Delays".
    expect(deriveOpsHealth({ faaIndex: { EWR: { departureDelay: true } }, hubCodes: HUBS, iropsScore: 1 })).toEqual({ level: 'normal', text: '' });
    const long = { programs: [{ type: 'departure_delay', minDelay: 46, maxDelay: 60 }] };
    expect(deriveOpsHealth({ faaIndex: { EWR: long }, hubCodes: HUBS, iropsScore: 1 })).toEqual({ level: 'normal', text: '', note: 'Departure delays at EWR' });
    expect(deriveOpsHealth({ faaIndex: { EWR: long, ORD: long }, hubCodes: HUBS, iropsScore: 1 }).text).toBe('Some delays at ORD and EWR');
  });

  it('degrades gracefully with no inputs at all (old cached payloads)', () => {
    expect(deriveOpsHealth({}).level).toBe('normal');
    expect(deriveOpsHealth().level).toBe('normal');
  });
});

describe('hubProgramMarker (F046/F076: chip severity blends FAA programs)', () => {
  it('returns null when no program is active', () => {
    expect(hubProgramMarker({ EWR: {} }, 'EWR')).toBeNull();
    expect(hubProgramMarker({}, 'EWR')).toBeNull();
    expect(hubProgramMarker(undefined, 'EWR')).toBeNull();
    expect(hubProgramMarker({ EWR: null }, 'EWR')).toBeNull();
  });

  it('flags a ground stop as red with a color-independent marker', () => {
    const m = hubProgramMarker({ EWR: { groundStop: true } }, 'EWR');
    expect(m.severity).toBe('red');
    expect(m.marker).toBe('⛔');
  });

  it('detects a ground stop via programs[].type', () => {
    const m = hubProgramMarker({ EWR: { programs: [{ type: 'ground_stop' }] } }, 'EWR');
    expect(m.severity).toBe('red');
  });

  it('flags a GDP as amber', () => {
    const m = hubProgramMarker({ ORD: { groundDelay: true } }, 'ORD');
    expect(m.severity).toBe('amber');
    expect(m.marker).toBe('⚠');
  });

  it('flags a departure-delay program as amber (previously ignored by the chips)', () => {
    const m = hubProgramMarker({ EWR: { programs: [{ type: 'departure_delay', minDelay: 46, maxDelay: 180 }] } }, 'EWR');
    expect(m.severity).toBe('amber');
  });

  it('a ground stop outranks a co-listed departure delay (red beats amber)', () => {
    const m = hubProgramMarker({
      EWR: { programs: [{ type: 'departure_delay' }, { type: 'ground_stop', endTime: '1049Z' }] },
    }, 'EWR');
    expect(m.severity).toBe('red');
    expect(m.label).toBe('Ground stop');
  });

  it('closure is red', () => {
    expect(hubProgramMarker({ SFO: { closure: true } }, 'SFO').severity).toBe('red');
  });
});

describe('networkStatus — the one definition behind the strip chip, the ticker and the brief', () => {
  it('is normal only when every signal is quiet', () => {
    expect(networkStatus({ hubOtps: { ORD: 90, DEN: 85 }, hubCodes: HUBS, iropsScore: 2 }).level).toBe('normal');
  });

  it('reads the IROPS index at its significant line only; the minor band alone is not "Some Delays" (Nov 22 2026)', () => {
    // The IROPS card keeps its own NORMAL / MINOR / SIGNIFICANT label for the index; the network
    // level no longer tracks MINOR, which an ordinary evening sits in.
    for (const score of [0, 4.9, 15, 19.9, 20, 39.9, 40, 56.7]) {
      const status = networkStatus({ hubOtps: { ORD: 95 }, hubCodes: HUBS, iropsScore: score });
      const expected = iropsScoreCls(score) === 'high' ? 'significant' : 'normal';
      expect(status.level, `score ${score} (${iropsScoreLabel(score)})`).toBe(expected);
    }
  });

  it('takes the worst of on-time, FAA programs and IROPS; "Some Delays" needs breadth', () => {
    const base = { hubCodes: HUBS, iropsScore: 2 };
    expect(networkStatus({ ...base, hubOtps: { ORD: 90, DEN: 45 } }).level).toBe('significant');
    expect(networkStatus({ ...base, hubOtps: { ORD: 90 }, faaIndex: { EWR: { groundStop: true } } }).level).toBe('significant');
    expect(networkStatus({ ...base, hubOtps: { ORD: 90 }, faaIndex: { SFO: { closure: true } } }).level).toBe('significant');
    // One hub's delay program: named, not "Some Delays" (Nov 22 2026); two hubs' programs are.
    expect(networkStatus({ ...base, hubOtps: { ORD: 90 }, faaIndex: { SFO: { groundDelay: true } } }).level).toBe('normal');
    expect(networkStatus({ ...base, hubOtps: { ORD: 90 }, faaIndex: { SFO: { groundDelay: true }, EWR: { groundDelay: true } } }).level).toBe('minor');
    // The average at 70% or less is unchanged.
    expect(networkStatus({ ...base, hubOtps: { ORD: 65, DEN: 72 } }).level).toBe('minor');
  });

  it('maps each level to one severity, colour and label', () => {
    expect(networkStatus({ hubOtps: { ORD: 90 }, hubCodes: HUBS })).toMatchObject({ severity: 'green', label: 'Smooth Ops' });
    expect(networkStatus({ hubOtps: { ORD: 90, EWR: 65 }, hubCodes: HUBS, iropsScore: 30 })).toMatchObject({ severity: 'amber', label: 'Some Delays' });
    expect(networkStatus({ hubOtps: { ORD: 90 }, hubCodes: HUBS, iropsScore: 40 })).toMatchObject({ severity: 'red', label: 'Disrupted' });
  });

  it('band boundaries: the significant line at 39.9 / 40 (v1.12.0); the one-hub line at 29.9 / 30 (Nov 22 2026)', () => {
    const level = (iropsScore, hubOtps = { ORD: 90 }) => networkStatus({ hubOtps, hubCodes: HUBS, iropsScore }).level;
    expect(level(19.9)).toBe('normal');
    expect(level(20)).toBe('normal');
    expect(level(39.9)).toBe('normal');
    expect(level(40)).toBe('significant');
    expect(level(29.9, { ORD: 90, EWR: 65 })).toBe('normal');
    expect(level(30, { ORD: 90, EWR: 65 })).toBe('minor');
  });

  it('the re-based bands never weaken the FAA and on-time escalations', () => {
    // A ground stop or closure at a UA hub is significant whatever the index says…
    expect(networkStatus({ hubOtps: { ORD: 92 }, faaIndex: { EWR: { groundStop: true } }, hubCodes: HUBS, iropsScore: 10 }).level)
      .toBe('significant');
    expect(networkStatus({ hubOtps: { ORD: 92 }, faaIndex: { SFO: { closure: true } }, hubCodes: HUBS, iropsScore: 0 }).level)
      .toBe('significant');
    expect(deriveOpsHealth({ hubOtps: { ORD: 92 }, faaIndex: { EWR: { groundStop: true } }, hubCodes: HUBS, iropsScore: 10 }).text)
      .toBe('Disrupted: ground stop for flights into EWR');
    // …and so is any hub under 50% on-time today; a GDP is minor beside the index at 30 (Nov 22 2026).
    expect(networkStatus({ hubOtps: { ORD: 92, IAH: 49 }, hubCodes: HUBS, iropsScore: 10 }).level).toBe('significant');
    expect(networkStatus({ hubOtps: { ORD: 92, IAH: 49 }, hubDayOffsets: { IAH: 0 }, hubCodes: HUBS, iropsScore: 10 }).level).toBe('significant');
    // A finished earlier day is not the network now (Dec 2026).
    expect(networkStatus({ hubOtps: { ORD: 92, IAH: 49 }, hubDayOffsets: { IAH: -1 }, hubCodes: HUBS, iropsScore: 10 }).level).toBe('normal');
    expect(networkStatus({ hubOtps: { ORD: 92 }, faaIndex: { SFO: { groundDelay: true } }, hubCodes: HUBS, iropsScore: 30 }).level)
      .toBe('minor');
  });

  it('reports the network average when any hub has a reading, null otherwise', () => {
    expect(networkStatus({ hubOtps: { ORD: 90, DEN: 81 }, hubCodes: HUBS }).avg).toBe(86);
    expect(networkStatus({ hubCodes: HUBS }).avg).toBeNull();
  });
});
