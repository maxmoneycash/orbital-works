import * as THREE from 'three';
import { hash3, smoothstep } from '../noise';
import { BALL, POSES, PosedAstronaut, type Foot, type PoseSpec, type SuitMaterials } from './astronaut';
import { TAU, V } from './common';

/*
 * Crew on foot. A walk is planned as a row of footprints, and everything else follows from them: a
 * boot on the ground stays on its print, a lifted one swings to the next, and the body glides along
 * the middle between the last two. So boots cannot slide, whatever the path, and the pose depends on
 * nothing but the time.
 *
 * Time within a walk is counted in steps: print `k` is made at step time `k`, by alternating feet.
 */

/** Metres from print to print, and seconds from touchdown to touchdown: 0.9 m/s at 1.15 steps a second. */
const STEP = 0.78;
const STEP_TIME = 0.87;
/** Distance of the prints from the line that is walked: thick suit legs keep the feet apart. */
const HALF_WIDTH = 0.118;
/** Nobody repeats a step exactly: how far prints stray sideways (m), along the way (steps) and in heading (rad). */
const STRAY = { aside: 0.012, along: 0.04, yaw: 0.045 };
/** Room a swinging boot leaves beside the standing one, from middle to middle. */
const PASSING = 0.21;
/** Share of a step for which the rear boot lingers on the ground after the front one lands. */
const OVERLAP = 0.06;
/** Age of a print, in steps, when its boot lifts off, and when that boot lands again. */
const LIFT_OFF = 1 + OVERLAP;
const LANDING = 2;
/** Steps of settling before the first boot moves and after the last one lands. */
const LEAD = 0.65;
const TAIL = 0.5;
/** Length of the first step out of a stop, as a share of the others. */
const FIRST_STEP = 0.7;
/** Largest turn from one step to the next, on the spot and on the way (radians). */
const MAX_TURN = 0.55;
const MAX_BEND = 0.5;
/** Two boots side by side overlap when they are less than this apart, fore and aft. */
const BOOT_LENGTH = 0.38;
/** Back edge and middle of the sole, in the frame of the boot. */
const HEEL = -0.15;
const SOLE_MIDDLE = 0.035;
const LUNAR_GRAVITY = 1.62;

// ---------------------------------------------------------------------------
// Curves

