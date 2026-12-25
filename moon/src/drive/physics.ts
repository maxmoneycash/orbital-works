import * as THREE from 'three';
import type { HeightField } from '../scene/camera';

/**
 * Rigid-body rover on a height field, in lunar gravity. Four independent wheels on spring/damper
 * struts, tyre forces from a brush model (deflection of the contact patch) limited by a friction
 * circle, motors in every hub. Runs at a fixed 120 Hz; `advance` interpolates between steps.
 *
 * Axes follow the vehicle models: +Z forward, +Y up, +X left.
 */

export const LUNAR_GRAVITY = 1.62;
const STEP = 1 / 120;
const MAX_STEPS = 14;

/** Mass properties (rover plus two suited crew), kg, m and kg·m². Batteries low in the belly. */
const MASS = 1100;
const COM_HEIGHT = 0.46;
const INERTIA = { pitch: 1420, yaw: 1850, roll: 720 };

/**
 * Strut: static sag about 6 cm, a blow-off damper that lets sharp bumps through without kicking the
 * body, and a bump stop for landings. The stop gives back little of what it absorbs (the regolith
 * under the wheels crushes too); a springy one would send the rover hopping in this gravity.
 */
const SPRING = 7600;
const BUMP_SPRING = 30000;
const BUMP_START = 0.2;
const BUMP_RETURN = 0.15;
const DAMP_COMPRESS = 1150;
const DAMP_REBOUND = 1900;
const BLOW_OFF = 700;
const MAX_LOAD = 14000;

/**
 * Regolith under a grousered mesh wheel: friction plus cohesion of the soil the cleats bite into,
 * which matters more on the Moon because the wheels are so lightly loaded.
 */
const FRICTION = 1;
const COHESION = 430;
/** Share of the grip left once the contact patch slides instead of rolling. */
const SLIDING_GRIP = 0.74;
const BRUSH_STIFFNESS = 24000;
const BRUSH_DAMPING = 2300;
const BRUSH_LENGTH = 0.145;
const ROLLING_RESISTANCE = 0.055;

const WHEEL_INERTIA = 8;
const BRAKE_FORCE = 1100;
const HANDBRAKE_FORCE = 2600;
/** The service brake never slows a wheel below this share of the ground speed (anti-lock). */
const ANTI_LOCK = 0.82;

/** Accelerations (m/s²) the motors can ask of the whole vehicle, and speed limits (m/s). */
const DRIVE = { normal: 2.3, boost: 3.1, regen: 0.8 };
export const SPEED_LIMIT = { normal: 15 / 3.6, boost: 60 / 3.6, reverse: 10 / 3.6 };
const SPEED_GAIN = 3;
/** Below this speed (m/s) a released throttle holds the rover on a slope. */
const HILL_HOLD = 1.2;

/**
 * Terrain governor for boost: the ground ahead is sampled every SCAN_STEP metres along the way the
 * rover moves, without relief finer than SCAN_SCALE. The speed is held to one from which the rover can
 * still brake for every crest, so that it flies off none higher than HOP_LIMIT metres above the ground beyond.
 */
const SCAN_STEP = 1.5;
const SCAN_COUNT = 40;
const SCAN_SCALE = 1.2;
const HOP_LIMIT = 0.15;
/** Deceleration (m/s²) the governor counts on, its lowest speed (m/s) and its reaction rates (1/s). */
const SCAN_BRAKING = 2;
const SCAN_FLOOR = 4.2;
const CRUISE_RATE = { fall: 12, rise: 2 };

/**
 * Traction control: a driven wheel turns at most this much faster or slower than the ground under it
 * moves, as a share of that speed but at least `floor` m/s. Steering takes its part of the grip first.
 */
const TRACTION = { slip: 0.28, floor: 1, steer: 0.6 };
/** Below this speed (m/s) boost may spin the wheels, to dig the rover out. */
const DIG_SPEED = 2;

const MAX_STEER = 0.56;
const STEER_RATE = 2.4;
/** Slip angle at which a tyre grips best; the steering limit always leaves room for it. */
const PEAK_SLIP = 0.2;
const CORNER_ACCEL = 3.4;
const DRIFT_RECOVERY = 1.6;

