import { timeStore } from '../../stores/time.svelte';

/** Only the owning pointer can alter playback. Restore it if the strip or page goes away. */
export function timeScrub(node: HTMLElement, enabled: boolean) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let pointer: number | null = null;

  function stop() {
    if (pointer == null) return;
    const id = pointer;
    pointer = null;
    timeStore.stopMouseScrub();
    if (node.hasPointerCapture(id)) node.releasePointerCapture(id);
  }

  function move(event: PointerEvent) {
    if (event.pointerId !== pointer) return;
    const { left, width } = node.getBoundingClientRect();
    if (!width || !timeStore.scrubActive) { stop(); return; }
    const offset = 2 * (event.clientX - left) / width - 1;
    timeStore.updateMouseScrub(Math.max(-1, Math.min(1, offset)));
  }

  function end(event: PointerEvent) {
    if (event.pointerId === pointer) stop();
  }

  node.addEventListener('pointerdown', event => {
    if (!enabled || document.hidden || pointer != null || timeStore.scrubActive || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    try { node.setPointerCapture(event.pointerId); } catch { return; }
    pointer = event.pointerId;
    timeStore.startMouseScrub();
    move(event);
  }, options);
  node.addEventListener('pointermove', move, options);
  node.addEventListener('pointerup', end, options);
  node.addEventListener('pointercancel', end, options);
  node.addEventListener('lostpointercapture', end, options);
  window.addEventListener('blur', stop, options);
  window.addEventListener('pagehide', stop, options);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); }, options);

  return {
    update(active: boolean) {
      enabled = active;
      if (!enabled) stop();
    },
    destroy() {
      listeners.abort();
      stop();
    },
  };
}
