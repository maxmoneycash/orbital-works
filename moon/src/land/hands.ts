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
  paused = false;
  /** Where the thumb rests and how far it has been pushed, for the stick on screen. */
  stick: { x: number; y: number; dx: number; dy: number } | null = null;
  private readonly keys = new Set<string>();
  private readonly gamepads = gamepadReader();
  private readonly contacts = new Map<number, HTMLElement>();
  private waitForNeutral = false;
  private readonly aim = { x: 0, y: 0 };
  private lead: number | null = null;
  private held = 0;

  constructor(
    field: HTMLElement,
    burn: HTMLElement,
    private readonly cross: HTMLElement,
    canFly = () => true,
  ) {
    const down = (e: PointerEvent) => {
      if (!canFly() || e.button !== 0) return;
      const target = e.currentTarget as HTMLElement;
      const drag = target === field && e.pointerType !== 'mouse';
      // On a mouse-first screen a second touch can burn even before the disc appears.
      if (drag && this.lead !== null && this.touch) return;
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        return; // Contact already ended.
      }
      this.paused = false;
      this.contacts.set(e.pointerId, target);
      if (drag && this.lead === null) {
        this.clearAim();
        burn.hidden = false;
        this.lead = e.pointerId;
        this.stick = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
      }
    };
    field.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.lead && this.stick) {
        this.stick.dx = e.clientX - this.stick.x;
        this.stick.dy = e.clientY - this.stick.y;
      } else if (e.pointerType === 'mouse' && !this.stick && !this.paused && canFly()) {
        if (!e.buttons || this.contacts.has(e.pointerId)) this.point(e);
      }
    });
    const up = (e: PointerEvent) => {
      if (this.contacts.get(e.pointerId) !== e.currentTarget) return;
      this.contacts.delete(e.pointerId);
      if (e.type !== 'pointerup' && e.pointerType === 'mouse') this.clearAim();
      if (e.pointerId !== this.lead) return;
      this.lead = null;
      this.stick = null;
    };
    for (const target of [field, burn]) {
      target.addEventListener('pointerdown', down);
      target.addEventListener('pointerup', up);
      target.addEventListener('pointercancel', up);
      target.addEventListener('lostpointercapture', up);
      target.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  private clearAim() {
    this.aim.x = this.aim.y = 0;
    this.cross.hidden = true;
  }

  private point(e: PointerEvent) {
    this.cross.hidden = false;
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
    if (e.type === 'keyup') {
      if (!this.keys.delete(e.code)) return false;
    } else if (!e.repeat) {
      this.paused = false;
      this.keys.add(e.code);
    }
    if (e.code !== 'Space' && !e.repeat) this.clearAim();
    return true;
  }

  releasePointers() {
    for (const [id, target] of this.contacts) {
      if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
    }
    this.contacts.clear();
    this.lead = null;
    this.stick = null;
    this.clearAim();
  }

  letGo(paused = false) {
    this.keys.clear();
    this.releasePointers();
    this.held = 0;
    this.paused = paused;
    this.waitForNeutral = true;
  }

  read(dt: number): Hand {
    let x = 0;
    let y = 0;
    // Every captured contact except the steering thumb is a separate burn.
    let burn = this.keys.has('Space') || this.contacts.size > (this.stick ? 1 : 0);
    for (const k of this.keys) {
      const way = WAYS[k];
      if (way) {
        x += way[0];
        y += way[1];
      }
    }
    const pad = document.hasFocus() && this.gamepads().find((p) => p?.connected && p.axes.length > 1);
    if (pad) {
      const axis = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
      const dx = axis(pad.axes[0]);
      const dy = axis(pad.axes[1]);
      const pressed = !!pad.buttons[0]?.pressed || (pad.buttons[7]?.value ?? 0) > 0.3;
      if (!dx && !dy && !pressed) this.waitForNeutral = false;
      else if (!this.waitForNeutral) {
        this.paused = false;
        if ((dx || dy) && !this.cross.hidden) this.clearAim();
        x += dx;
        y -= dy;
        burn ||= pressed;
      }
    }
    if (this.stick) {
      const r = Math.min(innerWidth, innerHeight) * 0.15;
      x += this.stick.dx / r;
      y -= this.stick.dy / r;
    } else if (!x && !y && !this.paused) {
      // A mouse that happens to rest off the middle does not throw her about the moment it begins.
      const k = Math.min(1, (this.held += dt) / 2);
      x = this.aim.x * k;
      y = this.aim.y * k;
    }
    const l = Math.hypot(x, y);
    return l > 1 ? { x: x / l, y: y / l, burn } : { x, y, burn };
  }
}
