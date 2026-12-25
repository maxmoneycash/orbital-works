import * as THREE from 'three';
import { wrapAngle, type CameraDriver, type HeightField } from '../scene/camera';
import type { ObstacleField } from './obstacles';
import { SPEED_LIMIT, type RoverPhysics } from './physics';

const { clamp, degToRad, lerp, smootherstep } = THREE.MathUtils;

/** Spring arm: length at rest and how much it gives at full speed (m), and its resting elevation. */
const ARM = 8.2;
const ARM_STRETCH = 3.2;
const ARM_PITCH = degToRad(13);
const MIN_ARM = 3.2;
const PIVOT_HEIGHT = 1.35;
/** Share of the rover's climb the arm tilts with, so the view runs along a slope, not into it. */
const SLOPE_FOLLOW = 0.65;
/** Rates (1/s) at which the view swings behind the rover and follows it over bumps. */
const SWING = 2.6;
const HEAVE = 7;
const GROUND_CLEARANCE = 0.75;

const FOV = { chase: 50, seat: 64, gain: 12 };
/** Tall windows see little to the sides, so they get a wider lens and a longer arm. */
const PORTRAIT = { fov: 10, arm: 1.2 };

/** Free look returns to the road after this pause (s), at this rate (1/s). */
const LOOK_HOLD = 2;
const LOOK_RETURN = 2.4;
const LOOK_PER_PIXEL = 0.0052;
const BLEND_TIME = 0.9;

/**
 * A full-strength jolt: how far the view drops (m), nods and leans (rad), and the rate (1/s) of the
 * critically damped spring behind it: down in a tenth of a second, over in half a second. The
 * driver's neck takes some of it.
 */
const JOLT = { drop: 0.15, nod: degToRad(0.6), lean: degToRad(0.6), rate: 11, seat: 0.6 };
/** Jolts closer together than this (s) are left out, so scraping along a hull does not shake the view. */
const JOLT_PAUSE = 0.4;

export type ChaseView = 'chase' | 'seat';

/** Critically damped spring that starts and ends at 0. */
class Spring {
  value = 0;
  private speed = 0;

  constructor(private readonly rate: number) {}

  /** Sets it off so that it swings out to `peak`. */
  kick(peak: number) {
    this.speed += peak * Math.E * this.rate;
  }

  rest() {
    this.value = this.speed = 0;
  }

  /** Exact for a step of any length, so every frame rate gives the same move. */
  update(dt: number) {
    const drive = this.speed + this.rate * this.value;
    const fade = Math.exp(-this.rate * dt);
    this.value = (this.value + drive * dt) * fade;
    this.speed = (this.speed - this.rate * drive * dt) * fade;
  }
}

const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** Camera behind the rover or in the driver's seat. Every change of view starts from the last pose. */
export class ChaseCamera implements CameraDriver {
  view: ChaseView = 'chase';
  private yaw = 0;
  private arm = ARM;
  private armScale = 1;
  private lift = 0;
  private slope = 0;
  private pivotY = 0;
  private fovGain = 0;
  private portrait = false;
  private readonly look = { yaw: 0, pitch: 0, idle: 0 };
  private readonly seatTilt = new THREE.Quaternion();
  private readonly seatNod = new THREE.Quaternion();
  /** What is left of the last jolt, 0 to 1: the drop with its nod, and the lean to a side. */
  private readonly dip = new Spring(JOLT.rate);
  private readonly lean = new Spring(JOLT.rate);
  private sinceJolt = Infinity;
  private readonly shake = new THREE.Quaternion();
  private readonly shakeAngles = new THREE.Euler();
  /** Pose the present view blends away from, relative to the rover. */
  private readonly from = { t: 1, offset: new THREE.Vector3(), quaternion: new THREE.Quaternion(), fov: 50 };

  private readonly pivotPoint = new THREE.Vector3();
  private readonly position = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly tmp = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private static readonly HALF_TURN = new THREE.Quaternion(0, 1, 0, 0);

  constructor(
    private readonly rover: RoverPhysics,
    private readonly eye: THREE.Vector3,
    private readonly ground: HeightField,
    private readonly obstacles: ObstacleField,
    private readonly reducedMotion: boolean,
  ) {}