/** Points of the frame and roll bar that can touch the ground, relative to the vehicle origin. */
const HULL: readonly [number, number, number][] = [
  [0.75, 0.42, 1.8], [-0.75, 0.42, 1.8], [0.75, 0.42, -1.8], [-0.75, 0.42, -1.8],
  [0.95, 0.9, 0], [-0.95, 0.9, 0], [0, 0.4, 0],
  [0.65, 2.0, -0.35], [-0.65, 2.0, -0.35], [0, 1.5, 1.2],
];
const HULL_SPRING = 26000;
const HULL_DAMPING = 3200;
const HULL_FRICTION = 0.5;

/** Footprint used against obstacles: a circle over each axle. */
const BUMPER = { radius: 1.25, z: 0.75 };
/** Slower contacts (m/s) are a touch, not a hit. */
const TOUCH = 1;

export interface DriveInput {
  /** -1 (reverse) to 1 (forward). */
  throttle: number;
  /** -1 (right) to 1 (left). */
  steer: number;
  brake: number;
  handbrake: boolean;
  boost: boolean;
}

/** Upright cylinder the vehicle cannot enter. */
export interface Obstacle {
  x: number;
  z: number;
  radius: number;
}

/** A collision with something solid. */
export interface Hit {
  /** Closing speed (m/s). */
  speed: number;
  /** -1 on the rover's left, 0 dead ahead or behind, 1 on its right. */
  side: number;
}

export interface WheelState {
  /** Hub at rest, relative to the vehicle origin. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly front: boolean;
  grounded: boolean;
  /** Strut compression from full droop (m). */
  compression: number;
  load: number;
  /** Spin (rad/s) and accumulated roll (rad). */
  spin: number;
  roll: number;
  /** Brush deflection, forward and left (m). */
  brushX: number;
  brushY: number;
  /** Speed of the contact patch over the ground (m/s). */
  slip: number;
  /** Speed at which the ground passes under the wheel, along its rolling direction (m/s). */
  pace: number;
  /** Where the tyre meets the ground, world space. */
  readonly contact: THREE.Vector3;
}

const { clamp, lerp, smoothstep } = THREE.MathUtils;
export const approach = (from: number, to: number, step: number) => from + clamp(to - from, -step, step);

export class RoverPhysics {
  /** Vehicle origin (on the ground between the axles) and attitude, interpolated for rendering. */
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  readonly wheels: WheelState[];
  steerFront = 0;
  steerRear = 0;
  /** Seconds since any wheel or the frame last touched the ground. */
  airTime = 0;
  /** Speed of the last touchdown into the slope it met (m/s), reset by the reader. */
  impact = 0;

  private readonly com = new THREE.Vector3();
  private readonly attitude = new THREE.Quaternion();
  private readonly lastCom = new THREE.Vector3();
  private readonly lastAttitude = new THREE.Quaternion();
  private readonly spin = new THREE.Vector3();
  private readonly staticSag: number;
  private readonly wheelbase: number;
  private readonly profile = new Float32Array(SCAN_COUNT);
  private readonly hit: Hit = { speed: 0, side: 0 };
  private readonly taken: Hit = { speed: 0, side: 0 };
  /** Boost speed the ground ahead allows (m/s). */
  private cruise = SPEED_LIMIT.boost;
  private accumulator = 0;
  private motor = 0;
  private restTime = 0;
  private asleep = false;

  private readonly left = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly force = new THREE.Vector3();
  private readonly torque = new THREE.Vector3();
  private readonly arm = new THREE.Vector3();
  private readonly push = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  constructor(
    private readonly ground: HeightField,
    hubs: readonly { x: number; y: number; z: number }[],
    readonly wheelRadius: number,
    private readonly obstacles: readonly Obstacle[] = [],
  ) {
    this.wheels = hubs.map((h) => ({
      x: h.x,
      y: h.y,
      z: h.z,
      front: h.z > 0,
      grounded: false,
      compression: 0,
      load: 0,
      spin: 0,
      roll: 0,
      brushX: 0,
      brushY: 0,
      slip: 0,
      pace: 0,
      contact: new THREE.Vector3(),
    }));
    this.wheelbase = 2 * Math.abs(hubs[0].z);
    this.staticSag = (MASS * LUNAR_GRAVITY) / hubs.length / SPRING;
  }

