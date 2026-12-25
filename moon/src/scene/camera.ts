import * as THREE from 'three';
import type { CameraPose, CameraView } from '../data/types';

/** Anything that can report the height of the ground; the terrain satisfies this. */
export interface HeightField {
  /** `scale` is the sample spacing (m) of coarse work such as line-of-sight checks; 0 = full detail. */
  heightAt(x: number, z: number, scale?: number): number;
}

/** What a focus flight has to fit on screen: a footprint on the ground and a height above it. */
export interface FocusSubject {
  x: number;
  z: number;
  height: number;
  radius: number;
}

/** The pose of a named view that suits a window of this shape. */
export const viewPose = (view: CameraView, aspect: number): CameraPose =>
  aspect < UPRIGHT && view.portrait ? view.portrait : view;
/** Windows narrower than this (width / height) count as upright. */
export const UPRIGHT = 0.8;

export interface FlightOptions {
  azimuthDeg?: number;
  elevationDeg?: number;
  /** Seconds. Defaults to 0.9 to 2.8, growing with the logarithm of the distance covered. */
  duration?: number;
  /** Multiplies the automatic duration; below 1 is quicker. */
  pace?: number;
  /** End in this very pose, even where the ground hides what it looks at. */
  exact?: boolean;
  onDone?: () => void;
}

export type FlightTiming = Pick<FlightOptions, 'duration' | 'pace' | 'onDone'>;

/** Takes over the camera completely (see `CameraRig.setDriver`). Must not allocate per frame. */
export interface CameraDriver {
  /** Places and orients the camera for this frame. */
  update(dt: number, camera: THREE.PerspectiveCamera): void;
  /** Point the rest of the app should treat as the focus (shadows, minimap, orbit pivot). */
  pivot(out: THREE.Vector3): THREE.Vector3;
}

/** Speed of each part of the pose per second; zoom is in log-distance and counts up when moving in. */
interface PoseSpeed {
  x: number;
  y: number;
  z: number;
  theta: number;
  phi: number;
  zoom: number;
}

interface Flight {
  t: number;
  duration: number;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  from: THREE.Spherical;
  to: THREE.Spherical;
  arc: ZoomArc;
  /** How the view was moving when the flight began. */
  momentum: PoseSpeed;
  /** Extra camera height (m) along the way that clears the terrain: control points of a spline. */
  lift: Float32Array;
  onDone?: () => void;
}

/** A camera move scripted by the caller (see `CameraRig.flyPath`). */
interface ScriptedPath {
  t: number;
  duration: number;
  /** Speed at which it plays, easing toward the goal: 1 until somebody is in a hurry. */
  rate: number;
  goalRate: number;
  pose: (t: number) => void;
  onHurry: () => void;
  onDone: (interrupted: boolean) => void;
}

const { clamp, degToRad, radToDeg, lerp, smoothstep } = THREE.MathUtils;

/** The orbit pivot stays within this distance of the map centre (m). */
const BOUND = 2900;
const BASE_FOV = 50;
const FAR = 30000;

/** Held keys: time constant (s) of the velocity easing, and full-deflection speeds. */
const AXIS_TAU = 0.15;
const PAN_SPEED = 0.9; // view distances per second
const ORBIT_SPEED = degToRad(75);
const TILT_SPEED = degToRad(42);
const ZOOM_SPEED = 1.35; // log-distance per second
/** A quick tap counts as a press of at least this long (s), so it always moves the view visibly. */
const MIN_PRESS = 0.13;

/** Log-distance per wheel pixel: a 100 px mouse notch scales the distance by 0.85. */
const WHEEL_GAIN = 0.0016;
/** Browsers report a trackpad pinch as ctrl+wheel with deltaY = -100 ln(scale). */
const PINCH_GAIN = 0.01;
const LINE_PX = 33;
const PAGE_PX = 400;
/** Wheel events smaller than this (px) come from a trackpad, larger ones from a notched wheel. */
const NOTCH_PX = 50;

/** Response rates (1/s) of the critically damped glides. */
const RATE = { drag: 42, trackpad: 42, wheel: 23, button: 12, coast: 6.5, handover: 11, grip: 20, panel: 11 };

/** Orbit drag: a drag across the full height of the canvas turns the view by this much. */
const DRAG_TURN = degToRad(198);
/** Movement (px) before a press becomes a drag; below it the press stays a click. */
const DRAG_SLOP = { mouse: 3, touch: 7 };
/** A second tap comes within this time (ms) and distance (px) of the first. */
const SECOND_TAP = { ms: 300, slop: 30 };
/** Sliding the finger of a second tap this far (px) doubles or halves the scale; down is closer. */
const SLIDE_PX = 120;
/** The ground can be dragged up to this many viewing distances away; up to half of that it stays exactly under the pointer. */
const GRAB_REACH = 3;
/** A line of sight that misses the middle of an asset by more than this many times its height there is meant for something else. */
const BESIDE = 1.5;
/** The pivot stays above this depth (share of the viewing distance) when it is rushed into a slope. */
const MAX_SINK = 0.3;
/** Seconds to ease from a driver's or a scripted path's last view onto the orbit pose. */
const HANDOVER_TIME = 0.7;
/** The first touch lets the rest of a scripted path play in this time (s), at a speed eased in this quickly (s). */
const HURRY = { within: 1.3, ease: 0.1 };

/** A view that is framed again after the screen has turned is reached in this time (s), or with the flight under way. */
const REFRAME_TIME = 0.6;

/** Focus framing: candidate angles between camera and Sun azimuth, and extra elevations (rad) to try. */
const FOCUS_SIDES = [50, -50, 38, -38, 64, -64, 26, -26, 80, -80, 98, -98, 120, -120];
const FOCUS_RAISES = [0, 0.12, 0.26, 0.45, 0.7];

/** Framing a group: turns (deg) from the present view to try, elevation (rad) and share of the free screen to fill. */
const FIT_TURNS = [0, 40, -40, 80, -80, 125, -125, 180];
const FIT_ELEVATION = degToRad(28);
const FIT_FILL = 0.84;
/** Points on the outline of each subject that have to be in view. */
const OUTLINE_POINTS = 12;

/** Automatic duration of a flight (s): what the shortest takes, the longest may take, and one e-fold of zoom adds. */
const FLIGHT_TIME = { least: 0.9, most: 2.8, perEffort: 0.3 };
/** With reduced motion a flight is over in the next frame (s). */
const CUT_TIME = 1e-3;
/** Shares of a flight spent speeding up and slowing down. It sets off promptly and settles gently. */
const SPEED_UP = 0.3;
const SLOW_DOWN = 0.5;
/** How far a flight pulls back on its way: the farther, the more of a long hop is on screen at once. */
const PULL_BACK = 0.7;
/** Rise in the view (rad) per unit of log-distance that a flight has pulled back. */
const RISE = 0.12;
/** A flight takes up to this long (s) to shed the motion the view had before it. */
const SHED_TIME = 1;
/** A flight whose pivot is this close to its destination, as a share of the viewing distance, has as good as arrived. */
const ALMOST_THERE = 0.2;
/** The share of the comfortable height above the ground that the camera never gives up. */
const LEAST_CLEARANCE = 0.6;
/** Pieces of the spline that lifts a flight over the terrain, and samples of the ground per piece. */
const LIFT_PIECES = 12;
const LIFT_SAMPLES = 5;

const smootherstep = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Progress of a flight at time t (both 0 to 1), without a jump in speed or acceleration anywhere. */
function flightEase(t: number): number {
  const area = 1 - (SPEED_UP + SLOW_DOWN) / 2;
  if (t < SPEED_UP) return rampArea(t, SPEED_UP) / area;
  if (t > 1 - SLOW_DOWN) return 1 - rampArea(1 - t, SLOW_DOWN) / area;
  return (t - SPEED_UP / 2) / area;
}
/** Integral of a smoothstep that rises from 0 to 1 over `width`. */
const rampArea = (x: number, width: number) => width * Math.pow(x / width, 3) * (1 - x / width / 2);

/** A unit push that starts at full speed and has died away, back where it started, at s = 1. */
const shed = (s: number) => (s < 1 ? s * Math.pow(1 - s, 3) : 0);

/** Uniform cubic B-spline over LIFT_PIECES pieces; never lower than the lowest of the four points around t. */
function spline(points: Float32Array, t: number): number {
  const at = Math.min(t * LIFT_PIECES, LIFT_PIECES - 1e-6);
  const i = Math.floor(at);
  const u = at - i;
  const v = 1 - u;
  return (
    (v * v * v * points[i] +
      (3 * u * u * u - 6 * u * u + 4) * points[i + 1] +
      (3 * v * v * v - 6 * v * v + 4) * points[i + 2] +
      u * u * u * points[i + 3]) /
    6
  );
}

/**
 * Smooth zooming and panning after van Wijk and Nuij (2003): on the way to a place `reach` metres off, the
 * distance first grows and then shrinks, so that things cross the screen at an even pace however long the hop is.
 */
class ZoomArc {
  /** Next to no way to go: a plain zoom. */
  private readonly inPlace: boolean;
  private readonly start: number;
  private readonly span: number;

