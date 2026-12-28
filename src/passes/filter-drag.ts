import type { uiStore } from '../stores/ui.svelte';

/** Defer rescanning only during a captured chart drag. A detached canvas
 * may never receive pointerup, so its owner also calls the returned stop. */
export function beginFilterDrag(
  node: HTMLCanvasElement, press: PointerEvent, ui: typeof uiStore,
  move: (event: PointerEvent) => void, release: () => void,
) {
  if (!press.isPrimary || press.button !== 0 || document.hidden || ui.passFilterInteracting) return null;
  const id = press.pointerId;
  try { node.setPointerCapture(id); } catch { return null; }
  press.preventDefault();
  ui.passFilterInteracting = true;
  const listeners = new AbortController();
  const options = { signal: listeners.signal };

  function stop() {
    if (listeners.signal.aborted) return;
    listeners.abort();
    if (node.hasPointerCapture(id)) node.releasePointerCapture(id);
    ui.passFilterInteracting = false;
    release();
    ui.onFilterInteractionEnd?.();
  }
  function end(event: PointerEvent) {
    if (event.pointerId === id) stop();
  }
  node.addEventListener('pointermove', event => { if (event.pointerId === id) move(event); }, options);
  node.addEventListener('pointerup', end, options);
  node.addEventListener('pointercancel', end, options);
  node.addEventListener('lostpointercapture', end, options);
  window.addEventListener('blur', stop, options);
  window.addEventListener('pagehide', stop, options);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); }, options);
  return stop;
}
