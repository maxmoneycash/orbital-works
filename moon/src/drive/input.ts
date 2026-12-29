import { gamepadReader } from '../gamepads';
import type { DriveInput } from './physics';

export type DriveCommand =
  | 'view'
  | 'reset'
  | 'lights'
  | 'next'
  | 'auto'
  | 'skip'
  | 'map'
  | 'photo'
  | 'help'
  | 'dismiss'
  | 'restart'
  /** One step back: closes what is open, or leaves the rover. */
  | 'back'
  | 'exit';

export interface DriveInputHost {
  command(command: DriveCommand): void;
  /** Free look, in radians: positive turns the view left and up. */
  look(yaw: number, pitch: number): void;
  /** Free look by dragging the scene, in pixels. */
  drag(dx: number, dy: number): void;
  zoom(factor: number): void;
  /** False while the free orbit camera takes drags and the wheel itself. */
  ownsView(): boolean;
}

/** On-screen controls for touch: steering on the left, pedals on the right. */
export interface TouchPads {
  stick: HTMLElement;
  /** Holds the three pedals. */
  pedals: HTMLElement;
  go: HTMLElement;
  brake: HTMLElement;
  boost: HTMLElement;
}

type Pedal = 'go' | 'brake' | 'boost';
const PEDALS: readonly Pedal[] = ['go', 'brake', 'boost'];

type Held = 'forward' | 'back' | 'left' | 'right' | 'handbrake' | 'boost';

const HOLD_KEYS: Record<string, Held> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'back',
  ArrowDown: 'back',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'handbrake',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
};

const TAP_KEYS: Record<string, DriveCommand> = {
  KeyC: 'view',
  KeyR: 'reset',
  KeyL: 'lights',
  KeyN: 'next',
  KeyT: 'auto',
  KeyM: 'map',
  KeyP: 'photo',
  KeyH: 'help',
  Enter: 'dismiss',
  NumpadEnter: 'dismiss',
  Escape: 'back',
};

/** Standard gamepad mapping. Triggers are pedals, A boosts, B is the handbrake. */
const PAD = { boost: 0, handbrake: 1, brake: 6, go: 7 };
const PAD_TAPS: [number, DriveCommand][] = [
  [2, 'reset'],
  [3, 'view'],
  [4, 'auto'],
  [5, 'next'],
  [9, 'back'],
  [12, 'lights'],
];
const DEADZONE = 0.14;
const PAD_LOOK = 2.4;

/** Keys are on or off; the wheel turns toward them at this rate (1/s) and returns a little faster. */
const KEY_STEER = { turn: 3.4, back: 5.5 };
/** Below this speed (m/s) the brake pedal selects reverse, and vice versa. */
const GEAR_CHANGE = 0.5;
/** Steering less than this is a thumb that rests on the stick. */
const STEER_NOISE = 0.05;
/** A thumb this close to a pedal (px) still holds it. */
const PEDAL_SLACK = 24;

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
const curve = (v: number) => (Math.abs(v) < DEADZONE ? 0 : (Math.sign(v) * (Math.abs(v) - DEADZONE)) / (1 - DEADZONE));

/** Five bits per device: left, right, go, reverse and handbrake. */
function demand(steer: number, go: boolean, back: boolean, handbrake = false): number {
  const turn = steer > STEER_NOISE ? 1 : steer < -STEER_NOISE ? 2 : 0;
  return turn | (go ? 4 : 0) | (back ? 8 : 0) | (handbrake ? 16 : 0);
}

interface Finger {
  id: number;
  x: number;
  y: number;
}

/** A queued press may reach the page after the contact has already ended. */
function capture(target: HTMLElement, id: number) {
  try {
    target.setPointerCapture(id);
    return true;
  } catch {
    return false;
  }
}

/**
 * Keyboard, gamepad, touch pads and mouse look for the rover. Listens only between `attach` and
 * `detach`, ahead of everything else on the page, so no map shortcut or picking reacts meanwhile.
 */
