import { normalizeFaaType } from './faa-context.js';
import { programEndMs } from './faa-freshness.js';
import { nasEventsRaw, nasDisplayTitle } from './nas-severity.js';
import { nasTextParts } from './nas-glossary.js';

const GROUND_PROGRAMS = [
  { kind: 'GS', label: 'Ground stop', flag: 'groundStop', types: ['ground stop', 'gs'] },
  { kind: 'GDP', label: 'Ground delay program', flag: 'groundDelay', types: ['ground delay', 'ground delay program', 'gdp'] },
];

const text = (value) => typeof value === 'string' ? value.trim() : '';

function delayLabel(minutes) {
  if (minutes === null) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const duration = h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
  return `${duration} avg delay`;
}

/**
 * Read the already freshness-filtered weather.faaIndex. The FAA can list both a GS and
 * a GDP. Its legacy delays array mirrors programs, and the airport-wide average can
 * belong to a different program, so take the figures only from the matching record.
 * @param {Record<string, any> | null | undefined} faaIndex
 * @param {Iterable<string>} hubCodes
 * @returns {Array<{hub:string, kind:'GS'|'GDP', label:string, reason:string, avgDelay:number|null, delayLabel:string, endTime:string}>}
 */
export function hubGroundPrograms(faaIndex, hubCodes) {
  const rows = [];
  for (const hub of new Set(hubCodes)) {
    const airport = faaIndex?.[hub];
    if (!airport) continue;
    const programs = Array.isArray(airport.programs) ? airport.programs : [];
    const delays = Array.isArray(airport.delays) ? airport.delays : [];
    for (const { kind, label, flag, types } of GROUND_PROGRAMS) {
      const matches = (p) => types.includes(normalizeFaaType(p?.type).trim());
      const program = programs.find(matches) ?? delays.find(matches);
      if (!program && airport[flag] !== true) continue;
      const raw = program?.avgDelay;
      const minutes = /^\d+$/.test(text(raw)) ? Number(raw) : raw;
      const avgDelay = Number.isSafeInteger(minutes) && minutes >= 0 ? minutes : null;
      rows.push({
        hub, kind, label, reason: text(program?.reason), avgDelay,
        delayLabel: delayLabel(avgDelay), endTime: text(program?.endTime),
      });
    }
  }
  return rows;
}

function zuluClock(date) {
  return date.toISOString().slice(11, 16).replace(':', '') + 'Z';
}

/** UTC date and time of a known feed timestamp, e.g. "30 DEC 0618Z". */
export function bulletinStamp(ms) {
  if (!Number.isFinite(ms)) return '';
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return '';
  const month = date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase();
  return `${String(date.getUTCDate()).padStart(2, '0')} ${month} ${zuluClock(date)}`;
}

/**
 * A dated end time can show the airport's actual weekday. A plan clock has no date.
 * Use the bulletin's season for that clock only when adjacent days agree across DST.
 * Empty local labels mean keep Zulu. Null means retain the original unparsed text.
 * @param {unknown} value
 * @param {string | null | undefined} timeZone IANA zone
 * @param {number | null} [referenceMs] Feed timestamp for an undated plan clock
 * @returns {{prefix: ''|'After'|'Until', zulu:string, local:string, shortLocal:string} | null}
 */
export function bulletinTime(value, timeZone, referenceMs = null) {
  const raw = text(value);
  const instant = programEndMs(raw);
  // Date.parse can silently roll e.g. February 30 into March.
  if (instant !== null && !new Date(raw.slice(0, 10)).toISOString().startsWith(raw.slice(0, 10))) return null;
  const clock = raw.match(/^(?:(after|until)\s+)?([01]\d|2[0-3]):?([0-5]\d)(Z)?$/i);
  // The plan's AFTER/UNTIL windows are UTC. Don't assign a zone to bare FAA fallback text.
  if (instant === null && !(clock && (clock[1] || clock[4]))) return null;
  const prefix = !clock?.[1] ? '' : clock[1].toLowerCase() === 'after' ? 'After' : 'Until';
  const zulu = clock ? clock[2] + clock[3] + 'Z' : zuluClock(new Date(instant));
  const utcOnly = { prefix, zulu, local: '', shortLocal: '' };
  if (!timeZone || (clock && !Number.isFinite(referenceMs))) return utcOnly;
  const ms = clock ? new Date(referenceMs).setUTCHours(+clock[2], +clock[3], 0, 0) : instant;
  try {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone, weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short',
    });
    const parts = (at) => Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
    const { weekday, hour, minute, dayPeriod, timeZoneName } = parts(ms);
    if (clock && [ms - 86400000, ms + 86400000].some((t) => parts(t).timeZoneName !== timeZoneName)) {
      return utcOnly;
    }
    const shortLocal = `${hour}:${minute} ${dayPeriod}`;
    return { prefix, zulu, shortLocal, local: `${clock ? '' : weekday + ' '}${shortLocal} ${timeZoneName}` };
  } catch {
    return utcOnly;
  }
}

/**
 * Separate today's airport programs, en route programs and the operations plan.
 * Only move a plan into a hub's thread when the airport is unambiguous. A notice
 * covering several facilities must remain one notice with all its links.
 * @param {{active?: object[], planned?: object[]}|null} nas
 * @param {Record<string, any>|null} faaIndex Current, freshness-filtered airport data
 * @param {string[]} hubCodes
 */
export function buildNasBulletin(nas, faaIndex, hubCodes) {
  const events = nasEventsRaw(nas, hubCodes);
  const programs = hubGroundPrograms(faaIndex, hubCodes);
  const paired = new Set();
  const seen = new Set();
  const parts = (s) => nasTextParts(s, seen);
  const hubs = hubCodes.map(hub => {
    const current = programs.filter(p => p.hub === hub);
    const plans = events.filter(e => e.source === 'terminal' && e.hubs.length === 1 &&
      e.hubs[0] === hub && e.title.startsWith(hub + ' '));
    return { hub, current, plans };
  }).filter(g => g.current.length || g.plans.length)
    .sort((a, b) => priority(a) - priority(b))
    .map(({ hub, current, plans }) => ({
      hub,
      current: current.map(p => ({ ...p, parts: parts(p.label) })),
      plans: plans.map(p => {
        paired.add(p);
        return { parts: parts(nasDisplayTitle(p.title.slice(hub.length + 1))), time: p.detailParts[1]?.text || '' };
      }),
    }));
  function priority(group) {
    if (group.current.some(p => p.kind === 'GS')) return 0;
    return group.current.length ? 1 : 2;
  }

  const rows = source => events.filter(e => e.source === source && !paired.has(e))
    .sort((a, b) => Number(b.tier === 'critical') - Number(a.tier === 'critical'))
    .map(e => ({
      ...e, parts: parts(nasDisplayTitle(e.title)),
      time: e.source === 'program' ? '' : e.detailParts[1]?.text || '',
    }));
  return { hubs, active: rows('program'), airports: rows('terminal'), enroute: rows('enroute') };
}
