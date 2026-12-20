import { Suspense, useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { ErrorBoundary } from '../shell/ErrorBoundary';

type Props = { open: boolean; onDismiss: () => void; children: ReactNode };

// React remembers a rejected lazy import, so only a full reload can retry it.
// Reuse the watch panel's sheet controls, which are already in the initial bundle.
function MissingPanel({ onDismiss }: Pick<Props, 'onDismiss'>) {
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  useEffect(() => {
    const sync = () => setOffline(navigator.onLine === false);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);
  return (
    <Sheet open onOpenChange={(next) => { if (!next) onDismiss(); }}>
      <SheetContent side="bottom" showCloseButton={false} className="pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto w-full max-w-md">
          <SheetHeader>
            <SheetTitle>Couldn’t load this panel</SheetTitle>
            <SheetDescription>
              {offline ? 'You’re offline. Reconnect and reload to try again.' : 'Reload the board to try again.'}
            </SheetDescription>
          </SheetHeader>
          <div className="flex gap-2 px-4">
            <Button className="min-h-11" variant="outline" onClick={onDismiss}>Dismiss</Button>
            <Button className="min-h-11" disabled={offline} onClick={() => window.location.reload()}>Reload page</Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * Defer the import until first use. Keep the dialog mounted after that so its
 * close animation, focus return, URL cleanup and in-flight work still run.
 * A slow chunk must never hide a different dialog that's already on screen.
 */
export default function AfterFirstOpen({ open, onDismiss, children }: Props) {
  const [visited, setVisited] = useState(false);
  useEffect(() => {
    if (open) setVisited(true);
  }, [open]);
  if (!open && !visited) return null;
  return (
    <ErrorBoundary
      scope="The overlays"
      quiet
      chunkFallback={open ? <MissingPanel onDismiss={onDismiss} /> : null}
    >
      <Suspense fallback={null}>{children}</Suspense>
    </ErrorBoundary>
  );
}