export class DriveControls {
  readonly state: DriveInput = { throttle: 0, steer: 0, brake: 0, handbrake: false, boost: false };
  /** True once any driving control has been used since `attach`. */
  used = false;
  /** True in the frame in which the driver begins to steer, accelerate or brake. */
  grabbed = false;
  /** True while a gamepad is the device last used, for the hints. */
  usesPad = false;
  private listeners: AbortController | null = null;
  private pads: TouchPads | null = null;
  private readonly held = new Set<string>();
  private readonly gamepads = gamepadReader();
  /** The finger on the stick (-1: none), where it came down, and how far (px) full lock is from there. */
  private readonly thumb = { id: -1, x: 0, reach: 1 };
  /** Which pedal every finger on the pedals holds down. */
  private readonly feet = new Map<number, Pedal>();
  /** Fingers, or the mouse button, on the scene. */
  private readonly fingers: Finger[] = [];
  private previousDemand = 0;
  private paused = false;
  private readonly touch = { steer: 0, go: 0, brake: 0, boost: false };
  private readonly pad = { steer: 0, go: 0, brake: 0, handbrake: false, boost: false, connected: false, taps: 0 };
  private resumePad = false;
  private centreStick = false;
  private readonly heldButtons = new Set<number>();
  private keySteer = 0;

  /** @param surface element that holds the canvas and the labels over it */
  constructor(
    private readonly surface: HTMLElement,
    private readonly host: DriveInputHost,
  ) {}

  attach(pads: TouchPads | null) {
    this.detach();
    this.listeners = new AbortController();
    const { signal } = this.listeners;
    window.addEventListener('keydown', (e) => this.onKeyDown(e), { capture: true, signal });
    window.addEventListener('keyup', (e) => this.onKeyUp(e), { capture: true, signal });
    window.addEventListener('blur', () => this.release(), { signal });
    window.addEventListener('pagehide', () => this.release(), { signal });
    window.addEventListener('resize', () => this.releasePointers(), { signal });
    document.addEventListener('visibilitychange', () => document.hidden && this.release(), { signal });
    window.addEventListener('gamepadconnected', () => (this.pad.connected = true), { signal });
    this.pad.connected = this.gamepads().some((p) => p?.connected);
    this.bindLook(signal);
    this.pads = pads;
    if (pads) this.bindPads(pads, signal);
  }

  detach() {
    this.listeners?.abort();
    this.listeners = null;
    this.release();
    this.used = this.usesPad = this.paused = false;
  }

  /**
   * While paused only looking around works, and everything passes on to the rest of the page. Buttons and
   * keys that are down have to be pressed again afterwards.
   */
  pause(on: boolean) {
    this.paused = on;
    this.release();
  }

  /** Merges every device into `state`. Call once per frame with the speed along the nose (m/s). */
  poll(dt: number, forwardSpeed: number) {
    if (this.paused) return;
    if (this.pad.connected) this.readGamepad(dt);
    const { state, touch, pad } = this;
    const keys = this.axis('left', 'right');
    const rate = keys === 0 ? KEY_STEER.back : KEY_STEER.turn;
    this.keySteer += Math.max(-rate * dt, Math.min(rate * dt, keys - this.keySteer));
    state.steer = clamp1(this.keySteer + touch.steer + pad.steer);

    const forward = this.isHeld('forward');
    const reverse = this.isHeld('back');
    const handbrake = this.isHeld('handbrake');
    const pedal = Math.max(forward ? 1 : 0, touch.go, pad.go);
    const back = Math.max(reverse ? 1 : 0, touch.brake, pad.brake);
    state.boost = this.isHeld('boost') || touch.boost || pad.boost;
    state.handbrake = handbrake || pad.handbrake;
    // The boost button alone also means "go", which leaves one thumb free on a phone.
    const go = touch.boost || pad.boost ? 1 : pedal;
    const wanted = go - back;
    // Auto-drive ignores an already held pedal, but a new press on another
    // device takes the wheel even if the combined throttle never changed.
    const requested =
      demand(keys, forward, reverse, handbrake) |
      (demand(touch.steer, touch.go > 0 || touch.boost, touch.brake > 0) << 5) |
      (demand(pad.steer, pad.go > 0 || pad.boost, pad.brake > 0, pad.handbrake) << 10);
    this.grabbed = (requested & ~this.previousDemand) !== 0;
    this.previousDemand = requested;
    const against = wanted * forwardSpeed < 0 && Math.abs(forwardSpeed) > GEAR_CHANGE;
    state.throttle = against ? 0 : wanted;
    state.brake = against ? Math.abs(wanted) : 0;
    if (wanted !== 0 || state.steer !== 0) this.used = true;
  }

