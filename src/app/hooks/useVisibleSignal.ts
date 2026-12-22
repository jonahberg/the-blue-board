import { useCallback } from 'react';

import { trackSignal } from '@/lib/feature-events';
import { observeVisible } from '@/lib/observe-visible';

// React 19 detaches this callback ref on unmount, replacement or a changed
// label. A feed update that keeps the same element never restarts the timer.
export function useVisibleSignal(
  feature: Parameters<typeof trackSignal>[0],
  action: Parameters<typeof trackSignal>[1],
  surface: Parameters<typeof trackSignal>[2],
  enabled = true,
  delayMs = 1000,
) {
  return useCallback((node: Element | null) => {
    if (node && enabled) {
      return observeVisible(node, () => trackSignal(feature, action, surface), delayMs);
    }
  }, [feature, action, surface, enabled, delayMs]);
}
