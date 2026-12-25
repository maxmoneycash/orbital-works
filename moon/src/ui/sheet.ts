import { isSheetLayout, prefersReducedMotion } from './viewport';

export type SheetStop = 'peek' | 'half' | 'full';

const STOPS: SheetStop[] = ['peek', 'half', 'full'];
/** px/ms above which a flick decides the direction, whatever the distance. */
const FLICK = 0.45;
/** A finger that has rested for this long (ms) before it lets go does not flick. */
const RESTED = 90;
const PEEK_PX = 168;
/** A finger on the text means the sheet, or a scroll, once it has moved this far (px). */
const SLOP = 7;

export interface SheetEvents {
  /** The visible height of the open sheet changed, so the camera can re-centre the scene above it. */
  onResize(visiblePx: number): void;
  onDismiss(): void;
}

interface Drag {
  id: number;
  startY: number;
  /** How far down the sheet was when the drag began. */
  from: number;
  lastY: number;
  lastT: number;
  velocity: number;
  /** On the handle a press that goes nowhere is a tap; on the text there has always been a movement. */
  onHandle: boolean;
}

/**
 * Turns a side panel into a draggable bottom sheet on phones and portrait tablets. The panel keeps
 * its full height and is only translated, so dragging never re-flows its content; the part that is
 * off-screen is added as scroll padding once it settles.
 *
 * A finger moves the sheet by its text as well: always until it is fully open, and from then on only when it pulls
 * down a text that is at its top. A mouse has the wheel for the text, and selects words by dragging.
 */
export class BottomSheet {
  private stop: SheetStop = 'half';
  private open = false;
  private drag: Drag | null = null;
  /** Where a finger came down on the text, until it is clear what it wants. */
  private press: { x: number; y: number } | null = null;