  private axis(plus: Held, minus: Held): number {
    return (this.isHeld(plus) ? 1 : 0) - (this.isHeld(minus) ? 1 : 0);
  }

  private isHeld(what: Held): boolean {
    for (const code of this.held) if (HOLD_KEYS[code] === what) return true;
    return false;
  }

  /** A turn of the phone invalidates the stick origin and the pedal rectangles. */
  private releasePointers() {
    if (this.pads) {
      const { stick, pedals } = this.pads;
      if (this.thumb.id !== -1 && stick.hasPointerCapture(this.thumb.id)) stick.releasePointerCapture(this.thumb.id);
      for (const id of this.feet.keys()) if (pedals.hasPointerCapture(id)) pedals.releasePointerCapture(id);
    }
    for (const { id } of this.fingers) if (this.surface.hasPointerCapture(id)) this.surface.releasePointerCapture(id);
    this.dropStick();
    this.feet.clear();
    this.applyPedals();
    this.fingers.length = 0;
  }

  private release() {
    this.held.clear();
    this.releasePointers();
    this.keySteer = 0;
    this.grabbed = false;
    this.resumePad = this.pad.connected;
    this.previousDemand = 0;
    Object.assign(this.pad, { steer: 0, go: 0, brake: 0, handbrake: false, boost: false, taps: 0 });
    Object.assign(this.state, { throttle: 0, steer: 0, brake: 0, handbrake: false, boost: false });
  }

  // ---------------------------------------------------------------------------
  // Keyboard