/** Smooth curve through `[x, y]` keys that never overshoots them, level at both ends. */
function through(...keys: [number, number][]): (x: number) => number {
  const secant = (i: number) => (keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]);
  const slopes = keys.map((_, i) => {
    if (i === 0 || i === keys.length - 1) return 0;
    const a = secant(i - 1);
    const b = secant(i);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (x) => {
    let i = 0;
    while (i < keys.length - 2 && x > keys[i + 1][0]) i++;
    const [x0, y0] = keys[i];
    const [x1, y1] = keys[i + 1];
    return hermite(Math.min(1, Math.max(0, (x - x0) / (x1 - x0))), y0, y1, slopes[i] * (x1 - x0), slopes[i + 1] * (x1 - x0));
  };
}

/** Cubic from `a` to `b` with the given slopes at its ends. */
function hermite(k: number, a: number, b: number, slopeA: number, slopeB: number): number {
  const j = 1 - k;
  return a * (1 + 2 * k) * j * j + slopeA * k * j * j + b * k * k * (3 - 2 * k) - slopeB * k * k * j;
}

/** The smaller of two heights, rounded off where they come within two centimetres. */
function softMin(a: number, b: number): number {
  const share = Math.min(1, Math.max(0, 0.5 + (b - a) / 0.04));
  return b + (a - b) * share - 0.02 * share * (1 - share);
}

const lerp = THREE.MathUtils.lerp;

// ---------------------------------------------------------------------------
// Gait

/** Pitch of a boot by the age of its print: heel first, flat, up on the ball, then swinging through. */
const BOOT_PITCH = through([0, -0.17], [0.17, 0], [0.6, 0], [0.84, 0.21], [1, 0.52], [LIFT_OFF, 0.65], [1.2, 0.78], [1.5, 0.26], [1.7, 0], [1.88, -0.15], [LANDING, -0.17]);
/** Height of a swinging boot above the line between its prints, by share of the swing. */
const BOOT_LIFT = through([0, 0], [0.3, 0.125], [0.6, 0.09], [0.92, 0.018], [1, 0]);

/** Height of the hips at the top of a step. */
const HIP_TOP = 0.925;
/** Share of a step that the body spends in free fall: near the top it hangs, on the ground it is caught. */
const HANG = 0.3;
/** Moment of a step at which the body is lowest, just after touchdown. */
const DIP = 0.03;

/** Height of the body below the top of its arc, by share of a step. Falls exactly as fast as lunar gravity pulls. */
function bob(u: number): number {
  const fromTop = Math.abs(((u - DIP + 1) % 1) - 0.5);
  const fall = HANG / 2;
  if (fromTop < fall) return (-LUNAR_GRAVITY / 2) * (fromTop * STEP_TIME) ** 2;
  const push = (LUNAR_GRAVITY * HANG) / (1 - HANG);
  const depth = (LUNAR_GRAVITY * HANG * STEP_TIME ** 2) / 8;
  return -depth + (push / 2) * ((0.5 - fromTop) * STEP_TIME) ** 2;
}

/** The parts of a pose that walking changes. */
interface WalkPose extends PoseSpec {
  shift: number;
  pelvis: [number, number];
  twist: number;
  roll: number;
  feet: [Required<Foot>, Required<Foot>];
}

/**
 * Carries the body over the standing foot. `u` is the time in steps since that foot came down, `side`
 * is +1 for the left one, and `effort` runs from 0 (standing) to 1 (full stride).
 */
function gait(out: WalkPose, u: number, side: number, effort: number) {
  const rest = POSES.stand;
  const over = side * Math.sin(Math.PI * (u - OVERLAP / 2));
  /** +1 when the left leg is furthest ahead. */
  const reach = side * Math.cos(Math.PI * u);
  const late = side * Math.cos(Math.PI * (u - 0.12));
  const nod = Math.cos(TAU * (u - DIP));

  out.hip[0] = lerp(rest.hip[0], HIP_TOP + bob(u), effort);
  // The weight moves across before the first boot can leave the ground.
  out.shift = 0.058 * over * (1 - (1 - effort) ** 3);
  out.pelvis[0] = -0.1 * reach * effort;
  out.pelvis[1] = 0.045 * over * effort;
  out.lean = lerp(rest.lean, 0.17 + 0.02 * nod, effort);
  out.twist = 0.07 * late * effort;
  // The pack is heavy: the upper body rocks over the standing leg and follows the hips a little late.
  out.roll = -0.055 * side * Math.sin(Math.PI * (u - 0.1)) * effort;
  out.head[0] = lerp(rest.head[0], -0.08 - 0.015 * nod, effort);
  out.head[1] = lerp(rest.head[1], -0.05 * late, effort);
  for (let i = 0; i < 2; i++) {
    const arm = i ? -1 : 1;
    // Positive when this arm is forward, opposite to the leg on its side.
    const swing = -arm * late;
    const wrist = out.wrists[i];
    const at = rest.wrists[i];
    // The left arm hangs lower and swings wider, as it does in the resting pose.
    wrist[0] = lerp(at[0], arm * (0.36 - 0.03 * swing), effort) + out.shift;
    wrist[1] = lerp(at[1], 1.07 - 0.02 * arm + 0.05 * swing + bob(u - 0.14), effort);
    wrist[2] = lerp(at[2], 0.36 - 0.02 * arm + (0.1 + 0.02 * arm) * swing, effort);
  }
}

/** Phase of the gait while the weight shifts onto the first standing foot; joins the walk at half a step. */
function settleIn(q: number): number {
  const share = Math.max(0, (q + LEAD) / (0.5 + LEAD));
  return OVERLAP / 2 + (0.5 - OVERLAP / 2) * share * share;
}

// ---------------------------------------------------------------------------
// Planning

/** One place where a boot stands. */
interface Print {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Pitch of the ground under it. */
  slope: number;
  /** How hard the heel lands and the toes push off, from 0 to 1. */
  land: number;
  push: number;
  /** Detour on the way to this boot's next print, at its widest: over the ground between, and round the standing boot. */
  arc: THREE.Vector3;
}

/** Where the body is at one moment of a walk. */
interface Knot {
  time: number;
  /** x, y, z, yaw and effort, and how fast each of them changes per step. */
  at: number[];
  slope: number[];
}

/** A walk from one stop to the next, or once round a path without stops. */
interface Leg {
  /** Prints -1, 0, 1 ... `steps`. */
  prints: Print[];
  /** +1 when print 0 is a left one. */
  side: number;
  knots: Knot[];
  steps: number;
  /** Seconds from the first weight shift to the next departure. */
  duration: number;
}

/** A point on the way of a walker. */
export interface Waypoint {
  x: number;
  z: number;
  /** Seconds to stand here. */
  pause?: number;
  /** Heading while standing (radians from +Z towards +X); by default the direction of arrival. */
  face?: number;
}

export interface WalkerOptions {
  /** Give walkers a kit of their own, not one that also dresses plain meshes. */
  kit: SuitMaterials;
  lowPower: boolean;
  /** Height of the ground in the frame of the route. */
  ground(x: number, z: number): number;
  /** Corners of a round trip; it closes itself. */
  route: Waypoint[];
  /** Seconds into the round trip at t = 0. It begins when the walker leaves the first stop. */
  start?: number;
}

interface Stand {
  x: number;
  z: number;
  yaw: number;
}

/** What the path of the body consists of. */
const [X, Y, Z, YAW, EFFORT] = [0, 1, 2, 3, 4];
const BODY_CHANNELS = 5;

const curveThrough = (points: Waypoint[], closed: boolean) =>
  new THREE.CatmullRomCurve3(points.map((p) => V(p.x, 0, p.z)), closed, 'centripetal');

/** Turn from one heading to another, the short way round. */
const turnBetween = (from: number, to: number) => THREE.MathUtils.euclideanModulo(to - from + Math.PI, TAU) - Math.PI;

/**
 * Places for one foot after the other along a curve, without its start. The first one comes after
 * `first` strides, and strides get shorter where the way bends. `count` turns their number into a whole one.
 */
function paces(curve: THREE.CatmullRomCurve3, count: (strides: number) => number, first = 1): Stand[] {
  const parts = Math.ceil(curve.getLength() / 0.05);
  const spacing = curve.getLength() / parts;
  const strides = [0];
  for (let i = 1; i <= parts; i++) {
    const bend = curve.getTangentAt((i - 1) / parts).angleTo(curve.getTangentAt(i / parts));
    strides.push(strides[i - 1] + Math.hypot(spacing / STEP, bend / MAX_BEND));
  }
  const total = count(strides[parts]);
  let part = 0;
  return Array.from({ length: total }, (_, i) => {
    const last = i === total - 1;
    const goal = (strides[parts] * (first + i + (last ? 0 : STRAY.along * luck(parts, i, 0)))) / (first + total - 1);
    while (part < parts - 1 && strides[part + 1] < goal) part++;
    const share = last ? 1 : (part + (goal - strides[part]) / (strides[part + 1] - strides[part])) / parts;
    const at = curve.getPointAt(share);
    const ahead = curve.getTangentAt(share);
    return { x: at.x, z: at.z, yaw: Math.atan2(ahead.x, ahead.z) };
  });
}

/** Chance between -1 and 1 that is always the same for the same whole numbers. */
const luck = (i: number, j: number, k: number) => hash3(i, j, k) * 2 - 1;

/** Adds the headings up, so that they never jump by a full turn. */
function unwind(line: Stand[]) {
  for (let i = 1; i < line.length; i++) line[i].yaw = line[i - 1].yaw + turnBetween(line[i - 1].yaw, line[i].yaw);
}

/** Steps on the spot that it takes to turn by `angle`, besides the last one, which already walks on. */
const turnSteps = (angle: number) => Math.max(0, Math.ceil(Math.abs(angle) / MAX_TURN) - 1);

/** Line under the prints of a walk between two stops: stand, turn, walk, turn, stand. Starts with print -1. */
function lineBetween(from: Stand, to: Stand, points: Waypoint[]): Stand[] {
  const curve = curveThrough(points, false);
  // Rather a step more than strides that are too long for the suit.
  const way = paces(curve, (strides) => Math.max(2, Math.ceil(strides + 1 - FIRST_STEP - 0.1)), FIRST_STEP);
  const arrival = way.pop()!;
  const ahead = curve.getTangentAt(0);
  const out = turnBetween(from.yaw, Math.atan2(ahead.x, ahead.z));
  const back = turnBetween(arrival.yaw, to.yaw);
  const line = [from, from];
  for (let i = 1, n = turnSteps(out); i <= n; i++) line.push({ ...from, yaw: from.yaw + (out * i) / (n + 1) });
  line.push(...way);
  for (let i = 1, n = turnSteps(back) + 1; i <= n; i++) line.push({ ...to, yaw: arrival.yaw + (back * i) / n });
  line.push(to);
  return line.map((p) => ({ ...p }));
}

/** Puts a boot on either side of the line in turn; the first and last pair stand like the resting pose when `stops`. */
function layPrints(line: Stand[], side: number, ground: WalkerOptions['ground'], stops: boolean): Print[] {
  const prints = line.map((p, i): Print => {
    const left = i % 2 === 1 ? side : -side;
    const rests = stops && (i < 2 || i >= line.length - 2);
    const rest = POSES.stand.feet[left > 0 ? 0 : 1];
    const stray = (k: number) => luck(Math.round(p.x * 1000), Math.round(p.z * 1000), k);
    const across = rests ? rest.at[0] : left * HALF_WIDTH + STRAY.aside * stray(1);
    const along = rests ? rest.at[2] : 0;
    const yaw = p.yaw + (rests ? (rest.yaw ?? 0) : left * 0.07 + STRAY.yaw * stray(2));
    const x = p.x + Math.cos(p.yaw) * across + Math.sin(p.yaw) * along;
    const z = p.z - Math.sin(p.yaw) * across + Math.cos(p.yaw) * along;
    const toe = ground(x + Math.sin(yaw) * BALL, z + Math.cos(yaw) * BALL);
    const heel = ground(x + Math.sin(yaw) * HEEL, z + Math.cos(yaw) * HEEL);
    const rise = (toe - heel) / (BALL - HEEL);
    return { x, y: toe - rise * BALL, z, yaw, slope: -Math.atan(rise), land: 0, push: 0, arc: V(0, 0, 0) };
  });
  const apart = (i: number, j: number) => Math.hypot(line[j].x - line[i].x, line[j].z - line[i].z) / STEP;
  for (let i = 2; i < prints.length; i++) {
    const [from, to] = [prints[i - 2], prints[i]];
    const stride = apart(i - 2, i) / 2;
    from.push = Math.min(1, Math.max(stride, apart(i - 2, i - 1)));
    to.land = Math.min(1, Math.max(stride, apart(i - 1, i)));
    layDetour(from, prints[i - 1], to, i % 2 === 1 ? side : -side, ground);
  }
  return prints;
}

/** Finds the way over the ground and round the `standing` boot. `left` is +1 for a left boot on the move, else -1. */
function layDetour(from: Print, standing: Print, to: Print, left: number, ground: WalkerOptions['ground']) {
  const [aheadX, aheadZ] = [Math.sin(standing.yaw), Math.cos(standing.yaw)];
  const [asideX, asideZ] = [left * aheadZ, -left * aheadX];
  let bulge = 0;
  for (let k = 0.1; k < 0.95; k += 0.1) {
    const x = lerp(from.x, to.x, k);
    const z = lerp(from.z, to.z, k);
    const share = 4 * k * (1 - k);
    from.arc.y = Math.max(from.arc.y, (ground(x, z) - lerp(from.y, to.y, k)) / share);
    const along = (x - standing.x) * aheadX + (z - standing.z) * aheadZ;
    const aside = (x - standing.x) * asideX + (z - standing.z) * asideZ;
    if (Math.abs(along) < BOOT_LENGTH && share > 0.5) bulge = Math.max(bulge, (PASSING - aside) / share);
  }
  from.arc.x = asideX * bulge;
  from.arc.z = asideZ * bulge;
}

/** Path of the body: at each touchdown it is halfway between the last two prints. */
function layKnots(line: Stand[], prints: Print[], time: (k: number) => number): Knot[] {
  const knots = line.slice(1).map((b, k): Knot => {
    const a = line[k];
    const effort = Math.min(1.05, Math.max(0.35, Math.hypot(b.x - a.x, b.z - a.z) / STEP));
    return {
      time: time(k),
      at: [(a.x + b.x) / 2, (prints[k].y + prints[k + 1].y) / 2, (a.z + b.z) / 2, (a.yaw + b.yaw) / 2, effort],
      slope: new Array<number>(BODY_CHANNELS).fill(0),
    };
  });
  for (let k = 1; k < knots.length - 1; k++) {
    const [before, after] = [knots[k - 1], knots[k + 1]];
    for (let c = 0; c < EFFORT; c++) knots[k].slope[c] = (after.at[c] - before.at[c]) / (after.time - before.time);
  }
  return knots;
}

/** Splits the round trip at its stops. */
function planLegs({ route, ground }: WalkerOptions): Leg[] {
  const first = route.findIndex((p) => p.pause !== undefined);
  if (first < 0) return [planLoop(route, ground)];
  const round = [...route.slice(first), ...route.slice(0, first + 1)];
  const cuts = round.flatMap((p, i) => (p.pause === undefined ? [] : [i]));
  const stretches = cuts.slice(1).map((end, i) => round.slice(cuts[i], end + 1));
  const stands = stretches.map((points): Stand => {
    const { x, z, face } = points[points.length - 1];
    const ahead = curveThrough(points, false).getTangentAt(1);
    return { x, z, yaw: face ?? Math.atan2(ahead.x, ahead.z) };
  });
  return stretches.map((points, i) => {
    const line = lineBetween(stands[(i + stands.length - 1) % stands.length], stands[i], points);
    unwind(line);
    // The foot on the inside of the turn goes first.
    const side = line[2].yaw < line[0].yaw ? 1 : -1;
    const steps = line.length - 2;
    const prints = layPrints(line, side, ground, true);
    const knots = layKnots(line, prints, (k) => (k === 0 ? -LEAD : k === steps ? steps + TAIL : k));
    knots[0].at[EFFORT] = knots[steps].at[EFFORT] = 0;
    return { prints, side, knots, steps, duration: (LEAD + steps + TAIL) * STEP_TIME + (points[points.length - 1].pause ?? 0) };
  });
}

/** Endless walk round a closed path. */
function planLoop(route: Waypoint[], ground: WalkerOptions['ground']): Leg {
  const curve = curveThrough(route, true);
  // An even number of steps, so that the next round starts on the same foot.
  const ring = paces(curve, (strides) => 2 * Math.max(2, Math.ceil(strides / 2 - 0.1)));
  const steps = ring.length;
  ring.push({ ...ring[0] });
  unwind(ring);
  const winding = ring[steps].yaw - ring[0].yaw;
  // Three more places at either end, for the slopes and the strides across the seam.
  const line = Array.from({ length: steps + 6 }, (_, i) => {
    const p = ring[(i - 3 + steps) % steps];
    return { ...p, yaw: p.yaw + winding * Math.floor((i - 3) / steps) };
  });
  const prints = layPrints(line, 1, ground, false);
  const knots = layKnots(line, prints, (k) => k - 2);
  return { prints: prints.slice(2, -2), side: 1, knots: knots.slice(2, -2), steps, duration: steps * STEP_TIME };
}

// ---------------------------------------------------------------------------
// Walker

const newFoot = (): Required<Foot> => ({ at: [0, 0, 0], pitch: 0, yaw: 0, toe: 0 });

/** Longest distance from hip to ankle: a suited knee never locks. */
const LEG_REACH = 0.8;

/**
 * An astronaut who walks a round trip. `update(t)` alone decides the pose, so time can run at any
 * speed or jump, and skipped updates do no harm. Two draw calls.
 */
export class Walker {
  /** Move this with the route: its children are in the frame of the ground. */
  readonly object: THREE.Group;
  /** Seconds for the whole round trip. */
  readonly lap: number;
  private readonly figure: PosedAstronaut;
  private readonly legs: Leg[];
  private readonly start: number;
  private readonly body = new Float64Array(BODY_CHANNELS);
  /** How the bend of the way shows in the body: leaning into it, and the shoulders turning ahead of the hips. */
  private readonly bend = { lean: 0, lead: 0 };
  private readonly spec: WalkPose = {
    hip: [0, 0],
    shift: 0,
    pelvis: [0, 0],
    lean: 0,
    twist: 0,
    roll: 0,
    head: [0, 0],
    feet: [newFoot(), newFoot()],
    wrists: [
      [0, 0, 0],
      [0, 0, 0],
    ],
  };

  constructor(opts: WalkerOptions) {
    this.legs = planLegs(opts);
    this.lap = this.legs.reduce((sum, leg) => sum + leg.duration, 0);
    this.start = opts.start ?? 0;
    this.figure = new PosedAstronaut(opts.kit, opts.lowPower);
    this.object = this.figure.object;
    this.update(0);
  }

  /** Every print of the round trip: the middle of the sole and its heading. Each lap falls into the same ones. */
  prints(): { x: number; z: number; yaw: number }[] {
    // The first two of a leg are the last two of the one before.
    return this.legs.flatMap((leg) => leg.prints.slice(2)).map(({ x, z, yaw }) => ({
      x: x + Math.sin(yaw) * SOLE_MIDDLE,
      z: z + Math.cos(yaw) * SOLE_MIDDLE,
      yaw,
    }));
  }

  update(t: number) {
    let time = THREE.MathUtils.euclideanModulo(t + this.start, this.lap);
    let i = 0;
    while (i < this.legs.length - 1 && time >= this.legs[i].duration) time -= this.legs[i++].duration;
    this.pose(this.legs[i], time / STEP_TIME + this.legs[i].knots[0].time, t);
    this.figure.pose(this.spec);
  }

  /** Takes the pose for step time `q` of a leg; `t` only drives the small movements of somebody standing. */
  private pose(leg: Leg, q: number, t: number) {
    const { spec, body, object } = this;
    const { prints, knots, steps } = leg;
    const k = THREE.MathUtils.clamp(Math.floor(q), 0, steps);
    const u = q - k;
    this.carry(knots, k, q);
    object.position.set(body[X], body[Y], body[Z]);
    object.rotation.y = body[YAW];

    const side = k % 2 ? -leg.side : leg.side;
    const effort = body[EFFORT];
    gait(spec, q < 0.5 && knots[0].time < 0 ? settleIn(q) : u, side, effort);
    this.idle(t, 1 - effort);
    spec.shift += 0.3 * this.bend.lean;
    spec.roll -= this.bend.lean;
    spec.twist += this.bend.lead;

    const near = side > 0 ? 0 : 1;
    this.placeBoot(spec.feet[near], prints[k + 1], u, null);
    this.placeBoot(spec.feet[1 - near], prints[k], u + 1, k < steps ? prints[k + 2] : null);
    for (let i = 0; i < 2; i++) this.keepInReach(spec.feet[i], i ? -0.1 : 0.1);
  }

  /** Moves the body to its place at step time `q`. */
  private carry(knots: Knot[], k: number, q: number) {
    const a = knots[Math.min(k, knots.length - 2)];
    const b = knots[Math.min(k, knots.length - 2) + 1];
    const span = b.time - a.time;
    const share = Math.min(1, (q - a.time) / span);
    for (let c = 0; c < BODY_CHANNELS; c++) this.body[c] = hermite(share, a.at[c], b.at[c], a.slope[c] * span, b.slope[c] * span);
    const speed = Math.hypot(lerp(a.slope[X], b.slope[X], share), lerp(a.slope[Z], b.slope[Z], share)) / STEP_TIME;
    const turning = lerp(a.slope[YAW], b.slope[YAW], share);
    this.bend.lean = THREE.MathUtils.clamp((0.4 * speed * turning) / STEP_TIME / LUNAR_GRAVITY, -0.12, 0.12);
    this.bend.lead = 0.35 * turning;
  }

  /** Puts a boot where it is `age` steps after it made `from`, on its way to `to` once it has lifted off. */
  private placeBoot(out: Required<Foot>, from: Print, age: number, to: Print | null) {
    const swing = to ? Math.max(0, (age - LIFT_OFF) / (LANDING - LIFT_OFF)) : 0;
    // Straight up off the ground, and straight down onto it: no scuffing.
    const go = smoothstep(0.03, 0.96, swing);
    const next = to ?? from;
    let pitch = BOOT_PITCH(to ? age : Math.min(1, age));
    if (age < 0.4) pitch *= from.land;
    else pitch *= pitch > 0 ? from.push : next.land;
    // It rolls over the edge of the heel after landing, and over the ball of the foot before it leaves.
    const pivot = age < 0.4 ? HEEL : lerp(BALL, HEEL, go);
    const slope = lerp(from.slope, next.slope, go);
    const yaw = lerp(from.yaw, next.yaw, go);
    const along = pivot * (Math.cos(slope) - Math.cos(slope + pitch));
    const detour = 4 * go * (1 - go);
    const x = lerp(from.x, next.x, go) + from.arc.x * detour + Math.sin(yaw) * along - this.body[X];
    const z = lerp(from.z, next.z, go) + from.arc.z * detour + Math.cos(yaw) * along - this.body[Z];
    const c = Math.cos(this.body[YAW]);
    const s = Math.sin(this.body[YAW]);
    out.at[0] = x * c - z * s;
    const lift = BOOT_LIFT(swing) * lerp(0.4, 1, from.push) + from.arc.y * detour;
    out.at[1] = lerp(from.y, next.y, go) + pivot * (Math.sin(slope + pitch) - Math.sin(slope)) + lift - this.body[Y];
    out.at[2] = x * s + z * c;
    out.pitch = slope + pitch;
    out.yaw = yaw - this.body[YAW];
    out.toe = -Math.max(0, pitch) * (1 - smoothstep(0, 0.4, swing));
  }

  /** Lowers the hips where the ground or a long step would pull a leg straight. The hip joint is `across` from the middle. */
  private keepInReach({ at, pitch }: Required<Foot>, across: number) {
    const { hip, shift, pelvis } = this.spec;
    const ankleY = at[1] + 0.13 * Math.cos(pitch) + 0.03 * Math.sin(pitch);
    const ankleZ = at[2] + 0.13 * Math.sin(pitch) - 0.03 * Math.cos(pitch);
    const away = (at[0] - shift - across) ** 2 + (ankleZ - hip[1] + across * pelvis[0]) ** 2;
    const highest = ankleY + Math.sqrt(Math.max(0, LEG_REACH ** 2 - away));
    hip[0] = softMin(hip[0], highest - across * pelvis[1] + 0.01);
  }

  /** Nobody stands perfectly still: slow shifts of weight and a look around. */
  private idle(t: number, share: number) {
    const { spec } = this;
    const sway = Math.sin(t * 0.7) * share;
    spec.shift += 0.012 * sway;
    spec.roll -= 0.012 * sway;
    spec.lean += 0.012 * Math.sin(t * 0.43 + 1) * share;
    spec.head[1] += 0.2 * Math.sin(t * 0.37 + 2) * share;
  }
}
