import { ArrowRight, TriangleAlert, X } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { useUi } from './ui';

type Alert = {
  key: string; id: string; message: string;
  urgent?: boolean; backupId?: string; gapMin?: number | null; onward?: string;
};
const Current = createContext<Alert | null>(null);
// A dismissed warning still suppresses promotional prompts while the risk persists.
// Only the visible warning takes the place of the planning controls.
const Visible = createContext<Alert | null>(null);
const Dismiss = createContext<(key: string) => void>(() => {});
const Publish = createContext<(next: Alert | null) => void>(() => {});

export function TripAlertProvider({ children }: { children: ReactNode }) {
  const [alert, setAlert] = useState<Alert | null>(null);
  const [dismissed, dismiss] = useState('');
  useEffect(() => { if (!alert) dismiss(''); }, [alert]);
  return (
    <Publish.Provider value={setAlert}>
      <Current.Provider value={alert}>
        <Dismiss.Provider value={dismiss}>
          <Visible.Provider value={alert?.key === dismissed ? null : alert}>{children}</Visible.Provider>
        </Dismiss.Provider>
      </Current.Provider>
    </Publish.Provider>
  );
}

export const useVisibleTripAlert = () => useContext(Visible);
export const useTripAlert = () => useContext(Current);

// Only publish a change in the decision, never every tick of a countdown.
export function usePublishTripAlert(alert: Alert | null) {
  const publish = useContext(Publish);
  const { key, id, message, urgent, backupId, gapMin, onward } = alert ?? {};
  useEffect(() => {
    publish(key && id && message ? { key, id, message, urgent, backupId, gapMin, onward } : null);
  }, [key, id, message, urgent, backupId, gapMin, onward, publish]);
  useEffect(() => () => publish(null), [publish]);
}

// This is the full gate-to-gate interval, never a boarding countdown.
function interval({ gapMin, onward }: Alert) {
  if (!onward || gapMin == null || !Number.isFinite(gapMin)) return '';
  if (gapMin < 0) return onward + ' due out ' + Math.abs(gapMin) + ' min before arrival';
  if (gapMin === 0) return 'No gap before ' + onward;
  return onward + ' · ' + gapMin + ' min layover';
}

export function TripBanner() {
  const alert = useVisibleTripAlert();
  const { tab, setTab, announce } = useUi();
  const dismiss = useContext(Dismiss);
  const last = useRef('');
  useEffect(() => {
    if (!alert) {
      last.current = '';
    } else if (last.current !== alert.key) {
      last.current = alert.key;
      announce([alert.message, interval(alert)].filter(Boolean).join('. '));
    }
  }, [alert, announce]);
  if (!alert || tab === 'myflight') return null;
  const time = interval(alert);
  const tone = alert.urgent ? 'border-l-destructive bg-destructive/10' : 'border-l-bb-warn bg-bb-warn/10';
  return (
    <div className={'flex shrink-0 items-center border-b border-l-4 pl-2 text-xs sm:pl-4 ' + tone}>
      <button type="button" className="group flex min-h-11 min-w-0 flex-1 items-center gap-2 py-1 text-left sm:gap-3"
        onClick={() => setTab('myflight', { scrollTo: alert.backupId ?? alert.id })}>
        <TriangleAlert aria-hidden="true" className={'hidden size-4 shrink-0 sm:block ' +
          (alert.urgent ? 'text-destructive' : 'text-bb-warn')} />
        <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-3">
          <span className="font-semibold">{alert.message}</span>
          {time && <span className="tabular-nums">{time}</span>}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-foreground px-2 py-1.5 font-semibold text-background group-hover:bg-foreground/90 sm:px-3">
          {alert.backupId ? 'See backups' : 'View trip'}
          <ArrowRight className="hidden size-3.5 sm:block" aria-hidden="true" />
        </span>
      </button>
      <button type="button" className="grid size-11 shrink-0 place-items-center" aria-label="Dismiss connection alert" onClick={() => dismiss(alert.key)}>
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}