  /** Strut travel relative to the resting position, + is compressed. */
  travel(wheel: WheelState): number {
    return wheel.compression - this.staticSag;
  }

  get speed() {
    return this.velocity.length();
  }

  /** Signed speed along the nose (m/s). */
  get forwardSpeed() {
    return this.velocity.dot(this.fwd);
  }

  /** Compass heading (rad): 0 toward -Z, clockwise positive. */
  get heading() {
    return Math.atan2(this.fwd.x, -this.fwd.z);
  }

  /** Nose-up pitch and lean to the left (rad). */
  get pitch() {
    return Math.asin(clamp(this.fwd.y, -1, 1));
  }

  get lean() {
    return Math.atan2(-this.left.y, this.up.y);
  }

  get grounded() {
    return this.airTime === 0;
  }

  /** The hardest collision since the last call, or null. The object is reused. */
  takeHit(): Readonly<Hit> | null {
    if (this.hit.speed === 0) return null;
    Object.assign(this.taken, this.hit);
    this.hit.speed = 0;
    return this.taken;
  }

  /** Sets the rover down at rest, square to the slope, with its nose toward `heading` (rad). */
  place(x: number, z: number, heading: number) {
    const sin = Math.sin(heading);
    const cos = -Math.cos(heading);
    const h = (dx: number, dz: number) => this.ground.heightAt(x + dx, z + dz, 0.3);
    const axle = this.wheelbase / 2;
    const fore = (h(sin * axle, cos * axle) - h(-sin * axle, -cos * axle)) / this.wheelbase;
    const side = (h(cos, -sin) - h(-cos, sin)) / 2;
    this.fwd.set(sin, fore, cos).normalize();
    this.left.set(cos, side, -sin);
    this.up.crossVectors(this.fwd, this.left).normalize();
    this.left.crossVectors(this.up, this.fwd);
    const basis = new THREE.Matrix4().makeBasis(this.left, this.up, this.fwd);
    this.attitude.setFromRotationMatrix(basis);
    // High enough that no wheel starts inside a bump.
    let y = -Infinity;
    for (const w of this.wheels) {
      const p = this.arm.set(w.x, 0, w.z).applyQuaternion(this.attitude);
      y = Math.max(y, h(p.x, p.z) - p.y);
    }
    this.com.set(x, y + 0.02, z).addScaledVector(this.up, COM_HEIGHT);
    this.velocity.set(0, 0, 0);
    this.spin.set(0, 0, 0);
    this.motor = this.steerFront = this.steerRear = this.airTime = this.impact = 0;
    this.accumulator = this.restTime = this.hit.speed = 0;
    this.cruise = SPEED_LIMIT.boost;
    this.asleep = false;
    for (const w of this.wheels) {
      w.compression = this.staticSag;
      w.spin = w.brushX = w.brushY = w.slip = w.pace = 0;
    }
    this.lastCom.copy(this.com);
    this.lastAttitude.copy(this.attitude);
    this.interpolate(1);
  }

