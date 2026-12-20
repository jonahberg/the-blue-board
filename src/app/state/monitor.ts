import { createContext } from 'react';
import type { useOpsMonitor } from '../views/live/useOpsMonitor';

export type MonitorControls = ReturnType<typeof useOpsMonitor>;
export const MonitorContext = createContext<MonitorControls | null>(null);
