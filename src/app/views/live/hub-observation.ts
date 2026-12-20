import { metarObservedPart } from '@/lib/metar-category.js';
import { CAT_COLORS, hasRenderableMetarData } from '@/lib/metar-explain.js';
import { UNKNOWN_CAT_COLOR, WX_HUBS, resolveWeather } from '@/lib/weather-cards.js';
import type { MetarRecord } from '../../data/types';

type StationReport = MetarRecord & { obsTime?: number };

// The normalized AWC record retains obsTime (Unix seconds). Neither the cache
// timestamp nor the last dashboard refresh tells us when the weather was observed.
function observedAt(record: StationReport, now: number) {
  const epoch = Number(record.obsTime) * 1000;
  if (epoch > 0) return epoch <= now ? epoch : null;
  const stamp = record.rawOb?.match(/\b(\d{2})(\d{2})(\d{2})Z\b/);
  if (!stamp) return null;
  const [, day, hour, minute] = stamp.map(Number);
  if (!day || day > 31 || hour > 23 || minute > 59) return null;
  const date = new Date(now);
  // At the start of a month, yesterday can have a higher day number than today.
  const month = date.getUTCMonth() - Number(date.getUTCDate() === 1 && day >= 28);
  const utc = new Date(Date.UTC(date.getUTCFullYear(), month, day, hour, minute));
  return utc.getUTCDate() === day && utc.getTime() <= now ? utc.getTime() : null;
}

export function observation(record: StationReport | undefined, now: number) {
  if (!record || !hasRenderableMetarData(record)) return null;
  const observed = { ...record, rawOb: metarObservedPart(record.rawOb) };
  const { cat, catColor } = resolveWeather(observed);
  const time = observedAt(observed, now);
  return {
    cat, catColor, time, observed, raw: record.rawOb,
    // Same three-hour observation limit as the network brief.
    stale: record.stale || (time !== null && now - time > 3 * 60 * 60_000),
  };
}

type MapCondition = {
  category: 'VFR' | 'MVFR' | 'IFR' | 'LIFR' | 'Stale' | '—';
  color: string;
};

// The map only needs a label and a colour. Keep raw reports and unrecognised
// provider values out of the marker markup, including undated readings.
export function mapConditions(
  metarByHub: Record<string, StationReport> | null | undefined,
  now: number,
): Record<string, MapCondition> {
  const result: Record<string, MapCondition> = {};
  for (const code of WX_HUBS) {
    const report = observation(metarByHub?.[code], now);
    const cat = report?.cat;
    if (report?.stale) {
      result[code] = { category: 'Stale', color: UNKNOWN_CAT_COLOR };
    } else if (report && report.time !== null &&
      (cat === 'VFR' || cat === 'MVFR' || cat === 'IFR' || cat === 'LIFR')) {
      result[code] = { category: cat, color: CAT_COLORS[cat] };
    } else {
      result[code] = { category: '—', color: UNKNOWN_CAT_COLOR };
    }
  }
  return result;
}
