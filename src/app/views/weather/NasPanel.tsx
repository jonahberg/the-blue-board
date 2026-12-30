/** The airport feed and NAS plan age independently. Only a current program
 * can say "In effect". A forecast keeps its own wording and time window. */
import { ArrowRightLeft, History } from 'lucide-react';
import { useMemo, useState } from 'react';

import { faaStatusAsOfLine } from '@/lib/faa-freshness.js';
import { HUB_TZ } from '@/lib/hubTz.js';
import { buildNasBulletin, bulletinStamp, bulletinTime } from '@/lib/nas-bulletin.js';
import { HUB_NAMES, WX_HUBS } from '@/lib/weather-cards.js';
import { cn } from '@/lib/utils';
import type { NasData } from '../../data/types';
import { HubStatusLink } from '../../features/EntityLinks';
import { useWeatherOptional } from '../../state/weather';
import { NasText } from './NasTerm';

type Bulletin = ReturnType<typeof buildNasBulletin>;
type Hub = Bulletin['hubs'][number];
type Row = Bulletin['airports'][number];
type Stamp = number | null;

const TAG_ROW = '-ml-3 flex flex-wrap gap-x-1.5 pointer-fine:md:ml-1 pointer-fine:md:inline-flex';
const HUB_TAG = 'inline-flex min-h-11 min-w-11 items-center justify-center font-mono pointer-fine:md:min-h-0 pointer-fine:md:min-w-0';

function HubEvent({ parts, time, zone, asOf, kind, reason, delayLabel }: {
  parts: { text: string; explanation?: string }[];
  time: string; zone: string; asOf: Stamp; kind?: 'GS' | 'GDP'; reason?: string; delayLabel?: string;
}) {
  const clock = bulletinTime(time, zone, asOf);
  const tone = !kind ? 'text-muted-foreground' : kind === 'GS' ? 'text-destructive' : 'text-bb-warn';
  return (
    <li className="relative min-w-0 pb-3 pl-5 last:pb-0 not-last:after:absolute not-last:after:top-3 not-last:after:-bottom-1 not-last:after:left-1 not-last:after:border-l not-last:after:border-dashed">
      <span aria-hidden="true" className={cn('absolute top-1 left-0 size-2 rounded-full border border-current', tone, kind && 'bg-current')} />
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span className={cn('min-w-16 text-[11px] font-semibold tracking-wider uppercase', tone)}>{kind ? 'In effect' : 'Outlook'}</span>
        {time && <span>{clock?.prefix || (kind ? 'Until' : '')} <span className="font-mono font-medium text-foreground">{clock?.zulu || time}</span></span>}
        {clock?.local && <span className="border-l pl-3">{clock.local}</span>}
      </div>
      <p className="mt-0.5 text-sm leading-snug wrap-anywhere">
        <NasText parts={parts} />
        {reason && <> · {reason}</>}
        {delayLabel && <> · <span className={cn('font-semibold tabular-nums', tone)}>{delayLabel}</span></>}
      </p>
    </li>
  );
}

function HubThread({ group, faaAt, nasAt }: { group: Hub; faaAt: Stamp; nasAt: Stamp }) {
  const zone = HUB_TZ[group.hub as keyof typeof HUB_TZ];
  return (
    <section className="grid gap-x-3 border-b px-3 py-2 @lg:grid-cols-[7rem_minmax(0,1fr)] @lg:py-4">
      <h4 className="flex items-baseline gap-x-2 @lg:block">
        <HubStatusLink code={group.hub} kind="weather" hit="none" className={cn(HUB_TAG, 'text-lg font-bold @lg:text-xl')} />
        <span className="text-xs text-muted-foreground @lg:block">{HUB_NAMES[group.hub]}</span>
      </h4>
      <ul className="min-w-0">
        {group.current.map(p => <HubEvent key={p.kind} {...p} zone={zone} time={p.endTime} asOf={faaAt} />)}
        {group.plans.map((p, i) => <HubEvent key={i} {...p} zone={zone} asOf={nasAt} />)}
      </ul>
    </section>
  );
}

