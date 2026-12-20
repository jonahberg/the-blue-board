import { faaFeedCurrent, FAA_STALE_AFTER_MS } from '@/lib/faa-freshness.js';
import {
  HUB_ORDER, ON_TIME_GRACE_MIN, hubChipNoFigure, hubHealthSeverity,
  hubOtpDescription, hubReadingAge, hubReadingDayOffset,
} from '@/lib/hub-health.js';
import { HUB_TZ } from '@/lib/hubTz.js';
import { hubProgramMarker } from '@/lib/ops-health.js';
import { cn } from '@/lib/utils';
import { SEV_TEXT, SeverityGlyph, type Severity } from '../../shell/Status';
import { useNow } from '../../state/hooks';
import { useIrops } from '../../state/irops';
import { useHubHealth } from '../../state/schedule';
import { useWeather } from '../../state/weather';

const clocks = new Map(HUB_ORDER.map((code) => [code, new Intl.DateTimeFormat('en-GB', {
  timeZone: (HUB_TZ as Record<string, string>)[code], hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})]));

const rateLabels = { green: 'Mostly on time', amber: 'Some delays', red: 'Mostly late' };
const missing = { 'no-board': 'No board', 'no-actuals': 'No actual times', 'too-few': 'Too few flights' };

type Props = { hub: string; onHub: (code: string) => void };

export function MonitorHubs({ hub, onHub }: Props) {
  const { hubs } = useHubHealth();
  const { data } = useIrops();
  const weather = useWeather();
  const now = useNow(5000);
  const current = faaFeedCurrent(weather) && weather.faaUnknownSince == null &&
    weather.faaAsOf !== null && now - weather.faaAsOf <= FAA_STALE_AFTER_MS;

  return (
    <section aria-label="Hub departures" className="flex h-full min-h-0 flex-col [container-type:size]">
      <div className="flex h-[clamp(2.75rem,8cqh,4.5rem)] shrink-0 items-center justify-between px-[4cqw]">
        <h2 className="text-[clamp(0.875rem,5cqw,1.5rem)] font-semibold tracking-tight">Hub departures</h2>
        <span className="text-[clamp(0.75rem,3.8cqw,1.125rem)] text-muted-foreground">
          On time · {ON_TIME_GRACE_MIN} min
        </span>
      </div>
      <ul className="grid min-h-0 flex-1 auto-rows-[minmax(max-content,1fr)] overflow-y-auto">
        {hubs.map(({ hub: code, otp, asOfMs, source }) => {
          const selected = code === hub;
          const program = current ? hubProgramMarker(weather.faaIndex, code) : null;
          const age = hubReadingAge(asOfMs, now);
          const yesterday = source === 'server' && hubReadingDayOffset(data?.hubMetrics?.[code]) === -1;
          const reason = otp === null ? hubChipNoFigure(data?.hubMetrics, code) : null;
          const band = otp === null ? null : hubHealthSeverity(otp);
          // A current ground stop still matters when the departure board is old or incomplete.
          const qualifier = otp === null ? '' : yesterday ? 'Yesterday' : !age ? 'Undated' : age.stale ? 'Stale' : '';
          const severity = (program?.severity ?? (!qualifier && current ? band : null)) as Severity | null;
          const status = program?.label ?? (!current ? 'FAA unavailable'
            : reason ? missing[reason.reason] : band ? rateLabels[band] : 'No reading yet');
          const local = clocks.get(code)?.format(now);
          const description = reason?.text ?? hubOtpDescription(otp, yesterday ? -1 : 0);
          const action = selected ? 'Show all hubs' : 'Filter map to ' + code;

          return (
            <li key={code} className="flex">
              <button type="button" aria-pressed={selected} onClick={() => onHub(selected ? '' : code)}
                aria-label={[code, local + ' local', status, qualifier, description, action].filter(Boolean).join(' · ')}
                title={[description, age?.label, action].filter(Boolean).join(' · ')}
                className={cn(
                  'grid min-h-11 w-full grid-cols-[auto_1fr_auto] items-center gap-x-[3cqw] border-t px-[4cqw] text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-fine:min-h-10',
                  selected && 'bg-primary/10 shadow-[inset_3px_0_0_var(--primary)]',
                )}>
                <span className="flex flex-col gap-0.5 font-mono leading-none tabular-nums">
                  <span className="text-[clamp(1.125rem,min(7cqw,4.8cqh),2.125rem)] font-semibold">{code}</span>
                  <span className="text-[clamp(0.6875rem,3.8cqw,1.125rem)] text-muted-foreground">
                    {local}
                  </span>
                </span>
                <span className={cn('flex items-center gap-[1.8cqw] text-[clamp(0.8125rem,4.5cqw,1.375rem)] leading-tight font-medium',
                  severity ? SEV_TEXT[severity] : 'text-muted-foreground')}>
                  <SeverityGlyph severity={severity} program={program?.marker} />
                  <span>{status}</span>
                </span>
                <span className="flex flex-col gap-0.5 text-right leading-none">
                  <span className={cn('font-mono text-[clamp(1.125rem,min(7cqw,4.8cqh),2.125rem)] font-semibold tabular-nums',
                    (qualifier || !band) && 'text-muted-foreground')}>
                    {otp === null ? reason?.label ?? '—' : otp + '%'}
                  </span>
                  {qualifier && <span className="text-[clamp(0.6875rem,3.8cqw,1.125rem)] text-muted-foreground">{qualifier}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