  /** Starts driving `camera` from wherever it is now. */
  take(camera: THREE.PerspectiveCamera, view: ChaseView, blend = true) {
    this.view = view;
    this.yaw = this.behind();
    this.pivotY = this.rover.position.y + PIVOT_HEIGHT;
    this.look.yaw = this.look.pitch = this.lift = 0;
    this.slope = this.rover.pitch;
    this.arm = this.armLength();
    this.seatTilt.copy(this.rover.quaternion);
    this.from.t = blend && !this.reducedMotion ? 0 : 1;
    this.from.offset.copy(camera.position).sub(this.rover.position);
    this.from.quaternion.copy(camera.quaternion);
    this.from.fov = camera.fov;
    // What is left of the last jolt is in that pose, so it fades with it.
    this.dip.rest();
    this.lean.rest();
  }

  /** Turns the view left and up by angles in radians; it swings back after a pause. */
  lookBy(yaw: number, pitch: number) {
    const turned = this.look.yaw + yaw;
    this.look.yaw = this.view === 'seat' ? clamp(turned, -2.2, 2.2) : wrapAngle(turned);
    this.look.pitch = clamp(this.look.pitch + pitch, -1.1, 0.7);
    this.look.idle = 0;
  }

  /** Moves the scene with the pointer: around the rover from behind, around the driver in the seat. */
  dragBy(dx: number, dy: number) {
    const sign = this.view === 'seat' ? 1 : -1;
    this.lookBy(sign * dx * LOOK_PER_PIXEL, sign * dy * LOOK_PER_PIXEL);
  }

  zoomBy(factor: number) {
    this.armScale = clamp(this.armScale * factor, 0.6, 3);
  }

  /** Lets the view feel a landing or a collision. @param strength 0 to 1 @param side -1 left, 0 none, 1 right */
  jolt(strength: number, side: number) {
    if (this.reducedMotion || this.sinceJolt < JOLT_PAUSE) return;
    const peak = clamp(strength, 0, 1);
    this.dip.kick(peak);
    this.lean.kick(peak * clamp(side, -1, 1));
    this.sinceJolt = 0;
  }

  update(dt: number, camera: THREE.PerspectiveCamera) {
    this.place(dt, camera);
    this.feelJolt(dt, camera);
  }

  private place(dt: number, camera: THREE.PerspectiveCamera) {
    this.recentre(dt);
    this.portrait = camera.aspect < 1;
    this.fovGain += (clamp(this.rover.speed / SPEED_LIMIT.boost, 0, 1) * FOV.gain - this.fovGain) * ease(2, dt);
    if (this.view === 'chase') this.poseChase(dt);
    else this.poseSeat(dt);

    const portrait = this.portrait ? PORTRAIT.fov : 0;
    const fov = FOV[this.view] + portrait + (this.view === 'chase' ? this.fovGain : this.fovGain * 0.5);
    const { from } = this;
    if (from.t >= 1) {
      camera.position.copy(this.position);
      camera.quaternion.copy(this.quaternion);
      camera.fov = fov;
      return;
    }
    from.t = Math.min(1, from.t + dt / BLEND_TIME);
    const k = smootherstep(from.t, 0, 1);
    camera.position.copy(this.rover.position).add(from.offset).lerp(this.position, k);
    camera.quaternion.slerpQuaternions(from.quaternion, this.quaternion, k);
    camera.fov = lerp(from.fov, fov, k);
  }

  /** Moves the finished pose by what is left of the last jolt. */
  private feelJolt(dt: number, camera: THREE.PerspectiveCamera) {
    this.sinceJolt += dt;
    this.dip.update(dt);
    this.lean.update(dt);
    const share = this.view === 'seat' ? JOLT.seat : 1;
    camera.position.y -= JOLT.drop * share * this.dip.value;
    this.shakeAngles.set(-JOLT.nod * share * this.dip.value, 0, -JOLT.lean * share * this.lean.value);
    camera.quaternion.multiply(this.shake.setFromEuler(this.shakeAngles));
  }