  private onKeyDown(e: KeyboardEvent) {
    if (this.paused) return;
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // A focused button of the drive interface keeps its own activation keys.
    const onButton = e.target instanceof Element && e.target.closest('button') !== null;
    if (onButton && (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter')) return;
    this.usesPad = false;
    if (e.code in HOLD_KEYS) {
      e.preventDefault();
      // A key still down after blur or a pause is not a new press.
      if (!e.repeat) this.held.add(e.code);
      return;
    }
    const command = TAP_KEYS[e.code];
    if (!command || e.repeat) return;
    e.preventDefault();
    this.host.command(command);
  }

  private onKeyUp(e: KeyboardEvent) {
    if (this.paused) return;
    e.stopPropagation();
    this.held.delete(e.code);
  }

  // ---------------------------------------------------------------------------
  // Mouse and touch look

  /** One finger or the mouse looks around, two fingers zoom. */
  private bindLook(signal: AbortSignal) {
    const { surface, fingers } = this;
    const listen = (type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', handler: (e: PointerEvent) => void) =>
      surface.addEventListener(
        type,
        (e) => {
          if (!this.paused) e.stopPropagation();
          handler(e);
        },
        { capture: true, signal },
      );
    listen('pointerdown', (e) => {
      if (!this.host.ownsView() || fingers.length === (e.pointerType === 'mouse' ? 1 : 2)) return;
      if (capture(surface, e.pointerId)) fingers.push({ id: e.pointerId, x: e.clientX, y: e.clientY });
    });
    listen('pointermove', (e) => {
      const finger = fingers.find((f) => f.id === e.pointerId);
      if (!finger) return;
      const before = this.spread();
      const dx = e.clientX - finger.x;
      const dy = e.clientY - finger.y;
      finger.x = e.clientX;
      finger.y = e.clientY;
      if (before) this.host.zoom(before / this.spread());
      else this.host.drag(dx, dy);
    });
    const end = (e: PointerEvent) => {
      const i = fingers.findIndex((f) => f.id === e.pointerId);
      if (i >= 0) fingers.splice(i, 1);
    };
    listen('pointerup', end);
    listen('pointercancel', end);
    surface.addEventListener('lostpointercapture', end, { capture: true, signal });
    surface.addEventListener('click', (e) => !this.paused && e.stopPropagation(), { capture: true, signal });
    surface.addEventListener(
      'wheel',
      (e) => {
        if (!this.host.ownsView()) return;
        e.preventDefault();
        e.stopPropagation();
        const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY;
        this.host.zoom(Math.exp(Math.max(-150, Math.min(150, pixels)) * 0.0014));
      },
      { capture: true, passive: false, signal },
    );
  }

  /** Distance (px) between two fingers on the scene, 0 with fewer than two. */
  private spread(): number {
    const [a, b] = this.fingers;
    return b ? Math.max(12, Math.hypot(a.x - b.x, a.y - b.y)) : 0;
  }

  // ---------------------------------------------------------------------------
  // Touch pads

  private bindPads(pads: TouchPads, signal: AbortSignal) {
    this.bindStick(pads.stick, signal);
    this.bindPedals(pads, signal);
    for (const el of [pads.stick, pads.pedals]) el.addEventListener('pointerdown', () => (this.usesPad = false), { signal });
  }

  /** Steering follows the thumb's distance from where it touched down. */
  private bindStick(stick: HTMLElement, signal: AbortSignal) {
    const { thumb } = this;
    stick.addEventListener('pointerdown', (e) => {
      if (this.paused || thumb.id !== -1 || !capture(stick, e.pointerId)) return;
      e.preventDefault();
      thumb.id = e.pointerId;
      thumb.x = e.clientX;
      thumb.reach = stick.clientWidth * 0.36;
      stick.classList.add('held');
    }, { signal });
    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId === thumb.id) this.turnStick(clamp1((e.clientX - thumb.x) / thumb.reach));
    }, { signal });
    const end = (e: PointerEvent) => {
      if (e.pointerId === thumb.id) this.dropStick();
    };
    stick.addEventListener('pointerup', end, { signal });
    stick.addEventListener('pointercancel', end, { signal });
    stick.addEventListener('lostpointercapture', end, { signal });
  }

  /** @param value -1 left to 1 right */
  private turnStick(value: number) {
    this.touch.steer = -value;
    this.pads?.stick.style.setProperty('--steer', value.toFixed(3));
  }

  /** The stick springs back, whether the finger has gone or not. */
  private dropStick() {
    this.thumb.id = -1;
    this.turnStick(0);
    this.pads?.stick.classList.remove('held');
  }

  /** A thumb can slide from one pedal to the next, and keeps the last one when it slips off. */
  private bindPedals(pads: TouchPads, signal: AbortSignal) {
    const { feet } = this;
    const { pedals } = pads;
    /** Measured when a thumb comes down, so sliding does not ask for the layout. */
    let boxes: DOMRect[] = [];
    const press = (e: PointerEvent) => {
      const pedal = nearestPedal(boxes, e.clientX, e.clientY);
      if (pedal) feet.set(e.pointerId, pedal);
      this.applyPedals();
    };
    const lift = (e: PointerEvent) => {
      if (feet.delete(e.pointerId)) this.applyPedals();
    };
    pedals.addEventListener('pointerdown', (e) => {
      if (this.paused || !capture(pedals, e.pointerId)) return;
      e.preventDefault();
      boxes = PEDALS.map((name) => pads[name].getBoundingClientRect());
      press(e);
    }, { signal });
    pedals.addEventListener('pointermove', (e) => feet.has(e.pointerId) && press(e), { signal });
    pedals.addEventListener('pointerup', lift, { signal });
    pedals.addEventListener('pointercancel', lift, { signal });
    pedals.addEventListener('lostpointercapture', lift, { signal });
    pedals.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
  }

