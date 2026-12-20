import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { useUi } from './ui';

type Alert = { key: string; id: string; message: string };
const Current = createContext<Alert | null>(null);
const Publish = createContext<(next: Alert | null) => void>(() => {});

export function TripAlertProvider({ children }: { children: ReactNode }) {
  const [alert, setAlert] = useState<Alert | null>(null);
  return <Publish.Provider value={setAlert}><Current.Provider value={alert}>{children}</Current.Provider></Publish.Provider>;
}

export const useTripAlert = () => useContext(Current);

// Only publish a change in the decision, never every tick of a countdown.
export function usePublishTripAlert(alert: Alert | null) {
  const publish = useContext(Publish);
  const { key, id, message } = alert ?? {};
  useEffect(() => {
    publish(key && id && message ? { key, id, message } : null);
  }, [key, id, message, publish]);
  useEffect(() => () => publish(null), [publish]);
}

export function TripBanner() {
  const alert = useTripAlert();
  const { tab, setTab, announce } = useUi();
  const [dismissed, dismiss] = useState('');
  const last = useRef('');
  useEffect(() => {
    if (!alert) {
      last.current = '';
      dismiss('');
    } else if (last.current !== alert.key) {
      last.current = alert.key;
      announce(alert.message);
    }
  }, [alert, announce]);
  if (!alert || dismissed === alert.key || tab === 'myflight') return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-bb-warn/10 px-3 text-xs">
      <button type="button" className="min-h-11 flex-1 py-1 text-left font-medium text-bb-warn"
        onClick={() => setTab('myflight', { scrollTo: alert.id })}>
        {alert.message} <span className="whitespace-nowrap underline underline-offset-2">View trip</span>
      </button>
      <button type="button" className="min-h-11 px-1" onClick={() => dismiss(alert.key)}>Dismiss</button>
    </div>
  );
}