  pivot(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.rover.position);
  }

  private recentre(dt: number) {
    const { look } = this;
    look.idle += dt;
    if (look.idle < LOOK_HOLD) return;
    const k = ease(LOOK_RETURN, dt);
    look.yaw -= look.yaw * k;
    look.pitch -= look.pitch * k;
  }

  /** Direction from the rover to a camera straight behind it, as an angle around +Y from +Z. */
  private behind(): number {
    return -this.rover.heading;
  }

  private armLength(): number {
    return (ARM + ARM_STRETCH * clamp(this.rover.speed / SPEED_LIMIT.boost, 0, 1)) * this.armScale * (this.portrait ? PORTRAIT.arm : 1);
  }

  private poseChase(dt: number) {
    const { rover, position, pivotPoint } = this;
    // Swinging slows down with the rover, so parking does not drag the view around.
    const swing = SWING * clamp(0.35 + rover.speed / 3, 0.35, 1);
    this.yaw += wrapAngle(this.behind() - this.yaw) * ease(swing, dt);
    this.pivotY += (rover.position.y + PIVOT_HEIGHT - this.pivotY) * ease(HEAVE, dt);
    this.pivotY = clamp(this.pivotY, rover.position.y, rover.position.y + 2 * PIVOT_HEIGHT);
    pivotPoint.set(rover.position.x, this.pivotY, rover.position.z);

    const yaw = this.yaw + this.look.yaw;
    this.slope += (this.rover.pitch - this.slope) * ease(rover.grounded ? 2.2 : 0.8, dt);
    const pitch = clamp(ARM_PITCH - SLOPE_FOLLOW * this.slope - this.look.pitch, -0.6, 1.35);
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    const wanted = this.armLength();
    const free = this.obstacles.freeDistance(pivotPoint.x, pivotPoint.z, dx, dz, wanted + 0.6) - 0.6;
    const arm = clamp(free, Math.min(MIN_ARM, wanted), wanted);
    this.arm += (arm - this.arm) * ease(arm < this.arm ? 12 : 2.5, dt);

    const flat = Math.cos(pitch) * this.arm;
    position.set(pivotPoint.x + dx * flat, pivotPoint.y + Math.sin(pitch) * this.arm, pivotPoint.z + dz * flat);
    this.clearGround(dt);
    // Look slightly ahead of the rover, which leaves it in the lower third of the frame.
    this.aim.copy(pivotPoint).addScaledVector(this.tmp.set(-dx, 0, -dz), 2.2);
    this.aim.y += 0.55;
    this.quaternion.setFromRotationMatrix(this.matrix.lookAt(position, this.aim, THREE.Object3D.DEFAULT_UP));
  }

  /** Raises the arm over terrain that would hide the rover or swallow the camera. */
  private clearGround(dt: number) {
    const { position, pivotPoint } = this;
    let need = 0;
    for (let i = 2; i <= 4; i++) {
      const share = i / 4;
      const x = lerp(pivotPoint.x, position.x, share);
      const z = lerp(pivotPoint.z, position.z, share);
      const ground = this.ground.heightAt(x, z, 0.5) + GROUND_CLEARANCE;
      need = Math.max(need, (ground - lerp(pivotPoint.y, position.y, share)) / share);
    }
    this.lift += (need - this.lift) * ease(need > this.lift ? 9 : 2, dt);
    position.y = Math.max(position.y + this.lift, this.ground.heightAt(position.x, position.z, 0.5) + 0.4);
  }

  private poseSeat(dt: number) {
    const { rover, look } = this;
    // The driver's neck takes the sharpest jolts out of the view.
    this.seatTilt.slerp(rover.quaternion, ease(9, dt));
    this.position.copy(this.eye).applyQuaternion(rover.quaternion).add(rover.position);
    this.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, look.yaw).premultiply(this.seatTilt);
    // The rover faces +Z, cameras look along -Z.
    this.quaternion.multiply(ChaseCamera.HALF_TURN);
    this.quaternion.multiply(this.seatNod.setFromAxisAngle(this.tmp.set(1, 0, 0), look.pitch - 0.06));
  }
}