  constructor(
    private readonly from: number,
    to: number,
    private readonly reach: number,
  ) {
    const pull = PULL_BACK * reach;
    this.inPlace = reach < from * 1e-3;
    if (this.inPlace) {
      this.start = 0;
      this.span = Math.log(to / from);
      return;
    }
    const edge = (own: number, sign: number) => -Math.asinh((to * to - from * from + sign * pull * pull) / (2 * own * pull));
    this.start = edge(from, 1);
    this.span = edge(to, -1) - this.start;
  }

  /** Zooming and panning along the whole arc, in log-distance. */
  get length() {
    return Math.abs(this.span);
  }

  /** Distance to the pivot at progress k. */
  distance(k: number): number {
    if (this.inPlace) return this.from * Math.exp(this.span * k);
    return (this.from * Math.cosh(this.start)) / Math.cosh(this.start + this.span * k);
  }

  /** Share of the way that the pivot has covered at progress k. */
  travel(k: number): number {
    if (this.inPlace) return k;
    return ((this.from / (PULL_BACK * this.reach)) * Math.sinh(this.span * k)) / Math.cosh(this.start + this.span * k);
  }
}

/**
 * One axis of eased motion: a distance still to travel, covered with critical damping. Additions
 * accumulate, so repeated clicks or wheel notches merge into one movement without stops.
 */
class Glide {
  private left = 0;
  private velocity = 0;
  private rate = RATE.button;

  /** Distance covered per second right now. */
  get speed() {
    return this.velocity;
  }

  get active() {
    return this.left !== 0 || this.velocity !== 0;
  }

  get pending() {
    return this.left;
  }

  add(distance: number, rate: number) {
    this.left += distance;
    this.rate = rate;
  }

  /** Changes how far there still is to go, whatever was planned before. */
  aim(distance: number, rate: number) {
    this.left = distance;
    this.rate = rate;
  }

  /** Carries on at `velocity` and decays smoothly to a stop. */
  coast(velocity: number, rate: number) {
    this.velocity = velocity;
    this.left = velocity / rate;
    this.rate = rate;
  }

  /** Turns whatever motion is in progress into a slow decay, keeping the present speed. */
  release(rate: number) {
    this.coast(this.velocity, rate);
  }

  stop() {
    this.left = 0;
    this.velocity = 0;
  }

  /** Advances by `dt` and returns the distance covered. Exact for any frame rate. `unit`: a distance that fills the view. */
  step(dt: number, unit = 1): number {
    if (!this.active) return 0;
    const decay = Math.exp(-this.rate * dt);
    const c = (this.velocity - this.rate * this.left) * dt;
    const next = (this.left - c) * decay;
    this.velocity = (this.velocity - this.rate * c) * decay;
    const moved = this.left - next;
    this.left = next;
    const nothing = unit * 2e-5;
    if (Math.abs(this.left) < nothing && Math.abs(this.velocity) < nothing) this.stop();
    return moved;
  }
}

/** A height of the pivot above the ground that belongs to one place, and fades out as the pivot is panned away from it. */
class Perch {
  private height = 0;
  private x = 0;
  private z = 0;
  private range = 1;

  set(height: number, { x, z }: THREE.Vector3, range: number) {
    this.height = height;
    this.x = x;
    this.z = z;
    this.range = Math.max(30, range);
  }

  clear() {
    this.height = 0;
  }

  at({ x, z }: THREE.Vector3): number {
    if (this.height === 0) return 0;
    return this.height * (1 - smoothstep(Math.hypot(x - this.x, z - this.z) / this.range, 0.25, 1));
  }
}

/** A held control axis: speed eases toward the input, and short taps are stretched to MIN_PRESS. */
class HeldAxis {
  private input = 0;
  private drive = 0;
  private held = 0;
  /** Eased input, -1 to 1. */
  speed = 0;

  /** Lets go at once; the key has to be pressed again. */
  stop() {
    this.input = this.drive = this.speed = 0;
  }

  get active() {
    return this.drive !== 0 || this.speed !== 0;
  }

  get isPressed() {
    return this.input !== 0;
  }

  set(value: number) {
    this.input = value;
    if (value === 0) return;
    if (this.drive === 0) this.held = 0;
    this.drive = value;
  }

  /** Advances by `dt` and returns the integral of the eased input (seconds at full deflection). */
  step(dt: number): number {
    if (this.drive === 0 && this.speed === 0) return 0;
    if (this.input === 0 && this.held >= MIN_PRESS) this.drive = 0;
    this.held += dt;
    const e = Math.exp(-dt / AXIS_TAU);
    const moved = this.drive * dt + (this.speed - this.drive) * AXIS_TAU * (1 - e);
    this.speed = this.drive + (this.speed - this.drive) * e;
    if (this.drive === 0 && Math.abs(this.speed) < 1e-3) this.speed = 0;
    return moved;
  }
}

function anyActive(motions: readonly { active: boolean }[]) {
  for (let i = 0; i < motions.length; i++) if (motions[i].active) return true;
  return false;
}

/** Height of a ray above the ground raised by `lift`, sampled more coarsely further out. */
function rayClearance(ground: HeightField, o: THREE.Vector3, d: THREE.Vector3, t: number, lift: number) {
  return o.y + d.y * t - ground.heightAt(o.x + d.x * t, o.z + d.z * t, t * 0.004) - lift;
}

/**
 * Distance along a ray to the ground raised by `lift`, or -1 if it is not reached within `max`.
 * Marches with steps proportional to the clearance, then refines by bisection.
 */
export function traceGround(
  ground: HeightField,
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  max: number,
  lift = 0,
): number {
  let prev = 0;
  let t = 0;
  for (let i = 0; i < 300; i++) {
    const above = rayClearance(ground, origin, dir, t, lift);
    if (above <= 0) {
      let hi = t;
      for (let k = 0; k < 18; k++) {
        const mid = (prev + hi) / 2;
        if (rayClearance(ground, origin, dir, mid, lift) > 0) prev = mid;
        else hi = mid;
      }
      return hi;
    }
    if (t >= max) return -1;
    prev = t;
    t = Math.min(max, t + Math.max(0.4 + t * 0.004, above * 0.5));
  }
  return -1;
}

/** A view that holds a group of subjects, and what speaks against it. */
interface Fit {
  target: THREE.Vector3;
  pose: THREE.Spherical;
  cost: number;
}

/** The few gestures the rig understands. Screen points are normalised device coordinates. */
interface GestureTarget {
  readonly gesturesEnabled: boolean;
  /** Any press or wheel event, before it is interpreted. True if that was all it was for. */
  touched(): boolean;
  orbitDrag(dx: number, dy: number): void;
  orbitRelease(): void;
  /** Pick up the ground under a point, move it, let it go. */
  grab(x: number, y: number): void;
  grabMove(x: number, y: number): void;
  grabRelease(): void;
  pinch(scale: number, twist: number): void;
  wheel(logZoom: number, x: number, y: number, rate: number): void;
}

type GestureMode = 'none' | 'press' | 'orbit' | 'pan' | 'pinch' | 'tapzoom';

interface TrackedPointer {
  id: number;
  x: number;
  y: number;
}

/**
 * Pointer, touch and wheel input. Listens on the element that holds the canvas, in the capture
 * phase, so gestures that begin on a floating label still reach the camera while a plain click on
 * the label still selects the asset.
 */
class GestureInput {
  mode: GestureMode = 'none';
  private readonly pointers: TrackedPointer[] = [];
  private panPress = false;
  private startX = 0;
  private startY = 0;
  private pinchDistance = 1;
  private pinchAngle = 0;
  /** The last tap that did nothing. */
  private readonly tap = { x: 0, y: 0, t: -Infinity };
  private slid = false;
  private readonly rect = { left: 0, top: 0, width: 1, height: 1 };

  constructor(
    private readonly canvas: HTMLElement,
    private readonly out: GestureTarget,
  ) {
    const area = canvas.parentElement ?? canvas;
    area.style.touchAction = 'none';
    area.addEventListener('pointerdown', (e) => this.onDown(e), { capture: true });
    area.addEventListener('wheel', (e) => this.onWheel(e), { capture: true, passive: false });
    area.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', () => this.cancel());
  }

  /** Ends any gesture in progress; the pointer must be pressed again to start another. */
  cancel() {
    if (this.pointers.length) this.unlisten();
    this.pointers.length = 0;
    this.end();
  }

  /** A tap at this point of the window came to nothing: one that follows soon after belongs to it. */
  expectSecondTap(x: number, y: number) {
    this.tap.x = x;
    this.tap.y = y;
    this.tap.t = performance.now();
  }

  /** The second tap of a pair, on the scene itself: lifted it zooms in one step, held it zooms as the finger slides. */
  private isSecondTap(e: PointerEvent) {
    const { tap } = this;
    const soon = performance.now() - tap.t < SECOND_TAP.ms;
    tap.t = -Infinity;
    return soon && e.target === this.canvas && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < SECOND_TAP.slop;
  }

  private onDown(e: PointerEvent) {
    if (this.out.touched() || !this.out.gesturesEnabled || this.pointers.length >= 2) return;
    if (e.pointerType === 'mouse' && this.pointers.length) return;
    // While a reader has magnified the page, fingers move the page.
    if (e.pointerType === 'touch' && (window.visualViewport?.scale ?? 1) > 1.01) return;
    if (!this.pointers.length) this.listen();
    this.pointers.push({ id: e.pointerId, x: e.clientX, y: e.clientY });
    if (this.pointers.length === 2) {
      this.end();
      this.beginPinch();
      return;
    }
    this.mode = this.isSecondTap(e) ? 'tapzoom' : 'press';
    this.slid = false;
    this.panPress = e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey;
    this.startX = e.clientX;
    this.startY = e.clientY;
  }