  /** @param text the scrolling part of the panel */
  constructor(
    private panel: HTMLElement,
    private handle: HTMLElement,
    private text: HTMLElement,
    private events: SheetEvents,
  ) {
    handle.addEventListener('pointerdown', (e) => this.onDown(e));
    handle.addEventListener('pointermove', (e) => this.onMove(e));
    text.addEventListener('pointerdown', (e) => this.onPress(e));
    text.addEventListener('pointermove', (e) => (this.drag ? this.onMove(e) : this.onStray(e)));
    for (const surface of [handle, text]) {
      surface.addEventListener('pointerup', (e) => this.onUp(e));
      surface.addEventListener('pointercancel', (e) => this.onUp(e));
    }
    text.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false });
  }

  /** Opens at the last used stop unless one is given; closing resets it to half height. */
  setOpen(open: boolean, stop?: SheetStop) {
    if (open === this.open && !stop) return;
    this.open = open;
    this.stop = open ? (stop ?? this.stop) : 'half';
    this.settle();
  }

  /** Re-applies the current position, e.g. after a rotation or a resize. */
  settle() {
    // Whoever is still holding the sheet has lost it.
    this.letGo();
    if (!isSheetLayout()) {
      this.panel.style.removeProperty('--sheet-y');
      this.panel.style.removeProperty('--sheet-hidden');
      return;
    }
    // Leaves the fingers on the text to this class, see responsive.css.
    this.panel.classList.toggle('partial', this.stop !== 'full');
    const visible = this.open ? this.visibleAt(this.stop) : 0;
    const hidden = this.panel.offsetHeight - visible;
    this.panel.style.setProperty('--sheet-y', `${this.open ? hidden : this.panel.offsetHeight + 24}px`);
    this.panel.style.setProperty('--sheet-hidden', `${hidden}px`);
    // A closing sheet has nothing to report: another one may just have opened in its place.
    if (this.open) this.events.onResize(visible);
  }

  private visibleAt(stop: SheetStop): number {
    const full = this.panel.offsetHeight;
    if (stop === 'full') return full;
    if (stop === 'half') return Math.min(full, Math.round(window.innerHeight * 0.5));
    return Math.min(full, PEEK_PX);
  }

  private onDown(e: PointerEvent) {
    if (e.button !== 0 || !isSheetLayout() || this.drag || (e.target as HTMLElement).closest('button, a')) return;
    this.begin(e, this.handle);
  }

  private onPress(e: PointerEvent) {
    const counts = e.pointerType !== 'mouse' && e.isPrimary && isSheetLayout() && !this.drag;
    this.press = counts ? { x: e.clientX, y: e.clientY } : null;
  }

  /** A finger on the text moves, and it is not decided yet what for. */
  private onStray(e: PointerEvent) {
    const { press } = this;
    if (!press || !e.isPrimary || Math.hypot(e.clientX - press.x, e.clientY - press.y) < SLOP) return;
    if (this.wantsSheet(e, press)) this.begin(e, this.text);
    this.press = null;
  }

  private wantsSheet(at: { clientX: number; clientY: number }, press: { x: number; y: number }): boolean {
    const down = at.clientY - press.y;
    if (Math.abs(down) <= Math.abs(at.clientX - press.x)) return false;
    return this.stop !== 'full' || (down > 0 && this.text.scrollTop <= 0);
  }

  /** The browser scrolls the text unless told otherwise from the first movement on. */
  private onTouchMove(e: TouchEvent) {
    if (e.touches.length > 1 || !e.cancelable) return;
    if (this.drag || (this.press && this.wantsSheet(e.touches[0], this.press))) e.preventDefault();
  }

  private begin(e: PointerEvent, surface: HTMLElement) {
    // Captured, a drag that ends on a link does not press it.
    surface.setPointerCapture(e.pointerId);
    // It may still have been sliding, and stays where the finger has caught it.
    const from = this.panel.getBoundingClientRect().top + this.panel.offsetHeight - window.innerHeight;
    this.panel.style.setProperty('--sheet-y', `${from}px`);
    this.drag = {
      id: e.pointerId,
      startY: e.clientY,
      from,
      lastY: e.clientY,
      lastT: e.timeStamp,
      velocity: 0,
      onHandle: surface === this.handle,
    };
    this.panel.classList.add('dragging');
  }

  private onMove(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.velocity = d.velocity * 0.6 + ((e.clientY - d.lastY) / dt) * 0.4;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    this.panel.style.setProperty('--sheet-y', `${Math.max(0, d.from + e.clientY - d.startY)}px`);
  }

  private onUp(e: PointerEvent) {
    const d = this.drag;
    this.press = null;
    if (!d || e.pointerId !== d.id) return;
    this.letGo();
    // Taken away by the browser, for a pinch for instance: the sheet goes back to where it was.
    if (e.type === 'pointercancel') return this.settle();
    const stop = this.stopAfter(d, e);
    if (!stop) return this.events.onDismiss();
    // A finger could not scroll back to the beginning at the new height.
    if (this.stop === 'full' && stop !== 'full') this.text.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    this.stop = stop;
    this.settle();
  }

  private letGo() {
    this.drag = null;
    this.panel.classList.remove('dragging');
  }

  /** Where the sheet goes when it is released: a flick to the next stop on its way, anything else to the nearest. Null closes it. */
  private stopAfter(d: Drag, e: PointerEvent): SheetStop | null {
    const travelled = e.clientY - d.startY;
    // A tap on the handle steps through the stops.
    if (d.onHandle && Math.abs(travelled) < 5) return this.stop === 'full' ? 'half' : 'full';
    const visible = this.panel.offsetHeight - Math.max(0, d.from + travelled);
    const velocity = e.timeStamp - d.lastT > RESTED ? 0 : d.velocity;
    if (velocity < -FLICK) return STOPS.find((s) => this.visibleAt(s) > visible) ?? 'full';
    if (velocity > FLICK) return STOPS.filter((s) => this.visibleAt(s) < visible).pop() ?? null;
    if (visible < PEEK_PX * 0.6) return null;
    const gap = (s: SheetStop) => Math.abs(this.visibleAt(s) - visible);
    return STOPS.reduce((best, s) => (gap(s) < gap(best) ? s : best));
  }
}
