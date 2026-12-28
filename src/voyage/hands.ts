/**
 * What the screen makes of a hand, for flying Starship (engine.ts does the rest).
 *
 * A mouse points: she flies to whatever is under it, over the clouds or through the ring, and
 * holds her height on the way. A thumb, keys or a controller push: sideways turns her, up and down
 * is how steeply she climbs or dives, and let go she flies on straight and level. Used by the screen
 * (VoyageView.svelte) and by the people of the bench (lab-people.ts) alike.
 */
import type { Steer } from './engine';
type Push = Pick<Steer, 'x' | 'y' | 'to'>;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** Never more than all the way, in any direction. */
const whole = (x: number, y: number): Push => { const l = Math.hypot(x, y); return l > 1 ? { x: x / l, y: y / l } : { x, y }; };
/** Fine near the middle, and all of it at the rim. */
const soft = (v: number) => v * (0.55 + 0.45 * Math.abs(v));

type Point = { x: number; y: number };

/** Inputs can overlap. Release only the contact that ended. A key repeat
 * arriving after blur or a change of pilot isn't a fresh press. */
export class HeldControls {
  readonly keys = new Set<string>();
  readonly fingers = new Map<number, Point>();
  private thrust = new Set<number>();
  private captures = new Map<number, HTMLElement>();

  press({ code, repeat }: Pick<KeyboardEvent, 'code' | 'repeat'>) {
    if (!repeat) this.keys.add(code);
  }
  /** The picture and boost button can both own a finger when a dialog
   * opens, the viewport turns or a new canvas takes over. */
  capture({ currentTarget, pointerId }: PointerEvent) {
    const target = currentTarget as HTMLElement;
    try { target.setPointerCapture(pointerId); }
    catch { return false; } // The contact already ended.
    this.captures.set(pointerId, target);
    return true;
  }
  boost(id: number) { this.thrust.add(id); }
  hasBoost(id: number) { return this.thrust.has(id); }
  get boosting() { return this.thrust.size > 0 || this.keys.has('Space') || this.fingers.size > 1; }
  lift(id: number) {
    this.captures.delete(id);
    this.thrust.delete(id);
    return this.fingers.delete(id);
  }
  clearPointers() {
    this.fingers.clear();
    this.thrust.clear();
    for (const [id, target] of this.captures) {
      if (target.hasPointerCapture?.(id)) target.releasePointerCapture(id);
    }
    this.captures.clear();
  }
  clear() {
    this.keys.clear();
    this.clearPointers();
  }
}

/** Elapsed time on screen since the last manual input. Don't count the
 * gap between animation frames when a tab or a browser dialog hides it. */
export class IdleTimer {
  private last: number | null = null;
  private elapsed = 0;
  pause() { this.last = null; }
  reset() { this.pause(); this.elapsed = 0; }
  tick(now: number) {
    if (this.last !== null) this.elapsed += Math.max(0, now - this.last);
    this.last = now;
    return this.elapsed;
  }
}

/** Sandboxed browsers may expose the method but deny gamepad access. */
export function gamepadReader(source: Pick<Navigator, 'getGamepads'>) {
  let denied = false;
  return (): Gamepad | null => {
    if (denied) return null;
    try {
      return source.getGamepads?.().find(p => p?.connected && p.axes.length > 1) ?? null;
    } catch {
      // Don't throw the same permissions error on every frame.
      denied = true;
      return null;
    }
  };
}

export type Drag = Point & { id: number; dx: number; dy: number };

/** The first contact steers, the second adds thrust. Lifting the steering
 * finger centres the stick on the remaining finger, without a sudden turn. */
export function drag(points: Map<number, Point>, stick: Drag | null): Drag | null {
  if (!points.size) return null;
  const current = stick && points.get(stick.id);
  if (stick && current) return { ...stick, dx: current.x - stick.x, dy: current.y - stick.y };
  const [id, origin] = points.entries().next().value!;
  return { ...origin, id, dx: 0, dy: 0 };
}

/** A thumb, pixels from where it was put down. */
export function thumb(dx: number, dy: number, w: number, h: number): Push { const r = Math.min(w, h) * 0.17, p = whole(dx / r, -dy / r), l = Math.hypot(p.x, p.y), k = l < 0.08 ? 0 : (l - 0.08) / 0.92 / l; return { x: soft(p.x * k), y: p.y * k }; }
/** A controller's stick. */
export const lever = (x: number, y: number): Push => { const p = whole(x, y); return { x: soft(p.x), y: p.y }; };
/** Keys are all or nothing: this gets there by degrees, so that a tap is a touch. */
export class Keys {
  x = 0; y = 0;
  press(x: number, y: number, dt: number): Push { const go = (is: number, to: number, up: number) => is + clamp(to - is, -dt * (to === 0 || to * is < 0 ? 7 : up), dt * (to === 0 || to * is < 0 ? 7 : up)); this.x = go(this.x, x, 4.5); this.y = go(this.y, y, 1.7); return { x: this.x, y: this.y }; }
}
const keys = new Keys();
/** As the bench needs them. */
export const HANDS = { mouse: (x: number, y: number): Push => ({ x: 0, y: 0, to: { x, y } }), thumb, keys: (x: number, y: number, dt: number) => keys.press(x, y, dt) };