  private applyPedals() {
    const { touch } = this;
    touch.go = this.isDown('go') ? 1 : 0;
    touch.brake = this.isDown('brake') ? 1 : 0;
    touch.boost = this.isDown('boost');
    this.showPedals();
  }

  private showPedals() {
    if (!this.pads) return;
    for (const name of PEDALS) this.pads[name].classList.toggle('held', this.isDown(name));
  }

  private isDown(pedal: Pedal): boolean {
    for (const pressed of this.feet.values()) if (pressed === pedal) return true;
    return false;
  }

  // ---------------------------------------------------------------------------
  // Gamepad

  private readGamepad(dt: number) {
    const focused = !document.hidden && document.hasFocus();
    const gamepad = focused && this.gamepads().find(
      (p) => p?.connected && p.mapping === 'standard' && p.axes.length >= 4 && p.buttons.length >= 8,
    );
    const { pad } = this;
    if (!gamepad) {
      // A disconnected pad or unfocused frame cannot keep the throttle open.
      pad.steer = pad.go = pad.brake = pad.taps = 0;
      pad.boost = pad.handbrake = false;
      this.resumePad = !focused;
      this.centreStick = false;
      this.heldButtons.clear();
      this.usesPad = false;
      return;
    }
    const { axes, buttons } = gamepad;
    // Gamepads have no keyup events. Wait for each held control separately so a
    // stale throttle cannot drive, but a fresh brake still works immediately.
    const steer = -curve(axes[0]);
    const held = this.heldButtons;
    if (this.resumePad) {
      held.clear();
      for (const i of Object.values(PAD)) if (buttons[i].value || buttons[i].pressed) held.add(i);
      this.centreStick = steer !== 0;
    }
    for (const i of held) if (!buttons[i].value && !buttons[i].pressed) held.delete(i);
    if (!steer) this.centreStick = false;
    pad.steer = this.centreStick ? 0 : steer;
    pad.go = held.has(PAD.go) ? 0 : buttons[PAD.go].value;
    pad.brake = held.has(PAD.brake) ? 0 : buttons[PAD.brake].value;
    pad.boost = !held.has(PAD.boost) && buttons[PAD.boost].pressed;
    pad.handbrake = !held.has(PAD.handbrake) && buttons[PAD.handbrake].pressed;
    const lookX = curve(axes[2]);
    const lookY = curve(axes[3]);
    if (lookX || lookY) this.host.look(-lookX * PAD_LOOK * dt, -lookY * PAD_LOOK * 0.6 * dt);

    let taps = 0;
    PAD_TAPS.forEach(([button], i) => {
      if (buttons[button]?.pressed) taps |= 1 << i;
    });
    const fresh = this.resumePad ? 0 : taps & ~pad.taps;
    this.resumePad = false;
    if (taps || lookX || lookY || pad.steer || pad.go || pad.brake || pad.boost || pad.handbrake) this.usesPad = true;
    pad.taps = taps;
    PAD_TAPS.forEach(([, command], i) => {
      if (fresh & (1 << i)) this.host.command(command);
    });
  }
}

/** The pedal under a point or next to it. */
function nearestPedal(boxes: readonly DOMRect[], x: number, y: number): Pedal | null {
  let nearest: Pedal | null = null;
  let best = PEDAL_SLACK;
  boxes.forEach((box, i) => {
    const d = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
    if (d >= best) return;
    best = d;
    nearest = PEDALS[i];
  });
  return nearest;
}