function Notice({ row, zone, asOf }: { row: Row; zone: string; asOf: Stamp }) {
  const clock = bulletinTime(row.time, zone, asOf);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 px-3 py-1.5 text-xs leading-relaxed odd:bg-card">
      <div className="min-w-0 wrap-anywhere">
        {row.tier === 'critical' && <strong className="text-destructive">Critical</strong>}
        <p>
          <NasText parts={row.parts} />
          {row.hubs.length > 0 && (
            <span data-link-row="" className={TAG_ROW}>
              {row.hubs.map(hub => <HubStatusLink key={hub} code={hub} kind="weather" hit="none" className={HUB_TAG} />)}
            </span>
          )}
        </p>
        {row.source === 'program' && row.detailParts.length > 0 && (
          <p className="text-muted-foreground">
            {row.detailParts.map((part, index) => (
              <span key={index}>
                {index > 0 && ' · '}
                {part.kind === 'delay' ? <span className="font-mono text-bb-warn">avg {part.text}</span> : part.text}
              </span>
            ))}
          </p>
        )}
      </div>
      {row.time && (
        <span className="max-w-28 self-center text-right text-[11px] wrap-anywhere text-muted-foreground">
          {clock?.prefix && <span className="block @sm:inline">{clock.prefix} </span>}
          <span className="font-mono text-xs">{clock?.shortLocal || clock?.zulu || row.time}</span>
        </span>
      )}
    </li>
  );
}

export function NasPanel({ nas }: { nas: NasData | null }) {
  const weather = useWeatherOptional();
  const [local, setLocal] = useState(false);
  const localZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const payload = weather?.nasStale ? null : nas;
  const airports = weather?.faaStale ? null : weather?.faaIndex ?? null;
  const faaAt = weather?.faaAsOf ?? null;
  const nasAt = weather?.nasAsOf ?? null;
  const bulletin = useMemo(() => buildNasBulletin(
    payload as { active: object[]; planned: object[] } | null, airports, WX_HUBS,
  ), [payload, airports]);
  const asOfLine = weather ? faaStatusAsOfLine({
    faaAsOf: faaAt, faaStale: weather.faaStale, nasAsOf: nasAt, nasStale: weather.nasStale,
  }) : null;
  const { hubs, active, airports: terminal, enroute } = bulletin;
  if (!hubs.length && !active.length && !terminal.length && !enroute.length && !asOfLine) return null;
  const stamp = bulletinStamp(payload && nasAt != null ? nasAt : airports ? faaAt : null);
  const firstTimed = [terminal, enroute].find(rows =>
    rows.some(row => bulletinTime(row.time, localZone, nasAt)?.shortLocal));
  const sections = [
    { label: 'En route programs', rows: active },
    { label: hubs.length ? 'Other airports' : 'Airports', rows: terminal },
    { label: 'En route', rows: enroute },
  ];

  return (
    <section id="nas-section" aria-labelledby="nas-status-label" className="@container scroll-mt-4 overflow-hidden rounded-lg border bg-card/40">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b px-3 py-2.5">
        <h3 id="nas-status-label" className="text-xs font-semibold tracking-wider uppercase">NAS Status</h3>
        {stamp && <span className="text-[11px] text-muted-foreground">Checked <span className="font-mono">{stamp}</span></span>}
      </header>
      {asOfLine && <p className="flex items-start gap-1.5 px-3 py-2 text-xs text-bb-warn">
        <History aria-hidden="true" className="mt-px size-3 shrink-0" />{asOfLine}
      </p>}
      {hubs.map(group => <HubThread key={group.hub} group={group} faaAt={faaAt} nasAt={nasAt} />)}
      {sections.map(({ label, rows }) => rows.length > 0 && (
        <section key={label}>
          <div className="flex min-h-9 flex-wrap items-center gap-x-2 px-3">
            <h4 className="text-[11px] font-semibold tracking-wider uppercase">
              {label}{rows !== active && <span className="font-medium text-muted-foreground"> · Planned</span>}
            </h4>
            <div className="h-px flex-1 bg-border" />
            {rows === firstTimed && (
              <button type="button" onClick={() => setLocal(v => !v)}
                aria-label={local ? 'Show planned times in Zulu' : 'Show planned times in my time zone'}
                className="inline-flex min-h-11 min-w-11 items-center gap-1.5 text-xs font-medium text-primary hover:underline pointer-fine:md:min-h-7">
                <ArrowRightLeft aria-hidden="true" className="size-3.5" />{local ? 'My time' : 'Zulu'}
              </button>
            )}
          </div>
          <ul>{rows.map((row, i) => <Notice key={row.title + i} row={row} zone={firstTimed && local ? localZone : ''} asOf={nasAt} />)}</ul>
        </section>
      ))}
      {nas?.advisoryUrl && (
        <footer className="flex flex-wrap items-center justify-between gap-x-2 border-t px-3 text-xs text-muted-foreground">
          <a href={nas.advisoryUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">
            View full ATCSCC advisory →
          </a>
          <span className="py-1">{firstTimed && local ? localZone.replaceAll('_', ' ') : 'Z = UTC'}</span>
        </footer>
      )}
    </section>
  );
}

export default NasPanel;
