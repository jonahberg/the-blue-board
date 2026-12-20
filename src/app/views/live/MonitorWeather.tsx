import { useMemo } from 'react';

import { hubStatusLink } from '@/lib/hub-link.js';
import { metarObservedPart } from '@/lib/metar-category.js';
import { hasRenderableMetarData, parseMetarQuick } from '@/lib/metar-explain.js';
import { HUB_NAMES, HUB_STATIONS, WX_HUBS, resolveWeather } from '@/lib/weather-cards.js';
import type { MetarRecord } from '../../data/types';
import { DashLink } from '../../features/DashLink';
import { useNow } from '../../state/hooks';
import { usePrefs } from '../../state/prefs';
import { useWeather } from '../../state/weather';

// The normalized AWC record retains obsTime (Unix seconds). Neither the cache
// timestamp nor the last dashboard refresh tells us when the weather was observed.
function observedAt(record: MetarRecord & { obsTime?: number }, now: number) {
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

function observation(record: MetarRecord | undefined, now: number) {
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

export function MonitorWeather({ hub, onHub }: { hub: string; onHub: (code: string) => void }) {
  const { homeAirport } = usePrefs();
  const { metarByHub, loading, metarFailed } = useWeather();
  const now = useNow(60_000);
  const selected = WX_HUBS.includes(hub) ? hub : WX_HUBS.includes(homeAirport) ? homeAirport : 'ORD';
  const reports = useMemo(() => new Map(WX_HUBS.map((code) =>
    [code, observation(metarByHub[code], now)] as const,
  )), [metarByHub, now]);
  const report = reports.get(selected);
  const metrics = report && parseMetarQuick(report.observed);
  const link = hubStatusLink(selected, 'weather');

  return (
    <section aria-label="Hub weather" className="h-full min-h-0 overflow-y-auto overscroll-contain p-3 [container-type:inline-size]">
      <div role="group" aria-label="Hub flight categories" className="grid grid-cols-3 gap-1.5">
        {WX_HUBS.map((code) => {
          const reading = reports.get(code);
          const known = reading && reading.cat !== 'UNK';
          return (
            <button
              key={code}
              type="button"
              aria-label={[code, known ? reading.cat : 'Unavailable', reading?.stale && 'Stale'].filter(Boolean).join(' ')}
              aria-pressed={selected === code}
              onClick={() => onHub(code)}
              className="flex min-h-11 flex-col items-center justify-center rounded-md border py-0.5 font-mono leading-tight hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/10"
            >
              <span className="flex items-center gap-1.5 text-[clamp(1rem,5.5cqw,1.5rem)] font-semibold">
                {code}
                {known && <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: reading.catColor }} />}
              </span>
              <span className="text-[clamp(0.75rem,4cqw,1.125rem)]">
                {known ? reading.cat : '—'}
                {reading?.stale && <span className="font-sans font-semibold text-bb-warn"> Stale</span>}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex items-baseline gap-2">
        <h2 className="font-mono text-[clamp(1.125rem,6cqw,1.75rem)] font-semibold">{HUB_STATIONS[selected]}</h2>
        <span className="text-[clamp(0.875rem,4.5cqw,1.25rem)]">{HUB_NAMES[selected]}</span>
      </div>
      {report && metrics ? (
        <>
          <p className="text-[clamp(0.75rem,4cqw,1.125rem)] tabular-nums text-muted-foreground">
            {report.stale && <strong className="text-bb-warn">Stale report · </strong>}
            {report.time === null ? 'Observation time unavailable' : (
              <>Observed {new Date(report.time).toISOString().slice(11, 16)}Z · {Math.floor((now - report.time) / 60_000)} min ago</>
            )}
          </p>
          <h3 className="mt-3 text-[clamp(0.75rem,4cqw,1.125rem)] font-semibold">Raw METAR</h3>
          {report.raw ? (
            <pre className="mt-1 cursor-text select-text font-mono text-[clamp(0.875rem,4.5cqw,1.25rem)] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{report.raw}</pre>
          ) : <p className="text-sm text-muted-foreground">Raw report unavailable.</p>}
          <dl className="mt-3 divide-y border-y">
            {[
              ['Wind', metrics.wind], ['Visibility', metrics.vis],
              ['Ceiling', metrics.clouds], ['Temperature', metrics.temp],
            ].map(([label, value]) => (
              <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-2 py-1.5">
                <dt className="text-[clamp(0.75rem,4cqw,1.125rem)] text-muted-foreground">{label}</dt>
                <dd className="font-mono text-[clamp(0.875rem,4.5cqw,1.25rem)] tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">
          {loading && !metarFailed ? 'Loading observation…' : 'METAR unavailable for this station.'}
        </p>
      )}
      {link && (
        <DashLink href={link.href} tone="identity" hit="inline" className="gap-1 py-3 text-[clamp(0.875rem,4.5cqw,1.25rem)] font-medium">
          Full weather for {selected} <span aria-hidden="true">→</span>
        </DashLink>
      )}
    </section>
  );
}
