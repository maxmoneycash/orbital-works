import { gamepadReader } from '../gamepads';
import type { Hand } from './flight';

const WAYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
  KeyW: [0, 1],
  KeyS: [0, -1],
};
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Mouse, fingers, keys or a gamepad: one hand steers, the other burns. The same as in the catch at home. */
export class Hands {
  readonly touch = window.matchMedia('(pointer: coarse)').matches;
  /** Where the thumb rests and how far it has been pushed, for the stick on screen. */
  stick: { x: number; y: number; dx: number; dy: number } | null = null;
  private readonly keys = new Set<string>();
  private readonly gamepads = gamepadReader();
  private readonly fingers = new Set<number>();
  private readonly aim = { x: 0, y: 0 };
  private lead: number | null = null;
  private held = 0;

  constructor(
    field: HTMLElement,
    burn: HTMLElement,
    private readonly cross: HTMLElement,
  ) {
    field.addEventListener('pointerdown', (e) => {
      field.setPointerCapture(e.pointerId);
      this.fingers.add(e.pointerId);
      if (e.pointerType !== 'mouse' && this.lead === null) {
        this.lead = e.pointerId;
        this.stick = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
      }
    });
    field.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.lead && this.stick) {
        this.stick.dx = e.clientX - this.stick.x;
        this.stick.dy = e.clientY - this.stick.y;
      } else if (e.pointerType === 'mouse') this.point(e);
    });
    const up = (e: PointerEvent) => {
      this.fingers.delete(e.pointerId);
      if (e.pointerId !== this.lead) return;
      this.lead = null;
      this.stick = null;
    };
    field.addEventListener('pointerup', up);
    field.addEventListener('pointercancel', up);
    field.addEventListener('contextmenu', (e) => e.preventDefault());
    burn.addEventListener('pointerdown', (e) => {
      burn.setPointerCapture(e.pointerId);
      this.keys.add('button');
    });
    for (const type of ['pointerup', 'pointercancel']) burn.addEventListener(type, () => this.keys.delete('button'));
    burn.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private point(e: PointerEvent) {
    this.cross.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    const share = (d: number, r: number) => {
      const k = d / r;
      return Math.abs(k) < 0.1 ? 0 : clamp(k - Math.sign(k) * 0.1, -1, 1);
    };
    this.aim.x = share(e.clientX - innerWidth / 2, innerWidth * 0.36);
    this.aim.y = share(innerHeight / 2 - e.clientY, innerHeight * 0.4);
  }

  /** Returns true if the key flies her. */
  key(e: KeyboardEvent): boolean {
    if (!(e.code in WAYS) && e.code !== 'Space') return false;
    if (e.type === 'keyup') this.keys.delete(e.code);
    else this.keys.add(e.code);
    return true;
  }

  letGo() {
    this.keys.clear();
    this.fingers.clear();
    this.lead = null;
    this.stick = null;
    this.held = this.aim.x = this.aim.y = 0;
  }

  read(dt: number): Hand {
    let x = 0;
    let y = 0;
    let burn = this.keys.has('Space') || this.keys.has('button') || (!this.touch && this.fingers.size > 0);
    for (const k of this.keys) {
      const way = WAYS[k];
      if (way) {
        x += way[0];
        y += way[1];
      }
    }
    const pad = this.gamepads().find((p) => p?.connected && p.axes.length > 1);
    if (pad) {
      const axis = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
      x += axis(pad.axes[0]);
      y -= axis(pad.axes[1]);
      burn ||= !!pad.buttons[0]?.pressed || (pad.buttons[7]?.value ?? 0) > 0.3;
    }
    if (this.stick) {
      const r = Math.min(innerWidth, innerHeight) * 0.15;
      x += this.stick.dx / r;
      y -= this.stick.dy / r;
    } else if (!x && !y && !pad) {
      // A mouse that happens to rest off the middle does not throw her about the moment it begins.
      const k = Math.min(1, (this.held += dt) / 2);
      x = this.aim.x * k;
      y = this.aim.y * k;
    }
    const l = Math.hypot(x, y);
    return l > 1 ? { x: x / l, y: y / l, burn } : { x, y, burn };
  }
}
