/** A sideways drag rotates a model. Let the sheet keep its vertical scroll.
 * A second finger or an interruption cancels the pending pick. */
export function spacecraftGesture(canvas: HTMLCanvasElement, signal: AbortSignal, actions: {
  turn: (dx: number, dy: number) => void;
  tap: (event: PointerEvent) => void;
  hover: (event: PointerEvent | null) => void;
}) {
  const options = { signal };
  let drag: { id: number; x: number; y: number; moved: boolean } | null = null;
  function cancel() {
    const id = drag?.id;
    drag = null;
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    actions.hover(null);
  }
  function moved(e: PointerEvent) {
    return drag && (drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > (e.pointerType === 'touch' ? 6 : 3));
  }
  canvas.addEventListener('pointerdown', e => {
    if (drag) { cancel(); return; }
    if (e.button !== 0 || !e.isPrimary) return;
    try { canvas.setPointerCapture(e.pointerId); } catch { return; }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  }, options);
  canvas.addEventListener('pointermove', e => {
    if (!drag) {
      if (e.pointerType !== 'touch' && !e.buttons) actions.hover(e);
      return;
    }
    if (drag.id !== e.pointerId || !moved(e)) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && e.pointerType === 'touch' && Math.abs(dy) > Math.abs(dx)) { cancel(); return; }
    drag.moved = true;
    drag.x = e.clientX;
    drag.y = e.clientY;
    actions.hover(null);
    actions.turn(dx, dy);
  }, options);
  canvas.addEventListener('pointerup', e => {
    if (e.pointerId !== drag?.id) return;
    if (!moved(e)) actions.tap(e);
    drag = null;
  }, options);
  function interrupted(e: PointerEvent) {
    if (e.pointerId === drag?.id) cancel();
  }
  canvas.addEventListener('pointercancel', interrupted, options);
  canvas.addEventListener('lostpointercapture', interrupted, options);
  canvas.addEventListener('pointerleave', () => actions.hover(null), options);
  window.addEventListener('pointerdown', e => {
    if (drag && drag.id !== e.pointerId) cancel();
  }, options);
  window.addEventListener('blur', cancel, options);
  window.addEventListener('pagehide', cancel, options);
  window.addEventListener('resize', cancel, options);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); }, options);
  signal.addEventListener('abort', cancel, { once: true });
}
