/**
 * The dashboard is one React root: without a boundary, a single throwing render or effect
 * unmounts the whole island and leaves the visitor on a black page (the v1.8.0 map-focus crash,
 * Sep 26 2026). Each tab gets its own boundary so a broken view is contained to that tab, and
 * the whole dashboard gets an outer one so an overlay failure still leaves a way back.
 *
 * A script file that failed to load (a tab or overlay chunk gone after a new version went out, or
 * a network drop) is the one error a page load fixes and "Try again" never can, because React keeps
 * the failed load. For it, any boundary reloads the page once per tab session
 * (`reloadOnceForChunkError`, src/lib/chunk-reload.js), never while the browser says it is
 * offline; a second failure, or one while offline, gets the error screen.
 */

import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { isChunkLoadError, reloadOnceForChunkError } from '@/lib/chunk-reload.js';
import { safeSessionStorage } from '../state/storage';

type Props = {
  /** What broke, for the message: "This tab", "The dashboard". */
  scope: string;
  /**
   * The overlays' boundary: a script file that failed to load stays local instead of showing the error
   * screen, so one missing overlay does not take the dashboard down. Any other error goes on to
   * the boundary above, as it did before this boundary existed.
   */
  quiet?: boolean;
  /** A requested overlay can offer a way back if its module never arrives. */
  chunkFallback?: ReactNode;
  children: ReactNode;
};

type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Surfaces in the browser console (and any error tooling) instead of vanishing silently.
    console.error(`[ErrorBoundary] ${this.props.scope} crashed:`, error, info.componentStack);
    // Not while the browser says it is offline: the tab shows its error screen and the rest of the
    // page (the planes already on the map) stays.
    reloadOnceForChunkError(error, safeSessionStorage(), () => window.location.reload(), {
      offline: typeof navigator !== 'undefined' && navigator.onLine === false,
    });
  }

  private reset = () => this.setState({ error: null });

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.quiet) {
      if (isChunkLoadError(this.state.error)) return this.props.chunkFallback ?? null;
      throw this.state.error;
    }
    return (
      <div className="p-4">
        <Alert variant="destructive">
          <AlertTitle>{this.props.scope} hit an error</AlertTitle>
          <AlertDescription>
            <p>Something went wrong displaying this. Your watched flights and settings are safe.</p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="outline" onClick={this.reset}>
                Try again
              </Button>
              <Button size="sm" onClick={() => window.location.reload()}>
                Reload page
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      </div>
    );
  }
}