  /** Advances by a frame of any length in fixed steps. */
  advance(dt: number, input: DriveInput) {
    this.accumulator = Math.min(this.accumulator + dt, MAX_STEPS * STEP);
    if (input.boost && input.throttle > 0) this.scanAhead(dt);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      this.lastCom.copy(this.com);
      this.lastAttitude.copy(this.attitude);
      this.step(input);
    }
    this.interpolate(this.accumulator / STEP);
  }

  private interpolate(k: number) {
    this.quaternion.slerpQuaternions(this.lastAttitude, this.attitude, k);
    this.position
      .set(0, -COM_HEIGHT, 0)
      .applyQuaternion(this.quaternion)
      .add(this.tmp.lerpVectors(this.lastCom, this.com, k));
  }

  // ---------------------------------------------------------------------------
  // One fixed step

  private step(input: DriveInput) {
    const idle = input.throttle === 0 && input.steer === 0 && Math.abs(this.steerFront) < 1e-3;
    if (this.asleep && idle) return;
    this.asleep = false;

    this.left.set(1, 0, 0).applyQuaternion(this.attitude);
    this.up.set(0, 1, 0).applyQuaternion(this.attitude);
    this.fwd.set(0, 0, 1).applyQuaternion(this.attitude);
    this.force.set(0, -LUNAR_GRAVITY * MASS, 0);
    this.torque.set(0, 0, 0);

    this.steer(input);
    const drive = this.motorForce(input);
    let contacts = 0;
    for (const w of this.wheels) {
      this.suspend(w);
      if (w.grounded) contacts++;
      this.rollWheel(w, drive, input);
    }
    if (this.up.y < 0.8 || !contacts || this.wheels.some((w) => w.compression > BUMP_START)) {
      contacts += this.hullContacts();
    }
    this.assist(input, contacts);
    this.trackAir(contacts);
    this.integrate();
    this.resolveObstacles();
    this.guard();
    this.settle(idle, contacts);
  }

  private steer(input: DriveInput) {
    const v = Math.abs(this.velocity.dot(this.fwd));
    const limit = Math.min(MAX_STEER, Math.atan((CORNER_ACCEL * this.wheelbase) / Math.max(1, v * v)) + PEAK_SLIP);
    this.steerFront = approach(this.steerFront, input.steer * limit, STEER_RATE * STEP);
    // The rear axle counter-steers at walking pace for a tight circle and locks straight at speed.
    this.steerRear = -this.steerFront * 0.6 * clamp(1.6 - v / 4, 0, 1);
  }

  /** Eases the boost speed toward the fastest one from which the rover can still slow down for every crest ahead. */
  private scanAhead(dt: number) {
    const { com, velocity, fwd, profile } = this;
    const way = Math.hypot(velocity.x, velocity.z) > DIG_SPEED ? velocity : fwd;
    const flat = Math.hypot(way.x, way.z) || 1;
    const dx = (way.x / flat) * SCAN_STEP;
    const dz = (way.z / flat) * SCAN_STEP;
    // Sample 1 lies under the rover. The one behind it is needed for the climb it has there.
    for (let i = 0; i < SCAN_COUNT; i++) {
      profile[i] = this.ground.heightAt(com.x + dx * (i - 1), com.z + dz * (i - 1), SCAN_SCALE);
    }
    let goal = SPEED_LIMIT.boost ** 2;
    for (let i = 1; i < SCAN_COUNT - 2; i++) {
      const runUp = 2 * SCAN_BRAKING * SCAN_STEP * (i - 1);
      if (runUp >= goal) break;
      goal = Math.min(goal, this.hopSpeed(i) + runUp);
    }
    goal = Math.max(SCAN_FLOOR, Math.sqrt(goal));
    const rate = goal < this.cruise ? CRUISE_RATE.fall : CRUISE_RATE.rise;
    this.cruise += (goal - this.cruise) * (1 - Math.exp(-rate * dt));
  }

  /**
   * Square of the speed at which the rover, thrown off point `i` of the profile, clears the ground beyond
   * by HOP_LIMIT. Heights are averaged over two neighbours, about the length of the wheelbase.
   */
  private hopSpeed(i: number): number {
    const { profile } = this;
    const climb = (profile[i + 1] - profile[i - 1]) / 2;
    const start = (profile[i + 1] + profile[i - 1]) / 2;
    let lowest = Infinity;
    for (let n = 1; i + n < SCAN_COUNT - 1; n++) {
      const fall = start + climb * n - (profile[i + n - 1] + profile[i + n + 1]) / 2 - HOP_LIMIT;
      if (fall > 0) lowest = Math.min(lowest, (LUNAR_GRAVITY * (SCAN_STEP * n) ** 2) / (2 * fall));
    }
    return lowest;
  }

  /** Speed-controlled hub motors: force (N) wanted from each wheel before traction limits. */
  private motorForce(input: DriveInput): number {
    const { throttle } = input;
    const boost = input.boost && throttle > 0;
    const v = this.velocity.dot(this.fwd);
    const perWheel = MASS / this.wheels.length;
    const top = throttle < 0 ? SPEED_LIMIT.reverse : boost ? this.cruise : SPEED_LIMIT.normal;
    const strongest = boost ? DRIVE.boost : DRIVE.normal;
    let accel = clamp((throttle * top - v) * SPEED_GAIN, -strongest, strongest);
    // Without a demand in that direction the motors only drag gently, unless a crest is coming up.
    if (accel * throttle <= 0 && !boost) {
      const hold = Math.abs(v) < HILL_HOLD ? DRIVE.normal : DRIVE.regen;
      accel = clamp(accel, -hold, hold);
    }
    this.motor = approach(this.motor, accel, 9 * STEP);
    return (this.motor + Math.sign(throttle) * ROLLING_RESISTANCE * LUNAR_GRAVITY) * perWheel;
  }

  /** Strut force from the height the ground pushes the hub to, enveloping bumps with the tyre's curve. */
  private suspend(w: WheelState) {
    const R = this.wheelRadius;
    const hub = this.tmp
      .copy(this.com)
      .addScaledVector(this.left, w.x)
      .addScaledVector(this.up, w.y - COM_HEIGHT - this.staticSag)
      .addScaledVector(this.fwd, w.z);
    const flat = Math.hypot(this.fwd.x, this.fwd.z) || 1;
    const fx = this.fwd.x / flat;
    const fz = this.fwd.z / flat;
    const e = R * 0.5;
    const mid = this.sample(hub.x, hub.z);
    const fore = this.sample(hub.x + fx * e, hub.z + fz * e);
    const aft = this.sample(hub.x - fx * e, hub.z - fz * e);
    const lhs = this.sample(hub.x + fz * 0.3, hub.z - fx * 0.3);
    const rhs = this.sample(hub.x - fz * 0.3, hub.z + fx * 0.3);
    const slopeF = (fore - aft) / (2 * e);
    const slopeL = (lhs - rhs) / 0.6;
    const n = this.normal.set(-fx * slopeF - fz * slopeL, 1, -fz * slopeF + fx * slopeL).normalize();

    const rest = Math.max(mid + R, Math.max(fore, aft) + R * 0.866);
    const alignment = this.up.dot(n);
    const before = w.compression;
    const depth = ((rest - hub.y) * n.y) / Math.max(0.35, alignment);
    w.grounded = depth > 0 && alignment > 0.25;
    w.contact.set(hub.x, mid, hub.z);
    if (!w.grounded) {
      w.compression = 0;
      w.load = 0;
      return;
    }
    w.compression = Math.min(depth, 0.45);
    const rate = (w.compression - before) / STEP;
    const stop = BUMP_SPRING * Math.max(0, w.compression - BUMP_START) * (rate > 0 ? 1 : BUMP_RETURN);
    const damper = rate > 0 ? Math.min(DAMP_COMPRESS * rate, BLOW_OFF) : DAMP_REBOUND * rate;
    w.load = clamp(SPRING * w.compression + stop + damper, 0, MAX_LOAD);
    this.applyAt(this.push.copy(n).multiplyScalar(w.load), w.contact, 0);
  }

  /** Fine relief below the size of a wheel print is flattened by the wheel itself. */
  private sample(x: number, z: number) {
    return this.ground.heightAt(x, z, 0.3);
  }

  /** Motor, brakes and tyre forces of one wheel. Call right after `suspend`, which leaves the normal. */
  private rollWheel(w: WheelState, drive: number, input: DriveInput) {
    const R = this.wheelRadius;
    let grip = 0;
    if (w.grounded) grip = this.tyreForce(w);
    else {
      w.brushX = w.brushY = 0;
      w.slip = 0;
    }
    const damping = w.grounded ? BRUSH_DAMPING * R * R * STEP : 0;
    w.spin += (((drive - grip) * R) / (WHEEL_INERTIA + damping)) * STEP;

    const v = this.velocity.dot(this.fwd);
    const service = ((input.brake * BRAKE_FORCE * R) / WHEEL_INERTIA) * STEP;
    w.spin = approach(w.spin, Math.abs(v) > 1.2 ? (ANTI_LOCK * v) / R : 0, service);
    const parked = input.throttle === 0 && Math.abs(v) < 0.35;
    const lock = Math.max(
      input.handbrake && !w.front ? HANDBRAKE_FORCE : 0,
      parked ? BRAKE_FORCE : 0,
      ROLLING_RESISTANCE * w.load,
    );
    w.spin = approach(w.spin, 0, ((lock * R) / WHEEL_INERTIA) * STEP);
    this.limitSlip(w, v, input);
    const limit = (SPEED_LIMIT.boost * 1.5) / R;
    w.spin = clamp(w.spin, -limit, limit);
    w.roll = (w.roll + w.spin * STEP) % (Math.PI * 2);
  }

  /**
   * Traction control. Wheels in the air keep the pace of the rover unless the handbrake holds them, so they
   * neither shove nor stop it when it lands. On the ground only boost has the power to spin them, and each is
   * compared with the ground under it, because the outer wheels of a turn have to roll faster than the rover.
   */
  private limitSlip(w: WheelState, speed: number, input: DriveInput) {
    const { throttle, boost, handbrake, steer } = input;
    const spinning = boost && throttle !== 0 && !handbrake && Math.abs(speed) > DIG_SPEED;
    const locked = handbrake && !w.front;
    if (w.grounded ? !spinning : locked) return;
    const pace = w.grounded ? w.pace : speed;
    const slip = Math.max(TRACTION.floor, TRACTION.slip * Math.abs(pace)) * (1 - TRACTION.steer * Math.abs(steer));
    w.spin = clamp(w.spin, (pace - slip) / this.wheelRadius, (pace + slip) / this.wheelRadius);
  }

  /** Brush model with a friction circle. Applies the force to the body; returns its forward part. */
  private tyreForce(w: WheelState): number {
    const n = this.normal;
    const angle = w.front ? this.steerFront : this.steerRear;
    const forward = this.tmp.copy(this.fwd).multiplyScalar(Math.cos(angle)).addScaledVector(this.left, Math.sin(angle));
    forward.addScaledVector(n, -forward.dot(n)).normalize();
    const side = this.push.crossVectors(n, forward);

    const arm = this.arm.copy(w.contact).sub(this.com);
    const vx = this.velocity.x + this.spin.y * arm.z - this.spin.z * arm.y;
    const vy = this.velocity.y + this.spin.z * arm.x - this.spin.x * arm.z;
    const vz = this.velocity.z + this.spin.x * arm.y - this.spin.y * arm.x;
    const rolling = w.spin * this.wheelRadius;
    w.pace = vx * forward.x + vy * forward.y + vz * forward.z;
    const slipX = rolling - w.pace;
    const slipY = -(vx * side.x + vy * side.y + vz * side.z);
    w.slip = Math.hypot(slipX, slipY);

    const relax = 1 + (Math.abs(rolling) * STEP) / BRUSH_LENGTH;
    w.brushX = (w.brushX + slipX * STEP) / relax;
    w.brushY = (w.brushY + slipY * STEP) / relax;

    const hold = FRICTION * w.load + COHESION * Math.min(1, w.load / 250);
    const sliding = w.slip / Math.max(2, Math.abs(rolling), this.velocity.length());
    const limit = hold * lerp(1, SLIDING_GRIP, smoothstep(sliding, 0.3, 0.85));
    const stretch = BRUSH_STIFFNESS * Math.hypot(w.brushX, w.brushY);
    if (stretch > limit) {
      w.brushX *= limit / stretch;
      w.brushY *= limit / stretch;
    }
    let fx = BRUSH_STIFFNESS * w.brushX + BRUSH_DAMPING * slipX;
    let fy = BRUSH_STIFFNESS * w.brushY + BRUSH_DAMPING * slipY;
    const total = Math.hypot(fx, fy);
    if (total > limit) {
      fx *= limit / total;
      fy *= limit / total;
    }
    const push = side.multiplyScalar(fy).addScaledVector(forward, fx);
    // Acting a little above the ground, as linkage geometry does, tames body roll.
    this.applyAt(push, w.contact, 0.16);
    return fx;
  }

  /** Penalty contacts of the frame, for bottoming out and for lying on its side. */
  private hullContacts(): number {
    let touching = 0;
    for (const [x, y, z] of HULL) {
      const p = this.tmp
        .copy(this.com)
        .addScaledVector(this.left, x)
        .addScaledVector(this.up, y - COM_HEIGHT)
        .addScaledVector(this.fwd, z);
      const depth = this.sample(p.x, p.z) - p.y;
      if (depth <= 0) continue;
      touching++;
      const arm = this.arm.copy(p).sub(this.com);
      const vx = this.velocity.x + this.spin.y * arm.z - this.spin.z * arm.y;
      const vy = this.velocity.y + this.spin.z * arm.x - this.spin.x * arm.z;
      const vz = this.velocity.z + this.spin.x * arm.y - this.spin.y * arm.x;
      const lift = clamp(HULL_SPRING * depth - HULL_DAMPING * vy, 0, MAX_LOAD);
      const slide = Math.hypot(vx, vz);
      const drag = slide > 1e-4 ? Math.min(HULL_FRICTION * lift, HULL_DAMPING * slide) / slide : 0;
      this.applyAt(this.push.set(-vx * drag, lift, -vz * drag), p, 0);
    }
    return touching;
  }

  private applyAt(f: THREE.Vector3, point: THREE.Vector3, raise: number) {
    this.force.add(f);
    const ax = point.x - this.com.x;
    const ay = point.y - this.com.y + raise;
    const az = point.z - this.com.z;
    this.torque.x += ay * f.z - az * f.y;
    this.torque.y += az * f.x - ax * f.z;
    this.torque.z += ax * f.y - ay * f.x;
  }

  /**
   * Driver aids: a gyro levels the rover in flight and rolls it back onto its wheels when it lies
   * still on its side; on the ground, stability control bleeds off a spin the driver did not ask for.
   */
  private assist(input: DriveInput, contacts: number) {
    const airborne = contacts === 0;
    const tipped = this.up.y < 0.55;
    if (airborne || tipped) {
      const level = airborne ? 5 : 7;
      const damp = airborne ? 3.4 : 2.5;
      // Aim square to the slope the rover is about to land on.
      const goal = this.landingNormal(airborne);
      const turn = this.push.crossVectors(this.up, goal);
      // Upside down, the direction to roll is ambiguous: always go over the left side.
      if (this.up.y < -0.95) turn.copy(this.fwd);
      this.torque.x += INERTIA.pitch * (level * turn.x - damp * this.spin.x);
      this.torque.y -= INERTIA.yaw * 0.4 * this.spin.y;
      this.torque.z += INERTIA.pitch * (level * turn.z - damp * this.spin.z);
      return;
    }
    const v = this.velocity.dot(this.fwd);
    const reach = CORNER_ACCEL / Math.max(2, Math.abs(v));
    const turn = clamp((v * (Math.tan(this.steerFront) - Math.tan(this.steerRear))) / this.wheelbase, -reach, reach);
    // Once the handbrake is off, the nose is helped back toward the direction of travel.
    const drift = v > 2 && !input.handbrake ? Math.atan2(this.velocity.dot(this.left), v) : 0;
    const wanted = turn + DRIFT_RECOVERY * drift;
    const excess = this.spin.y - wanted;
    // The handbrake is an invitation to slide, so it gets a longer leash.
    const leash = input.handbrake ? 0.7 : 0.14;
    if (Math.abs(excess) > leash) this.torque.y -= INERTIA.yaw * 3 * (excess - Math.sign(excess) * leash);
  }

  /** Normal of the wider slope below, or half a second ahead when flying. */
  private landingNormal(airborne: boolean): THREE.Vector3 {
    const lead = airborne ? 0.5 : 0;
    const x = this.com.x + this.velocity.x * lead;
    const z = this.com.z + this.velocity.z * lead;
    const h = (dx: number, dz: number) => this.ground.heightAt(x + dx, z + dz, 1.5);
    return this.normal.set(h(-2, 0) - h(2, 0), 4, h(0, -2) - h(0, 2)).normalize();
  }

  private trackAir(contacts: number) {
    if (contacts > 0) {
      if (this.airTime > 0.25) this.impact = Math.max(this.impact, -this.velocity.dot(this.landingNormal(false)));
      this.airTime = 0;
      return;
    }
    this.airTime += STEP;
  }

  private integrate() {
    this.velocity.addScaledVector(this.force, STEP / MASS);
    this.com.addScaledVector(this.velocity, STEP);

    // Angular part in the body frame, where the inertia is diagonal.
    const inverse = this.tmpQuat.copy(this.attitude).conjugate();
    const w = this.spin.applyQuaternion(inverse);
    const t = this.torque.applyQuaternion(inverse);
    const { pitch: ix, yaw: iy, roll: iz } = INERTIA;
    const gx = (iy - iz) * w.y * w.z;
    const gy = (iz - ix) * w.z * w.x;
    const gz = (ix - iy) * w.x * w.y;
    w.x += ((t.x + gx) / ix) * STEP;
    w.y += ((t.y + gy) / iy) * STEP;
    w.z += ((t.z + gz) / iz) * STEP;
    w.applyQuaternion(this.attitude).clampLength(0, 6);

    const half = STEP / 2;
    const q = this.attitude;
    const { x, y, z, w: s } = q;
    q.set(
      x + (w.x * s + w.y * z - w.z * y) * half,
      y + (w.y * s + w.z * x - w.x * z) * half,
      z + (w.z * s + w.x * y - w.y * x) * half,
      s - (w.x * x + w.y * y + w.z * z) * half,
    ).normalize();
  }

  /** Pushes the bumper circles out of obstacles and cancels the speed into them. */
  private resolveObstacles() {
    for (const o of this.obstacles) {
      const near = o.radius + BUMPER.radius + BUMPER.z;
      if (Math.abs(o.x - this.com.x) > near || Math.abs(o.z - this.com.z) > near) continue;
      this.bump(o, BUMPER.z);
      this.bump(o, -BUMPER.z);
    }
  }

  private bump(o: Obstacle, z: number) {
    const ax = this.fwd.x * z;
    const az = this.fwd.z * z;
    let nx = this.com.x + ax - o.x;
    let nz = this.com.z + az - o.z;
    const d = Math.hypot(nx, nz) || 1e-3;
    const overlap = o.radius + BUMPER.radius - d;
    if (overlap <= 0) return;
    nx /= d;
    nz /= d;
    this.com.x += nx * overlap;
    this.com.z += nz * overlap;
    const vn = (this.velocity.x + this.spin.y * az) * nx + (this.velocity.z - this.spin.y * ax) * nz;
    if (vn >= 0) return;
    this.noteHit(-vn, nx, nz);
    const lever = az * nx - ax * nz;
    const impulse = (-1.25 * vn) / (1 / MASS + (lever * lever) / INERTIA.yaw);
    const oldX = this.velocity.x;
    const oldZ = this.velocity.z;
    this.velocity.x += (impulse / MASS) * nx;
    this.velocity.z += (impulse / MASS) * nz;
    this.spin.y += (impulse * lever) / INERTIA.yaw;
    // On its way up a slope the rover loses climb in step with its speed. It would take off with what is left.
    const kept = (this.velocity.x * oldX + this.velocity.z * oldZ) / Math.max(oldX ** 2 + oldZ ** 2, 1e-6);
    if (this.velocity.y > 0) this.velocity.y *= clamp(kept, -1, 1);
  }

  /** Keeps the hardest contact; (nx, nz) points from the obstacle to the rover. */
  private noteHit(speed: number, nx: number, nz: number) {
    const { hit, left } = this;
    if (speed < TOUCH || speed <= hit.speed) return;
    hit.speed = speed;
    hit.side = nx * left.x + nz * left.z;
  }

  /** Last line of defence: whatever happens, the state stays finite, bounded and above ground. */
  private guard() {
    this.velocity.clampLength(0, 40);
    const floor = this.sample(this.com.x, this.com.z) + 0.12;
    if (this.com.y < floor) {
      this.com.y = floor;
      this.stopInto(this.landingNormal(false));
    }
    const sum = this.com.x + this.com.y + this.com.z + this.attitude.w + this.spin.x + this.spin.y + this.spin.z;
    if (!Number.isFinite(sum)) this.place(this.lastCom.x, this.lastCom.z, 0);
  }

  /** Takes away the speed into a surface and leaves the speed along it. */
  private stopInto(normal: THREE.Vector3) {
    const into = this.velocity.dot(normal);
    if (into < 0) this.velocity.addScaledVector(normal, -into);
  }

  /** A parked rover is frozen after half a second at rest, so it cannot creep or shiver. */
  private settle(idle: boolean, contacts: number) {
    const still = this.velocity.lengthSq() < 4e-4 && this.spin.lengthSq() < 4e-4;
    this.restTime = idle && still && contacts > 0 && this.up.y > 0.55 ? this.restTime + STEP : 0;
    if (this.restTime < 0.5) return;
    this.asleep = true;
    this.velocity.set(0, 0, 0);
    this.spin.set(0, 0, 0);
    for (const w of this.wheels) w.spin = w.slip = 0;
    this.lastCom.copy(this.com);
    this.lastAttitude.copy(this.attitude);
  }
}
