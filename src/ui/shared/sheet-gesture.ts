/** One pointer owns a sheet gesture. A cancellation must never navigate. */
export class SheetGesture {
  private owner: {
    id: number; x: number; y: number; travelled: boolean;
    handle: HTMLElement; listeners: AbortController;
  } | null = null;
  private tap: number | null = null;

  constructor(private onRelease: () => void) {}

  begin(e: PointerEvent) {
    if (this.owner || e.button || !e.isPrimary) return false;
    this.tap = null;
    const handle = e.currentTarget as HTMLElement;
    // The touch can already be over when the browser delivers pointerdown.
    try { handle.setPointerCapture(e.pointerId); } catch { return false; }
    const listeners = new AbortController();
    this.owner = { id: e.pointerId, x: e.clientX, y: e.clientY, travelled: false, handle, listeners };
    // A release in a rotated viewport no longer shares the press's coordinates.
    const cancel = () => this.cancel();
    const options = { signal: listeners.signal };
    window.addEventListener('resize', cancel, options);
    window.addEventListener('blur', cancel, options);
    window.addEventListener('pagehide', cancel, options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); }, options);
    return true;
  }

  move(e: PointerEvent) {
    const owner = this.owner;
    if (!owner || e.pointerId !== owner.id) return null;
    const dy = e.clientY - owner.y;
    if (Math.abs(dy) > 6 || Math.abs(e.clientX - owner.x) > 6) owner.travelled = true;
    return owner.travelled ? dy : 0;
  }

  end(e: PointerEvent, height: number, expanded: boolean) {
    const dy = this.move(e);
    if (dy === null || !this.owner) return null;
    if (!this.owner.travelled) this.tap = e.pointerId;
    this.release();
    if (!expanded && dy <= -36) return 'expand';
    if (expanded && dy >= 44) return 'collapse';
    if (!expanded && dy > Math.max(52, height * 0.3)) return 'close';
    return 'stay';
  }

  cancel(id?: number) {
    if (!this.owner || (id !== undefined && this.owner.id !== id)) return false;
    this.release();
    return true;
  }

  private release() {
    const { handle, id, listeners } = this.owner!;
    this.owner = null;
    listeners.abort();
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    this.onRelease();
  }

  // Captured drags can also produce clicks. Only a completed tap may toggle.
  acceptsClick(detail: number, pointerId?: number) {
    if (detail === 0) return true;
    if (this.tap === null || (pointerId !== undefined && pointerId !== this.tap)) return false;
    this.tap = null;
    return true;
  }
}