  private indexOf(pointerId: number) {
    for (let i = 0; i < this.pointers.length; i++) if (this.pointers[i].id === pointerId) return i;
    return -1;
  }

  private readonly onMove = (e: PointerEvent) => {
    const i = this.indexOf(e.pointerId);
    if (i < 0) return;
    const p = this.pointers[i];
    if (this.mode === 'press' || (this.mode === 'tapzoom' && !this.slid)) {
      const slop = e.pointerType === 'mouse' ? DRAG_SLOP.mouse : DRAG_SLOP.touch;
      if (Math.hypot(e.clientX - this.startX, e.clientY - this.startY) <= slop) return;
      if (this.mode === 'press') this.beginDrag(e.pointerId);
      else this.slid = true;
    }
    const dx = (e.clientX - p.x) / this.rect.height;
    const dy = (e.clientY - p.y) / this.rect.height;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.mode === 'orbit') this.out.orbitDrag(dx, dy);
    else if (this.mode === 'pan') this.out.grabMove(this.ndcX(p.x), this.ndcY(p.y));
    else if (this.mode === 'pinch') this.movePinch();
    else if (this.mode === 'tapzoom') this.zoomAtStart(((dy * this.rect.height) / SLIDE_PX) * Math.LN2, RATE.drag);
  };

  private readonly onUp = (e: PointerEvent) => {
    const i = this.indexOf(e.pointerId);
    if (i < 0) return;
    this.pointers.splice(i, 1);
    if (this.mode === 'tapzoom' && !this.slid && e.type === 'pointerup') this.zoomAtStart(Math.LN2, RATE.button);
    this.end();
    if (this.pointers.length) this.pressAgain(this.pointers[0]);
    else this.unlisten();
  };

  /** The finger left over from a pinch may go on to orbit, but only once it moves on purpose. */
  private pressAgain(p: TrackedPointer) {
    this.mode = 'press';
    this.panPress = false;
    this.startX = p.x;
    this.startY = p.y;
  }

  private beginDrag(pointerId: number) {
    // Capturing the pointer also keeps the drag from ending as a click on a label.
    this.canvas.setPointerCapture(pointerId);
    this.mode = this.panPress ? 'pan' : 'orbit';
    if (this.mode === 'pan') this.out.grab(this.ndcX(this.startX), this.ndcY(this.startY));
  }

  private zoomAtStart(logZoom: number, rate: number) {
    this.out.wheel(logZoom, this.ndcX(this.startX), this.ndcY(this.startY), rate);
  }

  private beginPinch() {
    const [a, b] = this.pointers;
    this.mode = 'pinch';
    this.pinchDistance = Math.max(12, Math.hypot(b.x - a.x, b.y - a.y));
    this.pinchAngle = Math.atan2(b.y - a.y, b.x - a.x);
    this.out.grab(this.ndcX((a.x + b.x) / 2), this.ndcY((a.y + b.y) / 2));
  }

  private movePinch() {
    const [a, b] = this.pointers;
    const distance = Math.max(12, Math.hypot(b.x - a.x, b.y - a.y));
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    this.out.grabMove(this.ndcX((a.x + b.x) / 2), this.ndcY((a.y + b.y) / 2));
    this.out.pinch(distance / this.pinchDistance, wrapAngle(angle - this.pinchAngle));
    this.pinchDistance = distance;
    this.pinchAngle = angle;
  }

  private end() {
    const was = this.mode;
    this.mode = 'none';
    if (was === 'orbit') this.out.orbitRelease();
    else if (was === 'pan' || was === 'pinch') this.out.grabRelease();
  }

  private onWheel(e: WheelEvent) {
    const spent = this.out.touched();
    if (!spent && !this.out.gesturesEnabled) return;
    e.preventDefault();
    if (spent) return;
    const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? PAGE_PX : 1;
    const px = clamp(e.deltaY * unit, -300, 300);
    if (px === 0) return;
    // A mouse wheel with ctrl held still sends whole notches; a pinch sends a stream of small deltas.
    const fine = Math.abs(px) < NOTCH_PX;
    const gain = e.ctrlKey && fine ? PINCH_GAIN : WHEEL_GAIN;
    this.out.wheel(-px * gain, this.ndcX(e.clientX), this.ndcY(e.clientY), fine ? RATE.trackpad : RATE.wheel);
  }

  /** In the capture phase, because drive mode stops these events on their way through the scene. */
  private listen() {
    window.addEventListener('pointermove', this.onMove, true);
    window.addEventListener('pointerup', this.onUp, true);
    window.addEventListener('pointercancel', this.onUp, true);
  }

  private unlisten() {
    window.removeEventListener('pointermove', this.onMove, true);
    window.removeEventListener('pointerup', this.onUp, true);
    window.removeEventListener('pointercancel', this.onUp, true);
  }

  /** Reads the place of the canvas in the window. Call it when that changes. */
  measure() {
    const r = this.canvas.getBoundingClientRect();
    this.rect.left = r.left;
    this.rect.top = r.top;
    this.rect.width = r.width || 1;
    this.rect.height = r.height || 1;
  }

  private ndcX(clientX: number) {
    return ((clientX - this.rect.left) / this.rect.width) * 2 - 1;
  }

  private ndcY(clientY: number) {
    return 1 - ((clientY - this.rect.top) / this.rect.height) * 2;
  }
}

/**
 * The map camera. The pose is an orbit (pivot, distance, tilt, azimuth); drags, wheel, held keys,
 * buttons and flights all move that one pose, so any of them can interrupt another without a jump.
 */
export class CameraRig implements GestureTarget {
  readonly camera: THREE.PerspectiveCamera;
  /** Orbit pivot and limits. `target` is live: the shadow frustum and the minimap follow it. */
  readonly controls = {
    target: new THREE.Vector3(),
    minDistance: 7,
    maxDistance: 4600,
    minPolarAngle: degToRad(4),
    maxPolarAngle: degToRad(87),
    /** Set false to ignore drags, pinches and the wheel. */
    enabled: true,
  };

  private readonly orbit = new THREE.Spherical(100, 1, 0);
  /** Extra elevation (rad) currently needed to stay above the terrain. */
  private boost = 0;
  /** Height of the pivot above the ground on purpose, such as the middle of an asset. */
  private readonly lift = new Perch();
  /** What a zoom left between the pivot and the ground. The next zoom tries again to close it. */
  private readonly slack = new Perch();

  private flight: Flight | null = null;
  private path: ScriptedPath | null = null;
  private driver: CameraDriver | null = null;
  /** Eases from where a path or driver left the camera (relative to the pivot) onto the orbit pose. */
  private readonly handover = {
    t: 1,
    offset: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    fov: BASE_FOV,
  };

  private readonly gestures: GestureInput;
  private readonly held = {
    panX: new HeldAxis(),
    panY: new HeldAxis(),
    orbitX: new HeldAxis(),
    orbitY: new HeldAxis(),
    zoom: new HeldAxis(),
  };
  private readonly axes = Object.values(this.held);
  private readonly glide = {
    x: new Glide(),
    z: new Glide(),
    theta: new Glide(),
    phi: new Glide(),
    /** Toward the point under the mouse or between the fingers. */
    zoom: new Glide(),
    /** Toward the pivot. */
    approach: new Glide(),
  };
  private readonly glides = Object.values(this.glide);
  /**
   * Goes up whenever the view is moved by hand, sent on a flight or cut. Whoever remembers it right after
   * starting a flight can tell later whether somebody else has moved the camera since.
   */
  moves = 0;
  /** Repeats the last automatic framing; null once the visitor has moved the camera. */
  private framed: ((timing: FlightTiming) => void) | null = null;
  /** The screen has changed its shape during a scripted path, which is not cut off for that. */
  private reframesLater = false;

  /** Speed of the pose during a flight or a ground drag, handed on to whatever moves the view next. */
  private readonly speed: PoseSpeed = { x: 0, y: 0, z: 0, theta: 0, phi: 0, zoom: 0 };
  /** How far from the centre (m) the pivot may go in this frame. */
  private reach = BOUND;

  /** Screen point zoomed toward, the distance to the ground there and the age (s) of that measurement. */
  private readonly zoomAim = { x: 0, y: 0, depth: 1, age: 10 };
  /**
   * The ground being dragged: where the pointer is on screen, the point it holds, and the height of the ground there.
   * `slope`: how steeply a line of sight looks down that reaches as far as the pointer can hold.
   * `loose`: 0 when the pointer is well below the horizon and holds the ground firmly, 1 near the horizon.
   */
  private readonly grabbed = { on: false, x: 0, y: 0, point: new THREE.Vector3(), level: 0, slope: 1, loose: 0 };

  private followed: ((out: THREE.Vector3) => THREE.Vector3) | null = null;
  private readonly followedAt = new THREE.Vector3();

  private readonly size = new THREE.Vector2(1, 1);
  /** Offset (px) that centres the view in the part no panel covers, now and once the panels have settled. */
  private readonly shift = new THREE.Vector2();
  private readonly shiftTarget = new THREE.Vector2();
  private readonly slide = { x: new Glide(), y: new Glide() };
  /** Part of the canvas (px) that no panel covers. */
  private readonly free = new THREE.Vector2(1, 1);
  private insets = { left: 0, top: 0, right: 0, bottom: 0 };
  /** Share of the shift for the panels that applies during a scripted path, which may change it. */
  framing = 1;
  private projectionDirty = true;

