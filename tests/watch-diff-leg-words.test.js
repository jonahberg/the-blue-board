// Background alerts say which leg they are about (Dec 2026).
//
// One United number often flies two legs a day (UA1872: MCO→IAH, then IAH→MSP). "Departed" and
// "landed" already name the airport; "delayed", "gate" and "aircraft swap" did not. Their bodies now
// lead with the leg's route, in the style the canceled and diverted texts use ("ORD→SFO has
// diverted."), when both of its airports are known, and read exactly as before when one is not.
//
// Words only: every decision (notify, kind, what is stored next, the log line) is pinned below to
// what the live code decided for the same day, measured by running this file against live main
// before the change (PIN_OUT=<file> writes the record there and skips that assertion). Titles,
// tags and the push payload's shape are not touched (api/cron/watch-alerts.ts keys the tag on
// flight + leg date, never on the text).

import { writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { evaluateWatch, retireIfDone } from '../api/_watch-diff.js';

const MIN = 60e3;
const SCHED_DEP = '2026-10-03T18:00:00.000Z';
const SCHED_DEP_MS = Date.parse(SCHED_DEP);
const NOW = SCHED_DEP_MS - 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();

/** A /api/flight-times answer for one leg (ORD→SFO unless told otherwise). */
function payload({
  origin = 'ORD',
  dest = 'SFO',
  originTz = 'America/Chicago',
  schedDep = SCHED_DEP,
  estDep = '',
  actualDep = '',
  actualArr = '',
  status = 'scheduled',
  gate = 'C12',
  registration = 'N12345',
  cancelled = false,
  diverted = false,
} = {}) {
  return {
    success: true,
    flight: 'UA123',
    origin: { iata: origin, gate, tz: originTz },
    destination: { iata: dest, gate: '', tz: 'America/Los_Angeles' },
    departure: { gate: { scheduled: schedDep, estimated: estDep, actual: actualDep }, takeoff: {} },
    arrival: { gate: { scheduled: iso(Date.parse(schedDep) + 270 * MIN), estimated: '', actual: actualArr }, landing: {} },
    aircraft: 'Boeing 737-900',
    registration,
    status,
    cancelled,
    diverted,
    source: 'schedule-cache',
  };
}

/** The entry the first answer pins. */
function pinnedTo(p, now = NOW) {
  const ev = evaluateWatch({ flight: 'UA123', addedAt: '2026-10-03T10:00:00Z' }, p, now);
  expect(ev.baseline).toBe(true);
  return ev.next;
}

describe('push text names the leg: both airports known', () => {
  it('delayed, with the new departure time', () => {
    const r = evaluateWatch(pinnedTo(payload()), payload({ estDep: iso(SCHED_DEP_MS + 47 * MIN) }), NOW + MIN);
    expect(r.kind).toBe('delay');
    expect(r.title).toBe('UA123 delayed 47 min');
    expect(r.body).toBe('ORD→SFO is now expected to leave ORD at 1:47 PM (scheduled 1:00 PM).');
  });

  it('delayed, with no estimate to quote (a gate departure on record that is still ahead)', () => {
    const r = evaluateWatch(pinnedTo(payload()), payload({ actualDep: iso(SCHED_DEP_MS + 35 * MIN) }), NOW + MIN);
    expect(r.kind).toBe('delay');
    expect(r.title).toBe('UA123 delayed 35 min');
    expect(r.body).toBe('ORD→SFO is running 30+ min behind its 1:00 PM departure.');
  });

  it('gate change', () => {
    const r = evaluateWatch(pinnedTo(payload()), payload({ gate: 'C15' }), NOW + MIN);
    expect(r.kind).toBe('gate');
    expect(r.title).toBe('UA123: gate C15');
    expect(r.body).toBe('ORD→SFO departure gate changed from C12 to C15.');
  });

  it('aircraft swap', () => {
    const r = evaluateWatch(pinnedTo(payload()), payload({ registration: 'N67890' }), NOW + MIN);
    expect(r.kind).toBe('equip');
    expect(r.title).toBe('UA123: aircraft swap');
    expect(r.body).toBe('ORD→SFO aircraft changed from N12345 to N67890.');
  });
});

describe('push text with an airport unknown: exactly as before', () => {
  const noDest = (extra = {}) => payload({ dest: '', ...extra });

  it('delayed, with the new departure time', () => {
    const r = evaluateWatch(pinnedTo(noDest()), noDest({ estDep: iso(SCHED_DEP_MS + 47 * MIN) }), NOW + MIN);
    expect(r.title).toBe('UA123 delayed 47 min');
    expect(r.body).toBe('Now expected to leave ORD at 1:47 PM (scheduled 1:00 PM).');
  });

  it('delayed, with no estimate to quote', () => {
    const r = evaluateWatch(pinnedTo(noDest()), noDest({ actualDep: iso(SCHED_DEP_MS + 35 * MIN) }), NOW + MIN);
    expect(r.body).toBe('Running 30+ min behind its 1:00 PM departure.');
  });

  it('gate change', () => {
    const r = evaluateWatch(pinnedTo(noDest()), noDest({ gate: 'C15' }), NOW + MIN);
    expect(r.title).toBe('UA123: gate C15');
    expect(r.body).toBe('Departure gate changed from C12 to C15.');
  });

  it('aircraft swap', () => {
    const r = evaluateWatch(pinnedTo(noDest()), noDest({ registration: 'N67890' }), NOW + MIN);
    expect(r.title).toBe('UA123: aircraft swap');
    expect(r.body).toBe('Aircraft changed from N12345 to N67890.');
  });

  it('neither airport known: the live sentence', () => {
    const neither = (extra = {}) => payload({ origin: '', dest: '', ...extra });
    const r = evaluateWatch(pinnedTo(neither()), neither({ estDep: iso(SCHED_DEP_MS + 47 * MIN) }), NOW + MIN);
    expect(r.body).toBe('Now expected to leave at 1:47 PM (scheduled 1:00 PM).');
  });
});

// Departed, landed, canceled and diverted already said where; their words are the live ones, with
// both airports known and with one unknown.
describe('the other kinds: unchanged', () => {
  const DEPARTED = { status: 'en-route', actualDep: iso(SCHED_DEP_MS + 5 * MIN) };
  const LANDED = { status: 'landed', actualDep: iso(SCHED_DEP_MS + 5 * MIN), actualArr: iso(SCHED_DEP_MS + 271 * MIN) };
  /** title and body of each kind's alert, for answers built with `ends`. */
  function texts(ends) {
    const p = (extra = {}) => payload({ ...ends, ...extra });
    const departed = evaluateWatch(pinnedTo(p()), p(DEPARTED), SCHED_DEP_MS + 10 * MIN);
    const landed = evaluateWatch(departed.next, p(LANDED), SCHED_DEP_MS + 280 * MIN);
    const canceled = evaluateWatch(pinnedTo(p()), p({ cancelled: true, status: 'cancelled' }), NOW + MIN);
    const diverted = evaluateWatch(departed.next, p({ ...DEPARTED, diverted: true, status: 'diverted' }), SCHED_DEP_MS + 60 * MIN);
    return Object.fromEntries(Object.entries({ departed, landed, canceled, diverted }).map(([k, r]) => [k, [r.kind, r.title, r.body]]));
  }

  it('both airports known', () => {
    expect(texts({})).toEqual({
      departed: ['departed', 'UA123 departed ORD', 'ORD→SFO is on its way.'],
      landed: ['landed', 'UA123 landed at SFO', 'ORD→SFO has landed (3:31 PM local).'],
      canceled: ['cancelled', 'UA123 canceled', 'ORD→SFO on 2026-10-03 has been canceled.'],
      diverted: ['diverted', 'UA123 diverted', 'ORD→SFO has diverted.'],
    });
  });

  it('destination unknown', () => {
    expect(texts({ dest: '' })).toEqual({
      departed: ['departed', 'UA123 departed ORD', 'ORD is on its way.'],
      landed: ['landed', 'UA123 landed', 'ORD has landed (3:31 PM local).'],
      canceled: ['cancelled', 'UA123 canceled', 'ORD on 2026-10-03 has been canceled.'],
      diverted: ['diverted', 'UA123 diverted', 'ORD has diverted.'],
    });
  });
});

// ── The decisions over a two-leg day are the live code's ──

const LEG1 = { origin: 'MCO', dest: 'IAH', originTz: 'America/New_York', schedDep: '2026-12-12T17:00:00.000Z', gate: 'MCO7' };
const LEG2 = { origin: 'IAH', dest: 'MSP', originTz: 'America/Chicago', schedDep: '2026-12-12T21:10:00.000Z', gate: 'C30' };
const at = (clock) => Date.parse(`2026-12-12T${clock}:00.000Z`);
const leg1 = (extra = {}) => payload({ ...LEG1, ...extra });
const leg2 = (extra = {}) => payload({ ...LEG2, ...extra });

/**
 * Two watches through UA1872's day: one added in the morning (pins leg 1, then sees every kind of
 * alert, then leg 2's answers, then retires), one added after leg 1 landed (waits, pins leg 2,
 * then a delay and a swap on leg 2), plus a pinned leg 1 asked about with no destination.
 */
function day() {
  const steps = [
    ['morning', '14:00', leg1()],
    ['morning', '15:00', leg1({ estDep: iso(at('17:00') + 20 * MIN) })],
    ['morning', '15:30', leg1({ estDep: iso(at('17:00') + 20 * MIN), gate: 'MCO9' })],
    ['morning', '16:00', leg1({ estDep: iso(at('17:00') + 20 * MIN), gate: 'MCO9', registration: 'N67890' })],
    ['morning', '16:30', leg1({ estDep: iso(at('17:00') + 75 * MIN), gate: 'MCO9', registration: 'N67890' })],
    ['morning', '18:20', leg1({ actualDep: iso(at('18:15')), gate: 'MCO9', registration: 'N67890', status: 'en-route' })],
    ['morning', '20:50', leg1({ actualDep: iso(at('18:15')), actualArr: iso(at('20:45')), gate: 'MCO9', registration: 'N67890', status: 'landed' })],
    ['morning', '21:00', leg2()],
    ['morning', '21:05', leg2({ estDep: iso(at('21:10') + 40 * MIN), gate: 'C31', registration: 'N11111' })],
    ['afternoon', '20:50', leg1({ actualDep: iso(at('18:15')), actualArr: iso(at('20:45')), status: 'landed' })],
    ['afternoon', '21:00', leg2()],
    ['afternoon', '21:05', leg2({ estDep: iso(at('21:10') + 40 * MIN) })],
    ['afternoon', '21:08', leg2({ estDep: iso(at('21:10') + 40 * MIN), gate: 'C31' })],
    ['afternoon', '21:09', leg2({ estDep: iso(at('21:10') + 40 * MIN), gate: 'C31', registration: 'N22222' })],
    ['no-dest', '14:00', leg1({ dest: '' })],
    ['no-dest', '15:00', leg1({ dest: '', estDep: iso(at('17:00') + 20 * MIN) })],
    ['no-dest', '15:30', leg1({ dest: '', estDep: iso(at('17:00') + 20 * MIN), gate: 'MCO9' })],
  ];
  const entries = {
    morning: { flight: 'UA1872', addedAt: '2026-12-12T13:00:00Z' },
    afternoon: { flight: 'UA1872', addedAt: '2026-12-12T20:30:00Z' },
    'no-dest': { flight: 'UA1872', addedAt: '2026-12-12T13:00:00Z' },
  };
  const record = [];
  for (const [who, clock, answer] of steps) {
    const ev = evaluateWatch(entries[who], answer, at(clock));
    entries[who] = ev.next;
    const { title, body, ...decision } = ev;
    record.push({ who, clock, ...decision, title, said: Boolean(body) });
  }
  // The morning watch's leg landed at 20:50 (server clock): it retires three hours later, quietly.
  for (const clock of ['23:49', '23:51']) record.push({ who: 'morning', clock, retire: retireIfDone(entries.morning, at(clock)) });
  return record;
}

describe('the decisions over a two-leg day are the live code\'s, word changes aside', () => {
  it('notify, kind, stored state, log line and title at every step; a body whenever one was sent', () => {
    const record = day();
    if (process.env.PIN_OUT) {
      writeFileSync(process.env.PIN_OUT, JSON.stringify(record, null, 2));
      return;
    }
    expect(record).toEqual(LIVE_DAY);
  });

  it('the bodies sent that day name the leg each one is about', () => {
    const bodies = [];
    const entries = { morning: { flight: 'UA1872', addedAt: '2026-12-12T13:00:00Z' }, afternoon: { flight: 'UA1872', addedAt: '2026-12-12T20:30:00Z' } };
    const run = (who, clock, answer) => {
      const ev = evaluateWatch(entries[who], answer, at(clock));
      entries[who] = ev.next;
      if (ev.notify) bodies.push(`${who} ${ev.kind}: ${ev.body}`);
    };
    run('morning', '14:00', leg1());
    run('morning', '15:00', leg1({ estDep: iso(at('17:00') + 20 * MIN) }));
    run('afternoon', '20:50', leg1({ actualDep: iso(at('18:15')), actualArr: iso(at('20:45')), status: 'landed' }));
    run('afternoon', '21:00', leg2());
    run('afternoon', '21:05', leg2({ estDep: iso(at('21:10') + 40 * MIN) }));
    run('afternoon', '21:08', leg2({ estDep: iso(at('21:10') + 40 * MIN), gate: 'C31' }));
    run('afternoon', '21:09', leg2({ estDep: iso(at('21:10') + 40 * MIN), gate: 'C31', registration: 'N22222' }));
    expect(bodies).toEqual([
      'morning delay: MCO→IAH is now expected to leave MCO at 12:20 PM (scheduled 12:00 PM).',
      'afternoon delay: IAH→MSP is now expected to leave IAH at 3:50 PM (scheduled 3:10 PM).',
      'afternoon gate: IAH→MSP departure gate changed from C30 to C31.',
      'afternoon equip: IAH→MSP aircraft changed from N12345 to N22222.',
    ]);
  });
});

/** What the live code decided for `day()`, measured against live main before this change. */
const LIVE_DAY = [
  {"who":"morning","clock":"14:00","notify":false,"kind":"none","log":null,"baseline":true,"next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO7","lastEquip":"N12345","reg":"N12345","phase":"scheduled","delayBucket":0,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"scheduled"},"title":"","said":false},
  {"who":"morning","clock":"15:00","notify":true,"kind":"delay","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO7","lastEquip":"N12345","reg":"N12345","phase":"scheduled","delayBucket":15,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"scheduled"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T17:00:00.000Z","route":"MCO-IAH","kind":"delay","from":"0m","to":"15m","reason":"estimated-departure","delayMin":20},"title":"UA1872 delayed 20 min","said":true},
  {"who":"morning","clock":"15:30","notify":true,"kind":"gate","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N12345","reg":"N12345","phase":"scheduled","delayBucket":15,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"scheduled"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T17:00:00.000Z","route":"MCO-IAH","kind":"gate","from":"MCO7","to":"MCO9","reason":"provider-change","delayMin":20},"title":"UA1872: gate MCO9","said":true},
  {"who":"morning","clock":"16:00","notify":true,"kind":"equip","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N67890","reg":"N67890","phase":"scheduled","delayBucket":15,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"scheduled"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T17:00:00.000Z","route":"MCO-IAH","kind":"equip","from":"N12345","to":"N67890","reason":"provider-change","delayMin":20},"title":"UA1872: aircraft swap","said":true},
  {"who":"morning","clock":"16:30","notify":true,"kind":"delay","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N67890","reg":"N67890","phase":"scheduled","delayBucket":60,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"scheduled"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T17:00:00.000Z","route":"MCO-IAH","kind":"delay","from":"15m","to":"60m","reason":"estimated-departure","delayMin":75},"title":"UA1872 delayed 75 min","said":true},
  {"who":"morning","clock":"18:20","notify":true,"kind":"departed","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N67890","reg":"N67890","phase":"departed","delayBucket":60,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"en-route"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T17:00:00.000Z","route":"MCO-IAH","kind":"departed","from":"scheduled","to":"departed","reason":"actual-departure","delayMin":75},"title":"UA1872 departed MCO","said":true},
  {"who":"morning","clock":"20:50","notify":true,"kind":"landed","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N67890","reg":"N67890","phase":"landed","delayBucket":60,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"landed","terminalAt":"2026-12-12T20:50:00.000Z"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T17:00:00.000Z","route":"MCO-IAH","kind":"landed","from":"departed","to":"landed","reason":"actual-arrival","delayMin":75},"title":"UA1872 landed at IAH","said":true},
  {"who":"morning","clock":"21:00","notify":false,"kind":"none","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N67890","reg":"N67890","phase":"landed","delayBucket":60,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"landed","terminalAt":"2026-12-12T20:50:00.000Z"},"baseline":false,"log":null,"title":"","said":false},
  {"who":"morning","clock":"21:05","notify":false,"kind":"none","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N67890","reg":"N67890","phase":"landed","delayBucket":60,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"landed","terminalAt":"2026-12-12T20:50:00.000Z"},"baseline":false,"log":null,"title":"","said":false},
  {"who":"afternoon","clock":"20:50","notify":false,"kind":"none","next":{"flight":"UA1872","addedAt":"2026-12-12T20:30:00Z"},"baseline":false,"log":null,"title":"","said":false},
  {"who":"afternoon","clock":"21:00","notify":false,"kind":"none","log":null,"baseline":true,"next":{"flight":"UA1872","addedAt":"2026-12-12T20:30:00Z","lastGate":"C30","lastEquip":"N12345","reg":"N12345","phase":"scheduled","delayBucket":0,"legDep":"2026-12-12T21:10:00.000Z","legOrigin":"IAH","legDest":"MSP","legDate":"2026-12-12","lastStatus":"scheduled"},"title":"","said":false},
  {"who":"afternoon","clock":"21:05","notify":true,"kind":"delay","next":{"flight":"UA1872","addedAt":"2026-12-12T20:30:00Z","lastGate":"C30","lastEquip":"N12345","reg":"N12345","phase":"scheduled","delayBucket":30,"legDep":"2026-12-12T21:10:00.000Z","legOrigin":"IAH","legDest":"MSP","legDate":"2026-12-12","lastStatus":"scheduled"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T21:10:00.000Z","route":"IAH-MSP","kind":"delay","from":"0m","to":"30m","reason":"estimated-departure","delayMin":40},"title":"UA1872 delayed 40 min","said":true},
  {"who":"afternoon","clock":"21:08","notify":true,"kind":"gate","next":{"flight":"UA1872","addedAt":"2026-12-12T20:30:00Z","lastGate":"C31","lastEquip":"N12345","reg":"N12345","phase":"scheduled","delayBucket":30,"legDep":"2026-12-12T21:10:00.000Z","legOrigin":"IAH","legDest":"MSP","legDate":"2026-12-12","lastStatus":"scheduled"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T21:10:00.000Z","route":"IAH-MSP","kind":"gate","from":"C30","to":"C31","reason":"provider-change","delayMin":40},"title":"UA1872: gate C31","said":true},
  {"who":"afternoon","clock":"21:09","notify":true,"kind":"equip","next":{"flight":"UA1872","addedAt":"2026-12-12T20:30:00Z","lastGate":"C31","lastEquip":"N22222","reg":"N22222","phase":"scheduled","delayBucket":30,"legDep":"2026-12-12T21:10:00.000Z","legOrigin":"IAH","legDest":"MSP","legDate":"2026-12-12","lastStatus":"scheduled"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T21:10:00.000Z","route":"IAH-MSP","kind":"equip","from":"N12345","to":"N22222","reason":"provider-change","delayMin":40},"title":"UA1872: aircraft swap","said":true},
  {"who":"no-dest","clock":"14:00","notify":false,"kind":"none","log":null,"baseline":true,"next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO7","lastEquip":"N12345","reg":"N12345","phase":"scheduled","delayBucket":0,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDate":"2026-12-12","lastStatus":"scheduled"},"title":"","said":false},
  {"who":"no-dest","clock":"15:00","notify":true,"kind":"delay","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO7","lastEquip":"N12345","reg":"N12345","phase":"scheduled","delayBucket":15,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDate":"2026-12-12","lastStatus":"scheduled"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T17:00:00.000Z","route":"MCO","kind":"delay","from":"0m","to":"15m","reason":"estimated-departure","delayMin":20},"title":"UA1872 delayed 20 min","said":true},
  {"who":"no-dest","clock":"15:30","notify":true,"kind":"gate","next":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N12345","reg":"N12345","phase":"scheduled","delayBucket":15,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDate":"2026-12-12","lastStatus":"scheduled"},"baseline":false,"log":{"flight":"UA1872","legDate":"2026-12-12","legDep":"2026-12-12T17:00:00.000Z","route":"MCO","kind":"gate","from":"MCO7","to":"MCO9","reason":"provider-change","delayMin":20},"title":"UA1872: gate MCO9","said":true},
  {"who":"morning","clock":"23:49","retire":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N67890","reg":"N67890","phase":"landed","delayBucket":60,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"landed","terminalAt":"2026-12-12T20:50:00.000Z"}},
  {"who":"morning","clock":"23:51","retire":{"flight":"UA1872","addedAt":"2026-12-12T13:00:00Z","lastGate":"MCO9","lastEquip":"N67890","reg":"N67890","phase":"landed","delayBucket":60,"legDep":"2026-12-12T17:00:00.000Z","legOrigin":"MCO","legDest":"IAH","legDate":"2026-12-12","lastStatus":"landed","terminalAt":"2026-12-12T20:50:00.000Z","retired":true,"retiredAt":"2026-12-12T23:51:00.000Z"}},
];
