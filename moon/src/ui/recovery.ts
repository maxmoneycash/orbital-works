import { markIntroSeen } from './intro';

/** Another reset this soon (ms) after a reload means that reloading does not help. */
const TOO_SOON = 60_000;
const PATIENCE = 8_000;
const UNTIL_RELOAD = 600_000;

interface App {
  /** False while the intro or the first camera move still has the screen. */
  readonly isRevealed: boolean;
  toast(message: string, ms?: number): void;
  viewUrl(): string;
}

/**
 * The browser may take the graphics context away, for example after a driver reset or when a phone is
 * short of memory. The ground, the sky and the ridge shadows are drawn once and kept on the graphics
 * chip, so they are gone even when the context returns. The page then reloads into the same view.
 */
export function recoverFromContextLoss(canvas: HTMLCanvasElement, app: App) {
  let timer = 0;
  canvas.addEventListener('webglcontextlost', () => {
    // Without its context the canvas is painted white.
    canvas.style.visibility = 'hidden';
    app.toast('The graphics were interrupted. Restoring the view.', UNTIL_RELOAD);
    timer = window.setTimeout(() => app.toast('The graphics did not come back. Reload the page to continue.', UNTIL_RELOAD), PATIENCE);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    window.clearTimeout(timer);
    const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (entry?.type === 'reload' && performance.now() < TOO_SOON) {
      app.toast('The graphics keep being interrupted. Reload the page to try again.', UNTIL_RELOAD);
      return;
    }
    markIntroSeen();
    // Until then the address still holds the link the visitor came with.
    if (app.isRevealed) window.history.replaceState(null, '', app.viewUrl());
    window.location.reload();
  });
}