  private reducedMotion = false;
  private readonly sunAzimuth: number;
  private sinceInput = 1e3;

  private readonly ray = new THREE.Ray();
  private readonly forward = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly probe = new THREE.Spherical();

  /** @param sunDir direction toward the Sun, used to light focused assets well. */
  constructor(
    dom: HTMLElement,
    private readonly terrain: HeightField,
    sunDir?: THREE.Vector3,
  ) {
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.8, FAR);
    this.sunAzimuth = sunDir ? Math.atan2(sunDir.x, sunDir.z) : degToRad(112);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotion = motion.matches;
    motion.addEventListener('change', (e) => (this.reducedMotion = e.matches));
    // A key released while another window has focus never reports its keyup.
    window.addEventListener('blur', () => this.setMoveInput(0, 0, 0, 0, 0));
    this.gestures = new GestureInput(dom, this);
  }

  // ---------------------------------------------------------------------------
  // Read-outs

  get isFlying() {
    return this.flight !== null || this.path !== null;
  }

  /** Seconds until the running flight arrives, 0 when there is none. Holds the full time right after `flyTo`. */
  get flightSeconds() {
    const f = this.flight ?? this.path;
    return f ? (1 - f.t) * f.duration : 0;
  }

  /** True while the view flies, glides, makes room for a panel, is dragged or steered, or is tied to something that drives. */
  get isMoving() {
    return (
      this.isFlying ||
      this.isInteracting ||
      this.driver !== null ||
      this.followed !== null ||
      this.handover.t < 1 ||
      this.isSliding ||
      anyActive(this.glides) ||
      anyActive(this.axes)
    );
  }

  /** True while the visitor is dragging or pinching the view. */
  get isInteracting() {
    return this.gestures.mode !== 'none' && this.gestures.mode !== 'press';
  }

  /** Seconds since the visitor last moved the camera by hand; automatic moves should respect it. */
  get idleSeconds() {
    return this.sinceInput;
  }

  get distance() {
    return this.camera.position.distanceTo(this.controls.target);
  }

  /** Compass heading in radians (0 = looking toward -Z, "grid north"). */
  get heading() {
    const { x, y, z, w } = this.camera.quaternion;
    return Math.atan2(-2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
  }

  /** Metres spanned by one CSS pixel at the orbit target, for the scale bar. */
  get metresPerPixel() {
    return (2 * this.distance * Math.tan(degToRad(this.camera.fov) / 2)) / this.size.y;
  }

  // ---------------------------------------------------------------------------
  // Viewport

  resize(w: number, h: number) {
    this.size.set(w, h);
    this.camera.aspect = w / h;
    this.projectionDirty = true;
    this.updateFree();
    this.gestures.measure();
  }

  /** Pixels covered by UI on each side: centres the view, and fits focused assets, in what is left. */
  setViewInsets(left: number, top: number, right: number, bottom: number) {
    this.insets = { left, top, right, bottom };
    this.shiftTarget.set((right - left) / 2, (bottom - top) / 2);
    this.easeShift();
    this.updateFree();
  }

  private easeShift() {
    this.slide.x.aim(this.shiftTarget.x - this.shift.x, RATE.panel);
    this.slide.y.aim(this.shiftTarget.y - this.shift.y, RATE.panel);
  }

  /** True while the view makes room for a panel. */
  private get isSliding() {
    return this.slide.x.active || this.slide.y.active;
  }

  private stopSlide() {
    this.slide.x.stop();
    this.slide.y.stop();
  }

  private updateFree() {
    const { x: w, y: h } = this.size;
    const { left, top, right, bottom } = this.insets;
    this.free.set(Math.max(w - left - right, w * 0.25), Math.max(h - top - bottom, h * 0.25));
  }

  private updateProjection(dt: number) {
    const { shift, shiftTarget, slide } = this;
    if (this.path) {
      shift.copy(shiftTarget).multiplyScalar(this.framing);
    } else if (this.isSliding) {
      shift.x += slide.x.step(dt, this.size.y);
      shift.y += slide.y.step(dt, this.size.y);
      if (this.reducedMotion) this.stopSlide();
      if (!this.isSliding) shift.copy(shiftTarget);
      this.projectionDirty = true;
    }
    if (!this.projectionDirty) return;
    this.projectionDirty = false;
    const { x: w, y: h } = this.size;
    // Both calls rebuild the projection matrix.
    if (this.shift.x === 0 && this.shift.y === 0) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, this.shift.x, this.shift.y, w, h);
  }

  /** The near plane backs off with altitude, which keeps distant surfaces free of depth flicker. */
  private updateNearPlane() {
    const p = this.camera.position;
    const near = clamp((p.y - this.terrain.heightAt(p.x, p.z)) * 0.05, 0.12, 25);
    if (Math.abs(near - this.camera.near) < this.camera.near * 0.15) return;
    this.camera.near = near;
    this.projectionDirty = true;
  }

  // ---------------------------------------------------------------------------
  // Manual input

  get gesturesEnabled() {
    return this.controls.enabled && !this.driver;
  }

  /** True while a scripted path runs. Presses on the scene then only speed it up. */
  get isScripted() {
    return this.path !== null;
  }

  /** A scripted path is not cut off by a touch, which would leave the view halfway: it hurries to its end. */
  touched(): boolean {
    const p = this.path;
    if (!p) return false;
    if (p.goalRate === 1) {
      p.goalRate = Math.max(1.001, ((1 - p.t) * p.duration) / HURRY.within);
      p.onHurry();
    }
    return true;
  }

  /**
   * Held keys, each -1 to 1 (0 = released). Pan is right/forward; orbitX > 0 turns the view right,
   * orbitY > 0 tilts toward straight down; zoom > 0 moves in. Call on change, not per frame.
   */
  setMoveInput(panX: number, panY: number, orbitX: number, orbitY: number, zoom: number) {
    const h = this.held;
    h.panX.set(panX);
    h.panY.set(panY);
    h.orbitX.set(orbitX);
    h.orbitY.set(orbitY);
    h.zoom.set(zoom);
    const pressed = Boolean(panX || panY || orbitX || orbitY || zoom);
    if (this.path) {
      // A tap only hurries the path. A key still held when it is over takes effect then.
      if (pressed) this.touched();
      for (const axis of this.axes) if (!axis.isPressed) axis.stop();
    } else if (pressed) this.takeControl();
  }

  orbitDrag(dx: number, dy: number) {
    this.takeControl();
    this.glide.theta.add(-dx * DRAG_TURN, RATE.drag);
    this.tilt(-dy * DRAG_TURN, RATE.drag);
  }

  /** A tap at this point of the window did nothing. A second one there soon after is a zoom. */
  expectSecondTap(clientX: number, clientY: number) {
    this.gestures.expectSecondTap(clientX, clientY);
  }

  /** Turns the view left and up by angles in radians, as a gamepad stick does. */
  turnBy(yaw: number, pitch: number) {
    this.takeControl();
    this.glide.theta.add(yaw, RATE.drag);
    this.tilt(pitch, RATE.drag);
  }

  orbitRelease() {
    if (this.reducedMotion) return;
    this.glide.theta.release(RATE.coast);
    this.glide.phi.release(RATE.coast);
  }

  grab(x: number, y: number) {
    this.takeControl();
    // The ground comes to rest under the pointer within a few frames rather than from one to the next.
    if (this.reducedMotion) this.stopGlides();
    else for (const glide of this.glides) glide.release(RATE.grip);
    this.speed.x = this.speed.z = 0;
    const g = this.grabbed;
    g.on = true;
    g.x = x;
    g.y = y;
    this.aim(x, y);
    const { origin, direction } = this.ray;
    const reach = this.orbit.radius * GRAB_REACH;
    const hit = traceGround(this.terrain, origin, direction, reach);
    g.level = hit < 0 ? this.controls.target.y : origin.y + direction.y * hit;
    g.slope = this.heightOverGrabbed() / reach;
    this.ray.at(this.holdDistance(), g.point);
  }

  grabMove(x: number, y: number) {
    this.sinceInput = 0;
    this.grabbed.x = x;
    this.grabbed.y = y;
  }

  grabRelease() {
    this.grabbed.on = false;
    if (this.reducedMotion) return;
    this.glide.x.coast(this.speed.x, RATE.coast);
    this.glide.z.coast(this.speed.z, RATE.coast);
  }

  pinch(scale: number, twist: number) {
    this.wheel(Math.log(scale), this.grabbed.x, this.grabbed.y, RATE.drag);
    this.glide.theta.add(twist, RATE.drag);
  }

  wheel(logZoom: number, x: number, y: number, rate: number) {
    this.takeControl();
    this.aimZoom(x, y);
    if (logZoom > 0) this.leaveAsset();
    this.queueZoom(this.glide.zoom, logZoom, rate, this.isAtItsFeet ? this.orbit.radius : this.zoomAim.depth);
  }

  /** Moves the pivot by metres on the map, for dragging the minimap; repeated calls add up to one motion. */
  pull(dx: number, dz: number) {
    this.takeControl();
    this.glide.x.add(dx, RATE.button);
    this.glide.z.add(dz, RATE.button);
  }

  /** Zoom about a point of the canvas (normalised device coordinates), with the glide of the buttons. Factors below 1 move in. */
  zoomAt(factor: number, x: number, y: number) {
    this.wheel(-Math.log(factor), x, y, RATE.button);
  }

  /** Button zoom about the view centre; repeated calls add up to one motion. */
  zoomBy(factor: number) {
    this.takeControl();
    this.queueZoom(this.glide.approach, -Math.log(factor), RATE.button);
  }

  resetNorth() {
    this.flyTo(this.controls.target.clone(), this.orbit.radius, { azimuthDeg: 0, duration: 0.8 });
  }

  /** Queues a zoom that comes to rest at the limits instead of running into them. `depth`: how far away its goal is. */
  private queueZoom(glide: Glide, logZoom: number, rate: number, depth = Infinity) {
    const { minDistance, maxDistance } = this.controls;
    const { radius } = this.orbit;
    const inward = Math.max(0, Math.log(Math.min(radius, depth) / minDistance));
    const outward = Math.max(0, Math.log(maxDistance / radius));
    glide.aim(clamp(glide.pending + logZoom, -outward, inward), rate);
  }

  /** Queues a tilt without letting it wind up beyond the limits. */
  private tilt(delta: number, rate: number) {
    const { minPolarAngle, maxPolarAngle } = this.controls;
    const goal = this.orbit.phi + this.glide.phi.pending;
    this.glide.phi.add(clamp(goal + delta, minPolarAngle, maxPolarAngle) - goal, rate);
  }

  /** Manual input always wins: a flight in progress hands over its pose and its momentum. */
  private takeControl() {
    this.sinceInput = 0;
    this.moves++;
    this.framed = null;
    const { flight } = this;
    if (!flight) return;
    this.flight = null;
    this.measureReach();
    if (this.isSettledBy(flight)) {
      this.pinLift();
    } else {
      this.lift.clear();
      this.seatPivot(this.orbit.radius);
    }
    if (this.reducedMotion) return;
    this.glide.x.coast(this.speed.x, RATE.handover);
    this.glide.z.coast(this.speed.z, RATE.handover);
    this.glide.theta.coast(this.speed.theta, RATE.handover);
    this.glide.phi.coast(this.speed.phi, RATE.handover);
    this.glide.approach.coast(this.speed.zoom, RATE.handover);
  }

  /**
   * True if the pivot can stay where a flight that ends early has brought it: next to the destination, or because
   * the camera is still on its way from a driver's view and does not look along the axis of the orbit yet.
   */
  private isSettledBy(f: Flight) {
    return this.handover.t < 1 || f.toTarget.distanceTo(this.controls.target) < this.orbit.radius * ALMOST_THERE;
  }

  private stopGlides() {
    for (const glide of this.glides) glide.stop();
  }

  /** Points `ray` through a screen position of the current view. */
  private aim(x: number, y: number) {
    this.ray.origin.copy(this.camera.position);
    this.ray.direction
      .set(x, y, 0.5)
      .applyMatrix4(this.camera.projectionMatrixInverse)
      .applyQuaternion(this.camera.quaternion)
      .normalize();
  }

  // ---------------------------------------------------------------------------
  // Flights

  /** Cuts to a pose. */
  jumpTo(target: THREE.Vector3, distance: number, azimuthDeg: number, elevationDeg: number) {
    this.endPath(true);
    this.gestures.cancel();
    this.moves++;
    this.framed = null;
    this.flight = null;
    this.stopGlides();
    this.handover.t = 1;
    this.camera.fov = BASE_FOV;
    this.projectionDirty = true;
    this.controls.target.copy(target);
    this.orbit.set(distance, degToRad(90 - elevationDeg), degToRad(azimuthDeg));
    this.pinLift();
    this.boost = this.boostFor(this.clearanceFor(distance));
    this.writeCamera(0);
  }

  /**
   * Eases to a pose along a gentle arc that stays above the terrain, steepening the final view if a
   * hill would hide the target. Any manual input takes over from wherever the camera is.
   */
  flyTo(target: THREE.Vector3, distance: number, opts: FlightOptions = {}) {
    if (this.driver) return;
    this.endPath(true);
    this.gestures.cancel();
    const momentum = this.takeMomentum();
    this.settleBoost();
    this.sinceInput = 1e3;
    this.moves++;
    this.framed = null;

    const from = this.orbit.clone();
    const to = new THREE.Spherical(
      clamp(distance, this.controls.minDistance, this.controls.maxDistance),
      opts.elevationDeg !== undefined ? degToRad(90 - opts.elevationDeg) : from.phi,
      opts.azimuthDeg !== undefined ? from.theta + wrapAngle(degToRad(opts.azimuthDeg) - from.theta) : from.theta,
    );
    if (!opts.exact) to.phi = this.unobstructedTilt(target, to);

    const arc = new ZoomArc(from.radius, to.radius, this.controls.target.distanceTo(target));
    const effort = arc.length + 0.5 * (Math.abs(to.theta - from.theta) + Math.abs(to.phi - from.phi));
    const { least, most, perEffort } = FLIGHT_TIME;
    const duration = opts.duration ?? Math.min(most, least + perEffort * effort) * (opts.pace ?? 1);
    this.flight = {
      t: 0,
      duration: this.reducedMotion ? CUT_TIME : duration,
      fromTarget: this.controls.target.clone(),
      toTarget: target.clone(),
      from,
      to,
      arc,
      momentum,
      lift: new Float32Array(LIFT_PIECES + 3),
      onDone: opts.onDone,
    };
    this.clearTerrain(this.flight);
  }

  /** Brings held keys and glides to a stop and returns the speed the view had. */
  private takeMomentum(): PoseSpeed {
    const { speed, glide, held, orbit } = this;
    if (!this.flight) {
      const right = held.panX.speed * PAN_SPEED * orbit.radius;
      const ahead = held.panY.speed * PAN_SPEED * orbit.radius;
      const sin = Math.sin(orbit.theta);
      const cos = Math.cos(orbit.theta);
      speed.x = glide.x.speed + cos * right - sin * ahead;
      speed.y = 0;
      speed.z = glide.z.speed - sin * right - cos * ahead;
      speed.theta = glide.theta.speed - held.orbitX.speed * ORBIT_SPEED;
      speed.phi = glide.phi.speed - held.orbitY.speed * TILT_SPEED;
      speed.zoom = glide.zoom.speed + glide.approach.speed + held.zoom.speed * ZOOM_SPEED;
    }
    this.stopGlides();
    for (const axis of this.axes) axis.stop();
    return { ...speed };
  }

  /** Cuts to a named view, in the pose that suits the shape of the window. */
  jumpToView(view: CameraView) {
    const { target, distance, azimuthDeg, elevationDeg } = viewPose(view, this.size.x / this.size.y);
    this.jumpTo(this.groundPoint(target.x, target.z), distance, azimuthDeg, elevationDeg);
    this.framed = (again) => this.flyToView(view, again);
  }

  /** Flies to a named view, in the pose that suits the shape of the window. */
  flyToView(view: CameraView, timing: FlightTiming = {}) {
    const v = viewPose(view, this.size.x / this.size.y);
    this.flyTo(this.groundPoint(v.target.x, v.target.z), v.distance, {
      ...timing,
      azimuthDeg: v.azimuthDeg,
      elevationDeg: v.elevationDeg,
    });
    this.framed = (again) => this.flyToView(view, again);
  }

  /**
   * Flies to an asset so that its whole height and footprint fit the part of the screen no panel
   * covers, seen three-quarter to the Sun: the sunlit side faces the camera and shadows rake across.
   */
  focusOn(subject: FocusSubject, timing: FlightTiming = {}) {
    const centre = this.groundPoint(subject.x, subject.z);
    centre.y += subject.height * 0.42;
    const pose = this.flatteringPose(subject, centre);
    this.flyTo(centre, pose.radius, { ...timing, azimuthDeg: radToDeg(pose.theta), elevationDeg: 90 - radToDeg(pose.phi) });
    this.framed = (again) => this.focusOn(subject, again);
  }

  /**
   * Flies to a view that fits all subjects into the part of the screen no panel covers, turning no further than
   * it takes to see them well. `nearest`: the least distance (m) to keep.
   */
  flyToFit(subjects: readonly FocusSubject[], opts: FlightTiming & { nearest?: number } = {}) {
    if (!subjects.length) return;
    let best: Fit | null = null;
    for (const turn of FIT_TURNS) {
      const fit = this.fitAll(subjects, this.orbit.theta + degToRad(turn), opts.nearest ?? 0);
      fit.cost += Math.abs(degToRad(turn)) * 0.14;
      if (best && fit.cost >= best.cost) continue;
      for (const s of subjects) fit.cost += (this.hiddenBy(s, fit) * 4) / subjects.length;
      if (!best || fit.cost < best.cost) best = fit;
    }
    const { target, pose } = best!;
    const elevationDeg = 90 - radToDeg(pose.phi);
    this.flyTo(target, pose.radius, { ...opts, azimuthDeg: radToDeg(pose.theta), elevationDeg });
    this.framed = (again) => this.flyToFit(subjects, { ...again, nearest: opts.nearest });
  }

  /**
   * The nearest view from one direction with every subject inside the free part of the screen. Each side of that
   * part is a plane through the camera; the points that press hardest against them decide where it has to be.
   */
  private fitAll(subjects: readonly FocusSubject[], theta: number, nearest: number): Fit {
    const pose = new THREE.Spherical(1, Math.PI / 2 - FIT_ELEVATION, theta);
    const forward = new THREE.Vector3().setFromSpherical(pose).negate();
    const right = new THREE.Vector3(Math.cos(theta), 0, -Math.sin(theta));
    const up = new THREE.Vector3().crossVectors(right, forward);
    const perPixel = (Math.tan(degToRad(BASE_FOV) / 2) / (this.size.y / 2)) * FIT_FILL;
    const wide = (perPixel * this.free.x) / 2;
    const tall = (perPixel * this.free.y) / 2;
    const edge = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
    const hold = (p: THREE.Vector3) => {
      const across = p.dot(right);
      const above = p.dot(up);
      const ahead = p.dot(forward);
      edge.left = Math.min(edge.left, across + wide * ahead);
      edge.right = Math.max(edge.right, across - wide * ahead);
      edge.bottom = Math.min(edge.bottom, above + tall * ahead);
      edge.top = Math.max(edge.top, above - tall * ahead);
    };
    let ground = 0;
    for (const s of subjects) {
      const middle = this.groundPoint(s.x, s.z);
      ground += middle.y / subjects.length;
      middle.y += s.height;
      hold(middle);
      // The rim of a crater is far above its middle, so the outline is held where the ground really is.
      for (let i = 0; i < OUTLINE_POINTS; i++) {
        const angle = (i / OUTLINE_POINTS) * 2 * Math.PI;
        hold(this.groundPoint(s.x + s.radius * Math.cos(angle), s.z + s.radius * Math.sin(angle)));
      }
    }
    const back = Math.min((edge.left - edge.right) / (2 * wide), (edge.bottom - edge.top) / (2 * tall));
    const eye = new THREE.Vector3()
      .addScaledVector(right, (edge.left + edge.right) / 2)
      .addScaledVector(up, (edge.bottom + edge.top) / 2)
      .addScaledVector(forward, back);
    const hit = traceGround(this.terrain, eye, forward, this.controls.maxDistance);
    const distance = hit > 0 ? hit : Math.max(1, (eye.y - ground) / -forward.y);
    const target = eye.addScaledVector(forward, distance);
    pose.radius = clamp(distance, Math.max(nearest, this.controls.minDistance), this.controls.maxDistance);
    const side = Math.abs(radToDeg(wrapAngle(theta - this.sunAzimuth)));
    // Best with the Sun to one side; looking toward it shows little but shadow.
    const light = Math.abs(side - 50) * 0.006 + Math.max(0, side - 100) * 0.01;
    return { target, pose, cost: Math.log(pose.radius) + light };
  }

  /** How badly terrain hides one subject of a group. */
  private hiddenBy(s: FocusSubject, { target, pose }: Fit): number {
    const middle = this.groundPoint(s.x, s.z);
    middle.y += s.height / 2;
    const eye = new THREE.Vector3().setFromSpherical(pose).add(target).sub(middle);
    return this.obstruction(middle, this.probe.setFromVector3(eye));
  }

  /**
   * Repeats the last automatic framing (a view, an asset or a group), for a screen that has changed its shape.
   * Does nothing once the visitor has moved the camera. A flight under way arrives when it would have, and still
   * reports it; a scripted path plays to its end first. None of this counts as one of the `moves`.
   */
  reframe() {
    if (this.path) {
      this.reframesLater = true;
      return;
    }
    if (!this.framed) return;
    const { moves, flight } = this;
    this.framed({ duration: Math.max(REFRAME_TIME, this.flightSeconds), onDone: flight?.onDone });
    this.moves = moves;
  }

  /** Weighs light, steepness, the turn needed and terrain in the way over a fan of candidate views. */
  private flatteringPose(subject: FocusSubject, centre: THREE.Vector3): THREE.Spherical {
    // Low for towers, higher for wide, flat sites.
    const squat = clamp(subject.radius / Math.max(1, subject.height), 0.4, 2);
    const elevation = degToRad(9 + 8 * squat);
    const best = new THREE.Spherical();
    const trial = new THREE.Spherical();
    let bestCost = Infinity;
    for (const side of FOCUS_SIDES) {
      for (const raise of FOCUS_RAISES) {
        const el = elevation + raise;
        trial.set(this.fitDistance(subject, el), Math.PI / 2 - el, this.sunAzimuth + degToRad(side));
        const light = Math.abs(Math.abs(side) - 50) * 0.012;
        const turn = Math.abs(wrapAngle(trial.theta - this.orbit.theta)) * 0.14;
        const open = light + turn + raise * 1.6;
        if (open >= bestCost) break;
        const cost = open + this.obstruction(centre, trial) * 4;
        if (cost >= bestCost) continue;
        bestCost = cost;
        best.copy(trial);
      }
    }
    return best;
  }

  /** Distance at which the subject fills the free viewport with a comfortable margin. */
  private fitDistance(s: FocusSubject, elevation: number): number {
    const perPixel = Math.tan(degToRad(BASE_FOV) / 2) / (this.size.y / 2);
    const halfHeight = s.height * 0.5 * Math.cos(elevation) + s.radius * 0.8 * Math.sin(elevation);
    const tall = halfHeight / (perPixel * (this.free.y / 2));
    const wide = s.radius / (perPixel * (this.free.x / 2));
    return clamp(Math.max(tall, wide) * 1.25 + s.radius * 0.5, this.controls.minDistance * 1.5, this.controls.maxDistance);
  }

  /**
   * Keeps a moving point framed: the pivot moves with it while orbit, zoom and pan stay available.
   * `getPoint` writes into and returns its argument. Pass null to stop.
   */
  follow(getPoint: ((out: THREE.Vector3) => THREE.Vector3) | null) {
    if (this.followed && !getPoint) this.pinLift();
    this.followed = getPoint;
    getPoint?.(this.followedAt);
  }

  private groundPoint(x: number, z: number) {
    return new THREE.Vector3(x, this.terrain.heightAt(x, z), z);
  }

  /** How badly terrain blocks the view of `target` from an orbit pose: 0 = clear line of sight. */
  private obstruction(target: THREE.Vector3, pose: THREE.Spherical): number {
    const cam = this.tmp.setFromSpherical(pose).add(target);
    const clearance = this.clearanceFor(pose.radius);
    const steps = 18;
    let worst = 0;
    for (let i = 3; i <= steps; i++) {
      const k = i / steps;
      const ground = this.terrain.heightAt(lerp(target.x, cam.x, k), lerp(target.z, cam.z, k), pose.radius / steps);
      const deficit = ground + clearance * k - lerp(target.y, cam.y, k);
      worst = Math.max(worst, deficit / (pose.radius * k));
    }
    return worst;
  }

  /** Steepens a destination until the terrain no longer hides its target. */
  private unobstructedTilt(target: THREE.Vector3, pose: THREE.Spherical): number {
    const probe = this.probe.copy(pose);
    const steepest = degToRad(15);
    while (probe.phi > steepest && this.obstruction(target, probe) > 0) probe.phi -= degToRad(3);
    return probe.phi;
  }

  /**
   * Samples the ground under the flight path and lifts the path clear of it. The poses at both ends are taken as
   * they are, so the flight neither starts nor ends with a jerk.
   */
  private clearTerrain(f: Flight) {
    const samples = LIFT_PIECES * LIFT_SAMPLES;
    const start = Math.max(0, this.liftNeeded(f, 0));
    const end = Math.max(0, this.liftNeeded(f, 1));
    for (let i = 1; i < samples; i++) {
      const t = i / samples;
      const lift = this.liftNeeded(f, t) - lerp(start, end, t);
      if (lift <= 0) continue;
      // Every point that shapes the curve here; the outermost ones keep the ends of the flight at rest.
      const piece = Math.floor(t * LIFT_PIECES);
      const last = Math.min(piece + 3, LIFT_PIECES - 1);
      for (let p = Math.max(piece, 3); p <= last; p++) f.lift[p] = Math.max(f.lift[p], lift);
    }
  }

  /** How far (m) the bare path is too low at time t: next to the ground at either end, with room to spare between. */
  private liftNeeded(f: Flight, t: number): number {
    this.flightPose(f, t, this.tmp2, this.probe);
    const p = this.tmp.setFromSpherical(this.probe).add(this.tmp2);
    const clearance = this.clearanceFor(this.probe.radius) * (1 + Math.min(1, 6 * Math.min(t, 1 - t)));
    return this.terrain.heightAt(p.x, p.z, 4) + clearance - p.y;
  }

  /** Pose at time t (0 to 1), before it is lifted over the terrain. */
  private flightPose(f: Flight, t: number, target: THREE.Vector3, pose: THREE.Spherical) {
    const { from, to, arc, momentum } = f;
    const k = flightEase(t);
    const distance = arc.distance(k);
    // How far the flight has pulled back from a plain zoom between its ends.
    const pulled = Math.log(distance / (from.radius * Math.pow(to.radius / from.radius, k)));
    const time = Math.min(SHED_TIME, f.duration);
    const push = shed((t * f.duration) / time) * time;
    target.lerpVectors(f.fromTarget, f.toTarget, arc.travel(k));
    target.x += momentum.x * push;
    target.y += momentum.y * push;
    target.z += momentum.z * push;
    pose.radius = distance * Math.exp(-momentum.zoom * push);
    pose.phi = Math.max(0.05, lerp(from.phi, to.phi, k) - pulled * RISE + momentum.phi * push);
    pose.theta = lerp(from.theta, to.theta, k) + momentum.theta * push;
  }

  private stepFlight(f: Flight, dt: number) {
    const { target } = this.controls;
    const o = this.orbit;
    const v = this.speed;
    const { x, y, z } = target;
    const { radius, phi, theta } = o;

    f.t = Math.min(1, f.t + dt / f.duration);
    this.flightPose(f, f.t, target, o);
    const offset = this.tmp.setFromSpherical(o);
    const lift = Math.max(spline(f.lift, f.t), this.missingHeight(offset, o.radius));
    if (lift > 0) {
      offset.y += lift;
      o.radius = offset.length();
      o.phi = Math.acos(clamp(offset.y / o.radius, -1, 1));
    }
    if (dt > 0) {
      v.x = (target.x - x) / dt;
      v.y = (target.y - y) / dt;
      v.z = (target.z - z) / dt;
      v.theta = (o.theta - theta) / dt;
      v.phi = (o.phi - phi) / dt;
      v.zoom = -Math.log(o.radius / radius) / dt;
    }
    if (f.t < 1) return;
    this.flight = null;
    this.pinLift();
    f.onDone?.();
  }

  // ---------------------------------------------------------------------------
  // Scripted paths and external drivers

  /**
   * Runs a camera move scripted by the caller: `pose(t)`, t from 0 to 1, sets camera.position,
   * quaternion, fov and controls.target, and nothing else touches the camera. The first press,
   * wheel or held key calls `onHurry` and lets the rest play quickly; a flight elsewhere ends it on the
   * spot. The view then eases onto a legal orbit pose.
   */
  flyPath(pose: ScriptedPath['pose'], duration: number, onHurry: ScriptedPath['onHurry'], onDone: ScriptedPath['onDone']) {
    this.endPath(true);
    this.flight = null;
    this.gestures.cancel();
    this.stopGlides();
    this.handover.t = 1;
    this.path = { t: 0, duration: Math.max(1e-3, duration), rate: 1, goalRate: 1, pose, onHurry, onDone };
  }

  private stepPath(p: ScriptedPath, dt: number) {
    p.rate += (p.goalRate - p.rate) * (1 - Math.exp(-dt / HURRY.ease));
    p.t = Math.min(1, p.t + (dt * p.rate) / p.duration);
    p.pose(p.t);
    this.projectionDirty = true;
    if (p.t >= 1) this.endPath(false);
  }

  private endPath(interrupted: boolean) {
    const p = this.path;
    if (!p) return;
    const reframes = this.reframesLater && !interrupted;
    this.path = null;
    this.reframesLater = false;
    this.framing = 1;
    if (interrupted) this.framed = null;
    this.easeShift();
    this.pivotOnViewAxis();
    this.resumeOrbit();
    if (!interrupted && anyActive(this.axes)) this.takeControl();
    p.onDone(interrupted);
    if (reframes) this.reframe();
  }

  /**
   * Hands the camera to `driver`, or takes it back with null: the orbit then resumes from the
   * driver's last view, around the driver's pivot, without a cut.
   */
  setDriver(driver: CameraDriver | null) {
    if (driver === this.driver) return;
    this.endPath(true);
    this.gestures.cancel();
    this.flight = null;
    this.framed = null;
    this.stopGlides();
    this.driver = driver;
    if (!driver) this.resumeOrbit();
  }

  /** Unless the camera already looks at the pivot, moves the pivot to the ground it does look at. */
  private pivotOnViewAxis() {
    const cam = this.camera;
    const { target, maxDistance } = this.controls;
    const forward = this.forward.set(0, 0, -1).applyQuaternion(cam.quaternion);
    const toTarget = this.tmp.copy(target).sub(cam.position);
    if (toTarget.angleTo(forward) < 0.02) return;
    const hit = traceGround(this.terrain, cam.position, forward, maxDistance);
    if (hit > 0) target.copy(cam.position).addScaledVector(forward, hit);
  }

  /** Adopts the nearest legal orbit around the present pivot and starts easing onto it. */
  private resumeOrbit() {
    const cam = this.camera;
    const { target, minDistance, maxDistance, minPolarAngle, maxPolarAngle } = this.controls;
    const h = this.handover;
    h.t = 0;
    h.offset.copy(cam.position).sub(target);
    h.quaternion.copy(cam.quaternion);
    h.fov = cam.fov;
    const o = this.orbit.setFromVector3(h.offset);
    o.radius = clamp(o.radius, minDistance, maxDistance);
    o.phi = clamp(o.phi, minPolarAngle, maxPolarAngle);
    this.pinLift();
    this.boost = this.boostFor(this.clearanceFor(o.radius));
  }

  // ---------------------------------------------------------------------------
  // Per-frame

  update(dt: number) {
    this.sinceInput += dt;
    if (this.path) {
      this.stepPath(this.path, dt);
    } else if (this.driver) {
      this.driver.update(dt, this.camera);
      this.driver.pivot(this.controls.target);
      this.projectionDirty = true;
    } else {
      this.trackFollowed();
      if (this.flight) this.stepFlight(this.flight, dt);
      else if (dt > 0) this.stepManual(dt);
      this.writeCamera(dt);
    }
    this.updateNearPlane();
    this.updateProjection(dt);
  }

  /** The pivot may not leave the map, unless it already is outside or follows the rover. */
  private measureReach() {
    const { x, z } = this.controls.target;
    this.reach = this.followed ? Infinity : Math.max(BOUND, Math.hypot(x, z));
  }

  private stepManual(dt: number) {
    const { minPolarAngle, maxPolarAngle } = this.controls;
    const o = this.orbit;
    const { held, glide, grabbed } = this;
    this.measureReach();
    if (anyActive(this.axes)) this.sinceInput = 0;

    o.theta += -held.orbitX.step(dt) * ORBIT_SPEED + glide.theta.step(dt);
    const tilt = -held.orbitY.step(dt) * TILT_SPEED + glide.phi.step(dt);
    if (tilt !== 0) {
      // Tilting by hand starts from the tilt on screen, not from one the terrain has overruled.
      this.settleBoost();
      o.phi = clamp(o.phi + tilt, minPolarAngle, maxPolarAngle);
    }

    this.zoomAim.age += dt;
    const approach = held.zoom.step(dt) * ZOOM_SPEED + glide.approach.step(dt);
    if (approach !== 0) o.radius *= this.zoomScale(approach);
    const zoom = glide.zoom.step(dt);
    if (zoom !== 0) this.zoomStep(zoom);

    const right = held.panX.step(dt) * PAN_SPEED * o.radius;
    const ahead = held.panY.step(dt) * PAN_SPEED * o.radius;
    const sin = Math.sin(o.theta);
    const cos = Math.cos(o.theta);
    const dx = cos * right - sin * ahead + glide.x.step(dt, o.radius);
    const dz = -sin * right - cos * ahead + glide.z.step(dt, o.radius);
    this.movePivot(dx, dz);
    if (grabbed.on) {
      // What is left of an earlier motion slides through under the pointer.
      grabbed.point.x += dx;
      grabbed.point.z += dz;
    }

    if (zoom === 0 || this.followed) this.ridePivot(dt);
    this.avoidTerrain(dt);
    if (grabbed.on) {
      this.solveGrab(dt);
      this.keepClear();
    }
  }

  /** Keeps the pivot on the map. One that is already outside, after a long drive, may only come closer. */
  private movePivot(dx: number, dz: number) {
    const { target } = this.controls;
    target.x += dx;
    target.z += dz;
    const r = Math.hypot(target.x, target.z);
    if (r <= this.reach) return;
    target.x *= this.reach / r;
    target.z *= this.reach / r;
  }

  /** Height of the camera over the ground being dragged. Slopes that rise toward the camera count as level ground. */
  private heightOverGrabbed() {
    const { y } = this.camera.position;
    return Math.max(y - this.grabbed.level, (y - this.controls.target.y) / 4);
  }

  /**
   * How far along `ray` the pointer holds the map: where it meets the level of the grabbed ground, but never beyond
   * GRAB_REACH. Toward the horizon, where a pixel would be worth kilometres, the distance eases into that limit.
   */
  private holdDistance(): number {
    const { slope } = this.grabbed;
    const down = Math.max(0, -this.ray.direction.y);
    this.grabbed.loose = 1 - smoothstep(down / slope, 2, 4);
    return this.heightOverGrabbed() / (down > 2 * slope ? down : slope + (down * down) / (4 * slope));
  }

  /** Slides the map so the grabbed ground point stays under the pointer. */
  private solveGrab(dt: number) {
    const g = this.grabbed;
    this.writeCamera(0);
    this.aim(g.x, g.y);
    const { origin, direction } = this.ray;
    const t = this.holdDistance();
    const limit = this.orbit.radius * 0.6;
    const dx = clamp(g.point.x - origin.x - direction.x * t, -limit, limit);
    const dz = clamp(g.point.z - origin.z - direction.z * t, -limit, limit);
    this.movePivot(dx, dz);
    const blend = 1 - Math.exp(-dt / 0.05);
    this.speed.x += (dx / dt - this.speed.x) * blend;
    this.speed.z += (dz / dt - this.speed.z) * blend;
  }

  /** While panning, the pivot (and the camera with it) rides over the ground, and never far below it. */
  private ridePivot(dt: number) {
    const { target } = this.controls;
    const before = target.y;
    const goal = this.groundUnder(target) + this.perchAt(target);
    target.y += (goal - target.y) * (1 - Math.exp(-6 * dt));
    target.y = Math.max(target.y, goal - this.orbit.radius * MAX_SINK);
    // Near the horizon the flat angle would turn every metre of this into many metres over the ground.
    this.grabbed.level += (target.y - before) * this.grabbed.loose;
  }

  /** How high above the ground the pivot belongs at a place. */
  private perchAt(place: THREE.Vector3) {
    return this.followed ? this.heightOf(this.followedAt) : this.lift.at(place) + this.slack.at(place);
  }

  private groundUnder({ x, z }: THREE.Vector3) {
    return this.terrain.heightAt(x, z);
  }

  /** Height above the ground. */
  private heightOf(point: THREE.Vector3) {
    return point.y - this.groundUnder(point);
  }

  /** Makes the pivot's present height above ground part of the pose, so nothing sinks afterwards. */
  private pinLift() {
    const { target } = this.controls;
    this.slack.clear();
    this.lift.set(this.heightOf(target), target, this.orbit.radius);
  }

  /** The same for a height that nobody asked for, and that the next zoom may take away again. */
  private pinSlack() {
    const { target } = this.controls;
    this.slack.set(this.heightOf(target) - this.lift.at(target), target, this.orbit.radius);
  }

  // ---------------------------------------------------------------------------
  // Zoom toward a point

  /** Measures how far away the ground under the pointer is. A burst of wheel events measures once. */
  private aimZoom(x: number, y: number) {
    const a = this.zoomAim;
    const same = a.age < 0.4 && Math.hypot(x - a.x, y - a.y) < 0.02;
    a.age = 0;
    if (same) return;
    a.x = x;
    a.y = y;
    this.aim(x, y);
    const hit = traceGround(this.terrain, this.ray.origin, this.ray.direction, this.controls.maxDistance);
    a.depth = hit < 0 ? this.orbit.radius : hit;
  }

  /** Zooming in on a point well beside the asset in the middle: from now on the pivot belongs on the ground. */
  private leaveAsset() {
    const { target } = this.controls;
    const height = this.lift.at(target);
    if (height === 0 || this.followed) return;
    this.aim(this.zoomAim.x, this.zoomAim.y);
    if (this.ray.distanceToPoint(target) < height * BESIDE) return;
    this.lift.clear();
    this.pinSlack();
  }

  /** The zoom point is right in front of the camera: nothing to move toward, so the middle of the view is meant. */
  private get isAtItsFeet() {
    return this.zoomAim.depth < this.controls.minDistance * 0.9;
  }

  /** What a zoom does to the distance, which stays within its limits. */
  private zoomScale(logZoom: number) {
    const { minDistance, maxDistance } = this.controls;
    const { radius } = this.orbit;
    return clamp(Math.exp(-logZoom), Math.min(1, minDistance / radius), Math.max(1, maxDistance / radius));
  }

  /**
   * Moves the camera along the line of sight through the zoom point, which therefore stays exactly
   * under the cursor; the pivot then slides along the view axis back onto the ground.
   */
  private zoomStep(logZoom: number) {
    const o = this.orbit;
    const a = this.zoomAim;
    const scale = this.zoomScale(logZoom);
    if (this.followed || this.handover.t < 1 || (scale < 1 && this.isAtItsFeet)) {
      o.radius *= scale;
      return;
    }
    // Ground that is nearer than the pivot sets the pace, and is not approached any closer than the pivot may be.
    const room = Math.max(0, a.depth - this.controls.minDistance);
    const step = scale < 1 ? Math.min(Math.min(a.depth, o.radius) * (1 - scale), room) : o.radius * (1 - scale);
    a.depth -= step;
    this.writeCamera(0);
    this.aim(a.x, a.y);
    this.camera.position.addScaledVector(this.ray.direction, step);
    const distance = o.radius * scale;
    this.seatPivot(distance, scale > 1 ? distance : Math.max(distance, a.depth));
  }

  /**
   * Puts the pivot where the view axis meets the ground, near `distance`, without moving the camera. An axis that
   * meets none leads to `beyond`. Whatever height is left over is pinned, so nothing drifts afterwards.
   */
  private seatPivot(distance: number, beyond = distance) {
    const { target, minDistance, maxDistance } = this.controls;
    const cam = this.camera.position;
    const forward = this.forward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const lift = this.lift.at(target);
    // A camera lower above the ground than its pivot starts below the surface the ray looks for.
    const below = this.heightOf(cam) <= lift;
    const hit = below ? distance : traceGround(this.terrain, cam, forward, distance * 2.5, lift);
    // Closing in on the new distance over a few steps keeps pan speed and shadows from jumping.
    // Zooming out must never bring the pivot nearer, or the next step out would be smaller still.
    const nearest = distance > this.orbit.radius ? distance : distance * 0.85;
    const radius = clamp(hit < 0 ? beyond : hit, nearest, distance * 1.18);
    this.orbit.radius = clamp(radius, minDistance, maxDistance);
    target.copy(cam).addScaledVector(forward, this.orbit.radius);
    this.movePivot(0, 0);
    this.pinSlack();
  }

  // ---------------------------------------------------------------------------
  // Terrain clearance

  private clearanceFor(radius: number) {
    return clamp(radius * 0.03, 1.4, 12);
  }

  /** How far (m) a camera at `offset` from the pivot is below the least height it may have. */
  private missingHeight(offset: THREE.Vector3, radius: number) {
    const { x, y, z } = this.controls.target;
    return this.terrain.heightAt(x + offset.x, z + offset.z) + this.clearanceFor(radius) * LEAST_CLEARANCE - y - offset.y;
  }

  /** Raises the view just enough to clear the ground; the distance to the pivot never changes. */
  private avoidTerrain(dt: number) {
    const comfortable = this.clearanceFor(this.orbit.radius);
    const wanted = this.boostFor(comfortable);
    const rate = wanted > this.boost ? 12 : 3.5;
    this.boost += (wanted - this.boost) * (1 - Math.exp(-rate * dt));
    if (wanted > 0) this.keepClear();
    else if (this.boost < 1e-5) this.boost = 0;
  }

  /** Raises the view at once where it would come closer to the ground than it ever may. */
  private keepClear() {
    const { radius, phi, theta } = this.orbit;
    this.boost = Math.max(this.boost, this.boostFor(this.clearanceFor(radius) * LEAST_CLEARANCE));
    // Even straight above a pivot deep in a slope there may be no way out but to raise the pivot as well.
    const offset = this.tmp.setFromSphericalCoords(radius, Math.max(0.03, phi - this.boost), theta);
    this.controls.target.y += Math.max(0, this.missingHeight(offset, radius));
  }

  /** Extra elevation (rad) at which the camera is `clearance` metres above the ground. */
  private boostFor(clearance: number): number {
    const { target } = this.controls;
    const o = this.orbit;
    const base = Math.PI / 2 - o.phi;
    let el = base;
    for (let i = 0; i < 8; i++) {
      const flat = Math.cos(el) * o.radius;
      const ground = this.terrain.heightAt(target.x + Math.sin(o.theta) * flat, target.z + Math.cos(o.theta) * flat);
      const needed = (ground + clearance - target.y) / o.radius;
      if (Math.sin(el) >= needed - 1e-4) break;
      el = Math.min(1.5, Math.max(el + 0.002, Math.asin(clamp(needed, -1, 1))));
    }
    return Math.max(0, el - base);
  }

  /** Folds the terrain correction into the tilt itself. */
  private settleBoost() {
    this.orbit.phi -= this.boost;
    this.boost = 0;
  }

  // ---------------------------------------------------------------------------
  // Following and output

  private trackFollowed() {
    if (!this.followed) return;
    const p = this.followed(this.tmp);
    const move = this.tmp2.copy(p).sub(this.followedAt);
    this.controls.target.add(move);
    this.flight?.fromTarget.add(move);
    this.flight?.toTarget.add(move);
    this.grabbed.point.add(move);
    this.grabbed.level += move.y;
    this.followedAt.copy(p);
  }

  private writeCamera(dt: number) {
    const cam = this.camera;
    const { target } = this.controls;
    const o = this.orbit;
    cam.position.setFromSphericalCoords(o.radius, Math.max(0.03, o.phi - this.boost), o.theta).add(target);
    cam.lookAt(target);
    if (this.handover.t < 1) this.blendHandover(dt);
  }

  private blendHandover(dt: number) {
    const cam = this.camera;
    const h = this.handover;
    h.t = this.reducedMotion ? 1 : Math.min(1, h.t + dt / HANDOVER_TIME);
    const k = smootherstep(h.t);
    const from = this.tmp.copy(h.offset).add(this.controls.target);
    cam.position.lerpVectors(from, cam.position, k);
    // A rise between the two views is passed over, with as much room as there will be at the end.
    const ground = this.groundUnder(cam.position);
    cam.position.y = Math.max(cam.position.y, ground + this.clearanceFor(this.orbit.radius) * LEAST_CLEARANCE * k);
    this.tmpQuat.copy(cam.quaternion);
    cam.quaternion.slerpQuaternions(h.quaternion, this.tmpQuat, k);
    cam.fov = lerp(h.fov, BASE_FOV, k);
    this.projectionDirty = true;
  }
}
