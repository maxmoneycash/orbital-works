import { $, icon } from './dom';
import { isMovementKey } from './keyboard';
import { isTouch } from './viewport';

export function photoMarkup(): string {
  return `
    <div class="photo-bar" data-photo hidden role="group" aria-label="Photo mode">
      <button class="btn primary" type="button" data-photo-save>${icon.download}<span data-photo-label>Save image</span></button>
      <span data-photo-hint></span>
    </div>`;
}

/** Milliseconds without pointer movement before the photo controls fade out as well. */
const IDLE_MS = 2600;
/** A press that moves less than this (px) is a tap (exit); more is the visitor framing the shot. */
const TAP_SLOP = 8;
/** Largest picture, for the sake of the graphics memory of phones. */
const MAX_PIXELS = 3e6;
/** The button says for this long (ms) that the picture is safe. */
const DONE_MS = 2000;

/** The scene, as far as taking its picture goes. */
interface Subject {
  snapshot(maxPixels: number): Promise<Blob>;
}

export interface PhotoOptions {
  onToggle(active: boolean): void;
  fileName(): string;
  onError(): void;
  /** The movement keys frame the picture, as they move the map, instead of ending the photo. */
  movementKeys?: boolean;
}

/**
 * Hides every overlay for a clean view. Dragging, zooming and pinching still move the camera; any
 * other key or a tap brings the interface back.
 */
export class PhotoMode {
  active = false;
  private bar: HTMLElement;
  private button: HTMLButtonElement;
  private idleTimer = 0;
  private doneTimer = 0;
  private press: { id: number; x: number; y: number } | null = null;

  constructor(
    root: HTMLElement,
    private scene: Subject,
    private options: PhotoOptions,
  ) {
    this.bar = $('[data-photo]', root);
    this.button = $<HTMLButtonElement>('[data-photo-save]', this.bar);
    this.button.addEventListener('click', () => void this.save());
    // Capture phase: the key that leaves photo mode must not also trigger a shortcut.
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    window.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      this.wake();
      const { press } = this;
      if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= TAP_SLOP) this.press = null;
    });
    window.addEventListener('pointerdown', (e) => {
      // A second finger makes it a pinch, however still the first one rests.
      const isTap = this.active && e.isPrimary && e.button === 0 && !this.bar.contains(e.target as Node);
      this.press = isTap ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
    });
    window.addEventListener('pointerup', (e) => {
      if (this.press?.id === e.pointerId) this.set(false);
    });
    const cancel = () => { this.press = null; };
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('lostpointercapture', cancel, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', cancel);
  }

  set(active: boolean) {
    if (active === this.active) return;
    this.press = null;
    this.active = active;
    this.bar.hidden = !active;
    document.body.classList.toggle('photo-mode', active);
    $('[data-photo-hint]', this.bar).textContent = this.hint;
    if (active) this.wake();
    else window.clearTimeout(this.idleTimer);
    this.options.onToggle(active);
  }

  private get hint(): string {
    if (isTouch()) return 'Tap the view to exit';
    if (this.options.movementKeys) return 'Drag, scroll or W A S D to frame. Esc or a click to finish.';
    return 'Any key or a click brings the interface back';
  }

  /** Takes the picture at once, so that the tap still counts as the reason for the share sheet when that opens. */
  private async save() {
    const { button } = this;
    const focused = document.activeElement === button;
    let outcome: string | null = null;
    button.disabled = true;
    this.paintButton('Saving');
    try {
      const picture = await this.scene.snapshot(MAX_PIXELS);
      outcome = await deliver(new File([picture], this.options.fileName(), { type: picture.type }));
    } catch (err) {
      console.warn('The picture could not be saved', err);
      this.options.onError();
    }
    button.disabled = false;
    this.paintButton(outcome);
    if (outcome) this.doneTimer = window.setTimeout(() => this.paintButton(null), DONE_MS);
    if (focused && this.active) button.focus();
  }

  /** @param news what the button says instead of its name */
  private paintButton(news: string | null) {
    window.clearTimeout(this.doneTimer);
    $('[data-photo-label]', this.button).textContent = news ?? 'Save image';
    if (this.active) this.wake();
  }

  private onKey(e: KeyboardEvent) {
    if (!this.active || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    // The save button itself stays usable from the keyboard.
    const onSave = this.bar.contains(document.activeElement);
    if (e.key === 'Tab' || (onSave && (e.key === 'Enter' || e.key === ' '))) {
      this.wake();
      return;
    }
    if (this.options.movementKeys && isMovementKey(e.code)) {
      this.wake();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    // Holding the shortcut or a pedal across the pause isn't a new command.
    if (!e.repeat) this.set(false);
  }

  private wake() {
    this.bar.classList.remove('idle');
    window.clearTimeout(this.idleTimer);
    if (!this.button.disabled) this.idleTimer = window.setTimeout(() => this.bar.classList.add('idle'), IDLE_MS);
  }
}

/**
 * Hands the picture to the share sheet on touch devices, where the way to the photo library is, or downloads it.
 * Returns what to say about it, or null when the visitor has changed their mind.
 */
async function deliver(file: File): Promise<string | null> {
  const shared = { files: [file] };
  if (isTouch() && navigator.canShare?.(shared)) {
    try {
      await navigator.share(shared);
      return 'Done';
    } catch (err) {
      // The visitor closed the sheet.
      if (err instanceof DOMException && err.name === 'AbortError') return null;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  return 'Saved';
}
